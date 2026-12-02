// Roda com: node lib/billing-status.test.js   (puro, não toca o banco)
import assert from 'node:assert/strict'
import { statusFaturamento, BILLING_STATUS as S, FILTROS_FATURAMENTO, GRUPO_FATURAMENTO as G, GRUPO_DO_STATUS, GRUPOS_CARD, grupoDoStatus } from './billing-status.js'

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
// Card Total horas: todo status pertence a exatamente um grupo (o mapa é a única
// fonte, então "exatamente um" = todo status tem entrada e ela é um grupo válido).
const grupos = new Set(Object.values(G))
for (const s of Object.values(S)) {
  assert.ok(Object.prototype.hasOwnProperty.call(GRUPO_DO_STATUS, s), `status ${s} sem grupo`)
  assert.ok(grupos.has(GRUPO_DO_STATUS[s]), `grupo inválido para ${s}`)
}
assert.equal(Object.keys(GRUPO_DO_STATUS).length, Object.values(S).length, 'mapa sem status sobrando')
assert.notEqual(grupoDoStatus(S.NF_DISPENSADA), G.NF_PENDENTE, 'nf_dispensada nunca é NF pendente')
assert.equal(grupoDoStatus(S.NF_DISPENSADA), G.CONCLUIDO)
assert.equal(grupoDoStatus(S.NAO_FATURADO), G.A_FATURAR)
for (const s of [S.FATURADO_SEM_NF, S.NF_CANCELADA, S.NF_ERRO]) assert.equal(grupoDoStatus(s), G.NF_PENDENTE, s)
assert.equal(grupoDoStatus(S.NF_TRANSMITIDA), G.CONCLUIDO)
assert.equal(grupoDoStatus(undefined), G.A_FATURAR, 'ausente = a faturar')
// Card mostra os três grupos, cada um uma vez.
assert.deepEqual(GRUPOS_CARD.map(([g]) => g).sort(), [...grupos].sort())
// Todo status tem chip no filtro.
for (const s of Object.values(S)) assert.ok(FILTROS_FATURAMENTO.some(([v]) => v === s), `chip ${s}`)
console.log(`✅ billing-status: ${casos.length} casos + grupos do card/filtros`)
