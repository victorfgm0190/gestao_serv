// Contrato AVULSO — dono único das regras (puro, sem `neon`).
//
// Avulso = contrato fixo cobrado SÓ nos meses marcados no calendário
// (`contract_schedule`), com valor opcional por mês. O cálculo é o de calcContrato
// (api/invoices.js) com a base trocada pelo valor do mês — mesmo Victor fixo, mesmo
// split, mesmo gross-up (diferença NF → Victor). Nenhuma fórmula nova.
//
//   valor do mês = schedule.amount ?? contracts.contract_value   (é a BASE líquida,
//                  como o "Valor do contrato líquido" da tela; a NF sai do gross-up)
//
// Quem usa: api/invoices.js (POST/PUT de fatura e "A faturar"), api/contracts.js
// (PUT ?action=schedule), Contracts.jsx (grade de meses) e Billing.jsx (modal).

export const TIPO_AVULSO = 'avulso'

export const ehAvulso = (contrato) => contrato?.billing_type === TIPO_AVULSO

const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']

// '' / null / undefined / inválido → null (= usa o valor do contrato). 0 é valor válido.
export function valorProprio(v) {
  if (v === '' || v === null || v === undefined) return null
  const n = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.'))
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
}

const doMes = (schedule, year, month) =>
  (schedule || []).find((s) => Number(s.year) === Number(year) && Number(s.month) === Number(month)) || null

// → { agendado, base, amount, notes }. `base` é o que calcContrato recebe.
export function valorDoMes(contrato, schedule, year, month) {
  const s = doMes(schedule, year, month)
  const amount = s ? valorProprio(s.amount) : null
  return {
    agendado: !!s,
    amount,
    notes: s?.notes || null,
    base: amount ?? (parseFloat(contrato?.contract_value) || 0),
  }
}

// Meses do calendário que ainda são cobráveis, dentro do filtro:
//   ≤ fim do contrato, no ano do filtro, no mês do filtro (0/null = ano todo),
//   e sem fatura do contrato (`faturadas`: Set de year*100+month).
// → [{ month, year, amount, notes }]
//   fim  = { y, m } — vigência/encerramento (lib/contract-end.js): meses depois dele saem.
//   hoje = { y, m } | null — teto opcional. O A faturar NÃO passa: todo mês marcado no
//          calendário e sem fatura é pendência, inclusive futuro (Jan/2027 visto em
//          Dez/2026), igual ao mensal (lib/billing-pending.js → competenciasDoContrato).
export function competenciasDoAvulso({ schedule, hoje = null, year, month, faturadas = new Set(), fim = null }) {
  const k = (y, m) => Number(y) * 12 + (Number(m) - 1)
  return (schedule || [])
    .filter((s) => Number(s.year) === Number(year))
    .filter((s) => !month || Number(s.month) === Number(month))
    .filter((s) => !hoje || k(s.year, s.month) <= k(hoje.y, hoje.m))
    .filter((s) => !fim || k(s.year, s.month) <= k(fim.y, fim.m))
    .filter((s) => !faturadas.has(Number(s.year) * 100 + Number(s.month)))
    .map((s) => ({ month: Number(s.month), year: Number(s.year), amount: valorProprio(s.amount), notes: s.notes || null }))
    .sort((a, b) => a.month - b.month)
}

// Normaliza o body do PUT ?action=schedule. → { meses } | { erro }
export function normalizarMeses(months) {
  if (!Array.isArray(months)) return { erro: 'months deve ser uma lista.' }
  const vistos = new Set()
  const meses = []
  for (const m of months) {
    const month = parseInt(m?.month, 10)
    if (!(month >= 1 && month <= 12)) return { erro: `Mês inválido: ${m?.month}` }
    if (vistos.has(month)) return { erro: `Mês repetido: ${MESES[month - 1]}` }
    vistos.add(month)
    const amount = valorProprio(m.amount)
    if (amount != null && amount < 0) return { erro: `Valor negativo em ${MESES[month - 1]}` }
    const notes = m.notes == null || String(m.notes).trim() === '' ? null : String(m.notes).trim()
    meses.push({ month, amount, notes })
  }
  return { meses: meses.sort((a, b) => a.month - b.month) }
}

// Mês já faturado é intocável: não sai do calendário e não muda de valor (a fatura
// foi calculada com ele). Observação pode mudar.
//   atuais = linhas do banco do ano, cada uma com `faturado`.
// → null | { month, erro }
export function conflitoComFaturados(atuais, novos) {
  for (const a of atuais || []) {
    if (!a.faturado) continue
    const n = (novos || []).find((x) => Number(x.month) === Number(a.month))
    const rotulo = `${MESES[Number(a.month) - 1]}/${a.year}`
    if (!n) return { month: Number(a.month), erro: `${rotulo} já tem fatura deste contrato e não pode ser desmarcado.` }
    if (valorProprio(n.amount) !== valorProprio(a.amount)) {
      return { month: Number(a.month), erro: `${rotulo} já tem fatura deste contrato: o valor do mês não pode mudar.` }
    }
  }
  return null
}

// Resumo do card: "2026: Mar, Jun (R$ 2.000,00), Set". Um ano por item.
export function resumoDoAvulso(schedule, brl = (v) => `R$ ${Number(v).toFixed(2).replace('.', ',')}`) {
  const porAno = new Map()
  for (const s of [...(schedule || [])].sort((a, b) => a.year - b.year || a.month - b.month)) {
    if (!porAno.has(s.year)) porAno.set(s.year, [])
    const v = valorProprio(s.amount)
    porAno.get(s.year).push(`${MESES[s.month - 1]}${v != null ? ` (${brl(v)})` : ''}`)
  }
  return [...porAno.entries()].map(([y, ms]) => `${y}: ${ms.join(', ')}`)
}

// Contrato avulso pode ficar sem valor próprio quando TODO mês marcado tem valor.
export function valorDoContratoObrigatorio(schedule) {
  const lista = schedule || []
  return lista.length === 0 || lista.some((s) => valorProprio(s.amount) == null)
}
