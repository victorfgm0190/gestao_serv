// Roda com: node lib/billing-status.test.js   (puro, não toca o banco)
import assert from 'node:assert/strict'
import { statusFaturamento, BILLING_STATUS as S } from './billing-status.js'

const casos = [
  [{ invoice_id: null, nfse_status: null }, S.NAO_FATURADO],
  [{}, S.NAO_FATURADO],
  [null, S.NAO_FATURADO],
  [{ invoice_id: 7, nfse_status: null }, S.FATURADO_SEM_NF],
  [{ invoice_id: 7, nfse_status: 'enviada' }, S.FATURADO_SEM_NF],
  [{ invoice_id: 7, nfse_status: 'autorizada' }, S.NF_TRANSMITIDA],
  [{ invoice_id: 7, nfse_status: 'erro' }, S.NF_ERRO],
  [{ invoice_id: 7, nfse_status: 'cancelada' }, S.NF_CANCELADA],
  // invoice_id 0 não existe, mas não pode virar "não faturado" por falsy.
  [{ invoice_id: 0, nfse_status: 'autorizada' }, S.NF_TRANSMITIDA],
]
for (const [entrada, esperado] of casos) {
  assert.equal(statusFaturamento(entrada), esperado, JSON.stringify(entrada))
}
console.log(`✅ billing-status: ${casos.length} casos`)
