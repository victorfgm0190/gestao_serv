import { Link } from 'react-router-dom'
import { BILLING_STATUS } from '../../lib/billing-status.js'

// Badge "Faturamento / NFS-e" de um apontamento. Lê só o que o GET de
// /api/time-entries devolve (billing_status + campos da fatura/NFS-e) — a regra
// de qual NFS-e vale para a fatura mora no SQL, a do status em lib/billing-status.js.

const ESTILO = {
  cinza: 'bg-surface-2 text-subtle border-border',
  ambar: 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-500/30',
  verde: 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-500/30',
  vermelho: 'bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-300 border-red-300 dark:border-red-500/30',
  cancelada: 'bg-surface-2 text-muted border-border-stronger line-through',
  // Situação concluída sem nota: verde apagado, sem chamar atenção como pendência.
  dispensada: 'bg-surface-2 text-emerald-700/80 dark:text-emerald-400/70 border-emerald-200 dark:border-emerald-500/20',
}

// Data/hora no fuso de São Paulo — o instante vem do banco, não da máquina.
function dataHoraBR(v) {
  if (!v) return null
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })
}

// → { rotulo, estilo, dica, temNf }
function descreverFaturamento(e) {
  const st = e?.billing_status || BILLING_STATUS.NAO_FATURADO
  if (st === BILLING_STATUS.NAO_FATURADO) {
    const dica = e?.requer_nf === false ? 'Não faturado · contrato sem NF' : 'Não faturado'
    return { rotulo: '—', estilo: ESTILO.cinza, dica, temNf: false }
  }
  const fatura = e.invoice_number ? `Fatura nº ${e.invoice_number}` : `Fatura #${e.invoice_id}`
  const linhas = [fatura]
  if (e.nfse_numero) linhas.push(`NFS-e nº ${e.nfse_numero}`)
  const tx = dataHoraBR(e.nfse_data_transmissao)
  if (tx) linhas.push(`Transmissão: ${tx}`)

  let rotulo, estilo
  if (st === BILLING_STATUS.NF_TRANSMITIDA) {
    rotulo = e.nfse_numero ? `NF nº ${e.nfse_numero}` : 'NF autorizada'
    estilo = ESTILO.verde
  } else if (st === BILLING_STATUS.NF_ERRO) {
    rotulo = 'NF erro'
    estilo = ESTILO.vermelho
    if (e.nfse_erro) linhas.push(`Erro: ${e.nfse_erro}`)
  } else if (st === BILLING_STATUS.NF_DISPENSADA) {
    rotulo = 'Sem NF'
    estilo = ESTILO.dispensada
    linhas.push('Contrato não requer NF')
  } else if (st === BILLING_STATUS.NF_CANCELADA) {
    rotulo = 'NF cancelada'
    estilo = ESTILO.cancelada
  } else if (e.nfse_status === 'enviada') {
    rotulo = 'NF enviada'
    estilo = ESTILO.ambar
    linhas.push('Aguardando autorização')
  } else {
    rotulo = 'Faturado'
    estilo = ESTILO.ambar
    linhas.push('NFS-e não emitida')
  }
  return { rotulo, estilo, dica: linhas.join('\n'), temNf: !!e.nfse_status }
}

// `link`: o badge da NF abre a tela "NFS-e emitidas" filtrada pela fatura. Só
// faz sentido para apontamento da empresa ativa (a tela lista a empresa ativa).
export default function BillingBadge({ e, compacto = false, link = false }) {
  const { rotulo, estilo, dica, temNf } = descreverFaturamento(e)
  const tamanho = compacto ? 'text-[9px] leading-none px-1 py-0.5' : 'text-[11px] px-2 py-0.5'
  const classe = `inline-block shrink-0 whitespace-nowrap rounded border font-medium ${tamanho} ${estilo}`
  if (link && temNf && e.invoice_id) {
    return (
      <Link
        to={`/faturamento/nfse-emitidas?invoice_id=${e.invoice_id}`}
        title={`${dica}\n\nClique para abrir em NFS-e emitidas`}
        onClick={(ev) => ev.stopPropagation()}
        className={`${classe} hover:underline`}
      >
        {rotulo}
      </Link>
    )
  }
  return <span title={dica} className={classe}>{rotulo}</span>
}
