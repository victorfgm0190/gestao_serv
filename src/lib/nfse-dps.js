// Número da DPS mostrado na prévia. A prévia não reserva número (só lê o
// contador): o que ela mostra é PROVISÓRIO e pode mudar se outra nota for
// transmitida antes do "Confirmar e transmitir".
export function numeroDPSRotulo(resumo) {
  const n = resumo?.dps_number
  return resumo?.numero_provisorio ? `${n} (provisório — confirmado na transmissão)` : `${n}`
}
