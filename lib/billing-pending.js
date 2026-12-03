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
//   hoje    { y, m } — competências futuras ainda não são cobráveis;
//   fim     { y, m } | null — contrato encerrado: último mês cobrável (lib/contract-end.js);
//   month   0/null = o ano inteiro do filtro.
// → [{ month, year }]
export function competenciasDoContrato({ inicio, fim = null, hoje, year, month }) {
  const meses = month ? [Number(month)] : Array.from({ length: 12 }, (_, i) => i + 1)
  return meses
    .filter((m) => chave(year, m) <= chave(hoje.y, hoje.m))
    .filter((m) => !fim || chave(year, m) <= chave(fim.y, fim.m))
    .filter((m) => !inicio || chave(year, m) >= chave(inicio.y, inicio.m))
    .map((m) => ({ month: m, year: Number(year) }))
}

const n = (v) => Number(v) || 0
const r2 = (v) => Math.round(n(v) * 100) / 100

// Totais dos cards. `pendentes` = grupos de ?action=pending; `faturas` = linhas de
// invoices (GET), já recortadas pelo mesmo filtro da tela.
// → { agenda_hora: { total, a_faturar }, agenda_diaria: {...}, contrato: {...},
//     liquido: { total, a_faturar } }   (valores = Valor NF; líquido = NF − imposto)
export function totaisDoPeriodo(pendentes = [], faturas = []) {
  const out = {}
  for (const o of ORDEM_ORIGENS) out[o] = { total: 0, a_faturar: 0 }
  out.liquido = { total: 0, a_faturar: 0 }

  for (const p of pendentes) {
    const o = out[p.origem]
    if (!o) continue
    o.a_faturar += n(p.valor_nf)
    o.total += n(p.valor_nf)
    out.liquido.a_faturar += n(p.valor_nf) - n(p.imposto)
    out.liquido.total += n(p.valor_nf) - n(p.imposto)
  }
  for (const f of faturas) {
    const o = out[origemDaCobranca({ contract_billing_type: f.contract_billing_type, invoice_billing_type: f.billing_type || 'agenda' })]
    o.total += n(f.invoice_value)
    out.liquido.total += n(f.invoice_value) - n(f.tax_amount)
  }
  for (const k of Object.keys(out)) {
    out[k].total = r2(out[k].total)
    out[k].a_faturar = r2(out[k].a_faturar)
  }
  return out
}
