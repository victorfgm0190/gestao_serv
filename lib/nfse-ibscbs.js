// Leiaute da DPS e grupo IBSCBS (Reforma Tributária) — dono único da regra.
//
// Usado por lib/nfse-xml-builder.js (montagem + trava), lib/nfse-setup-check.js
// (validação da tela) e pelas rotas de emissão/substituição (decisão por ambiente).
// Duas cópias desta regra divergem exatamente como as listas de campos obrigatórios
// divergiam antes de nfse-setup-check.js existir: o validador libera, a emissão recusa.
//
// Fontes (docs/nfse-schemas/):
//   · nt004 = XSD de PRODUÇÃO (esquemas-xsd-v1.01-20260209). `IBSCBS` é irmão de
//     `<valores>` no fim do infDPS: finNFSe, indFinal, cIndOp, indDest,
//     valores/trib/gIBSCBS/{CST, cClassTrib}.
//   · nt009 = XSD da PRODUÇÃO RESTRITA (NT 009, 24/11/2026). `finNFSe` (depois de
//     tpEmit) e `indDest` (depois de toma) sobem para a raiz do infDPS e são 1-1 em
//     TODA DPS; o grupo fica indFinal, cIndOp, valores/trib/{CST, cClassTrib}.
//     Sem finNFSe a restrita recusa com E1235 (medido em 2026-12-01).
//
// ⚠️ A DPS NÃO leva alíquota nem valor de IBS/CBS: quem calcula é a SEFIN.

export const LEIAUTES = ['nt004', 'nt009']
export const MODOS_IBSCBS = ['off', 'voluntario', 'auto']

/** A partir desta competência o grupo é obrigatório para o Simples (modo 'auto'). */
export const INICIO_IBSCBS_OBRIGATORIO = '2027-01-01'

/** Leiaute escolhido pelo AMBIENTE da emissão (1 = produção, 2 = homologação). */
export function leiauteDoAmbiente(emit, ambiente) {
  const l = Number(ambiente) === 1 ? emit?.leiaute_dps_prod : emit?.leiaute_dps_homolog
  // Sem coluna (linha anterior à migração): produção fica no leiaute de hoje.
  return LEIAUTES.includes(l) ? l : (Number(ambiente) === 1 ? 'nt004' : 'nt009')
}

/** O grupo vai? Decide pela competência da DPS (dCompet), AAAA-MM-DD. */
export function deveEnviarIBSCBS(modo, competenciaISO) {
  if (modo === 'voluntario') return true
  if (modo === 'off') return false
  // 'auto' (e qualquer valor desconhecido cai no padrão)
  return String(competenciaISO ?? '').slice(0, 10) >= INICIO_IBSCBS_OBRIGATORIO
}

const txt = (v) => (v === null || v === undefined ? '' : String(v).trim())

/** Configuração do grupo a partir da linha de nfse_emitter_settings. */
export function configIBSCBS(emit) {
  return {
    modo: MODOS_IBSCBS.includes(emit?.ibscbs_mode) ? emit.ibscbs_mode : 'auto',
    cst: txt(emit?.ibscbs_cst),
    cClassTrib: txt(emit?.ibscbs_cclasstrib),
    cIndOp: txt(emit?.ibscbs_cindop),
    indFinal: emit?.ibscbs_indfinal ?? 0,
    indDest: emit?.ibscbs_inddest ?? 0,
  }
}

/**
 * Trava tudo-ou-nada: TODOS os campos do grupo, com o formato do XSD.
 * Devolve a lista inteira (não só o primeiro), no formato {campo, rotulo}.
 */
export function faltantesIBSCBS(cfg) {
  const f = []
  const add = (campo, rotulo) => f.push({ campo: `ibscbs.${campo}`, rotulo })
  if (!/^[0-9]{3}$/.test(txt(cfg?.cst))) {
    add('cst', txt(cfg?.cst) ? `IBS/CBS: CST deve ter 3 dígitos (informado "${txt(cfg.cst)}")` : 'IBS/CBS: CST (código de situação tributária)')
  }
  if (!/^[0-9]{6}$/.test(txt(cfg?.cClassTrib))) {
    add('cclasstrib', txt(cfg?.cClassTrib) ? `IBS/CBS: cClassTrib deve ter 6 dígitos (informado "${txt(cfg.cClassTrib)}")` : 'IBS/CBS: cClassTrib (classificação tributária)')
  }
  if (!/^[0-9]{6}$/.test(txt(cfg?.cIndOp))) {
    add('cindop', txt(cfg?.cIndOp)
      ? `IBS/CBS: cIndOp deve ter 6 dígitos (informado "${txt(cfg.cIndOp)}")`
      : 'IBS/CBS: cIndOp (código indicador da operação — Anexo VII-IndOp)')
  }
  if (![0, 1].includes(Number(cfg?.indFinal)) || txt(cfg?.indFinal) === '') add('indfinal', 'IBS/CBS: indFinal deve ser 0 ou 1')
  if (![0, 1].includes(Number(cfg?.indDest)) || txt(cfg?.indDest) === '') add('inddest', 'IBS/CBS: indDest deve ser 0 ou 1')
  return f
}

/**
 * Decisão completa para UMA emissão: leiaute, se o grupo vai e o que falta.
 * `ibscbs` é null quando o grupo não vai — é isso que o builder lê.
 */
export function resolverIBSCBS(emit, { ambiente, competencia }) {
  const leiaute = leiauteDoAmbiente(emit, ambiente)
  const cfg = configIBSCBS(emit)
  const enviar = deveEnviarIBSCBS(cfg.modo, competencia)
  return {
    leiaute,
    enviar,
    modo: cfg.modo,
    indDest: cfg.indDest,
    ibscbs: enviar ? cfg : null,
    faltando: enviar ? faltantesIBSCBS(cfg) : [],
  }
}

/** Campos de auditoria gravados em nfse_operations. */
export function auditoriaIBSCBS(r) {
  return {
    leiaute_dps: r?.leiaute ?? null,
    ibscbs_enviado: Boolean(r?.enviar),
    ibscbs_cst: r?.enviar ? r.ibscbs.cst : null,
    ibscbs_cclasstrib: r?.enviar ? r.ibscbs.cClassTrib : null,
  }
}
