// Roda com: node lib/contract-fields.test.js   (puro, não toca o banco)
import assert from 'node:assert/strict'
import { camposDoContrato, requerNf, numero } from './contract-fields.js'

// require_nf — POST
assert.equal(camposDoContrato({ require_nf: false }).require_nf, false, 'false persiste')
assert.equal(camposDoContrato({ require_nf: true }).require_nf, true, 'true persiste')
assert.equal(camposDoContrato({}).require_nf, true, 'ausente vira true')
assert.equal(camposDoContrato({ require_nf: null }).require_nf, true, 'null vira true')
assert.equal(requerNf('false'), false)
assert.equal(requerNf(''), true, "'' de form exige NF")

// require_nf — PATCH: ausente preserva a coluna (null → COALESCE no UPDATE)
assert.equal(camposDoContrato({ require_nf: false }, { patch: true }).require_nf, false)
assert.equal(camposDoContrato({ require_nf: true }, { patch: true }).require_nf, true)
assert.equal(camposDoContrato({}, { patch: true }).require_nf, null)
assert.equal(camposDoContrato({ require_nf: null }, { patch: true }).require_nf, null)

// O caso do contrato 8: '' em numeric derrubava o UPDATE
const c8 = camposDoContrato({
  contract_value: '100', victor_fixed: '100', remainder_victor_pct: '0', remainder_fabricio_pct: '100',
  has_tax: false, tax_percentage: '', tax_client_percent: '', require_nf: false,
  deslocamento_valor_hora: '', displacement_hours: '', financial_rule_id: '13',
  projeto_victor_pct: '', projeto_victor_fixed: '', projeto_expenses: '',
}, { patch: true })
assert.equal(c8.tax_percentage, null, "tax_percentage '' vira null")
assert.equal(c8.tax_client_percent, 0)
assert.equal(c8.deslocamento_valor_hora, 0)
assert.equal(c8.financial_rule_id, 13)
assert.equal(c8.require_nf, false)
assert.equal(c8.remainder_victor_pct, 0, 'split 0 é legítimo (não vira 50)')
for (const [k, v] of Object.entries(c8)) assert.notEqual(v, '', `${k} não pode sair ''`)

// Valores válidos passam com o mesmo valor
const ok = camposDoContrato({
  contract_value: '1600.00', victor_fixed: 800, remainder_victor_pct: '50', remainder_fabricio_pct: 50,
  has_tax: true, tax_percentage: '7.00', tax_client_percent: '9.2',
})
assert.equal(ok.contract_value, 1600)
assert.equal(ok.victor_fixed, 800)
assert.equal(ok.remainder_victor_pct, 50)
assert.equal(ok.has_tax, true)
assert.equal(ok.tax_percentage, 7)
assert.equal(ok.tax_client_percent, 9.2)

// Ausentes caem nos defaults do POST
const vazio = camposDoContrato({})
assert.deepEqual(
  [vazio.contract_value, vazio.victor_fixed, vazio.remainder_victor_pct, vazio.has_tax, vazio.tax_percentage, vazio.financial_rule_id],
  [0, 0, 50, false, null, null])
assert.equal(numero('abc', null), null)
assert.equal(numero(0, 5), 0)

console.log('✅ contract-fields: require_nf, numéricos e caso do contrato 8')
