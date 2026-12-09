// Trilha das operações de NFS-e: o que saiu daqui e o que o SEFIN devolveu.
//
// Um dono só para o vocabulário e para a gravação — o mesmo motivo de
// `lib/nfse-events.js` e de `CATS` ao lado de `montarNotes()`: tipo gravado com
// um nome e lido com outro some do filtro sem erro nenhum.
//
// ⚠️ NENHUMA função daqui lança. A trilha é registro auxiliar; deixar uma
// emissão fiscal falhar porque a linha de auditoria não entrou seria trocar o
// essencial pelo acessório. A falha vai para o log — como em `registrarEvento`.

export const OPERACOES = {
  EMISSAO: 'emit',
  SUBSTITUICAO: 'substitute',
  CANCELAMENTO: 'cancel',
  CONSULTA: 'consult',
  SINCRONIZACAO: 'sync',
}

export const ROTULOS_OPERACAO = {
  [OPERACOES.EMISSAO]: 'Emissão',
  [OPERACOES.SUBSTITUICAO]: 'Substituição',
  [OPERACOES.CANCELAMENTO]: 'Cancelamento',
  [OPERACOES.CONSULTA]: 'Consulta ao portal',
  [OPERACOES.SINCRONIZACAO]: 'Sincronização de cancelamento',
}

// enviado → o pedido saiu e ainda não sabemos o desfecho.
export const STATUS_OPERACAO = { ENVIADO: 'enviado', SUCESSO: 'sucesso', ERRO: 'erro' }

/**
 * Primeiro código de erro devolvido pelo SEFIN (E0063, E1235…).
 *
 * ⚠️ Os campos vêm com inicial MAIÚSCULA na resposta real — a mesma pegadinha
 * documentada em `NFSeADNClient.motivoDoErro`. Ler só `codigo` minúsculo
 * deixaria a coluna sempre nula.
 */
export function codigoDoErro(resposta) {
  const erros = resposta?.erros
  if (!Array.isArray(erros) || !erros.length) return null
  const c = erros[0]?.Codigo ?? erros[0]?.codigo ?? null
  return c ? String(c).slice(0, 50) : null
}

/** Mensagem mostrada ao usuário quando o SEFIN recusa por relógio (E0008). */
export const MSG_ERRO_RELOGIO = 'Diferença de relógio com a SEFIN. Tente novamente em alguns segundos.'

/** A recusa é E0008 (dhEmi posterior ao processamento no SEFIN)? Olha todos os erros. */
export function ehErroDeRelogio(resposta) {
  const erros = resposta?.erros
  return Array.isArray(erros) && erros.some((e) => String(e?.Codigo ?? e?.codigo ?? '') === 'E0008')
}

/**
 * Número da DPS para esta chamada. Fonte ÚNICA da numeração de nfse-emit e
 * nfse-substituir.
 *
 * - **Prévia** (`transmitir` ≠ true): só LÊ o contador e devolve ultimo + 1 como
 *   número PROVISÓRIO. Nada é gravado: abrir o "Conferir" N vezes não queima
 *   número (antes queimava um por prévia — buracos 59, 61, 63, 66, 68, 70).
 * - **Transmissão**: RESERVA com `UPDATE ... + 1 RETURNING`, atômico — duas
 *   emissões simultâneas nunca recebem o mesmo número. O número da prévia pode
 *   não ser o mesmo da transmissão (outra emissão no meio); por isso a DPS é
 *   montada e assinada de novo com o número reservado, nunca reaproveitada.
 *
 * ⚠️ O ambiente (`producao`) tem de estar resolvido ANTES: o contador é por
 * ambiente.
 *
 * Devolve `{ numero, provisorio }`, ou null se não há linha de emitente.
 */
export async function numeroDPS(sql, { company_id, producao, transmitir }) {
  if (transmitir !== true) {
    const [l] = producao
      ? await sql`
          SELECT ultimo_dps + 1 AS proximo FROM nfse_emitter_settings
          WHERE company_id = ${company_id}`
      : await sql`
          SELECT ultimo_dps_homolog + 1 AS proximo FROM nfse_emitter_settings
          WHERE company_id = ${company_id}`
    return l ? { numero: Number(l.proximo), provisorio: true } : null
  }
  const [l] = producao
    ? await sql`
        UPDATE nfse_emitter_settings SET ultimo_dps = ultimo_dps + 1
        WHERE company_id = ${company_id}
        RETURNING ultimo_dps AS proximo`
    : await sql`
        UPDATE nfse_emitter_settings SET ultimo_dps_homolog = ultimo_dps_homolog + 1
        WHERE company_id = ${company_id}
        RETURNING ultimo_dps_homolog AS proximo`
  return l ? { numero: Number(l.proximo), provisorio: false } : null
}

/**
 * Devolve ao contador o número de DPS que o SEFIN recusou por E0008.
 *
 * Recusa síncrona não gera NFS-e — o número não foi consumido no fisco (o E0014
 * só existe para NFS-e já gerada), então reaproveitá-lo é seguro.
 *
 * ⚠️ Compare-and-set: só recua se o contador AINDA está nesse número. Se outra
 * emissão já pegou o seguinte, recuar entregaria o mesmo número a duas DPS —
 * aí o buraco fica, que é inofensivo. Devolve true se recuou.
 */
export async function devolverNumeroDPS(sql, { company_id, producao, numero }) {
  const linhas = producao
    ? await sql`
        UPDATE nfse_emitter_settings SET ultimo_dps = ultimo_dps - 1
        WHERE company_id = ${company_id} AND ultimo_dps = ${numero}
        RETURNING ultimo_dps`
    : await sql`
        UPDATE nfse_emitter_settings SET ultimo_dps_homolog = ultimo_dps_homolog - 1
        WHERE company_id = ${company_id} AND ultimo_dps_homolog = ${numero}
        RETURNING ultimo_dps_homolog`
  return linhas.length > 0
}

/**
 * Abre a operação ANTES de transmitir e devolve o id.
 *
 * ⚠️ O INSERT é anterior à chamada de propósito, e o custo (uma ida ao banco)
 * compra a única informação que não dá para reconstruir depois: quando a função
 * morre entre o envio e a resposta — timeout da Vercel, queda de rede — a
 * operação FICA em 'enviado', com o XML que saiu e o número da DPS já consumido
 * no fisco. Sem ela, uma nota autorizada no SEFIN sem registro aqui é
 * indistinguível de uma que nunca foi tentada.
 *
 * ⚠️ `nfse_emission_id` fica nulo aqui porque a linha de `nfse_emissions` ainda
 * não existe: em /api/nfse-emit e /api/nfse-substituir ela é criada DEPOIS da
 * resposta (é o desfecho que decide status e número). `fecharOperacao` costura.
 */
export async function abrirOperacao(sql, {
  company_id, invoice_id = null, nfse_emission_id = null,
  operation_type, xml_enviado = null, ambiente = null, dps_number = null,
  // Auditoria do leiaute e do grupo IBS/CBS (lib/nfse-ibscbs.js → auditoriaIBSCBS).
  // NULL nas operações que não montam DPS (cancelamento, consulta).
  leiaute_dps = null, ibscbs_enviado = null, ibscbs_cst = null, ibscbs_cclasstrib = null,
}) {
  try {
    const [linha] = await sql`
      INSERT INTO nfse_operations
        (company_id, invoice_id, nfse_emission_id, operation_type,
         xml_enviado, status, ambiente, dps_number, enviado_em,
         leiaute_dps, ibscbs_enviado, ibscbs_cst, ibscbs_cclasstrib)
      VALUES
        (${company_id}, ${invoice_id}, ${nfse_emission_id}, ${operation_type},
         ${xml_enviado}, ${STATUS_OPERACAO.ENVIADO}, ${ambiente}, ${dps_number}, NOW(),
         ${leiaute_dps}, ${ibscbs_enviado}, ${ibscbs_cst}, ${ibscbs_cclasstrib})
      RETURNING id`
    return linha?.id ?? null
  } catch (err) {
    console.error(`[nfse-operations] falha ao abrir ${operation_type}:`, err.message)
    return null
  }
}

/**
 * Fecha a operação com o desfecho normalizado do NFSeADNClient
 * (`{ ok, status, erro, resposta, nfseXml }`).
 *
 * ⚠️ O UPDATE é por `id`, devolvido pelo `abrirOperacao`. O esboço fechava com
 * `UPDATE … WHERE nfse_emission_id = X ORDER BY enviado_em DESC LIMIT 1` — que
 * não é SQL válido no Postgres (UPDATE não aceita ORDER BY/LIMIT) e, além
 * disso, procurava por uma coluna que ainda estava nula.
 */
export async function fecharOperacao(sql, operationId, r, extras = {}) {
  if (!operationId) return
  const { nfse_emission_id = null, dps_number = null } = extras
  try {
    await sql`
      UPDATE nfse_operations SET
        status        = ${r?.ok ? STATUS_OPERACAO.SUCESSO : STATUS_OPERACAO.ERRO},
        -- ⚠️ O XML da resposta é o nfseXml (a NFS-e autorizada), não o JSON
        -- serializado: é ele o documento fiscal, e é o que se abre quando algo
        -- precisa ser conferido.
        xml_resposta  = ${r?.nfseXml ?? null},
        json_resposta = ${JSON.stringify(r?.resposta ?? {})}::jsonb,
        erro_mensagem = ${r?.ok ? null : (r?.erro ?? null)},
        erro_codigo   = ${r?.ok ? null : codigoDoErro(r?.resposta)},
        http_status   = ${r?.status ?? null},
        -- COALESCE nos dois: fechar a operação não pode APAGAR o vínculo nem o
        -- número que a abertura já conhecia.
        nfse_emission_id = COALESCE(${nfse_emission_id}::bigint, nfse_emission_id),
        dps_number       = COALESCE(${dps_number}::int, dps_number),
        respondido_em = NOW()
      WHERE id = ${operationId}`
  } catch (err) {
    console.error('[nfse-operations] falha ao fechar operação:', err.message)
  }
}

/**
 * Operação que não transmite nada — a sincronização de cancelamento. Entra
 * completa numa linha só: não há janela entre envio e resposta a registrar.
 */
export async function registrarOperacaoLocal(sql, {
  company_id, invoice_id = null, nfse_emission_id = null,
  operation_type, json_resposta = {}, ambiente = null,
}) {
  try {
    const [linha] = await sql`
      INSERT INTO nfse_operations
        (company_id, invoice_id, nfse_emission_id, operation_type,
         json_resposta, status, ambiente, enviado_em, respondido_em)
      VALUES
        (${company_id}, ${invoice_id}, ${nfse_emission_id}, ${operation_type},
         ${JSON.stringify(json_resposta ?? {})}::jsonb, ${STATUS_OPERACAO.SUCESSO},
         ${ambiente}, NOW(), NOW())
      RETURNING id`
    return linha?.id ?? null
  } catch (err) {
    console.error(`[nfse-operations] falha ao registrar ${operation_type}:`, err.message)
    return null
  }
}
