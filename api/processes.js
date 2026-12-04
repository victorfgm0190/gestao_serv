import { neon } from '@neondatabase/serverless'
import { requireAuth } from '../lib/auth.js'

// GESTÃO DE PROCESSOS — projetos livres (ex.: "Reforma Tributária") com clientes das
// duas empresas, etapas ordenadas e um check de conclusão POR CLIENTE em cada etapa.
// Tabelas proc_* (migração: POST /api/admin?action=migrate-processos). Nada aqui toca
// o motor financeiro nem a tabela legada `projects`.
//
// Leitura (GET):  ?action=list-projects · ?action=get-project&id=
// Escrita (POST/PUT/PATCH/DELETE, parâmetros no body):
//   create-project · update-project · delete-project · set-clients
//   create-stage · update-stage · delete-stage · reorder-stages
//   toggle-check · check-all-stage
//
// Projeto não tem company_id: atravessa as empresas. A empresa do cliente vem de
// client_companies (um cliente pode estar nas duas).

const STATUS = ['ativo', 'pausado', 'concluido']

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status }
}
const fail = (status, message) => { throw new HttpError(status, message) }

// Inteiro positivo ou null.
function intId(v) {
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? n : null
}
function reqId(v, nome) {
  const n = intId(v)
  if (!n) fail(400, `${nome} inválido ou ausente`)
  return n
}
// '' / null → null; 'YYYY-MM-DD' → mesma string; qualquer outra coisa → 400.
function dataOuNull(v, nome) {
  if (v === undefined || v === null || v === '') return null
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v))) {
    fail(400, `${nome} deve estar no formato AAAA-MM-DD`)
  }
  return v
}
function textoOuNull(v) {
  if (v === undefined || v === null) return null
  const s = String(v).trim()
  return s === '' ? null : s
}
function nomeObrigatorio(v, nome = 'nome') {
  const s = textoOuNull(v)
  if (!s) fail(400, `${nome} é obrigatório`)
  return s
}
function statusValido(v) {
  if (v === undefined || v === null || v === '') return 'ativo'
  if (!STATUS.includes(v)) fail(400, `status deve ser um de: ${STATUS.join(', ')}`)
  return v
}
function listaDeIds(v, nome) {
  if (!Array.isArray(v)) fail(400, `${nome} deve ser uma lista de ids`)
  const ids = v.map(intId)
  if (ids.some((x) => !x)) fail(400, `${nome} contém id inválido`)
  return [...new Set(ids)]
}

async function projetoExiste(sql, id) {
  const r = await sql`SELECT id FROM proc_projects WHERE id = ${id}`
  if (!r.length) fail(404, 'Projeto não encontrado')
}
async function etapaDoProjeto(sql, stageId) {
  const r = await sql`SELECT id, project_id FROM proc_stages WHERE id = ${stageId}`
  if (!r.length) fail(404, 'Etapa não encontrada')
  return r[0]
}

// ── Leitura ─────────────────────────────────────────────────────────────────────────

async function listProjects(sql) {
  // % geral = checks concluídos (de clientes AINDA vinculados) / (etapas × clientes).
  const projetos = await sql`
    SELECT p.id, p.nome, p.descricao, p.status,
           to_char(p.data_inicio, 'YYYY-MM-DD') AS data_inicio,
           to_char(p.data_prevista, 'YYYY-MM-DD') AS data_prevista,
           p.created_at,
           (SELECT COUNT(*)::int FROM proc_project_clients pc WHERE pc.project_id = p.id) AS qtd_clientes,
           (SELECT COUNT(*)::int FROM proc_stages s WHERE s.project_id = p.id) AS qtd_etapas,
           (SELECT COUNT(*)::int FROM proc_stage_checks ck
              JOIN proc_stages s ON s.id = ck.stage_id
              JOIN proc_project_clients pc ON pc.project_id = s.project_id AND pc.client_id = ck.client_id
             WHERE s.project_id = p.id AND ck.concluido) AS qtd_concluidos
    FROM proc_projects p
    ORDER BY CASE p.status WHEN 'ativo' THEN 0 WHEN 'pausado' THEN 1 ELSE 2 END, p.created_at DESC`
  return {
    projects: projetos.map((p) => {
      const total = p.qtd_clientes * p.qtd_etapas
      return { ...p, total_checks: total, percentual: total ? Math.round((p.qtd_concluidos / total) * 1000) / 10 : 0 }
    }),
  }
}

async function getProject(sql, id) {
  const p = await sql`
    SELECT p.id, p.nome, p.descricao, p.status,
           to_char(p.data_inicio, 'YYYY-MM-DD') AS data_inicio,
           to_char(p.data_prevista, 'YYYY-MM-DD') AS data_prevista,
           p.created_at
    FROM proc_projects p WHERE p.id = ${id}`
  if (!p.length) fail(404, 'Projeto não encontrado')
  const [clients, stages, checks] = await Promise.all([
    sql`
      SELECT c.id, c.name,
             COALESCE(ARRAY_AGG(cc.company_id ORDER BY cc.company_id)
                      FILTER (WHERE cc.company_id IS NOT NULL), '{}') AS company_ids
      FROM proc_project_clients pc
      JOIN clients c ON c.id = pc.client_id
      LEFT JOIN client_companies cc ON cc.client_id = c.id
      WHERE pc.project_id = ${id}
      GROUP BY c.id, c.name
      ORDER BY c.name`,
    sql`SELECT id, project_id, nome, descricao, ordem, created_at
        FROM proc_stages WHERE project_id = ${id} ORDER BY ordem, id`,
    sql`
      SELECT ck.id, ck.stage_id, ck.client_id, ck.concluido, ck.concluido_em, ck.observacao
      FROM proc_stage_checks ck
      JOIN proc_stages s ON s.id = ck.stage_id
      WHERE s.project_id = ${id}`,
  ])
  return { project: p[0], clients, stages, checks }
}

// ── Projeto ─────────────────────────────────────────────────────────────────────────

// Substitui os vínculos do projeto e apaga os checks dos clientes que saíram.
async function aplicarClientes(sql, projectId, ids) {
  if (ids.length) {
    const existem = await sql`SELECT id FROM clients WHERE id = ANY(${ids}::int[])`
    if (existem.length !== ids.length) {
      const ok = new Set(existem.map((r) => r.id))
      fail(400, `Cliente(s) inexistente(s): ${ids.filter((x) => !ok.has(x)).join(', ')}`)
    }
  }
  await sql.transaction([
    sql`DELETE FROM proc_stage_checks
        WHERE stage_id IN (SELECT id FROM proc_stages WHERE project_id = ${projectId})
          AND NOT (client_id = ANY(${ids}::int[]))`,
    sql`DELETE FROM proc_project_clients
        WHERE project_id = ${projectId} AND NOT (client_id = ANY(${ids}::int[]))`,
    sql`INSERT INTO proc_project_clients (project_id, client_id)
        SELECT ${projectId}, x FROM unnest(${ids}::int[]) AS x
        ON CONFLICT (project_id, client_id) DO NOTHING`,
  ])
}

async function createProject(sql, b) {
  const nome = nomeObrigatorio(b.nome)
  const status = statusValido(b.status)
  const ini = dataOuNull(b.data_inicio, 'data_inicio')
  const prev = dataOuNull(b.data_prevista, 'data_prevista')
  const ids = b.client_ids !== undefined ? listaDeIds(b.client_ids, 'client_ids') : null
  const r = await sql`
    INSERT INTO proc_projects (nome, descricao, status, data_inicio, data_prevista)
    VALUES (${nome}, ${textoOuNull(b.descricao)}, ${status}, ${ini}, ${prev})
    RETURNING id`
  const id = r[0].id
  if (ids) await aplicarClientes(sql, id, ids)
  return { status: 201, body: await getProject(sql, id) }
}

async function updateProject(sql, b) {
  const id = reqId(b.id, 'id')
  await projetoExiste(sql, id)
  const nome = nomeObrigatorio(b.nome)
  const status = statusValido(b.status)
  const ini = dataOuNull(b.data_inicio, 'data_inicio')
  const prev = dataOuNull(b.data_prevista, 'data_prevista')
  const ids = b.client_ids !== undefined ? listaDeIds(b.client_ids, 'client_ids') : null
  await sql`
    UPDATE proc_projects SET nome = ${nome}, descricao = ${textoOuNull(b.descricao)}, status = ${status},
           data_inicio = ${ini}, data_prevista = ${prev}
    WHERE id = ${id}`
  if (ids) await aplicarClientes(sql, id, ids)
  return { body: await getProject(sql, id) }
}

async function deleteProject(sql, b) {
  const id = reqId(b.id, 'id')
  const r = await sql`DELETE FROM proc_projects WHERE id = ${id} RETURNING id`
  if (!r.length) fail(404, 'Projeto não encontrado')
  return { body: { success: true, id } }
}

async function setClients(sql, b) {
  const id = reqId(b.project_id, 'project_id')
  await projetoExiste(sql, id)
  await aplicarClientes(sql, id, listaDeIds(b.client_ids, 'client_ids'))
  return { body: await getProject(sql, id) }
}

// ── Etapas ──────────────────────────────────────────────────────────────────────────

async function createStage(sql, b) {
  const projectId = reqId(b.project_id, 'project_id')
  await projetoExiste(sql, projectId)
  const nome = nomeObrigatorio(b.nome)
  const r = await sql`
    INSERT INTO proc_stages (project_id, nome, descricao, ordem)
    VALUES (${projectId}, ${nome}, ${textoOuNull(b.descricao)},
            (SELECT COALESCE(MAX(ordem), 0) + 1 FROM proc_stages WHERE project_id = ${projectId}))
    RETURNING id, project_id, nome, descricao, ordem, created_at`
  return { status: 201, body: { stage: r[0] } }
}

async function updateStage(sql, b) {
  const id = reqId(b.id, 'id')
  await etapaDoProjeto(sql, id)
  const nome = nomeObrigatorio(b.nome)
  const r = await sql`
    UPDATE proc_stages SET nome = ${nome}, descricao = ${textoOuNull(b.descricao)}
    WHERE id = ${id}
    RETURNING id, project_id, nome, descricao, ordem, created_at`
  return { body: { stage: r[0] } }
}

async function deleteStage(sql, b) {
  const id = reqId(b.id, 'id')
  const r = await sql`DELETE FROM proc_stages WHERE id = ${id} RETURNING id`
  if (!r.length) fail(404, 'Etapa não encontrada')
  return { body: { success: true, id } }
}

async function reorderStages(sql, b) {
  const projectId = reqId(b.project_id, 'project_id')
  await projetoExiste(sql, projectId)
  const itens = b.stages ?? b.order
  if (!Array.isArray(itens) || !itens.length) fail(400, 'stages deve ser uma lista de {id, ordem}')
  const pares = itens.map((it) => {
    const id = intId(it?.id)
    const ordem = Number(it?.ordem)
    if (!id || !Number.isInteger(ordem)) fail(400, 'cada item de stages precisa de id e ordem inteiros')
    return { id, ordem }
  })
  const ids = pares.map((p) => p.id)
  const doProjeto = await sql`SELECT id FROM proc_stages WHERE project_id = ${projectId} AND id = ANY(${ids}::int[])`
  if (doProjeto.length !== new Set(ids).size) fail(400, 'Há etapa que não pertence a este projeto')
  await sql.transaction(pares.map((p) =>
    sql`UPDATE proc_stages SET ordem = ${p.ordem} WHERE id = ${p.id} AND project_id = ${projectId}`))
  const stages = await sql`SELECT id, project_id, nome, descricao, ordem, created_at
                           FROM proc_stages WHERE project_id = ${projectId} ORDER BY ordem, id`
  return { body: { stages } }
}

// ── Checks ──────────────────────────────────────────────────────────────────────────

// UPSERT de um check. `concluido` e `observacao` são opcionais: ausente = preserva.
// concluido_em: now() ao marcar (mantém a data original se já estava concluído),
// null ao desmarcar.
async function toggleCheck(sql, b) {
  const stageId = reqId(b.stage_id, 'stage_id')
  const clientId = reqId(b.client_id, 'client_id')
  const stage = await etapaDoProjeto(sql, stageId)
  const vinc = await sql`SELECT 1 FROM proc_project_clients WHERE project_id = ${stage.project_id} AND client_id = ${clientId}`
  if (!vinc.length) fail(400, 'Cliente não está vinculado a este projeto')

  const temConcluido = b.concluido !== undefined && b.concluido !== null
  if (temConcluido && typeof b.concluido !== 'boolean') fail(400, 'concluido deve ser true ou false')
  const temObs = b.observacao !== undefined
  if (!temConcluido && !temObs) fail(400, 'Informe concluido e/ou observacao')
  const conc = temConcluido ? b.concluido : null
  const obs = temObs ? textoOuNull(b.observacao) : null

  const r = await sql`
    INSERT INTO proc_stage_checks (stage_id, client_id, concluido, concluido_em, observacao)
    VALUES (${stageId}, ${clientId}, COALESCE(${conc}::boolean, false),
            CASE WHEN ${conc}::boolean THEN now() END, ${obs})
    ON CONFLICT (stage_id, client_id) DO UPDATE SET
      concluido = COALESCE(${conc}::boolean, proc_stage_checks.concluido),
      concluido_em = CASE
        WHEN COALESCE(${conc}::boolean, proc_stage_checks.concluido)
          THEN COALESCE(CASE WHEN proc_stage_checks.concluido THEN proc_stage_checks.concluido_em END, now())
        ELSE NULL END,
      observacao = CASE WHEN ${temObs}::boolean THEN ${obs} ELSE proc_stage_checks.observacao END
    RETURNING id, stage_id, client_id, concluido, concluido_em, observacao`
  return { body: { check: r[0] } }
}

async function checkAllStage(sql, b) {
  const stageId = reqId(b.stage_id, 'stage_id')
  if (typeof b.concluido !== 'boolean') fail(400, 'concluido deve ser true ou false')
  const stage = await etapaDoProjeto(sql, stageId)
  await sql`
    INSERT INTO proc_stage_checks (stage_id, client_id, concluido, concluido_em)
    SELECT ${stageId}, pc.client_id, ${b.concluido}::boolean, CASE WHEN ${b.concluido}::boolean THEN now() END
    FROM proc_project_clients pc WHERE pc.project_id = ${stage.project_id}
    ON CONFLICT (stage_id, client_id) DO UPDATE SET
      concluido = EXCLUDED.concluido,
      concluido_em = CASE
        WHEN EXCLUDED.concluido
          THEN COALESCE(CASE WHEN proc_stage_checks.concluido THEN proc_stage_checks.concluido_em END, now())
        ELSE NULL END`
  const checks = await sql`
    SELECT ck.id, ck.stage_id, ck.client_id, ck.concluido, ck.concluido_em, ck.observacao
    FROM proc_stage_checks ck WHERE ck.stage_id = ${stageId}`
  return { body: { checks } }
}

const ESCRITA = {
  'create-project': createProject,
  'update-project': updateProject,
  'delete-project': deleteProject,
  'set-clients': setClients,
  'create-stage': createStage,
  'update-stage': updateStage,
  'delete-stage': deleteStage,
  'reorder-stages': reorderStages,
  'toggle-check': toggleCheck,
  'check-all-stage': checkAllStage,
}

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return
  const sql = neon(process.env.DATABASE_URL)
  const action = req.query.action

  try {
    if (req.method === 'GET') {
      if (action === 'list-projects') return res.status(200).json(await listProjects(sql))
      if (action === 'get-project') return res.status(200).json(await getProject(sql, reqId(req.query.id, 'id')))
      return res.status(400).json({ error: 'action inválida para GET. Use list-projects ou get-project&id=' })
    }
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      return res.status(405).json({ error: 'Method not allowed' })
    }
    const fn = ESCRITA[action]
    if (!fn) return res.status(400).json({ error: `action inválida. Use: ${Object.keys(ESCRITA).join(', ')}` })
    const out = await fn(sql, req.body || {})
    return res.status(out.status || 200).json(out.body)
  } catch (error) {
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message })
    // Tabelas ainda não criadas: orienta em vez de devolver o erro cru do Postgres.
    if (/relation "proc_/.test(error.message)) {
      return res.status(503).json({ error: 'Módulo de processos não migrado. Rode POST /api/admin?action=migrate-processos.' })
    }
    console.error('processes:', error)
    return res.status(500).json({ error: error.message })
  }
}
