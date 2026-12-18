import { neon } from '@neondatabase/serverless'
import { requireAuth } from '../lib/auth.js'
// Números, split, imposto e require_nf: normalização única para POST e PATCH
// (lib/contract-fields.js). '' em coluna numeric derrubava o PATCH inteiro.
// PATCH parcial: campo AUSENTE preserva a coluna, ENVIADO vazio limpa (patchDoContrato).
//
// Tomador da NF (invoice_client_id) quando ele NÃO é o cliente do contrato (ex.: quem
// presta serviço à Bokada mas fatura contra a holding). Vazio, inválido ou igual ao
// próprio cliente grava NULL: "emitir para o cliente base" tem UM jeito de ser escrito.
// ⚠️ É SÓ o tomador da nota. `client_id` continua mandando em rateio Victor/Fabrício,
// regra financeira, recebível e apuração.
import { camposDoContrato, patchDoContrato, tomadorId } from '../lib/contract-fields.js'
import { normalizarMeses, conflitoComFaturados } from '../lib/contract-avulso.js'
import { fimDoBody, conflitoDoFim, chaveMes, vigenciaDoBody } from '../lib/contract-end.js'

const MIGRAR_FIM = 'Encerramento de contrato ainda não migrado: rode POST /api/admin?action=migrate-contract-end.'

// PATCH ?action=encerrar { id, end_month, end_year, end_reason? }
// Grava o último mês cobrável, ended_at e is_active=false. Nada é apagado — exceto, no
// avulso, os meses do calendário DEPOIS do fim e SEM fatura (faturados nunca saem).
// Fim antes da última fatura do contrato → 409.
async function encerrar(sql, req, res) {
  const { id, end_reason } = req.body || {}
  if (!id) return res.status(400).json({ error: 'id é obrigatório.' })
  const b = fimDoBody(req.body)
  if (b.erro) return res.status(400).json({ error: b.erro })
  const ct = await sql`SELECT id, billing_type FROM contracts WHERE id = ${id} LIMIT 1`
  if (!ct.length) return res.status(404).json({ error: 'Contrato não encontrado' })
  const u = await sql`SELECT MAX(year * 100 + month) AS ultima FROM invoices WHERE contract_id = ${id}`
  const conflito = conflitoDoFim(b.fim, u[0]?.ultima)
  if (conflito) return res.status(409).json({ error: conflito.erro, month: conflito.ultima.m, year: conflito.ultima.y })

  const motivo = end_reason == null || String(end_reason).trim() === '' ? null : String(end_reason).trim()
  const k = chaveMes(b.fim.y, b.fim.m)
  let removidos = 0
  if (ct[0].billing_type === 'avulso') {
    try {
      const del = await sql`
        DELETE FROM contract_schedule s
        WHERE s.contract_id = ${id}
          AND s.year * 12 + (s.month - 1) > ${k}
          AND NOT EXISTS (SELECT 1 FROM invoices i
                          WHERE i.contract_id = s.contract_id AND i.year = s.year AND i.month = s.month)
        RETURNING s.year, s.month`
      removidos = del.length
    } catch (e) {
      if (e.code !== '42P01') throw e
    }
  }
  const r = await sql`
    UPDATE contracts SET end_year = ${b.fim.y}, end_month = ${b.fim.m}, end_reason = ${motivo},
                         ended_at = now(), is_active = false
    WHERE id = ${id}
    RETURNING *`
  return res.status(200).json({ contract: r[0], meses_removidos: removidos })
}

// PATCH ?action=reativar { id } → limpa o fim e volta a ativo.
async function reativar(sql, req, res) {
  const { id } = req.body || {}
  if (!id) return res.status(400).json({ error: 'id é obrigatório.' })
  const r = await sql`
    UPDATE contracts SET end_year = NULL, end_month = NULL, end_reason = NULL, ended_at = NULL, is_active = true
    WHERE id = ${id}
    RETURNING *`
  if (!r.length) return res.status(404).json({ error: 'Contrato não encontrado' })
  return res.status(200).json({ contract: r[0] })
}

// Calendário dos contratos avulsos (contract_schedule), com `faturado` = há fatura do
// contrato naquele mês/ano. Tabela ainda não migrada (42P01) → nenhum calendário.
async function calendarios(sql, contractIds) {
  if (!contractIds.length) return new Map()
  let rows = []
  try {
    rows = await sql`
      SELECT s.contract_id, s.year, s.month, s.amount, s.notes,
             EXISTS (SELECT 1 FROM invoices i
                     WHERE i.contract_id = s.contract_id AND i.year = s.year AND i.month = s.month) AS faturado
      FROM contract_schedule s
      WHERE s.contract_id = ANY(${contractIds}::int[])
      ORDER BY s.year, s.month`
  } catch (e) {
    if (e.code !== '42P01') throw e
  }
  const map = new Map()
  for (const r of rows) {
    if (!map.has(r.contract_id)) map.set(r.contract_id, [])
    map.get(r.contract_id).push({ year: r.year, month: r.month, amount: r.amount == null ? null : Number(r.amount), notes: r.notes, faturado: r.faturado })
  }
  return map
}

const comCalendario = async (sql, contracts) => {
  const map = await calendarios(sql, contracts.filter((c) => c.billing_type === 'avulso').map((c) => c.id))
  return contracts.map((c) => (c.billing_type === 'avulso' ? { ...c, schedule: map.get(c.id) || [] } : c))
}

// PUT ?action=schedule { contract_id, year, months:[{ month, amount?, notes? }] }
// Substitui os meses do ANO. Mês com fatura do contrato não sai nem muda de valor (409).
async function salvarCalendario(sql, req, res) {
  const { contract_id, year, months } = req.body || {}
  const ano = parseInt(year, 10)
  if (!contract_id || !(ano >= 2000 && ano <= 2100)) return res.status(400).json({ error: 'contract_id e year são obrigatórios.' })
  const norm = normalizarMeses(months)
  if (norm.erro) return res.status(400).json({ error: norm.erro })
  const ct = await sql`SELECT id, billing_type FROM contracts WHERE id = ${contract_id} LIMIT 1`
  if (!ct.length) return res.status(404).json({ error: 'Contrato não encontrado' })
  if (ct[0].billing_type !== 'avulso' && norm.meses.length) {
    return res.status(400).json({ error: 'Calendário de meses só vale para contrato avulso.' })
  }
  const atuais = (await calendarios(sql, [Number(contract_id)])).get(Number(contract_id)) || []
  const doAno = atuais.filter((a) => a.year === ano)
  const conflito = conflitoComFaturados(doAno, norm.meses)
  if (conflito) return res.status(409).json({ error: conflito.erro, month: conflito.month, year: ano })

  const writes = [sql`DELETE FROM contract_schedule WHERE contract_id = ${contract_id} AND year = ${ano}`]
  for (const m of norm.meses) {
    writes.push(sql`INSERT INTO contract_schedule (contract_id, year, month, amount, notes)
                    VALUES (${contract_id}, ${ano}, ${m.month}, ${m.amount}, ${m.notes})`)
  }
  await sql.transaction(writes)
  const schedule = (await calendarios(sql, [Number(contract_id)])).get(Number(contract_id)) || []
  return res.status(200).json({ schedule })
}

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return
  const sql = neon(process.env.DATABASE_URL)

  if (req.method === 'GET') {
    const { company_id, client_id } = req.query
    if (client_id) {
      const contracts = await sql`
        SELECT c.*, cl.name as client_name,
               ic.name as invoice_client_name, ic.cpf_cnpj as invoice_client_cpf_cnpj,
               (SELECT MAX(i.year * 100 + i.month) FROM invoices i WHERE i.contract_id = c.id) AS ultima_fatura
        FROM contracts c
        JOIN clients cl ON cl.id = c.client_id
        LEFT JOIN clients ic ON ic.id = c.invoice_client_id
        WHERE c.client_id = ${client_id} AND c.is_active = true
        ORDER BY c.id ASC
      `
      return res.status(200).json({ contracts: await comCalendario(sql, contracts) })
    }
    const contracts = await sql`
      SELECT c.*, cl.name as client_name,
             ic.name as invoice_client_name, ic.cpf_cnpj as invoice_client_cpf_cnpj,
             (SELECT MAX(i.year * 100 + i.month) FROM invoices i WHERE i.contract_id = c.id) AS ultima_fatura
      FROM contracts c
      JOIN clients cl ON cl.id = c.client_id
      LEFT JOIN clients ic ON ic.id = c.invoice_client_id
      WHERE c.company_id = ${company_id}
      ORDER BY c.is_active DESC, cl.name ASC
    `
    return res.status(200).json({ contracts: await comCalendario(sql, contracts) })
  }

  if (req.method === 'PUT' && req.query?.action === 'schedule') {
    try {
      return await salvarCalendario(sql, req, res)
    } catch (error) {
      if (error.code === '42P01') return res.status(503).json({ error: 'Calendário de contrato avulso ainda não migrado: rode POST /api/admin?action=migrate-contract-avulso.' })
      return res.status(500).json({ error: error.message })
    }
  }

  if (req.method === 'POST') {
    const { company_id, client_id, invoice_client_id, name, billing_type, notes, deslocamento_tipo, cnpj, projeto_split_mode } = req.body
    const n = camposDoContrato(req.body)
    const vig = vigenciaDoBody(req.body)
    if (vig.erro) return res.status(400).json({ error: vig.erro })
    try {
      const result = await sql`
        INSERT INTO contracts (company_id, client_id, name, billing_type, contract_value, victor_fixed, remainder_victor_pct, remainder_fabricio_pct, has_tax, tax_percentage, tax_client_percent, notes, deslocamento_tipo, deslocamento_valor_hora, displacement_hours, cnpj, financial_rule_id, projeto_split_mode, projeto_victor_pct, projeto_victor_fixed, projeto_expenses, require_nf, invoice_client_id)
        VALUES (${company_id}, ${client_id}, ${name}, ${billing_type || 'contract'}, ${n.contract_value}, ${n.victor_fixed}, ${n.remainder_victor_pct}, ${n.remainder_fabricio_pct}, ${n.has_tax}, ${n.tax_percentage}, ${n.tax_client_percent}, ${notes || null}, ${deslocamento_tipo || 'nao_cobrado'}, ${n.deslocamento_valor_hora}, ${n.displacement_hours}, ${cnpj || null}, ${n.financial_rule_id}, ${projeto_split_mode || 'direct_split'}, ${n.projeto_victor_pct}, ${n.projeto_victor_fixed}, ${n.projeto_expenses}, ${n.require_nf}, NULLIF(${tomadorId(invoice_client_id)}::int, ${client_id}::int))
        RETURNING *
      `
      // Vigência (último mês cobrado) num segundo UPDATE: tolera a coluna não migrada.
      if (vig.fim) {
        const r2 = await sql`UPDATE contracts SET end_year = ${vig.fim.y}, end_month = ${vig.fim.m} WHERE id = ${result[0].id} RETURNING *`
        return res.status(201).json({ contract: r2[0] })
      }
      return res.status(201).json({ contract: result[0] })
    } catch (error) {
      return res.status(500).json({ error: error.message })
    }
  }

  if (req.method === 'PATCH' && ['encerrar', 'reativar'].includes(req.query?.action)) {
    try {
      return req.query.action === 'encerrar' ? await encerrar(sql, req, res) : await reativar(sql, req, res)
    } catch (error) {
      if (error.code === '42703') return res.status(503).json({ error: MIGRAR_FIM })
      return res.status(500).json({ error: error.message })
    }
  }

  if (req.method === 'PATCH') {
    const { id, ...fields } = req.body
    // `t.<col>` = a chave veio no body; `v.<col>` = valor normalizado. Ausente
    // preserva a coluna; enviado vazio limpa (lib/contract-fields.js). Escrito por
    // extenso: o driver do Neon não compõe fragmentos de SQL.
    const { tem: t, v } = patchDoContrato(fields)
    // Vigência: o Salvar da edição grava o último mês cobrado SEM desativar (encerrar
    // é ?action=encerrar). Ausente preserva; vazio = sem fim. Nunca antes da última
    // fatura do contrato (mesma regra do encerrar → 409).
    const vig = vigenciaDoBody(fields)
    if (vig.erro) return res.status(400).json({ error: vig.erro })
    try {
      if (vig.tem && vig.fim) {
        const u = await sql`SELECT MAX(year * 100 + month) AS ultima FROM invoices WHERE contract_id = ${id}`
        const conflito = conflitoDoFim(vig.fim, u[0]?.ultima)
        if (conflito) return res.status(409).json({ error: conflito.erro, month: conflito.ultima.m, year: conflito.ultima.y })
      }
      const result = await sql`
        UPDATE contracts SET
          name                    = CASE WHEN ${t.name}::boolean                    THEN ${v.name}::text                       ELSE name END,
          billing_type            = CASE WHEN ${t.billing_type}::boolean            THEN ${v.billing_type}::text               ELSE billing_type END,
          deslocamento_tipo       = CASE WHEN ${t.deslocamento_tipo}::boolean       THEN ${v.deslocamento_tipo}::text          ELSE deslocamento_tipo END,
          deslocamento_valor_hora = CASE WHEN ${t.deslocamento_valor_hora}::boolean THEN ${v.deslocamento_valor_hora}::numeric ELSE deslocamento_valor_hora END,
          displacement_hours      = CASE WHEN ${t.displacement_hours}::boolean      THEN ${v.displacement_hours}::numeric      ELSE displacement_hours END,
          cnpj                    = CASE WHEN ${t.cnpj}::boolean                    THEN ${v.cnpj}::text                       ELSE cnpj END,
          contract_value          = CASE WHEN ${t.contract_value}::boolean          THEN ${v.contract_value}::numeric          ELSE contract_value END,
          victor_fixed            = CASE WHEN ${t.victor_fixed}::boolean            THEN ${v.victor_fixed}::numeric            ELSE victor_fixed END,
          remainder_victor_pct    = CASE WHEN ${t.remainder_victor_pct}::boolean    THEN ${v.remainder_victor_pct}::numeric    ELSE remainder_victor_pct END,
          remainder_fabricio_pct  = CASE WHEN ${t.remainder_fabricio_pct}::boolean  THEN ${v.remainder_fabricio_pct}::numeric  ELSE remainder_fabricio_pct END,
          has_tax                 = CASE WHEN ${t.has_tax}::boolean                 THEN ${v.has_tax}::boolean                 ELSE has_tax END,
          tax_percentage          = CASE WHEN ${t.tax_percentage}::boolean          THEN ${v.tax_percentage}::numeric          ELSE tax_percentage END,
          tax_client_percent      = CASE WHEN ${t.tax_client_percent}::boolean      THEN ${v.tax_client_percent}::numeric      ELSE tax_client_percent END,
          is_active               = CASE WHEN ${t.is_active}::boolean               THEN ${v.is_active}::boolean               ELSE is_active END,
          financial_rule_id       = CASE WHEN ${t.financial_rule_id}::boolean       THEN ${v.financial_rule_id}::int           ELSE financial_rule_id END,
          projeto_split_mode      = CASE WHEN ${t.projeto_split_mode}::boolean      THEN ${v.projeto_split_mode}::text         ELSE projeto_split_mode END,
          projeto_victor_pct      = CASE WHEN ${t.projeto_victor_pct}::boolean      THEN ${v.projeto_victor_pct}::numeric      ELSE projeto_victor_pct END,
          projeto_victor_fixed    = CASE WHEN ${t.projeto_victor_fixed}::boolean    THEN ${v.projeto_victor_fixed}::numeric    ELSE projeto_victor_fixed END,
          projeto_expenses        = CASE WHEN ${t.projeto_expenses}::boolean        THEN ${v.projeto_expenses}::numeric        ELSE projeto_expenses END,
          -- NULLIF contra a COLUNA client_id (não contra o body): o PATCH não troca o
          -- cliente do contrato, e assim "o tomador é o próprio cliente" cai em NULL.
          invoice_client_id       = CASE WHEN ${t.invoice_client_id}::boolean       THEN NULLIF(${v.invoice_client_id}::int, client_id) ELSE invoice_client_id END,
          -- require_nf ausente ou null preserva: outra tela não religa a NF em silêncio.
          require_nf              = CASE WHEN ${t.require_nf}::boolean              THEN ${v.require_nf}::boolean              ELSE require_nf END,
          notes                   = CASE WHEN ${t.notes}::boolean                   THEN ${v.notes}::text                      ELSE notes END,
          end_year                = CASE WHEN ${vig.tem}::boolean                   THEN ${vig.fim?.y ?? null}::int            ELSE end_year END,
          end_month               = CASE WHEN ${vig.tem}::boolean                   THEN ${vig.fim?.m ?? null}::int            ELSE end_month END
        WHERE id = ${id}
        RETURNING *
      `
      if (!result[0]) return res.status(404).json({ error: 'Contrato não encontrado' })
      return res.status(200).json({ contract: result[0] })
    } catch (error) {
      if (error.code === '42703') return res.status(503).json({ error: MIGRAR_FIM })
      return res.status(500).json({ error: error.message })
    }
  }

  if (req.method === 'DELETE') {
    const { id } = req.body
    await sql`DELETE FROM contracts WHERE id = ${id}`
    return res.status(200).json({ success: true })
  }

  res.status(405).json({ error: 'Method not allowed' })
}
