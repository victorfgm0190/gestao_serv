import { useState } from 'react'
import { useCNPJConsulta } from '../lib/useCNPJConsulta'
import { cnpjValido, formatarCnpj, soDigitos } from '../../lib/cnpj.js'

// Formulário de subcliente (empresa/CNPJ de um grupo): nome + CNPJ opcional, com a
// consulta BrasilAPI já existente (/api/consultar-cnpj) para preencher o nome.
// Usado no cadastro de clientes e no "+ novo subcliente" da Gestão de Processos.
// Grava via /api/processes?action=create-unit | update-unit.

const inputCls = 'w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500'

async function salvarSubcliente({ id, client_id, nome, cnpj }) {
  const res = await fetch(`/api/processes?action=${id ? 'update-unit' : 'create-unit'}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(id ? { id, nome, cnpj } : { client_id, nome, cnpj }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `Erro ${res.status}`)
  return data.unit
}

export default function SubclienteForm({ clientId, inicial, onSaved, onCancel, compacto = false }) {
  const [nome, setNome] = useState(inicial?.nome || '')
  const [cnpj, setCnpj] = useState(inicial?.cnpj ? formatarCnpj(inicial.cnpj) : '')
  const [saving, setSaving] = useState(false)
  const [erro, setErro] = useState('')
  const [sugestoes, setSugestoes] = useState([])
  const { consultar, loading: consultando, erro: erroCnpj, aviso, limpar } = useCNPJConsulta()

  const dig = soDigitos(cnpj)
  const cnpjRuim = dig.length > 0 && (dig.length !== 14 || !cnpjValido(dig))

  // Nome é sempre digitado/escolhido: a consulta só OFERECE fantasia/razão social
  // como sugestão clicável — nunca preenche sozinha.
  async function buscar() {
    limpar()
    setSugestoes([])
    const dados = await consultar(cnpj)
    if (!dados) return
    setCnpj(formatarCnpj(dados.cnpj))
    setSugestoes([...new Set([dados.nome_fantasia, dados.razao_social].filter(Boolean))])
  }

  async function salvar() {
    if (!nome.trim()) return setErro('Informe o nome do subcliente.')
    if (cnpjRuim) return setErro('CNPJ inválido (confira os dígitos verificadores).')
    setSaving(true)
    setErro('')
    try {
      const unit = await salvarSubcliente({ id: inicial?.id, client_id: clientId, nome: nome.trim(), cnpj: dig })
      onSaved(unit)
    } catch (e) {
      setErro(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className={`space-y-2 ${compacto ? '' : 'bg-surface-2 border border-border rounded-lg p-3'}`}>
      <div className="flex gap-2">
        <input
          placeholder="CNPJ (opcional)"
          value={cnpj}
          onChange={(e) => setCnpj(e.target.value)}
          className={`${inputCls} ${cnpjRuim ? '!border-red-500' : ''}`}
        />
        <button
          type="button"
          onClick={buscar}
          disabled={consultando || cnpjRuim || dig.length !== 14}
          title="Buscar o nome na Receita Federal"
          className="px-3 py-2 bg-blue-700 hover:bg-blue-600 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-lg text-sm whitespace-nowrap transition-colors"
        >
          {consultando ? '⏳' : '🔍'} Buscar
        </button>
      </div>
      <input
        placeholder="Nome do subcliente / empresa do grupo"
        value={nome}
        onChange={(e) => setNome(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && salvar()}
        className={inputCls}
      />
      {sugestoes.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          <span>Usar como nome:</span>
          {sugestoes.map((s) => (
            <button key={s} type="button" onClick={() => setNome(s)} className="px-2 py-0.5 rounded border border-border hover:bg-surface-3 text-text-2">
              {s}
            </button>
          ))}
        </div>
      )}
      {cnpjRuim && <p className="text-red-700 dark:text-red-400 text-xs">CNPJ inválido.</p>}
      {erroCnpj && <p className="text-red-700 dark:text-red-400 text-xs">❌ {erroCnpj}</p>}
      {aviso && <p className="text-amber-700 dark:text-amber-400 text-xs">⚠️ {aviso}</p>}
      {erro && <p className="text-red-700 dark:text-red-400 text-xs">{erro}</p>}
      <div className="flex gap-2 justify-end">
        {onCancel && (
          <button type="button" onClick={onCancel} className="px-3 py-1.5 bg-surface-3 hover:bg-surface-4 text-text-3 rounded-lg text-xs">
            Cancelar
          </button>
        )}
        <button
          type="button"
          onClick={salvar}
          disabled={saving}
          className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-lg text-xs font-medium"
        >
          {saving ? 'Salvando...' : inicial?.id ? 'Salvar' : 'Adicionar'}
        </button>
      </div>
    </div>
  )
}
