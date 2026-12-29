import { neon } from '@neondatabase/serverless'
import { requireAdmin } from '../lib/admin-auth.js'
import { recalcularDia } from './time-entries.js'

// OPERAÇÕES ADMINISTRATIVAS EM MASSA.
//
// Protegido por requireAdmin (Bearer $ADMIN_SECRET) — nunca por requireAuth. Isto aqui
// desfaz meses inteiros de faturamento; não pode estar a um clique de distância de uma
// sessão comum logada na tela.
//
// POST ?action=estornar-periodo  { company_id, year, month_from, month_to, dry_run }
// POST ?action=migrate-billing-type   (idempotente — tipo de cobrança da regra financeira)
// POST ?action=migrate-nf-override    (idempotente — NF digitada da regra no modo líquido)
// POST ?action=migrate-ibscbs         (idempotente — leiaute da DPS e grupo IBS/CBS por emitente)
// POST ?action=migrate-contract-avulso (idempotente — calendário de meses do contrato avulso)
// POST ?action=migrate-contract-end   (idempotente — encerramento de contrato: último mês cobrável)
// POST ?action=migrate-processos      (idempotente — módulo Gestão de Processos, tabelas proc_*)
// POST ?action=migrate-processos-status-cliente (idempotente — status manual e comentário do cliente no projeto)
//
// ── Por que estornar e não marcar status='estornado' ────────────────────────────────
// Nenhuma destas tabelas tem 'estornado' no vocabulário de status:
//   invoices            pendente | recebido
//   receivables         pendente | pago
//   payables_*          pendente | parcial | pago
//   fiscal_obligations  previsto | apurado | parcial | pago
// Gravar um valor fora dessa lista não "arquiva" o registro: ele some dos filtros de
// todas as telas, escapa do CASE de recalcularObrigacao() e de statusFor(), e sai do
// `status IN ('pendente','parcial')` de candidatosDisponiveis() — a cascata de consumo
// passaria a ignorá-lo em silêncio. E sobrescrever `status`/`notes` sem guardar o valor
// anterior é irreversível, o oposto de auditoria.
//
// O estorno REAL já existe no sistema (invoices PATCH estorno, receivables PATCH
// estorno, fiscal ?action=estornar-distribuicao). Esta rota só aplica essa mesma
// cascata a um período inteiro, na ordem inversa da criação. O resultado é o estado
// anterior ao faturamento: fatura e recebível voltam a `pendente` e podem ser
// refaturados ou excluídos pela tela normalmente.

const num = (v) => parseFloat(v) || 0

// Só o que o faturamento gerou. Payables lançados à mão (origin IS NULL) são dado do
// usuário, não subproduto da fatura — apagá-los junto seria perda silenciosa.
const GERADO_PELO_FATURAMENTO = 'faturamento'

async function estornarPeriodo(sql, req, res) {
  const { company_id, year, month_from, month_to, dry_run = true } = req.body || {}

  // Sem default em operação destrutiva: um body vazio não pode significar
  // "estorne a empresa inteira". Todos os limites vêm explícitos de quem chama.
  if (!company_id || !year || !month_from || !month_to) {
    return res.status(400).json({
      error: 'company_id, year, month_from e month_to são obrigatórios (sem valores padrão em operação destrutiva).',
      exemplo: { company_id: 1, year: 2026, month_from: 1, month_to: 4, dry_run: true },
    })
  }
  const cid = Number(company_id)
  const y = Number(year)
  const mf = Number(month_from)
  const mt = Number(month_to)
  if (!(mf >= 1 && mf <= 12 && mt >= 1 && mt <= 12 && mf <= mt)) {
    return res.status(400).json({ error: 'month_from/month_to devem estar entre 1 e 12, com month_from <= month_to' })
  }

  // ── Levantamento (sempre roda, inclusive no dry-run) ──────────────────────────────
  // Competência (year/month), a mesma chave que o faturamento usa. NÃO payment_month:
  // o alvo é "as faturas de jan-abr", não "o que caiu no caixa em jan-abr".
  const faturas = await sql`
    SELECT id, client_id, month, year, invoice_number, invoice_value, status, receivable_id
    FROM invoices
    WHERE company_id = ${cid} AND year = ${y} AND month BETWEEN ${mf} AND ${mt}
    ORDER BY month, id`
  const invIds = faturas.map((f) => f.id)

  const pvic = await sql`
    SELECT id, invoice_id, origin, total_amount, paid_amount, status FROM payables_victor
    WHERE company_id = ${cid} AND year = ${y} AND month BETWEEN ${mf} AND ${mt}`
  const pfab = await sql`
    SELECT id, invoice_id, origin, amount, paid_amount, status FROM payables_fabricio
    WHERE company_id = ${cid} AND year = ${y} AND month BETWEEN ${mf} AND ${mt}`

  const pvGerados = pvic.filter((p) => p.origin === GERADO_PELO_FATURAMENTO)
  const pfGerados = pfab.filter((p) => p.origin === GERADO_PELO_FATURAMENTO)
  const pvManuais = pvic.filter((p) => p.origin !== GERADO_PELO_FATURAMENTO)
  const pfManuais = pfab.filter((p) => p.origin !== GERADO_PELO_FATURAMENTO)

  const recIds = faturas.map((f) => f.receivable_id).filter(Boolean)
  const obrigacoes = await sql`
    SELECT id, kind, month, year, status, paid_amount FROM fiscal_obligations
    WHERE company_id = ${cid} AND year = ${y} AND month BETWEEN ${mf} AND ${mt}`
  const obIds = obrigacoes.map((o) => o.id)

  // Pagamentos que serão apagados junto — é o dinheiro que este estorno "desfaz".
  const pagVic = pvGerados.length
    ? await sql`SELECT id, payable_id, amount FROM payable_payments
                WHERE payable_type = 'victor' AND payable_id = ANY(${pvGerados.map((p) => p.id)})`
    : []
  const pagFab = pfGerados.length
    ? await sql`SELECT id, payable_id, amount FROM payable_payments
                WHERE payable_type = 'fabricio' AND payable_id = ANY(${pfGerados.map((p) => p.id)})`
    : []
  const pagFiscal = obIds.length
    ? await sql`SELECT id, obligation_id, amount, method FROM fiscal_payments WHERE obligation_id = ANY(${obIds})`
    : []
  const alocacoes = obIds.length
    ? await sql`SELECT id, obligation_id, payable_victor_id, payable_payment_id
                FROM fiscal_allocations WHERE obligation_id = ANY(${obIds})`
    : []

  // Alocações que consumiram payables FORA da janela: estas apontam para saldos de
  // outros meses que também vão ser destravados. Vale avisar, não bloquear.
  const idsPvJanela = new Set(pvic.map((p) => p.id))
  const consumoExterno = [...new Set(
    alocacoes.filter((a) => a.payable_victor_id && !idsPvJanela.has(a.payable_victor_id))
      .map((a) => a.payable_victor_id),
  )]

  const resumo = {
    periodo: { company_id: cid, year: y, month_from: mf, month_to: mt },
    invoices: { total: faturas.length, recebidas: faturas.filter((f) => f.status === 'recebido').length },
    receivables: recIds.length,
    payables_victor: { do_faturamento: pvGerados.length, manuais_preservados: pvManuais.length },
    payables_fabricio: { do_faturamento: pfGerados.length, manuais_preservados: pfManuais.length },
    fiscal_obligations: obrigacoes.length,
    fiscal_allocations: alocacoes.length,
    pagamentos_apagados: {
      payable_payments_victor: pagVic.length,
      payable_payments_fabricio: pagFab.length,
      fiscal_payments: pagFiscal.length,
      valor_total: Number((
        [...pagVic, ...pagFab, ...pagFiscal].reduce((s, p) => s + num(p.amount), 0)
      ).toFixed(2)),
    },
    payables_de_outros_meses_destravados: consumoExterno.length,
  }

  if (dry_run) {
    return res.status(200).json({
      success: true,
      dry_run: true,
      mensagem: 'Simulação — nada foi alterado. Reenvie com dry_run: false para executar.',
      seria_estornado: resumo,
      faturas: faturas.map((f) => ({
        id: f.id, mes: `${f.month}/${f.year}`, cliente: f.client_id,
        nf: f.invoice_number, valor: num(f.invoice_value), status: f.status,
      })),
    })
  }

  if (!faturas.length && !obrigacoes.length) {
    return res.status(404).json({ error: 'Nada encontrado neste período.', periodo: resumo.periodo })
  }

  // ── Execução, na ordem inversa da criação ────────────────────────────────────────
  // Uma etapa por vez, cada uma derivando do estado real em vez de subtrair valores.
  // A ordem importa: pagamentos antes dos payables (FK), fiscal antes dos payables
  // (as alocações apontam para eles), payables antes dos recebíveis e das faturas.

  // 1. Fiscal. O ON DELETE CASCADE de fiscal_obligations leva fiscal_payments e
  //    fiscal_allocations junto — inclusive as linhas 'consumo_payable', que são o
  //    registro do abatimento. Os payable_payments criados por aquela distribuição
  //    saem no passo 2, junto com os próprios payables.
  if (obIds.length) {
    await sql`DELETE FROM fiscal_obligations WHERE id = ANY(${obIds})`
  }

  // 2. Payables gerados pelo faturamento + seus pagamentos.
  const pvIds = pvGerados.map((p) => p.id)
  const pfIds = pfGerados.map((p) => p.id)
  if (pvIds.length) {
    await sql`DELETE FROM payable_payments WHERE payable_type = 'victor' AND payable_id = ANY(${pvIds})`
    await sql`DELETE FROM payables_victor WHERE id = ANY(${pvIds})`
  }
  // Linhas fiscais são derivadas de fiscal_obligations, que a etapa 1 acabou de apagar.
  // Não são lançamento manual do Victor (esses têm origin NULL/'manual' e são preservados):
  // sem isto sobrariam linhas de DAS/INSS na aba apontando para uma apuração que não existe mais.
  await sql`
    DELETE FROM payables_victor
    WHERE company_id = ${cid} AND year = ${y} AND month BETWEEN ${mf} AND ${mt}
      AND origin = 'fiscal'`
  if (pfIds.length) {
    await sql`DELETE FROM payable_payments WHERE payable_type = 'fabricio' AND payable_id = ANY(${pfIds})`
    await sql`DELETE FROM payables_fabricio WHERE id = ANY(${pfIds})`
  }

  // 2b. Payables de OUTROS meses que a distribuição fiscal havia consumido: os
  //     pagamentos de abatimento morreram no passo 1 (cascade das alocações não —
  //     payable_payments não tem FK para fiscal_allocations), então aqui o saldo é
  //     recomposto a partir dos pagamentos que sobraram. Nunca por subtração.
  if (consumoExterno.length) {
    const paymentIds = alocacoes
      .filter((a) => a.payable_victor_id && consumoExterno.includes(a.payable_victor_id))
      .map((a) => a.payable_payment_id).filter(Boolean)
    if (paymentIds.length) {
      await sql`DELETE FROM payable_payments WHERE payable_type = 'victor' AND id = ANY(${paymentIds})`
    }
    for (const id of consumoExterno) {
      await sql`
        UPDATE payables_victor p SET
          paid_amount = s.total,
          status = CASE WHEN s.total <= 0.01 THEN 'pendente'
                        WHEN s.total >= p.total_amount - 0.01 THEN 'pago'
                        ELSE 'parcial' END,
          paid_at = s.ultimo
        FROM (SELECT COALESCE(SUM(amount),0) total, MAX(paid_at) ultimo
              FROM payable_payments WHERE payable_type='victor' AND payable_id=${id}) s
        WHERE p.id = ${id}`
    }
  }

  // 3. Recebíveis voltam a pendente — mesmo estado do PATCH estorno de receivables.js.
  if (recIds.length) {
    await sql`
      UPDATE receivables SET status = 'pendente', paid_at = NULL, paid_amount = NULL
      WHERE id = ANY(${recIds})`
  }

  // 4. Faturas voltam a pendente e as parcelas de projeto são liberadas para refaturar.
  if (invIds.length) {
    await sql`UPDATE project_installments SET invoice_id = NULL, status = 'pendente' WHERE invoice_id = ANY(${invIds})`
    await sql`UPDATE invoices SET status = 'pendente' WHERE id = ANY(${invIds})`
  }

  return res.status(200).json({
    success: true,
    dry_run: false,
    estornado: resumo,
    mensagem:
      'Período estornado. Faturas e recebíveis voltaram a "pendente" e podem ser refaturados ou ' +
      'excluídos pela tela. Payables e apuração fiscal do período foram removidos; reapure o mês ' +
      'depois de refaturar.',
  })
}


// Tipo de cobrança da regra financeira: 'hora' | 'diaria' | 'projeto' (lib/billing-type.js).
// Idempotente — rodar de novo não altera nada que já esteja migrado.
async function migrateBillingType(sql, req, res) {
  // 1. Colunas. `billing_type` nasce SEM default para que o passo 2 enxergue quais
  //    linhas ainda não foram mapeadas (um DEFAULT 'hora' preencheria todas na hora,
  //    inclusive a regra por projeto do Bokada).
  await sql`ALTER TABLE financial_rules ADD COLUMN IF NOT EXISTS billing_type VARCHAR(20)`
  await sql`ALTER TABLE financial_rules ADD COLUMN IF NOT EXISTS daily_rate NUMERIC(10,2)`
  await sql`ALTER TABLE financial_rules ADD COLUMN IF NOT EXISTS victor_fixed_daily NUMERIC(10,2)`
  await sql`ALTER TABLE financial_rules ADD COLUMN IF NOT EXISTS monthly_fixed_value NUMERIC(10,2)`
  await sql`ALTER TABLE financial_rules ADD COLUMN IF NOT EXISTS victor_fixed_monthly NUMERIC(10,2)`
  await sql`ALTER TABLE financial_rules ADD COLUMN IF NOT EXISTS is_net_value BOOLEAN DEFAULT false`

  // 2. Mapeia o `tipo` antigo. 'por_projeto' → 'projeto'; o resto era por hora.
  const mapeadas = await sql`
    UPDATE financial_rules
    SET billing_type = CASE WHEN tipo = 'por_projeto' THEN 'projeto' ELSE 'hora' END
    WHERE billing_type IS NULL
    RETURNING id, billing_type`
  await sql`ALTER TABLE financial_rules ALTER COLUMN billing_type SET DEFAULT 'hora'`
  await sql`ALTER TABLE financial_rules ALTER COLUMN billing_type SET NOT NULL`
  await sql`UPDATE financial_rules SET is_net_value = false WHERE is_net_value IS NULL`

  // 3. Regra por projeto: o fixo mensal morava em hourly_rate/victor_fixed_per_hour
  //    (Bokada #12: 1.500 / 800, os mesmos do contrato 10). Copia — não move: as
  //    colunas antigas ficam intactas, nenhum valor existente é perdido.
  const projetos = await sql`
    UPDATE financial_rules SET
      monthly_fixed_value = COALESCE(monthly_fixed_value, hourly_rate),
      victor_fixed_monthly = COALESCE(victor_fixed_monthly, victor_fixed_per_hour)
    WHERE billing_type = 'projeto'
      AND (monthly_fixed_value IS NULL OR victor_fixed_monthly IS NULL)
    RETURNING id, monthly_fixed_value, victor_fixed_monthly`

  // 4. Romaneli (regra 21, contrato 15 já cadastrado como 'dia'): decisão do Victor —
  //    diária de R$ 1.500 LÍQUIDA, imposto 9,2% por fora, 100% Victor. Estava como
  //    "por hora" a R$ 1.500/h. Só converte se ainda estiver por hora (idempotente).
  const romaneli = await sql`
    UPDATE financial_rules fr SET
      billing_type = 'diaria', tipo = 'diaria',
      daily_rate = 1500,
      victor_fixed_daily = COALESCE(fr.victor_fixed_daily, fr.victor_fixed_per_hour),
      is_net_value = true, has_tax = true, tax_percentage = 9.2,
      remainder_victor_pct = 100, remainder_fabricio_pct = 0
    FROM clients c
    WHERE fr.id = 21 AND c.id = fr.client_id AND c.name ILIKE 'ROMANELI%'
      AND fr.billing_type = 'hora'
    RETURNING fr.*`

  // 5. Apontamentos em aberto de regras por diária: valor rateado por data.
  //    Os já faturados ficam como estão (recalcularDia os pula).
  const dias = await sql`
    SELECT DISTINCT te.contract_id, te.entry_date
    FROM time_entries te
    JOIN contracts ct ON ct.id = te.contract_id
    JOIN financial_rules fr ON fr.id = ct.financial_rule_id
    WHERE fr.billing_type = 'diaria'`
  for (const d of dias) await recalcularDia(sql, d.contract_id, d.entry_date)

  const regras = await sql`
    SELECT fr.id, c.name AS cliente, fr.billing_type, fr.tipo, fr.hourly_rate, fr.daily_rate,
           fr.monthly_fixed_value, fr.is_net_value, fr.tax_percentage
    FROM financial_rules fr JOIN clients c ON c.id = fr.client_id ORDER BY fr.id`

  return res.status(200).json({
    success: true,
    mapeadas: mapeadas.length,
    projetos_copiados: projetos,
    romaneli: romaneli[0] || 'já migrada',
    dias_recalculados: dias.length,
    regras,
  })
}

// NF digitada (arredondamento) da regra no modo líquido — ver nfOverride() em
// lib/billing-type.js. NULL = calcular automático; nenhuma linha é preenchida aqui.
async function migrateNfOverride(sql, req, res) {
  await sql`ALTER TABLE financial_rules ADD COLUMN IF NOT EXISTS nf_value_override NUMERIC(12,2) NULL`
  const col = await sql`
    SELECT column_name, data_type, numeric_precision, numeric_scale, is_nullable
    FROM information_schema.columns
    WHERE table_name = 'financial_rules' AND column_name = 'nf_value_override'`
  return res.status(200).json({ success: true, coluna: col[0] })
}

// Leiaute da DPS por ambiente + configuração do grupo IBSCBS (Reforma Tributária).
//
// ⚠️ Defaults escolhidos para NÃO mudar a produção: `leiaute_dps_prod = 'nt004'`
// mantém o XML byte a byte igual, e `ibscbs_mode = 'auto'` só envia o grupo com
// competência >= 2027-01-01. `ibscbs_cindop` fica SEM default de propósito: é o
// código da operação (Anexo VII-IndOp) e um valor plausível pré-preenchido é o jeito
// mais fácil de declarar a operação errada sem perceber.
//
// Os CHECK existem aqui, ao contrário do resto do schema, porque um valor fora do
// vocabulário não "some de um filtro": ele monta uma DPS com leiaute inexistente.
export async function migrateIbscbs(sql, req, res) {
  await sql`ALTER TABLE nfse_emitter_settings
    ADD COLUMN IF NOT EXISTS leiaute_dps_prod    VARCHAR(10) NOT NULL DEFAULT 'nt004',
    ADD COLUMN IF NOT EXISTS leiaute_dps_homolog VARCHAR(10) NOT NULL DEFAULT 'nt009',
    ADD COLUMN IF NOT EXISTS ibscbs_mode         VARCHAR(12) NOT NULL DEFAULT 'auto',
    ADD COLUMN IF NOT EXISTS ibscbs_cst          VARCHAR(3)  DEFAULT '000',
    ADD COLUMN IF NOT EXISTS ibscbs_cclasstrib   VARCHAR(6)  DEFAULT '000001',
    ADD COLUMN IF NOT EXISTS ibscbs_cindop       VARCHAR(6),
    ADD COLUMN IF NOT EXISTS ibscbs_indfinal     SMALLINT    NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS ibscbs_inddest      SMALLINT    NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS ptottrib_sn         NUMERIC(5,2)`
  await sql`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'nfse_emitter_settings_ibscbs_chk') THEN
      ALTER TABLE nfse_emitter_settings ADD CONSTRAINT nfse_emitter_settings_ibscbs_chk CHECK (
        leiaute_dps_prod IN ('nt004','nt009') AND leiaute_dps_homolog IN ('nt004','nt009')
        AND ibscbs_mode IN ('off','voluntario','auto')
        AND ibscbs_indfinal IN (0,1) AND ibscbs_inddest IN (0,1));
    END IF; END $$`
  await sql`ALTER TABLE nfse_operations
    ADD COLUMN IF NOT EXISTS ibscbs_enviado    BOOLEAN,
    ADD COLUMN IF NOT EXISTS ibscbs_cst        VARCHAR(3),
    ADD COLUMN IF NOT EXISTS ibscbs_cclasstrib VARCHAR(6),
    ADD COLUMN IF NOT EXISTS leiaute_dps       VARCHAR(10)`
  const cols = await sql`
    SELECT table_name, column_name, data_type, column_default, is_nullable
    FROM information_schema.columns
    WHERE (table_name = 'nfse_emitter_settings' AND (column_name LIKE 'ibscbs_%' OR column_name LIKE 'leiaute_%' OR column_name = 'ptottrib_sn'))
       OR (table_name = 'nfse_operations' AND (column_name LIKE 'ibscbs_%' OR column_name = 'leiaute_dps'))
    ORDER BY table_name, ordinal_position`
  const emitentes = await sql`
    SELECT company_id, leiaute_dps_prod, leiaute_dps_homolog, ibscbs_mode, ibscbs_cst,
           ibscbs_cclasstrib, ibscbs_cindop, ibscbs_indfinal, ibscbs_inddest, ptottrib_sn
    FROM nfse_emitter_settings ORDER BY company_id`
  return res.status(200).json({ success: true, colunas: cols, emitentes })
}

// Contrato AVULSO (`contracts.billing_type = 'avulso'`): cobrado só nos meses marcados
// aqui, com valor opcional por mês (NULL = valor do contrato). Regras em
// lib/contract-avulso.js. `billing_type` não tem CHECK em `contracts` — 'avulso' já é
// aceito pela coluna; esta migração só cria o calendário.
async function migrateContractAvulso(sql, req, res) {
  await sql`CREATE TABLE IF NOT EXISTS contract_schedule (
    id SERIAL PRIMARY KEY,
    contract_id INT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
    year INT NOT NULL,
    month INT NOT NULL CHECK (month BETWEEN 1 AND 12),
    amount NUMERIC(12,2) NULL,
    notes TEXT NULL,
    UNIQUE (contract_id, year, month)
  )`
  const cols = await sql`
    SELECT column_name, data_type, is_nullable FROM information_schema.columns
    WHERE table_name = 'contract_schedule' ORDER BY ordinal_position`
  const tipos = await sql`SELECT billing_type, COUNT(*)::int AS contratos FROM contracts GROUP BY billing_type ORDER BY billing_type`
  return res.status(200).json({ success: true, colunas: cols, contratos_por_tipo: tipos })
}

// Encerramento de contrato (lib/contract-end.js): end_year/end_month = último mês
// cobrável. Só adiciona colunas; nenhum contrato é encerrado aqui.
async function migrateContractEnd(sql, req, res) {
  await sql`ALTER TABLE contracts
    ADD COLUMN IF NOT EXISTS end_year INT,
    ADD COLUMN IF NOT EXISTS end_month INT,
    ADD COLUMN IF NOT EXISTS ended_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS end_reason TEXT`
  const cols = await sql`
    SELECT column_name, data_type, is_nullable FROM information_schema.columns
    WHERE table_name = 'contracts' AND column_name IN ('end_year','end_month','ended_at','end_reason')
    ORDER BY ordinal_position`
  const inativos = await sql`SELECT id, name, is_active, end_year, end_month FROM contracts WHERE is_active = false ORDER BY id`
  return res.status(200).json({ success: true, colunas: cols, contratos_inativos: inativos })
}

// Gestão de Processos (api/processes.js): projetos livres (ex.: "Reforma Tributária")
// com clientes das duas empresas, etapas e check por cliente em cada etapa.
// NÃO reaproveita `projects`: ela é legada, está vazia e é alvo de FK de email_rules,
// demands e time_entries. Tabelas novas com prefixo proc_. Sem company_id: o projeto
// atravessa as empresas; a empresa do cliente vem de client_companies.
async function migrateProcessos(sql, req, res) {
  const legado = await sql`SELECT COUNT(*)::int AS linhas FROM projects`
  await sql`CREATE TABLE IF NOT EXISTS proc_projects (
    id SERIAL PRIMARY KEY,
    nome TEXT NOT NULL,
    descricao TEXT,
    status TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','pausado','concluido')),
    data_inicio DATE,
    data_prevista DATE,
    created_at TIMESTAMPTZ DEFAULT now()
  )`
  await sql`CREATE TABLE IF NOT EXISTS proc_project_clients (
    id SERIAL PRIMARY KEY,
    project_id INT NOT NULL REFERENCES proc_projects(id) ON DELETE CASCADE,
    client_id INT NOT NULL REFERENCES clients(id),
    UNIQUE (project_id, client_id)
  )`
  await sql`CREATE TABLE IF NOT EXISTS proc_stages (
    id SERIAL PRIMARY KEY,
    project_id INT NOT NULL REFERENCES proc_projects(id) ON DELETE CASCADE,
    nome TEXT NOT NULL,
    descricao TEXT,
    ordem INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now()
  )`
  await sql`CREATE TABLE IF NOT EXISTS proc_stage_checks (
    id SERIAL PRIMARY KEY,
    stage_id INT NOT NULL REFERENCES proc_stages(id) ON DELETE CASCADE,
    client_id INT NOT NULL REFERENCES clients(id),
    concluido BOOLEAN NOT NULL DEFAULT false,
    concluido_em TIMESTAMPTZ,
    observacao TEXT,
    UNIQUE (stage_id, client_id)
  )`
  await sql`CREATE INDEX IF NOT EXISTS proc_stages_project_idx ON proc_stages (project_id, ordem)`
  const cols = await sql`
    SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns
    WHERE table_name IN ('proc_projects','proc_project_clients','proc_stages','proc_stage_checks') ORDER BY table_name, ordinal_position`
  return res.status(200).json({ success: true, projects_legado_linhas: legado[0].linhas, colunas: cols })
}

// Subclientes (empresas/CNPJs de um grupo) no módulo de processos. Idempotente.
// client_units é cadastro GLOBAL do cliente (vale para todos os projetos).
// proc_stage_checks.unit_id NULL = check no nível do cliente (cliente sem subclientes
// no projeto). O UNIQUE(stage_id, client_id) vira índice único em
// (stage_id, client_id, COALESCE(unit_id, 0)) — é o alvo do ON CONFLICT em processes.js.
// CASCADE em unit_id: subcliente só é apagado junto com o cliente (a API só inativa).
export const MIGRATE_PROCESSOS_SUB = [
  `CREATE TABLE IF NOT EXISTS client_units (
    id SERIAL PRIMARY KEY,
    client_id INT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    nome TEXT NOT NULL,
    cnpj TEXT,
    ativo BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS client_units_client_idx ON client_units (client_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS client_units_client_cnpj_key ON client_units (client_id, cnpj) WHERE cnpj IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS proc_project_units (
    id SERIAL PRIMARY KEY,
    project_id INT NOT NULL REFERENCES proc_projects(id) ON DELETE CASCADE,
    unit_id INT NOT NULL REFERENCES client_units(id) ON DELETE CASCADE,
    UNIQUE (project_id, unit_id)
  )`,
  `ALTER TABLE proc_stage_checks ADD COLUMN IF NOT EXISTS unit_id INT REFERENCES client_units(id) ON DELETE CASCADE`,
  `ALTER TABLE proc_stage_checks DROP CONSTRAINT IF EXISTS proc_stage_checks_stage_id_client_id_key`,
  `CREATE UNIQUE INDEX IF NOT EXISTS proc_stage_checks_stage_client_unit_key
     ON proc_stage_checks (stage_id, client_id, (COALESCE(unit_id, 0)))`,
]

export async function migrateProcessosSub(sql, req, res) {
  await sql.transaction(MIGRATE_PROCESSOS_SUB.map((q) => sql.query(q)))
  const cols = await sql`
    SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns
    WHERE table_name IN ('client_units','proc_project_units','proc_stage_checks') ORDER BY table_name, ordinal_position`
  const idx = await sql`SELECT indexname, indexdef FROM pg_indexes
    WHERE tablename IN ('client_units','proc_project_units','proc_stage_checks') ORDER BY indexname`
  const checks = await sql`SELECT COUNT(*)::int AS linhas, COUNT(unit_id)::int AS com_unit FROM proc_stage_checks`
  return res.status(200).json({ success: true, colunas: cols, indices: idx, proc_stage_checks: checks[0] })
}

// Nome do subcliente único por cliente, sem diferenciar maiúsculas/acentos e ignorando
// espaços nas pontas. Sem a extensão unaccent (não instalada, e unaccent() não é
// IMMUTABLE — não serve em índice): função própria, dona única da regra, usada pelo
// índice e pela pré-checagem de api/processes.js. Idempotente. Se já houver nomes
// duplicados, NÃO cria o índice e devolve 409 com a lista.
export const SQL_CHAVE_NOME_UNIDADE = `
  CREATE OR REPLACE FUNCTION client_unit_nome_chave(t text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT lower(translate(btrim(t),
      'ÁÀÂÃÄÅáàâãäåÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñÝýÿ',
      'AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNnYyy'))
  $$`
export const SQL_INDICE_NOME_UNIDADE =
  `CREATE UNIQUE INDEX IF NOT EXISTS client_units_client_nome_key ON client_units (client_id, client_unit_nome_chave(nome))`

export async function migrateClientUnitsNome(sql, req, res) {
  await sql.query(SQL_CHAVE_NOME_UNIDADE)
  const dup = await sql`
    SELECT client_id, client_unit_nome_chave(nome) AS chave,
           ARRAY_AGG(id ORDER BY id) AS ids, ARRAY_AGG(nome ORDER BY id) AS nomes
    FROM client_units GROUP BY 1, 2 HAVING COUNT(*) > 1`
  if (dup.length) {
    return res.status(409).json({ success: false, error: 'Há subclientes com nome duplicado no mesmo cliente; índice NÃO criado', duplicados: dup })
  }
  await sql.query(SQL_INDICE_NOME_UNIDADE)
  const idx = await sql`SELECT indexdef FROM pg_indexes WHERE indexname = 'client_units_client_nome_key'`
  const n = await sql`SELECT COUNT(*)::int AS n FROM client_units`
  return res.status(200).json({ success: true, indice: idx[0]?.indexdef, client_units: n[0].n })
}

// Status geral MANUAL (OK / Não OK / não avaliado) e comentário do cliente dentro do
// projeto (cabeçalho da matriz). Não tem relação com os checks. Só adiciona colunas.
export async function migrateProcessosStatusCliente(sql, req, res) {
  await sql`ALTER TABLE proc_project_clients
    ADD COLUMN IF NOT EXISTS status_ok BOOLEAN,
    ADD COLUMN IF NOT EXISTS comentario TEXT,
    ADD COLUMN IF NOT EXISTS status_em TIMESTAMPTZ`
  const cols = await sql`
    SELECT column_name, data_type, is_nullable FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'proc_project_clients' ORDER BY ordinal_position`
  return res.status(200).json({ success: true, colunas: cols })
}

export default async function handler(req, res) {
  if (!requireAdmin(req, res)) return
  const sql = neon(process.env.DATABASE_URL)

  try {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
    if (req.query.action === 'estornar-periodo') return estornarPeriodo(sql, req, res)
    if (req.query.action === 'migrate-billing-type') return migrateBillingType(sql, req, res)
    if (req.query.action === 'migrate-nf-override') return migrateNfOverride(sql, req, res)
    if (req.query.action === 'migrate-ibscbs') return migrateIbscbs(sql, req, res)
    if (req.query.action === 'migrate-contract-avulso') return migrateContractAvulso(sql, req, res)
    if (req.query.action === 'migrate-contract-end') return migrateContractEnd(sql, req, res)
    if (req.query.action === 'migrate-processos') return migrateProcessos(sql, req, res)
    if (req.query.action === 'migrate-processos-sub') return migrateProcessosSub(sql, req, res)
    if (req.query.action === 'migrate-client-units-nome') return migrateClientUnitsNome(sql, req, res)
    if (req.query.action === 'migrate-processos-status-cliente') return migrateProcessosStatusCliente(sql, req, res)
    return res.status(400).json({ error: 'action inválida. Use ?action=estornar-periodo, ?action=migrate-billing-type, ?action=migrate-nf-override, ?action=migrate-ibscbs, ?action=migrate-contract-avulso, ?action=migrate-contract-end, ?action=migrate-processos, ?action=migrate-processos-sub, ?action=migrate-client-units-nome ou ?action=migrate-processos-status-cliente' })
  } catch (error) {
    console.error('admin:', error)
    return res.status(500).json({ error: error.message })
  }
}
