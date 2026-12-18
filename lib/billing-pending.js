// "A faturar" da tela de Faturamento — regras puras (sem `neon`), dono único de:
//   • a origem de uma cobrança (Agenda hora / Agenda diária / Contrato), usada tanto
//     para a pendência quanto para a fatura já gerada — os cards somam as duas;
//   • quais competências de um contrato fixo são cobráveis;
//   • os totais dos cards.
//
// O VALOR de cada pendência não é calculado aqui: sai de calcularFaturaAgenda /
// calcContrato em api/invoices.js, as mesmas funções que gravam a fatura. Esta
// visão nunca grava nada — lançar, editar ou excluir uma OS muda a pendência sozinha.
//
// Vínculos (não há invoice_id em time_entries nem tabela de ligação):
//   OS → fatura        `invoices.time_entry_ids` contém o id.
//   contrato → fatura  `invoices.contract_id` + month/year. `contract_months` é
//                      legado (0 linhas) e não participa.
// Excluir a fatura desfaz os dois vínculos (a linha some), e a pendência volta.

import { TIPOS_CONTRATO_AGENDA } from './contract-rule.js'

export const ORIGENS = Object.freeze({
  AGENDA_HORA: 'agenda_hora',
  AGENDA_DIARIA: 'agenda_diaria',
  CONTRATO: 'contrato',
})

export const ROTULO_ORIGEM = Object.freeze({
  [ORIGENS.AGENDA_HORA]: 'Agenda hora',
  [ORIGENS.AGENDA_DIARIA]: 'Agenda diária',
  [ORIGENS.CONTRATO]: 'Contrato',
})

export const ORDEM_ORIGENS = [ORIGENS.AGENDA_HORA, ORIGENS.AGENDA_DIARIA, ORIGENS.CONTRATO]

// Origem pelo tipo do CONTRATO ('dia' ⇄ regra 'diaria', ver TIPO_CONTRATO_DA_REGRA em
// lib/contract-rule.js). Para fatura já gerada, `invoice_billing_type` ('agenda' |
// 'contract' | 'projeto') manda; fatura de agenda legada sem contrato conta como hora.
export function origemDaCobranca({ contract_billing_type, invoice_billing_type } = {}) {
  if (invoice_billing_type && invoice_billing_type !== 'agenda') return ORIGENS.CONTRATO
  if (!invoice_billing_type && !TIPOS_CONTRATO_AGENDA.includes(contract_billing_type)) return ORIGENS.CONTRATO
  return contract_billing_type === 'dia' ? ORIGENS.AGENDA_DIARIA : ORIGENS.AGENDA_HORA
}

const chave = (y, m) => Number(y) * 12 + (Number(m) - 1)

// Competências em que um contrato fixo deve ter fatura, dentro do filtro.
//   inicio  { y, m } — a menor entre a criação do contrato e a 1ª fatura dele
//                     (contratos foram cadastrados depois de já estarem sendo faturados);
//   fim     { y, m } | null — último mês cobrável (vigência ou encerramento, lib/contract-end.js);
//   hoje    { y, m } | null — teto opcional. O A faturar NÃO passa: o contrato mensal
//                     propaga para todo mês M com inicio ≤ M ≤ fim (sem fim = sempre),
//                     inclusive meses futuros (Jan/2027 visto em Dez/2026). Antes o teto
//                     era o mês corrente e o mês seguinte "sumia" até virar o calendário.
//   month   0/null = o ano inteiro do filtro.
// → [{ month, year }]
export function competenciasDoContrato({ inicio, fim = null, hoje = null, year, month }) {
  const meses = month ? [Number(month)] : Array.from({ length: 12 }, (_, i) => i + 1)
  return meses
    .filter((m) => !hoje || chave(year, m) <= chave(hoje.y, hoje.m))
    .filter((m) => !fim || chave(year, m) <= chave(fim.y, fim.m))
    .filter((m) => !inicio || chave(year, m) >= chave(inicio.y, inicio.m))
    .map((m) => ({ month: m, year: Number(year) }))
}

const n = (v) => Number(v) || 0

// Totais dos cards. `pendentes` = grupos de ?action=pending; `faturas` = linhas de
// invoices (GET), já recortadas pelo mesmo filtro da tela.
// Por origem (agenda_hora, agenda_diaria, contrato):
//   { total, a_faturar, imposto_total, imposto_a_faturar, liquido_total, liquido_a_faturar }
// e o card `liquido`: { total, a_faturar, bruto_total, bruto_a_faturar }.
// Valores = Valor NF; líquido = NF − imposto (pendência: valor_nf/imposto; fatura:
// invoice_value/tax_amount). Soma em CENTAVOS inteiros: sem resíduo de ponto flutuante.
const cent = (v) => Math.round(n(v) * 100)

// Exige NF? Mesma fonte do resto do sistema (nada de regra paralela):
//   pendência — `requires_nf` de ?action=pending = `contracts.require_nf` do contrato
//               (na agenda, o contrato da OS); só `false` explícito dispensa.
//   fatura    — a fatura manda: COALESCE(invoices.require_nf, contrato, true), como em
//               lib/billing-status.js (`nf_dispensada`). `contract_require_nf` vem do GET.
export function pendenciaExigeNF(p = {}) {
  return p.requires_nf !== false
}
export function faturaExigeNF(f = {}) {
  const v = f.require_nf ?? f.contract_require_nf
  return v !== false
}

// Cards por origem + `com_nf`/`sem_nf` (cada item cai em exatamente um dos dois; a soma
// dos dois = soma das três origens) + o card `liquido`.
export function totaisDoPeriodo(pendentes = [], faturas = []) {
  const zero = () => ({ bruto_t: 0, bruto_a: 0, imp_t: 0, imp_a: 0 })
  const acc = {}
  for (const o of ORDEM_ORIGENS) acc[o] = zero()
  const nf = { com_nf: zero(), sem_nf: zero() }

  for (const p of pendentes) {
    const a = acc[p.origem]
    if (!a) continue
    const v = cent(p.valor_nf), imp = cent(p.imposto)
    const b = nf[pendenciaExigeNF(p) ? 'com_nf' : 'sem_nf']
    for (const x of [a, b]) {
      x.bruto_t += v; x.bruto_a += v
      x.imp_t += imp; x.imp_a += imp
    }
  }
  for (const f of faturas) {
    const a = acc[origemDaCobranca({ contract_billing_type: f.contract_billing_type, invoice_billing_type: f.billing_type || 'agenda' })]
    const b = nf[faturaExigeNF(f) ? 'com_nf' : 'sem_nf']
    for (const x of [a, b]) {
      x.bruto_t += cent(f.invoice_value)
      x.imp_t += cent(f.tax_amount)
    }
  }

  const card = (a) => ({
    total: a.bruto_t / 100,
    a_faturar: a.bruto_a / 100,
    imposto_total: a.imp_t / 100,
    imposto_a_faturar: a.imp_a / 100,
    liquido_total: (a.bruto_t - a.imp_t) / 100,
    liquido_a_faturar: (a.bruto_a - a.imp_a) / 100,
  })
  const out = {}
  const tot = zero()
  for (const o of ORDEM_ORIGENS) {
    const a = acc[o]
    for (const k of Object.keys(tot)) tot[k] += a[k]
    out[o] = card(a)
  }
  out.com_nf = card(nf.com_nf)
  out.sem_nf = card(nf.sem_nf)
  out.liquido = {
    total: (tot.bruto_t - tot.imp_t) / 100,
    a_faturar: (tot.bruto_a - tot.imp_a) / 100,
    bruto_total: tot.bruto_t / 100,
    bruto_a_faturar: tot.bruto_a / 100,
  }
  return out
}

// Faixa do título "A faturar": soma dos itens VISÍVEIS (já filtrados por cliente).
// → { bruto, imposto, liquido }
export function somaPendentes(pendentes = []) {
  let b = 0, i = 0
  for (const p of pendentes) { b += cent(p.valor_nf); i += cent(p.imposto) }
  return { bruto: b / 100, imposto: i / 100, liquido: (b - i) / 100 }
}
