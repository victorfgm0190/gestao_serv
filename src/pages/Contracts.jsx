import { useState, useEffect } from 'react'
import { useOutletContext, Link } from 'react-router-dom'
import { rotuloDaRegra, camposDaRegra, divergenciasDaRegra, faturaPelaAgenda, brl } from '../../lib/contract-rule.js'
import { valoresDaRegra, nfOverride, nfAutomatica, tipoDaRegra } from '../../lib/billing-type.js'
import { resumoDoAvulso, valorDoContratoObrigatorio } from '../../lib/contract-avulso.js'
import { contratoEncerrado, fimDoContrato, fimPadrao, rotuloMes, mesesAvulsoAposFim, conflitoDoFim } from '../../lib/contract-end.js'

const months = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez']

const EMPTY_FORM = {
  client_id: '', name: '', cnpj: '', billing_type: 'mensal', contract_value: '', victor_fixed: '',
  remainder_victor_pct: '50', remainder_fabricio_pct: '50',
  has_tax: false, tax_percentage: '', tax_client_percent: '', tax_client_nf: '', notes: '',
  // Emite NF? Desmarcado tira o contrato da apuração fiscal (DAS/INSS/Fator R e rateio);
  // o faturamento e o "A Receber" seguem iguais. Padrão marcado.
  require_nf: true,
  // Tomador da NF quando não é o cliente do contrato. Vazio = emite para o cliente
  // base. Não muda rateio, regra financeira nem apuração — só para quem a nota sai.
  invoice_client_id: '',
  deslocamento_tipo: 'nao_cobrado', deslocamento_valor_hora: '', displacement_hours: '', financial_rule_id: '',
  projeto_split_mode: 'direct_split', projeto_victor_pct: '', projeto_victor_fixed: '', projeto_expenses: '',
  // Vigência: último mês cobrado, gravado pelo SALVAR (o contrato continua ativo).
  // Vazio = sem fim: o mensal propaga para todos os meses seguintes no A faturar.
  end_month: '', end_year: '',
}

const SPLIT_MODE_LABEL = {
  percent_victor: 'Victor % primeiro, depois split',
  fixed_victor: 'Victor valor fixo, depois split',
  direct_split: 'Split direto (sem prioridade)',
  expenses: 'Despesas p/ Victor, depois split',
}

export default function Contracts() {
  const { activeCompany } = useOutletContext()
  const [contracts, setContracts] = useState([])
  const [clients, setClients] = useState([])
  const [contractMonths, setContractMonths] = useState([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)
  const [showMonthModal, setShowMonthModal] = useState(false)
  const [editContract, setEditContract] = useState(null)
  const [selectedContract, setSelectedContract] = useState(null)
  const [filterYear, setFilterYear] = useState(new Date().getFullYear())
  const [form, setForm] = useState(EMPTY_FORM)
  const [clientRules, setClientRules] = useState([])
  const [rulesLoading, setRulesLoading] = useState(false)
  const [installments, setInstallments] = useState([])
  const [deletedInstallments, setDeletedInstallments] = useState([])
  const [savingContract, setSavingContract] = useState(false)
  // Erro do último Salvar — mostrado no modal, que fica aberto.
  const [erroContrato, setErroContrato] = useState('')
  // "Não" marcado com o select ainda vazio é um estado legítimo da TELA que não tem
  // representação no form (lá vazio é "usar o cliente base"). Por isso o radio tem
  // estado próprio — derivá-lo de `invoice_client_id` fecharia o select no primeiro
  // clique, antes de haver o que escolher.
  const [tomadorOutro, setTomadorOutro] = useState(false)
  // Contrato avulso: calendário de meses (todos os anos) e o ano exibido na grade.
  // `amount` é string do input ('' = usa o valor do contrato). `faturado` vem do GET.
  const [schedule, setSchedule] = useState([])
  const [scheduleYear, setScheduleYear] = useState(new Date().getFullYear())
  // Anos que já tinham calendário ao abrir: salvar os reenvia mesmo se esvaziados.
  const [scheduleYearsOrig, setScheduleYearsOrig] = useState([])
  // Encerramento: só o motivo — o mês é a vigência do form (form.end_month/end_year).
  const [fimForm, setFimForm] = useState({ reason: '' })
  const [encerrando, setEncerrando] = useState(false)
  const [mostrarEncerrados, setMostrarEncerrados] = useState(false)
  const [monthForm, setMonthForm] = useState({
    contract_id: '', client_id: '', month: new Date().getMonth() + 1,
    year: new Date().getFullYear(), invoice_value: '', notes: '',
  })

  useEffect(() => { fetchAll() }, [activeCompany, filterYear])

  async function fetchAll() {
    setLoading(true)
    try {
      const [cr, cl, cm] = await Promise.all([
        fetch(`/api/contracts?company_id=${activeCompany.id}`),
        fetch(`/api/clients?company_id=${activeCompany.id}`),
        fetch(`/api/contract-months?company_id=${activeCompany.id}&year=${filterYear}`),
      ])
      setContracts((await cr.json()).contracts || [])
      setClients((await cl.json()).clients || [])
      setContractMonths((await cm.json()).months || [])
    } catch(e) { console.error(e) }
    finally { setLoading(false) }
  }

  async function loadRulesForClient(clientId) {
    if (!clientId) { setClientRules([]); return }
    setRulesLoading(true)
    try {
      const r = await fetch(`/api/financial-rules?client_id=${clientId}`)
      setClientRules(((await r.json()).rules || []).sort((a, b) => a.id - b.id))
    } catch(e) { console.error(e); setClientRules([]) }
    finally { setRulesLoading(false) }
  }

  function openNew() {
    setEditContract(null)
    setForm(EMPTY_FORM)
    setTomadorOutro(false)
    setClientRules([])
    setInstallments([])
    setDeletedInstallments([])
    setSchedule([])
    setScheduleYearsOrig([])
    setScheduleYear(new Date().getFullYear())
    setErroContrato('')
    setShowModal(true)
  }

  // ── Calendário do contrato avulso ──────────────────────────────────────────
  const mesDoCalendario = (y, m) => schedule.find(s => s.year === y && s.month === m)

  function toggleMesAvulso(m) {
    const atual = mesDoCalendario(scheduleYear, m)
    if (atual?.faturado) return   // mês faturado não sai do calendário
    setSchedule(list => atual
      ? list.filter(s => !(s.year === scheduleYear && s.month === m))
      : [...list, { year: scheduleYear, month: m, amount: '', notes: '', faturado: false }])
  }

  function updateMesAvulso(m, patch) {
    setSchedule(list => list.map(s => s.year === scheduleYear && s.month === m ? { ...s, ...patch } : s))
  }

  // Um PUT por ano tocado (o PUT substitui os meses do ano). → '' | mensagem de erro
  async function persistSchedule(contractId) {
    const anos = [...new Set([...scheduleYearsOrig, ...schedule.map(s => s.year)])].sort()
    for (const ano of anos) {
      const months = schedule.filter(s => s.year === ano).map(s => ({ month: s.month, amount: s.amount, notes: s.notes }))
      const r = await fetch('/api/contracts?action=schedule', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contract_id: contractId, year: ano, months }),
      })
      if (!r.ok) {
        const d = await r.json().catch(() => ({}))
        return `${ano}: ${d.error || `HTTP ${r.status}`}`
      }
    }
    return ''
  }

  async function loadInstallments(contractId) {
    if (!contractId) { setInstallments([]); return }
    try {
      const r = await fetch(`/api/project-installments?contract_id=${contractId}`)
      setInstallments((await r.json()).installments || [])
    } catch(e) { console.error(e); setInstallments([]) }
  }

  function addInstallment() {
    setInstallments(list => [...list, {
      _key: `new-${Date.now()}-${list.length}`,
      installment_number: list.length + 1,
      description: '', value: '', due_date: '',
      status: 'pendente', invoice_id: null,
    }])
  }

  function updateInstallment(idx, patch) {
    setInstallments(list => list.map((it, i) => i === idx ? { ...it, ...patch } : it))
  }

  function removeInstallment(idx) {
    const it = installments[idx]
    if (it.invoice_id) { alert('Parcela já faturada. Estorne a fatura antes de excluir.'); return }
    if (it.id) setDeletedInstallments(d => [...d, it.id])
    setInstallments(list => list.filter((_, i) => i !== idx))
  }

  // Salva/atualiza/remove as parcelas de um contrato por projeto.
  async function persistInstallments(contractId) {
    for (const id of deletedInstallments) {
      await fetch(`/api/project-installments?id=${id}`, { method: 'DELETE' })
    }
    for (const [i, it] of installments.entries()) {
      if (it.invoice_id) continue   // faturada: imutável
      const body = {
        contract_id: contractId,
        installment_number: i + 1,
        description: it.description || null,
        value: parseFloat(it.value) || 0,
        due_date: it.due_date || null,
      }
      if (it.id) {
        await fetch(`/api/project-installments?id=${it.id}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        })
      } else {
        await fetch('/api/project-installments', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        })
      }
    }
  }

  async function saveContract() {
    if (!form.client_id || !form.name || !form.financial_rule_id) {
      setErroContrato('Preencha cliente, nome e regra financeira.')
      return
    }
    // "Não" sem cliente escolhido gravaria NULL — a tela diria "outro tomador" e a
    // nota sairia para o cliente base, em silêncio.
    if (tomadorOutro && !form.invoice_client_id) {
      alert('Selecione o cliente para quem a NFS-e será emitida.')
      return
    }
    const isProjeto = form.billing_type === 'por_projeto'
    const isAvulso = form.billing_type === 'avulso'
    // Avulso: o valor do contrato só é exigido se algum mês marcado não tiver valor próprio.
    if (isAvulso && valorDoContratoObrigatorio(schedule) && !(parseFloat(form.contract_value) > 0)) {
      setErroContrato('Informe o valor do contrato, ou um valor próprio em todos os meses marcados.')
      return
    }
    // Por projeto: o valor vem da soma das parcelas, então exige ao menos uma.
    if (isProjeto ? installments.length === 0 : !(modoAgenda || isAvulso || form.contract_value)) {
      setErroContrato(isProjeto ? 'Adicione ao menos uma parcela.' : 'Informe o valor do contrato.')
      return
    }
    // Imposto marcado sem % gravaria NULL e o card mostraria "Imposto: %". Na Agenda
    // os campos vêm da regra (somente leitura) e não passam por aqui.
    if (!modoAgenda && form.has_tax && String(form.tax_percentage ?? '').trim() === '') {
      setErroContrato('"Tem imposto sobre a nota?" está marcado: informe o % imposto, ou desmarque.')
      return
    }
    // Vigência: mês e ano juntos, e nunca antes da última fatura (o backend também valida).
    const temMes = String(form.end_month ?? '') !== '', temAno = String(form.end_year ?? '') !== ''
    if (temMes !== temAno) {
      setErroContrato('Vigência: informe mês e ano do último mês cobrado, ou escolha "Sem fim".')
      return
    }
    if (editContract && temMes) {
      const conflito = conflitoDoFim({ y: Number(form.end_year), m: Number(form.end_month) }, editContract.ultima_fatura)
      if (conflito) { setErroContrato(conflito.erro); return }
    }
    if (savingContract) return
    setSavingContract(true)
    setErroContrato('')
    try {
      // Faturado pela Agenda: valor, fixo, split e imposto são os da regra — gravar o
      // que estiver no form deixaria o 50/50 padrão num contrato de regra 100/0.
      const payload = isProjeto
        ? { ...form, contract_value: installmentsTotal, victor_fixed: 0 }
        : modoAgenda ? { ...form, ...camposDaRegra(regraSelecionada, form), billing_type: form.billing_type } : form
      const method = editContract ? 'PATCH' : 'POST'
      // Sem is_active na edição: o PATCH preserva a coluna. Antes ia `true` fixo, o que
      // reativaria em silêncio um contrato encerrado. Encerrar/reativar têm ação própria.
      const body = editContract ? { id: editContract.id, ...payload } : { ...payload, company_id: activeCompany.id }
      // Encerrado: o fim é do encerramento (Reativar limpa); o Salvar não mexe nele.
      if (editContract && contratoEncerrado(editContract)) { delete body.end_month; delete body.end_year }
      const res = await fetch('/api/contracts', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const data = await res.json().catch(() => ({}))
      // ⚠️ Status primeiro. Antes, na edição, `editContract.id` sempre existia e um
      // 500 do PATCH fechava o modal como se tivesse salvo (o "Requer NF?" que
      // "voltava marcado" do contrato 8 era um UPDATE recusado, escondido aqui).
      if (!res.ok) {
        setErroContrato(`Não foi possível salvar o contrato: ${data.error || `HTTP ${res.status}`}`)
        return
      }
      const contractId = editContract ? editContract.id : data.contract?.id
      if (!contractId) { setErroContrato('Não foi possível salvar o contrato: resposta sem id.'); return }
      if (isProjeto) await persistInstallments(contractId)
      if (isAvulso || scheduleYearsOrig.length) {
        const erro = await persistSchedule(contractId)
        if (erro) {
          // O contrato foi salvo; só o calendário foi recusado. Modal fica aberto.
          setErroContrato(`Contrato salvo, mas o calendário de meses não: ${erro}`)
          fetchAll()
          return
        }
      }

      setShowModal(false)
      setEditContract(null)
      setForm(EMPTY_FORM)
      setClientRules([])
      setInstallments([])
      setDeletedInstallments([])
      fetchAll()
    } catch(e) {
      console.error(e)
      setErroContrato('Erro de conexão ao salvar o contrato.')
    } finally {
      setSavingContract(false)
    }
  }

  async function saveMonth() {
    if (!monthForm.contract_id) return
    const r = await fetch('/api/contract-months', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...monthForm, company_id: activeCompany.id }) })
    if (!r.ok) { const d = await r.json().catch(() => ({})); alert(`Não foi possível lançar o mês: ${d.error || `HTTP ${r.status}`}`); return }
    setShowMonthModal(false)
    setMonthForm({ contract_id: '', client_id: '', month: new Date().getMonth() + 1, year: new Date().getFullYear(), invoice_value: '', notes: '' })
    fetchAll()
  }

  async function deleteContract(id) {
    if (!confirm('Excluir contrato?')) return
    const r = await fetch('/api/contracts', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
    if (!r.ok) { const d = await r.json().catch(() => ({})); alert(`Não foi possível excluir o contrato: ${d.error || `HTTP ${r.status}`}`) }
    fetchAll()
  }

  async function deleteMonth(id) {
    if (!confirm('Excluir este lançamento?')) return
    const r = await fetch('/api/contract-months', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
    if (!r.ok) { const d = await r.json().catch(() => ({})); alert(`Não foi possível excluir o lançamento: ${d.error || `HTTP ${r.status}`}`) }
    fetchAll()
  }

  function openEdit(c) {
    setEditContract(c)
    setTomadorOutro(!!c.invoice_client_id)
    const base = parseFloat(c.contract_value) || 0
    const pct = parseFloat(c.tax_client_percent) || 0
    const nf = base > 0 && pct > 0 && pct < 100 ? (base / (1 - pct / 100)).toFixed(2) : ''
    setForm({ client_id: c.client_id, name: c.name, cnpj: c.cnpj || '', billing_type: c.billing_type || 'mensal', contract_value: c.contract_value, victor_fixed: c.victor_fixed, remainder_victor_pct: c.remainder_victor_pct, remainder_fabricio_pct: c.remainder_fabricio_pct, require_nf: c.require_nf !== false, has_tax: c.has_tax, tax_percentage: c.tax_percentage || '', tax_client_percent: c.tax_client_percent || '', tax_client_nf: nf, notes: c.notes || '', deslocamento_tipo: c.deslocamento_tipo || 'nao_cobrado', deslocamento_valor_hora: c.deslocamento_valor_hora || '', displacement_hours: c.displacement_hours || '', financial_rule_id: c.financial_rule_id ? String(c.financial_rule_id) : '', invoice_client_id: c.invoice_client_id ? String(c.invoice_client_id) : '', projeto_split_mode: c.projeto_split_mode || 'direct_split', projeto_victor_pct: c.projeto_victor_pct || '', projeto_victor_fixed: c.projeto_victor_fixed || '', projeto_expenses: c.projeto_expenses || '', end_month: c.end_month ? String(c.end_month) : '', end_year: c.end_year ? String(c.end_year) : '' })
    loadRulesForClient(c.client_id)
    setDeletedInstallments([])
    if ((c.billing_type || 'mensal') === 'por_projeto') loadInstallments(c.id)
    else setInstallments([])
    const sch = (c.schedule || []).map(x => ({ year: Number(x.year), month: Number(x.month), amount: x.amount == null ? '' : String(x.amount), notes: x.notes || '', faturado: !!x.faturado }))
    setSchedule(sch)
    setScheduleYearsOrig([...new Set(sch.map(x => x.year))])
    setScheduleYear(new Date().getFullYear())
    setFimForm({ reason: '' })
    setErroContrato('')
    setShowModal(true)
  }

  async function encerrarContrato() {
    const c = editContract
    if (!c || encerrando) return
    // Mês do encerramento = a vigência do form; vazia, o padrão (última fatura ou mês anterior).
    const hoje = new Date()
    const fim = form.end_month && form.end_year
      ? { y: Number(form.end_year), m: Number(form.end_month) }
      : fimPadrao(c.ultima_fatura, { y: hoje.getFullYear(), m: hoje.getMonth() + 1 })
    const conflito = conflitoDoFim(fim, c.ultima_fatura)
    if (conflito) { setErroContrato(conflito.erro); return }
    const remover = c.billing_type === 'avulso' ? mesesAvulsoAposFim(c.schedule, fim) : []
    const msgAvulso = remover.length
      ? `\n\n${remover.length} ${remover.length === 1 ? 'mês marcado' : 'meses marcados'} no calendário depois desse mês e sem fatura ${remover.length === 1 ? 'será removido' : 'serão removidos'}: ${remover.map(r => rotuloMes(r.year, r.month)).join(', ')}.`
      : ''
    if (!confirm(`Encerrar ${c.name}? Último mês cobrado: ${rotuloMes(fim.y, fim.m)}. Pendências após esse mês deixam de aparecer.${msgAvulso}`)) return
    setEncerrando(true)
    setErroContrato('')
    try {
      const r = await fetch('/api/contracts?action=encerrar', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: c.id, end_month: fim.m, end_year: fim.y, end_reason: fimForm.reason }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setErroContrato(`Não foi possível encerrar: ${d.error || `HTTP ${r.status}`}`); return }
      setShowModal(false)
      setEditContract(null)
      fetchAll()
    } catch {
      setErroContrato('Erro de conexão ao encerrar o contrato.')
    } finally {
      setEncerrando(false)
    }
  }

  async function reativarContrato(c) {
    if (!confirm(`Reativar ${c.name}? Ele volta a gerar pendências mensais e a aparecer nos lançamentos.`)) return
    const r = await fetch('/api/contracts?action=reativar', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: c.id }),
    })
    if (!r.ok) { const d = await r.json().catch(() => ({})); alert(`Não foi possível reativar: ${d.error || `HTTP ${r.status}`}`) }
    fetchAll()
  }

  function openMonth(c) {
    setSelectedContract(c)
    setMonthForm(f => ({ ...f, contract_id: c.id, client_id: c.client_id, invoice_value: c.contract_value }))
    setShowMonthModal(true)
  }

  // Base do gross-up: por projeto é a soma das parcelas; nos demais, o valor do contrato.
  function taxBase() {
    return form.billing_type === 'por_projeto'
      ? installments.reduce((s, it) => s + (parseFloat(it.value) || 0), 0)
      : parseFloat(form.contract_value) || 0
  }

  function onTaxPercentChange(v) {
    const base = taxBase()
    const percent = parseFloat(v)
    let nf = ''
    if (base > 0 && !isNaN(percent) && percent < 100) {
      nf = (base / (1 - percent / 100)).toFixed(2)
    }
    setForm(f => ({ ...f, tax_client_percent: v, tax_client_nf: nf }))
  }

  function onTaxNfChange(v) {
    const base = taxBase()
    const nf = parseFloat(v)
    let percent = ''
    if (!isNaN(nf) && nf > 0) {
      percent = ((nf - base) / nf * 100).toFixed(2)
    }
    setForm(f => ({ ...f, tax_client_nf: v, tax_client_percent: percent }))
  }

  const fmt = (v) => v != null ? `R$ ${parseFloat(v).toFixed(2).replace('.', ',')}` : '-'
  const isProjeto = form.billing_type === 'por_projeto'
  const regraSelecionada = clientRules.find(r => String(r.id) === String(form.financial_rule_id)) || null
  // Contrato por hora/dia é faturado pela Agenda, que lê tudo da regra: os campos de
  // valor ficam somente leitura. Nos fixos/projeto o contrato é a fonte e só avisamos
  // quando ele diverge da regra. Ver lib/contract-rule.js.
  const modoAgenda = !!regraSelecionada && faturaPelaAgenda(form)
  const diverge = !modoAgenda ? divergenciasDaRegra(form, regraSelecionada) : {}
  const avisoRegra = (campo) => diverge[campo]
    ? <p className="text-amber-700 dark:text-amber-400 text-xs">Diferente da regra (regra: {diverge[campo]})</p>
    : null

  // Escolher a regra (no contrato novo ou trocando na edição) preenche o contrato com ela.
  function onSelectRule(id) {
    const r = clientRules.find(x => String(x.id) === String(id))
    setForm(f => {
      if (!r) return { ...f, financial_rule_id: id }
      const novo = { ...f, financial_rule_id: id, ...camposDaRegra(r, f) }
      const base = parseFloat(novo.contract_value) || 0
      const pct = parseFloat(novo.tax_client_percent) || 0
      novo.tax_client_nf = base > 0 && pct > 0 && pct < 100 ? (base / (1 - pct / 100)).toFixed(2) : ''
      return novo
    })
  }
  const installmentsTotal = installments.reduce((s, it) => s + (parseFloat(it.value) || 0), 0)
  const valuePlaceholder = form.billing_type === 'hora' ? 'Valor por hora (R$)' : form.billing_type === 'dia' ? 'Valor por dia (R$)' : form.billing_type === 'avulso' ? 'Valor padrão por mês, líquido (R$)' : 'Valor do contrato líquido (R$)'
  const victorPlaceholder = form.billing_type === 'hora' ? 'Valor fixo Victor por hora (R$)' : form.billing_type === 'dia' ? 'Valor fixo Victor por dia (R$)' : 'Valor fixo Victor (R$)'
  const BILLING_BADGE = {
    mensal: { label: 'Mensal', cls: 'bg-surface-3 text-text-3' },
    hora: { label: 'Por hora', cls: 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-400' },
    dia: { label: 'Por dia', cls: 'bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400' },
    por_projeto: { label: 'Por projeto', cls: 'bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-400' },
    avulso: { label: 'Avulso', cls: 'bg-teal-100 dark:bg-teal-500/20 text-teal-700 dark:text-teal-300' },
  }
  const DESLOC_LABEL = {
    nao_cobrado: 'Não cobrado ao cliente',
    hora: 'Cobrado por hora',
    hora_despesas: 'Cobrado por hora + despesas',
  }
  const totalVictor = contractMonths.reduce((s, m) => s + (parseFloat(m.victor_share) || 0), 0)
  const totalFab = contractMonths.reduce((s, m) => s + (parseFloat(m.fabricio_share) || 0), 0)

  return (
    <div className="p-8">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h2 className="text-2xl font-bold text-text">Contratos</h2>
          <p className="text-muted text-sm mt-1">{activeCompany.name}</p>
        </div>
        <button onClick={openNew} className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-sm font-medium">+ Novo contrato</button>
      </div>

      {/* Contratos ativos */}
      <h3 className="text-muted text-xs uppercase tracking-wider mb-3">Contratos ativos</h3>
      <div className="space-y-3 mb-8">
        {contracts.filter(c => c.is_active).map(c => (
          <div key={c.id} className="bg-surface shadow-sm dark:shadow-none border border-border rounded-xl p-4">
            <div className="flex items-start justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <p className="text-text font-semibold">{c.name}</p>
                  <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${(BILLING_BADGE[c.billing_type] || BILLING_BADGE.mensal).cls}`}>{(BILLING_BADGE[c.billing_type] || BILLING_BADGE.mensal).label}</span>
                </div>
                <p className="text-indigo-700 dark:text-indigo-400 text-sm">{c.client_name}</p>
                {c.billing_type === 'avulso' && (
                  <div className="mt-1 text-xs text-teal-700 dark:text-teal-300">
                    {resumoDoAvulso(c.schedule, fmt).map(l => <p key={l}>{l}</p>)}
                    {!(c.schedule || []).length && <p className="text-amber-700 dark:text-amber-400">Nenhum mês marcado — nada a faturar.</p>}
                  </div>
                )}
                <div className="flex gap-4 mt-2 text-xs text-muted">
                  <span>Contrato: <span className="text-text">{fmt(c.contract_value)}</span></span>
                  {c.billing_type === 'por_projeto'
                    ? <span>Divisão: <span className="text-amber-700 dark:text-amber-400">{SPLIT_MODE_LABEL[c.projeto_split_mode] || SPLIT_MODE_LABEL.direct_split}</span></span>
                    : <span>Victor fixo: <span className="text-blue-700 dark:text-blue-400">{fmt(c.victor_fixed)}</span></span>}
                  <span>Restante: <span className="text-green-700 dark:text-green-400">{c.remainder_victor_pct}% V / {c.remainder_fabricio_pct}% F</span></span>
                  {c.has_tax && (c.tax_percentage != null && c.tax_percentage !== ''
                    ? <span>Imposto: <span className="text-red-700 dark:text-red-400">{c.tax_percentage}%</span></span>
                    : <span className="text-amber-700 dark:text-amber-400">Imposto: % não informado</span>)}
                  {fimDoContrato(c) && <span>Vigência até: <span className="text-text">{rotuloMes(fimDoContrato(c).y, fimDoContrato(c).m)}</span></span>}
                  {c.require_nf === false && <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-300 dark:border-amber-500/30">Sem NF — fora da apuração</span>}
                  {c.invoice_client_name && <span className="px-1.5 py-0.5 rounded bg-yellow-100 dark:bg-yellow-500/15 text-yellow-700 dark:text-yellow-300 border border-yellow-300 dark:border-yellow-500/30">NF para: {c.invoice_client_name}</span>}
                  <span>Deslocamento: <span className="text-text-3">{DESLOC_LABEL[c.deslocamento_tipo] || DESLOC_LABEL.nao_cobrado}{(c.deslocamento_tipo === 'hora' || c.deslocamento_tipo === 'hora_despesas') && parseFloat(c.deslocamento_valor_hora) > 0 ? ` (${fmt(c.deslocamento_valor_hora)}/h)` : ''}</span></span>
                </div>
                {parseFloat(c.tax_client_percent) > 0 && (() => {
                  const base = parseFloat(c.contract_value) || 0
                  const tax = parseFloat(c.tax_client_percent) || 0
                  if (c.billing_type === 'hora') {
                    const imposto = base * tax / 100
                    return (
                      <div className="flex gap-4 mt-1 text-xs text-muted">
                        <span>Valor hora bruto: <span className="text-text">{fmt(base)}</span></span>
                        <span>Imposto estimado/hora: <span className="text-red-700 dark:text-red-400">{fmt(imposto)}</span></span>
                        <span>Valor hora líquido: <span className="text-green-700 dark:text-green-400">{fmt(base - imposto)}</span></span>
                      </div>
                    )
                  }
                  const nf = base / (1 - tax / 100)
                  return (
                    <div className="flex gap-4 mt-1 text-xs text-muted">
                      <span>Base: <span className="text-text">{fmt(base)}</span></span>
                      <span>NF estimada: <span className="text-text">{fmt(nf)}</span></span>
                      <span>Imposto estimado: <span className="text-red-700 dark:text-red-400">{fmt(nf - base)}</span></span>
                    </div>
                  )
                })()}
              </div>
              <div className="flex gap-2">
                <button onClick={() => openMonth(c)} className="px-3 py-1 bg-green-700 hover:bg-green-600 text-white rounded-lg text-xs">+ Mês</button>
                <button onClick={() => openEdit(c)} className="px-3 py-1 bg-surface-3 hover:bg-surface-4 text-text rounded-lg text-xs">Editar</button>
                <button onClick={() => deleteContract(c.id)} className="text-faint hover:text-red-700 dark:hover:text-red-400 text-xs">Excluir</button>
              </div>
            </div>
          </div>
        ))}
        {contracts.filter(c => c.is_active).length === 0 && (
          <div className="text-center py-8 text-faint"><p>Nenhum contrato ativo.</p></div>
        )}
      </div>

      {/* Contratos encerrados: histórico preservado; recolhido por padrão. */}
      {contracts.some(contratoEncerrado) && (
        <div className="mb-8">
          <button onClick={() => setMostrarEncerrados(v => !v)} className="text-muted text-xs uppercase tracking-wider mb-3 hover:text-text">
            {mostrarEncerrados ? '▾' : '▸'} Contratos encerrados ({contracts.filter(contratoEncerrado).length})
          </button>
          {mostrarEncerrados && (
            <div className="space-y-2">
              {contracts.filter(contratoEncerrado).map(c => {
                const fim = fimDoContrato(c)
                return (
                  <div key={c.id} className="bg-surface shadow-sm dark:shadow-none border border-border rounded-xl p-4 opacity-80">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-text-3 font-semibold">{c.name}</p>
                          <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${(BILLING_BADGE[c.billing_type] || BILLING_BADGE.mensal).cls}`}>{(BILLING_BADGE[c.billing_type] || BILLING_BADGE.mensal).label}</span>
                          <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-surface-3 text-muted" title={c.ended_at ? `Encerrado no sistema em ${new Date(c.ended_at).toLocaleDateString('pt-BR')}` : undefined}>
                            Encerrado em {rotuloMes(fim.y, fim.m)}
                          </span>
                        </div>
                        <p className="text-indigo-700 dark:text-indigo-400 text-sm">{c.client_name}</p>
                        {c.end_reason && <p className="text-subtle text-xs mt-1">Motivo: {c.end_reason}</p>}
                      </div>
                      <button onClick={() => reativarContrato(c)} className="px-3 py-1 bg-surface-3 hover:bg-surface-4 text-text rounded-lg text-xs shrink-0">Reativar</button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Lançamentos mensais */}
      <div className="flex items-center gap-4 mb-4">
        <h3 className="text-muted text-xs uppercase tracking-wider">Lançamentos mensais</h3>
        <input type="number" value={filterYear} onChange={e=>setFilterYear(e.target.value)} className="w-20 bg-surface-2 border border-border-strong rounded-lg px-2 py-1 text-text text-xs focus:outline-none"/>
      </div>

      <div className="grid grid-cols-2 gap-4 mb-4">
        <div className="bg-surface shadow-sm dark:shadow-none border border-border rounded-xl p-4">
          <p className="text-muted text-xs mb-1">Victor {filterYear}</p>
          <p className="text-blue-700 dark:text-blue-400 text-xl font-bold">{fmt(totalVictor)}</p>
        </div>
        <div className="bg-surface shadow-sm dark:shadow-none border border-border rounded-xl p-4">
          <p className="text-muted text-xs mb-1">Fabrício {filterYear}</p>
          <p className="text-purple-700 dark:text-purple-400 text-xl font-bold">{fmt(totalFab)}</p>
        </div>
      </div>

      <div className="space-y-3">
        {contractMonths.map(m => (
          <div key={m.id} className="bg-surface shadow-sm dark:shadow-none border border-border rounded-xl p-4 flex items-center justify-between">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="px-2 py-0.5 bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-400 text-xs rounded-full">{m.client_name}</span>
                <span className="text-muted text-xs">{months[m.month - 1]}/{m.year}</span>
              </div>
              <p className="text-text text-sm">{m.contract_name}</p>
              <div className="flex gap-4 mt-1 text-xs">
                <span className="text-subtle">NF: <span className="text-text-3">{fmt(m.invoice_value)}</span></span>
                <span className="text-subtle">Líq: <span className="text-text-3">{fmt(m.net_value)}</span></span>
                <span className="text-subtle">Victor: <span className="text-blue-700 dark:text-blue-400">{fmt(m.victor_share)}</span></span>
                <span className="text-subtle">Fab: <span className="text-purple-700 dark:text-purple-400">{fmt(m.fabricio_share)}</span></span>
              </div>
            </div>
            <button onClick={() => deleteMonth(m.id)} className="text-faint hover:text-red-700 dark:hover:text-red-400 text-xs">Excluir</button>
          </div>
        ))}
      </div>

      {/* Modal contrato */}
      {showModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-surface shadow-sm dark:shadow-none border border-border rounded-2xl p-6 w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <h3 className="text-lg font-bold text-text mb-4">{editContract ? 'Editar contrato' : 'Novo contrato'}</h3>
            <div className="space-y-3">
              {!editContract && (
                <select value={form.client_id} onChange={e=>{ const v = e.target.value; setForm(f=>({...f,client_id:v,financial_rule_id:''})); loadRulesForClient(v) }} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500">
                  <option value="">Selecione o cliente</option>
                  {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              )}
              <div className="flex flex-col gap-1">
                <label className="text-xs text-muted font-medium">Regra Financeira</label>
                <select value={form.financial_rule_id} onChange={e=>onSelectRule(e.target.value)} disabled={!form.client_id || rulesLoading || clientRules.length === 0} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500 disabled:opacity-50">
                  <option value="">{rulesLoading ? 'Carregando regras...' : 'Selecione a regra financeira'}</option>
                  {clientRules.map(r => (
                    <option key={r.id} value={r.id}>
                      {rotuloDaRegra(r)}
                    </option>
                  ))}
                </select>
                {form.client_id && !rulesLoading && clientRules.length === 0 && (
                  <p className="text-amber-700 dark:text-amber-400 text-xs">Este cliente não possui regra financeira. Cadastre uma antes de criar o contrato.</p>
                )}
              </div>

              {/* Tomador da NFS-e. Só o destinatário do documento fiscal muda: o
                  serviço continua sendo do cliente do contrato, e com ele o rateio
                  Victor/Fabrício, a regra financeira, o recebível e a apuração. */}
              <div className="bg-surface-2/50 rounded-xl p-3 space-y-2">
                <p className="text-muted text-xs font-medium uppercase tracking-wider">Tomador da NFS-e</p>
                <p className="text-text-3 text-sm">A nota fiscal será emitida para o cliente do contrato?</p>
                <div className="flex gap-4">
                  <label className="flex items-center gap-2 text-text-3 text-sm cursor-pointer">
                    <input type="radio" name="tomador_nfse" checked={!tomadorOutro}
                      onChange={()=>{ setTomadorOutro(false); setForm(f=>({...f, invoice_client_id: ''})) }} className="accent-blue-500"/>
                    Sim (usar o cliente do contrato)
                  </label>
                  <label className="flex items-center gap-2 text-text-3 text-sm cursor-pointer">
                    <input type="radio" name="tomador_nfse" checked={tomadorOutro}
                      onChange={()=>setTomadorOutro(true)} className="accent-blue-500"/>
                    Não (emitir para outro)
                  </label>
                </div>
                {tomadorOutro && (() => {
                  const outros = clients.filter(c => String(c.id) !== String(form.client_id))
                  const alvo = outros.find(c => String(c.id) === String(form.invoice_client_id))
                  return (
                    <div className="flex flex-col gap-1">
                      <select value={form.invoice_client_id} onChange={e=>setForm(f=>({...f, invoice_client_id: e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500">
                        <option value="">Selecione o cliente para emissão da NFS-e</option>
                        {outros.map(c => (
                          <option key={c.id} value={c.id}>{c.name}{c.cpf_cnpj ? ` — ${c.cpf_cnpj}` : ' — sem CNPJ'}</option>
                        ))}
                      </select>
                      {alvo && !alvo.cpf_cnpj && (
                        <p className="text-amber-700 dark:text-amber-400 text-xs">Este cliente está sem CNPJ e sem endereço fiscal — a emissão será recusada até o cadastro ser completado em Clientes.</p>
                      )}
                      <p className="text-subtle text-[11px]">
                        A nota sai no CNPJ deste cliente. O rateio Victor/Fabrício, o recebível e a apuração continuam no cliente do contrato.
                      </p>
                    </div>
                  )
                })()}
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-xs text-muted font-medium">Nome do contrato</label>
                <input placeholder="Nome do contrato (ex: Stelldeck Renovação Mensal)" value={form.name} onChange={e=>setForm(f=>({...f,name:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500"/>
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-xs text-muted font-medium">CNPJ (para emissão de NF)</label>
                <input placeholder="Ex: 12.345.678/0001-90 ou alfanumérico" value={form.cnpj} onChange={e=>setForm(f=>({...f,cnpj:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500"/>
              </div>
              <select value={form.billing_type} onChange={e=>setForm(f=>({...f,billing_type:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500">
                <option value="mensal">Mensal (valor fixo por mês)</option>
                <option value="hora">Por hora</option>
                <option value="dia">Por dia</option>
                <option value="por_projeto">Por projeto (parcelas)</option>
                <option value="avulso">Avulso (meses escolhidos)</option>
                {form.billing_type === 'contract' && <option value="contract">Contrato fixo</option>}
              </select>
              {avisoRegra('billing_type')}

              <div className="bg-surface-2/50 rounded-xl p-3 space-y-2">
                <p className="text-muted text-xs font-medium uppercase tracking-wider">Deslocamento</p>
                <select value={form.deslocamento_tipo} onChange={e=>setForm(f=>({...f,deslocamento_tipo:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500">
                  <option value="nao_cobrado">Não cobrado ao cliente</option>
                  <option value="hora">Cobrado por hora</option>
                  <option value="hora_despesas">Cobrado por hora + despesas (pedágio/combustível/almoço)</option>
                </select>
                {form.deslocamento_tipo !== 'nao_cobrado' && (
                  <div className="flex flex-col gap-1">
                    <label className="text-xs text-muted font-medium">Horas de deslocamento</label>
                    <input placeholder="0" type="number" step="0.5" value={form.displacement_hours} onChange={e=>setForm(f=>({...f,displacement_hours:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500"/>
                  </div>
                )}
                {form.deslocamento_tipo !== 'nao_cobrado' && (
                  <div className="flex flex-col gap-1">
                    <label className="text-xs text-muted font-medium">Valor hora deslocamento (R$)</label>
                    <input placeholder="Vazio usa o valor/hora do contrato" type="number" value={form.deslocamento_valor_hora} onChange={e=>setForm(f=>({...f,deslocamento_valor_hora:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500"/>
                  </div>
                )}
              </div>
              {modoAgenda && (() => {
                const { tipo, unitario, victor_fixo } = valoresDaRegra(regraSelecionada)
                const un = tipo === 'diaria' ? 'por diária' : tipo === 'projeto' ? 'mensal' : 'por hora'
                const pct = regraSelecionada.has_tax ? (parseFloat(regraSelecionada.tax_percentage) || 0) : 0
                const liquido = tipo !== 'hora' && regraSelecionada.is_net_value
                const nfManual = nfOverride(regraSelecionada)
                const linha = (rotulo, valor) => (
                  <div className="flex justify-between text-sm"><span className="text-muted">{rotulo}</span><span className="text-text">{valor}</span></div>
                )
                return (
                  <div className="bg-surface-2/50 rounded-xl p-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <p className="text-muted text-xs font-medium uppercase tracking-wider">Valores da regra financeira</p>
                      <Link to="/financial-rules" className="text-xs text-blue-700 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300">Editar na regra financeira</Link>
                    </div>
                    {linha(`Valor ${un}${liquido ? ' (líquido)' : ''}`, brl(unitario))}
                    {linha(`Victor fixo ${un}`, brl(victor_fixo))}
                    {linha('Split Victor / Fabrício', `${parseFloat(regraSelecionada.remainder_victor_pct)}% / ${parseFloat(regraSelecionada.remainder_fabricio_pct)}%`)}
                    {linha('Imposto', regraSelecionada.has_tax ? `${pct}%${liquido ? ' por fora' : ' (sai do bruto)'}` : 'sem imposto')}
                    {liquido && linha(`NF ${un}`, nfManual != null ? `${brl(nfManual)} (manual)` : brl(nfAutomatica(unitario, pct)))}
                    <p className="text-subtle text-[11px] pt-1">Contrato {tipoDaRegra(regraSelecionada) === 'hora' ? 'por hora' : 'por dia'} é faturado pela Agenda, que calcula tudo pela regra. Aqui só o deslocamento, o tomador e a NF são do contrato.</p>
                  </div>
                )
              })()}
              {!isProjeto && !modoAgenda && (
                <>
                  <div className="flex flex-col gap-1">
                    <label className="text-xs text-muted font-medium">{form.billing_type === 'avulso' ? 'Valor do contrato líquido (padrão dos meses sem valor próprio)' : 'Valor do contrato líquido'}</label>
                    <input placeholder={valuePlaceholder} type="number" value={form.contract_value} onChange={e=>setForm(f=>({...f,contract_value:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500"/>
                    {avisoRegra('contract_value')}
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-xs text-muted font-medium">Valor fixo Victor</label>
                    <input placeholder={victorPlaceholder} type="number" value={form.victor_fixed} onChange={e=>setForm(f=>({...f,victor_fixed:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500"/>
                    {avisoRegra('victor_fixed')}
                  </div>
                </>
              )}

              {form.billing_type === 'avulso' && (
                <div className="bg-surface-2/50 rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-muted text-xs font-medium uppercase tracking-wider">Meses a cobrar</p>
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => setScheduleYear(y => y - 1)} className="px-2 py-0.5 rounded bg-surface-3 hover:bg-surface-4 text-text text-xs">‹</button>
                      <span className="text-text text-sm font-medium w-12 text-center">{scheduleYear}</span>
                      <button type="button" onClick={() => setScheduleYear(y => y + 1)} className="px-2 py-0.5 rounded bg-surface-3 hover:bg-surface-4 text-text text-xs">›</button>
                    </div>
                  </div>
                  <div className="grid grid-cols-6 gap-1.5">
                    {months.map((nome, i) => {
                      const s = mesDoCalendario(scheduleYear, i + 1)
                      return (
                        <button key={i} type="button" onClick={() => toggleMesAvulso(i + 1)}
                          title={s?.faturado ? 'Mês já faturado — não pode ser desmarcado' : s ? 'Clique para desmarcar' : 'Clique para cobrar neste mês'}
                          className={`py-1 rounded-lg text-xs font-medium transition-colors ${s?.faturado ? 'bg-teal-700 text-white cursor-not-allowed' : s ? 'bg-teal-600 hover:bg-teal-500 text-white' : 'bg-surface-3 text-muted hover:bg-surface-4'}`}>
                          {s?.faturado ? '🔒 ' : ''}{nome}
                        </button>
                      )
                    })}
                  </div>
                  {schedule.filter(s => s.year === scheduleYear).sort((a, b) => a.month - b.month).map(s => (
                    <div key={s.month} className="flex items-center gap-2">
                      <span className="text-text-3 text-xs w-16 shrink-0">{months[s.month - 1]}/{s.year}</span>
                      <input type="number" step="0.01" value={s.amount} disabled={s.faturado}
                        placeholder={form.contract_value ? `${fmt(form.contract_value)} (contrato)` : 'Valor do mês (R$)'}
                        onChange={e => updateMesAvulso(s.month, { amount: e.target.value })}
                        className="w-36 bg-surface-2 border border-border-strong rounded-lg px-2 py-1 text-text text-xs placeholder-subtle focus:outline-none focus:border-blue-500 disabled:opacity-50"/>
                      <input value={s.notes} placeholder="Observação (opcional)"
                        onChange={e => updateMesAvulso(s.month, { notes: e.target.value })}
                        className="flex-1 min-w-0 bg-surface-2 border border-border-strong rounded-lg px-2 py-1 text-text text-xs placeholder-subtle focus:outline-none focus:border-blue-500"/>
                      {s.faturado && <span className="px-1.5 py-0.5 rounded bg-surface-3 text-muted text-[10px] shrink-0">faturado</span>}
                    </div>
                  ))}
                  <p className="text-subtle text-[11px]">
                    Só os meses marcados aparecem em "A faturar" (até o mês corrente). Valor vazio usa o valor do contrato; o split, o fixo do Victor e o imposto são os do contrato.
                  </p>
                </div>
              )}

              {isProjeto && (
                <>
                  <div className="bg-surface-2/50 rounded-xl p-3 space-y-2">
                    <p className="text-muted text-xs font-medium uppercase tracking-wider">Divisão do projeto</p>
                    <select value={form.projeto_split_mode} onChange={e=>setForm(f=>({...f,projeto_split_mode:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500">
                      <option value="direct_split">Split direto — divide o líquido por %V/%F</option>
                      <option value="percent_victor">% Victor primeiro, depois split do restante</option>
                      <option value="fixed_victor">Valor fixo Victor primeiro, depois split do restante</option>
                      <option value="expenses">Despesas 100% Victor, depois split do restante</option>
                    </select>
                    {form.projeto_split_mode === 'percent_victor' && (
                      <div className="flex flex-col gap-1">
                        <label className="text-xs text-muted font-medium">% Victor sobre o líquido (antes do split)</label>
                        <input placeholder="Ex: 30" type="number" step="0.01" value={form.projeto_victor_pct} onChange={e=>setForm(f=>({...f,projeto_victor_pct:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500"/>
                      </div>
                    )}
                    {form.projeto_split_mode === 'fixed_victor' && (
                      <div className="flex flex-col gap-1">
                        <label className="text-xs text-muted font-medium">Valor fixo Victor por parcela (R$)</label>
                        <input placeholder="Ex: 2000.00" type="number" step="0.01" value={form.projeto_victor_fixed} onChange={e=>setForm(f=>({...f,projeto_victor_fixed:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500"/>
                      </div>
                    )}
                    {form.projeto_split_mode === 'expenses' && (
                      <div className="flex flex-col gap-1">
                        <label className="text-xs text-muted font-medium">Despesas por parcela — reembolso 100% Victor (R$)</label>
                        <input placeholder="Ex: 500.00" type="number" step="0.01" value={form.projeto_expenses} onChange={e=>setForm(f=>({...f,projeto_expenses:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500"/>
                      </div>
                    )}
                    <p className="text-subtle text-xs">Imposto sempre primeiro. Depois sai a parte prioritária do Victor e só o restante é dividido por %V/%F.</p>
                  </div>

                  <div className="bg-surface-2/50 rounded-xl p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="text-muted text-xs font-medium uppercase tracking-wider">Parcelas</p>
                      <button type="button" onClick={addInstallment} className="px-2 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs">+ Adicionar parcela</button>
                    </div>
                    {installments.length === 0 ? (
                      <p className="text-subtle text-xs py-2">Nenhuma parcela. Adicione ao menos uma para salvar o contrato.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-subtle text-left">
                              <th className="pb-1 pr-2 font-medium w-8">Nº</th>
                              <th className="pb-1 pr-2 font-medium">Descrição</th>
                              <th className="pb-1 pr-2 font-medium w-24">Valor (R$)</th>
                              <th className="pb-1 pr-2 font-medium w-32">Vencimento</th>
                              <th className="pb-1 font-medium w-8"></th>
                            </tr>
                          </thead>
                          <tbody>
                            {installments.map((it, idx) => (
                              <tr key={it.id || it._key}>
                                <td className="py-1 pr-2 text-muted">{idx + 1}</td>
                                <td className="py-1 pr-2">
                                  <input placeholder="Ex: Entrada" value={it.description || ''} disabled={!!it.invoice_id} onChange={e=>updateInstallment(idx,{description:e.target.value})} className="w-full bg-surface-2 border border-border-strong rounded-lg px-2 py-1 text-text text-xs placeholder-faint focus:outline-none focus:border-blue-500 disabled:opacity-50"/>
                                </td>
                                <td className="py-1 pr-2">
                                  <input placeholder="0.00" type="number" step="0.01" value={it.value ?? ''} disabled={!!it.invoice_id} onChange={e=>updateInstallment(idx,{value:e.target.value})} className="w-full bg-surface-2 border border-border-strong rounded-lg px-2 py-1 text-text text-xs placeholder-faint focus:outline-none focus:border-blue-500 disabled:opacity-50"/>
                                </td>
                                <td className="py-1 pr-2">
                                  <input type="date" value={it.due_date ? String(it.due_date).slice(0,10) : ''} disabled={!!it.invoice_id} onChange={e=>updateInstallment(idx,{due_date:e.target.value})} className="w-full bg-surface-2 border border-border-strong rounded-lg px-2 py-1 text-text text-xs focus:outline-none focus:border-blue-500 disabled:opacity-50"/>
                                </td>
                                <td className="py-1 text-right">
                                  {it.invoice_id
                                    ? <span className="text-amber-700 dark:text-amber-400" title="Parcela faturada">🔒</span>
                                    : <button type="button" onClick={()=>removeInstallment(idx)} className="text-faint hover:text-red-700 dark:hover:text-red-400" title="Excluir parcela">🗑</button>}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-border-strong pt-2 text-xs">
                      <span className="text-muted">Valor do contrato (soma das parcelas)</span>
                      <span className="text-text font-semibold">{fmt(installmentsTotal)}</span>
                    </div>
                  </div>
                </>
              )}
              {!modoAgenda && <>
              <div className="flex gap-3">
                <div className="flex flex-col gap-1 flex-1">
                  <label className="text-xs text-muted font-medium">% Victor</label>
                  <input placeholder="% Victor restante" type="number" value={form.remainder_victor_pct} onChange={e=>setForm(f=>({...f,remainder_victor_pct:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500"/>
                </div>
                <div className="flex flex-col gap-1 flex-1">
                  <label className="text-xs text-muted font-medium">% Fabrício</label>
                  <input placeholder="% Fabrício restante" type="number" value={form.remainder_fabricio_pct} onChange={e=>setForm(f=>({...f,remainder_fabricio_pct:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500"/>
                </div>
              </div>
              {avisoRegra('split')}
              </>}
              <div className="bg-surface-2/50 rounded-xl p-3">
                <label className="flex items-center gap-2 text-text-3 text-sm cursor-pointer">
                  <input type="checkbox" checked={form.require_nf} onChange={e=>setForm(f=>({...f,require_nf:e.target.checked}))} className="rounded"/>
                  Requer NF?
                </label>
                <p className="text-subtle text-[11px] mt-1">
                  {form.require_nf
                    ? 'O faturamento deste contrato entra na apuração fiscal (DAS, INSS, Fator R e rateio por cliente).'
                    : 'Sem NF: fica FORA da apuração fiscal — não entra no DAS, no INSS, no Fator R nem no rateio. Continua faturando e aparecendo em A Receber.'}
                </p>
              </div>
              {!modoAgenda && <>
              <label className="flex items-center gap-2 text-text-3 text-sm cursor-pointer">
                <input type="checkbox" checked={form.has_tax} onChange={e=>setForm(f=>({...f,has_tax:e.target.checked}))} className="rounded"/>
                Tem imposto sobre a nota?
              </label>
              {avisoRegra('imposto')}
              {form.has_tax && <input placeholder="% imposto" type="number" value={form.tax_percentage} onChange={e=>setForm(f=>({...f,tax_percentage:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500"/>}
              {form.has_tax && (() => {
                const base = taxBase()
                const nf = parseFloat(form.tax_client_nf)
                const imposto = !isNaN(nf) ? nf - base : (parseFloat(form.tax_client_percent) > 0 && base > 0 && parseFloat(form.tax_client_percent) < 100 ? base / (1 - parseFloat(form.tax_client_percent) / 100) - base : 0)
                return (
                  <div className="bg-surface-2/50 rounded-xl p-3 space-y-2">
                    <p className="text-muted text-xs font-medium uppercase tracking-wider">Imposto cobrado do cliente</p>
                    <div className="flex gap-3">
                      <div className="flex flex-col gap-1 flex-1">
                        <label className="text-xs text-muted font-medium">% Imposto cobrado do cliente</label>
                        <input placeholder="Ex: 9.20" type="number" step="0.01" value={form.tax_client_percent} onChange={e=>onTaxPercentChange(e.target.value)} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500"/>
                      </div>
                      <div className="flex flex-col gap-1 flex-1">
                        <label className="text-xs text-muted font-medium">Valor NF (bruto)</label>
                        <input placeholder="Ex: 1762.12" type="number" step="0.01" value={form.tax_client_nf} onChange={e=>onTaxNfChange(e.target.value)} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500"/>
                      </div>
                    </div>
                    <p className="text-subtle text-xs">Ex: 9,20% → NF = base / (1 − 0,092)</p>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-muted">Imposto estimado:</span>
                      <span className="text-red-700 dark:text-red-400 font-medium">{fmt(imposto)}</span>
                    </div>
                    {!isNaN(nf) && nf < base && (
                      <p className="text-red-700 dark:text-red-400 text-xs">Valor NF menor que o valor base — verifique o imposto</p>
                    )}
                  </div>
                )
              })()}
              </>}
              {!(editContract && contratoEncerrado(editContract)) && (
                <div className="flex flex-col gap-1">
                  <label className="text-xs text-muted font-medium">Vigência — último mês cobrado</label>
                  <div className="flex gap-2">
                    <select value={form.end_month} onChange={e => { const v = e.target.value; setForm(f => ({ ...f, end_month: v, end_year: v ? (f.end_year || String(new Date().getFullYear())) : '' })) }} className="bg-surface-2 border border-border-strong rounded-lg px-2 py-1.5 text-text text-sm focus:outline-none focus:border-blue-500">
                      <option value="">Sem fim</option>
                      {months.map((m, i) => <option key={i} value={String(i + 1)}>{m}</option>)}
                    </select>
                    {form.end_month && <input type="number" value={form.end_year} onChange={e => setForm(f => ({ ...f, end_year: e.target.value }))} className="w-24 bg-surface-2 border border-border-strong rounded-lg px-2 py-1.5 text-text text-sm focus:outline-none focus:border-blue-500"/>}
                  </div>
                  <p className="text-subtle text-[11px]">Gravado pelo <b>Salvar</b>; o contrato continua ativo. O mensal aparece em "A faturar" em todo mês até aqui (Sem fim = todos os meses seguintes).{editContract?.ultima_fatura ? ` Não pode ser antes da última fatura (${rotuloMes(Math.floor(editContract.ultima_fatura / 100), editContract.ultima_fatura % 100)}).` : ''}</p>
                </div>
              )}
              <div className="flex flex-col gap-1">
                <label className="text-xs text-muted font-medium">Observações</label>
                <textarea placeholder="Observações" value={form.notes} onChange={e=>setForm(f=>({...f,notes:e.target.value}))} rows={2} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500 resize-none"/>
              </div>
            </div>
            {editContract && !contratoEncerrado(editContract) && (
              <div className="mt-5 border-t border-border pt-4 space-y-2">
                <p className="text-muted text-xs font-medium uppercase tracking-wider">Encerrar contrato</p>
                <p className="text-subtle text-[11px]">Encerrar DESATIVA o contrato agora, usando como último mês cobrado a vigência acima{form.end_month && form.end_year ? ` (${rotuloMes(Number(form.end_year), Number(form.end_month))})` : ' (sem vigência: a última fatura, ou o mês anterior)'}. Nada é apagado: faturas e OS ficam. Para só limitar a vigência e continuar ativo, use o campo acima e clique em Salvar.</p>
                <div className="flex items-end gap-2">
                  <input placeholder="Motivo (opcional)" value={fimForm.reason} onChange={e => setFimForm(f => ({ ...f, reason: e.target.value }))} className="flex-1 min-w-0 bg-surface-2 border border-border-strong rounded-lg px-3 py-1.5 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500"/>
                  <button type="button" onClick={encerrarContrato} disabled={encerrando} className="px-3 py-1.5 bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white rounded-lg text-sm font-medium shrink-0">{encerrando ? 'Encerrando...' : 'Encerrar'}</button>
                </div>
                {editContract.ultima_fatura && (
                  <p className="text-subtle text-[11px]">Última fatura deste contrato: {rotuloMes(Math.floor(editContract.ultima_fatura / 100), editContract.ultima_fatura % 100)} — o fim não pode ser anterior a ela.</p>
                )}
              </div>
            )}
            {erroContrato && (
              <p className="mt-3 text-red-700 dark:text-red-400 text-xs bg-red-50 dark:bg-red-500/10 border border-red-300 dark:border-red-500/30 rounded-lg px-3 py-2">{erroContrato}</p>
            )}
            <div className="flex gap-3 mt-5">
              <button onClick={()=>{setShowModal(false);setEditContract(null);setErroContrato('')}} className="flex-1 py-2 bg-surface-2 hover:bg-surface-3 text-text-3 rounded-lg text-sm">Cancelar</button>
              <button onClick={saveContract} disabled={!form.financial_rule_id || savingContract || (isProjeto && installments.length === 0)} className="flex-1 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-lg text-sm font-medium">{savingContract ? 'Salvando...' : 'Salvar'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal lançamento mensal */}
      {showMonthModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-surface shadow-sm dark:shadow-none border border-border rounded-2xl p-6 w-full max-w-md">
            <h3 className="text-lg font-bold text-text mb-1">Lançar mês</h3>
            <p className="text-indigo-700 dark:text-indigo-400 text-sm mb-4">{selectedContract?.name}</p>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <select value={monthForm.month} onChange={e=>setMonthForm(f=>({...f,month:parseInt(e.target.value)}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500">
                  {months.map((m,i) => <option key={i} value={i+1}>{m}</option>)}
                </select>
                <input type="number" value={monthForm.year} onChange={e=>setMonthForm(f=>({...f,year:parseInt(e.target.value)}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm focus:outline-none focus:border-blue-500"/>
              </div>
              <input placeholder="Valor da nota fiscal (R$)" type="number" value={monthForm.invoice_value} onChange={e=>setMonthForm(f=>({...f,invoice_value:e.target.value}))} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500"/>
              <textarea placeholder="Observações" value={monthForm.notes} onChange={e=>setMonthForm(f=>({...f,notes:e.target.value}))} rows={2} className="w-full bg-surface-2 border border-border-strong rounded-lg px-3 py-2 text-text text-sm placeholder-subtle focus:outline-none focus:border-blue-500 resize-none"/>
            </div>
            <div className="flex gap-3 mt-5">
              <button onClick={()=>setShowMonthModal(false)} className="flex-1 py-2 bg-surface-2 hover:bg-surface-3 text-text-3 rounded-lg text-sm">Cancelar</button>
              <button onClick={saveMonth} className="flex-1 py-2 bg-green-600 hover:bg-green-500 text-white rounded-lg text-sm font-medium">Lançar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
