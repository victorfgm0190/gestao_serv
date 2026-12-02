// Roda com: node lib/billing-status.test.js   (puro, não toca o banco)
import assert from 'node:assert/strict'
import { statusFaturamento, BILLING_STATUS as S, STATUS_PENDENTES, FILTROS_FATURAMENTO } from './billing-status.js'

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
  // Contrato/fatura sem NF (require_nf = false)
  [{ invoice_id: 7, nfse_status: null, requer_nf: false }, S.NF_DISPENSADA],
  [{ invoice_id: 7, nfse_status: null, requer_nf: true }, S.FATURADO_SEM_NF],
  [{ invoice_id: 7, nfse_status: null, requer_nf: null }, S.FATURADO_SEM_NF],   // nulo exige NF
  [{ invoice_id: 7, nfse_status: null }, S.FATURADO_SEM_NF],                    // ausente exige NF
  [{ invoice_id: null, nfse_status: null, requer_nf: false }, S.NAO_FATURADO],   // fatura ainda por gerar
  // NFS-e emitida por exceção: vale a situação da nota
  [{ invoice_id: 7, nfse_status: 'autorizada', requer_nf: false }, S.NF_TRANSMITIDA],
  [{ invoice_id: 7, nfse_status: 'cancelada', requer_nf: false }, S.NF_CANCELADA],
  [{ invoice_id: 7, nfse_status: 'erro', requer_nf: false }, S.NF_ERRO],
  [{ invoice_id: 7, nfse_status: 'enviada', requer_nf: false }, S.FATURADO_SEM_NF],
]
for (const [entrada, esperado] of casos) {
  assert.equal(statusFaturamento(entrada), esperado, JSON.stringify(entrada))
}
// Card Total horas: NF cancelada volta a ser pendente; o resto com fatura é faturado.
assert.deepEqual([...STATUS_PENDENTES].sort(), [S.NAO_FATURADO, S.NF_CANCELADA].sort())
for (const s of [S.FATURADO_SEM_NF, S.NF_TRANSMITIDA, S.NF_ERRO, S.NF_DISPENSADA]) assert.ok(!STATUS_PENDENTES.has(s), s)
// Todo status tem chip no filtro.
for (const s of Object.values(S)) assert.ok(FILTROS_FATURAMENTO.some(([v]) => v === s), `chip ${s}`)
console.log(`✅ billing-status: ${casos.length} casos + pendentes/filtros`)
