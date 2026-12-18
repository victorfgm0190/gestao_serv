// Normalização dos campos de `contracts` vindos do body — dono único, usado pelo
// POST e pelo PATCH de api/contracts.js.
//
// ⚠️ Por que existe: o PATCH gravava os números crus do formulário. Contrato sem
// imposto manda `tax_percentage: ''` (openEdit faz `c.tax_percentage || ''`, e
// camposDaRegra devolve '' quando a regra não tem imposto) — o Postgres recusa
// `''` em numeric, o UPDATE inteiro falhava com 500 e nada era salvo (o caso do
// "Requer NF?" que voltava marcado no contrato 8). O POST já tratava com `|| null`.

// Vazio/ausente/inválido → fallback. Número válido (inclusive 0) passa com o mesmo valor.
export function numero(v, fallback) {
  if (v === '' || v === null || v === undefined) return fallback
  const n = typeof v === 'number' ? v : Number(String(v).trim())
  return Number.isFinite(n) ? n : fallback
}

// Split cadastrado. Não usar `|| 50`: 0 é um split legítimo (cliente 100/0).
export function splitPct(v, fallback) {
  return numero(v, fallback)
}

// Emite nota? Só `false` explícito desliga — ausente (undefined/null) ou '' de um
// form continua exigindo NF, o comportamento seguro: contrato sem NF sai inteiro
// da apuração fiscal.
export const requerNf = (v) => !(v === false || v === 'false' || v === 0 || v === '0')

const booleano = (v, fallback) => (v === undefined || v === null || v === '' ? fallback : v === true || v === 'true' || v === 1 || v === '1')

const idOuNull = (v) => {
  const n = parseInt(v, 10)
  return Number.isInteger(n) && n > 0 ? n : null
}

// Tomador da NF quando NÃO é o cliente do contrato. Vazio/inválido → null (o SQL
// ainda faz NULLIF contra client_id: "o próprio cliente" também vira NULL).
export const tomadorId = (v) => idOuNull(v)

const textoOuNull = (v) => (v === undefined || v === null || String(v).trim() === '' ? null : String(v))

// → valores prontos para o SQL. `patch: true` → require_nf ausente (undefined/null)
// sai null, e o UPDATE preserva a coluna (COALESCE): um PATCH de outra tela (ex.:
// imposto pelo Faturamento) não pode religar a NF em silêncio.
export function camposDoContrato(body = {}, { patch = false } = {}) {
  const ausente = body.require_nf === undefined || body.require_nf === null
  return {
    contract_value: numero(body.contract_value, 0),
    victor_fixed: numero(body.victor_fixed, 0),
    remainder_victor_pct: splitPct(body.remainder_victor_pct, 50),
    remainder_fabricio_pct: splitPct(body.remainder_fabricio_pct, 50),
    has_tax: booleano(body.has_tax, false),
    // Vazio → NULL (nunca ''); com "Tem imposto?" desmarcado explicitamente → 0.
    tax_percentage: numero(body.tax_percentage, body.has_tax === false || body.has_tax === 'false' ? 0 : null),
    tax_client_percent: numero(body.tax_client_percent, 0),
    deslocamento_valor_hora: numero(body.deslocamento_valor_hora, 0),
    displacement_hours: numero(body.displacement_hours, 0),
    financial_rule_id: idOuNull(body.financial_rule_id),
    projeto_victor_pct: numero(body.projeto_victor_pct, 0),
    projeto_victor_fixed: numero(body.projeto_victor_fixed, 0),
    projeto_expenses: numero(body.projeto_expenses, 0),
    require_nf: patch && ausente ? null : requerNf(body.require_nf),
  }
}

// PATCH parcial: cada coluna vem com `tem.<col>` (a chave veio no body?) e
// `v.<col>` (valor normalizado). O UPDATE faz `col = CASE WHEN tem THEN v ELSE col END`.
//
//   AUSENTE (chave fora do body)   → preserva a coluna.
//   ENVIADO VAZIO ('' ou null)     → limpa: texto/tomador/regra viram NULL, números
//                                    caem no default do POST.
//
// ⚠️ Por que existe: o PATCH regravava a linha inteira. Um chamador que mandava só
// parte dos campos (o "atualizar imposto" do Faturamento) apagava em silêncio o que
// não mandou — o tomador alternativo (invoice_client_id) em primeiro lugar.
// Exceção: `require_nf` ausente OU null preserva (só true/false explícito muda).
const COLUNAS_TEXTO = {
  name: (v) => textoOuNull(v),
  billing_type: (v) => textoOuNull(v) ?? 'mensal',
  deslocamento_tipo: (v) => textoOuNull(v) ?? 'nao_cobrado',
  projeto_split_mode: (v) => textoOuNull(v) ?? 'direct_split',
  cnpj: textoOuNull,
  notes: textoOuNull,
}
const COLUNAS_NORMALIZADAS = [
  'contract_value', 'victor_fixed', 'remainder_victor_pct', 'remainder_fabricio_pct',
  'has_tax', 'tax_percentage', 'tax_client_percent', 'deslocamento_valor_hora',
  'displacement_hours', 'financial_rule_id', 'projeto_victor_pct', 'projeto_victor_fixed',
  'projeto_expenses',
]

export function patchDoContrato(body = {}) {
  const veio = (k) => Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined
  const n = camposDoContrato(body, { patch: true })
  const tem = {}
  const v = {}
  for (const [k, f] of Object.entries(COLUNAS_TEXTO)) { tem[k] = veio(k); v[k] = f(body[k]) }
  for (const k of COLUNAS_NORMALIZADAS) { tem[k] = veio(k); v[k] = n[k] }
  tem.is_active = veio('is_active')
  v.is_active = body.is_active === undefined || body.is_active === null || body.is_active === '' ? true
    : body.is_active === true || body.is_active === 'true' || body.is_active === 1 || body.is_active === '1'
  tem.invoice_client_id = veio('invoice_client_id')
  v.invoice_client_id = tomadorId(body.invoice_client_id)
  tem.require_nf = n.require_nf !== null
  v.require_nf = n.require_nf
  // Nome é NOT NULL na prática: enviado vazio não apaga, preserva.
  if (tem.name && v.name === null) tem.name = false
  return { tem, v }
}
