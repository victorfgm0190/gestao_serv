import { neon } from '@neondatabase/serverless'
import { requireAuth } from '../lib/auth.js'
import { desfazerAbatimentoFiscal } from '../lib/fiscal-unlink.js'
import { contratoComRegra, contratoDosApontamentos } from '../lib/financial-rule.js'
import { apurarCompetencia } from './fiscal-obligations.js'
import { faturaPelaAgenda, TIPOS_CONTRATO_AGENDA } from '../lib/contract-rule.js'
import { ORIGENS, ORDEM_ORIGENS, origemDaCobranca, competenciasDoContrato } from '../lib/billing-pending.js'
import { ehAvulso, valorDoMes, valorProprio, competenciasDoAvulso } from '../lib/contract-avulso.js'
import { fimDoContrato } from '../lib/contract-end.js'
import { tipoDaRegra, valoresDaRegra, chaveData, deslocamentoBruto, ROTULO_COBRANCA, nfAutomatica, nfOverride } from '../lib/billing-type.js'

// Competência fiscal de uma fatura: a data de EMISSÃO da nota, não o mês de referência.
// Mesmo critério de chaveCompetencia() em api/fiscal-obligations.js — uma NF de dezembro
// emitida em janeiro é tributada em janeiro.
function competenciaDaFatura(inv) {
  if (inv.emission_date) {
    const d = new Date(inv.emission_date)
    return { m: d.getUTCMonth() + 1, y: d.getUTCFullYear() }
  }
  return { m: Number(inv.month), y: Number(inv.year) }
}

// Contrato por hora/diária no modo Contrato: calcContrato leria os espelhos do contrato,
// enquanto a Agenda usa a regra — o mesmo serviço com dois cálculos. Ver lib/contract-rule.js.
const ERRO_CONTRATO_AGENDA = 'Contrato por hora/diária deve ser faturado pela Agenda'

const round = (n) => parseFloat((Number(n) || 0).toFixed(2))

// Deriva mês/ano de caixa a partir da data prevista de recebimento (payment_date).
// Sem data, cai na competência (mês/ano do faturamento).
function paymentPeriod(payment_date, fbMonth, fbYear) {
  if (payment_date) {
    const [y, m] = String(payment_date).slice(0, 10).split('-').map(Number)
    if (y && m) return { pmonth: m, pyear: y }
  }
  return { pmonth: fbMonth, pyear: fbYear }
}

// Resolve o % usado na fatura: usa o valor enviado pelo frontend se presente,
// senão cai no valor cadastrado (fallback)
function resolvePct(used, fallback) {
  if (used !== undefined && used !== null && used !== '') return parseFloat(used) || 0
  return parseFloat(fallback) || 0
}

// Split cadastrado. Não usar `|| 50`: um split legítimo de 0% (cliente 100/0)
// é falsy e viraria 50%, pagando Fabrício indevidamente.
function splitPct(value, fallback) {
  const n = parseFloat(value)
  return isNaN(n) ? fallback : n
}

// CONTRATO FIXO (billing_type = 'contract' / 'mensal' / 'avulso')
// `opts.base` troca só o valor base (contrato avulso: o valor do mês, ver
// lib/contract-avulso.js). Ausente → `contract_value`, resultado idêntico ao de sempre.
export function calcContrato(contract, opts = {}) {
  const base = opts.base != null ? (parseFloat(opts.base) || 0) : (parseFloat(contract.contract_value) || 0)
  const victor_fixo = parseFloat(contract.victor_fixed) || 0
  const victor_pct = splitPct(contract.remainder_victor_pct, 50)
  const fab_pct = splitPct(contract.remainder_fabricio_pct, 50)
  const taxClient = resolvePct(opts.tax_client_percent_used, contract.tax_client_percent)
  const taxReal = resolvePct(opts.tax_percentage_used, contract.has_tax ? contract.tax_percentage : 0)

  const nf = taxClient > 0 && taxClient < 100 ? base / (1 - taxClient / 100) : base
  const diff_nf = Math.max(nf - base, 0)              // 100% Victor
  const restante = Math.max(base - victor_fixo, 0)
  const victor_lucro = restante * (victor_pct / 100)
  const fabricio = restante * (fab_pct / 100)
  const victor_total = victor_fixo + victor_lucro + diff_nf
  const tax_amount = nf * (taxReal / 100)             // imposto real pago por Victor (sobre a NF)

  return {
    invoice_value: round(nf),
    contract_value: round(base),
    tax_amount: round(tax_amount),
    tax_percentage_used: taxReal,
    tax_client_percent_used: taxClient,
    victor_service: round(victor_fixo),
    victor_profit: round(victor_lucro),
    victor_tax_diff: round(diff_nf),
    victor_total: round(victor_total),
    fabricio_total: round(fabricio),
  }
}

// CONTRATO POR HORA (billing_type = 'hora' / 'agenda')
// Regra por diária ou por projeto desvia para calcPorUnidade: as horas viram demonstrativo.
export function calcAgenda(entries, rule, opts = {}) {
  if (tipoDaRegra(rule) !== 'hora') return calcPorUnidade(entries, rule, opts)
  const total_hours = entries.reduce((s, e) => s + (parseFloat(e.hours) || 0), 0)
  const valor_hora = parseFloat(rule.hourly_rate) || 0
  const victor_fixo_hora = parseFloat(rule.victor_fixed_per_hour) || 0
  const victor_pct = splitPct(rule.remainder_victor_pct, 50)
  const fab_pct = splitPct(rule.remainder_fabricio_pct, 50)
  const taxReal = resolvePct(opts.tax_percentage_used, rule.has_tax ? rule.tax_percentage : 0)
  const taxClient = resolvePct(opts.tax_client_percent_used, 0)

  // Serviço × deslocamento. gross_value já soma serviço + deslocamento faturado (0 quando
  // 'nao_cobrado', com a taxa de deslocamento correta). Deslocamento = gross - serviço.
  const service_value = entries.reduce((s, e) => s + (parseFloat(e.hours) || 0) * valor_hora, 0)
  const bruto = entries.reduce((s, e) => {
    const g = parseFloat(e.gross_value)
    return s + (isNaN(g) ? (parseFloat(e.hours) || 0) * valor_hora : g)
  }, 0)
  const displacement_value = Math.max(bruto - service_value, 0)

  const tax = bruto * (taxReal / 100)                // imposto real sobre a NF cheia
  const net = bruto - tax                            // líquido total
  // Deslocamento: 100% Victor, FORA do split — mas com imposto proporcional deduzido.
  const displacement_net = displacement_value * (1 - taxReal / 100)
  // Fixo do Victor sobre a hora BRUTA, limitado ao líquido disponível. Sem o teto,
  // quando o fixo iguala o valor/hora (fixo 85 x hora 85) Victor levaria os 850
  // cheios de um bruto do qual o imposto já saiu, deixando-o sem lastro.
  const pool_servico = Math.max(net - displacement_net, 0)
  const victor_servico = Math.min(total_hours * victor_fixo_hora, pool_servico)
  // Só o serviço líquido (net - fixo - deslocamento líquido) é dividido Victor/Fabrício.
  const restante = Math.max(net - victor_servico - displacement_net, 0)
  const victor_lucro = restante * (victor_pct / 100)
  const fabricio = restante * (fab_pct / 100)
  const nf = taxClient > 0 && taxClient < 100 ? bruto / (1 - taxClient / 100) : bruto
  const diff_nf = Math.max(nf - bruto, 0)            // 100% Victor (gross-up do imposto do cliente)
  const victor_total = victor_servico + displacement_net + victor_lucro + diff_nf

  return {
    invoice_value: round(nf),
    contract_value: round(bruto),
    tax_amount: round(tax),
    tax_percentage_used: taxReal,
    tax_client_percent_used: taxClient,
    victor_service: round(victor_servico),
    // Deslocamento líquido (100% Victor) somado ao lucro para os componentes fecharem no total.
    victor_profit: round(victor_lucro + displacement_net),
    victor_tax_diff: round(diff_nf),
    victor_total: round(victor_total),
    fabricio_total: round(fabricio),
    displacement_value: round(displacement_value),
    displacement_net: round(displacement_net),
    total_hours,
  }
}

// AGENDA COM REGRA POR DIÁRIA OU POR PROJETO (fixo mensal).
//
//   diaria  → unidades = datas DISTINTAS das OS selecionadas, menos as datas que já
//             foram cobradas noutra fatura do mesmo contrato (`opts.datasJaFaturadas`).
//             Três OS em duas datas = 2 diárias.
//   projeto → 1 unidade: o fixo mensal. As OS são só demonstrativo.
//
// Deslocamento cobrado continua somado por fora, 100% Victor, como na regra por hora.
//
// Dois modos de imposto, conforme `rule.is_net_value`:
//   false (bruto) → o imposto sai do valor, antes do split — a cascata de calcAgenda;
//   true (líquido, "imposto por fora") → o valor informado é o líquido e base do split;
//             NF = líquido ÷ (1 − imposto%) e a diferença vai 100% ao Victor, para
//             pagar a guia. É a estrutura de calcContrato (SteelDek), com o % de imposto
//             da regra fazendo o gross-up — por isso `tax_client_percent` não se soma.
export function calcPorUnidade(entries, rule, opts = {}) {
  const { tipo, unitario, victor_fixo } = valoresDaRegra(rule)
  const victor_pct = splitPct(rule.remainder_victor_pct, 50)
  const fab_pct = splitPct(rule.remainder_fabricio_pct, 50)
  const taxReal = resolvePct(opts.tax_percentage_used, rule.has_tax ? rule.tax_percentage : 0)
  const liquido = !!rule.is_net_value
  const taxClient = liquido ? 0 : resolvePct(opts.tax_client_percent_used, 0)
  const total_hours = entries.reduce((s, e) => s + (parseFloat(e.hours) || 0), 0)

  const jaFaturadas = opts.datasJaFaturadas || new Set()
  const todasDatas = [...new Set(entries.map((e) => chaveData(e.entry_date)))].sort()
  const datas = tipo === 'diaria' ? todasDatas.filter((d) => !jaFaturadas.has(d)) : []
  const unidades = tipo === 'diaria' ? datas.length : 1

  const service_value = unidades * unitario
  const victor_fixo_total = unidades * victor_fixo
  const displacement_value = entries.reduce((s, e) => s + deslocamentoBruto(e, opts.contrato), 0)
  const base = service_value + displacement_value

  // NF digitada na regra (arredondamento): substitui o gross-up só do serviço; o
  // deslocamento cobrado segue com o automático. Mesmo critério de calcular().
  const override = liquido ? nfOverride(rule) : null
  const nf_unitaria = override ?? nfAutomatica(unitario, liquido ? taxReal : 0)

  let nf, tax, victor_servico, displacement_net, restante
  if (liquido) {
    nf = override != null
      ? unidades * override + nfAutomatica(displacement_value, taxReal)
      : nfAutomatica(base, taxReal)
    tax = nf - base
    displacement_net = displacement_value
    victor_servico = Math.min(victor_fixo_total, service_value)
    restante = Math.max(service_value - victor_servico, 0)
  } else {
    tax = base * (taxReal / 100)
    const net = base - tax
    displacement_net = displacement_value * (1 - taxReal / 100)
    victor_servico = Math.min(victor_fixo_total, Math.max(net - displacement_net, 0))
    restante = Math.max(net - victor_servico - displacement_net, 0)
    nf = taxClient > 0 && taxClient < 100 ? base / (1 - taxClient / 100) : base
  }
  const victor_lucro = restante * (victor_pct / 100)
  const fabricio = restante * (fab_pct / 100)
  // Diferença NF → Victor: no modo líquido é o próprio imposto; no bruto, o gross-up
  // do imposto do cliente (zero quando ele não é cobrado).
  const diff_nf = Math.max(nf - base, 0)
  const victor_total = victor_servico + displacement_net + victor_lucro + diff_nf

  return {
    invoice_value: round(nf),
    contract_value: round(base),
    tax_amount: round(tax),
    tax_percentage_used: taxReal,
    tax_client_percent_used: taxClient,
    victor_service: round(victor_servico),
    victor_profit: round(victor_lucro + displacement_net),
    victor_tax_diff: round(diff_nf),
    victor_total: round(victor_total),
    fabricio_total: round(fabricio),
    displacement_value: round(displacement_value),
    displacement_net: round(displacement_net),
    total_hours,
    cobranca: {
      tipo,
      rotulo: ROTULO_COBRANCA[tipo],
      valor_liquido: liquido,
      unidades,
      valor_unitario: round(unitario),
      nf_unitaria: round(nf_unitaria),
      nf_manual: override != null,
      nf_unitaria_automatica: round(nfAutomatica(unitario, liquido ? taxReal : 0)),
      servico: round(service_value),
      datas,
      datas_ja_faturadas: todasDatas.filter((d) => jaFaturadas.has(d)),
      os: entries.length,
    },
  }
}

// CONTRATO POR PROJETO (billing_type = 'por_projeto') — fatura UMA parcela.
// Imposto sempre primeiro; depois um valor prioritário do Victor sai do líquido
// e só o restante é dividido por %Victor / %Fabrício.
//   percent_victor → prioridade = líquido × projeto_victor_pct
//   fixed_victor   → prioridade = projeto_victor_fixed
//   direct_split   → sem prioridade, divide o líquido inteiro
//   expenses       → prioridade = projeto_expenses (reembolso 100% Victor)
export function calcProjeto(contract, installment, opts = {}) {
  const base = parseFloat(installment.value) || 0
  const victor_pct = splitPct(contract.remainder_victor_pct, 50)
  const fab_pct = splitPct(contract.remainder_fabricio_pct, 50)
  const taxClient = resolvePct(opts.tax_client_percent_used, contract.tax_client_percent)
  const taxReal = resolvePct(opts.tax_percentage_used, contract.has_tax ? contract.tax_percentage : 0)

  const tax_amount = base * (taxReal / 100)   // imposto sempre primeiro
  const net = base - tax_amount

  const mode = contract.projeto_split_mode || 'direct_split'
  let priority = 0
  if (mode === 'percent_victor') priority = net * ((parseFloat(contract.projeto_victor_pct) || 0) / 100)
  else if (mode === 'fixed_victor') priority = parseFloat(contract.projeto_victor_fixed) || 0
  else if (mode === 'expenses') priority = parseFloat(contract.projeto_expenses) || 0
  priority = Math.min(Math.max(priority, 0), net)   // nunca excede o líquido

  const restante = Math.max(net - priority, 0)
  const victor_lucro = restante * (victor_pct / 100)
  const fabricio = restante * (fab_pct / 100)

  const nf = taxClient > 0 && taxClient < 100 ? base / (1 - taxClient / 100) : base
  const diff_nf = Math.max(nf - base, 0)            // gross-up do imposto do cliente → 100% Victor
  const victor_total = priority + victor_lucro + diff_nf

  return {
    invoice_value: round(nf),
    contract_value: round(base),
    tax_amount: round(tax_amount),
    tax_percentage_used: taxReal,
    tax_client_percent_used: taxClient,
    victor_service: round(priority),
    victor_profit: round(victor_lucro),
    victor_tax_diff: round(diff_nf),
    victor_total: round(victor_total),
    fabricio_total: round(fabricio),
    projeto_split_mode: mode,
    net_value: round(net),
  }
}

// A fatura emite nota? Herdado do contrato no momento da emissão e CONGELADO na
// fatura: `require_nf` é dado de competência, e desligar a NF de um contrato hoje não
// pode reescrever notas já emitidas (o mês delas já foi apurado com elas dentro).
// Fatura sem contrato (modelo legado) segue exigindo NF — o default seguro.
// Quem lê isto é api/fiscal-obligations.js: fatura com `false` fica fora de DAS, INSS,
// Fator R, RBT12 e rateio, mas continua em "A Receber" e nos payables normalmente.
async function requireNfDoContrato(sql, contract, contract_id) {
  if (contract) return contract.require_nf !== false
  if (!contract_id) return true
  const rows = await sql`SELECT require_nf FROM contracts WHERE id = ${contract_id} LIMIT 1`
  return rows[0]?.require_nf !== false
}

// Tomador da NF, herdado do contrato e CONGELADO na fatura — pela mesma razão de
// `require_nf` logo acima: trocar o tomador do contrato hoje não pode reescrever
// para quem uma nota já emitida foi endereçada.
//
// NULL significa "emitir para o próprio `client_id` da fatura", inclusive quando o
// contrato aponta para ele — um jeito só de escrever a mesma coisa. Quem lê isto é a
// emissão (api/nfse-emit.js, api/nfse-substituir.js e lib/nfse-setup-check.js),
// sempre por COALESCE(i.invoice_client_id, i.client_id).
//
// ⚠️ Muda SÓ o tomador do documento fiscal. O `client_id` da fatura segue sendo o
// dono do serviço: rateio Victor/Fabrício, regra financeira, recebível, payables e
// apuração continuam todos por ele.
async function tomadorDoContrato(sql, contrato, contract_id, client_id) {
  let alvo = contrato ? contrato.invoice_client_id : null
  if (!contrato && contract_id) {
    const rows = await sql`SELECT invoice_client_id FROM contracts WHERE id = ${contract_id} LIMIT 1`
    alvo = rows[0]?.invoice_client_id ?? null
  }
  if (!alvo) return null
  return Number(alvo) === Number(client_id) ? null : Number(alvo)
}

// Carrega contrato + parcela para uma fatura por projeto. Retorna { error } se algo falhar.
async function loadProjeto(sql, contract_id, installment_id) {
  if (!installment_id) return { error: 'Selecione a parcela a faturar.' }
  const inst = await sql`SELECT * FROM project_installments WHERE id = ${installment_id} LIMIT 1`
  if (!inst.length) return { error: 'Parcela não encontrada' }
  const contracts = await sql`SELECT * FROM contracts WHERE id = ${contract_id || inst[0].contract_id} LIMIT 1`
  if (!contracts.length) return { error: 'Contrato não encontrado' }
  return { installment: inst[0], contract: contracts[0] }
}

// O fixo mensal (regra `projeto`) é cobrado UMA vez por contrato e competência, venha a
// fatura por "Contrato" ou por "Agenda", no POST ou no PUT. Dono único da checagem: antes
// ela só existia na agenda, e gerar pelo modo Contrato depois cobrava o fixo de novo.
// Não há status "estornado" — estornar devolve a fatura a `pendente` e ela continua
// sendo a cobrança do mês; só o DELETE a tira daqui. → { status, error } | null
async function fixoMensalJaFaturado(sql, contrato, month, year, ignorarInvoiceId = null) {
  if (!contrato?.financial_rule_id || !month || !year) return null
  const regras = await sql`SELECT * FROM financial_rules WHERE id = ${contrato.financial_rule_id} LIMIT 1`
  if (!regras.length || tipoDaRegra(regras[0]) !== 'projeto') return null
  const ja = await sql`
    SELECT id FROM invoices
    WHERE contract_id = ${contrato.id} AND month = ${month} AND year = ${year}
      AND id IS DISTINCT FROM ${ignorarInvoiceId}
    ORDER BY id LIMIT 1`
  if (!ja.length) return null
  const mm = String(month).padStart(2, '0')
  return { status: 409, error: `Fixo mensal de ${mm}/${year} já faturado na fatura #${ja[0].id}.` }
}

// Contrato AVULSO: a base da fatura é o valor do mês no calendário (contract_schedule).
// Mês fora do calendário não fatura (422); mês já faturado não fatura de novo (409);
// `valorEnviado` (o que o card/modal mostrou) diferente do calendário → 409, para a
// fatura nunca divergir do que o usuário viu. Contrato que não é avulso → { base: undefined }
// e calcContrato segue com `contract_value`.
async function baseDoAvulso(sql, contrato, month, year, { ignorarInvoiceId = null, valorEnviado } = {}) {
  if (!ehAvulso(contrato)) return { base: undefined }
  const mm = String(month).padStart(2, '0')
  const schedule = await sql`
    SELECT year, month, amount, notes FROM contract_schedule
    WHERE contract_id = ${contrato.id} AND year = ${year} AND month = ${month}`
  const v = valorDoMes(contrato, schedule, year, month)
  if (!v.agendado) {
    return { status: 422, error: `${mm}/${year} não está marcado no calendário do contrato avulso "${contrato.name}". Marque o mês em Contratos.` }
  }
  const dup = await sql`
    SELECT id FROM invoices
    WHERE contract_id = ${contrato.id} AND month = ${month} AND year = ${year}
      AND id IS DISTINCT FROM ${ignorarInvoiceId}
    ORDER BY id LIMIT 1`
  if (dup.length) return { status: 409, error: `${mm}/${year} do contrato avulso já faturado na fatura #${dup[0].id}.` }
  const enviado = valorProprio(valorEnviado)
  if (enviado != null && Math.abs(enviado - v.base) >= 0.005) {
    return { status: 409, error: `O valor de ${mm}/${year} no calendário do contrato é R$ ${v.base.toFixed(2)}, não R$ ${enviado.toFixed(2)}. Recarregue a tela.` }
  }
  return { base: v.base }
}

// Fatura por agenda: resolve contrato + regra e calcula. Compartilhado por POST, PUT e
// pela prévia (`?action=preview`), para que o demonstrativo da tela seja o MESMO
// cálculo que é gravado.
// → { calc, contrato } | { status, error }
async function calcularFaturaAgenda(sql, { company_id, contract_id, time_entry_ids, month, year, ignorarInvoiceId = null, tax_percentage_used, tax_client_percent_used }) {
  // A regra sai do contrato, nunca do cliente — ver lib/financial-rule.js.
  const ids = (time_entry_ids || []).map(Number).filter(Boolean)
  const entries = ids.length ? await sql`SELECT * FROM time_entries WHERE id = ANY(${ids}::int[])` : []
  const alvo = contract_id ? { contract_id } : contratoDosApontamentos(entries)
  if (alvo.error) return { status: 422, error: alvo.error }
  const resolvido = await contratoComRegra(sql, alvo.contract_id, { company_id })
  if (resolvido.error) return { status: 422, error: resolvido.error }
  const { contrato, rule } = resolvido
  const tipo = tipoDaRegra(rule)

  if (tipo === 'hora' && !entries.length) return { status: 422, error: 'Selecione ao menos um apontamento.' }

  let datasJaFaturadas = new Set()
  if (tipo === 'diaria') {
    // Uma data = uma diária, inclusive ENTRE faturas: a OS esquecida de um dia que já
    // foi cobrado não pode gerar uma segunda diária na fatura seguinte.
    const rows = await sql`
      SELECT DISTINCT te.entry_date
      FROM invoices i
      JOIN time_entries te ON te.id = ANY(i.time_entry_ids)
      WHERE te.contract_id = ${contrato.id}
        AND i.id IS DISTINCT FROM ${ignorarInvoiceId}`
    datasJaFaturadas = new Set(rows.map((r) => chaveData(r.entry_date)))
  }

  if (tipo === 'projeto') {
    const dup = await fixoMensalJaFaturado(sql, contrato, month, year, ignorarInvoiceId)
    if (dup) return dup
  }

  const calc = calcAgenda(entries, rule, { tax_percentage_used, tax_client_percent_used, contrato, datasJaFaturadas })
  if (tipo === 'diaria' && calc.cobranca.unidades === 0) {
    return { status: 422, error: 'Todas as datas das OS selecionadas já foram cobradas em outra fatura deste contrato.' }
  }
  return { calc, contrato }
}

// Pendências de faturamento do período — VISÃO CALCULADA, não grava nada.
// Regras de agrupamento/origem em lib/billing-pending.js; o valor de cada grupo sai
// de calcularFaturaAgenda / calcContrato, os mesmos que o POST usa — o botão
// "Faturar" manda exatamente esses ids e gera a mesma conta.
//
//   agenda_hora / agenda_diaria — OS de contrato hora/dia sem fatura (id fora de todo
//       `time_entry_ids`), uma por contrato + mês da OS. OS de contrato fixo não entram:
//       são demonstrativo, cobradas pela fatura do contrato.
//   encerrado — contrato com fim (lib/contract-end.js) entra até o fim; OS já lançadas
//       nele continuam aparecendo (a consulta de OS não olha is_active).
//   contrato (avulso) — todo mês do calendário (contract_schedule) sem fatura, até o fim
//       do contrato, inclusive meses futuros (sem teto no mês corrente, igual ao mensal);
//       base = valor do mês (lib/contract-avulso.js).
//   contrato — contrato fixo ativo (mensal/contract) sem fatura na competência, em
//       todo mês M com início (criação ou 1ª fatura) ≤ M ≤ fim (sem fim = sem limite,
//       inclusive meses futuros). Virtual: nada é gravado; contract_months não participa.
//   requires_nf — `contracts.require_nf`, a mesma fonte que a fatura congela no POST.
async function pendenciasDoPeriodo(sql, { company_id, year, month, client_id }) {
  const mes = Number(month) || null
  const ano = Number(year) || new Date().getFullYear()
  const cli = client_id ? Number(client_id) : null

  const [entradas, contratosFixos] = await Promise.all([
    sql`
      SELECT te.id, te.client_id, te.contract_id, te.entry_date, te.hours, te.description,
             c.name AS client_name, ct.name AS contract_name, ct.billing_type AS contract_billing_type,
             ct.require_nf
      FROM time_entries te
      LEFT JOIN clients c ON c.id = te.client_id
      LEFT JOIN contracts ct ON ct.id = te.contract_id
      WHERE te.company_id = ${company_id}
        AND EXTRACT(YEAR FROM te.entry_date) = ${ano}
        AND (${mes}::int IS NULL OR EXTRACT(MONTH FROM te.entry_date) = ${mes}::int)
        AND (${cli}::int IS NULL OR te.client_id = ${cli}::int)
        AND (ct.id IS NULL OR ct.billing_type = ANY(${TIPOS_CONTRATO_AGENDA}::text[]))
        AND NOT EXISTS (SELECT 1 FROM invoices i WHERE te.id = ANY(i.time_entry_ids))
      ORDER BY te.entry_date, te.id`,
    sql`
      SELECT ct.*, c.name AS client_name,
             LEAST(date_trunc('month', ct.created_at AT TIME ZONE 'America/Sao_Paulo')::date,
                   (SELECT MIN(make_date(i.year, i.month, 1)) FROM invoices i WHERE i.contract_id = ct.id)) AS inicio,
             (SELECT COALESCE(array_agg(i.year * 100 + i.month), '{}') FROM invoices i
               WHERE i.company_id = ct.company_id AND i.year = ${ano}
                 AND (i.contract_id = ct.id
                      -- faturas antigas sem contrato registrado cobrem o fixo do cliente
                      OR (i.contract_id IS NULL AND i.client_id = ct.client_id AND i.billing_type = 'contract'))) AS faturadas
      FROM contracts ct
      LEFT JOIN clients c ON c.id = ct.client_id
      -- Encerrado (fim preenchido) entra: os meses até o fim podem estar devidos.
      -- to_jsonb: tolera a coluna antes de POST /api/admin?action=migrate-contract-end.
      WHERE ct.company_id = ${company_id} AND (ct.is_active = true OR (to_jsonb(ct)->>'end_year') IS NOT NULL)
        AND ct.billing_type IN ('mensal', 'contract')
        AND (${cli}::int IS NULL OR ct.client_id = ${cli}::int)
      ORDER BY c.name, ct.id`,
  ])

  // Agenda: agrupa por contrato + mês da OS.
  const grupos = new Map()
  for (const e of entradas) {
    const d = chaveData(e.entry_date)
    const [y, m] = d.split('-').map(Number)
    const k = `${e.contract_id || 'sem'}-${y}-${m}`
    if (!grupos.has(k)) grupos.set(k, { e, month: m, year: y, entries: [] })
    grupos.get(k).entries.push({ id: e.id, entry_date: d, hours: Number(e.hours) || 0, description: e.description || '' })
  }

  const agenda = await Promise.all([...grupos.entries()].map(async ([key, g]) => {
    const ids = g.entries.map((x) => x.id)
    const base = {
      key: `agenda-${key}`,
      origem: origemDaCobranca({ contract_billing_type: g.e.contract_billing_type || 'hora' }),
      client_id: g.e.client_id, client_name: g.e.client_name,
      contract_id: g.e.contract_id, contract_name: g.e.contract_name,
      month: g.month, year: g.year,
      time_entry_ids: ids, entries: g.entries, qtd_os: ids.length,
      horas: round(g.entries.reduce((s, x) => s + x.hours, 0)),
      requires_nf: g.e.require_nf !== false,
    }
    if (!g.e.contract_id) return { ...base, ...valores(null), aviso: 'OS sem contrato — vincule o contrato no Apontamento.' }
    const r = await calcularFaturaAgenda(sql, { company_id, contract_id: g.e.contract_id, time_entry_ids: ids, month: g.month, year: g.year })
    if (r.error) return { ...base, ...valores(null), aviso: r.error }
    return { ...base, ...valores(r.calc), dias: r.calc.cobranca?.tipo === 'diaria' ? r.calc.cobranca.unidades : null }
  }))

  // Contrato avulso: só os meses do calendário. Tolerante à tabela ainda não migrada
  // (POST /api/admin?action=migrate-contract-avulso): sem ela, não há avulso a cobrar.
  let avulsos = []
  try {
    avulsos = await sql`
      SELECT ct.*, c.name AS client_name,
             (SELECT COALESCE(json_agg(json_build_object('year', s.year, 'month', s.month, 'amount', s.amount, 'notes', s.notes)), '[]')
                FROM contract_schedule s WHERE s.contract_id = ct.id AND s.year = ${ano}) AS schedule,
             (SELECT COALESCE(array_agg(i.year * 100 + i.month), '{}') FROM invoices i
               WHERE i.contract_id = ct.id AND i.year = ${ano}) AS faturadas
      FROM contracts ct
      LEFT JOIN clients c ON c.id = ct.client_id
      WHERE ct.company_id = ${company_id} AND (ct.is_active = true OR (to_jsonb(ct)->>'end_year') IS NOT NULL) AND ct.billing_type = 'avulso'
        AND (${cli}::int IS NULL OR ct.client_id = ${cli}::int)
      ORDER BY c.name, ct.id`
  } catch (e) {
    if (e.code !== '42P01') throw e
  }

  // Contrato fixo: uma pendência por competência sem fatura.
  const contrato = []
  for (const ct of contratosFixos) {
    const ini = ct.inicio ? chaveData(ct.inicio).split('-').map(Number) : null
    const faturadas = new Set((ct.faturadas || []).map(Number))
    // Sem teto no mês corrente: o mensal propaga até o fim (ou para sempre, sem fim).
    const comps = competenciasDoContrato({ inicio: ini && { y: ini[0], m: ini[1] }, fim: fimDoContrato(ct), year: ano, month: mes })
      .filter((c) => !faturadas.has(c.year * 100 + c.month))
    if (!comps.length) continue
    const calc = calcContrato(ct)
    for (const c of comps) {
      contrato.push({
        key: `contrato-${ct.id}-${c.year}-${c.month}`,
        origem: ORIGENS.CONTRATO,
        client_id: ct.client_id, client_name: ct.client_name,
        contract_id: ct.id, contract_name: ct.name,
        month: c.month, year: c.year,
        time_entry_ids: [], entries: [], qtd_os: 0, horas: 0,
        requires_nf: ct.require_nf !== false,
        ...valores(calc),
      })
    }
  }

  for (const ct of avulsos) {
    const comps = competenciasDoAvulso({
      // Sem teto no mês corrente: o calendário manda (até o fim do contrato).
      schedule: ct.schedule, year: ano, month: mes,
      faturadas: new Set((ct.faturadas || []).map(Number)),
      fim: fimDoContrato(ct),
    })
    for (const c of comps) {
      const { base } = valorDoMes(ct, ct.schedule, c.year, c.month)
      contrato.push({
        key: `avulso-${ct.id}-${c.year}-${c.month}`,
        origem: ORIGENS.CONTRATO,
        avulso: true,
        valor_mes: base,
        notas_mes: c.notes,
        client_id: ct.client_id, client_name: ct.client_name,
        contract_id: ct.id, contract_name: ct.name,
        month: c.month, year: c.year,
        time_entry_ids: [], entries: [], qtd_os: 0, horas: 0,
        requires_nf: ct.require_nf !== false,
        ...valores(calcContrato(ct, { base })),
      })
    }
  }

  const ordem = (p) => ORDEM_ORIGENS.indexOf(p.origem)
  return [...agenda, ...contrato].sort((a, b) =>
    (b.year * 100 + b.month) - (a.year * 100 + a.month)
    || String(a.client_name || '').localeCompare(String(b.client_name || ''))
    || ordem(a) - ordem(b))
}

// Demonstrativo de uma pendência, nos mesmos campos do card de fatura.
function valores(calc) {
  if (!calc) return { valor_nf: 0, imposto: 0, liquido: 0, victor_service: 0, victor_profit: 0, victor_tax_diff: 0, victor_total: 0, fabricio_total: 0, breakdown: null }
  return {
    valor_nf: calc.invoice_value,
    imposto: calc.tax_amount,
    liquido: round(calc.invoice_value - calc.tax_amount),
    victor_service: calc.victor_service,
    victor_profit: calc.victor_profit,
    victor_tax_diff: calc.victor_tax_diff,
    victor_total: calc.victor_total,
    fabricio_total: calc.fabricio_total,
    breakdown: calc,
  }
}
export default async function handler(req, res) {
  if (!requireAuth(req, res)) return
  const sql = neon(process.env.DATABASE_URL)

  if (req.method === 'GET' && req.query.action === 'pending') {
    const { company_id, year, month, client_id } = req.query
    if (!company_id) return res.status(400).json({ error: 'company_id é obrigatório' })
    try {
      const pending = await pendenciasDoPeriodo(sql, { company_id, year, month, client_id })
      return res.status(200).json({ pending })
    } catch (error) {
      return res.status(500).json({ error: error.message })
    }
  }

  if (req.method === 'GET') {
    const { company_id, client_id, year } = req.query
    // contract_billing_type → origem do card (Agenda hora/diária × Contrato);
    // contract_require_nf → fallback do card Com/Sem nota quando a fatura não congelou require_nf;
    // nfse_status → selo "aguardando NF". Mesma escolha de nota de api/time-entries.js:
    // vigente → cancelada mais recente → erro mais recente; `substituida` nunca.
    const invoices = await sql`
      SELECT i.*, c.name as client_name, ct.name as contract_name, ct.billing_type AS contract_billing_type,
             ct.require_nf AS contract_require_nf,
             nf.status AS nfse_status
      FROM invoices i
      LEFT JOIN clients c ON c.id = i.client_id
      LEFT JOIN contracts ct ON ct.id = i.contract_id
      LEFT JOIN LATERAL (
        SELECT CASE WHEN ne.cancelled_at IS NOT NULL THEN 'cancelada' ELSE ne.status END AS status
        FROM nfse_emissions ne
        WHERE ne.invoice_id = i.id AND ne.status <> 'substituida'
        ORDER BY CASE
                   WHEN ne.cancelled_at IS NULL AND ne.status IN ('autorizada', 'enviada') THEN 0
                   WHEN ne.status = 'cancelada' OR ne.cancelled_at IS NOT NULL THEN 1
                   ELSE 2
                 END,
                 ne.id DESC
        LIMIT 1
      ) nf ON true
      WHERE i.company_id = ${company_id}
        AND (${client_id || null}::int IS NULL OR i.client_id = ${client_id || null}::int)
        AND (${client_id || null}::int IS NOT NULL OR i.year = ${Number(year) || new Date().getFullYear()})
      ORDER BY i.year DESC, i.month DESC, c.name ASC`
    return res.status(200).json({ invoices })
  }

  if (req.method === 'POST' && req.query.action === 'preview') {
    // Prévia do demonstrativo de uma fatura por agenda. Não grava nada.
    const { id, company_id, contract_id, month, year, time_entry_ids, tax_percentage_used, tax_client_percent_used } = req.body || {}
    try {
      const r = await calcularFaturaAgenda(sql, { company_id, contract_id, time_entry_ids, month, year, ignorarInvoiceId: id || null, tax_percentage_used, tax_client_percent_used })
      if (r.error) return res.status(r.status).json({ error: r.error })
      return res.status(200).json({ breakdown: r.calc })
    } catch (error) {
      return res.status(500).json({ error: error.message })
    }
  }

  if (req.method === 'POST') {
    const { company_id, client_id, contract_id, month, year, invoice_number, billing_type, time_entry_ids, installment_id, notes, tax_percentage_used, tax_client_percent_used, payment_date, emission_date, contract_value_used } = req.body
    try {
      let calc
      let contrato = null
      // Contrato efetivo da fatura. Na agenda pode não vir do modal (o seletor não é
      // obrigatório) e ser derivado dos apontamentos — daí ser `let`. O valor final é
      // o que vai para `invoices.contract_id`, o que impede novas faturas órfãs como
      // as 11 antigas que ficaram sem nenhum contrato registrado.
      let contratoId = contract_id || null
      if (billing_type === 'projeto') {
        const loaded = await loadProjeto(sql, contract_id, installment_id)
        if (loaded.error) return res.status(400).json({ error: loaded.error })
        if (loaded.installment.invoice_id) {
          return res.status(400).json({ error: 'Esta parcela já foi faturada.' })
        }
        contrato = loaded.contract
        contratoId = loaded.contract.id
        calc = calcProjeto(loaded.contract, loaded.installment, { tax_percentage_used, tax_client_percent_used })
      } else if (billing_type === 'contract') {
        const contracts = await sql`SELECT * FROM contracts WHERE id = ${contract_id} LIMIT 1`
        if (!contracts.length) return res.status(404).json({ error: 'Contrato não encontrado' })
        contrato = contracts[0]
        if (faturaPelaAgenda(contrato)) return res.status(400).json({ error: ERRO_CONTRATO_AGENDA })
        const dup = await fixoMensalJaFaturado(sql, contrato, month, year)
        if (dup) return res.status(dup.status).json({ error: dup.error })
        const av = await baseDoAvulso(sql, contrato, month, year, { valorEnviado: contract_value_used })
        if (av.error) return res.status(av.status).json({ error: av.error })
        calc = calcContrato(contracts[0], { tax_percentage_used, tax_client_percent_used, base: av.base })
      } else {
        const r = await calcularFaturaAgenda(sql, { company_id, contract_id: contratoId, time_entry_ids, month, year, tax_percentage_used, tax_client_percent_used })
        if (r.error) return res.status(r.status).json({ error: r.error })
        contrato = r.contrato
        contratoId = r.contrato.id
        calc = r.calc
      }

      const require_nf = await requireNfDoContrato(sql, contrato, contratoId)
      const invoiceClientId = await tomadorDoContrato(sql, contrato, contratoId, client_id)
      const { pmonth, pyear } = paymentPeriod(payment_date, month, year)

      // Os ids são reservados antes das escritas. Motivo: a fatura precisa do
      // receivable_id e a descrição do recebível precisa do id da fatura —
      // dependência circular que um array de escritas não resolve. Conhecendo
      // os dois ids de antemão, o UPDATE de ligação some e as escritas cabem
      // numa transação única (antes eram 4 statements soltos: falhar no meio
      // deixava fatura órfã sem recebível).
      const seq = await sql`
        SELECT nextval(pg_get_serial_sequence('invoices','id')) AS inv_id,
               nextval(pg_get_serial_sequence('receivables','id')) AS rec_id`
      const invId = Number(seq[0].inv_id)
      const recId = Number(seq[0].rec_id)
      const descricao = `Fatura ${invoice_number || '#' + invId} - ${month}/${year}`

      const writes = [
        sql`
          INSERT INTO invoices (id, company_id, client_id, contract_id, month, year, invoice_number, invoice_value, contract_value, tax_amount, victor_service, victor_profit, victor_tax_diff, victor_total, fabricio_total, billing_type, time_entry_ids, notes, payment_date, emission_date, receivable_id, require_nf, invoice_client_id)
          VALUES (${invId}, ${company_id}, ${client_id}, ${contratoId}, ${month}, ${year}, ${invoice_number||null}, ${calc.invoice_value}, ${calc.contract_value}, ${calc.tax_amount}, ${calc.victor_service}, ${calc.victor_profit}, ${calc.victor_tax_diff}, ${calc.victor_total}, ${calc.fabricio_total}, ${billing_type||'contract'}, ${time_entry_ids||null}, ${notes||null}, ${payment_date||null}, ${emission_date||null}, ${recId}, ${require_nf}, ${invoiceClientId})
          RETURNING *
        `,
        sql`
          INSERT INTO receivables (id, company_id, client_id, month, year, description, amount, notes, origin, payment_month, payment_year)
          VALUES (${recId}, ${company_id}, ${client_id}, ${month}, ${year}, ${descricao}, ${calc.invoice_value}, ${notes||null}, 'faturamento', ${pmonth}, ${pyear})
          RETURNING *
        `,
      ]

      if (billing_type === 'projeto') {
        writes.push(sql`UPDATE project_installments SET invoice_id = ${invId}, status = 'faturado' WHERE id = ${installment_id}`)
      }

      const results = await sql.transaction(writes)

      // A NF entrou: a competência dela precisa ser reapurada com as tabelas reais
      // (DAS pela alíquota efetiva do Simples, INSS sobre o pró-labore, honorários),
      // e as linhas fiscais da aba Pagar Victor, ressincronizadas.
      //
      // A apuração é do MÊS INTEIRO, não desta nota. É a única forma correta: o DAS
      // depende do faturamento do mês e da RBT12, o INSS tem piso mensal e os honorários
      // são um valor fechado por mês. Calcular por NF faria duas notas no mesmo mês
      // gerarem dois pisos de INSS e dois honorários, e deixaria o DAS da primeira
      // desatualizado assim que a segunda fosse emitida.
      //
      // Best-effort de propósito: faturar não pode falhar porque a apuração recusou.
      // O caso normal de recusa é 409 (mês já distribuído nos payables do Victor), que
      // exige estorno consciente — a fatura fica gravada e o aviso volta na resposta.
      const comp = competenciaDaFatura(results[0][0])
      let apuracao = null
      try {
        const r = await apurarCompetencia(sql, company_id, comp.m, comp.y)
        apuracao = r.status === 200
          ? { ok: true, competencia: comp, ...r.payload.apuracao, linhas_fiscais: r.payload.linhas_fiscais }
          : { ok: false, competencia: comp, error: r.payload?.error || 'Não foi possível reapurar a competência.' }
      } catch (e) {
        apuracao = { ok: false, competencia: comp, error: e.message }
      }

      return res.status(201).json({ invoice: results[0][0], receivable: results[1][0], breakdown: calc, apuracao })
    } catch (error) {
      return res.status(500).json({ error: error.message })
    }
  }

  if (req.method === 'PATCH') {
    const { id, status, paid_at } = req.body
    try {
      const invoices = await sql`SELECT * FROM invoices WHERE id = ${id} LIMIT 1`
      if (!invoices.length) return res.status(404).json({ error: 'Fatura não encontrada' })
      const inv = invoices[0]

      if (status === 'estorno') {
        if (inv.status !== 'recebido') {
          return res.status(400).json({ error: 'Apenas faturas recebidas podem ser estornadas.' })
        }
        // Bloquear estorno se algum payable gerado já foi pago
        const fabPago = await sql`SELECT id FROM payables_fabricio WHERE invoice_id = ${id} AND status = 'pago' LIMIT 1`
        const vicPago = await sql`SELECT id FROM payables_victor WHERE invoice_id = ${id} AND status = 'pago' LIMIT 1`
        if (fabPago.length || vicPago.length) {
          return res.status(400).json({ error: 'Não é possível estornar. Os lançamentos de Pagar Fabrício e/ou Pagar Victor já foram pagos. Desfaça os pagamentos primeiro.' })
        }
        // Reverter receivable
        if (inv.receivable_id) {
          await sql`UPDATE receivables SET status='pendente', paid_at=NULL, paid_amount=NULL WHERE id=${inv.receivable_id}`
        }
        // Desfaz o abatimento fiscal antes de apagar os payables. A trava acima só
        // recusa payable com status 'pago'; um payable PARCIALMENTE consumido pela
        // distribuição passava direto e a obrigação ficava quitada sem lastro.
        const vicIds = await sql`SELECT id FROM payables_victor WHERE invoice_id = ${id}`
        const fabIds = await sql`SELECT id FROM payables_fabricio WHERE invoice_id = ${id}`
        await desfazerAbatimentoFiscal(sql, vicIds.map(r=>r.id), { ignorarPayables: vicIds.map(r=>r.id) })
        // Pagamentos primeiro: payable_payments.payable_id NÃO tem FK, então apagar o
        // payable direto deixava os pagamentos órfãos, invisíveis e insomáveis.
        if (vicIds.length) await sql`DELETE FROM payable_payments WHERE payable_type='victor' AND payable_id = ANY(${vicIds.map(r=>r.id)})`
        if (fabIds.length) await sql`DELETE FROM payable_payments WHERE payable_type='fabricio' AND payable_id = ANY(${fabIds.map(r=>r.id)})`
        // Remover payables gerados por esta fatura
        await sql`DELETE FROM payables_fabricio WHERE invoice_id = ${id}`
        await sql`DELETE FROM payables_victor WHERE invoice_id = ${id}`
        // Liberar a parcela do projeto para ser faturada de novo
        await sql`UPDATE project_installments SET invoice_id = NULL, status = 'pendente' WHERE invoice_id = ${id}`
        // Reverter status da fatura, com o rastro do estorno preservado em notes.
        await sql`
          UPDATE invoices SET
            status = 'pendente',
            notes = COALESCE(NULLIF(notes,'') || ' | ', '') || 'Estornado em ' ||
                    to_char(now() AT TIME ZONE 'America/Sao_Paulo','DD/MM/YYYY HH24:MI')
          WHERE id = ${id}`
        return res.status(200).json({ success: true, action: 'estorno' })
      }

      await sql`UPDATE invoices SET status = ${status} WHERE id = ${id}`

      if (status === 'recebido' && inv.receivable_id) {
        await sql`UPDATE receivables SET status='pago', paid_at=${paid_at}, paid_amount=${inv.invoice_value} WHERE id=${inv.receivable_id}`

        const clients = await sql`SELECT name FROM clients WHERE id = ${inv.client_id} LIMIT 1`
        const client_name = clients[0]?.name || 'Cliente'
        const desc = `${client_name} - ${inv.month}/${inv.year}`
        // Mês de caixa = data real do recebimento (paid_at); depois payment_date da fatura; por fim competência.
        const { pmonth, pyear } = paymentPeriod(paid_at || inv.payment_date, inv.month, inv.year)

        await sql`INSERT INTO payables_fabricio (company_id, client_id, month, year, description, amount, origin, invoice_id, payment_month, payment_year) VALUES (${inv.company_id}, ${inv.client_id}, ${inv.month}, ${inv.year}, ${desc}, ${inv.fabricio_total}, 'faturamento', ${inv.id}, ${pmonth}, ${pyear})`

        await sql`INSERT INTO payables_victor (company_id, client_id, month, year, description, service_amount, profit_amount, total_amount, origin, invoice_id, payment_month, payment_year) VALUES (${inv.company_id}, ${inv.client_id}, ${inv.month}, ${inv.year}, ${desc}, ${inv.victor_service}, ${parseFloat(inv.victor_profit)+parseFloat(inv.victor_tax_diff)}, ${inv.victor_total}, 'faturamento', ${inv.id}, ${pmonth}, ${pyear})`
      }

      return res.status(200).json({ success: true })
    } catch (error) {
      return res.status(500).json({ error: error.message })
    }
  }

  if (req.method === 'PUT') {
    // `client_id` saiu do destructure: só existia para buscar a regra pelo cliente.
    // A fatura não pode trocar de cliente numa edição de qualquer forma.
    const { id, invoice_number, notes, billing_type, time_entry_ids, installment_id, contract_id, tax_percentage_used, tax_client_percent_used, payment_date, emission_date, contract_value_used } = req.body
    try {
      const invoices = await sql`SELECT * FROM invoices WHERE id = ${id} LIMIT 1`
      if (!invoices.length) return res.status(404).json({ error: 'Fatura não encontrada' })
      const inv = invoices[0]

      if (inv.status === 'recebido') {
        return res.status(400).json({ error: 'Não é possível editar uma fatura já recebida. Estorne primeiro.' })
      }

      let calc
      let contrato = null
      let contratoId = contract_id || inv.contract_id || null
      if (billing_type === 'projeto') {
        // Sem installment_id no body, recalcula em cima da parcela já vinculada à fatura.
        let instId = installment_id
        if (!instId) {
          const linked = await sql`SELECT id FROM project_installments WHERE invoice_id = ${id} ORDER BY id ASC LIMIT 1`
          instId = linked[0]?.id
        }
        const loaded = await loadProjeto(sql, contratoId, instId)
        if (loaded.error) return res.status(400).json({ error: loaded.error })
        contrato = loaded.contract
        contratoId = loaded.contract.id
        calc = calcProjeto(loaded.contract, loaded.installment, { tax_percentage_used, tax_client_percent_used })
      } else if (billing_type === 'contract') {
        const contracts = await sql`SELECT * FROM contracts WHERE id = ${contratoId} LIMIT 1`
        if (!contracts.length) return res.status(404).json({ error: 'Contrato não encontrado' })
        contrato = contracts[0]
        if (faturaPelaAgenda(contrato)) return res.status(400).json({ error: ERRO_CONTRATO_AGENDA })
        // A própria fatura não conta como duplicata.
        const dup = await fixoMensalJaFaturado(sql, contrato, inv.month, inv.year, inv.id)
        if (dup) return res.status(dup.status).json({ error: dup.error })
        const av = await baseDoAvulso(sql, contrato, inv.month, inv.year, { ignorarInvoiceId: inv.id, valorEnviado: contract_value_used })
        if (av.error) return res.status(av.status).json({ error: av.error })
        calc = calcContrato(contracts[0], { tax_percentage_used, tax_client_percent_used, base: av.base })
      } else {
        // Mesma resolução do POST; a própria fatura não conta como "já faturada".
        const r = await calcularFaturaAgenda(sql, {
          company_id: inv.company_id, contract_id: contratoId,
          time_entry_ids: time_entry_ids || inv.time_entry_ids,
          month: inv.month, year: inv.year, ignorarInvoiceId: inv.id,
          tax_percentage_used, tax_client_percent_used,
        })
        if (r.error) return res.status(r.status).json({ error: r.error })
        contrato = r.contrato
        contratoId = r.contrato.id
        calc = r.calc
      }

      // payment_date: usa o enviado; se a chave não veio no body, mantém o atual.
      const newPaymentDate = payment_date !== undefined ? (payment_date || null) : inv.payment_date
      // emission_date: mesma regra — só sobrescreve se a chave veio no body.
      const newEmissionDate = emission_date !== undefined ? (emission_date || null) : inv.emission_date
      const { pmonth, pyear } = paymentPeriod(newPaymentDate, inv.month, inv.year)
      // A fatura só é editável enquanto pendente, então reler o contrato aqui é a
      // última chance de a nota pegar a regra de NF vigente antes de virar histórico.
      const require_nf = await requireNfDoContrato(sql, contrato, contratoId)
      const invoiceClientId = await tomadorDoContrato(sql, contrato, contratoId, inv.client_id)

      const updated = await sql`
        UPDATE invoices SET
          invoice_number = ${invoice_number || null},
          require_nf = ${require_nf},
          invoice_client_id = ${invoiceClientId},
          -- Persiste o contrato resolvido: se ele veio dos apontamentos, deixar a
          -- coluna nula faria a próxima edição derivá-lo de novo do zero.
          contract_id = ${contratoId},
          invoice_value = ${calc.invoice_value},
          contract_value = ${calc.contract_value},
          tax_amount = ${calc.tax_amount},
          victor_service = ${calc.victor_service},
          victor_profit = ${calc.victor_profit},
          victor_tax_diff = ${calc.victor_tax_diff},
          victor_total = ${calc.victor_total},
          fabricio_total = ${calc.fabricio_total},
          notes = ${notes || null},
          payment_date = ${newPaymentDate},
          emission_date = ${newEmissionDate}
        WHERE id = ${id}
        RETURNING *
      `

      if (inv.receivable_id) {
        await sql`UPDATE receivables SET amount = ${calc.invoice_value}, description = ${`Fatura ${invoice_number || '#'+id} - ${inv.month}/${inv.year}`}, payment_month = ${pmonth}, payment_year = ${pyear} WHERE id = ${inv.receivable_id}`
      }

      return res.status(200).json({ invoice: updated[0], breakdown: calc })
    } catch (error) {
      return res.status(500).json({ error: error.message })
    }
  }

  if (req.method === 'DELETE') {
    const { id } = req.body
    try {
      const invoices = await sql`SELECT * FROM invoices WHERE id = ${id} LIMIT 1`
      if (!invoices.length) return res.status(404).json({ error: 'Fatura não encontrada' })
      const inv = invoices[0]

      if (inv.status === 'recebido') {
        return res.status(400).json({ error: 'Não é possível excluir uma fatura já recebida. Estorne primeiro.' })
      }

      if (inv.receivable_id) {
        await sql`DELETE FROM receivables WHERE id = ${inv.receivable_id}`
      }

      await sql`DELETE FROM payables_fabricio WHERE invoice_id = ${id}`
      await sql`DELETE FROM payables_victor WHERE invoice_id = ${id}`
      // Libera a parcela antes de apagar a fatura, senão ela fica presa em 'faturado'.
      await sql`UPDATE project_installments SET invoice_id = NULL, status = 'pendente' WHERE invoice_id = ${id}`
      await sql`DELETE FROM invoices WHERE id = ${id}`

      return res.status(200).json({ success: true })
    } catch (error) {
      return res.status(500).json({ error: error.message })
    }
  }

  res.status(405).json({ error: 'Method not allowed' })
}
