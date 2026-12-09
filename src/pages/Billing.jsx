import { useState, useEffect, useRef } from 'react'
import { semDescricao } from '../lib/semDescricao'
import { useOutletContext, Link } from 'react-router-dom'
import CopyButton from '../components/CopyButton'
import NFSeEmitirModal from '../components/NFSeEmitirModal'
import { todayBR } from '../lib/dateUtils'
import { PARAMS_PADRAO, parametrosFiscais, proLaboreDoMes } from '../../lib/taxCalc.js'
import { faturaPelaAgenda, brl } from '../../lib/contract-rule.js'
import { ORDEM_ORIGENS, ROTULO_ORIGEM, totaisDoPeriodo, somaPendentes } from '../../lib/billing-pending.js'
import { statusFaturamento, grupoDoStatus, GRUPO_FATURAMENTO } from '../../lib/billing-status.js'
import { ehAvulso, valorDoMes } from '../../lib/contract-avulso.js'
import { contratoSelecionavel } from '../../lib/contract-end.js'

const months = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez']

// Split cadastrado. Não usar `|| 50`: um split legítimo de 0% (cliente 100/0)
// é falsy e viraria 50%, divergindo do cálculo do backend.
const splitPct = (value, fallback) => {
  const n = parseFloat(value)
  return isNaN(n) ? fallback : n
}

// Lê os parâmetros fiscais da empresa. A normalização e o fallback vivem em
// lib/taxCalc.js, que é a fórmula única compartilhada com a apuração.
async function fetchFiscalParams(companyId) {
  try {
    const res = await fetch(`/api/settings?company_id=${companyId}`)
    if (!res.ok) return PARAMS_PADRAO
    return parametrosFiscais((await res.json()).data)
  } catch { return PARAMS_PADRAO }
}

const SPLIT_MODE_LABEL = {
  percent_victor: '% Victor primeiro',
  fixed_victor: 'Fixo Victor primeiro',
  direct_split: 'Split direto',
  expenses: 'Despesas Victor primeiro',
}

export default function Billing() {
  const { activeCompany } = useOutletContext()
  const [invoices, setInvoices] = useState([])
  const [contracts, setContracts] = useState([])
  const [clients, setClients] = useState([])
  const [timeEntries, setTimeEntries] = useState([])
  const [loading, setLoading] = useState(true)
  // NFS-e: a fatura escolhida abre o modal de emissão.
  const [nfseInvoice, setNfseInvoice] = useState(null)
  const [nfseOk, setNfseOk] = useState(null)
  const [showContractModal, setShowContractModal] = useState(false)
  const [showAgendaModal, setShowAgendaModal] = useState(false)
  const [selectedEntries, setSelectedEntries] = useState([])
  const [filterYear, setFilterYear] = useState(new Date().getFullYear())
  const [filterMonth, setFilterMonth] = useState(new Date().getMonth() + 1)
  const [filterClient, setFilterClient] = useState('')
  const [editInvoice, setEditInvoice] = useState(null)
  // Regras do cliente da agenda; a que vale é a do CONTRATO efetivo (ver agendaRule).
  const [agendaRules, setAgendaRules] = useState([])
  const [agendaPreview, setAgendaPreview] = useState({ breakdown: null, error: '', loading: false })
  const [installments, setInstallments] = useState([])
  const [selectedInstallment, setSelectedInstallment] = useState('')
  const [contractForm, setContractForm] = useState({ contract_id:'', month: new Date().getMonth()+1, year: new Date().getFullYear(), invoice_value:'', invoice_number:'', emission_date: todayBR(), payment_date:'', notes:'', tax_percentage_used:'', tax_client_percent_used:'' })
  const [agendaForm, setAgendaForm] = useState({ client_id:'', contract_id:'', month: new Date().getMonth()+1, year: new Date().getFullYear(), invoice_number:'', emission_date: todayBR(), payment_date:'', notes:'', tax_percentage_used:'', tax_client_percent_used:'' })
  const [fiscalInfo, setFiscalInfo] = useState('')
  const [fiscalParams, setFiscalParams] = useState(PARAMS_PADRAO)
  // "A faturar": visão calculada no backend (?action=pending), nunca gravada.
  const [pending, setPending] = useState([])
  const [pendingLoading, setPendingLoading] = useState(true)
  const [pendingError, setPendingError] = useState('')
  const [expandedOs, setExpandedOs] = useState(() => new Set())
  const [faturando, setFaturando] = useState('')
  const pendingReq = useRef(0)

  useEffect(() => { fetchAll() }, [activeCompany, filterYear])
  useEffect(() => { fetchPending() }, [activeCompany, filterYear, filterMonth]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setFilterClient('') }, [activeCompany, filterMonth, filterYear])
  useEffect(() => { fetchFiscalParams(activeCompany.id).then(setFiscalParams) }, [activeCompany])

  async function fetchAll() {
    setLoading(true)
    try {
      const [inv, ct, cl] = await Promise.all([
        fetch(`/api/invoices?company_id=${activeCompany.id}&year=${filterYear}`),
        fetch(`/api/contracts?company_id=${activeCompany.id}`),
        fetch(`/api/clients?company_id=${activeCompany.id}`),
      ])
      setInvoices((await inv.json()).invoices || [])
      setContracts((await ct.json()).contracts || [])
      setClients((await cl.json()).clients || [])
    } catch(e) { console.error(e) }
    finally { setLoading(false) }
  }

  // Só a última requisição vale: trocar de mês rápido não pode deixar a lista antiga.
  async function fetchPending() {
    const req = ++pendingReq.current
    setPendingLoading(true)
    setPendingError('')
    try {
      const qs = `company_id=${activeCompany.id}&year=${filterYear}${filterMonth ? `&month=${filterMonth}` : ''}`
      const r = await fetch(`/api/invoices?action=pending&${qs}`)
      const d = await r.json().catch(() => ({}))
      if (req !== pendingReq.current) return
      if (!r.ok) { setPending([]); setPendingError(d.error || `HTTP ${r.status}`); return }
      setPending(d.pending || [])
    } catch {
      if (req === pendingReq.current) { setPending([]); setPendingError('Erro de conexão com o servidor.') }
    } finally {
      if (req === pendingReq.current) setPendingLoading(false)
    }
  }

  // Faturas e pendências andam juntas: gerar, editar ou excluir uma fatura muda as duas.
  function recarregar() {
    fetchAll()
    fetchPending()
  }

  // Fatura uma pendência pela MESMA rota dos modais (POST /api/invoices), com os ids do
  // grupo — a conta gravada é a mesma que o card mostrou. Gera o A Receber como sempre.
  async function faturarPendente(p) {
    const nf = p.requires_nf ? '' : '\n\nNF não exigível (contrato sem NF).'
    const oque = p.origem === 'contrato' ? `Contrato ${p.contract_name || ''}` : `${p.qtd_os} OS — ${p.contract_name || ''}`
    if (!confirm(`Faturar ${p.client_name} ${months[p.month-1]}/${p.year}?\n${oque}\nValor NF: ${fmt(p.valor_nf)}\nEmissão: hoje${nf}`)) return
    setFaturando(p.key)
    try {
      const emission_date = todayBR()
      const body = p.origem === 'contrato'
        ? { company_id: activeCompany.id, client_id: p.client_id, contract_id: p.contract_id, month: p.month, year: p.year, billing_type: 'contract', emission_date, ...(p.avulso ? { contract_value_used: p.valor_mes } : {}) }
        : { company_id: activeCompany.id, client_id: p.client_id, contract_id: p.contract_id, month: p.month, year: p.year, billing_type: 'agenda', time_entry_ids: p.time_entry_ids, emission_date }
      const res = await fetch('/api/invoices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.invoice) { alert('Erro: ' + (data.error || `HTTP ${res.status}`)); return }
      autoUpdateFiscalSettings(emission_date)
      if (data.apuracao && data.apuracao.ok === false) alert(`Fatura gerada, mas a competência não foi reapurada: ${data.apuracao.error}`)
    } catch {
      alert('Erro de conexão com o servidor.')
    } finally {
      setFaturando('')
      recarregar()
    }
  }

  function toggleOs(key) {
    setExpandedOs(prev => {
      const n = new Set(prev)
      if (n.has(key)) n.delete(key); else n.add(key)
      return n
    })
  }

  async function fetchEntries(client_id, month, year) {
    if (!client_id) return
    const [teRes, frRes] = await Promise.all([
      fetch(`/api/time-entries?company_id=${activeCompany.id}&month=${month}&year=${year}`),
      fetch(`/api/financial-rules?client_id=${client_id}`),
    ])
    const teData = await teRes.json()
    const frData = await frRes.json()
    setTimeEntries((teData.entries||[]).filter(e => String(e.client_id) === String(client_id)))
    // Antes: `rules[0]` do cliente — o mesmo sorteio corrigido no backend em
    // lib/financial-rule.js (o Bokada tem duas regras). A regra agora é resolvida pelo
    // contrato, em agendaRule abaixo.
    setAgendaRules(frData.rules || [])
    setAgendaForm(f => ({ ...f, tax_client_percent_used: f.tax_client_percent_used || '0' }))
    setSelectedEntries([])
  }

  // Contrato efetivo da agenda: o escolhido no modal ou, sem ele, o único contrato dos
  // apontamentos selecionados — a mesma derivação de contratoDosApontamentos no backend.
  const agendaContractId = (() => {
    if (agendaForm.contract_id) return String(agendaForm.contract_id)
    const ids = [...new Set(timeEntries.filter(e => selectedEntries.includes(e.id)).map(e => e.contract_id).filter(Boolean))]
    return ids.length === 1 ? String(ids[0]) : ''
  })()
  const agendaContract = contracts.find(c => String(c.id) === agendaContractId) || null
  const agendaRule = agendaContract ? agendaRules.find(r => String(r.id) === String(agendaContract.financial_rule_id)) || null : null

  // % de imposto padrão = o da regra do contrato, quando ele muda.
  useEffect(() => {
    if (!agendaRule) return
    setAgendaForm(f => ({ ...f, tax_percentage_used: agendaRule.has_tax ? String(agendaRule.tax_percentage ?? '') : '0' }))
  }, [agendaRule?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Prévia do demonstrativo, calculada no backend (debounce para não disparar a cada tecla).
  useEffect(() => {
    if (!showAgendaModal || selectedEntries.length === 0) { setAgendaPreview({ breakdown: null, error: '', loading: false }); return }
    let cancel = false
    setAgendaPreview(p => ({ ...p, loading: true }))
    const t = setTimeout(async () => {
      try {
        const res = await fetch('/api/invoices?action=preview', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: editInvoice?.id || null, company_id: activeCompany.id,
            contract_id: agendaForm.contract_id || null, month: agendaForm.month, year: agendaForm.year,
            time_entry_ids: selectedEntries,
            tax_percentage_used: agendaForm.tax_percentage_used, tax_client_percent_used: agendaForm.tax_client_percent_used,
          }),
        })
        const d = await res.json().catch(() => ({}))
        if (cancel) return
        setAgendaPreview(res.ok ? { breakdown: d.breakdown, error: '', loading: false } : { breakdown: null, error: d.error || 'Não foi possível calcular a prévia.', loading: false })
      } catch {
        if (!cancel) setAgendaPreview({ breakdown: null, error: 'Erro de conexão com o servidor.', loading: false })
      }
    }, 300)
    return () => { cancel = true; clearTimeout(t) }
  }, [showAgendaModal, selectedEntries, agendaForm.contract_id, agendaForm.month, agendaForm.year, agendaForm.tax_percentage_used, agendaForm.tax_client_percent_used, editInvoice?.id, activeCompany.id])

  function toggleEntry(id) {
    setSelectedEntries(p => p.includes(id) ? p.filter(x=>x!==id) : [...p,id])
  }

  async function loadInstallments(contractId) {
    try {
      const r = await fetch(`/api/project-installments?contract_id=${contractId}`)
      const list = (await r.json()).installments || []
      setInstallments(list)
      return list
    } catch(e) { console.error(e); setInstallments([]); return [] }
  }

  // Base do contrato na competência: avulso usa o valor do mês no calendário
  // (lib/contract-avulso.js — o mesmo que o backend grava); os demais, contract_value.
  function baseDoContrato(c, month, year) {
    if (!c) return 0
    return ehAvulso(c) ? valorDoMes(c, c.schedule, year, month).base : (parseFloat(c.contract_value) || 0)
  }

  // Trocar mês/ano no modal: no avulso a base muda, então a NF é refeita pelo mesmo % cliente.
  function onContractPeriodChange(patch) {
    setContractForm(f => {
      const novo = { ...f, ...patch }
      const c = contracts.find(x => String(x.id) === String(novo.contract_id))
      if (!ehAvulso(c)) return novo
      const base = baseDoContrato(c, novo.month, novo.year)
      const p = parseFloat(novo.tax_client_percent_used) || 0
      novo.invoice_value = base ? (p > 0 && p < 100 ? base / (1 - p / 100) : base).toFixed(2) : ''
      return novo
    })
  }

  function onSelectContract(contractId) {
    const c = contracts.find(x => String(x.id) === String(contractId))
    if (!c) { setContractForm(f => ({ ...f, contract_id: contractId })); setInstallments([]); setSelectedInstallment(''); return }

    if (c.billing_type === 'por_projeto') {
      // O valor da fatura vem da parcela escolhida, não do contrato.
      setSelectedInstallment('')
      loadInstallments(c.id)
      setContractForm(f => ({
        ...f,
        contract_id: contractId,
        invoice_value: '',
        tax_percentage_used: c.has_tax ? String(c.tax_percentage ?? '') : '0',
        tax_client_percent_used: c.has_tax ? String(c.tax_client_percent ?? '0') : '0',
      }))
      return
    }

    setInstallments([])
    setSelectedInstallment('')
    const base = baseDoContrato(c, contractForm.month, contractForm.year)
    const tcp = c.has_tax ? (parseFloat(c.tax_client_percent) || 0) : 0
    const nf = tcp > 0 && tcp < 100 ? base / (1 - tcp / 100) : base
    setContractForm(f => ({
      ...f,
      contract_id: contractId,
      invoice_value: nf ? nf.toFixed(2) : (base ? base.toFixed(2) : ''),
      tax_percentage_used: c.has_tax ? String(c.tax_percentage ?? '') : '0',
      tax_client_percent_used: tcp ? String(tcp) : '0',
    }))
  }

  function onContractClientPctChange(v) {
    const c = contracts.find(x => String(x.id) === String(contractForm.contract_id))
    const base = baseDoContrato(c, contractForm.month, contractForm.year)
    const p = parseFloat(v)
    let nf = ''
    if (base > 0 && !isNaN(p) && p < 100) nf = (base / (1 - p / 100)).toFixed(2)
    setContractForm(f => ({ ...f, tax_client_percent_used: v, invoice_value: nf }))
  }

  function onContractNfChange(v) {
    const c = contracts.find(x => String(x.id) === String(contractForm.contract_id))
    const base = baseDoContrato(c, contractForm.month, contractForm.year)
    const nf = parseFloat(v)
    let p = ''
    if (!isNaN(nf) && nf > 0) p = ((nf - base) / nf * 100).toFixed(2)
    setContractForm(f => ({ ...f, invoice_value: v, tax_client_percent_used: p }))
  }

  // Só os campos de imposto que esta tela altera. O PATCH preserva tudo o que não
  // vier no body (lib/contract-fields.js → patchDoContrato). Antes o body copiava o
  // contrato inteiro e esquecia `invoice_client_id` — o PATCH regravava a linha e
  // apagava o tomador alternativo.
  async function updateContractTax(contract, overrides) {
    const body = { id: contract.id, ...overrides }
    const r = await fetch('/api/contracts', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (!r.ok) {
      const j = await r.json().catch(() => ({}))
      alert(`Não foi possível atualizar o imposto do contrato: ${j.error || `HTTP ${r.status}`}`)
    }
  }

  // Se o imposto usado na fatura for maior que o cadastrado, oferece atualizar o contrato
  async function maybeUpdateContractTaxes(contract) {
    const usedReal = parseFloat(contractForm.tax_percentage_used) || 0
    const contractReal = parseFloat(contract.tax_percentage) || 0
    const usedClient = parseFloat(contractForm.tax_client_percent_used) || 0
    const contractClient = parseFloat(contract.tax_client_percent) || 0
    let touched = false
    if (usedReal > contractReal) {
      if (confirm(`O imposto real aumentou de ${contractReal}% para ${usedReal}%. Deseja atualizar o contrato automaticamente?`)) {
        await updateContractTax(contract, { tax_percentage: usedReal, has_tax: true }); touched = true
      }
    }
    if (usedClient > contractClient) {
      if (confirm(`O imposto cobrado do cliente aumentou de ${contractClient}% para ${usedClient}%. Deseja atualizar o contrato automaticamente?`)) {
        await updateContractTax(contract, { tax_client_percent: usedClient, has_tax: true }); touched = true
      }
    }
    return touched
  }

  // Mês/ano de emissão de uma fatura: usa emission_date quando existe,
  // senão cai na competência (month/year da própria fatura).
  function invEmissionYM(inv) {
    if (inv.emission_date) {
      const [y, m] = String(inv.emission_date).slice(0, 10).split('-').map(Number)
      if (y && m) return { y, m }
    }
    return { y: inv.year, m: inv.month }
  }

  // Só Lumen (company_id=1): após faturar, soma o faturamento (valor NF) do mês de
  // emissão e grava `faturamento_medio_mensal`, preservando regime, salários e ISS.
  //
  // O pró-labore NÃO é mais gravado: ele é derivado do faturamento pelos parâmetros
  // (proLaboreDoMes), então guardá-lo era manter um cache que saía do ar toda vez que
  // o faturamento ou os parâmetros mudavam. Aqui ele só é calculado para a mensagem.
  //
  // Os parâmetros são relidos em vez de sair do state: esta função roda logo após
  // salvar a fatura e o state pode não ter resolvido ainda no primeiro render.
  async function autoUpdateFiscalSettings(emissionDate) {
    if (activeCompany.id !== 1) return
    const ed = (emissionDate || todayBR()).slice(0, 10)
    const [y, m] = ed.split('-').map(Number)
    if (!y || !m) return
    try {
      const res = await fetch(`/api/invoices?company_id=1&year=${y}`)
      const list = (await res.json()).invoices || []
      // Só faturas com NF: `faturamento_medio_mensal` é a base da RBT12 e da previsão
      // de imposto, e contrato sem NF não é receita tributável. Mesmo recorte da
      // apuração em api/fiscal-obligations.js.
      const faturamento_mes = list.reduce((s, inv) => {
        if (inv.require_nf === false) return s
        const ym = invEmissionYM(inv)
        return ym.y === y && ym.m === m ? s + (parseFloat(inv.invoice_value) || 0) : s
      }, 0)
      const params = await fetchFiscalParams(1)
      setFiscalParams(params)
      const prolabore = proLaboreDoMes(faturamento_mes, params)
      const faturamento_medio_mensal = faturamento_mes
      const up = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ company_id: 1, faturamento_medio_mensal }),
      })
      if (up.ok) {
        const fmtBR = v => brl(parseFloat(v))
        const pct = (params.prolabore_percentual * 100).toFixed(params.prolabore_percentual * 100 % 1 === 0 ? 0 : 2)
        const noPiso = prolabore === params.prolabore_minimo
        setFiscalInfo(
          `Faturamento de ${months[m-1]}/${y}: ${fmtBR(faturamento_mes)}. ` +
          `Pró-labore fiscal: ${fmtBR(prolabore)} (${pct}% do faturamento` +
          `${noPiso ? `, elevado ao piso de ${fmtBR(params.prolabore_minimo)}` : ''}).`,
        )
      }
    } catch (e) { console.error(e) }
  }

  async function saveContractInvoice() {
    const contract = contracts.find(c => String(c.id) === String(contractForm.contract_id))
    if (!contract) return
    const isProjeto = contract.billing_type === 'por_projeto'
    if (isProjeto ? !selectedInstallment : !contractForm.invoice_value) return

    await maybeUpdateContractTaxes(contract)

    const isEdit = !!editInvoice
    const method = isEdit ? 'PUT' : 'POST'
    const type = isProjeto ? 'projeto' : 'contract'
    const extra = isProjeto ? { installment_id: Number(selectedInstallment) }
      // Avulso: o backend confere o valor do mês com o calendário (409 se divergir).
      : ehAvulso(contract) ? { contract_value_used: baseDoContrato(contract, contractForm.month, contractForm.year) }
      : {}
    const body = isEdit
      ? { id: editInvoice.id, ...contractForm, ...extra, billing_type: type, contract_id: contract.id, client_id: contract.client_id }
      : { ...contractForm, ...extra, company_id: activeCompany.id, client_id: contract.client_id, billing_type: type }

    const res = await fetch('/api/invoices', {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    const data = await res.json()
    if (data.invoice || data.success) {
      setShowContractModal(false)
      setEditInvoice(null)
      setInstallments([])
      setSelectedInstallment('')
      recarregar()
      autoUpdateFiscalSettings(contractForm.emission_date)
      if (data.breakdown) {
        const b = data.breakdown
        alert(`Fatura ${isEdit ? 'atualizada' : 'gerada'}!\n\nA Receber: ${fmt(b.invoice_value)}\n\nVictor serviço: ${fmt(b.victor_service)}\nVictor lucro: ${fmt(b.victor_profit)}\nVictor imposto NF: ${fmt(b.victor_tax_diff||0)}\nVictor TOTAL: ${fmt(b.victor_total)}\nFabrício TOTAL: ${fmt(b.fabricio_total)}`)
      }
    } else {
      alert('Erro: ' + (data.error || 'Falha'))
    }
  }

  async function saveAgendaInvoice() {
    if (!agendaForm.client_id || selectedEntries.length === 0) return
    const isEdit = !!editInvoice
    const method = isEdit ? 'PUT' : 'POST'
    const body = isEdit
      ? { id: editInvoice.id, ...agendaForm, billing_type: 'agenda', time_entry_ids: selectedEntries, client_id: agendaForm.client_id }
      : { ...agendaForm, company_id: activeCompany.id, billing_type: 'agenda', time_entry_ids: selectedEntries }

    const res = await fetch('/api/invoices', {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    const data = await res.json()
    if (data.invoice || data.success) {
      setShowAgendaModal(false)
      setEditInvoice(null)
      setTimeEntries([])
      setSelectedEntries([])
      recarregar()
      autoUpdateFiscalSettings(agendaForm.emission_date)
      if (data.breakdown) {
        const b = data.breakdown
        const unid = b.cobranca?.tipo === 'diaria' ? `\nDiárias: ${b.cobranca.unidades} × ${fmt(b.cobranca.valor_unitario)}` : b.cobranca?.tipo === 'projeto' ? '\nFixo mensal' : ''
        alert(`Fatura ${isEdit ? 'atualizada' : 'gerada'}!\n\nTotal horas: ${b.total_hours?.toFixed(2)}h${unid}\nNF: ${fmt(b.invoice_value)}\nImposto: ${fmt(b.tax_amount)}\n\nVictor serviço: ${fmt(b.victor_service)}\nVictor lucro: ${fmt(b.victor_profit)}\nVictor TOTAL: ${fmt(b.victor_total)}\nFabrício TOTAL: ${fmt(b.fabricio_total)}`)
      }
    } else {
      alert('Erro: ' + (data.error || 'Falha'))
    }
  }

  async function markReceived(invoice) {
    const paid_at = prompt('Data de recebimento (AAAA-MM-DD):', todayBR())
    if (!paid_at) return
    const res = await fetch('/api/invoices', {
      method:'PATCH', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ id: invoice.id, status:'recebido', paid_at })
    })
    const data = await res.json()
    if (data.success) { recarregar(); alert('Recebido! Contas a pagar geradas para Victor e Fabrício.') }
  }

  async function estornarFatura(invoice) {
    if (!confirm('Tem certeza que deseja estornar esta fatura? Os lançamentos de Pagar Victor e Pagar Fabrício serão removidos.')) return
    const res = await fetch('/api/invoices', {
      method:'PATCH', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ id: invoice.id, status:'estorno' })
    })
    const data = await res.json()
    if (res.status === 400) { alert('⚠️ ' + data.error); return }
    if (data.success) { recarregar(); alert('Fatura estornada. Lançamentos de Pagar Victor e Fabrício removidos.') }
    else { alert('Erro: ' + (data.error || 'Falha ao estornar')) }
  }

  async function deleteInvoice(id) {
    if (!confirm('Excluir fatura?')) return
    const r = await fetch('/api/invoices', { method:'DELETE', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ id }) })
    if (!r.ok) { const d = await r.json().catch(() => ({})); alert('Erro: ' + (d.error || `HTTP ${r.status}`)) }
    // Excluir apaga a fatura e, com ela, o vínculo (time_entry_ids / contrato+mês):
    // as OS e o mês do contrato voltam para "A faturar".
    recarregar()
  }

  function openEditInvoice(inv) {
    setEditInvoice(inv)
    if (inv.billing_type === 'projeto') {
      const c = contracts.find(x => String(x.id) === String(inv.contract_id))
      setContractForm({
        contract_id: inv.contract_id || '',
        month: inv.month,
        year: inv.year,
        invoice_value: inv.invoice_value ? parseFloat(inv.invoice_value).toFixed(2) : '',
        invoice_number: inv.invoice_number || '',
        emission_date: inv.emission_date ? String(inv.emission_date).slice(0,10) : '',
        payment_date: inv.payment_date ? String(inv.payment_date).slice(0,10) : '',
        notes: inv.notes || '',
        tax_percentage_used: c?.has_tax ? String(c.tax_percentage ?? '') : '0',
        tax_client_percent_used: c?.has_tax ? String(c.tax_client_percent ?? '0') : '0',
      })
      loadInstallments(inv.contract_id).then(list => {
        const linked = list.find(it => String(it.invoice_id) === String(inv.id))
        setSelectedInstallment(linked ? String(linked.id) : '')
      })
      setShowContractModal(true)
    } else if (inv.billing_type === 'contract') {
      const c = contracts.find(x => String(x.id) === String(inv.contract_id))
      const base = baseDoContrato(c, inv.month, inv.year)
      const nf = parseFloat(inv.invoice_value) || base
      const tcp = nf > 0 && nf > base ? ((nf - base) / nf * 100).toFixed(2) : (c?.has_tax ? String(c.tax_client_percent ?? '0') : '0')
      setContractForm({
        contract_id: inv.contract_id || '',
        month: inv.month,
        year: inv.year,
        invoice_value: nf ? nf.toFixed(2) : '',
        invoice_number: inv.invoice_number || '',
        emission_date: inv.emission_date ? String(inv.emission_date).slice(0,10) : '',
        payment_date: inv.payment_date ? String(inv.payment_date).slice(0,10) : '',
        notes: inv.notes || '',
        tax_percentage_used: c?.has_tax ? String(c.tax_percentage ?? '') : '0',
        tax_client_percent_used: String(tcp),
      })
      setShowContractModal(true)
    } else {
      setAgendaForm({
        client_id: inv.client_id || '',
        contract_id: inv.contract_id || '',
        month: inv.month,
        year: inv.year,
        invoice_number: inv.invoice_number || '',
        emission_date: inv.emission_date ? String(inv.emission_date).slice(0,10) : '',
        payment_date: inv.payment_date ? String(inv.payment_date).slice(0,10) : '',
        notes: inv.notes || '',
        tax_percentage_used: '',
        tax_client_percent_used: '0',
      })
      fetchEntries(inv.client_id, inv.month, inv.year)
      setShowAgendaModal(true)
    }
  }

  function openContractModal() {
    setEditInvoice(null)
    setInstallments([])
    setSelectedInstallment('')
    setContractForm({ contract_id:'', month: new Date().getMonth()+1, year: new Date().getFullYear(), invoice_value:'', invoice_number:'', emission_date: todayBR(), payment_date:'', notes:'', tax_percentage_used:'', tax_client_percent_used:'' })
    setShowContractModal(true)
  }

  function openAgendaModal() {
    setEditInvoice(null)
    setAgendaRules([])
    setTimeEntries([])
    setSelectedEntries([])
    setAgendaForm({ client_id:'', contract_id:'', month: new Date().getMonth()+1, year: new Date().getFullYear(), invoice_number:'', emission_date: todayBR(), payment_date:'', notes:'', tax_percentage_used:'', tax_client_percent_used:'0' })
    setShowAgendaModal(true)
  }

  // R$ 11.593,00 — brl() de lib/contract-rule.js, sem Intl (runtime sem ICU cai no formato inglês).
  const fmt = v => v != null ? brl(parseFloat(v)) : '-'
  const STATUS_COLORS = { pendente:'bg-yellow-100 dark:bg-yellow-500/20 text-yellow-700 dark:text-yellow-400', recebido:'bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400' }

  // Filtros de mês (0 = todos) e cliente aplicados no frontend
  const invoicesByMonth = invoices.filter(inv => filterMonth === 0 || inv.month === filterMonth)
  // Clientes com fatura OU pendência no mês/ano selecionado (antes do filtro de cliente)
  const clientsWithInvoices = Array.from(
    [...invoicesByMonth, ...pending].reduce((map, row) => {
      if (row.client_id != null && !map.has(row.client_id)) map.set(row.client_id, row.client_name || 'Sem cliente')
      return map
    }, new Map()),
    ([id, name]) => ({ id, name })
  ).sort((a, b) => String(a.name).localeCompare(String(b.name)))
  const filteredInvoices = filterClient
    ? invoicesByMonth.filter(inv => String(inv.client_id) === String(filterClient))
    : invoicesByMonth
  const filteredPending = filterClient
    ? pending.filter(p => String(p.client_id) === String(filterClient))
    : pending
  const totais = totaisDoPeriodo(filteredPending, filteredInvoices)
  const ROTULO_CARD = { agenda_hora: 'Agenda por hora', agenda_diaria: 'Agenda diária', contrato: 'Contratos (mensal + avulso)' }
  const CARD_BORDA = { com_nf: 'border-blue-300 dark:border-blue-500/40', sem_nf: 'border-amber-300 dark:border-amber-500/40' }
  const CARD_ROTULO = { com_nf: 'text-blue-700 dark:text-blue-400', sem_nf: 'text-amber-700 dark:text-amber-400' }
  const CARD_TITULO = {
    liquido: 'Valor NF − imposto, das três origens (faturado + a faturar).',
    com_nf: 'Itens que exigem NF (contrato com require_nf ligado; na agenda, o contrato da OS). Faturado + a faturar.',
    sem_nf: 'Itens que não exigem NF (contrato com require_nf = false; na agenda, o contrato da OS). Faturado + a faturar.',
  }
  const ORIGEM_CHIP = {
    agenda_hora: 'bg-purple-100 dark:bg-purple-500/20 text-purple-700 dark:text-purple-300',
    agenda_diaria: 'bg-fuchsia-100 dark:bg-fuchsia-500/20 text-fuchsia-700 dark:text-fuchsia-300',
    contrato: 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300',
  }
  const SELO_SEM_NF = (
    <span className="px-2 py-0.5 rounded-full text-xs bg-amber-100 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-300 dark:border-amber-500/30" title="Contrato sem NF: não emite NFS-e e não entra no DAS, INSS, Fator R nem no rateio por cliente.">
      NF não exigível
    </span>
  )

  return (
    <div className="p-8">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h2 className="text-2xl font-bold text-text">Faturamento</h2>
          <p className="text-muted text-sm mt-1">{activeCompany.name}</p>
        </div>
        <div className="flex gap-2 items-center">
          <button onClick={openContractModal} className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-sm font-medium">📄 Contrato</button>
          <button onClick={openAgendaModal} className="px-4 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-lg text-sm font-medium">📅 Agenda</button>
        </div>
      </div>

      {fiscalInfo && (
        <div className="mb-6 flex items-start gap-3 bg-blue-50 dark:bg-blue-500/10 border border-blue-300 dark:border-blue-500/40 rounded-xl px-4 py-3">
          <span className="text-blue-700 dark:text-blue-400 text-sm">ℹ️</span>
          <p className="text-blue-700 dark:text-blue-200 text-sm flex-1">{fiscalInfo}</p>
          <button onClick={()=>setFiscalInfo('')} className="text-muted hover:text-text text-sm shrink-0">✕</button>
        </div>
      )}

      {/* Parâmetros vigentes da apuração — deixa visível com que regra o pró-labore
          será gravado, já que agora eles são configuráveis em Configurações. */}
      {activeCompany.id === 1 && (
        <p className="mb-6 text-xs text-subtle">
          Pró-labore fiscal:{' '}
          <span className="text-text-3">
            {(fiscalParams.prolabore_percentual * 100).toFixed(fiscalParams.prolabore_percentual * 100 % 1 === 0 ? 0 : 2)}%
          </span>{' '}
          do faturamento, piso de{' '}
          <span className="text-text-3">
            {brl(fiscalParams.prolabore_minimo)}
          </span>
          {' '}· honorários{' '}
          <span className="text-text-3">
            {brl(fiscalParams.honorarios_mensal)}
          </span>
        </p>
      )}

      <div className="flex gap-2 mb-6 flex-wrap items-center">
        <button onClick={() => setFilterMonth(0)} className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${filterMonth === 0 ? 'bg-blue-600 text-white' : 'bg-surface-2 text-muted hover:bg-surface-3'}`}>Todos</button>
        {months.map((m, i) => (
          <button key={i} onClick={() => setFilterMonth(i+1)} className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${filterMonth === i+1 ? 'bg-blue-600 text-white' : 'bg-surface-2 text-muted hover:bg-surface-3'}`}>{m}</button>
        ))}
        <input type="number" value={filterYear} onChange={e=>setFilterYear(e.target.value)} className="ml-2 w-20 bg-surface-2 border border-border-strong rounded-lg px-2 py-1 text-text text-xs focus:outline-none"/>
      </div>

      {clientsWithInvoices.length > 0 && (
        <div className="flex gap-2 mb-6 flex-wrap">
          <button
            onClick={() => setFilterClient('')}
            className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
              filterClient === '' ? 'bg-surface-4 text-text' : 'bg-surface-2 text-muted hover:bg-surface-3'
            }`}
          >
            Todos os clientes
          </button>
          {clientsWithInvoices.map(c => (
            <button
              key={c.id}
              onClick={() => setFilterClient(String(c.id))}
              className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                filterClient === String(c.id) ? 'bg-indigo-600 text-white' : 'bg-surface-2 text-muted hover:bg-surface-3'
              }`}
            >
              {c.name}
            </button>
          ))}
        </div>
      )}

      {/* Totais do recorte (empresa, mês/ano, cliente): faturado + a faturar, em Valor NF.
          Com/Sem nota repartem os mesmos itens das três origens (lib/billing-pending.js). */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mb-6">
        {[...ORDEM_ORIGENS.map(o => [o, ROTULO_CARD[o]]), ['liquido', 'Líquido de impostos'], ['com_nf', 'Faturamento com nota'], ['sem_nf', 'Faturamento sem nota']].map(([k, label]) => (
          <div key={k} className={`bg-surface shadow-sm dark:shadow-none border rounded-xl p-4 ${CARD_BORDA[k] || 'border-border'}`} title={CARD_TITULO[k] || 'Valor NF do período: faturado + a faturar.'}>
            <p className={`text-xs font-medium uppercase tracking-wider ${CARD_ROTULO[k] || 'text-muted'}`}>{label}</p>
            <p className="text-text text-xl font-bold mt-1">{fmt(totais[k].total)}</p>
            <div className="flex items-baseline justify-between gap-2 mt-1 text-xs flex-wrap">
              <span className={totais[k].a_faturar > 0 ? 'text-sky-700 dark:text-sky-400' : 'text-subtle'}>a faturar: {fmt(totais[k].a_faturar)}</span>
              {k === 'liquido'
                ? <span className="text-muted" title={`Bruto do período: ${fmt(totais.liquido.bruto_total)}`}>bruto: {fmt(totais.liquido.bruto_a_faturar)}</span>
                : <span className="text-green-700 dark:text-green-400" title={`Total do período líquido: ${fmt(totais[k].liquido_total)}`}>líquido: {fmt(totais[k].liquido_a_faturar)}</span>}
            </div>
          </div>
        ))}
      </div>

      <div className="mb-8">
        <div className="flex items-center gap-2 mb-3 flex-wrap">
          <h3 className="text-lg font-semibold text-text">A faturar</h3>
          {!pendingLoading && <span className="text-subtle text-xs">{filteredPending.length} {filteredPending.length === 1 ? 'item' : 'itens'}</span>}
          {/* Soma só dos itens visíveis (respeita o filtro de cliente). */}
          {!pendingLoading && !pendingError && filteredPending.length > 0 && (() => {
            const soma = somaPendentes(filteredPending)
            return (
              <div className="ml-auto flex items-baseline gap-2 text-sm flex-wrap">
                <span className="text-muted">Total faturamento <span className="text-text">{fmt(soma.bruto)}</span></span>
                <span className="text-faint">·</span>
                <span className="text-muted">Impostos <span className="text-red-700 dark:text-red-400">-{fmt(soma.imposto)}</span></span>
                <span className="text-faint">·</span>
                <span className="text-muted">Total líquido <span className="text-green-700 dark:text-green-400 font-bold">{fmt(soma.liquido)}</span></span>
              </div>
            )
          })()}
        </div>
        {pendingLoading ? <div className="text-subtle text-sm">Calculando pendências...</div>
          : pendingError ? <div className="text-red-700 dark:text-red-400 text-sm">Não foi possível calcular as pendências: {pendingError}</div>
          : filteredPending.length === 0 ? <div className="text-subtle text-sm">Nada pendente de faturamento neste período.</div>
          : (
          <div className="space-y-3">
            {filteredPending.map(p => {
              const aberto = expandedOs.has(p.key)
              const podeFaturar = !p.aviso && p.valor_nf > 0 && !faturando
              return (
                <div key={p.key} className="bg-surface shadow-sm dark:shadow-none border border-dashed border-sky-300 dark:border-sky-500/40 rounded-xl p-5">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-2 flex-wrap">
                        <span className="px-2 py-0.5 bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-400 text-xs rounded-full">{p.client_name}</span>
                        <span className="text-muted text-xs">{months[p.month-1]}/{p.year}</span>
                        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-sky-100 dark:bg-sky-500/20 text-sky-700 dark:text-sky-300">a faturar</span>
                        <span className={`px-2 py-0.5 rounded-full text-xs ${ORIGEM_CHIP[p.origem]}`}>{ROTULO_ORIGEM[p.origem]}</span>
                        {p.avulso && <span className="px-2 py-0.5 rounded-full text-xs bg-teal-100 dark:bg-teal-500/20 text-teal-700 dark:text-teal-300" title={p.notas_mes || 'Contrato avulso: cobrado só nos meses marcados.'}>Avulso</span>}
                        {!p.requires_nf && SELO_SEM_NF}
                      </div>
                      {p.contract_name && <p className="text-muted text-sm mb-1">{p.contract_name}</p>}
                      {p.qtd_os > 0 && (
                        <p className="text-subtle text-xs mb-2">
                          {p.qtd_os} OS · {Number(p.horas).toFixed(2).replace('.', ',')}h{p.dias != null ? ` · ${p.dias} ${p.dias === 1 ? 'diária' : 'diárias'}` : ''}
                        </p>
                      )}
                      {p.aviso && <p className="text-amber-700 dark:text-amber-300 text-xs mb-2">⚠️ {p.aviso}</p>}
                      <Demonstrativo fmt={fmt} v={{ invoice_value: p.valor_nf, tax_amount: p.imposto, victor_tax_diff: p.victor_tax_diff, victor_service: p.victor_service, victor_profit: p.victor_profit, victor_total: p.victor_total, fabricio_total: p.fabricio_total }} />
                      {aberto && p.entries.length > 0 && (
                        <div className="mt-2 bg-surface-2/50 rounded-lg p-2 text-xs space-y-1">
                          {p.entries.map(e => (
                            <div key={e.id} className="flex gap-3">
                              <span className="text-muted w-20 shrink-0">{e.entry_date.split('-').reverse().join('/')}</span>
                              <span className="text-text w-14 shrink-0 text-right">{Number(e.hours).toFixed(2).replace('.', ',')}h</span>
                              <span className="text-text-3 flex-1 truncate" title={e.description}>{e.description || '(sem descrição)'}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex flex-col gap-2 shrink-0 items-end">
                      <button onClick={() => faturarPendente(p)} disabled={!podeFaturar} className="px-3 py-1 bg-sky-700 hover:bg-sky-600 text-white rounded-lg text-xs disabled:opacity-40 disabled:cursor-not-allowed">
                        {faturando === p.key ? 'Faturando...' : '🧾 Faturar'}
                      </button>
                      {p.qtd_os > 0 && (
                        <button onClick={() => toggleOs(p.key)} className="text-xs text-sky-700 dark:text-sky-400 hover:underline">{aberto ? 'ocultar OS' : 'ver OS'}</button>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <h3 className="text-lg font-semibold text-text mb-3">Faturadas</h3>
      {loading ? <div className="text-subtle text-sm">Carregando...</div> : filteredInvoices.length === 0 ? (
        <div className="text-center py-16 text-faint"><p className="text-4xl mb-3">🧾</p><p>Nenhuma fatura gerada.</p></div>
      ) : (
        <div className="space-y-3">
          {filteredInvoices.map(inv => (
            <div key={inv.id} className="bg-surface shadow-sm dark:shadow-none border border-border rounded-xl p-5">
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-2 flex-wrap">
                    <span className="px-2 py-0.5 bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-400 text-xs rounded-full">{inv.client_name}</span>
                    <span className="text-muted text-xs">{months[inv.month-1]}/{inv.year}</span>
                    {inv.invoice_number && <span className="text-subtle text-xs">NF: {inv.invoice_number}</span>}
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_COLORS[inv.status]||'bg-surface-3 text-muted'}`}>{inv.status}</span>
                    <span className="text-faint text-xs">{inv.billing_type==='contract'?'📄 Contrato':inv.billing_type==='projeto'?'📦 Projeto':'📅 Agenda'}</span>
                    {inv.require_nf === false && SELO_SEM_NF}
                    {/* NF exigida e ainda não autorizada (nenhuma, só enviada, cancelada ou
                        com erro) — o mesmo grupo "NF pendente" do Apontamento. */}
                    {grupoDoStatus(statusFaturamento({ invoice_id: inv.id, nfse_status: inv.nfse_status, requer_nf: inv.require_nf })) === GRUPO_FATURAMENTO.NF_PENDENTE && (
                      <span className="px-2 py-0.5 rounded-full text-xs bg-orange-100 dark:bg-orange-500/15 text-orange-700 dark:text-orange-300 border border-orange-300 dark:border-orange-500/30" title={inv.nfse_status ? `Última NFS-e: ${inv.nfse_status}` : 'Nenhuma NFS-e emitida para esta fatura.'}>
                        aguardando NF
                      </span>
                    )}
                  </div>
                  {inv.contract_name && <p className="text-muted text-sm mb-2">{inv.contract_name}</p>}
                  <Demonstrativo fmt={fmt} v={inv} />
                </div>
                <div className="flex flex-col gap-2 shrink-0">
                  {inv.status==='pendente' && <button onClick={()=>markReceived(inv)} className="px-3 py-1 bg-green-700 hover:bg-green-600 text-white rounded-lg text-xs">✓ Recebi</button>}
                  {inv.status==='pendente' && (
                    <button onClick={()=>openEditInvoice(inv)} className="px-3 py-1 bg-surface-3 hover:bg-surface-4 text-text rounded-lg text-xs">✏️ Editar</button>
                  )}
                  {inv.status==='recebido' && (
                    <button onClick={()=>estornarFatura(inv)} className="px-3 py-1 border border-red-300 dark:border-red-500/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 rounded-lg text-xs">↩ Estornar</button>
                  )}
                  {/* Contrato sem NF não emite nota — mesma regra que já tira a
                      Minas da apuração e do rateio. O botão nem aparece. */}
                  {inv.require_nf !== false && (
                    <button onClick={()=>setNfseInvoice(inv)} className="px-3 py-1 bg-blue-700 hover:bg-blue-600 text-white rounded-lg text-xs">📄 NFS-e</button>
                  )}
                  <button onClick={()=>deleteInvoice(inv.id)} className="text-faint hover:text-red-700 dark:hover:text-red-400 text-xs">Excluir</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {nfseInvoice && (
        <NFSeEmitirModal
          invoice={nfseInvoice}
          onClose={() => setNfseInvoice(null)}
          onSuccess={(data) => {
            setNfseInvoice(null)
            setNfseOk(data?.emissao || {})
          }}
        />
      )}

      {nfseOk && (
        <div className="fixed bottom-4 right-4 z-50 bg-green-900/90 border border-green-300 dark:border-green-700 rounded-lg px-4 py-3 text-green-200 text-sm max-w-xs">
          <p className="font-bold">✅ NFS-e transmitida</p>
          {/* Nº e NSU só aparecem quando existem: o número é atribuído pelo ADN
              e pode chegar depois, por webhook. "NFSe #: undefined" se lê como
              falha da emissão que acabou de dar certo. */}
          {nfseOk.nfse_number && <p className="text-xs mt-1">Nota nº {nfseOk.nfse_number}</p>}
          {nfseOk.nsu && <p className="text-xs">NSU: {nfseOk.nsu}</p>}
          {!nfseOk.nfse_number && !nfseOk.nsu && (
            <p className="text-xs mt-1 text-green-700 dark:text-green-300/80">Número e NSU chegam quando o ADN processar.</p>
          )}
          <div className="flex items-center gap-3 mt-2">
            {/* ⚠️ Sem `window.location.reload()`. Nada nesta tela muda com a
                emissão — a nota aparece na lista de NFS-e —, e o reload
                descartaria os filtros de mês e cliente que o usuário montou. */}
            <Link to="/faturamento/nfse-emitidas" className="text-xs underline hover:text-text">
              ver na lista de NFS-e
            </Link>
            <button onClick={() => setNfseOk(null)} className="text-xs underline hover:text-text">fechar</button>
          </div>
        </div>
      )}

      {showContractModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4 overflow-y-auto">
          <div className="bg-surface shadow-sm dark:shadow-none border border-border rounded-2xl p-6 w-full max-w-md max-h-[90vh] overflow-y-auto">
            <h3 className="text-lg font-bold text-text mb-4">{editInvoice ? 'Editar Fatura' : 'Gerar Fatura — Contrato'}</h3>
            <div className="space-y-3">
              <select value={contractForm.contract_id} onChange={e=>onSelectContract(e.target.value)} disabled={!!editInvoice} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500 disabled:opacity-50">
                <option value="">Selecione o contrato</option>
                {/* Só fixos e por projeto: hora/diária são faturados pela Agenda (lib/contract-rule.js). */}
                {/* Encerrado não entra em fatura nova (os meses até o fim saem pelo "A faturar");
                    na edição, o contrato da própria fatura continua listado. */}
                {contracts.filter(c => !faturaPelaAgenda(c) && (contratoSelecionavel(c) || String(c.id) === String(contractForm.contract_id))).map(c=><option key={c.id} value={c.id}>{c.name} — {c.client_name}{contratoSelecionavel(c) ? '' : ' (encerrado)'}</option>)}
              </select>
              {(() => {
                const c = contracts.find(x => String(x.id) === String(contractForm.contract_id))
                if (!c || !c.cnpj) return null
                return (
                  <div className="flex items-center gap-2 text-xs bg-surface-2/50 rounded-lg px-3 py-2">
                    <span className="text-muted font-medium">CNPJ:</span>
                    <span className="text-text font-mono">{c.cnpj}</span>
                    <CopyButton value={c.cnpj} className="ml-auto" />
                  </div>
                )
              })()}
              <div className="grid grid-cols-2 gap-3">
                <select value={contractForm.month} onChange={e=>onContractPeriodChange({ month: parseInt(e.target.value) })} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500">
                  {months.map((m,i)=><option key={i} value={i+1}>{m}</option>)}
                </select>
                <input type="number" value={contractForm.year} onChange={e=>onContractPeriodChange({ year: parseInt(e.target.value) })} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500"/>
              </div>

              {(() => {
                const c = contracts.find(x => String(x.id) === String(contractForm.contract_id))
                if (!c) return null

                if (c.billing_type === 'por_projeto') {
                  const inst = installments.find(it => String(it.id) === String(selectedInstallment))
                  const base = parseFloat(inst?.value) || 0
                  const taxReal = parseFloat(contractForm.tax_percentage_used) || 0
                  const taxClient = parseFloat(contractForm.tax_client_percent_used) || 0
                  const victorPct = splitPct(c.remainder_victor_pct, 50)
                  const fabPct = splitPct(c.remainder_fabricio_pct, 50)
                  const impostoReal = base * taxReal / 100
                  const net = base - impostoReal
                  const mode = c.projeto_split_mode || 'direct_split'
                  let priority = 0
                  if (mode === 'percent_victor') priority = net * ((parseFloat(c.projeto_victor_pct) || 0) / 100)
                  else if (mode === 'fixed_victor') priority = parseFloat(c.projeto_victor_fixed) || 0
                  else if (mode === 'expenses') priority = parseFloat(c.projeto_expenses) || 0
                  priority = Math.min(Math.max(priority, 0), net)
                  const restante = Math.max(net - priority, 0)
                  const victorLucro = restante * victorPct / 100
                  const fabricio = restante * fabPct / 100
                  const nf = taxClient > 0 && taxClient < 100 ? base / (1 - taxClient / 100) : base
                  const diffNf = Math.max(nf - base, 0)
                  const victorTotal = priority + victorLucro + diffNf
                  const PRIORITY_LABEL = {
                    percent_victor: `Victor ${parseFloat(c.projeto_victor_pct) || 0}% (prioritário)`,
                    fixed_victor: 'Victor fixo (prioritário)',
                    expenses: 'Despesas Victor (reembolso)',
                    direct_split: null,
                  }
                  return (
                    <>
                      <div className="bg-surface-2/50 rounded-xl p-3 space-y-2">
                        <p className="text-muted text-xs font-medium uppercase tracking-wider">Parcelas do projeto</p>
                        {installments.length === 0 ? (
                          <p className="text-subtle text-xs py-1">Este contrato não tem parcelas cadastradas.</p>
                        ) : installments.map(it => {
                          const isLinked = editInvoice && String(it.invoice_id) === String(editInvoice.id)
                          const selectable = it.status === 'pendente' || isLinked
                          return (
                            <label key={it.id} className={`flex items-center gap-2 p-2 rounded-lg ${selectable ? 'cursor-pointer hover:bg-surface-2' : 'opacity-50 cursor-not-allowed'}`}>
                              <input type="radio" name="installment" value={it.id} disabled={!selectable} checked={String(selectedInstallment) === String(it.id)} onChange={()=>setSelectedInstallment(String(it.id))} className="shrink-0"/>
                              <span className="text-muted text-xs w-6">#{it.installment_number}</span>
                              <span className="text-text text-xs flex-1 truncate">{it.description || 'Parcela'}</span>
                              {it.due_date && <span className="text-subtle text-xs">{new Date(it.due_date).toLocaleDateString('pt-BR',{timeZone:'UTC'})}</span>}
                              <span className="text-text text-xs font-medium">{fmt(it.value)}</span>
                              <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${it.status === 'faturado' ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-400' : 'bg-yellow-100 dark:bg-yellow-500/20 text-yellow-700 dark:text-yellow-400'}`}>{it.status}</span>
                            </label>
                          )
                        })}
                      </div>

                      <div className="bg-surface-2/50 rounded-xl p-3 space-y-2">
                        <p className="text-muted text-xs font-medium uppercase tracking-wider">Impostos</p>
                        <div className="flex gap-3">
                          <div className="flex flex-col gap-1 flex-1">
                            <label className="text-xs text-muted font-medium">% Imposto real (Victor)</label>
                            <input type="number" step="0.01" value={contractForm.tax_percentage_used} onChange={e=>setContractForm(f=>({...f,tax_percentage_used:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500"/>
                          </div>
                          <div className="flex flex-col gap-1 flex-1">
                            <label className="text-xs text-muted font-medium">% Imposto cliente</label>
                            <input type="number" step="0.01" value={contractForm.tax_client_percent_used} onChange={e=>setContractForm(f=>({...f,tax_client_percent_used:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500"/>
                          </div>
                        </div>
                        <p className="text-subtle text-xs">O valor NF é calculado a partir da parcela selecionada.</p>
                      </div>

                      {inst && (
                        <div className="bg-surface-2 rounded-xl p-3 space-y-1 text-xs">
                          <p className="text-muted font-medium uppercase tracking-wider mb-1">Demonstrativo — {SPLIT_MODE_LABEL[mode]}</p>
                          <div className="flex justify-between"><span className="text-muted">Valor da parcela</span><span className="text-text">{fmt(base)}</span></div>
                          <div className="flex justify-between"><span className="text-muted">(-) Imposto real ({taxReal.toFixed(2).replace('.',',')}%)</span><span className="text-red-700 dark:text-red-400">-{fmt(impostoReal)}</span></div>
                          <div className="flex justify-between"><span className="text-muted">Líquido</span><span className="text-text font-medium">{fmt(net)}</span></div>
                          {PRIORITY_LABEL[mode] && (
                            <div className="flex justify-between"><span className="text-muted">(-) {PRIORITY_LABEL[mode]}</span><span className="text-blue-700 dark:text-blue-300">-{fmt(priority)}</span></div>
                          )}
                          <div className="flex justify-between"><span className="text-muted">Restante p/ split ({victorPct}% V / {fabPct}% F)</span><span className="text-text">{fmt(restante)}</span></div>
                          <div className="flex justify-between"><span className="text-muted">Valor NF</span><span className="text-text">{fmt(nf)}</span></div>
                          {diffNf > 0.005 && (
                            <div className="flex justify-between"><span className="text-muted">Diff NF → Victor</span><span className="text-orange-700 dark:text-orange-400">+{fmt(diffNf)}</span></div>
                          )}
                          <div className="border-t border-border-strong pt-1 mt-1 space-y-1">
                            {priority > 0.005 && (
                              <div className="flex justify-between"><span className="text-muted">Victor prioritário</span><span className="text-blue-700 dark:text-blue-300">+{fmt(priority)}</span></div>
                            )}
                            <div className="flex justify-between"><span className="text-muted">Victor lucro</span><span className="text-blue-700 dark:text-blue-300">+{fmt(victorLucro)}</span></div>
                            <div className="flex justify-between font-semibold"><span className="text-text-3">Victor total</span><span className="text-blue-700 dark:text-blue-400">{fmt(victorTotal)}</span></div>
                          </div>
                          <div className="flex justify-between font-semibold border-t border-border-strong pt-1"><span className="text-text-3">Fabrício total</span><span className="text-purple-700 dark:text-purple-400">{fmt(fabricio)}</span></div>
                        </div>
                      )}
                    </>
                  )
                }

                const base = baseDoContrato(c, contractForm.month, contractForm.year)
                const foraDoCalendario = ehAvulso(c) && !valorDoMes(c, c.schedule, contractForm.year, contractForm.month).agendado
                const victorFixo = parseFloat(c.victor_fixed) || 0
                const victorPct = splitPct(c.remainder_victor_pct, 50)
                const fabPct = splitPct(c.remainder_fabricio_pct, 50)
                const taxReal = parseFloat(contractForm.tax_percentage_used) || 0
                const nf = parseFloat(contractForm.invoice_value) || base
                const impostoReal = nf * taxReal / 100
                const diffNf = Math.max(nf - base, 0)
                const restante = Math.max(base - victorFixo, 0)
                const victorLucro = restante * victorPct / 100
                const fabricio = restante * fabPct / 100
                const victorTotal = victorFixo + victorLucro + diffNf
                const taxClient = parseFloat(contractForm.tax_client_percent_used) || 0
                return (
                  <>
                    {ehAvulso(c) && (
                      <p className={`text-xs rounded-lg px-3 py-2 ${foraDoCalendario ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300' : 'bg-teal-50 dark:bg-teal-500/10 text-teal-700 dark:text-teal-300'}`}>
                        {foraDoCalendario
                          ? `Contrato avulso: ${months[contractForm.month-1]}/${contractForm.year} não está marcado no calendário — a fatura será recusada. Marque o mês em Contratos.`
                          : `Contrato avulso: valor de ${months[contractForm.month-1]}/${contractForm.year} = ${fmt(base)}.`}
                      </p>
                    )}
                    <div className="bg-surface-2/50 rounded-xl p-3 space-y-2">
                      <p className="text-muted text-xs font-medium uppercase tracking-wider">Impostos</p>
                      <div className="flex gap-3">
                        <div className="flex flex-col gap-1 flex-1">
                          <label className="text-xs text-muted font-medium">% Imposto real (Victor)</label>
                          <input type="number" step="0.01" value={contractForm.tax_percentage_used} onChange={e=>setContractForm(f=>({...f,tax_percentage_used:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500"/>
                        </div>
                        {c.has_tax && (
                          <div className="flex flex-col gap-1 flex-1">
                            <label className="text-xs text-muted font-medium">% Imposto cliente</label>
                            <input type="number" step="0.01" value={contractForm.tax_client_percent_used} onChange={e=>onContractClientPctChange(e.target.value)} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500"/>
                          </div>
                        )}
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="text-xs text-muted font-medium">Valor NF (bruto)</label>
                        <input type="number" step="0.01" value={contractForm.invoice_value} onChange={e=>onContractNfChange(e.target.value)} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500"/>
                      </div>
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-muted">Imposto estimado:</span>
                        <span className="text-red-700 dark:text-red-400 font-medium">{fmt(impostoReal)}</span>
                      </div>
                    </div>

                    <div className="bg-surface-2 rounded-xl p-3 space-y-1 text-xs">
                      <p className="text-muted font-medium uppercase tracking-wider mb-1">Demonstrativo</p>
                      <div className="flex justify-between"><span className="text-muted">Valor base</span><span className="text-text">{fmt(base)}</span></div>
                      <div className="flex justify-between"><span className="text-muted">% Imposto cobrado</span><span className="text-text">{taxClient.toFixed(2).replace('.',',')}%</span></div>
                      <div className="flex justify-between"><span className="text-muted">Valor NF</span><span className="text-text">{fmt(nf)}</span></div>
                      <div className="flex justify-between"><span className="text-muted">(-) Imposto real ({taxReal.toFixed(2).replace('.',',')}%)</span><span className="text-red-700 dark:text-red-400">-{fmt(impostoReal)}</span></div>
                      <div className="flex justify-between"><span className="text-muted">Diff NF → Victor</span><span className="text-orange-700 dark:text-orange-400">+{fmt(diffNf)}</span></div>
                      <div className="border-t border-border-strong pt-1 mt-1 space-y-1">
                        <div className="flex justify-between"><span className="text-muted">Victor fixo</span><span className="text-blue-700 dark:text-blue-300">+{fmt(victorFixo)}</span></div>
                        <div className="flex justify-between"><span className="text-muted">Victor lucro</span><span className="text-blue-700 dark:text-blue-300">+{fmt(victorLucro)}</span></div>
                        <div className="flex justify-between font-semibold"><span className="text-text-3">Victor total</span><span className="text-blue-700 dark:text-blue-400">{fmt(victorTotal)}</span></div>
                      </div>
                      <div className="flex justify-between font-semibold border-t border-border-strong pt-1"><span className="text-text-3">Fabrício total</span><span className="text-purple-700 dark:text-purple-400">{fmt(fabricio)}</span></div>
                    </div>
                  </>
                )
              })()}

              <input placeholder="Número da NF (opcional)" value={contractForm.invoice_number} onChange={e=>setContractForm(f=>({...f,invoice_number:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500"/>
              <div className="flex flex-col gap-1">
                <label className="text-xs text-muted font-medium">Data de emissão da NF</label>
                <input type="date" value={contractForm.emission_date} onChange={e=>setContractForm(f=>({...f,emission_date:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500"/>
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-xs text-muted font-medium">Data prevista de recebimento (mês de caixa)</label>
                <input type="date" value={contractForm.payment_date} onChange={e=>setContractForm(f=>({...f,payment_date:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500"/>
              </div>
              <textarea placeholder="Observações" value={contractForm.notes} onChange={e=>setContractForm(f=>({...f,notes:e.target.value}))} rows={2} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500 resize-none"/>
            </div>
            <div className="flex gap-3 mt-5 sticky bottom-0 -mx-6 -mb-6 px-6 pt-3 pb-6 bg-surface border-t border-border">
              <button onClick={()=>{setShowContractModal(false);setEditInvoice(null);setInstallments([]);setSelectedInstallment('')}} className="flex-1 py-2 bg-surface-2 hover:bg-surface-3 text-text-3 rounded-lg text-sm">Cancelar</button>
              {(() => {
                const c = contracts.find(x => String(x.id) === String(contractForm.contract_id))
                const blocked = c?.billing_type === 'por_projeto' && !selectedInstallment
                return <button onClick={saveContractInvoice} disabled={blocked} className="flex-1 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-lg text-sm font-medium">Gerar Fatura</button>
              })()}
            </div>
          </div>
        </div>
      )}

      {showAgendaModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4 overflow-y-auto">
          <div className="bg-surface shadow-sm dark:shadow-none border border-border rounded-2xl p-6 w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <h3 className="text-lg font-bold text-text mb-4">{editInvoice ? 'Editar Fatura — Agenda' : 'Gerar Fatura — Por Agenda'}</h3>
            <div className="space-y-3">
              <select value={agendaForm.client_id} onChange={e=>{const v=e.target.value;setAgendaForm(f=>({...f,client_id:v,contract_id:''}));fetchEntries(v,agendaForm.month,agendaForm.year)}} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500">
                <option value="">Selecione o cliente</option>
                {clients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              {agendaForm.client_id && (() => {
                // Encerrado/inativo só aparece se já for o contrato desta fatura. As OS dele
                // continuam faturáveis sem escolher contrato (ele é derivado das OS).
                const doCliente = contracts.filter(c => String(c.client_id) === String(agendaForm.client_id)
                  && (contratoSelecionavel(c) || String(c.id) === String(agendaForm.contract_id)))
                const selected = doCliente.find(x => String(x.id) === String(agendaForm.contract_id))
                return (
                  <>
                    <select value={agendaForm.contract_id} onChange={e=>setAgendaForm(f=>({...f,contract_id:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500">
                      <option value="">Selecione o contrato</option>
                      {doCliente.map(c=><option key={c.id} value={c.id}>{c.name} — {c.billing_type === 'hora' ? 'Por hora' : c.billing_type === 'dia' ? 'Por dia' : 'Fixo/Mensal'}{contratoSelecionavel(c) ? '' : ' (encerrado)'}</option>)}
                    </select>
                    {selected && selected.cnpj && (
                      <div className="flex items-center gap-2 text-xs bg-surface-2/50 rounded-lg px-3 py-2">
                        <span className="text-muted font-medium">CNPJ:</span>
                        <span className="text-text font-mono">{selected.cnpj}</span>
                        <CopyButton value={selected.cnpj} className="ml-auto" />
                      </div>
                    )}
                  </>
                )
              })()}
              <div className="grid grid-cols-2 gap-3">
                <select value={agendaForm.month} onChange={e=>{const v=parseInt(e.target.value);setAgendaForm(f=>({...f,month:v}));fetchEntries(agendaForm.client_id,v,agendaForm.year)}} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500">
                  {months.map((m,i)=><option key={i} value={i+1}>{m}</option>)}
                </select>
                <input type="number" value={agendaForm.year} onChange={e=>{const v=parseInt(e.target.value);setAgendaForm(f=>({...f,year:v}));fetchEntries(agendaForm.client_id,agendaForm.month,v)}} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500"/>
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-xs text-muted font-medium">Número da NF</label>
                <input placeholder="Número da NF (opcional)" value={agendaForm.invoice_number} onChange={e=>setAgendaForm(f=>({...f,invoice_number:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500"/>
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-xs text-muted font-medium">Data de emissão da NF</label>
                <input type="date" value={agendaForm.emission_date} onChange={e=>setAgendaForm(f=>({...f,emission_date:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500"/>
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-xs text-muted font-medium">Data prevista de recebimento (mês de caixa)</label>
                <input type="date" value={agendaForm.payment_date} onChange={e=>setAgendaForm(f=>({...f,payment_date:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500"/>
              </div>
              {timeEntries.length > 0 && (
                <div className="bg-surface-2 rounded-xl p-3">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-muted text-xs uppercase tracking-wider">Selecione as agendas</p>
                    <button onClick={()=>setSelectedEntries(timeEntries.map(e=>e.id))} className="text-blue-700 dark:text-blue-400 text-xs">Selecionar todas</button>
                  </div>
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {timeEntries.map(e=>(
                      <label key={e.id} className="flex items-start gap-2 cursor-pointer hover:bg-surface-3 p-1 rounded">
                        <input type="checkbox" checked={selectedEntries.includes(e.id)} onChange={()=>toggleEntry(e.id)} className="mt-0.5 rounded"/>
                        <div>
                          <p className="text-text text-xs font-medium">{new Date(e.entry_date).toLocaleDateString('pt-BR',{timeZone:'UTC'})} — <span className="text-blue-700 dark:text-blue-400">{parseFloat(e.hours).toFixed(2)}h</span></p>
                          {e.hora_inicial && <p className="text-subtle text-xs">{e.hora_inicial} → {e.hora_final}{e.intervalo_inicio?` (int: ${e.intervalo_inicio}-${e.intervalo_fim})`:''}</p>}
                          {semDescricao(e)
                            ? <p className="text-amber-700 dark:text-amber-300/80 text-xs" title="Sem descrição">📝 sem descrição</p>
                            : <p className="text-subtle text-xs truncate">{e.description}</p>}
                        </div>
                      </label>
                    ))}
                  </div>
                  {selectedEntries.length > 0 && (() => {
                    const selected = timeEntries.filter(e => selectedEntries.includes(e.id))
                    const totalHours = selected.reduce((s,e) => s + (parseFloat(e.hours)||0), 0)
                    const datas = new Set(selected.map(e => String(e.entry_date).slice(0,10))).size
                    // OS lançadas em lote sem descrição: aviso, não trava (a NFS-e não
                    // lê a descrição da OS, mas o demonstrativo/export sai com a linha vazia).
                    const semDesc = selected.filter(semDescricao).length
                    return (
                      <>
                      {semDesc > 0 && (
                        <p className="text-amber-700 dark:text-amber-300 text-xs bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/30 rounded-lg px-3 py-2 mt-2">
                          📝 {semDesc} OS sem descrição — complete em Apontamento de Horas antes de gerar, se quiser o detalhe no demonstrativo.
                        </p>
                      )}
                      <p className="text-blue-700 dark:text-blue-400 text-xs font-medium mt-2">
                        {selectedEntries.length} agenda(s) selecionada(s) · {totalHours.toFixed(2)}h · {datas} data(s) distinta(s)
                      </p>
                      </>
                    )
                  })()}
                </div>
              )}
              {selectedEntries.length > 0 && (() => {
                // Demonstrativo e impostos saem do BACKEND (`?action=preview`), o mesmo
                // calcAgenda que grava a fatura. A cópia da fórmula que vivia aqui não
                // conhecia diária nem fixo mensal, e prévia divergindo da gravação é o
                // bug clássico desta tela.
                const b = agendaPreview.breakdown
                const fmt = v => brl(parseFloat(v||0))
                const cob = b?.cobranca
                const liquido = !!cob?.valor_liquido
                const bruto = parseFloat(b?.contract_value) || 0
                const onPct = (v) => { setAgendaForm(f=>({...f,tax_client_percent_used:v})) }
                const onNf = (v) => { const nfv=parseFloat(v); let p=''; if(!isNaN(nfv)&&nfv>0&&bruto>0) p=((nfv-bruto)/nfv*100).toFixed(2); setAgendaForm(f=>({...f,tax_client_percent_used:p})) }
                const fmtD = d => d.split('-').reverse().join('/')
                return (
                  <>
                    <div className="bg-surface-2/50 rounded-xl p-3 space-y-2">
                      <p className="text-muted text-xs font-medium uppercase tracking-wider">Impostos</p>
                      <div className="flex gap-3">
                        <div className="flex flex-col gap-1 flex-1">
                          <label className="text-xs text-muted font-medium">{liquido ? '% Imposto (por fora)' : '% Imposto real (Victor)'}</label>
                          <input type="number" step="0.01" value={agendaForm.tax_percentage_used} onChange={e=>setAgendaForm(f=>({...f,tax_percentage_used:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500"/>
                        </div>
                        {!liquido && (
                          <div className="flex flex-col gap-1 flex-1">
                            <label className="text-xs text-muted font-medium">% Imposto cliente</label>
                            <input type="number" step="0.01" value={agendaForm.tax_client_percent_used} onChange={e=>onPct(e.target.value)} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500"/>
                          </div>
                        )}
                      </div>
                      {!liquido && b && (
                        <div className="flex flex-col gap-1">
                          <label className="text-xs text-muted font-medium">Valor NF (bruto)</label>
                          <input type="number" step="0.01" value={b.invoice_value ? parseFloat(b.invoice_value).toFixed(2) : ''} onChange={e=>onNf(e.target.value)} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500"/>
                        </div>
                      )}
                      {liquido && <p className="text-subtle text-xs">Regra de valor líquido: a NF é o líquido ÷ (1 − imposto%), e a diferença vai 100% para o Victor.</p>}
                    </div>

                    {agendaPreview.loading && !b && <p className="text-subtle text-xs">Calculando…</p>}
                    {agendaPreview.error && <p className="text-red-700 dark:text-red-400 text-xs bg-red-50 dark:bg-red-500/10 border border-red-300 dark:border-red-500/30 rounded-lg px-3 py-2">{agendaPreview.error}</p>}
                    {b && (
                      <div className={`bg-surface-2 rounded-xl p-3 space-y-1 text-xs ${agendaPreview.loading ? 'opacity-60' : ''}`}>
                        <div className="flex items-center justify-between mb-1">
                          <p className="text-muted font-medium uppercase tracking-wider">Demonstrativo</p>
                          {cob && <span className="px-2 py-0.5 rounded-full bg-surface-3 text-text-3">{cob.rotulo}{liquido ? ' · valor líquido' : ''}</span>}
                        </div>
                        <div className="flex justify-between"><span className="text-muted">OS / horas{cob ? ' (informativo)' : ''}</span><span className="text-text">{selectedEntries.length} OS · {parseFloat(b.total_hours||0).toFixed(2)}h</span></div>
                        {cob?.tipo === 'diaria' && (
                          <>
                            <div className="flex justify-between"><span className="text-muted">{cob.unidades} diária(s) × {fmt(cob.valor_unitario)}{liquido ? ' (líquido)' : ''}</span><span className="text-text">{fmt(cob.servico)}</span></div>
                            <p className="text-subtle">Datas: {cob.datas.map(fmtD).join(', ')}{cob.os > cob.unidades ? ` — ${cob.os} OS em ${cob.unidades} data(s), 1 diária por data` : ''}</p>
                            {cob.datas_ja_faturadas.length > 0 && <p className="text-amber-700 dark:text-amber-400">Já cobradas em outra fatura (sem nova diária): {cob.datas_ja_faturadas.map(fmtD).join(', ')}</p>}
                          </>
                        )}
                        {cob?.tipo === 'projeto' && (
                          <div className="flex justify-between"><span className="text-muted">Fixo mensal{liquido ? ' (líquido)' : ''} — OS só demonstrativo</span><span className="text-text">{fmt(cob.servico)}</span></div>
                        )}
                        {!cob && (
                          <div className="flex justify-between"><span className="text-muted">Horas de serviço</span><span className="text-text">{fmt(bruto - (parseFloat(b.displacement_value)||0))}</span></div>
                        )}
                        {parseFloat(b.displacement_value) > 0.005 && (
                          <div className="flex justify-between"><span className="text-muted">Deslocamento <span className="text-blue-700 dark:text-blue-300">(100% Victor)</span></span><span className="text-text">{fmt(b.displacement_value)}</span></div>
                        )}
                        <div className="flex justify-between"><span className="text-muted">{liquido ? 'Total líquido' : 'Total bruto'}</span><span className="text-text font-medium">{fmt(bruto)}</span></div>
                        {liquido ? (
                          <>
                            <div className="flex justify-between"><span className="text-muted">Valor NF (bruto) = líquido ÷ (1 − {parseFloat(b.tax_percentage_used).toFixed(2).replace('.',',')}%)</span><span className="text-text font-medium">{fmt(b.invoice_value)}</span></div>
                            <div className="flex justify-between"><span className="text-muted">Diferença NF − líquido → Victor (imposto)</span><span className="text-orange-700 dark:text-orange-400">+{fmt(b.victor_tax_diff)}</span></div>
                          </>
                        ) : (
                          <>
                            <div className="flex justify-between"><span className="text-muted">Valor NF</span><span className="text-text">{fmt(b.invoice_value)}</span></div>
                            <div className="flex justify-between"><span className="text-muted">(-) Imposto real ({parseFloat(b.tax_percentage_used||0).toFixed(2).replace('.',',')}%)</span><span className="text-red-700 dark:text-red-400">-{fmt(b.tax_amount)}</span></div>
                            {parseFloat(b.victor_tax_diff) > 0.005 && <div className="flex justify-between"><span className="text-muted">Diff NF → Victor</span><span className="text-orange-700 dark:text-orange-400">+{fmt(b.victor_tax_diff)}</span></div>}
                          </>
                        )}
                        <div className="border-t border-border-strong pt-1 mt-1 space-y-1">
                          {parseFloat(b.victor_service) > 0.005 && <div className="flex justify-between"><span className="text-muted">Victor fixo</span><span className="text-blue-700 dark:text-blue-300">+{fmt(b.victor_service)}</span></div>}
                          <div className="flex justify-between"><span className="text-muted">Victor lucro{parseFloat(b.displacement_net) > 0.005 ? ' + deslocamento' : ''}</span><span className="text-blue-700 dark:text-blue-300">+{fmt(b.victor_profit)}</span></div>
                          {parseFloat(b.victor_tax_diff) > 0.005 && <div className="flex justify-between"><span className="text-muted">Victor {liquido ? 'imposto (NF − líquido)' : 'diff NF'}</span><span className="text-blue-700 dark:text-blue-300">+{fmt(b.victor_tax_diff)}</span></div>}
                          <div className="flex justify-between font-semibold"><span className="text-text-3">Victor total</span><span className="text-blue-700 dark:text-blue-400">{fmt(b.victor_total)}</span></div>
                        </div>
                        <div className="flex justify-between font-semibold border-t border-border-strong pt-1"><span className="text-text-3">Fabrício total</span><span className="text-purple-700 dark:text-purple-400">{fmt(b.fabricio_total)}</span></div>
                        <div className="flex justify-between border-t border-border-stronger pt-1.5"><span className="text-text font-semibold">TOTAL A FATURAR (NF)</span><span className="text-green-700 dark:text-green-400 font-bold text-sm">{fmt(b.invoice_value)}</span></div>
                      </div>
                    )}
                  </>
                )
              })()}
              {timeEntries.length===0 && agendaForm.client_id && <p className="text-subtle text-sm text-center py-4">Nenhuma agenda encontrada para este cliente/período.</p>}
              <div className="flex flex-col gap-1">
                <label className="text-xs text-muted font-medium">Observações</label>
                <textarea placeholder="Observações" value={agendaForm.notes} onChange={e=>setAgendaForm(f=>({...f,notes:e.target.value}))} rows={2} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500 resize-none"/>
              </div>
            </div>
            <div className="flex gap-3 mt-5 sticky bottom-0 -mx-6 -mb-6 px-6 pt-3 pb-6 bg-surface border-t border-border">
              <button onClick={()=>{setShowAgendaModal(false);setTimeEntries([]);setSelectedEntries([]);setEditInvoice(null)}} className="flex-1 py-2 bg-surface-2 hover:bg-surface-3 text-text-3 rounded-lg text-sm">Cancelar</button>
              <button onClick={saveAgendaInvoice} disabled={selectedEntries.length===0} className="flex-1 py-2 bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white rounded-lg text-sm font-medium">Gerar Fatura</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// Demonstrativo do card — o mesmo para fatura gerada e pendência, para as duas
// listas lerem igual. Só exibe: os números vêm prontos do backend.
function Demonstrativo({ v, fmt }) {
  return (
    <div className="bg-surface-2 rounded-lg p-3 space-y-1 text-xs">
      <div className="flex justify-between"><span className="text-muted">Valor NF</span><span className="text-text font-medium">{fmt(v.invoice_value)}</span></div>
      {parseFloat(v.tax_amount)>0 && <div className="flex justify-between"><span className="text-muted">Imposto</span><span className="text-red-700 dark:text-red-400">-{fmt(v.tax_amount)}</span></div>}
      {parseFloat(v.victor_tax_diff)>0 && <div className="flex justify-between"><span className="text-muted">Diferença NF → imposto Victor</span><span className="text-orange-700 dark:text-orange-400">{fmt(v.victor_tax_diff)}</span></div>}
      <div className="border-t border-border-strong pt-1 mt-1 space-y-1">
        <div className="flex justify-between"><span className="text-muted">Victor serviço</span><span className="text-blue-700 dark:text-blue-300">{fmt(v.victor_service)}</span></div>
        <div className="flex justify-between"><span className="text-muted">Victor lucro</span><span className="text-blue-700 dark:text-blue-300">{fmt(v.victor_profit)}</span></div>
        <div className="flex justify-between font-semibold"><span className="text-text-3">Victor TOTAL</span><span className="text-blue-700 dark:text-blue-400">{fmt(v.victor_total)}</span></div>
      </div>
      <div className="flex justify-between font-semibold border-t border-border-strong pt-1"><span className="text-text-3">Fabrício TOTAL</span><span className="text-purple-700 dark:text-purple-400">{fmt(v.fabricio_total)}</span></div>
    </div>
  )
}
