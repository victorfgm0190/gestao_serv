// Roda com: node lib/nfse-dps-numero.test.js
//
// Teste PURO (sql falso, sem banco): a prévia não consome número de DPS e a
// transmissão reserva exatamente um.
import { readFileSync } from 'node:fs'
import { numeroDPS } from './nfse-operations.js'

let falhas = 0
const ok = (cond, msg) => {
  console.log(`${cond ? '✅' : '❌'} ${msg}`)
  if (!cond) falhas++
}

// Emula nfse_emitter_settings de uma empresa: só entende as queries de numeroDPS.
function sqlFalso(estado) {
  const log = []
  const sql = (partes) => {
    const q = partes.join('?').replace(/\s+/g, ' ').trim()
    log.push(q)
    const col = /ultimo_dps_homolog/.test(q) ? 'ultimo_dps_homolog' : 'ultimo_dps'
    if (q.startsWith('SELECT')) return Promise.resolve([{ proximo: estado[col] + 1 }])
    if (q.startsWith('UPDATE')) { estado[col] += 1; return Promise.resolve([{ proximo: estado[col] }]) }
    throw new Error(`query inesperada: ${q}`)
  }
  return { sql, log }
}

for (const producao of [true, false]) {
  const col = producao ? 'ultimo_dps' : 'ultimo_dps_homolog'
  console.log(`\n🧪 ${producao ? 'produção' : 'homologação'}`)
  const estado = { ultimo_dps: 70, ultimo_dps_homolog: 30 }
  const outro = producao ? 'ultimo_dps_homolog' : 'ultimo_dps'
  const outroAntes = estado[outro]
  const { sql, log } = sqlFalso(estado)
  const inicial = estado[col]

  for (let i = 1; i <= 3; i++) {
    const r = await numeroDPS(sql, { company_id: 1, producao, transmitir: false })
    ok(r.numero === inicial + 1 && r.provisorio === true,
      `prévia ${i}: nº ${r.numero} provisório (contador continua ${estado[col]})`)
  }
  ok(estado[col] === inicial, `3 prévias não mudaram ${col} (${estado[col]})`)
  ok(log.every((q) => q.startsWith('SELECT')), 'prévias só fizeram SELECT')

  const t = await numeroDPS(sql, { company_id: 1, producao, transmitir: true })
  ok(t.numero === inicial + 1 && t.provisorio === false, `transmissão reservou nº ${t.numero} (definitivo)`)
  ok(estado[col] === inicial + 1, `transmissão incrementou ${col} em 1 (${inicial} → ${estado[col]})`)
  ok(estado[outro] === outroAntes, `contador do outro ambiente intacto (${outro} = ${estado[outro]})`)

  // `transmitir` precisa ser true literal, como nos endpoints.
  const s = await numeroDPS(sql, { company_id: 1, producao, transmitir: 'true' })
  ok(s.provisorio === true && estado[col] === inicial + 1, "transmitir: 'true' (string) é prévia")
}

// Os endpoints usam o helper e não guardam UPDATE próprio do contador.
console.log('\n🧪 endpoints')
for (const f of ['../api/nfse-emit.js', '../api/nfse-substituir.js']) {
  const src = readFileSync(new URL(f, import.meta.url), 'utf8')
  const iNum = src.indexOf('await numeroDPS(')
  const iPrevia = src.indexOf('if (transmitir !== true)')
  ok(iNum > 0 && iNum < iPrevia, `${f}: numeroDPS antes da saída da prévia`)
  ok(!/ultimo_dps(_homolog)?\s*=\s*ultimo_dps(_homolog)?\s*\+\s*1/.test(src), `${f}: sem UPDATE +1 próprio`)
  ok(src.indexOf('abrirOperacao(sql') > iPrevia, `${f}: abrirOperacao só depois da prévia`)
  ok(src.indexOf('INSERT INTO nfse_emissions') > iPrevia, `${f}: INSERT em nfse_emissions só depois da prévia`)
  ok(/numero_provisorio: provisorio/.test(src), `${f}: devolve numero_provisorio`)
}

console.log(falhas ? `\n❌ ${falhas} falha(s)` : '\n✅ tudo certo')
process.exit(falhas ? 1 : 0)
