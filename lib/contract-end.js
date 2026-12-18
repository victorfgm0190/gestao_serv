// Encerramento de contrato — dono único das regras (puro, sem `neon`).
//
// Encerrado = `contracts.end_year/end_month` preenchidos (o ÚLTIMO mês cobrável) e
// `is_active = false`. Nada é apagado: faturas, OS e histórico ficam; só deixam de
// existir pendências de competências POSTERIORES ao fim, e o contrato sai dos
// seletores de lançamento novo.
//
// `is_active = false` SEM fim é o estado antigo ("desativado"): continua fora de tudo.
// Encerrado (com fim) volta para a consulta do "A faturar" — os meses até o fim ainda
// podem estar devidos.
//
// Quem usa: api/contracts.js (encerrar/reativar), api/invoices.js (A faturar),
// lib/victor-momentos.js (previsão), Contracts.jsx e os seletores de contrato.

const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']

export const chaveMes = (y, m) => Number(y) * 12 + (Number(m) - 1)

// → { y, m } | null
export function fimDoContrato(ct) {
  const y = parseInt(ct?.end_year, 10)
  const m = parseInt(ct?.end_month, 10)
  return y > 0 && m >= 1 && m <= 12 ? { y, m } : null
}

// Encerrado = tem fim E foi desativado (?action=encerrar). Contrato ATIVO com fim é só
// "vigência" (gravada pelo Salvar da edição): continua ativo e cobrando até o fim.
export const contratoEncerrado = (ct) => fimDoContrato(ct) != null && ct.is_active === false

const mesAtual = () => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() + 1 } }

// Pode receber lançamento novo (OS, fatura manual)? Ativo e, havendo fim, o fim ainda
// não passou (vigência até Abr/2027 continua selecionável em Dez/2026).
export const contratoSelecionavel = (ct, hoje = mesAtual()) => {
  if (!ct || ct.is_active === false) return false
  const fim = fimDoContrato(ct)
  return !fim || chaveMes(fim.y, fim.m) >= chaveMes(hoje.y, hoje.m)
}

// Vigência no body do POST/PATCH (Salvar da edição). Chaves ausentes → { tem:false }
// (preserva); end_month/end_year vazios → sem fim (null); senão valida o mês.
// → { tem, fim: {y,m}|null } | { erro }
export function vigenciaDoBody(body = {}) {
  const veio = (k) => Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined
  if (!veio('end_year') && !veio('end_month')) return { tem: false, fim: null }
  const vazio = (v) => v === null || v === '' || v === 0 || v === '0'
  if (vazio(body.end_year) && vazio(body.end_month)) return { tem: true, fim: null }
  const b = fimDoBody(body)
  return b.erro ? { erro: 'Vigência: informe mês e ano do último mês cobrado, ou deixe "Sem fim".' } : { tem: true, fim: b.fim }
}

export const rotuloMes = (y, m) => `${MESES[Number(m) - 1]}/${y}`

// `ultima_fatura` = year*100+month (MAX das faturas do contrato) ou null.
export const mesDeChave100 = (k) => (k ? { y: Math.floor(Number(k) / 100), m: Number(k) % 100 } : null)

// Default do "Último mês cobrado": mês da última fatura; sem fatura, o mês anterior ao atual.
export function fimPadrao(ultima_fatura, hoje) {
  const u = mesDeChave100(ultima_fatura)
  if (u) return u
  return hoje.m === 1 ? { y: hoje.y - 1, m: 12 } : { y: hoje.y, m: hoje.m - 1 }
}

// O fim não pode ficar antes de uma fatura já existente. → null | { erro, ultima }
export function conflitoDoFim(fim, ultima_fatura) {
  const u = mesDeChave100(ultima_fatura)
  if (!fim || !u) return null
  if (chaveMes(fim.y, fim.m) >= chaveMes(u.y, u.m)) return null
  return {
    ultima: u,
    erro: `O contrato tem fatura em ${rotuloMes(u.y, u.m)}: o último mês cobrado não pode ser anterior a ele.`,
  }
}

// Meses do calendário avulso que o encerramento remove: depois do fim e sem fatura.
export function mesesAvulsoAposFim(schedule, fim) {
  if (!fim) return []
  return (schedule || []).filter((s) => !s.faturado && chaveMes(s.year, s.month) > chaveMes(fim.y, fim.m))
}

// Valida o body de ?action=encerrar. → { fim } | { erro }
export function fimDoBody({ end_month, end_year } = {}) {
  const m = parseInt(end_month, 10)
  const y = parseInt(end_year, 10)
  if (!(m >= 1 && m <= 12) || !(y >= 2000 && y <= 2100)) return { erro: 'Informe o último mês cobrado (mês e ano).' }
  return { fim: { y, m } }
}
