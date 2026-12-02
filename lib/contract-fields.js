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
    tax_percentage: numero(body.tax_percentage, null),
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
