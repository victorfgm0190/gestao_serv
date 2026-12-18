// Roda com: node lib/contract-avulso.test.js   (puro, não toca o banco)
import assert from 'node:assert/strict'
import { competenciasDoAvulso, valorDoMes } from './contract-avulso.js'

// Caso real: MINAS REFORMA - 3 MESES (#20) — avulso R$ 6.000, calendário Nov/26, Dez/26,
// Jan/27, vigência até Jan/2027, Nov/26 já faturado. Consultado em Dez/2026.
const ct = { billing_type: 'avulso', contract_value: '6000.00' }
const schedule = [
  { year: 2026, month: 11, amount: null },
  { year: 2026, month: 12, amount: null },
  { year: 2027, month: 1, amount: null },
]
const fim = { y: 2027, m: 1 }
const faturadas = new Set([202611])

// Jan/2027 (futuro) aparece: sem teto no mês corrente.
assert.deepEqual(competenciasDoAvulso({ schedule, year: 2027, month: 1, faturadas, fim }).map((c) => c.month), [1])
// Fev/2027: fora do calendário e depois do fim → nada.
assert.deepEqual(competenciasDoAvulso({ schedule, year: 2027, month: 2, faturadas, fim }), [])
// Ano 2027 todo: só Jan.
assert.deepEqual(competenciasDoAvulso({ schedule, year: 2027, month: 0, faturadas, fim }).map((c) => c.month), [1])
// Nov/2026 faturado sai; Dez/2026 segue pendente.
assert.deepEqual(competenciasDoAvulso({ schedule, year: 2026, month: 0, faturadas, fim }).map((c) => c.month), [12])
// Fim antes do mês marcado corta: vigência até Dez/2026 → Jan/2027 some.
assert.deepEqual(competenciasDoAvulso({ schedule, year: 2027, month: 1, faturadas, fim: { y: 2026, m: 12 } }), [])
// `hoje` continua opcional como teto explícito (não usado pelo A faturar).
assert.deepEqual(competenciasDoAvulso({ schedule, hoje: { y: 2026, m: 12 }, year: 2027, month: 1, faturadas, fim }), [])
// Valor do mês: amount NULL = valor do contrato.
assert.equal(valorDoMes(ct, schedule, 2027, 1).base, 6000)
assert.equal(valorDoMes(ct, schedule, 2027, 2).agendado, false)

console.log('contract-avulso: ok')
