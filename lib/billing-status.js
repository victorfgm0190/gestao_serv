// Situação de faturamento de um apontamento (time_entry) — regra única, usada por
// api/time-entries.js (deriva o campo) e pela tela de Apontamento (rótulos/filtro).
//
// Vínculos (não há invoice_id em time_entries):
//   OS → fatura   `invoices.time_entry_ids` contém o id (fatura por agenda); ou,
//                 para fatura de contrato fixo (`billing_type='contract'`), mesmo
//                 contrato + mês/ano da OS.
//   fatura → NFS-e  `nfse_emissions.invoice_id`. A NFS-e que vale para a fatura é
//                 escolhida no SQL: vigente (autorizada|enviada, não cancelada) →
//                 cancelada mais recente → erro mais recente. `substituida` nunca
//                 vale: a substituta tem o mesmo invoice_id e é ela a vigente.
//
// Só leitura: nada aqui mexe em cálculo, rateio ou emissão.

export const BILLING_STATUS = Object.freeze({
  NAO_FATURADO: 'nao_faturado',
  FATURADO_SEM_NF: 'faturado_sem_nf',
  NF_TRANSMITIDA: 'nf_transmitida',
  NF_ERRO: 'nf_erro',
  NF_CANCELADA: 'nf_cancelada',
  NF_DISPENSADA: 'nf_dispensada',
})

// row: { invoice_id, nfse_status, requer_nf } — como sai do SELECT de api/time-entries.js.
// `enviada` (transmitida, ainda sem autorização) conta como faturado sem NF; a
// tela diferencia pelo nfse_status ("NF enviada").
// `requer_nf` = COALESCE(invoices.require_nf, contrato da OS, contrato da fatura, true):
// a fatura é a fonte da verdade (congelada na emissão, api/invoices.js). Só `false`
// explícito dispensa — nulo/ausente exige NF, o default seguro.
// Fatura sem NF e sem NFS-e → nf_dispensada (concluída). Se houver NFS-e mesmo
// assim (emitida por exceção), vale a situação da nota.
export function statusFaturamento(row) {
  if (!row || row.invoice_id == null) return BILLING_STATUS.NAO_FATURADO
  if (!row.nfse_status && row.requer_nf === false) return BILLING_STATUS.NF_DISPENSADA
  switch (row.nfse_status) {
    case 'autorizada': return BILLING_STATUS.NF_TRANSMITIDA
    case 'erro': return BILLING_STATUS.NF_ERRO
    case 'cancelada': return BILLING_STATUS.NF_CANCELADA
    default: return BILLING_STATUS.FATURADO_SEM_NF
  }
}

// Filtro da tela (ordem dos chips).
export const FILTROS_FATURAMENTO = [
  ['', 'Todos'],
  [BILLING_STATUS.NAO_FATURADO, 'Não faturado'],
  [BILLING_STATUS.FATURADO_SEM_NF, 'Faturado sem NF'],
  [BILLING_STATUS.NF_TRANSMITIDA, 'NF transmitida'],
  [BILLING_STATUS.NF_ERRO, 'NF com erro'],
  [BILLING_STATUS.NF_CANCELADA, 'NF cancelada'],
  [BILLING_STATUS.NF_DISPENSADA, 'NF dispensada'],
]

// Grupos do card "Total horas" — mapa único status → grupo. Todo status cai em
// exatamente um grupo; `nf_dispensada` (contrato sem NF) é Concluído, nunca NF pendente.
export const GRUPO_FATURAMENTO = Object.freeze({
  A_FATURAR: 'a_faturar',
  NF_PENDENTE: 'nf_pendente',
  CONCLUIDO: 'concluido',
})

export const GRUPO_DO_STATUS = Object.freeze({
  [BILLING_STATUS.NAO_FATURADO]: GRUPO_FATURAMENTO.A_FATURAR,
  [BILLING_STATUS.FATURADO_SEM_NF]: GRUPO_FATURAMENTO.NF_PENDENTE,
  [BILLING_STATUS.NF_CANCELADA]: GRUPO_FATURAMENTO.NF_PENDENTE,
  [BILLING_STATUS.NF_ERRO]: GRUPO_FATURAMENTO.NF_PENDENTE,
  [BILLING_STATUS.NF_TRANSMITIDA]: GRUPO_FATURAMENTO.CONCLUIDO,
  [BILLING_STATUS.NF_DISPENSADA]: GRUPO_FATURAMENTO.CONCLUIDO,
})

// Ordem, rótulo e critério (tooltip) das linhas do card.
export const GRUPOS_CARD = [
  [GRUPO_FATURAMENTO.A_FATURAR, 'A faturar', 'Horas sem fatura gerada.'],
  [GRUPO_FATURAMENTO.NF_PENDENTE, 'NF pendente', 'Faturadas, mas a NFS-e ainda falta: não emitida (ou só enviada), cancelada sem reemissão ou com erro. Não inclui contrato sem NF.'],
  [GRUPO_FATURAMENTO.CONCLUIDO, 'Concluído', 'NFS-e autorizada, ou faturada em contrato que não requer NF.'],
]

// Status ausente/desconhecido conta como não faturado (o default seguro).
export const grupoDoStatus = (status) =>
  GRUPO_DO_STATUS[status] || GRUPO_DO_STATUS[BILLING_STATUS.NAO_FATURADO]
