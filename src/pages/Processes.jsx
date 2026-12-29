import { useState, useEffect, useMemo, useCallback } from 'react'
import { useOutletContext, useParams, useNavigate, Link } from 'react-router-dom'
import { progressoDoProjeto, colunasDoCliente, chaveCheck, estadoDe } from '../../lib/proc-progress.js'
import { formatarCnpj } from '../../lib/cnpj.js'
import SubclienteForm from '../components/SubclienteForm'
import ClienteStatusHeader from '../components/ClienteStatusHeader'

// GESTÃO DE PROCESSOS — /processos (lista) e /processos/:id (detalhe + matriz).
// Projetos atravessam as duas empresas: a tela NÃO filtra pela empresa ativa do switcher.
// Todo acesso ao banco via /api/processes.
// Subclientes: cliente com subclientes no projeto tem uma coluna por subcliente (check
// por subcliente) + uma coluna-resumo calculada, não clicável. Percentuais vêm de
// lib/proc-progress.js (o mesmo usado pelo list-projects da API).

const API = '/api/processes'

const STATUS = [
  { value: 'ativo', label: 'Ativo', cls: 'bg-blue-50 text-blue-700 border-blue-300 dark:bg-blue-500/10 dark:text-blue-400 dark:border-blue-500/30' },
  { value: 'pausado', label: 'Pausado', cls: 'bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/30' },
  { value: 'concluido', label: 'Concluído', cls: 'bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/30' },
]
const statusInfo = (v) => STATUS.find((s) => s.value === v) || STATUS[0]

const inputCls = 'w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500'
const btnPrimary = 'px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-lg text-sm font-medium transition-colors'
const btnSecondary = 'px-3 py-2 bg-surface-2 hover:bg-surface-3 text-text-3 rounded-lg text-sm transition-colors'
const btnDanger = 'px-3 py-2 bg-surface-2 hover:bg-red-100 dark:hover:bg-red-500/20 text-muted hover:text-red-700 dark:hover:text-red-400 rounded-lg text-sm transition-colors'

function fmtData(iso) {
  if (!iso) return '—'
  const [y, m, d] = String(iso).slice(0, 10).split('-')
  return `${d}/${m}/${y}`
}
function fmtDataHora(ts) {
  if (!ts) return ''
  return new Date(ts).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })
}
const fmtPct = (n) => `${(Math.round(n * 10) / 10).toLocaleString('pt-BR')}%`

async function chamar(action, body, method = 'POST') {
  const res = await fetch(`${API}?action=${action}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `Erro ${res.status}`)
  return data
}

function StatusBadge({ status }) {
  const s = statusInfo(status)
  return <span className={`px-2 py-0.5 text-xs rounded-full border ${s.cls}`}>{s.label}</span>
}

function Barra({ pct }) {
  return (
    <div className="h-2 bg-surface-3 rounded-full overflow-hidden">
      <div
        className={`h-full rounded-full transition-all ${pct >= 100 ? 'bg-emerald-500' : 'bg-blue-500'}`}
        style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
      />
    </div>
  )
}

function CompanyTags({ ids, companies }) {
  return (
    <span className="inline-flex gap-1 flex-wrap justify-center">
      {(ids || []).map((id) => {
        const c = companies.find((x) => x.id === id)
        if (!c) return null
        return (
          <span
            key={id}
            className="px-1.5 py-0.5 text-[10px] font-medium rounded border"
            style={{ color: c.color, borderColor: `${c.color}66`, backgroundColor: `${c.color}14` }}
          >
            {c.name}
          </span>
        )
      })}
    </span>
  )
}

// Resumo calculado (não clicável): pendente (cinza) · parcial (amarelo) · concluído (verde ✓).
const ESTADO_CLS = {
  pendente: 'bg-surface-2 text-muted',
  parcial: 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400',
  concluido: 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
}
const ESTADO_ROTULO = { pendente: 'Pendente', parcial: 'Parcial', concluido: 'Concluído' }
// f = { concluidos, total, pct } (lib/proc-progress.js). `contagem` = o "2/3" exibido
// (por padrão o próprio f); `faltam` = nomes listados no tooltip.
function ResumoCell({ f, contagem = f, faltam = [], unidade, comPct = false, className = '' }) {
  const estado = estadoDe(f)
  const titulo = [
    `${ESTADO_ROTULO[estado]}: ${contagem.concluidos}/${contagem.total} ${unidade}`,
    faltam.length ? `Faltam: ${faltam.join(', ')}` : null,
  ].filter(Boolean).join('\n')
  return (
    <td title={titulo} className={`px-2 py-2 text-center text-xs font-semibold whitespace-nowrap ${ESTADO_CLS[estado]} ${className}`}>
      {estado === 'concluido' && '✓ '}{contagem.concluidos}/{contagem.total}
      {comPct && <div className="text-[10px] font-normal opacity-80">{fmtPct(f.pct)}</div>}
    </td>
  )
}

function Erro({ msg }) {
  if (!msg) return null
  return (
    <p className="text-red-700 dark:text-red-400 text-xs bg-red-50 dark:bg-red-500/10 border border-red-300 dark:border-red-500/30 rounded-lg px-3 py-2">
      {msg}
    </p>
  )
}

function Modal({ titulo, onClose, children, largura = 'max-w-lg' }) {
  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4" onMouseDown={onClose}>
      <div
        className={`bg-surface shadow-sm dark:shadow-none border border-border rounded-2xl p-6 w-full ${largura} max-h-[90vh] overflow-y-auto`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h3 className="text-lg font-bold text-text mb-4">{titulo}</h3>
        {children}
      </div>
    </div>
  )
}

// ── Seletor de clientes agrupado por empresa ─────────────────────────────────────────
// Um cliente das duas empresas aparece nos dois grupos; o check é pelo id, então
// marcar num grupo marca no outro.
function ClientPicker({ clients, companies, selected, onChange }) {
  const [busca, setBusca] = useState('')
  const sel = new Set(selected)
  const filtro = busca.trim().toLowerCase()

  function toggle(id) {
    const n = new Set(sel)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    onChange([...n])
  }
  function todosDa(lista, marcar) {
    const n = new Set(sel)
    lista.forEach((c) => (marcar ? n.add(c.id) : n.delete(c.id)))
    onChange([...n])
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <input placeholder="Buscar cliente..." value={busca} onChange={(e) => setBusca(e.target.value)} className={inputCls} />
        <span className="text-xs text-muted whitespace-nowrap">{sel.size} selecionado(s)</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {companies.map((co) => {
          const daEmpresa = clients.filter((c) => (c.company_ids || []).includes(co.id))
          const visiveis = daEmpresa.filter((c) => !filtro || c.name.toLowerCase().includes(filtro))
          const todosMarcados = daEmpresa.length > 0 && daEmpresa.every((c) => sel.has(c.id))
          return (
            <div key={co.id} className="border border-border rounded-xl p-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-semibold flex items-center gap-2 text-text">
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: co.color }} />
                  {co.name}
                </span>
                <label className="text-xs text-muted flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={todosMarcados}
                    disabled={!daEmpresa.length}
                    onChange={(e) => todosDa(daEmpresa, e.target.checked)}
                  />
                  selecionar todos
                </label>
              </div>
              <div className="space-y-1 max-h-56 overflow-y-auto scrollbar-discreta">
                {visiveis.length === 0 && <p className="text-xs text-faint">Nenhum cliente.</p>}
                {visiveis.map((c) => (
                  <label key={c.id} className="flex items-center gap-2 text-sm text-text-2 cursor-pointer px-1 py-0.5 rounded hover:bg-surface-2">
                    <input type="checkbox" checked={sel.has(c.id)} onChange={() => toggle(c.id)} />
                    <span className="truncate">{c.name}</span>
                  </label>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function useTodosClientes() {
  const [clients, setClients] = useState([])
  useEffect(() => {
    fetch('/api/clients')
      .then((r) => r.json())
      .then((d) => setClients(d.clients || []))
      .catch(() => setClients([]))
  }, [])
  return clients
}

// ── Modal Novo/Editar Projeto ────────────────────────────────────────────────────────
function ProjectModal({ inicial, clienteIdsIniciais, companies, onClose, onSaved }) {
  const clients = useTodosClientes()
  const [form, setForm] = useState({
    nome: inicial?.nome || '',
    descricao: inicial?.descricao || '',
    status: inicial?.status || 'ativo',
    data_inicio: inicial?.data_inicio || '',
    data_prevista: inicial?.data_prevista || '',
  })
  const [clientIds, setClientIds] = useState(clienteIdsIniciais || [])
  const [saving, setSaving] = useState(false)
  const [erro, setErro] = useState('')
  const editando = Boolean(inicial?.id)

  async function salvar() {
    if (!form.nome.trim()) return setErro('Informe o nome do projeto.')
    if (editando && clienteIdsIniciais?.some((id) => !clientIds.includes(id))) {
      if (!confirm('Clientes desmarcados perderão os checks, o status e o comentário deste projeto. Continuar?')) return
    }
    setSaving(true)
    setErro('')
    try {
      const body = { ...form, client_ids: clientIds }
      const data = editando
        ? await chamar('update-project', { ...body, id: inicial.id })
        : await chamar('create-project', body)
      onSaved(data)
    } catch (e) {
      setErro(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal titulo={editando ? 'Editar projeto' : 'Novo projeto'} onClose={onClose} largura="max-w-3xl">
      <div className="space-y-3">
        <div>
          <label className="text-xs text-muted">Nome *</label>
          <input value={form.nome} onChange={(e) => setForm((f) => ({ ...f, nome: e.target.value }))} className={inputCls} placeholder="Ex.: Reforma Tributária" autoFocus />
        </div>
        <div>
          <label className="text-xs text-muted">Descrição</label>
          <textarea rows={2} value={form.descricao} onChange={(e) => setForm((f) => ({ ...f, descricao: e.target.value }))} className={inputCls} />
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="text-xs text-muted">Status</label>
            <select value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))} className={inputCls}>
              {STATUS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs text-muted">Início</label>
            <input type="date" value={form.data_inicio} onChange={(e) => setForm((f) => ({ ...f, data_inicio: e.target.value }))} className={inputCls} />
          </div>
          <div>
            <label className="text-xs text-muted">Previsão</label>
            <input type="date" value={form.data_prevista} onChange={(e) => setForm((f) => ({ ...f, data_prevista: e.target.value }))} className={inputCls} />
          </div>
        </div>
        <div>
          <label className="text-xs text-muted block mb-1">Clientes</label>
          <ClientPicker clients={clients} companies={companies} selected={clientIds} onChange={setClientIds} />
        </div>
        <Erro msg={erro} />
      </div>
      <div className="flex gap-3 mt-5">
        <button onClick={onClose} className={`flex-1 ${btnSecondary}`}>Cancelar</button>
        <button onClick={salvar} disabled={saving} className={`flex-1 ${btnPrimary}`}>{saving ? 'Salvando...' : 'Salvar'}</button>
      </div>
    </Modal>
  )
}

// Todos os subclientes (client_units), de todos os clientes.
function useTodasUnidades() {
  const [units, setUnits] = useState([])
  const [erro, setErro] = useState('')
  useEffect(() => {
    fetch(`${API}?action=list-units`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(d.error || `Erro ${r.status}`)
        setUnits(d.units || [])
      })
      .catch((e) => setErro(e.message))
  }, [])
  return [units, setUnits, erro]
}

const mesmaLista = (a, b) => a.length === b.length && a.every((x) => b.includes(x))

// Gerenciar clientes + subclientes do projeto. Tudo vai num único set-clients
// (transação). Mudanças com efeito nos checks passam por um passo de revisão:
//   • 1º subcliente de cliente que já tem marcações → pergunta se copia (Sim/Não);
//   • remover todos os subclientes → volta ao check no cliente;
//   • desvincular subcliente / cliente → apaga os checks dele.
function ClientsModal({ projectId, clientsDoProjeto, checks, companies, onClose, onSaved }) {
  const clients = useTodosClientes()
  const [units, setUnits, erroUnits] = useTodasUnidades()
  const iniciais = useMemo(() => clientsDoProjeto.map((c) => c.id), [clientsDoProjeto])
  const unidadesIniciais = useMemo(
    () => Object.fromEntries(clientsDoProjeto.map((c) => [c.id, (c.units || []).map((u) => u.id)])),
    [clientsDoProjeto],
  )
  const [clientIds, setClientIds] = useState(iniciais)
  const [sel, setSel] = useState(unidadesIniciais) // { client_id: [unit_id] }
  const [novoPara, setNovoPara] = useState(null) // client_id com o form "+ novo subcliente" aberto
  const [revisao, setRevisao] = useState(null) // { itens, copiar: { client_id: bool } }
  const [saving, setSaving] = useState(false)
  const [erro, setErro] = useState('')

  const nomeCliente = (id) => clients.find((c) => c.id === id)?.name || clientsDoProjeto.find((c) => c.id === id)?.name || `#${id}`
  const nomeUnidade = (id) => units.find((u) => u.id === id)?.nome || `#${id}`
  // Ativos + os inativos que já estão no projeto (para poder desmarcá-los).
  const unidadesDe = (cid) =>
    units.filter((u) => u.client_id === cid && (u.ativo || (unidadesIniciais[cid] || []).includes(u.id)))
  const selecionados = [...clientIds].sort((a, b) => nomeCliente(a).localeCompare(nomeCliente(b), 'pt-BR'))

  function toggleUnit(cid, uid) {
    setSel((s) => {
      const atual = s[cid] || []
      return { ...s, [cid]: atual.includes(uid) ? atual.filter((x) => x !== uid) : [...atual, uid] }
    })
  }

  function mudancas() {
    const units = []
    const itens = []
    for (const cid of clientIds) {
      const ant = unidadesIniciais[cid] || []
      const nov = sel[cid] || []
      if (mesmaLista(ant, nov)) continue
      units.push({ client_id: cid, unit_ids: nov })
      if (!iniciais.includes(cid)) continue // cliente novo no projeto: não tem marcações
      if (!ant.length) {
        const temMarcacao = checks.some((c) => c.client_id === cid && !c.unit_id && (c.concluido || c.observacao))
        if (temMarcacao) itens.push({ tipo: 'copiar', cid })
      } else if (!nov.length) {
        itens.push({ tipo: 'voltar', cid })
      } else {
        const rem = ant.filter((x) => !nov.includes(x))
        if (rem.length) itens.push({ tipo: 'remover-unidades', cid, nomes: rem.map(nomeUnidade) })
      }
    }
    iniciais.filter((id) => !clientIds.includes(id)).forEach((cid) => itens.push({ tipo: 'remover-cliente', cid }))
    return { units, itens }
  }

  async function gravar(copiar) {
    setSaving(true)
    setErro('')
    try {
      const { units: u } = mudancas()
      onSaved(await chamar('set-clients', {
        project_id: projectId,
        client_ids: clientIds,
        units: u.map((x) => ({ ...x, copiar: Boolean(copiar[x.client_id]) })),
      }))
    } catch (e) {
      setErro(e.message)
      setSaving(false)
    }
  }

  function salvar() {
    const { itens } = mudancas()
    if (!itens.length) return gravar({})
    setRevisao({ itens, copiar: Object.fromEntries(itens.filter((i) => i.tipo === 'copiar').map((i) => [i.cid, true])) })
  }

  if (revisao) {
    return (
      <Modal titulo="Confirmar alterações" onClose={() => setRevisao(null)} largura="max-w-2xl">
        <div className="space-y-3">
          {revisao.itens.map((it) => (
            <div key={`${it.tipo}:${it.cid}`} className="border border-border rounded-lg p-3 text-sm text-text-2">
              <p className="font-medium text-text mb-1">{nomeCliente(it.cid)}</p>
              {it.tipo === 'copiar' && (
                <>
                  <p>As marcações passam a ser por subcliente. Copiar as marcações atuais para os subclientes selecionados?</p>
                  <div className="flex gap-4 mt-2">
                    {[[true, 'Sim, copiar'], [false, 'Não, começar em branco']].map(([v, rot]) => (
                      <label key={rot} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          checked={revisao.copiar[it.cid] === v}
                          onChange={() => setRevisao((r) => ({ ...r, copiar: { ...r.copiar, [it.cid]: v } }))}
                        />
                        {rot}
                      </label>
                    ))}
                  </div>
                </>
              )}
              {it.tipo === 'voltar' && (
                <p>Sem subclientes, o check volta a ser no cliente. Etapas concluídas em <b>todos</b> os subclientes ficam marcadas no cliente; as marcações por subcliente são apagadas.</p>
              )}
              {it.tipo === 'remover-unidades' && (
                <p>Os checks de <b>{it.nomes.join(', ')}</b> neste projeto serão apagados.</p>
              )}
              {it.tipo === 'remover-cliente' && <p>Sai do projeto e perde os checks (inclusive dos subclientes), o status e o comentário.</p>}
            </div>
          ))}
          <Erro msg={erro} />
        </div>
        <div className="flex gap-3 mt-5">
          <button onClick={() => setRevisao(null)} disabled={saving} className={`flex-1 ${btnSecondary}`}>Voltar</button>
          <button onClick={() => gravar(revisao.copiar)} disabled={saving} className={`flex-1 ${btnPrimary}`}>
            {saving ? 'Salvando...' : 'Confirmar e salvar'}
          </button>
        </div>
      </Modal>
    )
  }

  return (
    <Modal titulo="Gerenciar clientes" onClose={onClose} largura="max-w-3xl">
      <ClientPicker clients={clients} companies={companies} selected={clientIds} onChange={setClientIds} />

      {selecionados.length > 0 && (
        <div className="mt-5">
          <p className="text-xs text-muted mb-1">Subclientes (opcional)</p>
          <p className="text-xs text-subtle mb-2">
            Marque as empresas do grupo que participam do projeto: o check passa a ser por subcliente. Sem nenhum marcado, o check é no cliente.
          </p>
          <div className="space-y-2">
            {selecionados.map((cid) => {
              const lista = unidadesDe(cid)
              const marcados = sel[cid] || []
              return (
                <div key={cid} className="border border-border rounded-xl p-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-medium text-text truncate">{nomeCliente(cid)}</span>
                    <span className="text-xs text-subtle whitespace-nowrap">
                      {marcados.length ? `${marcados.length} subcliente(s)` : 'check no cliente'}
                    </span>
                  </div>
                  {lista.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 mt-2">
                      {lista.map((u) => (
                        <label key={u.id} className="flex items-center gap-2 text-sm text-text-2 cursor-pointer px-1 py-0.5 rounded hover:bg-surface-2 min-w-0">
                          <input type="checkbox" checked={marcados.includes(u.id)} onChange={() => toggleUnit(cid, u.id)} />
                          <span className="truncate" title={u.cnpj ? formatarCnpj(u.cnpj) : ''}>{u.nome}</span>
                          {!u.ativo && <span className="text-[10px] text-subtle">(inativo)</span>}
                        </label>
                      ))}
                    </div>
                  )}
                  {novoPara === cid ? (
                    <div className="mt-2">
                      <SubclienteForm
                        clientId={cid}
                        onSaved={(u) => {
                          setUnits((l) => [...l, u])
                          setSel((s) => ({ ...s, [cid]: [...(s[cid] || []), u.id] }))
                          setNovoPara(null)
                        }}
                        onCancel={() => setNovoPara(null)}
                      />
                    </div>
                  ) : (
                    <button onClick={() => setNovoPara(cid)} className="mt-2 text-xs text-blue-700 dark:text-blue-400 hover:underline">
                      + novo subcliente
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      <div className="mt-3"><Erro msg={erro || erroUnits} /></div>
      <div className="flex gap-3 mt-5">
        <button onClick={onClose} className={`flex-1 ${btnSecondary}`}>Cancelar</button>
        <button onClick={salvar} disabled={saving} className={`flex-1 ${btnPrimary}`}>{saving ? 'Salvando...' : 'Salvar clientes'}</button>
      </div>
    </Modal>
  )
}

function StageModal({ inicial, onClose, onSave }) {
  const [nome, setNome] = useState(inicial?.nome || '')
  const [descricao, setDescricao] = useState(inicial?.descricao || '')
  const [saving, setSaving] = useState(false)
  const [erro, setErro] = useState('')

  async function salvar() {
    if (!nome.trim()) return setErro('Informe o nome da etapa.')
    setSaving(true)
    setErro('')
    try {
      await onSave({ nome, descricao })
    } catch (e) {
      setErro(e.message)
      setSaving(false)
    }
  }

  return (
    <Modal titulo={inicial?.id ? 'Editar etapa' : 'Nova etapa'} onClose={onClose}>
      <div className="space-y-3">
        <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome da etapa" className={inputCls} autoFocus
          onKeyDown={(e) => e.key === 'Enter' && salvar()} />
        <textarea rows={3} value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Descrição (opcional)" className={inputCls} />
        <Erro msg={erro} />
      </div>
      <div className="flex gap-3 mt-5">
        <button onClick={onClose} className={`flex-1 ${btnSecondary}`}>Cancelar</button>
        <button onClick={salvar} disabled={saving} className={`flex-1 ${btnPrimary}`}>{saving ? 'Salvando...' : 'Salvar'}</button>
      </div>
    </Modal>
  )
}

function ObsModal({ stage, client, unit, check, onClose, onSave }) {
  const [texto, setTexto] = useState(check?.observacao || '')
  const [saving, setSaving] = useState(false)
  const [erro, setErro] = useState('')

  async function salvar() {
    setSaving(true)
    setErro('')
    try {
      await onSave(texto)
    } catch (e) {
      setErro(e.message)
      setSaving(false)
    }
  }

  return (
    <Modal titulo="Observação" onClose={onClose}>
      <p className="text-sm text-muted mb-3">
        <span className="text-text">{stage.nome}</span> · <span className="text-text">{client.name}</span>
        {unit && <> · <span className="text-text">{unit.nome}</span></>}
        {check?.concluido && <span className="block text-xs mt-1">Concluído em {fmtDataHora(check.concluido_em)}</span>}
      </p>
      <textarea rows={4} value={texto} onChange={(e) => setTexto(e.target.value)} className={inputCls} autoFocus placeholder="Anotação sobre este cliente nesta etapa" />
      <div className="mt-3"><Erro msg={erro} /></div>
      <div className="flex gap-3 mt-5">
        <button onClick={onClose} className={`flex-1 ${btnSecondary}`}>Cancelar</button>
        <button onClick={salvar} disabled={saving} className={`flex-1 ${btnPrimary}`}>{saving ? 'Salvando...' : 'Salvar'}</button>
      </div>
    </Modal>
  )
}

// ── Lista de projetos ────────────────────────────────────────────────────────────────
function ProjectList() {
  const { companies } = useOutletContext()
  const navigate = useNavigate()
  const [projects, setProjects] = useState([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState('')
  const [filtro, setFiltro] = useState('todos')
  const [novo, setNovo] = useState(false)

  const carregar = useCallback(async () => {
    setLoading(true)
    setErro('')
    try {
      const res = await fetch(`${API}?action=list-projects`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `Erro ${res.status}`)
      setProjects(data.projects || [])
    } catch (e) {
      setErro(e.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { carregar() }, [carregar])

  const visiveis = filtro === 'todos' ? projects : projects.filter((p) => p.status === filtro)

  return (
    <div className="p-8">
      <div className="flex items-center justify-between mb-6 gap-4 flex-wrap">
        <div>
          <h2 className="text-2xl font-bold text-text">Gestão de Processos</h2>
          <p className="text-muted text-sm mt-1">Projetos com etapas e acompanhamento por cliente (Lumen e Imperium)</p>
        </div>
        <button onClick={() => setNovo(true)} className={btnPrimary}>+ Novo Projeto</button>
      </div>

      <div className="flex gap-2 mb-5 flex-wrap">
        {[{ value: 'todos', label: 'Todos' }, ...STATUS].map((s) => (
          <button
            key={s.value}
            onClick={() => setFiltro(s.value)}
            className={`px-3 py-1.5 rounded-lg text-sm transition-colors ${filtro === s.value ? 'bg-surface-3 text-text' : 'bg-surface-2 text-muted hover:bg-surface-3'}`}
          >
            {s.label}
            <span className="ml-1.5 text-xs text-subtle">
              {s.value === 'todos' ? projects.length : projects.filter((p) => p.status === s.value).length}
            </span>
          </button>
        ))}
      </div>

      {erro && <div className="mb-4"><Erro msg={erro} /></div>}

      {loading ? (
        <div className="text-subtle text-sm">Carregando...</div>
      ) : visiveis.length === 0 ? (
        <div className="text-center py-16 text-faint">
          <p className="text-4xl mb-3">🗂️</p>
          <p>Nenhum projeto{filtro !== 'todos' ? ' com este status' : ''}.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {visiveis.map((p) => (
            <Link
              key={p.id}
              to={`/processos/${p.id}`}
              className="bg-surface shadow-sm dark:shadow-none border border-border rounded-xl p-5 hover:border-border-stronger transition-colors block"
            >
              <div className="flex items-start justify-between gap-3 mb-2">
                <h3 className="font-semibold text-text">{p.nome}</h3>
                <StatusBadge status={p.status} />
              </div>
              {p.descricao && <p className="text-sm text-muted line-clamp-2 mb-3">{p.descricao}</p>}
              <div className="text-xs text-subtle mb-3">
                Início {fmtData(p.data_inicio)} · Previsão {fmtData(p.data_prevista)}
              </div>
              <div className="flex items-center gap-3 mb-2">
                <div className="flex-1"><Barra pct={p.percentual} /></div>
                <span className="text-sm font-medium text-text w-14 text-right">{fmtPct(p.percentual)}</span>
              </div>
              <div className="flex gap-4 text-xs text-muted">
                <span>
                  👥 {p.qtd_clientes} cliente(s)
                  {p.qtd_unidades !== p.qtd_clientes && <span className="text-subtle"> · {p.qtd_unidades} unidade(s)</span>}
                </span>
                <span>🧩 {p.qtd_etapas} etapa(s)</span>
                <span>✔ {p.qtd_concluidos}/{p.total_checks}</span>
              </div>
            </Link>
          ))}
        </div>
      )}

      {novo && (
        <ProjectModal
          companies={companies}
          onClose={() => setNovo(false)}
          onSaved={(data) => {
            setNovo(false)
            navigate(`/processos/${data.project.id}`)
          }}
        />
      )}
    </div>
  )
}

// ── Detalhe do projeto ───────────────────────────────────────────────────────────────
const chaveDe = (c) => chaveCheck(c.stage_id, c.client_id, c.unit_id)

function ProjectDetail({ id }) {
  const { companies } = useOutletContext()
  const navigate = useNavigate()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [soPendencias, setSoPendencias] = useState(false)
  const [editando, setEditando] = useState(false)
  const [gerClientes, setGerClientes] = useState(false)
  const [stageModal, setStageModal] = useState(null) // {} = nova, stage = editar
  const [obsModal, setObsModal] = useState(null) // { stage, client, unit|null }
  const [ocupado, setOcupado] = useState(false)

  const carregar = useCallback(async () => {
    setErro('')
    try {
      const res = await fetch(`${API}?action=get-project&id=${id}`)
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || `Erro ${res.status}`)
      setData(d)
    } catch (e) {
      setErro(e.message)
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => { carregar() }, [carregar])

  // Aviso de erro de gravação some sozinho.
  useEffect(() => {
    if (!aviso) return
    const t = setTimeout(() => setAviso(''), 5000)
    return () => clearTimeout(t)
  }, [aviso])

  const checksMap = useMemo(() => {
    const m = new Map()
    ;(data?.checks || []).forEach((c) => m.set(chaveDe(c), c))
    return m
  }, [data])
  const prog = useMemo(
    () => progressoDoProjeto({ clients: data?.clients || [], stages: data?.stages || [], checks: data?.checks || [] }),
    [data],
  )

  if (loading) return <div className="p-8 text-subtle text-sm">Carregando...</div>
  if (!data) {
    return (
      <div className="p-8 space-y-4">
        <Link to="/processos" className="text-sm text-muted hover:text-text">← Projetos</Link>
        <Erro msg={erro || 'Projeto não encontrado.'} />
      </div>
    )
  }

  const { project, clients, stages } = data
  const ck = (sid, cid, uid) => checksMap.get(chaveCheck(sid, cid, uid))
  const pctEtapa = (s) => prog.etapa(s.id).pct
  const totalChecks = prog.total
  const concluidos = prog.concluidos
  const pctGeral = prog.pct
  const todasColunas = clients.flatMap(colunasDoCliente)

  // "Mostrar só pendências": etapa < 100%; coluna (subcliente ou cliente sem
  // subclientes) < 100%. Cliente com subclientes aparece se sobrar algum subcliente.
  // Cliente "Não OK" (status manual) também é pendência: aparece inteiro, com todos os
  // subclientes, mesmo a 100%. "OK" não esconde nada.
  const etapasVisiveis = soPendencias ? stages.filter((s) => pctEtapa(s) < 100) : stages
  const grupos = clients
    .map((c) => {
      const units = c.units || []
      if (c.status_ok === false) return { client: c, units }
      if (!units.length) return soPendencias && prog.cliente(c.id).pct >= 100 ? null : { client: c, units: [] }
      const vis = soPendencias ? units.filter((u) => prog.coluna(c.id, u.id).pct < 100) : units
      return vis.length ? { client: c, units: vis } : null
    })
    .filter(Boolean)
  const naoOk = clients.filter((c) => c.status_ok === false)
  const temSubclientes = grupos.some((g) => g.units.length)

  // Troca checks localmente (otimista). Devolve uma função que reverte SÓ as células
  // tocadas — um snapshot inteiro desfaria também outros cliques feitos no meio tempo.
  function aplicarChecks(novos) {
    const anteriores = novos.map((c) => checksMap.get(chaveDe(c)) || {
      stage_id: c.stage_id, client_id: c.client_id, unit_id: c.unit_id ?? null, concluido: false, concluido_em: null, observacao: null,
    })
    setData((d) => {
      const m = new Map(d.checks.map((c) => [chaveDe(c), c]))
      novos.forEach((c) => m.set(chaveDe(c), { ...m.get(chaveDe(c)), ...c }))
      return { ...d, checks: [...m.values()] }
    })
    return () => aplicarChecks(anteriores)
  }

  async function toggle(stage, client, unit) {
    const unitId = unit?.id ?? null
    const atual = ck(stage.id, client.id, unitId)
    const novo = !atual?.concluido
    const reverter = aplicarChecks([{
      stage_id: stage.id, client_id: client.id, unit_id: unitId, concluido: novo,
      concluido_em: novo ? new Date().toISOString() : null,
      observacao: atual?.observacao ?? null,
    }])
    try {
      const r = await chamar('toggle-check', { stage_id: stage.id, client_id: client.id, unit_id: unitId, concluido: novo })
      aplicarChecks([r.check])
    } catch (e) {
      reverter()
      setAviso(`Não foi possível salvar: ${e.message}`)
    }
  }

  // Marca todos os subclientes e os clientes sem subclientes.
  async function marcarTodos(stage) {
    const marcar = pctEtapa(stage) < 100
    const agora = new Date().toISOString()
    const reverter = aplicarChecks(todasColunas.map((col) => {
      const atual = ck(stage.id, col.client_id, col.unit_id)
      return {
        stage_id: stage.id, client_id: col.client_id, unit_id: col.unit_id, concluido: marcar,
        concluido_em: marcar ? (atual?.concluido ? atual.concluido_em : agora) : null,
        observacao: atual?.observacao ?? null,
      }
    }))
    try {
      const r = await chamar('check-all-stage', { stage_id: stage.id, concluido: marcar })
      aplicarChecks(r.checks)
    } catch (e) {
      reverter()
      setAviso(`Não foi possível salvar: ${e.message}`)
    }
  }

  // Status geral e comentário do cliente no projeto: manuais, não tocam os checks.
  // Só os campos passados mudam (e só eles são revertidos em caso de erro).
  function aplicarCliente(clientId, campos) {
    setData((d) => ({ ...d, clients: d.clients.map((c) => (c.id === clientId ? { ...c, ...campos } : c)) }))
  }

  async function salvarStatusCliente(client, novo) {
    const { status_ok = null, status_em = null } = client
    aplicarCliente(client.id, { status_ok: novo, status_em: new Date().toISOString() })
    try {
      const r = await chamar('set-client-status', { project_id: project.id, client_id: client.id, status_ok: novo })
      aplicarCliente(client.id, { status_ok: r.client.status_ok, status_em: r.client.status_em })
    } catch (e) {
      aplicarCliente(client.id, { status_ok, status_em })
      setAviso(`Não foi possível salvar o status de ${client.name}: ${e.message}`)
    }
  }

  // Erro sobe para o popover, que continua aberto com o texto digitado.
  async function salvarComentarioCliente(client, texto) {
    const r = await chamar('set-client-status', { project_id: project.id, client_id: client.id, comentario: texto })
    aplicarCliente(client.id, { comentario: r.client.comentario })
  }

  async function salvarObs(texto) {
    const { stage, client, unit } = obsModal
    const r = await chamar('toggle-check', { stage_id: stage.id, client_id: client.id, unit_id: unit?.id ?? null, observacao: texto })
    aplicarChecks([r.check])
    setObsModal(null)
  }

  async function salvarEtapa({ nome, descricao }) {
    if (stageModal?.id) {
      const r = await chamar('update-stage', { id: stageModal.id, nome, descricao })
      setData((d) => ({ ...d, stages: d.stages.map((s) => (s.id === r.stage.id ? r.stage : s)) }))
    } else {
      const r = await chamar('create-stage', { project_id: project.id, nome, descricao })
      setData((d) => ({ ...d, stages: [...d.stages, r.stage] }))
    }
    setStageModal(null)
  }

  async function excluirEtapa(stage) {
    if (!confirm(`Excluir a etapa "${stage.nome}"? Os checks dela serão apagados.`)) return
    try {
      await chamar('delete-stage', { id: stage.id }, 'DELETE')
      setData((d) => ({
        ...d,
        stages: d.stages.filter((s) => s.id !== stage.id),
        checks: d.checks.filter((c) => c.stage_id !== stage.id),
      }))
    } catch (e) {
      setAviso(e.message)
    }
  }

  async function mover(stage, delta) {
    const i = stages.findIndex((s) => s.id === stage.id)
    const j = i + delta
    if (j < 0 || j >= stages.length || ocupado) return
    const nova = [...stages]
    ;[nova[i], nova[j]] = [nova[j], nova[i]]
    const ordenadas = nova.map((s, k) => ({ ...s, ordem: k + 1 }))
    const anterior = stages
    setData((d) => ({ ...d, stages: ordenadas }))
    setOcupado(true)
    try {
      const r = await chamar('reorder-stages', { project_id: project.id, stages: ordenadas.map((s) => ({ id: s.id, ordem: s.ordem })) })
      setData((d) => ({ ...d, stages: r.stages }))
    } catch (e) {
      setData((d) => ({ ...d, stages: anterior }))
      setAviso(`Não foi possível reordenar: ${e.message}`)
    } finally {
      setOcupado(false)
    }
  }

  async function excluirProjeto() {
    if (!confirm(`Excluir o projeto "${project.nome}"? Etapas, vínculos e checks serão apagados. Esta ação não pode ser desfeita.`)) return
    try {
      await chamar('delete-project', { id: project.id }, 'DELETE')
      navigate('/processos')
    } catch (e) {
      setAviso(e.message)
    }
  }

  const clienteIds = clients.map((c) => c.id)

  // Célula clicável: cliente sem subclientes (unit null) ou um subcliente.
  function celula(s, c, u, bordaEsq) {
    const atual = ck(s.id, c.id, u?.id ?? null)
    const titulo = [
      u ? `${c.name} · ${u.nome}` : null,
      atual?.concluido ? `Concluído em ${fmtDataHora(atual.concluido_em)}` : 'Pendente',
      atual?.observacao ? `Obs.: ${atual.observacao}` : null,
      'Clique direito: observação',
    ].filter(Boolean).join('\n')
    const abrirObs = () => setObsModal({ stage: s, client: c, unit: u })
    return (
      <td
        key={u ? `${c.id}:${u.id}` : c.id}
        title={titulo}
        onContextMenu={(e) => { e.preventDefault(); abrirObs() }}
        className={`border-b border-border px-2 py-2 text-center relative ${bordaEsq ? 'border-l' : ''} ${atual?.concluido ? 'bg-emerald-50 dark:bg-emerald-500/10' : ''}`}
      >
        <input
          type="checkbox"
          checked={Boolean(atual?.concluido)}
          onChange={() => toggle(s, c, u)}
          className="w-4 h-4 cursor-pointer accent-emerald-600"
        />
        <button
          onClick={abrirObs}
          className={`absolute top-0.5 right-1 text-[11px] ${atual?.observacao ? 'opacity-100' : 'opacity-0 group-hover:opacity-40 hover:!opacity-100'}`}
          title={atual?.observacao ? `Obs.: ${atual.observacao}` : 'Adicionar observação'}
        >
          📝
        </button>
      </td>
    )
  }

  return (
    <div className="p-8">
      <Link to="/processos" className="text-sm text-muted hover:text-text">← Projetos</Link>

      {/* Cabeçalho */}
      <div className="bg-surface shadow-sm dark:shadow-none border border-border rounded-xl p-5 mt-3 mb-5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="min-w-0">
            <div className="flex items-center gap-3 flex-wrap">
              <h2 className="text-2xl font-bold text-text">{project.nome}</h2>
              <StatusBadge status={project.status} />
            </div>
            {project.descricao && <p className="text-sm text-muted mt-1 whitespace-pre-line">{project.descricao}</p>}
            <p className="text-xs text-subtle mt-2">Início {fmtData(project.data_inicio)} · Previsão {fmtData(project.data_prevista)}</p>
          </div>
          <div className="flex gap-2 flex-wrap">
            <button onClick={() => setEditando(true)} className={btnSecondary}>✏️ Editar</button>
            <button onClick={() => setGerClientes(true)} className={btnSecondary}>👥 Gerenciar clientes</button>
            <button onClick={excluirProjeto} className={btnDanger}>🗑 Excluir</button>
          </div>
        </div>
        <div className="flex items-center gap-3 mt-4">
          <div className="flex-1"><Barra pct={pctGeral} /></div>
          <span className="text-sm font-semibold text-text w-16 text-right">{fmtPct(pctGeral)}</span>
          <span className="text-xs text-muted whitespace-nowrap">{concluidos}/{totalChecks} checks</span>
        </div>
      </div>

      {aviso && <div className="mb-4"><Erro msg={aviso} /></div>}

      {/* Barra de ações da matriz */}
      <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
        <h3 className="text-lg font-semibold text-text">Etapas × clientes</h3>
        <div className="flex items-center gap-3">
          <label className="text-sm text-muted flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={soPendencias} onChange={(e) => setSoPendencias(e.target.checked)} />
            Mostrar só pendências
          </label>
          <button onClick={() => setStageModal({})} className={btnPrimary}>+ Etapa</button>
        </div>
      </div>

      {stages.length === 0 ? (
        <div className="text-center py-12 text-faint border border-dashed border-border rounded-xl">
          <p className="text-3xl mb-2">🧩</p>
          <p>Nenhuma etapa. Adicione a primeira com “+ Etapa”.</p>
        </div>
      ) : (
        <div className="bg-surface shadow-sm dark:shadow-none border border-border rounded-xl overflow-x-auto scrollbar-discreta">
          <table className="text-sm border-separate border-spacing-0">
            <thead>
              <tr>
                <th rowSpan={temSubclientes ? 2 : 1} className="sticky left-0 z-20 bg-surface-2 border-b border-r border-border px-3 py-2 text-left text-xs font-semibold text-muted uppercase tracking-wider min-w-[260px]">
                  Etapa
                </th>
                {grupos.map(({ client: c, units }) => (
                  <th
                    key={c.id}
                    rowSpan={units.length ? 1 : temSubclientes ? 2 : 1}
                    colSpan={units.length ? units.length + 1 : 1}
                    className={`bg-surface-2 border-b border-border px-2 py-2 text-center font-medium text-text-2 align-top ${units.length ? 'border-l border-r' : 'min-w-[140px] max-w-[160px]'}`}
                  >
                    <ClienteStatusHeader
                      client={c}
                      onStatus={(v) => salvarStatusCliente(c, v)}
                      onComentario={(t) => salvarComentarioCliente(c, t)}
                    />
                    <div className="truncate text-xs" title={c.name}>{c.name}</div>
                    <div className="mt-1"><CompanyTags ids={c.company_ids} companies={companies} /></div>
                  </th>
                ))}
                <th rowSpan={temSubclientes ? 2 : 1} className="bg-surface-2 border-b border-l border-border px-3 py-2 text-center text-xs font-semibold text-muted uppercase tracking-wider min-w-[130px]">
                  Etapa %
                </th>
              </tr>
              {temSubclientes && (
                <tr>
                  {grupos.filter((g) => g.units.length).flatMap(({ client: c, units }) => [
                    ...units.map((u, i) => (
                      <th
                        key={`${c.id}:${u.id}`}
                        className={`bg-surface-2 border-b border-border px-2 py-1.5 text-center font-normal text-text-2 min-w-[100px] max-w-[150px] ${i === 0 ? 'border-l' : ''}`}
                        title={[u.nome, u.cnpj ? formatarCnpj(u.cnpj) : null, u.ativo ? null : 'inativo'].filter(Boolean).join('\n')}
                      >
                        <div className={`truncate text-[11px] ${u.ativo ? '' : 'italic text-subtle'}`}>{u.nome}</div>
                      </th>
                    )),
                    <th key={`${c.id}:resumo`} className="bg-surface-3 border-b border-r border-border px-2 py-1.5 text-center text-[10px] font-semibold text-muted uppercase tracking-wider min-w-[70px]" title="Calculado: concluído quando todos os subclientes estão marcados">
                      Cliente
                    </th>,
                  ])}
                </tr>
              )}
            </thead>
            <tbody>
              {etapasVisiveis.map((s) => {
                const idx = stages.findIndex((x) => x.id === s.id)
                const pct = pctEtapa(s)
                return (
                  <tr key={s.id} className="group">
                    <td className="sticky left-0 z-10 bg-surface border-b border-r border-border px-3 py-2 align-middle">
                      <div className="flex items-center gap-2">
                        <div className="flex flex-col">
                          <button onClick={() => mover(s, -1)} disabled={idx === 0 || ocupado || soPendencias} className="text-faint hover:text-text disabled:opacity-30 leading-none text-xs" title="Subir">▲</button>
                          <button onClick={() => mover(s, 1)} disabled={idx === stages.length - 1 || ocupado || soPendencias} className="text-faint hover:text-text disabled:opacity-30 leading-none text-xs" title="Descer">▼</button>
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-text font-medium truncate" title={s.nome}>
                            <span className="text-subtle mr-1">{idx + 1}.</span>{s.nome}
                          </div>
                          {s.descricao && <div className="text-xs text-muted truncate max-w-[200px]" title={s.descricao}>{s.descricao}</div>}
                        </div>
                        <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button onClick={() => setStageModal(s)} className="text-faint hover:text-text text-xs" title="Editar etapa">✏️</button>
                          <button onClick={() => excluirEtapa(s)} className="text-faint hover:text-red-700 dark:hover:text-red-400 text-xs" title="Excluir etapa">🗑</button>
                        </div>
                      </div>
                    </td>
                    {grupos.flatMap(({ client: c, units }) => {
                      if (!units.length) return [celula(s, c, null, false)]
                      // Conta TODOS os subclientes do cliente, mesmo os ocultos pelo filtro.
                      return [
                        ...units.map((u, i) => celula(s, c, u, i === 0)),
                        <ResumoCell
                          key={`${c.id}:resumo`}
                          f={prog.clienteNaEtapa(s.id, c.id)}
                          unidade="subcliente(s) nesta etapa"
                          faltam={c.units.filter((u) => !prog.feito(s.id, c.id, u.id)).map((u) => u.nome)}
                          className="border-b border-r border-border"
                        />,
                      ]
                    })}
                    <td className="border-b border-l border-border px-3 py-2 text-center whitespace-nowrap">
                      <div className="flex items-center justify-center gap-2">
                        <span className={`text-xs font-semibold w-12 text-right ${pct >= 100 ? 'text-emerald-700 dark:text-emerald-400' : 'text-text'}`}>{fmtPct(pct)}</span>
                        <button
                          onClick={() => marcarTodos(s)}
                          disabled={!clients.length}
                          className="px-2 py-1 bg-surface-2 hover:bg-surface-3 text-muted hover:text-text rounded text-xs disabled:opacity-40"
                          title={pct >= 100 ? 'Desmarcar todos os clientes e subclientes' : 'Marcar todos os clientes e subclientes'}
                        >
                          {pct >= 100 ? 'desmarcar' : 'marcar todos'}
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
              <tr>
                <td className="sticky left-0 z-10 bg-surface-2 border-r border-border px-3 py-2 text-xs font-semibold text-muted uppercase tracking-wider">
                  Cliente %
                </td>
                {grupos.flatMap(({ client: c, units }) => {
                  // Colunas simples: etapas concluídas; tooltip = etapas que faltam.
                  const etapasFaltando = (uid) => stages.filter((s) => !prog.feito(s.id, c.id, uid)).map((s) => s.nome)
                  if (!units.length) {
                    return [
                      <ResumoCell key={c.id} f={prog.cliente(c.id)} unidade="etapa(s)" faltam={etapasFaltando(null)} comPct />,
                    ]
                  }
                  // Resumo do cliente: subclientes concluídos em todas as etapas; o estado
                  // e o % seguem os checks (parcial assim que houver qualquer marcação).
                  const completos = c.units.filter((u) => prog.coluna(c.id, u.id).pct >= 100)
                  return [
                    ...units.map((u, i) => (
                      <ResumoCell
                        key={`${c.id}:${u.id}`}
                        f={prog.coluna(c.id, u.id)}
                        unidade="etapa(s)"
                        faltam={etapasFaltando(u.id)}
                        comPct
                        className={`border-border ${i === 0 ? 'border-l' : ''}`}
                      />
                    )),
                    <ResumoCell
                      key={`${c.id}:resumo`}
                      f={prog.cliente(c.id)}
                      contagem={{ concluidos: completos.length, total: c.units.length }}
                      unidade="subcliente(s) concluído(s) em todas as etapas"
                      faltam={c.units.filter((u) => !completos.includes(u)).map((u) => u.nome)}
                      comPct
                      className="border-r border-border"
                    />,
                  ]
                })}
                <td className="bg-surface-2 border-l border-border px-3 py-2 text-center text-xs font-semibold text-text">{fmtPct(pctGeral)}</td>
              </tr>
            </tbody>
          </table>
          {clients.length === 0 && (
            <p className="text-sm text-faint p-4">Nenhum cliente vinculado. Use “Gerenciar clientes”.</p>
          )}
          {soPendencias && etapasVisiveis.length === 0 && naoOk.length > 0 && (
            <p className="text-sm text-amber-700 dark:text-amber-400 p-4">
              Todas as etapas estão concluídas, mas há cliente marcado como Não OK: {naoOk.map((c) => c.name).join(', ')}.
            </p>
          )}
          {soPendencias && etapasVisiveis.length === 0 && naoOk.length === 0 && (
            <p className="text-sm text-emerald-700 dark:text-emerald-400 p-4">Nenhuma pendência — todas as etapas estão concluídas. 🎉</p>
          )}
        </div>
      )}
      <p className="text-xs text-subtle mt-2">Passe o mouse na célula para ver a data de conclusão; clique direito ou 📝 para observação.</p>

      {editando && (
        <ProjectModal
          inicial={project}
          clienteIdsIniciais={clienteIds}
          companies={companies}
          onClose={() => setEditando(false)}
          onSaved={(d) => { setData(d); setEditando(false) }}
        />
      )}
      {gerClientes && (
        <ClientsModal
          projectId={project.id}
          clientsDoProjeto={clients}
          checks={data.checks}
          companies={companies}
          onClose={() => setGerClientes(false)}
          onSaved={(d) => { setData(d); setGerClientes(false) }}
        />
      )}
      {stageModal && <StageModal inicial={stageModal} onClose={() => setStageModal(null)} onSave={salvarEtapa} />}
      {obsModal && (
        <ObsModal
          stage={obsModal.stage}
          client={obsModal.client}
          unit={obsModal.unit}
          check={ck(obsModal.stage.id, obsModal.client.id, obsModal.unit?.id ?? null)}
          onClose={() => setObsModal(null)}
          onSave={salvarObs}
        />
      )}
    </div>
  )
}

export default function Processes() {
  const { id } = useParams()
  return id ? <ProjectDetail key={id} id={id} /> : <ProjectList />
}
