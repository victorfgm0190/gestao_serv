import { neon } from '@neondatabase/serverless'
import { requireAuth } from '../lib/auth.js'
import { cnpjValido, soDigitos } from '../lib/cnpj.js'
import { progressoDoProjeto } from '../lib/proc-progress.js'

// GESTÃO DE PROCESSOS — projetos livres (ex.: "Reforma Tributária") com clientes das
// duas empresas, etapas ordenadas e um check de conclusão em cada etapa.
// Tabelas proc_* (migrações: POST /api/admin?action=migrate-processos e
// ?action=migrate-processos-sub). Nada aqui toca o motor financeiro nem `projects`.
//
// Leitura (GET):  ?action=list-projects · ?action=get-project&id= · ?action=list-units[&client_id=]
// Escrita (POST/PUT/PATCH/DELETE, parâmetros no body):
//   create-project · update-project · delete-project · set-clients · set-units
//   create-stage · update-stage · delete-stage · reorder-stages
//   toggle-check · check-all-stage · set-client-status
//   create-unit · update-unit
//
// Projeto não tem company_id: atravessa as empresas. A empresa do cliente vem de
// client_companies (um cliente pode estar nas duas).
//
// SUBCLIENTES (client_units): cadastro global do cliente (empresas/CNPJs do grupo).
// proc_project_units diz quais participam de cada projeto.
//   • Cliente SEM subclientes no projeto → check no cliente (unit_id NULL).
//   • Cliente COM subclientes no projeto → check por subcliente; o do cliente é
//     calculado (lib/proc-progress.js) e não existe no banco.
// Transições (set-units / set-clients com `units`):
//   • 0 → N subclientes: com `copiar`, as marcações do cliente são copiadas para os
//     subclientes; em qualquer caso as linhas no nível do cliente são apagadas.
//   • N → 0: a etapa concluída em TODOS os subclientes volta marcada no cliente
//     (data = a mais recente); os checks dos subclientes são apagados.
//   • Subcliente desvinculado: os checks dele no projeto são apagados.
//
// STATUS DO CLIENTE NO PROJETO (proc_project_clients.status_ok/comentario/status_em):
// manual, não deriva dos checks nem mexe neles. Por isso os vínculos nunca são
// apagados e recriados: queriesClientes só insere os novos e remove os desvinculados.
//
// Unicidade do check: índice único (stage_id, client_id, COALESCE(unit_id, 0)).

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
// '' / null → null; senão 14 dígitos com DV válido (gravado só com dígitos).
function cnpjOuNull(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null
  if (!cnpjValido(v)) fail(400, 'CNPJ inválido (confira os dígitos verificadores)')
  return soDigitos(v)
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
// Ids dos subclientes de um cliente vinculados ao projeto.
async function unidadesNoProjeto(sql, projectId, clientId) {
  const r = await sql`
    SELECT pu.unit_id FROM proc_project_units pu
    JOIN client_units u ON u.id = pu.unit_id
    WHERE pu.project_id = ${projectId} AND u.client_id = ${clientId}`
  return r.map((x) => x.unit_id)
}

// ── Leitura ─────────────────────────────────────────────────────────────────────────

async function listProjects(sql) {
  const [projetos, vinculos, unidades, etapas, checks] = await Promise.all([
    sql`
      SELECT p.id, p.nome, p.descricao, p.status,
             to_char(p.data_inicio, 'YYYY-MM-DD') AS data_inicio,
             to_char(p.data_prevista, 'YYYY-MM-DD') AS data_prevista,
             p.created_at
      FROM proc_projects p
      ORDER BY CASE p.status WHEN 'ativo' THEN 0 WHEN 'pausado' THEN 1 ELSE 2 END, p.created_at DESC`,
    sql`SELECT project_id, client_id FROM proc_project_clients`,
    sql`SELECT pu.project_id, pu.unit_id, u.client_id FROM proc_project_units pu JOIN client_units u ON u.id = pu.unit_id`,
    sql`SELECT id, project_id FROM proc_stages`,
    sql`SELECT s.project_id, ck.stage_id, ck.client_id, ck.unit_id, ck.concluido
        FROM proc_stage_checks ck JOIN proc_stages s ON s.id = ck.stage_id WHERE ck.concluido`,
  ])
  const doProjeto = (lista, id) => lista.filter((x) => x.project_id === id)
  return {
    projects: projetos.map((p) => {
      const us = doProjeto(unidades, p.id)
      const clients = doProjeto(vinculos, p.id).map((v) => ({
        id: v.client_id,
        units: us.filter((u) => u.client_id === v.client_id).map((u) => ({ id: u.unit_id })),
      }))
      const stages = doProjeto(etapas, p.id)
      const prog = progressoDoProjeto({ clients, stages, checks: doProjeto(checks, p.id) })
      return {
        ...p,
        qtd_clientes: clients.length,
        qtd_unidades: prog.unidades,
        qtd_etapas: stages.length,
        qtd_concluidos: prog.concluidos,
        total_checks: prog.total,
        percentual: Math.round(prog.pct * 10) / 10,
      }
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
  const [clients, units, stages, checks] = await Promise.all([
    sql`
      SELECT c.id, c.name,
             COALESCE(ARRAY_AGG(cc.company_id ORDER BY cc.company_id)
                      FILTER (WHERE cc.company_id IS NOT NULL), '{}') AS company_ids,
             -- via to_jsonb: antes da migração as colunas não existem e saem NULL, sem erro
             (to_jsonb(pc) ->> 'status_ok')::boolean AS status_ok,
             to_jsonb(pc) ->> 'comentario' AS comentario,
             (to_jsonb(pc) ->> 'status_em')::timestamptz AS status_em
      FROM proc_project_clients pc
      JOIN clients c ON c.id = pc.client_id
      LEFT JOIN client_companies cc ON cc.client_id = c.id
      WHERE pc.project_id = ${id}
      GROUP BY c.id, c.name, pc.id
      ORDER BY c.name`,
    sql`
      SELECT u.id, u.client_id, u.nome, u.cnpj, u.ativo
      FROM proc_project_units pu JOIN client_units u ON u.id = pu.unit_id
      WHERE pu.project_id = ${id}
      ORDER BY u.nome, u.id`,
    sql`SELECT id, project_id, nome, descricao, ordem, created_at
        FROM proc_stages WHERE project_id = ${id} ORDER BY ordem, id`,
    sql`
      SELECT ck.id, ck.stage_id, ck.client_id, ck.unit_id, ck.concluido, ck.concluido_em, ck.observacao
      FROM proc_stage_checks ck
      JOIN proc_stages s ON s.id = ck.stage_id
      WHERE s.project_id = ${id}`,
  ])
  return {
    project: p[0],
    clients: clients.map((c) => ({ ...c, units: units.filter((u) => u.client_id === c.id) })),
    stages,
    checks,
  }
}

// ── Vínculos de clientes e subclientes (queries para UMA transação) ─────────────────

// Substitui os clientes do projeto; apaga checks e subclientes dos que saíram.
async function queriesClientes(sql, projectId, ids) {
  if (ids.length) {
    const existem = await sql`SELECT id FROM clients WHERE id = ANY(${ids}::int[])`
    if (existem.length !== ids.length) {
      const ok = new Set(existem.map((r) => r.id))
      fail(400, `Cliente(s) inexistente(s): ${ids.filter((x) => !ok.has(x)).join(', ')}`)
    }
  }
  return [
    sql`DELETE FROM proc_stage_checks
        WHERE stage_id IN (SELECT id FROM proc_stages WHERE project_id = ${projectId})
          AND NOT (client_id = ANY(${ids}::int[]))`,
    sql`DELETE FROM proc_project_units pu USING client_units u
        WHERE pu.unit_id = u.id AND pu.project_id = ${projectId}
          AND NOT (u.client_id = ANY(${ids}::int[]))`,
    sql`DELETE FROM proc_project_clients
        WHERE project_id = ${projectId} AND NOT (client_id = ANY(${ids}::int[]))`,
    sql`INSERT INTO proc_project_clients (project_id, client_id)
        SELECT ${projectId}, x FROM unnest(${ids}::int[]) AS x
        ON CONFLICT (project_id, client_id) DO NOTHING`,
  ]
}

// Define os subclientes de UM cliente no projeto. Ver as transições no cabeçalho.
async function queriesUnidades(sql, projectId, clientId, novos, copiar) {
  const us = novos.length
    ? await sql`SELECT id, ativo FROM client_units WHERE id = ANY(${novos}::int[]) AND client_id = ${clientId}`
    : []
  if (us.length !== novos.length) {
    const ok = new Set(us.map((u) => u.id))
    fail(400, `Subcliente(s) que não pertence(m) ao cliente ${clientId}: ${novos.filter((x) => !ok.has(x)).join(', ')}`)
  }
  const inativos = new Set(us.filter((u) => !u.ativo).map((u) => u.id))
  const anteriores = await unidadesNoProjeto(sql, projectId, clientId)
  const novosSet = new Set(novos)
  const antSet = new Set(anteriores)
  const removidos = anteriores.filter((x) => !novosSet.has(x))
  const incluidos = novos.filter((x) => !antSet.has(x))
  if (incluidos.some((x) => inativos.has(x))) fail(400, 'Subcliente inativo não pode ser incluído no projeto')
  if (!removidos.length && !incluidos.length) return []

  const q = []
  if (!anteriores.length) {
    // 0 → N: check passa a ser por subcliente.
    if (copiar) {
      q.push(sql`
        INSERT INTO proc_stage_checks (stage_id, client_id, unit_id, concluido, concluido_em, observacao)
        SELECT ck.stage_id, ck.client_id, x, ck.concluido, ck.concluido_em, ck.observacao
        FROM proc_stage_checks ck CROSS JOIN unnest(${novos}::int[]) AS x
        WHERE ck.client_id = ${clientId} AND ck.unit_id IS NULL
          AND ck.stage_id IN (SELECT id FROM proc_stages WHERE project_id = ${projectId})
        ON CONFLICT (stage_id, client_id, (COALESCE(unit_id, 0))) DO NOTHING`)
    }
    q.push(sql`
      DELETE FROM proc_stage_checks
      WHERE client_id = ${clientId} AND unit_id IS NULL
        AND stage_id IN (SELECT id FROM proc_stages WHERE project_id = ${projectId})`)
  } else if (!novos.length) {
    // N → 0: volta ao check no cliente; concluído onde TODOS os subclientes estavam.
    q.push(sql`
      INSERT INTO proc_stage_checks (stage_id, client_id, unit_id, concluido, concluido_em)
      SELECT ck.stage_id, ${clientId}, NULL, true, MAX(ck.concluido_em)
      FROM proc_stage_checks ck
      WHERE ck.client_id = ${clientId} AND ck.concluido AND ck.unit_id = ANY(${anteriores}::int[])
        AND ck.stage_id IN (SELECT id FROM proc_stages WHERE project_id = ${projectId})
      GROUP BY ck.stage_id
      HAVING COUNT(DISTINCT ck.unit_id) = ${anteriores.length}
      ON CONFLICT (stage_id, client_id, (COALESCE(unit_id, 0))) DO UPDATE SET
        concluido = true, concluido_em = EXCLUDED.concluido_em`)
  }
  if (removidos.length) {
    q.push(sql`
      DELETE FROM proc_stage_checks
      WHERE unit_id = ANY(${removidos}::int[])
        AND stage_id IN (SELECT id FROM proc_stages WHERE project_id = ${projectId})`)
    q.push(sql`DELETE FROM proc_project_units WHERE project_id = ${projectId} AND unit_id = ANY(${removidos}::int[])`)
  }
  if (incluidos.length) {
    q.push(sql`
      INSERT INTO proc_project_units (project_id, unit_id)
      SELECT ${projectId}, x FROM unnest(${incluidos}::int[]) AS x
      ON CONFLICT (project_id, unit_id) DO NOTHING`)
  }
  return q
}

// `units` opcional: [{ client_id, unit_ids: [], copiar }] — só os clientes que mudam.
function lerUnidades(v, clientIds) {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v)) fail(400, 'units deve ser uma lista de { client_id, unit_ids, copiar }')
  return v.map((it) => {
    const clientId = reqId(it?.client_id, 'units[].client_id')
    if (clientIds && !clientIds.includes(clientId)) fail(400, `units: cliente ${clientId} não está entre os clientes do projeto`)
    return { clientId, unitIds: listaDeIds(it?.unit_ids ?? [], 'units[].unit_ids'), copiar: it?.copiar === true }
  })
}

async function aplicarVinculos(sql, projectId, clientIds, units) {
  const q = clientIds ? await queriesClientes(sql, projectId, clientIds) : []
  for (const u of units) q.push(...(await queriesUnidades(sql, projectId, u.clientId, u.unitIds, u.copiar)))
  if (q.length) await sql.transaction(q)
}

// ── Projeto ─────────────────────────────────────────────────────────────────────────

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
  if (ids) await aplicarVinculos(sql, id, ids, [])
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
  if (ids) await aplicarVinculos(sql, id, ids, [])
  return { body: await getProject(sql, id) }
}

async function deleteProject(sql, b) {
  const id = reqId(b.id, 'id')
  const r = await sql`DELETE FROM proc_projects WHERE id = ${id} RETURNING id`
  if (!r.length) fail(404, 'Projeto não encontrado')
  return { body: { success: true, id } }
}

// client_ids (todos) + units opcional (subclientes dos clientes que mudaram), numa transação.
async function setClients(sql, b) {
  const id = reqId(b.project_id, 'project_id')
  await projetoExiste(sql, id)
  const ids = listaDeIds(b.client_ids, 'client_ids')
  await aplicarVinculos(sql, id, ids, lerUnidades(b.units, ids))
  return { body: await getProject(sql, id) }
}

async function setUnits(sql, b) {
  const id = reqId(b.project_id, 'project_id')
  const clientId = reqId(b.client_id, 'client_id')
  await projetoExiste(sql, id)
  const vinc = await sql`SELECT 1 FROM proc_project_clients WHERE project_id = ${id} AND client_id = ${clientId}`
  if (!vinc.length) fail(400, 'Cliente não está vinculado a este projeto')
  await aplicarVinculos(sql, id, null, lerUnidades([{ client_id: clientId, unit_ids: b.unit_ids, copiar: b.copiar }], null))
  return { body: await getProject(sql, id) }
}

// Status manual e comentário do cliente no projeto. Parcial: chave ausente preserva.
// status_ok: true | false | null (não avaliado). status_em só anda quando o status muda.
async function setClientStatus(sql, b) {
  const id = reqId(b.project_id, 'project_id')
  const clientId = reqId(b.client_id, 'client_id')
  const temStatus = b.status_ok !== undefined
  const temComentario = b.comentario !== undefined
  if (!temStatus && !temComentario) fail(400, 'Informe status_ok e/ou comentario')
  if (temStatus && b.status_ok !== null && typeof b.status_ok !== 'boolean') fail(400, 'status_ok deve ser true, false ou null')
  const status = temStatus ? b.status_ok : null
  const comentario = temComentario ? textoOuNull(b.comentario) : null
  await projetoExiste(sql, id)
  const r = await sql`
    UPDATE proc_project_clients SET
      status_em = CASE WHEN ${temStatus}::boolean AND status_ok IS DISTINCT FROM ${status}::boolean
                       THEN now() ELSE status_em END,
      status_ok = CASE WHEN ${temStatus}::boolean THEN ${status}::boolean ELSE status_ok END,
      comentario = CASE WHEN ${temComentario}::boolean THEN ${comentario}::text ELSE comentario END
    WHERE project_id = ${id} AND client_id = ${clientId}
    RETURNING client_id, status_ok, comentario, status_em`
  if (!r.length) fail(400, 'Cliente não está vinculado a este projeto')
  return { body: { client: r[0] } }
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
// null ao desmarcar. `unit_id` obrigatório se o cliente tem subclientes no projeto,
// proibido se não tem.
async function toggleCheck(sql, b) {
  const stageId = reqId(b.stage_id, 'stage_id')
  const clientId = reqId(b.client_id, 'client_id')
  const unitId = b.unit_id === undefined || b.unit_id === null || b.unit_id === '' ? null : reqId(b.unit_id, 'unit_id')
  const stage = await etapaDoProjeto(sql, stageId)
  const vinc = await sql`SELECT 1 FROM proc_project_clients WHERE project_id = ${stage.project_id} AND client_id = ${clientId}`
  if (!vinc.length) fail(400, 'Cliente não está vinculado a este projeto')
  const unidades = await unidadesNoProjeto(sql, stage.project_id, clientId)
  if (unidades.length && !unitId) fail(400, 'Este cliente tem subclientes neste projeto: o check é por subcliente')
  if (unitId && !unidades.includes(unitId)) fail(400, 'Subcliente não está vinculado a este cliente neste projeto')

  const temConcluido = b.concluido !== undefined && b.concluido !== null
  if (temConcluido && typeof b.concluido !== 'boolean') fail(400, 'concluido deve ser true ou false')
  const temObs = b.observacao !== undefined
  if (!temConcluido && !temObs) fail(400, 'Informe concluido e/ou observacao')
  const conc = temConcluido ? b.concluido : null
  const obs = temObs ? textoOuNull(b.observacao) : null

  const r = await sql`
    INSERT INTO proc_stage_checks (stage_id, client_id, unit_id, concluido, concluido_em, observacao)
    VALUES (${stageId}, ${clientId}, ${unitId}, COALESCE(${conc}::boolean, false),
            CASE WHEN ${conc}::boolean THEN now() END, ${obs})
    ON CONFLICT (stage_id, client_id, (COALESCE(unit_id, 0))) DO UPDATE SET
      concluido = COALESCE(${conc}::boolean, proc_stage_checks.concluido),
      concluido_em = CASE
        WHEN COALESCE(${conc}::boolean, proc_stage_checks.concluido)
          THEN COALESCE(CASE WHEN proc_stage_checks.concluido THEN proc_stage_checks.concluido_em END, now())
        ELSE NULL END,
      observacao = CASE WHEN ${temObs}::boolean THEN ${obs} ELSE proc_stage_checks.observacao END
    RETURNING id, stage_id, client_id, unit_id, concluido, concluido_em, observacao`
  return { body: { check: r[0] } }
}

// Marca/desmarca a etapa inteira: cada subcliente vinculado + cada cliente sem subclientes.
async function checkAllStage(sql, b) {
  const stageId = reqId(b.stage_id, 'stage_id')
  if (typeof b.concluido !== 'boolean') fail(400, 'concluido deve ser true ou false')
  const stage = await etapaDoProjeto(sql, stageId)
  const p = stage.project_id
  await sql`
    INSERT INTO proc_stage_checks (stage_id, client_id, unit_id, concluido, concluido_em)
    SELECT ${stageId}, col.client_id, col.unit_id, ${b.concluido}::boolean, CASE WHEN ${b.concluido}::boolean THEN now() END
    FROM (
      SELECT pc.client_id, NULL::int AS unit_id
      FROM proc_project_clients pc
      WHERE pc.project_id = ${p}
        AND NOT EXISTS (SELECT 1 FROM proc_project_units pu JOIN client_units u ON u.id = pu.unit_id
                        WHERE pu.project_id = ${p} AND u.client_id = pc.client_id)
      UNION ALL
      SELECT u.client_id, u.id
      FROM proc_project_units pu
      JOIN client_units u ON u.id = pu.unit_id
      JOIN proc_project_clients pc ON pc.project_id = pu.project_id AND pc.client_id = u.client_id
      WHERE pu.project_id = ${p}
    ) col
    ON CONFLICT (stage_id, client_id, (COALESCE(unit_id, 0))) DO UPDATE SET
      concluido = EXCLUDED.concluido,
      concluido_em = CASE
        WHEN EXCLUDED.concluido
          THEN COALESCE(CASE WHEN proc_stage_checks.concluido THEN proc_stage_checks.concluido_em END, now())
        ELSE NULL END`
  const checks = await sql`
    SELECT ck.id, ck.stage_id, ck.client_id, ck.unit_id, ck.concluido, ck.concluido_em, ck.observacao
    FROM proc_stage_checks ck WHERE ck.stage_id = ${stageId}`
  return { body: { checks } }
}

// ── Subclientes (cadastro global do cliente) ────────────────────────────────────────

async function listUnits(sql, q) {
  const clientId = q.client_id ? reqId(q.client_id, 'client_id') : null
  const units = clientId
    ? await sql`SELECT id, client_id, nome, cnpj, ativo, created_at FROM client_units
                WHERE client_id = ${clientId} ORDER BY ativo DESC, nome, id`
    : await sql`SELECT id, client_id, nome, cnpj, ativo, created_at FROM client_units
                ORDER BY client_id, ativo DESC, nome, id`
  return { units }
}

const cnpjDuplicado = (e) => /client_units_client_cnpj_key/.test(e.message)
const nomeDuplicado = (e) => /client_units_client_nome_key/.test(e.message)
const MSG_NOME_DUP = 'Já existe um subcliente com este nome neste cliente'
function conflitoUnidade(e) {
  if (cnpjDuplicado(e)) fail(409, 'Este CNPJ já está cadastrado como subcliente deste cliente')
  if (nomeDuplicado(e)) fail(409, MSG_NOME_DUP)
  throw e
}

// Nome único por cliente (maiúsculas/acentos/espaços nas pontas não contam). A regra
// mora na função SQL client_unit_nome_chave (migrate-client-units-nome), a mesma do
// índice único — a pré-checagem só dá a mensagem certa antes do INSERT/UPDATE; o
// índice segura a corrida.
async function nomeLivre(sql, clientId, nome, exceto = 0) {
  const r = await sql`
    SELECT 1 FROM client_units
    WHERE client_id = ${clientId} AND id <> ${exceto}
      AND client_unit_nome_chave(nome) = client_unit_nome_chave(${nome})`
  if (r.length) fail(409, MSG_NOME_DUP)
}

async function createUnit(sql, b) {
  const clientId = reqId(b.client_id, 'client_id')
  const nome = nomeObrigatorio(b.nome)
  const cnpj = cnpjOuNull(b.cnpj)
  const c = await sql`SELECT id FROM clients WHERE id = ${clientId}`
  if (!c.length) fail(404, 'Cliente não encontrado')
  await nomeLivre(sql, clientId, nome)
  try {
    const r = await sql`
      INSERT INTO client_units (client_id, nome, cnpj) VALUES (${clientId}, ${nome}, ${cnpj})
      RETURNING id, client_id, nome, cnpj, ativo, created_at`
    return { status: 201, body: { unit: r[0] } }
  } catch (e) {
    conflitoUnidade(e)
  }
}

// Parcial: chave ausente preserva. `ativo: false` inativa (some dos seletores de
// projeto novo; continua nos projetos em que já está). Não há exclusão.
async function updateUnit(sql, b) {
  const id = reqId(b.id, 'id')
  const atual = await sql`SELECT id, client_id FROM client_units WHERE id = ${id}`
  if (!atual.length) fail(404, 'Subcliente não encontrado')
  const temNome = b.nome !== undefined
  const temCnpj = b.cnpj !== undefined
  const temAtivo = b.ativo !== undefined
  if (temAtivo && typeof b.ativo !== 'boolean') fail(400, 'ativo deve ser true ou false')
  const nome = temNome ? nomeObrigatorio(b.nome) : null
  const cnpj = temCnpj ? cnpjOuNull(b.cnpj) : null
  if (temNome) await nomeLivre(sql, atual[0].client_id, nome, id)
  try {
    const r = await sql`
      UPDATE client_units SET
        nome = CASE WHEN ${temNome}::boolean THEN ${nome} ELSE nome END,
        cnpj = CASE WHEN ${temCnpj}::boolean THEN ${cnpj} ELSE cnpj END,
        ativo = CASE WHEN ${temAtivo}::boolean THEN ${temAtivo ? b.ativo : null}::boolean ELSE ativo END
      WHERE id = ${id}
      RETURNING id, client_id, nome, cnpj, ativo, created_at`
    return { body: { unit: r[0] } }
  } catch (e) {
    conflitoUnidade(e)
  }
}

const ESCRITA = {
  'create-project': createProject,
  'update-project': updateProject,
  'delete-project': deleteProject,
  'set-clients': setClients,
  'set-units': setUnits,
  'set-client-status': setClientStatus,
  'create-stage': createStage,
  'update-stage': updateStage,
  'delete-stage': deleteStage,
  'reorder-stages': reorderStages,
  'toggle-check': toggleCheck,
  'check-all-stage': checkAllStage,
  'create-unit': createUnit,
  'update-unit': updateUnit,
}

// Exportado para teste (as ações recebem `sql` por parâmetro).
export { ESCRITA, listProjects, getProject, listUnits, HttpError }

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return
  const sql = neon(process.env.DATABASE_URL)
  const action = req.query.action

  try {
    if (req.method === 'GET') {
      if (action === 'list-projects') return res.status(200).json(await listProjects(sql))
      if (action === 'get-project') return res.status(200).json(await getProject(sql, reqId(req.query.id, 'id')))
      if (action === 'list-units') return res.status(200).json(await listUnits(sql, req.query))
      return res.status(400).json({ error: 'action inválida para GET. Use list-projects, get-project&id= ou list-units' })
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
    // Tabelas/colunas ainda não criadas: orienta em vez de devolver o erro cru do Postgres.
    if (/column "(status_ok|comentario|status_em)"/.test(error.message)) {
      return res.status(503).json({ error: 'Status do cliente não migrado. Rode POST /api/admin?action=migrate-processos-status-cliente.' })
    }
    if (/relation "(client_units|proc_project_units)"|column (ck\.|u\.|pu\.)?"?unit_id"?|ON CONFLICT specification/.test(error.message)) {
      return res.status(503).json({ error: 'Subclientes não migrados. Rode POST /api/admin?action=migrate-processos-sub.' })
    }
    if (/function client_unit_nome_chave/.test(error.message)) {
      return res.status(503).json({ error: 'Regra de nome de subcliente não migrada. Rode POST /api/admin?action=migrate-client-units-nome.' })
    }
    if (/relation "proc_/.test(error.message)) {
      return res.status(503).json({ error: 'Módulo de processos não migrado. Rode POST /api/admin?action=migrate-processos.' })
    }
    console.error('processes:', error)
    return res.status(500).json({ error: error.message })
  }
}
