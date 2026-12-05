// CNPJ — funções puras, usadas pelo backend (consultar-cnpj, processes) e pelo browser
// (cadastro de clientes / subclientes). Um dono só para o dígito verificador.

export const soDigitos = (v) => String(v ?? '').replace(/\D/g, '')

/** Dígitos verificadores do CNPJ. Evita gastar a cota da API com número inválido. */
export function cnpjValido(cnpj) {
  const d = soDigitos(cnpj)
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false
  const calc = (base) => {
    let peso = base.length - 7
    let soma = 0
    for (let i = 0; i < base.length; i++) {
      soma += Number(base[i]) * peso--
      if (peso < 2) peso = 9
    }
    const r = soma % 11
    return r < 2 ? 0 : 11 - r
  }
  return calc(d.slice(0, 12)) === Number(d[12]) && calc(d.slice(0, 13)) === Number(d[13])
}

/** 14 dígitos → 00.000.000/0000-00; qualquer outra coisa volta como veio. */
export function formatarCnpj(v) {
  const d = soDigitos(v)
  if (d.length !== 14) return v ?? ''
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
}
