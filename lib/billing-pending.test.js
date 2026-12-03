// Roda com: node lib/billing-pending.test.js   (puro, não toca o banco)
import assert from 'node:assert/strict'
import { ORIGENS as O, origemDaCobranca, competenciasDoContrato, totaisDoPeriodo } from './billing-pending.js'
import { competenciasDoAvulso, valorDoMes, conflitoComFaturados, normalizarMeses, resumoDoAvulso, valorDoContratoObrigatorio } from './contract-avulso.js'
import { calcContrato } from '../api/invoices.js'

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
assert.deepEqual(t[O.AGENDA_HORA], { total: 1200.1, a_faturar: 1000 })
assert.deepEqual(t[O.AGENDA_DIARIA], { total: 1500, a_faturar: 0 })
assert.deepEqual(t[O.CONTRATO], { total: 1762.11, a_faturar: 1762.11 })
assert.deepEqual(t.liquido, { total: 4149.85, a_faturar: 2568.76 })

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

console.log('billing-pending: ok')
