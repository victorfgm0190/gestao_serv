// Roda com: node lib/contract-fields.test.js   (puro, não toca o banco)
import assert from 'node:assert/strict'
import { camposDoContrato, requerNf, numero, patchDoContrato } from './contract-fields.js'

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
// sem imposto (has_tax false explícito) → 0; com imposto e % vazio → NULL (nunca '')
assert.equal(c8.tax_percentage, 0, "tax_percentage '' sem imposto vira 0")
assert.equal(camposDoContrato({ has_tax: true, tax_percentage: '' }, { patch: true }).tax_percentage, null)
assert.equal(camposDoContrato({ tax_percentage: '' }, { patch: true }).tax_percentage, null)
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

// ── PATCH parcial: ausente preserva, enviado vazio limpa ──────────────────────
// Faturamento → "atualizar imposto": só imposto no body.
const fat = patchDoContrato({ tax_percentage: 8, has_tax: true })
assert.equal(fat.tem.invoice_client_id, false, 'PATCH parcial não toca o tomador')
for (const k of ['name', 'billing_type', 'cnpj', 'notes', 'financial_rule_id', 'deslocamento_tipo',
  'deslocamento_valor_hora', 'displacement_hours', 'contract_value', 'victor_fixed',
  'remainder_victor_pct', 'remainder_fabricio_pct', 'tax_client_percent', 'is_active',
  'projeto_split_mode', 'projeto_victor_pct', 'projeto_victor_fixed', 'projeto_expenses', 'require_nf']) {
  assert.equal(fat.tem[k], false, `${k} ausente preserva`)
}
assert.equal(fat.tem.tax_percentage, true)
assert.equal(fat.v.tax_percentage, 8)
assert.equal(fat.tem.has_tax, true)
assert.equal(fat.v.has_tax, true)

// Tela de Contratos com "Emitir para o próprio cliente" → invoice_client_id '' limpa.
const tela = patchDoContrato({ name: 'X', invoice_client_id: '', cnpj: '', notes: '', financial_rule_id: '' })
assert.equal(tela.tem.invoice_client_id, true, 'tomador enviado vazio é aplicado')
assert.equal(tela.v.invoice_client_id, null, '... e limpa')
assert.equal(tela.tem.cnpj, true); assert.equal(tela.v.cnpj, null)
assert.equal(tela.tem.notes, true); assert.equal(tela.v.notes, null)
assert.equal(tela.tem.financial_rule_id, true); assert.equal(tela.v.financial_rule_id, null)
// null também é "enviado vazio" (limpa), exceto require_nf (preserva).
assert.equal(patchDoContrato({ invoice_client_id: null }).tem.invoice_client_id, true)
assert.equal(patchDoContrato({ invoice_client_id: null }).v.invoice_client_id, null)
assert.equal(patchDoContrato({ require_nf: null }).tem.require_nf, false)
// Tomador escolhido passa.
const t20 = patchDoContrato({ invoice_client_id: '20' })
assert.equal(t20.tem.invoice_client_id, true); assert.equal(t20.v.invoice_client_id, 20)
// require_nf explícito muda.
assert.deepEqual([patchDoContrato({ require_nf: false }).tem.require_nf, patchDoContrato({ require_nf: false }).v.require_nf], [true, false])
// Nome vazio nunca apaga o nome.
assert.equal(patchDoContrato({ name: '' }).tem.name, false)
// Body vazio não muda nada.
assert.ok(Object.values(patchDoContrato({}).tem).every(x => x === false), 'body vazio = nenhuma coluna')

console.log('✅ contract-fields: require_nf, numéricos, contrato 8 e PATCH parcial')
