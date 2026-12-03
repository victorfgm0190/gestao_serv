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

export const contratoEncerrado = (ct) => fimDoContrato(ct) != null

// Pode receber lançamento novo (OS, fatura manual)? Ativo e não encerrado.
export const contratoSelecionavel = (ct) => !!ct && ct.is_active !== false && !contratoEncerrado(ct)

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
