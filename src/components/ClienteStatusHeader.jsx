import { useState, useRef, useLayoutEffect, useEffect } from 'react'
import { createPortal } from 'react-dom'

// Status geral MANUAL do cliente no projeto (OK / Não OK / não avaliado) + comentário,
// no cabeçalho da matriz de /processos. Não lê nem altera os checks das etapas.
//   onStatus(true|false|null) → Promise que nunca rejeita (a tela reverte e avisa)
//   onComentario(texto)       → Promise; rejeição aparece no popover, que segue aberto

const LARGURA = 288
const MARGEM = 8

const fmtDataHora = (ts) =>
  new Date(ts).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })

const btnBase = 'px-1.5 py-0.5 rounded border text-[10px] leading-4 font-semibold whitespace-nowrap transition-colors'
const btnCinza = 'bg-surface-3 text-muted border-border-strong hover:text-text hover:border-border-stronger'

function BotaoStatus({ ativo, clsAtivo, rotulo, desde, disabled, onClick }) {
  const titulo = ativo
    ? [`${rotulo}${desde ? ` desde ${fmtDataHora(desde)}` : ''}`, 'Clique para voltar a não avaliado'].join('\n')
    : `Marcar como ${rotulo}`
  return (
    <button type="button" aria-pressed={ativo} title={titulo} disabled={disabled} onClick={onClick}
      className={`${btnBase} ${ativo ? clsAtivo : btnCinza}`}>
      {rotulo}
    </button>
  )
}

// Em portal no <body>: dentro da tabela seria cortado pelo overflow-x do contêiner.
function ComentarioPopover({ ancora, client, onClose, onSave }) {
  const original = client.comentario || ''
  const [texto, setTexto] = useState(original)
  const [saving, setSaving] = useState(false)
  const [erro, setErro] = useState('')
  const [pos, setPos] = useState({ top: 0, left: 0 })
  const ref = useRef(null)

  // Acompanha o ícone na rolagem (página ou tabela), sempre dentro da janela.
  useLayoutEffect(() => {
    function posicionar() {
      if (!ancora.current || !ref.current) return
      const a = ancora.current.getBoundingClientRect()
      const h = ref.current.offsetHeight
      const limitar = (v, max) => Math.max(MARGEM, Math.min(v, max - MARGEM))
      const abaixo = a.bottom + 6
      const top = abaixo + h + MARGEM <= window.innerHeight ? abaixo : a.top - h - 6
      setPos({
        top: limitar(top, window.innerHeight - h),
        left: limitar(a.left + a.width / 2 - LARGURA / 2, window.innerWidth - LARGURA),
      })
    }
    posicionar()
    window.addEventListener('scroll', posicionar, true)
    window.addEventListener('resize', posicionar)
    return () => {
      window.removeEventListener('scroll', posicionar, true)
      window.removeEventListener('resize', posicionar)
    }
  }, [ancora, erro])

  // Clique fora fecha só se nada foi digitado, para não perder texto.
  useEffect(() => {
    function fora(e) {
      if (ref.current?.contains(e.target) || ancora.current?.contains(e.target)) return
      if (texto === original && !saving) onClose()
    }
    document.addEventListener('mousedown', fora)
    return () => document.removeEventListener('mousedown', fora)
  }, [ancora, texto, original, saving, onClose])

  async function salvar() {
    setSaving(true)
    setErro('')
    try {
      await onSave(texto)
      onClose()
    } catch (e) {
      setErro(`Não foi possível salvar: ${e.message}`)
      setSaving(false)
    }
  }

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={`Comentário de ${client.name}`}
      style={{ position: 'fixed', top: pos.top, left: pos.left, width: LARGURA }}
      className="z-50 bg-surface border border-border-strong rounded-xl shadow-lg p-3 text-left"
      onKeyDown={(e) => { if (e.key === 'Escape' && !saving) onClose() }}
    >
      <p className="text-xs text-muted mb-2 truncate" title={client.name}>
        Comentário · <span className="text-text font-medium">{client.name}</span>
      </p>
      <textarea
        rows={4}
        autoFocus
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        placeholder="Comentário geral sobre este cliente no projeto"
        className="w-full bg-surface-2 border border-border-strong rounded-lg px-2 py-1.5 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500"
      />
      {erro && <p className="text-xs text-red-700 dark:text-red-400 mt-1">{erro}</p>}
      <div className="flex justify-end gap-2 mt-2">
        <button type="button" onClick={onClose} disabled={saving} className="px-3 py-1.5 bg-surface-2 hover:bg-surface-3 text-text-3 rounded-lg text-xs transition-colors">
          Cancelar
        </button>
        <button type="button" onClick={salvar} disabled={saving} className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-lg text-xs font-medium transition-colors">
          {saving ? 'Salvando...' : 'Salvar'}
        </button>
      </div>
    </div>,
    document.body,
  )
}

export default function ClienteStatusHeader({ client, onStatus, onComentario }) {
  const [salvando, setSalvando] = useState(false)
  const [aberto, setAberto] = useState(false)
  const icone = useRef(null)
  const { status_ok: status, status_em: desde, comentario } = client

  // Um clique por vez: respostas fora de ordem deixariam a tela diferente do banco.
  async function clicar(valor) {
    if (salvando) return
    setSalvando(true)
    await onStatus(status === valor ? null : valor)
    setSalvando(false)
  }

  return (
    <div className="flex items-center justify-center gap-1 mb-1.5">
      <BotaoStatus rotulo="OK" ativo={status === true} desde={desde} disabled={salvando} onClick={() => clicar(true)}
        clsAtivo="bg-emerald-600 border-emerald-600 text-white" />
      <BotaoStatus rotulo="Não OK" ativo={status === false} desde={desde} disabled={salvando} onClick={() => clicar(false)}
        clsAtivo="bg-red-600 border-red-600 text-white" />
      <button
        ref={icone}
        type="button"
        onClick={() => setAberto((v) => !v)}
        title={comentario || 'Adicionar comentário'}
        aria-label={comentario ? `Comentário de ${client.name}: ${comentario}` : `Adicionar comentário para ${client.name}`}
        aria-expanded={aberto}
        className={`p-1 rounded border transition-colors ${comentario
          ? 'bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/30'
          : 'border-transparent text-subtle hover:text-text hover:bg-surface-3'}`}
      >
        <svg viewBox="0 0 16 16" className="w-3 h-3" fill={comentario ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 2.5h12v8.5H7.5L4 14v-3H2z" />
        </svg>
      </button>
      {aberto && (
        <ComentarioPopover ancora={icone} client={client} onClose={() => setAberto(false)} onSave={onComentario} />
      )}
    </div>
  )
}
