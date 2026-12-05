// Roda com: node lib/proc-progress.test.js   (puro, não toca o banco)
import { progressoDoProjeto, colunasDoCliente, chaveCheck, estadoDe } from './proc-progress.js'

let falhas = 0
const ok = (cond, msg) => {
  console.log(`  ${cond ? '✅' : '❌'} ${msg}`)
  if (!cond) falhas++
}

// Cliente 1 sem subclientes; cliente 2 com subclientes 10 e 11. Duas etapas.
const clients = [{ id: 1, units: [] }, { id: 2, units: [{ id: 10 }, { id: 11 }] }]
const stages = [{ id: 100 }, { id: 200 }]
const checks = [
  { stage_id: 100, client_id: 1, unit_id: null, concluido: true },
  { stage_id: 100, client_id: 2, unit_id: 10, concluido: true },
  { stage_id: 100, client_id: 2, unit_id: 11, concluido: true },
  { stage_id: 200, client_id: 2, unit_id: 10, concluido: true },
  { stage_id: 200, client_id: 2, unit_id: 11, concluido: false },
  // órfão: check no nível do cliente 2, que tem subclientes → não conta
  { stage_id: 200, client_id: 2, unit_id: null, concluido: true },
  // órfão: subcliente fora do projeto → não conta
  { stage_id: 200, client_id: 2, unit_id: 99, concluido: true },
]

console.log('\nproc-progress')
ok(colunasDoCliente(clients[0]).length === 1 && colunasDoCliente(clients[0])[0].unit_id === null, 'cliente sem subclientes = 1 coluna, unit_id null')
ok(colunasDoCliente(clients[1]).length === 2, 'cliente com 2 subclientes = 2 colunas')
ok(chaveCheck(1, 2, null) === chaveCheck(1, 2, 0), 'unit null e 0 têm a mesma chave')

const p = progressoDoProjeto({ clients, stages, checks })
ok(p.unidades === 3, 'unidades = 1 cliente + 2 subclientes')
ok(p.total === 6 && p.concluidos === 4, `geral 4/6 (veio ${p.concluidos}/${p.total})`)
ok(p.etapa(100).pct === 100, 'etapa 100 completa')
ok(p.etapa(200).concluidos === 1 && p.etapa(200).total === 3, 'etapa 200: 1/3 (órfãos ignorados)')
ok(p.clienteNaEtapa(100, 2).pct === 100, 'cliente 2 calculado ✓ na etapa 100')
ok(p.clienteNaEtapa(200, 2).concluidos === 1 && p.clienteNaEtapa(200, 2).total === 2, 'cliente 2 na etapa 200: 1/2')
ok(p.cliente(2).concluidos === 3 && p.cliente(2).total === 4, 'cliente 2: 3/4')
ok(p.cliente(1).pct === 50, 'cliente 1: 50%')
ok(p.coluna(2, 10).pct === 100 && p.coluna(2, 11).pct === 50, 'subcliente 10 = 100%, 11 = 50%')
ok(progressoDoProjeto({ clients: [], stages, checks }).pct === 0, 'sem clientes: 0%, sem divisão por zero')

ok(estadoDe({ concluidos: 0, total: 3 }) === 'pendente', 'estado: nenhum → pendente')
ok(estadoDe({ concluidos: 2, total: 3 }) === 'parcial', 'estado: alguns → parcial')
ok(estadoDe({ concluidos: 3, total: 3 }) === 'concluido', 'estado: todos → concluído')
ok(estadoDe({ concluidos: 0, total: 0 }) === 'pendente', 'estado: sem colunas → pendente')
ok(estadoDe(p.clienteNaEtapa(200, 2)) === 'parcial', 'cliente 2 na etapa 200 → parcial')

console.log(falhas ? `\n❌ ${falhas} falha(s)` : '\n✅ tudo ok')
process.exit(falhas ? 1 : 0)
