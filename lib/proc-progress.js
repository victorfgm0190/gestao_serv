// Gestão de Processos — progresso de um projeto. Função pura, dono único dos
// percentuais: usada pelo GET list-projects (api/processes.js) e pela matriz
// (src/pages/Processes.jsx).
//
// Unidade de contagem: cada SUBCLIENTE vinculado ao projeto conta 1; cliente sem
// subclientes no projeto conta 1 (check no nível do cliente, unit_id null).
// Check de cliente COM subclientes não existe: é calculado (todos os subclientes).
//
// Entrada:
//   clients: [{ id, units: [{ id }] }]   — units = subclientes vinculados ao projeto
//   stages:  [{ id }]
//   checks:  [{ stage_id, client_id, unit_id, concluido }]
// Checks "órfãos" (de cliente/subcliente que já não está no projeto, ou no nível do
// cliente quando ele tem subclientes) simplesmente não contam.

export const chaveCheck = (stageId, clientId, unitId) => `${stageId}:${clientId}:${unitId || 0}`

/** Colunas de check de um cliente: uma por subcliente, ou o próprio cliente. */
export function colunasDoCliente(c) {
  const units = c.units || []
  return units.length
    ? units.map((u) => ({ client_id: c.id, unit_id: u.id }))
    : [{ client_id: c.id, unit_id: null }]
}

const fracao = (concluidos, total) => ({ concluidos, total, pct: total ? (concluidos / total) * 100 : 0 })

export function progressoDoProjeto({ clients = [], stages = [], checks = [] }) {
  const feitos = new Set(
    checks.filter((c) => c.concluido).map((c) => chaveCheck(c.stage_id, c.client_id, c.unit_id)),
  )
  const feito = (stageId, clientId, unitId) => feitos.has(chaveCheck(stageId, clientId, unitId))
  const colunas = clients.flatMap(colunasDoCliente)
  const porCliente = new Map(clients.map((c) => [c.id, colunasDoCliente(c)]))
  const conta = (cols, sts) =>
    sts.reduce((acc, s) => acc + cols.filter((col) => feito(s.id, col.client_id, col.unit_id)).length, 0)

  const concluidos = conta(colunas, stages)
  const total = colunas.length * stages.length

  return {
    feito,
    unidades: colunas.length,
    ...fracao(concluidos, total),
    /** Etapa: todas as colunas do projeto nessa etapa. */
    etapa: (stageId) => fracao(conta(colunas, [{ id: stageId }]), colunas.length),
    /** Cliente (todas as suas colunas) em todas as etapas. */
    cliente: (clientId) => {
      const cols = porCliente.get(clientId) || []
      return fracao(conta(cols, stages), cols.length * stages.length)
    },
    /** Cliente numa etapa só — o "check calculado" de quem tem subclientes. */
    clienteNaEtapa: (stageId, clientId) => {
      const cols = porCliente.get(clientId) || []
      return fracao(conta(cols, [{ id: stageId }]), cols.length)
    },
    /** Uma coluna (subcliente, ou cliente sem subclientes) em todas as etapas. */
    coluna: (clientId, unitId) =>
      fracao(conta([{ client_id: clientId, unit_id: unitId || null }], stages), stages.length),
  }
}

/** Estado visual de uma fração: nenhum concluído → pendente; todos → concluido; senão parcial. */
export function estadoDe({ concluidos, total }) {
  if (total > 0 && concluidos >= total) return 'concluido'
  return concluidos > 0 ? 'parcial' : 'pendente'
}
