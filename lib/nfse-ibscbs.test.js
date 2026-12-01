// Roda com: node lib/nfse-ibscbs.test.js
//
// Leiaute da DPS por ambiente (nt004/nt009) + grupo IBSCBS tudo-ou-nada.
// Transmissões SÓ em HOMOLOGAÇÃO. Nada do cadastro é alterado: o cenário
// "voluntário" é montado em memória. A fatura de teste (competência 01/2020) e
// tudo o que ela gera são removidos no finally — o contador ultimo_dps_homolog,
// não: número consumido no fisco não volta.
import 'dotenv/config'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'chave-de-teste-com-mais-de-16-chars'
process.env.NFSE_AMBIENTE = 'homologacao'
import { execSync } from 'node:child_process'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { neon } from '@neondatabase/serverless'
import { DOMParser } from '@xmldom/xmldom'
import { signToken } from './auth.js'
import { montarDPS, dataISO } from './nfse-xml-builder.js'
import { resolverIBSCBS } from './nfse-ibscbs.js'
import { verificarSetup } from './nfse-setup-check.js'
import nfseCertManager from './nfse-cert-manager.js'
import { NFSeSigner } from './nfse-signer.js'
import { NFSeADNClient } from './nfse-adn-client.js'
import invoicesHandler from '../api/invoices.js'
import emitHandler from '../api/nfse-emit.js'

// Builder ANTERIOR a esta mudança — a referência do "byte a byte".
const COMMIT_REFERENCIA = 'dbeaafa'

const sql = neon(process.env.DATABASE_URL)
let falhas = 0
const ok = (cond, msg) => { console.log(`  ${cond ? '✅' : '❌'} ${msg}`); if (!cond) falhas++; return cond }
const token = signToken({ sub: 'teste', username: 'teste' })
const chamar = (handler, body) => {
  const res = { code: 0, body: null, status(c) { this.code = c; return this }, json(b) { this.body = b; return this } }
  return handler({ method: 'POST', body, query: {}, headers: { authorization: `Bearer ${token}` } }, res).then(() => res)
}
const tagDe = (xml, nome) => new DOMParser().parseFromString(xml, 'text/xml').getElementsByTagName(nome)[0]?.textContent

const EMPRESA = 1
let invId = null, recId = null

/** Mesmo objeto `dados` que api/nfse-emit.js monta, a partir do cadastro real. */
function dadosDaEmissao(emit, cli, extra = {}) {
  return {
    ambiente: 2, serie: emit.serie || '00001', nDPS: 999, dataEmissao: new Date('2026-12-01T15:00:00Z'),
    emitente: {
      cnpj: emit.cnpj, inscricaoMunicipal: emit.inscricao_municipal, razaoSocial: emit.razao_social,
      municipioCodigo: emit.municipio_codigo,
      endereco: { logradouro: emit.endereco, numero: emit.numero, complemento: emit.complemento, bairro: emit.bairro, cep: emit.cep, uf: emit.uf },
      telefone: emit.telefone, email: emit.email, optaSimples: emit.opta_simples, regimeEspecial: emit.regime_especial,
    },
    tomador: {
      documento: cli.cpf_cnpj, razaoSocial: cli.razao_social || cli.name, inscricaoMunicipal: cli.inscricao_municipal,
      endereco: { logradouro: cli.endereco, numero: cli.numero, complemento: cli.complemento, bairro: cli.bairro, cep: cli.cep, municipioCodigo: cli.municipio_codigo, uf: cli.uf },
      email: cli.email, telefone: cli.telefone,
    },
    servico: {
      descricao: 'Serviços de teste IBS/CBS', itemListaServico: emit.item_lista_servico,
      codigoTributacaoMunicipal: emit.codigo_tributacao_municipal, nbs: emit.nbs,
      municipioPrestacao: emit.municipio_codigo, competencia: '2026-12-01',
    },
    valores: { servico: 1234.5, aliquotaIss: emit.aliquota_iss ?? 0 },
    ...extra,
  }
}

try {
  const [emit] = await sql`SELECT * FROM nfse_emitter_settings WHERE company_id = ${EMPRESA}`
  const [contrato] = await sql`
    SELECT c.* FROM contracts c JOIN clients cl ON cl.id = c.client_id
    WHERE c.company_id = ${EMPRESA} AND c.require_nf IS NOT FALSE
      AND c.billing_type = 'hora' AND cl.cpf_cnpj IS NOT NULL ORDER BY c.id LIMIT 1`
  const [cli] = await sql`SELECT * FROM clients WHERE id = ${contrato.client_id}`

  // -------------------------------------------------------------------------
  console.log('\n🧪 TESTE 1: nt004 + auto + competência 2026 → XML byte a byte igual ao atual')
  const dir = mkdtempSync(join(tmpdir(), 'dps-ref-'))
  const refPath = join(dir, 'builder-ref.mjs')
  writeFileSync(refPath, execSync(`git show ${COMMIT_REFERENCIA}:lib/nfse-xml-builder.js`))
  const ref = await import(pathToFileURL(refPath).href)
  const rtcProd = resolverIBSCBS(emit, { ambiente: 1, competencia: '2026-12-01' })
  ok(rtcProd.leiaute === 'nt004' && rtcProd.enviar === false, `produção: leiaute ${rtcProd.leiaute}, grupo enviado = ${rtcProd.enviar}`)
  const cenarios = {
    'nota simples': {},
    'substituição': { substituicao: { chaveAcesso: '1'.repeat(50), codigoMotivo: '01', motivo: 'Correção da descrição do serviço' } },
    'produção (tpAmb 1)': { ambiente: 1 },
    'ISS retido': { valores: { servico: 800, issRetido: true } },
  }
  for (const [nome, extra] of Object.entries(cenarios)) {
    const base = dadosDaEmissao(emit, cli, extra)
    const atual = ref.montarDPS(base)
    const novo = montarDPS({
      ...base, leiaute: rtcProd.leiaute, ibscbs: rtcProd.ibscbs, indDest: rtcProd.indDest,
      valores: { ...base.valores, percentualTotalTributosSN: emit.ptottrib_sn ?? undefined },
    })
    ok(novo === atual, `${nome}: ${novo === atual ? 'zero diferença' : 'DIFERE'} (${novo.length} bytes, versao="${novo.match(/versao="([^"]+)"/)[1]}")`)
  }

  // -------------------------------------------------------------------------
  console.log('\n🧪 TESTE 2: voluntário sem cIndOp → bloqueado (builder E setup-check)')
  const voluntario = { ...emit, ibscbs_mode: 'voluntario', ibscbs_cindop: null }
  const rtcVol = resolverIBSCBS(voluntario, { ambiente: 2, competencia: '2026-12-01' })
  let erroBuilder = null
  try {
    montarDPS(dadosDaEmissao(emit, cli, { leiaute: rtcVol.leiaute, ibscbs: rtcVol.ibscbs, indDest: rtcVol.indDest }))
  } catch (e) { erroBuilder = e }
  ok(erroBuilder?.code === 'DADOS_INCOMPLETOS', `builder recusa: ${erroBuilder?.message}`)
  ok(erroBuilder?.faltando?.some((f) => f.campo === 'ibscbs.cindop'), 'o campo apontado é ibscbs.cindop')

  // O cadastro NÃO é alterado: o setup-check lê o emitente por um sql que troca só
  // o modo e o cIndOp da linha devolvida, em memória.
  const sqlVoluntario = (strings, ...vals) => {
    const p = sql(strings, ...vals)
    return strings.join('?').includes('FROM nfse_emitter_settings')
      ? p.then((rows) => rows.map((r) => ({ ...r, ibscbs_mode: 'voluntario', ibscbs_cindop: null })))
      : p
  }
  const setup = await verificarSetup(sqlVoluntario, EMPRESA)
  const doGrupo = setup.faltando.filter((f) => f.campo.startsWith('ibscbs.'))
  ok(setup.pronto === false && doGrupo.length === 1, `setup-check: pronto = ${setup.pronto}, pendência: ${doGrupo.map((f) => f.rotulo).join('; ')}`)
  const [semMudanca] = await sql`SELECT ibscbs_mode, ibscbs_cindop FROM nfse_emitter_settings WHERE company_id = ${EMPRESA}`
  ok(semMudanca.ibscbs_mode === 'auto' && semMudanca.ibscbs_cindop === null, 'cadastro intacto (auto, cIndOp vazio)')

  // -------------------------------------------------------------------------
  console.log('\n🧪 TESTE 3: TRANSMISSÃO em homologação — nt009 + auto (sem grupo IBSCBS)')
  const [te] = await sql`SELECT id FROM time_entries WHERE contract_id = ${contrato.id} ORDER BY id DESC LIMIT 1`
  const criar = await chamar(invoicesHandler, {
    company_id: EMPRESA, client_id: contrato.client_id, contract_id: contrato.id,
    month: 1, year: 2020, billing_type: te ? 'agenda' : 'contract',
    time_entry_ids: te ? [te.id] : null, invoice_number: 'TESTE-IBSCBS', emission_date: '2020-01-31',
  })
  invId = criar.body?.invoice?.id; recId = criar.body?.invoice?.receivable_id
  ok(criar.code === 201, `fatura de teste #${invId}`)
  const envio = await chamar(emitHandler, { invoice_id: invId, transmitir: true })
  const [op3] = await sql`
    SELECT ambiente, status, erro_codigo, erro_mensagem, leiaute_dps, ibscbs_enviado, ibscbs_cst, ibscbs_cclasstrib, xml_enviado
    FROM nfse_operations WHERE invoice_id = ${invId} ORDER BY id DESC LIMIT 1`
  console.log(`     HTTP ${envio.code} · ${envio.body?.error || `emissão ${envio.body?.emissao?.status} nº ${envio.body?.emissao?.nfse_number}`}`)
  ok(envio.code === 200 && envio.body?.emissao?.status === 'autorizada', 'AUTORIZADA (o E1235 sumiu)')
  ok(op3?.ambiente === 2, 'operação em homologação (tpAmb 2)')
  ok(/versao="1\.01"/.test(op3?.xml_enviado) && tagDe(op3.xml_enviado, 'finNFSe') === '0' && tagDe(op3.xml_enviado, 'indDest') === '0',
    'XML: versao 1.01, finNFSe 0 e indDest 0 na raiz')
  ok(!op3?.xml_enviado?.includes('<IBSCBS>'), 'sem grupo IBSCBS (modo auto em 2026)')
  ok(op3?.leiaute_dps === 'nt009' && op3?.ibscbs_enviado === false && op3?.ibscbs_cst === null,
    `auditoria: leiaute ${op3?.leiaute_dps}, ibscbs_enviado ${op3?.ibscbs_enviado}`)

  // -------------------------------------------------------------------------
  console.log('\n🧪 TESTE 4: TRANSMISSÃO em homologação — nt009 + voluntário (CST 000 / 000001 / 100301 / NBS 1.1501.10.00)')
  // Só no objeto do teste: o cadastro não é tocado.
  const emitTeste = { ...emit, ibscbs_mode: 'voluntario', ibscbs_cst: '000', ibscbs_cclasstrib: '000001', ibscbs_cindop: '100301', nbs: '115011000' }
  const competencia = dataISO(new Date())
  const rtc4 = resolverIBSCBS(emitTeste, { ambiente: 2, competencia })
  ok(rtc4.leiaute === 'nt009' && rtc4.enviar && rtc4.faltando.length === 0, 'grupo completo, leiaute nt009')
  const [{ proximo }] = await sql`
    UPDATE nfse_emitter_settings SET ultimo_dps_homolog = ultimo_dps_homolog + 1
    WHERE company_id = ${EMPRESA} RETURNING ultimo_dps_homolog AS proximo`
  const dados4 = dadosDaEmissao(emitTeste, cli, {
    nDPS: proximo, dataEmissao: new Date(), leiaute: rtc4.leiaute, ibscbs: rtc4.ibscbs, indDest: rtc4.indDest,
  })
  dados4.servico.competencia = competencia
  dados4.servico.nbs = emitTeste.nbs
  const xml4 = montarDPS(dados4)
  console.log('\n     --- DPS montada (antes da assinatura) ---\n     ' + xml4.replace(/></g, '>\n     <') + '\n')
  const cert = await nfseCertManager.getCertificateFromDB(sql, EMPRESA)
  const assinado = new NFSeSigner(cert.pfxBuffer, cert.password).assinarXML(xml4)
  const adn = new NFSeADNClient({ ambiente: 'homologacao', pfxBuffer: cert.pfxBuffer, senhaPfx: cert.password })
  const r4 = await adn.emitirNFSe(assinado)
  console.log(`     retorno: ok=${r4.ok} http=${r4.status} ${r4.erro || ''}`)
  if (!r4.ok) console.log('     resposta:', JSON.stringify(r4.resposta))
  ok(r4.ok && r4.chaveAcesso, `AUTORIZADA${r4.chaveAcesso ? ` — chave ${r4.chaveAcesso}` : ''}`)
  if (r4.nfseXml) {
    const ibs = (n) => tagDe(r4.nfseXml, n)
    const campos = ['cLocalidadeIncid', 'xLocalidadeIncid', 'vBC', 'pIBSUF', 'pAliqEfetUF', 'pIBSMun', 'pAliqEfetMun',
      'pCBS', 'pAliqEfetCBS', 'vIBSUF', 'vIBSMun', 'vIBSTot', 'vCBS', 'vTotNF', 'verCalcIBSCBS']
    console.log('     IBS/CBS calculado pela SEFIN:')
    for (const c of campos) { const v = ibs(c); if (v !== undefined) console.log(`       ${c.padEnd(18)} ${v}`) }
  }
} finally {
  if (invId) {
    const emissoes = await sql`SELECT id FROM nfse_emissions WHERE invoice_id = ${invId}`
    await sql`DELETE FROM nfse_operations WHERE invoice_id = ${invId}`
    await sql`DELETE FROM nfse_emissions WHERE invoice_id = ${invId}`
    await sql`DELETE FROM invoices WHERE id = ${invId}`
    if (recId) await sql`DELETE FROM receivables WHERE id = ${recId}`
    await sql`DELETE FROM payables_victor WHERE company_id = ${EMPRESA} AND year = 2020 AND month = 1 AND origin = 'fiscal'`
    await sql`DELETE FROM fiscal_obligations WHERE company_id = ${EMPRESA} AND year = 2020 AND month = 1`
    console.log(`\n🧹 fatura #${invId}, recebível #${recId}, emissões [${emissoes.map((e) => e.id)}] (eventos em CASCADE), operações e apuração de 01/2020 removidos`)
  }
  const [c] = await sql`SELECT
    (SELECT count(*) FROM invoices WHERE company_id = 1 AND year = 2020)::int AS faturas,
    (SELECT count(*) FROM fiscal_obligations WHERE company_id = 1 AND year = 2020)::int AS apuracao,
    (SELECT count(*) FROM payables_victor WHERE company_id = 1 AND year = 2020)::int AS payables`
  console.log('🧹 restante em 2020:', c)
}

console.log(falhas ? `\n❌ ${falhas} falha(s)` : '\n✅ tudo passou')
process.exit(falhas ? 1 : 0)
