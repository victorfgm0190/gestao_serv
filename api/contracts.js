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

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return
  const sql = neon(process.env.DATABASE_URL)

  if (req.method === 'GET') {
    const { company_id, client_id } = req.query
    if (client_id) {
      const contracts = await sql`
        SELECT c.*, cl.name as client_name,
               ic.name as invoice_client_name, ic.cpf_cnpj as invoice_client_cpf_cnpj
        FROM contracts c
        JOIN clients cl ON cl.id = c.client_id
        LEFT JOIN clients ic ON ic.id = c.invoice_client_id
        WHERE c.client_id = ${client_id} AND c.is_active = true
        ORDER BY c.id ASC
      `
      return res.status(200).json({ contracts })
    }
    const contracts = await sql`
      SELECT c.*, cl.name as client_name,
             ic.name as invoice_client_name, ic.cpf_cnpj as invoice_client_cpf_cnpj
      FROM contracts c
      JOIN clients cl ON cl.id = c.client_id
      LEFT JOIN clients ic ON ic.id = c.invoice_client_id
      WHERE c.company_id = ${company_id}
      ORDER BY c.is_active DESC, cl.name ASC
    `
    return res.status(200).json({ contracts })
  }

  if (req.method === 'POST') {
    const { company_id, client_id, invoice_client_id, name, billing_type, notes, deslocamento_tipo, cnpj, projeto_split_mode } = req.body
    const n = camposDoContrato(req.body)
    try {
      const result = await sql`
        INSERT INTO contracts (company_id, client_id, name, billing_type, contract_value, victor_fixed, remainder_victor_pct, remainder_fabricio_pct, has_tax, tax_percentage, tax_client_percent, notes, deslocamento_tipo, deslocamento_valor_hora, displacement_hours, cnpj, financial_rule_id, projeto_split_mode, projeto_victor_pct, projeto_victor_fixed, projeto_expenses, require_nf, invoice_client_id)
        VALUES (${company_id}, ${client_id}, ${name}, ${billing_type || 'contract'}, ${n.contract_value}, ${n.victor_fixed}, ${n.remainder_victor_pct}, ${n.remainder_fabricio_pct}, ${n.has_tax}, ${n.tax_percentage}, ${n.tax_client_percent}, ${notes || null}, ${deslocamento_tipo || 'nao_cobrado'}, ${n.deslocamento_valor_hora}, ${n.displacement_hours}, ${cnpj || null}, ${n.financial_rule_id}, ${projeto_split_mode || 'direct_split'}, ${n.projeto_victor_pct}, ${n.projeto_victor_fixed}, ${n.projeto_expenses}, ${n.require_nf}, NULLIF(${tomadorId(invoice_client_id)}::int, ${client_id}::int))
        RETURNING *
      `
      return res.status(201).json({ contract: result[0] })
    } catch (error) {
      return res.status(500).json({ error: error.message })
    }
  }

  if (req.method === 'PATCH') {
    const { id, ...fields } = req.body
    // `t.<col>` = a chave veio no body; `v.<col>` = valor normalizado. Ausente
    // preserva a coluna; enviado vazio limpa (lib/contract-fields.js). Escrito por
    // extenso: o driver do Neon não compõe fragmentos de SQL.
    const { tem: t, v } = patchDoContrato(fields)
    try {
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
          notes                   = CASE WHEN ${t.notes}::boolean                   THEN ${v.notes}::text                      ELSE notes END
        WHERE id = ${id}
        RETURNING *
      `
      if (!result[0]) return res.status(404).json({ error: 'Contrato não encontrado' })
      return res.status(200).json({ contract: result[0] })
    } catch (error) {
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
