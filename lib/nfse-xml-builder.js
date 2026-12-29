// Monta a DPS (Declaração de Prestação de Serviços) do padrão NACIONAL de
// NFS-e — namespace http://www.sped.fazenda.gov.br/nfse, que é o que a API do
// ADN (adn.nfse.gov.br) recebe.
//
// ⚠️ O esboço dizia "ABRASF 2.04" e montava um terceiro formato, que não é
// nenhum dos dois: tags `<Nota>`, `<InfNFSe>`, `<Ide>`, `<Emit>`, `<TomInfo>`,
// `<Trib>` não existem nem no ABRASF (que usa `<Rps>` /
// `<InfDeclaracaoPrestacaoServico>` e vai para o webservice da PREFEITURA) nem
// no padrão nacional (que usa `<DPS>`/`<infDPS>` e vai para o ADN). Como o
// cliente HTTP do próprio esboço aponta para o ADN, o formato correto é o
// nacional. Um XML com o outro conjunto de tags é rejeitado no schema antes de
// qualquer validação de conteúdo.
//
// ⚠️ O esboço também misturava jurisdições: `<cUF>35</cUF>` (São Paulo) ao lado
// de `municipio_codigo` 4106902 (Maringá/PR). Aqui a UF não é digitada em
// separado — ela é consequência do município de emissão.
//
// ⚠️ NÃO VALIDADO CONTRA O XSD OFICIAL. A estrutura segue a documentação do
// layout, mas o pacote de schemas do ADN não está neste repositório e nenhuma
// nota foi transmitida. Antes de ir para produção, validar contra o XSD e
// emitir em homologação (ambiente = 2).

import { LEIAUTES, faltantesIBSCBS } from './nfse-ibscbs.js'

const VERSAO_LAYOUT = '1.00'
// O grupo IBSCBS só existe no esquema 1.01, e o leiaute da NT 009 também é 1.01.
// ⚠️ nt004 SEM o grupo continua em 1.00: a produção tem de sair byte a byte igual.
const VERSAO_LAYOUT_RTC = '1.01'

// ---------------------------------------------------------------------------
// utilitários

export function escaparXML(texto) {
  if (texto === null || texto === undefined) return ''
  return String(texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

export const soDigitos = (v) => String(v ?? '').replace(/\D/g, '')

/** 1234.5 → "1234.50". Valor fiscal nunca vai em notação científica. */
export function decimal(v, casas = 2) {
  const n = Number(v)
  if (!Number.isFinite(n)) throw new Error(`Valor numérico inválido: ${v}`)
  return n.toFixed(casas)
}

/**
 * AAAA-MM-DD. O argumento é tratado como DATA DE CALENDÁRIO, não como instante.
 *
 * ⚠️ String no formato AAAA-MM-DD sai como entrou. `new Date('2026-08-01')` é
 * meia-noite **UTC**; deslocar para São Paulo joga para 2026-07-31 e a
 * competência da nota vai para o mês anterior — o tipo de erro que só aparece
 * na virada de mês, quando a apuração já fechou. Já um `Date` vindo de coluna
 * `date` do Postgres chega com o offset embutido (03:00Z), e aí o
 * deslocamento é justamente o que devolve o dia certo.
 */
export function dataISO(d) {
  if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d)) return d.slice(0, 10)
  const dt = d instanceof Date ? d : new Date(d)
  if (Number.isNaN(dt.getTime())) throw new Error(`Data inválida: ${d}`)
  const sp = new Date(dt.getTime() - 3 * 3600 * 1000)
  return sp.toISOString().slice(0, 10)
}

/**
 * AAAA-MM-DDThh:mm:ss-03:00.
 *
 * ⚠️ Montado à mão, sem `toLocaleString('pt-BR')`: num runtime sem ICU completo
 * ele cai em silêncio para o formato inglês — a mesma armadilha já documentada
 * nas fórmulas da memória de cálculo.
 */
export function dataHoraISO(d) {
  const dt = d instanceof Date ? d : new Date(d)
  if (Number.isNaN(dt.getTime())) throw new Error(`Data inválida: ${d}`)
  const sp = new Date(dt.getTime() - 3 * 3600 * 1000)
  return `${sp.toISOString().slice(0, 19)}-03:00`
}

/**
 * Margem (segundos) que o dhEmi recua em relação ao relógio do servidor.
 * Configurável por `NFSE_DHEMI_MARGEM_SEG`; padrão 120.
 *
 * ⚠️ O SEFIN recusa com **E0008** ("a data de emissão da DPS não pode ser
 * posterior à data do seu processamento") quando o nosso relógio está à frente
 * do dele. Medido na DPS 70 (09/12/2026): dhEmi 08:15:39, processamento do
 * SEFIN 08:15:36 — a Vercel estava ~3 s adiantada. Recuar é seguro: o leiaute
 * não exige dhEmi "recente", só não futuro.
 *
 * `globalThis.process?.`: este módulo também chega ao navegador (NFSeCancelModal →
 * nfse-xml-cancellation-builder), onde `process` não existe; lá vale o padrão.
 */
const margemEnv = Number(globalThis.process?.env?.NFSE_DHEMI_MARGEM_SEG)
export const DPS_DHEMI_MARGEM_SEG = Number.isFinite(margemEnv) && margemEnv >= 0 ? margemEnv : 120

/**
 * O instante da emissão da DPS: agora MENOS a margem. Fonte ÚNICA do dhEmi e do
 * dCompet de uma emissão — os dois saem deste MESMO valor.
 *
 * ⚠️ Não chamar `new Date()` duas vezes (uma para o dhEmi, outra para o dCompet):
 * com a margem aplicada só a um deles, entre 00:00 e 00:02 o dCompet seria
 * "hoje" e o dhEmi "ontem 23:58" — E0015 (competência posterior ao dhEmi).
 */
export function instanteEmissaoDPS(agora = new Date(), margemSeg = DPS_DHEMI_MARGEM_SEG) {
  return new Date(agora.getTime() - margemSeg * 1000)
}

/**
 * Id da DPS: "DPS" + cLocEmi(7) + tpInsc(1) + inscrição federal(14) +
 * série(5) + nDPS(15) = 45 caracteres.
 *
 * ⚠️ O esboço usava `Date.now().toString(36)`. Além de não ter o formato, ele
 * muda a cada chamada: reenviar a MESMA nota geraria um Id novo, e o ADN não
 * teria como reconhecer a duplicata — a proteção contra emitir duas vezes
 * depende de o identificador ser derivado dos dados, não do relógio.
 */
export function montarIdDPS({ cLocEmi, cnpjEmitente, serie, nDPS }) {
  const mun = soDigitos(cLocEmi).padStart(7, '0')
  const insc = soDigitos(cnpjEmitente).padStart(14, '0')
  // ⚠️ 2 = CNPJ, 1 = CPF. Estava invertido, e o SEFIN recusava com E0004
  // ("identificador difere da concatenação dos campos"). Determinado por
  // tentativa contra a produção restrita: só a variante com `2` passa.
  const tpInsc = soDigitos(cnpjEmitente).length > 11 ? '2' : '1'
  return `DPS${mun}${tpInsc}${insc}${String(serie).padStart(5, '0')}${String(nDPS).padStart(15, '0')}`
}

const tag = (nome, valor) => `<${nome}>${escaparXML(valor)}</${nome}>`
const tagOpcional = (nome, valor) =>
  valor === null || valor === undefined || valor === '' ? '' : tag(nome, valor)

// ---------------------------------------------------------------------------
// validação

// Campo → rótulo legível. A mensagem de erro é lida por quem cadastra o
// emitente, não por quem escreveu o código.
const OBRIGATORIOS = [
  ['emitente.cnpj', 'CNPJ do emitente'],
  // `inscricaoMunicipal` saiu dos obrigatórios: é opcional no Emissor Nacional.
  ['emitente.razaoSocial', 'Razão social do emitente'],
  ['emitente.municipioCodigo', 'Código IBGE do município do emitente'],
  ['emitente.endereco.logradouro', 'Logradouro do emitente'],
  ['emitente.endereco.numero', 'Número do endereço do emitente'],
  ['emitente.endereco.bairro', 'Bairro do emitente'],
  ['emitente.endereco.cep', 'CEP do emitente'],
  ['emitente.endereco.uf', 'UF do emitente'],
  ['tomador.documento', 'CNPJ/CPF do tomador'],
  ['tomador.razaoSocial', 'Razão social do tomador'],
  ['tomador.endereco.municipioCodigo', 'Código IBGE do município do tomador'],
  ['tomador.endereco.logradouro', 'Logradouro do tomador'],
  ['tomador.endereco.numero', 'Número do endereço do tomador'],
  ['tomador.endereco.bairro', 'Bairro do tomador'],
  ['tomador.endereco.cep', 'CEP do tomador'],
  ['servico.descricao', 'Descrição do serviço'],
  ['servico.itemListaServico', 'Item da lista de serviços (cTribNac)'],
  ['servico.municipioPrestacao', 'Município da prestação do serviço'],
  ['servico.competencia', 'Competência'],
  ['valores.servico', 'Valor do serviço'],
]

const buscar = (obj, caminho) =>
  caminho.split('.').reduce((acc, parte) => (acc == null ? undefined : acc[parte]), obj)

/**
 * Devolve TODOS os campos faltantes, não só o primeiro.
 *
 * ⚠️ O esboço lançava no primeiro ausente. Com 21 campos obrigatórios e nenhum
 * deles cadastrado hoje, seriam 21 viagens de tentativa e erro para descobrir
 * o que preencher.
 */
// Comprimento mínimo de `xMotivo` (TSMotivo). Descoberto pelo schema: com
// "Correcao" (8 chars) o SEFIN recusa com "The actual length is less than the
// MinLength value".
export const MOTIVO_MIN = 15

export function camposFaltantes(dados) {
  const faltando = []

  if (dados?.substituicao) {
    const chave = soDigitos(dados.substituicao.chaveAcesso)
    if (chave.length !== 50) {
      faltando.push({
        campo: 'substituicao.chaveAcesso',
        rotulo: `Chave da nota a substituir deve ter 50 dígitos (tem ${chave.length})`,
      })
    }
    const motivo = String(dados.substituicao.motivo ?? '').trim()
    if (motivo.length < MOTIVO_MIN) {
      faltando.push({
        campo: 'substituicao.motivo',
        rotulo: `Motivo da substituição precisa de pelo menos ${MOTIVO_MIN} caracteres (tem ${motivo.length})`,
      })
    }
  }

  for (const [caminho, rotulo] of OBRIGATORIOS) {
    const v = buscar(dados, caminho)
    // 0 é ausente só para valor de serviço; para os demais, string vazia é.
    const vazio = v === null || v === undefined || String(v).trim() === ''
    if (vazio) faltando.push({ campo: caminho, rotulo })
  }
  // Leiaute e grupo IBSCBS — trava tudo-ou-nada (regra em lib/nfse-ibscbs.js).
  const leiaute = dados?.leiaute ?? 'nt004'
  if (!LEIAUTES.includes(leiaute)) {
    faltando.push({ campo: 'leiaute', rotulo: `Leiaute da DPS inválido: "${leiaute}" (use nt004 ou nt009)` })
  }
  if (dados?.ibscbs) faltando.push(...faltantesIBSCBS(dados.ibscbs))
  if (leiaute === 'nt009' && ![0, 1].includes(Number(dados?.indDest ?? 0))) {
    faltando.push({ campo: 'ibscbs.inddest', rotulo: 'indDest deve ser 0 ou 1' })
  }

  const valor = Number(buscar(dados, 'valores.servico'))
  if (Number.isFinite(valor) && valor <= 0) {
    faltando.push({ campo: 'valores.servico', rotulo: 'Valor do serviço deve ser maior que zero' })
  }
  return faltando
}

// ---------------------------------------------------------------------------
// montagem

function blocoEndereco(end, municipioCodigo) {
  return [
    '<end>',
    '<endNac>',
    tag('cMun', soDigitos(municipioCodigo)),
    tag('CEP', soDigitos(end.cep)),
    '</endNac>',
    tag('xLgr', end.logradouro),
    tag('nro', end.numero),
    tagOpcional('xCpl', end.complemento),
    tag('xBairro', end.bairro),
    '</end>',
  ].join('')
}

function blocoDocumento(documento) {
  const d = soDigitos(documento)
  // 14 dígitos = CNPJ, 11 = CPF. O esboço decidia por um campo `tipo` que o
  // chamador precisava lembrar de mandar — e no teste dele esse campo não ia,
  // caindo no ramo do CPF com `cpf` undefined e estourando em `.replace`.
  if (d.length === 14) return tag('CNPJ', d)
  if (d.length === 11) return tag('CPF', d)
  throw new Error(`Documento do tomador deve ter 11 (CPF) ou 14 (CNPJ) dígitos; recebido ${d.length}`)
}

/**
 * Grupo IBSCBS (irmão de `<valores>`, no fim do infDPS). Estrutura por leiaute —
 * ver o cabeçalho de lib/nfse-ibscbs.js para a origem de cada tag.
 */
function blocoIBSCBS(leiaute, g) {
  if (leiaute === 'nt009') {
    return [
      '<IBSCBS>',
      tag('indFinal', Number(g.indFinal)),
      tag('cIndOp', g.cIndOp),
      '<valores><trib>',
      tag('CST', g.cst),
      tag('cClassTrib', g.cClassTrib),
      '</trib></valores>',
      '</IBSCBS>',
    ].join('')
  }
  return [
    '<IBSCBS>',
    tag('finNFSe', 0),
    tag('indFinal', Number(g.indFinal)),
    tag('cIndOp', g.cIndOp),
    tag('indDest', Number(g.indDest)),
    '<valores><trib><gIBSCBS>',
    tag('CST', g.cst),
    tag('cClassTrib', g.cClassTrib),
    '</gIBSCBS></trib></valores>',
    '</IBSCBS>',
  ].join('')
}

/**
 * @param {object} dados { emitente, tomador, servico, valores, ambiente, serie, nDPS, dataEmissao,
 *                         leiaute ('nt004'|'nt009'), ibscbs (config do grupo ou null), indDest }
 * @returns {string} XML da DPS, sem assinatura
 */
export function montarDPS(dados) {
  const faltando = camposFaltantes(dados)
  if (faltando.length) {
    const err = new Error(
      `Dados obrigatórios ausentes para emitir a NFS-e: ${faltando.map((f) => f.rotulo).join(', ')}`
    )
    err.code = 'DADOS_INCOMPLETOS'
    err.faltando = faltando
    throw err
  }

  const { emitente, tomador, servico, valores } = dados
  const ambiente = dados.ambiente ?? 2
  const serie = dados.serie || '00001'
  const nDPS = dados.nDPS ?? 1
  const dataEmissao = dados.dataEmissao || instanteEmissaoDPS()
  const cLocEmi = soDigitos(emitente.municipioCodigo)
  const leiaute = dados.leiaute ?? 'nt004'
  const nt009 = leiaute === 'nt009'
  const ibscbs = dados.ibscbs ?? null
  const versao = nt009 || ibscbs ? VERSAO_LAYOUT_RTC : VERSAO_LAYOUT

  const id = montarIdDPS({ cLocEmi, cnpjEmitente: emitente.cnpj, serie, nDPS })

  // ⚠️ A DPS NÃO declara alíquota. O schema recusa `pAliq` dentro de
  // `tribMun` e lista o que aceita: cPaisResult, tpImunidade, exigSusp, BM,
  // tpRetISSQN. Faz sentido — quem apura o ISS é o município, a partir do
  // item da lista de serviços; o emitente informa a tributação, não a conta.
  // A alíquota cadastrada continua servindo para a previsão e para o DANFSE.
  //
  // tribISSQN 1 = operação tributável; tpRetISSQN 1 = não retido pelo tomador.
  const blocoIss =
    `<tribMun>${tag('tribISSQN', 1)}${tag('tpRetISSQN', valores.issRetido ? 2 : 1)}</tribMun>`

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="${versao}">`,
    `<infDPS Id="${id}">`,
    tag('tpAmb', ambiente),
    tag('dhEmi', dataHoraISO(dataEmissao)),
    tag('verAplic', 'gestao_serv-1.0'),
    tag('serie', String(serie).padStart(5, '0')),
    tag('nDPS', nDPS),
    tag('dCompet', dataISO(servico.competencia)),
    tag('tpEmit', 1),
    // NT 009: finNFSe é 1-1 na raiz de TODA DPS, entre tpEmit e cLocEmi (E1235 sem ele).
    ...(nt009 ? [tag('finNFSe', 0)] : []),
    tag('cLocEmi', cLocEmi),

    // Substituição de NFS-e: a nova nota referencia a que ela substitui, e o
    // fisco faz o vínculo. Não é "cancelar e emitir outra" — isso perderia a
    // relação entre as duas.
    ...(dados.substituicao ? [
      '<subst>',
      tag('chSubstda', soDigitos(dados.substituicao.chaveAcesso)),
      tag('cMotivo', dados.substituicao.codigoMotivo || '01'),
      tag('xMotivo', dados.substituicao.motivo),
      '</subst>',
    ] : []),

    '<prest>',
    tag('CNPJ', soDigitos(emitente.cnpj)),
    // ⚠️ `tagOpcional`, não `tag`. Com a IM deixando de ser obrigatória, um
    // emitente sem ela produziria `<IM></IM>` — elemento vazio não casa com o
    // tipo do schema e a DPS é recusada. Sem IM, a tag simplesmente não sai.
    tagOpcional('IM', emitente.inscricaoMunicipal),
    // ⚠️ O bloco do prestador é MÍNIMO: só CNPJ e regime tributário. Tudo o
    // mais vem do cadastro nacional (CNC), e informar é rejeição:
    //   E0121 — nome/razão social do prestador não deve ser informado
    //   E0128 — endereço nacional do prestador não deve ser informado quando
    //           ele é o próprio emitente da DPS
    //   E0120 — IM não deve ser informada quando o município não tem
    //           informações complementares no CNC
    // Razão social e endereço continuam guardados em nfse_emitter_settings:
    // servem às telas e ao demonstrativo, não à DPS.
    tagOpcional('fone', soDigitos(emitente.telefone)),
    tagOpcional('email', emitente.email),
    '<regTrib>',
    tag('opSimpNac', emitente.optaSimples ?? 3),
    // ⚠️ E0166: optante do Simples (ME/EPP, opSimpNac 2 ou 3) é OBRIGADO a
    // declarar o regime de apuração. Fora do Simples o campo não se aplica.
    ...([2, 3].includes(Number(emitente.optaSimples ?? 3))
      ? [tag('regApTribSN', emitente.regimeApuracaoSN ?? 1)]
      : []),
    tag('regEspTrib', emitente.regimeEspecial ?? 0),
    '</regTrib>',
    '</prest>',

    '<toma>',
    blocoDocumento(tomador.documento),
    tagOpcional('IM', tomador.inscricaoMunicipal),
    tag('xNome', tomador.razaoSocial),
    blocoEndereco(tomador.endereco, tomador.endereco.municipioCodigo),
    tagOpcional('fone', soDigitos(tomador.telefone)),
    tagOpcional('email', tomador.email),
    '</toma>',
    // NT 009: indDest saiu do grupo IBSCBS para a raiz, logo após o tomador; 1-1 sempre.
    ...(nt009 ? [tag('indDest', Number(dados.indDest ?? ibscbs?.indDest ?? 0))] : []),

    '<serv>',
    `<locPrest>${tag('cLocPrestacao', soDigitos(servico.municipioPrestacao))}</locPrest>`,
    '<cServ>',
    tag('cTribNac', servico.itemListaServico),
    tagOpcional('cTribMun', servico.codigoTributacaoMunicipal),
    // ⚠️ A ordem muda entre os leiautes: na NT 009 o cNBS vem ANTES do xDescServ
    // (o SEFIN recusa com E1235 "invalid child element 'cNBS'" — medido em 2026-12-01).
    ...(nt009
      ? [tagOpcional('cNBS', servico.nbs), tag('xDescServ', servico.descricao)]
      : [tag('xDescServ', servico.descricao), tagOpcional('cNBS', servico.nbs)]),
    '</cServ>',
    '</serv>',

    '<valores>',
    `<vServPrest>${tag('vServ', decimal(valores.servico))}</vServPrest>`,
    '<trib>',
    blocoIss,
    // ⚠️ E0712: para ME/EPP (optante do Simples) o `indTotTrib` NÃO pode ser
    // informado — o total de tributos da Lei da Transparência não se aplica.
    ...([2, 3].includes(Number(emitente.optaSimples ?? 3))
      ? [`<totTrib>${tag('pTotTribSN', decimal(valores.percentualTotalTributosSN ?? 0))}</totTrib>`]
      : [`<totTrib>${tag('indTotTrib', 0)}</totTrib>`]),
    '</trib>',
    '</valores>',

    ...(ibscbs ? [blocoIBSCBS(leiaute, ibscbs)] : []),

    '</infDPS>',
    '</DPS>',
  ].join('')
}

/** Fachada de classe, mantida por compatibilidade com o formato do esboço. */
export class NFSeXMLBuilder {
  constructor(dados) {
    this.dados = dados
  }
  build() {
    return montarDPS(this.dados)
  }
  validar() {
    return camposFaltantes(this.dados)
  }
}
