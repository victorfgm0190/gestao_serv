// Roda com: node lib/billing-pending.test.js   (puro, não toca o banco)
import assert from 'node:assert/strict'
import { ORIGENS as O, origemDaCobranca, competenciasDoContrato, totaisDoPeriodo } from './billing-pending.js'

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

console.log('billing-pending: ok')
