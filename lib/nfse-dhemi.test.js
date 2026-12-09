// Roda com: node lib/nfse-dhemi.test.js
//
// Teste PURO (sem banco, sem rede) do instante da emissão da DPS:
// dhEmi = agora − margem (anti-E0008) e dCompet = a DATA desse mesmo instante
// (sem E0015 perto da meia-noite).
import {
  instanteEmissaoDPS, DPS_DHEMI_MARGEM_SEG, dataHoraISO, dataISO,
} from './nfse-xml-builder.js'

let falhas = 0
const ok = (cond, msg) => {
  console.log(`${cond ? '✅' : '❌'} ${msg}`)
  if (!cond) falhas++
}

// Instantes dados em BRT (-03:00), como o usuário os lê no relógio.
const casos = [
  { agora: '2026-12-09T08:15:39-03:00', dhEmi: '2026-12-09T08:13:39-03:00', dCompet: '2026-12-09',
    nome: '09/12 08:15:39 BRT (caso da DPS 70)' },
  { agora: '2026-12-10T00:01:00-03:00', dhEmi: '2026-12-09T23:59:00-03:00', dCompet: '2026-12-09',
    nome: '10/12 00:01:00 BRT — margem atravessa a meia-noite' },
  { agora: '2026-12-09T22:30:00-03:00', dhEmi: '2026-12-09T22:28:00-03:00', dCompet: '2026-12-09',
    nome: '09/12 22:30 BRT (já é 10/12 em UTC)' },
]

console.log(`margem padrão = ${DPS_DHEMI_MARGEM_SEG}s`)
ok(DPS_DHEMI_MARGEM_SEG === 120, 'margem padrão é 120 s (sem NFSE_DHEMI_MARGEM_SEG)')

for (const c of casos) {
  console.log(`\n🧪 ${c.nome}`)
  const inst = instanteEmissaoDPS(new Date(c.agora))
  const dhEmi = dataHoraISO(inst)
  const dCompet = dataISO(inst)
  ok(dhEmi === c.dhEmi, `dhEmi = ${dhEmi} (esperado ${c.dhEmi})`)
  ok(dCompet === c.dCompet, `dCompet = ${dCompet} (esperado ${c.dCompet})`)
  ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}-03:00$/.test(dhEmi), 'formato AAAA-MM-DDThh:mm:ss-03:00, sem milissegundos')
  // E0015: dCompet nunca posterior à data do dhEmi.
  ok(dCompet <= dhEmi.slice(0, 10), `dCompet (${dCompet}) não é posterior ao dia do dhEmi (${dhEmi.slice(0, 10)})`)
  ok(inst.getTime() < new Date(c.agora).getTime(), 'dhEmi fica ANTES do relógio do servidor (anti-E0008)')
}

console.log('\n🧪 margem explícita')
ok(dataHoraISO(instanteEmissaoDPS(new Date('2026-12-09T08:15:39-03:00'), 0)) === '2026-12-09T08:15:39-03:00',
  'margem 0 devolve o próprio instante')

// O XML: dhEmi e dCompet montados pelo builder a partir do mesmo instante.
// (montarDPS exige o cadastro completo — aqui basta checar que o default do builder
// usa o helper; o caminho completo é coberto em lib/nfse-emit.test.js.)
const src = await import('node:fs').then((fs) => fs.readFileSync(new URL('./nfse-xml-builder.js', import.meta.url), 'utf8'))
ok(/dados\.dataEmissao \|\| instanteEmissaoDPS\(\)/.test(src), 'montarDPS usa instanteEmissaoDPS() como default do dhEmi')

console.log(falhas ? `\n❌ ${falhas} falha(s)` : '\n✅ tudo certo')
process.exit(falhas ? 1 : 0)
