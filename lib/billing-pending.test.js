// Roda com: node lib/billing-pending.test.js   (puro, não toca o banco)
import assert from 'node:assert/strict'
import { ORIGENS as O, origemDaCobranca, competenciasDoContrato, totaisDoPeriodo, somaPendentes } from './billing-pending.js'
import { competenciasDoAvulso, valorDoMes, conflitoComFaturados, normalizarMeses, resumoDoAvulso, valorDoContratoObrigatorio } from './contract-avulso.js'
import { calcContrato } from '../api/invoices.js'
import { fimDoContrato, contratoSelecionavel, contratoEncerrado, vigenciaDoBody, fimPadrao, conflitoDoFim, mesesAvulsoAposFim, fimDoBody } from './contract-end.js'

// Origem: pendência (só tipo do contrato) e fatura (tipo da fatura manda).
assert.equal(origemDaCobranca({ contract_billing_type: 'hora' }), O.AGENDA_HORA)
assert.equal(origemDaCobranca({ contract_billing_type: 'dia' }), O.AGENDA_DIARIA)
assert.equal(origemDaCobranca({ contract_billing_type: 'mensal' }), O.CONTRATO)
assert.equal(origemDaCobranca({ contract_billing_type: 'contract' }), O.CONTRATO)
assert.equal(origemDaCobranca({ contract_billing_type: 'dia', invoice_billing_type: 'agenda' }), O.AGENDA_DIARIA)
assert.equal(origemDaCobranca({ contract_billing_type: null, invoice_billing_type: 'agenda' }), O.AGENDA_HORA)
assert.equal(origemDaCobranca({ contract_billing_type: 'mensal', invoice_billing_type: 'contract' }), O.CONTRATO)
assert.equal(origemDaCobranca({ invoice_billing_type: 'projeto' }), O.CONTRATO)

// Competências: nada no futuro, nada antes do início do contrato.
const hoje = { y: 2026, m: 12 }
assert.deepEqual(competenciasDoContrato({ inicio: { y: 2026, m: 7 }, hoje, year: 2026, month: 11 }), [{ month: 11, year: 2026 }])
assert.deepEqual(competenciasDoContrato({ inicio: { y: 2026, m: 7 }, hoje, year: 2026, month: 6 }), [])
assert.deepEqual(competenciasDoContrato({ inicio: { y: 2026, m: 1 }, hoje, year: 2027, month: 1 }), [])
assert.deepEqual(competenciasDoContrato({ inicio: { y: 2026, m: 10 }, hoje, year: 2026, month: 0 }).map((c) => c.month), [10, 11, 12])
assert.deepEqual(competenciasDoContrato({ inicio: null, hoje: { y: 2026, m: 3 }, year: 2026, month: 0 }).map((c) => c.month), [1, 2, 3])

// Totais: pendente entra em total e a faturar; faturada só no total.
const t = totaisDoPeriodo(
  [
    { origem: O.AGENDA_HORA, valor_nf: 1000, imposto: 70 },
    { origem: O.CONTRATO, valor_nf: 1762.11, imposto: 123.35 },
  ],
  [
    { billing_type: 'agenda', contract_billing_type: 'dia', invoice_value: 1500, tax_amount: 105 },
    { billing_type: 'agenda', contract_billing_type: 'hora', invoice_value: 200.1, tax_amount: 14.01 },
  ],
)
assert.deepEqual(t[O.AGENDA_HORA], { total: 1200.1, a_faturar: 1000, imposto_total: 84.01, imposto_a_faturar: 70, liquido_total: 1116.09, liquido_a_faturar: 930 })
assert.deepEqual(t[O.AGENDA_DIARIA], { total: 1500, a_faturar: 0, imposto_total: 105, imposto_a_faturar: 0, liquido_total: 1395, liquido_a_faturar: 0 })
assert.deepEqual(t[O.CONTRATO], { total: 1762.11, a_faturar: 1762.11, imposto_total: 123.35, imposto_a_faturar: 123.35, liquido_total: 1638.76, liquido_a_faturar: 1638.76 })
assert.deepEqual(t.liquido, { total: 4149.85, a_faturar: 2568.76, bruto_total: 4462.21, bruto_a_faturar: 2762.11 })

// Ponto flutuante: 0.1 + 0.2 somado em centavos fecha em 2 casas exatas.
const tf = totaisDoPeriodo(
  [{ origem: O.AGENDA_HORA, valor_nf: 0.1, imposto: 0.01 }, { origem: O.AGENDA_HORA, valor_nf: 0.2, imposto: 0.02 }],
  [{ billing_type: 'agenda', contract_billing_type: 'hora', invoice_value: '338.00', tax_amount: '23.66' }],
)
assert.equal(tf[O.AGENDA_HORA].a_faturar, 0.3)
assert.equal(tf[O.AGENDA_HORA].liquido_a_faturar, 0.27)
assert.equal(tf[O.AGENDA_HORA].total, 338.3)
assert.equal(tf[O.AGENDA_HORA].liquido_total, 314.61)
assert.equal(tf.liquido.bruto_a_faturar, 0.3)
// Com/Sem nota: cada item em exatamente um card; fatura manda (require_nf), senão o contrato.
const tn = totaisDoPeriodo(
  [
    { origem: O.AGENDA_HORA, valor_nf: 1000, imposto: 70, requires_nf: true },
    { origem: O.AGENDA_HORA, valor_nf: 500, imposto: 35, requires_nf: false },
    { origem: O.CONTRATO, valor_nf: 200, imposto: 14 },
  ],
  [
    { billing_type: 'agenda', contract_billing_type: 'hora', invoice_value: '300', tax_amount: '21', require_nf: false, contract_require_nf: true },
    { billing_type: 'contract', contract_billing_type: 'mensal', invoice_value: '100', tax_amount: '7', require_nf: null, contract_require_nf: false },
    { billing_type: 'agenda', invoice_value: '50', tax_amount: '0' },
  ],
)
assert.deepEqual([tn.com_nf.total, tn.com_nf.a_faturar, tn.com_nf.liquido_a_faturar, tn.com_nf.liquido_total], [1250, 1200, 1116, 1166])
assert.deepEqual([tn.sem_nf.total, tn.sem_nf.a_faturar, tn.sem_nf.liquido_a_faturar, tn.sem_nf.liquido_total], [900, 500, 465, 837])
assert.equal(tn.com_nf.total + tn.sem_nf.total, tn.liquido.bruto_total)
assert.equal(tn.com_nf.a_faturar + tn.sem_nf.a_faturar, somaPendentes([{ valor_nf: 1000 }, { valor_nf: 500 }, { valor_nf: 200 }]).bruto)
// Faixa do título: soma só do que foi passado (itens visíveis).
assert.deepEqual(somaPendentes([{ valor_nf: 6000, imposto: 420 }, { valor_nf: 2808, imposto: 196.56 }, { valor_nf: 0.1, imposto: 0 }, { valor_nf: 0.2, imposto: 0 }]), { bruto: 8808.3, imposto: 616.56, liquido: 8191.74 })
assert.deepEqual(somaPendentes([]), { bruto: 0, imposto: 0, liquido: 0 })

// ── Contrato avulso ────────────────────────────────────────────────────────
const sched = [
  { year: 2026, month: 3, amount: null },
  { year: 2026, month: 6, amount: '2000.00' },
  { year: 2026, month: 12, amount: null },
  { year: 2027, month: 1, amount: 900 },
]
const hojeAv = { y: 2026, m: 6 }
// passado + atual entram; futuro (dez/2026, jan/2027) não
assert.deepEqual(competenciasDoAvulso({ schedule: sched, hoje: hojeAv, year: 2026, month: 0 }).map((c) => c.month), [3, 6])
assert.deepEqual(competenciasDoAvulso({ schedule: sched, hoje: hojeAv, year: 2026, month: 12 }), [])
assert.deepEqual(competenciasDoAvulso({ schedule: sched, hoje: { y: 2027, m: 2 }, year: 2027, month: 0 }).map((c) => c.month), [1])
// mês não marcado não gera pendência
assert.deepEqual(competenciasDoAvulso({ schedule: sched, hoje: hojeAv, year: 2026, month: 4 }), [])
// mês já faturado sai
assert.deepEqual(competenciasDoAvulso({ schedule: sched, hoje: hojeAv, year: 2026, month: 0, faturadas: new Set([202603]) }).map((c) => c.month), [6])
// valor por mês: próprio ou o do contrato
const ctAv = { billing_type: 'avulso', contract_value: '1500.00' }
assert.deepEqual(valorDoMes(ctAv, sched, 2026, 6), { agendado: true, amount: 2000, notes: null, base: 2000 })
assert.equal(valorDoMes(ctAv, sched, 2026, 3).base, 1500)
assert.equal(valorDoMes(ctAv, sched, 2026, 4).agendado, false)
// avulso entra no card "Contrato"
assert.equal(origemDaCobranca({ contract_billing_type: 'avulso' }), O.CONTRATO)

// calcContrato com base do mês = mesma fórmula; sem base, resultado idêntico ao de sempre.
const steeldek = { contract_value: '1600', victor_fixed: '800', remainder_victor_pct: '50', remainder_fabricio_pct: '50', has_tax: true, tax_percentage: '7', tax_client_percent: '9.2' }
assert.deepEqual(calcContrato(steeldek), calcContrato(steeldek, { base: undefined }))
assert.equal(calcContrato(steeldek).invoice_value, 1762.11)
const doMes = calcContrato(steeldek, { base: 2000 })
assert.equal(doMes.contract_value, 2000)
assert.equal(doMes.victor_service, 800)                       // fixo do Victor igual
assert.equal(doMes.fabricio_total, 600)                       // (2000 − 800) × 50%
assert.equal(doMes.invoice_value, Math.round(2000 / (1 - 0.092) * 100) / 100)
assert.deepEqual(calcContrato({ ...steeldek, contract_value: '2000' }), doMes)

// Calendário: mês faturado não sai nem muda de valor; observação pode mudar.
const atuais = [{ year: 2026, month: 3, amount: null, faturado: true }, { year: 2026, month: 6, amount: 2000, faturado: false }]
assert.equal(conflitoComFaturados(atuais, [{ month: 6 }])?.month, 3)
assert.equal(conflitoComFaturados(atuais, [{ month: 3, amount: '100' }])?.month, 3)
assert.equal(conflitoComFaturados(atuais, [{ month: 3, amount: '', notes: 'x' }]), null)
assert.deepEqual(normalizarMeses([{ month: 6, amount: '2000' }, { month: 3 }]).meses, [{ month: 3, amount: null, notes: null }, { month: 6, amount: 2000, notes: null }])
assert.ok(normalizarMeses([{ month: 13 }]).erro)
assert.ok(normalizarMeses([{ month: 3 }, { month: 3 }]).erro)
assert.deepEqual(resumoDoAvulso(sched), ['2026: Mar, Jun (R$ 2000,00), Dez', '2027: Jan (R$ 900,00)'])
assert.equal(valorDoContratoObrigatorio([{ amount: 10 }, { amount: '5' }]), false)
assert.equal(valorDoContratoObrigatorio([{ amount: 10 }, { amount: '' }]), true)

// ── Encerramento (fim = último mês cobrável) ───────────────────────────────
const hojeF = { y: 2026, m: 12 }
const fimAbr = { y: 2026, m: 4 }
// mês filtrado depois do fim → nada; igual ao fim → entra; antes → entra
assert.deepEqual(competenciasDoContrato({ inicio: { y: 2026, m: 4 }, fim: fimAbr, hoje: hojeF, year: 2026, month: 5 }), [])
assert.deepEqual(competenciasDoContrato({ inicio: { y: 2026, m: 1 }, fim: fimAbr, hoje: hojeF, year: 2026, month: 4 }), [{ month: 4, year: 2026 }])
assert.deepEqual(competenciasDoContrato({ inicio: { y: 2026, m: 1 }, fim: fimAbr, hoje: hojeF, year: 2026, month: 3 }), [{ month: 3, year: 2026 }])
// ano todo: do início até MIN(hoje, fim) — o caso ALEX LEILAO (1ª fatura abr, encerrado em abr)
assert.deepEqual(competenciasDoContrato({ inicio: { y: 2026, m: 4 }, fim: fimAbr, hoje: hojeF, year: 2026, month: 0 }).map((c) => c.month), [4])
assert.deepEqual(competenciasDoContrato({ inicio: { y: 2026, m: 4 }, fim: null, hoje: hojeF, year: 2026, month: 0 }).map((c) => c.month), [4, 5, 6, 7, 8, 9, 10, 11, 12])
// fim no futuro: o mês corrente ainda limita
assert.deepEqual(competenciasDoContrato({ inicio: { y: 2026, m: 11 }, fim: { y: 2027, m: 6 }, hoje: hojeF, year: 2026, month: 0 }).map((c) => c.month), [11, 12])
assert.deepEqual(competenciasDoContrato({ inicio: { y: 2026, m: 1 }, fim: fimAbr, hoje: hojeF, year: 2027, month: 0 }), [])
// avulso: meses marcados depois do fim não geram pendência
const schedF = [{ year: 2026, month: 3 }, { year: 2026, month: 6 }, { year: 2026, month: 9 }]
assert.deepEqual(competenciasDoAvulso({ schedule: schedF, hoje: hojeF, year: 2026, month: 0, fim: { y: 2026, m: 6 } }).map((c) => c.month), [3, 6])
assert.deepEqual(competenciasDoAvulso({ schedule: schedF, hoje: hojeF, year: 2026, month: 9, fim: { y: 2026, m: 6 } }), [])
// regras do encerramento
assert.deepEqual(fimDoContrato({ end_year: 2026, end_month: 4 }), fimAbr)
assert.equal(fimDoContrato({ end_year: null, end_month: null }), null)
assert.equal(fimDoContrato({}), null)
assert.equal(contratoSelecionavel({ is_active: true }), true)
assert.equal(contratoSelecionavel({ is_active: false }), false)
assert.equal(contratoSelecionavel({ is_active: true, end_year: 2026, end_month: 4 }, hojeF), false)
// vigência futura: ativo e selecionável até o fim
assert.equal(contratoSelecionavel({ is_active: true, end_year: 2027, end_month: 4 }, hojeF), true)
assert.equal(contratoSelecionavel({ is_active: true, end_year: 2026, end_month: 12 }, hojeF), true)
assert.equal(contratoEncerrado({ is_active: true, end_year: 2027, end_month: 4 }), false)
assert.equal(contratoEncerrado({ is_active: false, end_year: 2026, end_month: 4 }), true)
assert.equal(contratoEncerrado({ is_active: false }), false)
// vigência no body do Salvar: ausente preserva, vazio limpa, inválido recusa
assert.deepEqual(vigenciaDoBody({ name: 'x' }), { tem: false, fim: null })
assert.deepEqual(vigenciaDoBody({ end_month: '', end_year: '' }), { tem: true, fim: null })
assert.deepEqual(vigenciaDoBody({ end_month: '4', end_year: '2027' }), { tem: true, fim: { y: 2027, m: 4 } })
assert.ok(vigenciaDoBody({ end_month: '4', end_year: '' }).erro)
assert.deepEqual(fimPadrao(202604, hojeF), fimAbr)
assert.deepEqual(fimPadrao(null, hojeF), { y: 2026, m: 11 })
assert.deepEqual(fimPadrao(null, { y: 2027, m: 1 }), { y: 2026, m: 12 })
assert.equal(conflitoDoFim({ y: 2026, m: 3 }, 202604)?.ultima.m, 4)
assert.equal(conflitoDoFim(fimAbr, 202604), null)
assert.equal(conflitoDoFim(fimAbr, null), null)
assert.deepEqual(mesesAvulsoAposFim([{ year: 2026, month: 3 }, { year: 2026, month: 6, faturado: true }, { year: 2026, month: 9 }], { y: 2026, m: 4 }).map((s) => s.month), [9])
assert.ok(fimDoBody({ end_month: 13, end_year: 2026 }).erro)
assert.deepEqual(fimDoBody({ end_month: '4', end_year: '2026' }).fim, fimAbr)


// ── Propagação do mensal (A faturar sem teto no mês corrente) ─────────────
// ROMANELLI REFORMA: início Dez/2026, sem fim → Jan/2027 é cobrável já em Dez/2026.
assert.deepEqual(competenciasDoContrato({ inicio: { y: 2026, m: 12 }, year: 2027, month: 1 }), [{ month: 1, year: 2027 }])
assert.equal(competenciasDoContrato({ inicio: { y: 2026, m: 12 }, year: 2027, month: 0 }).length, 12)
// vigência até Abr/2027: Jan–Abr, Mai fora
assert.deepEqual(competenciasDoContrato({ inicio: { y: 2026, m: 12 }, fim: { y: 2027, m: 4 }, year: 2027, month: 0 }).map((c) => c.month), [1, 2, 3, 4])
assert.deepEqual(competenciasDoContrato({ inicio: { y: 2026, m: 12 }, fim: { y: 2027, m: 4 }, year: 2027, month: 5 }), [])
// antes do início: nada
assert.deepEqual(competenciasDoContrato({ inicio: { y: 2026, m: 12 }, year: 2026, month: 11 }), [])

// ── Avulso sem teto no mês corrente (MINAS REFORMA - 3 MESES, #20) ────────
// Calendário Nov/26, Dez/26, Jan/27; vigência até Jan/2027; Nov/26 faturado.
// Consultado em Dez/2026 (o A faturar não passa `hoje`): Jan/2027 aparece; Fev/2027 não.
const schedMinas = [{ year: 2026, month: 11, amount: null }, { year: 2026, month: 12, amount: null }, { year: 2027, month: 1, amount: null }]
const fimMinas = { y: 2027, m: 1 }
const fatMinas = new Set([202611])
assert.deepEqual(competenciasDoAvulso({ schedule: schedMinas, year: 2027, month: 1, faturadas: fatMinas, fim: fimMinas }), [{ month: 1, year: 2027, amount: null, notes: null }])
assert.deepEqual(competenciasDoAvulso({ schedule: schedMinas, year: 2027, month: 2, faturadas: fatMinas, fim: fimMinas }), [])
assert.deepEqual(competenciasDoAvulso({ schedule: schedMinas, year: 2026, month: 0, faturadas: fatMinas, fim: fimMinas }).map((c) => c.month), [12])
// futuro marcado no calendário, sem fim, também entra
assert.deepEqual(competenciasDoAvulso({ schedule: sched, year: 2026, month: 0 }).map((c) => c.month), [3, 6, 12])

console.log('billing-pending: ok')
