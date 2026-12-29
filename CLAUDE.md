## IDENTIFICAÇÃO DO PROJETO

Este é o projeto **SITE PROJETO VICTOR — gestao_serv**.

**REGRA OBRIGATÓRIA:** Toda resposta deve começar com:
`🔷 PROJETO: SITE PROJETO VICTOR — gestao_serv`

E terminar com:
`🔷 FIM — SITE PROJETO VICTOR — gestao_serv`

Isso é necessário porque o usuário trabalha com múltiplos projetos simultaneamente.

---

# CLAUDE.md — Contexto do Projeto gestao_serv

> Só o essencial e vigente. Histórico de etapas, investigações, bugs corrigidos e
> explicações longas estão em **`docs/historico.md`** (texto integral, movido em
> 2026-12-01). Antes de mexer num módulo citado aqui com "→ hist.", leia a seção de lá.

---

## 1. Visão geral

- **Stack:** React 19 + Vite 8 + Tailwind CSS 3 (tema claro/escuro) no frontend;
  Vercel Serverless Functions (ESM) em `/api/` no backend; lógica pura em `/lib/`.
- **Banco:** Neon PostgreSQL via `@neondatabase/serverless`, `process.env.DATABASE_URL`.
- **Repo:** GitHub `victorfgm0190/gestao_serv`, branch `main`. Push em `main` → deploy Vercel (Pro).
- **Domínios:** `gestao-serv.vercel.app` / `lumendev.com.br`.
- `vercel.json`: SPA rewrite para `/index.html`; cron `/api/cron-sync` a cada 10 min.
- Deps: `exceljs`, `xlsx`, `imap-simple` + `mailparser`, `react-router-dom` 7, `dotenv`. Lint: `oxlint`.

### 🔒 Regra crítica
**O Neon NUNCA é acessado direto do browser.** Todo acesso ao banco passa por `/api/`.

### Estrutura de pastas
- `api/` — endpoints (um `handler(req,res)` default cada; `neon(process.env.DATABASE_URL)`).
- `lib/` — motores puros e compartilhados (cálculo fiscal, cascatas, rateio, recorte). Testes `lib/*.test.js`.
- `src/pages/` — telas; `src/components/` (`Layout.jsx`, `MemoriaCalculo.jsx`…); `src/lib/` (`session.js`, `theme.js`); `src/hooks/`.
- `docs/` — `historico.md` e diagnósticos. `graphify-out/` — grafo do código.

### Autenticação (obrigatória em endpoint novo)
Todo endpoint começa com `if (!requireAuth(req, res)) return` (`lib/auth.js`). Exceções:
`login.js` (público), `cron-sync.js` (`Bearer $CRON_SECRET` ou `x-vercel-cron`),
`users.js` (`requireMaster`), `admin.js`/`migrate-*`/`recalc-*` (`requireAdmin`, `Bearer $ADMIN_SECRET`).
Env: `JWT_SECRET` (≥16, sem ele a API responde 503), `ADMIN_USER`, `ADMIN_PASS`.
O frontend anexa o token por interceptor global de `fetch` (`src/lib/session.js`).

---

## 2. Empresas e clientes

Empresas: **Lumen** `company_id=1` (#3B82F6) · **Imperium** `company_id=2` (#8B5CF6).
Switcher no `Layout.jsx`; telas recebem `activeCompany` via `useOutletContext()`.

**Lumen:** 7 Pharmalog/ANB · 8 SteelDek · 9 Eurofral · 10 Nutribom · 11 LecaCau · 12 Hidronorth ·
13 Bokada · 14 Enpla (Atria) · 15 Minas Distribuicao.
**Imperium:** 1 Braga (bragacont.com.br) · 2 Dental (higimaster.com.br, dentalclean.com.br) ·
3 The Best Açaí (ogrupothebest.com) · 4 Ucelo (ucelo.com.br + `no_reply@alerts.runrun.it`) ·
5 Bokada (bokada.com.br) · 6 Sunstar (sunstar.com).
Regras de e-mail em `email_rules` (só Imperium). Ingestão IMAP só Imperium (Lumen pendente).

---

## 3. Banco de dados

Consultar o schema real quando precisar:
```sql
SELECT table_name, column_name, data_type FROM information_schema.columns
WHERE table_schema = 'public' ORDER BY table_name, ordinal_position;
```

- **`clients`** — `id, name, email_domain`. ⚠️ **Não tem `company_id`**: o recorte por empresa vem da tabela dona da linha.
- **`projects`**, `financial_rules.project_id`, `monthly_closings`, `payments` — legado.
- **`demands`** — `company_id, client_id, sender_*, subject, body, received_at, status, origin (email|manual)`.
- **`financial_rules`** — `client_id, hourly_rate, has_tax, tax_percentage, victor_fixed_per_hour, has_fuel, fuel_value, remainder_victor_pct, remainder_fabricio_pct`, **`billing_type`** (`hora|diaria|projeto`, fonte da verdade; `tipo` é espelho legado que ninguém lê — use `tipoDaRegra()` de `lib/billing-type.js`), `daily_rate, victor_fixed_daily, monthly_fixed_value, victor_fixed_monthly, is_net_value, nf_value_override`.
- **`contracts`** — `company_id, client_id, name, billing_type (contract|mensal|hora|dia|por_projeto|avulso), contract_value, victor_fixed, remainder_*_pct, has_tax, tax_percentage, tax_client_percent, is_active, deslocamento_tipo (nao_cobrado|hora|hora_despesas), deslocamento_valor_hora, financial_rule_id, require_nf, invoice_client_id`.
  POST e PATCH normalizam números/`has_tax`/`require_nf` por `camposDoContrato()` (`lib/contract-fields.js`): `''` → default (nunca `''` em numeric); `require_nf` só desliga com `false` explícito. **PATCH é parcial** (`patchDoContrato()`): chave AUSENTE preserva a coluna, ENVIADA vazia limpa (`invoice_client_id: ''` volta ao cliente base); `require_nf` null também preserva. Chamador manda só o que altera (ex.: `updateContractTax` no Faturamento).
- **`time_entries`** — `company_id, client_id, contract_id, entry_date, hours, hourly_rate, gross_value, tax_amount, net_value, victor_share, fabricio_share, hora_inicial, intervalo_inicio, intervalo_fim, hora_final, horas/valor/despesas_deslocamento`. Faturada = id em `invoices.time_entry_ids` (não há `invoice_id` na OS).
  O GET devolve `billing_status` (`nao_faturado|faturado_sem_nf|nf_transmitida|nf_erro|nf_cancelada|nf_dispensada`, `lib/billing-status.js`): fatura por agenda, senão a de contrato do mesmo contrato/mês; NFS-e vigente → cancelada mais recente → erro mais recente (`substituida` nunca). `nf_dispensada` = com fatura, sem NFS-e e `requer_nf = false` (`COALESCE(invoices.require_nf, contrato, true)` — a fatura manda); havendo NFS-e, vale a nota. Card "Total horas" em 3 grupos por `GRUPO_DO_STATUS` (mapa único): **A faturar** = `nao_faturado`; **NF pendente** = `faturado_sem_nf` + `nf_cancelada` + `nf_erro` (nunca `nf_dispensada`; linha some quando o cliente filtrado só tem apontamentos com `requer_nf = false`); **Concluído** = `nf_transmitida` + `nf_dispensada`. `faturado` segue só `time_entry_ids` (trava do arrastar).
- **`invoices`** — `company_id, client_id, contract_id, month, year, invoice_number, invoice_value (NF), contract_value (base), tax_amount (provisão), victor_service, victor_profit, victor_tax_diff, victor_total, fabricio_total, billing_type (contract|agenda), time_entry_ids int[], receivable_id, status (pendente|recebido), require_nf, invoice_client_id, emission_date, competencia`.
  `emission_date` = competência **fiscal** (DAS, RBT12, visão fiscal). `competencia` = `dCompet` transmitido (registro, não fonte).
  Nomes que **não existem**: `gross_amount`, `victor_servico`, `invoice_date`, `das_amount`.
- **`receivables`** — `amount, paid_amount, paid_at, status (pendente|pago), origin (faturamento|null), invoice_id`.
- **`payables_fabricio`** — `amount, paid_amount, status, origin, invoice_id, is_compensation, compensation_notes, compensation_amount`.
- **`payables_victor`** — `service_amount, profit_amount, total_amount, paid_amount, status, origin (faturamento|fiscal|manual|null), invoice_id, payment_month/payment_year (mês de caixa), kind (default 'manual'), lucro_antes_escritorio, lucro_antes_inss, lucro_antes_das, capital_proprio`.
- **`payable_payments`** — `payable_type (victor|fabricio), payable_id, amount, paid_at, notes`. (Não é `payable_victor_id` nem `amount_paid`.) Uma linha por sessão; `notes` guarda a quebra por categoria (`montarNotes`/`parseNotes` em `lib/victor-distribution.js`).
- **`company_settings`** — `UNIQUE(company_id)`: `regime, faturamento_medio_mensal, salarios_mensal, iss_percent, prolabore_percentual (0.28), prolabore_minimo (1621), honorarios_mensal (150)`. Escrita só por `api/settings.js`. **Não existe coluna de pró-labore**: é derivado por `proLaboreDoMes()` (`lib/taxCalc.js`) = `max(fat × %, piso)`.
- **`fiscal_obligations`** — `UNIQUE(company_id, month, year, kind)`; `kind` `das|inss|honorarios|pro_labore|escritorio`; `amount_estimated` (apuração), `amount_actual` (guia oficial), `base_amount, rate_used, calc_snapshot jsonb, due_date, doc_number, paid_amount, status (previsto|apurado|parcial|pago)`.
- **`fiscal_payments`** — quitação da guia: `obligation_id` (FK CASCADE), `amount, paid_at, method (boleto|pix|darf|abatimento|direto)`.
- **`fiscal_allocations`** — rateio por cliente: `obligation_id` (CASCADE), `client_id, invoice_id, payable_victor_id, payable_payment_id` (CASCADE), `amount, provisioned, adjustment, from_service, from_profit, basis (proporcional_nf|consumo_payable)`.
- **`payment_sources`** — trilha origem → destino: `company_id, source_type (service|profit|compensation_fabricio), client_id, month, year (competência da ORIGEM), destination_category (pro_labore|escritorio|das|inss|lucros|pagar_fabricio|impostos|…), amount, payment_id` (CASCADE), `fabricio_compensation_id` (CASCADE), `fiscal_payment_id` (CASCADE), `notes`. `payment_id NULL` = crédito disponível (compensação) ou absorção de imposto.

- **`proc_projects` / `proc_project_clients` / `proc_stages` / `proc_stage_checks`** — módulo Gestão de Processos (`POST /api/admin?action=migrate-processos`). Sem `company_id`: o projeto atravessa as empresas (empresa do cliente via `client_companies`). `projects` legada **não** é reaproveitada (vazia, mas alvo de FK de `email_rules`/`demands`/`time_entries`). Desvincular cliente apaga os checks dele; `concluido_em` = now() ao marcar (preserva se já marcado), null ao desmarcar.
  **Subclientes** (`POST /api/admin?action=migrate-processos-sub`): `client_units` (`client_id, nome, cnpj` só dígitos/DV validado em `lib/cnpj.js`, `ativo`; cadastro GLOBAL do cliente, sem exclusão — inativar) e `proc_project_units` (`project_id, unit_id`). `proc_stage_checks.unit_id` NULL = check no cliente; único em `(stage_id, client_id, COALESCE(unit_id,0))` (alvo do `ON CONFLICT`). Cliente com subclientes no projeto → check só por subcliente; o do cliente é calculado. 0→N subclientes: copia (opcional) e apaga as linhas do cliente; N→0: etapa concluída em todos os subclientes volta marcada no cliente. Percentuais: `lib/proc-progress.js` (cada subcliente = 1 unidade; cliente sem subclientes = 1), usado pela API e pela tela. Nome do subcliente obrigatório e único por cliente (maiúsculas/acentos/espaços nas pontas não contam, inativos incluídos): função IMMUTABLE `client_unit_nome_chave()` + índice `client_units_client_nome_key` (`POST /api/admin?action=migrate-client-units-nome`; sem a extensão unaccent) → 409. Coluna-resumo e rodapé da matriz: `estadoDe()` pendente/parcial/concluído. Não existia cadastro reaproveitável: `clients.cpf_cnpj` é único e `contracts.cnpj` é texto por contrato.
  **Status do cliente no projeto** (`POST /api/admin?action=migrate-processos-status-cliente`): `proc_project_clients.status_ok` (NULL não avaliado | true OK | false Não OK), `comentario`, `status_em`. **Manual**: não deriva dos checks nem dos percentuais. Por isso os vínculos nunca são apagados e recriados (`queriesClientes` só insere novos e remove desvinculados). Tela: `ClienteStatusHeader.jsx`.

Sem CHECK nos vocabulários: valor fora da lista não é rejeitado, só some dos filtros.

### ⚠️ Vocabulários de status (não existe `estornado`)
`invoices` pendente|recebido · `receivables` pendente|pago · `payables_*` pendente|parcial|pago ·
`fiscal_obligations` previsto|apurado|parcial|pago. Estorno = reversão real (apagar o gerado e voltar a
`pendente`), com auditoria anexada em `notes`:
```sql
notes = COALESCE(NULLIF(notes,'') || ' | ', '') || 'Estornado em ' ||
        to_char(now() AT TIME ZONE 'America/Sao_Paulo','DD/MM/YYYY HH24:MI') ||
        COALESCE(' (' || ${motivo}::text || ')', '')
```
(Repetido por rota: o driver do Neon não compõe fragmentos de SQL.)

---

## 4. APIs principais (`/api/`) — tabela completa → hist. §2

| Arquivo | Papel |
|---------|-------|
| `clients`, `email-rules`, `demands`, `ingest-email`, `cron-sync`, `reclassify-demands` | Cadastros e ingestão de demandas por e-mail |
| `financial-rules`, `contracts` | CRUD de regras/contratos. PUT de regra por diária regrava OS em aberto |
| `time-entries` | Apontamento; `PUT ?action=move-date`, `POST ?action=copy` (409 se faturada) |
| `invoices` | **Coração do faturamento** (`calcContrato`, `calcAgenda`, `?action=preview`, `GET ?action=pending`); cria receivable; reapura a competência (best-effort) |
| `receivables` | PATCH `pago` gera payables; `estorno` reverte |
| `payables-victor` | Lista/breakdown (`?breakdown=true`); `?action=pagar-distribuido` (pool), `pagar-com-rateio` (prévia por padrão, `aplicar:true` grava), `calcular-distribuicao` (só leitura), `compensacoes`, `rastreamento`, `pagar-compensacao` |
| `payables-fabricio` | Lista + demonstrativo; compensação |
| `payable-payments` | Pagamentos múltiplos; DELETE aceita `id` ou `ids[]` e desfaz abatimento fiscal |
| `fiscal-obligations` | `?action=apurar`, `recalcular` (prévia; `aplicar:true`), `lancar-guia`, `corrigir-escritorio`, `distribuir`, `estornar-distribuicao`; GET com `calculo` (memória) |
| `fiscal-payments` | Quitação da guia; `paid_amount` sempre re-somado |
| `export-os`, `export-payables-fabricio` | Excel (export espelha TODO o recorte da tela, inclusive ocultar R$ 0,00) |
| `admin` | `?action=estornar-periodo` (`dry_run` padrão), `migrate-billing-type` |
| `settings` | Parâmetros fiscais da empresa |
| `processes` | Gestão de Processos (`?action=` list/get/create/update/delete-project, set-clients (+ `units` opcional, uma transação), set-units, create/update/delete/reorder-stages, toggle-check/check-all-stage (com `unit_id`), set-client-status (parcial), list-units/create-unit/update-unit) |
| `nfse-*` | Emissão/substituição/lista/validação da NFS-e |

**Legado/morto:** `finance.js` (não usar), `contract-months.js` (calculador antigo), endpoints `setup-*`/`migrate-*` one-off.

---

## 5. Telas (`/src/pages/`) — detalhes → hist. §3

`/` Dashboard · `/demands` · `/email-rules` · `/time-entries` (apontamento, calendário com arrastar/soltar) ·
`/financial-rules` · `/contracts` · `/processos` (Gestão de Processos: projetos × etapas × check por cliente) · `/financial` (A Receber, Pagar Fab, **Pagar Victor** com visões 📋 Tabela /
🗂️ Cards / 🔎 Rastreio, Histórico; toggle competência/fiscal/caixa) · `/fiscal` (apuração) · `/billing` (faturamento).

### Tema claro/escuro (tokens)
Cores neutras são tokens (`tailwind.config.js` → CSS vars em `src/index.css`): `bg-bg`, `bg-surface`,
`bg-surface-2..4`, `bg-sidebar`, `border-border(-strong|-stronger)`, `text-text`, `text-text-1..3`, `text-muted`,
`text-subtle`, `text-faint(est)`, `text-victor`, `text-fabricio` (+ `primary/success/danger/warning`).
- **Não usar `bg-gray-*`/`text-gray-*`** em código novo.
- Destaque é par: `text-red-700 dark:text-red-400`, `bg-amber-50 dark:bg-amber-500/10`.
- `text-white` só sobre fundo colorido sólido. Card/modal: `bg-surface shadow-sm dark:shadow-none border border-border`.

---

## 6. Regras do motor financeiro

### Princípio geral: um dono por número
Toda fórmula tem **uma** implementação em `lib/`, usada por backend, prévia e explicação. Nunca
reimplementar no browser ou "do lado da explicação" (foi assim que o pró-labore teve três donos e três
valores). Prévia sempre vem do backend (`aplicar:false`) — prévia e gravação divergindo é a classe de bug
mais recorrente do projeto.

### Dois impostos distintos
1. **`tax_percentage`** — provisão do imposto real (7%). Desconta do bruto **antes** do split.
2. **`tax_client_percent`** — cobrado do cliente por fora (gross-up). NF−base vai **100% ao Victor**.

### Contrato fixo (`contract`/`mensal`) — `calcContrato`
```
NF       = tax_client_percent > 0 ? base / (1 - tcp/100) : base;  diffNF = NF - base → Victor
Victor   = victor_fixed + (base - victor_fixed) × victor_pct + diffNF
Fabrício = (base - victor_fixed) × fabricio_pct     (imposto real sai da parte do Victor)
```
### Por hora (fatura `agenda`) — `calcAgenda`
```
bruto = hourly_rate × horas;  liquido = bruto − bruto × tax%
restante = liquido − victor_fixed_per_hour × horas
Victor = fixo + restante × victor_pct + diffNF;  Fabrício = restante × fabricio_pct
```
- Split lido de `remainder_*_pct` (contrato, fallback regra). Nunca presumir 50/50 nem `lucro/2`.
- Deslocamento faturado: 100% Victor, fora do split (`lib/time-entry-calc.js`).
- `calcular()` do apontamento vive em `lib/time-entry-calc.js` (puro) e é importado pela tela.

### Tipo de cobrança (`lib/billing-type.js`) → hist. §4
`hora` (horas × taxa) · `diaria` (`daily_rate` × datas distintas; cada OS grava sua cota — `recalcularDia()`
regrava a data inteira) · `projeto` (`monthly_fixed_value` 1× por competência; `fixoMensalJaFaturado()`
responde 409 numa segunda fatura). `is_net_value`: valor é líquido, NF = líquido ÷ (1−%); `nf_value_override`
via `nfAutomatica()`/`nfOverride()`.

### Regra financeira vem do CONTRATO
`contratoComRegra()` (`lib/financial-rule.js`) via `contracts.financial_rule_id`. **Nunca**
`financial_rules WHERE client_id = X LIMIT 1` (Bokada tem duas regras; a heap sorteava). Sem contrato → 422.
Contrato hora/dia: valores vêm da regra e só fatura pela Agenda (Contrato → 400). Mensal/projeto: o contrato
manda (`lib/contract-rule.js`).

### Fluxo de faturamento
1. `invoices` POST → cria `receivable` (`origin='faturamento'`) e reapura a competência de emissão (mês inteiro, nunca por NF).
2. Receber pago → cria `payables_victor` + `payables_fabricio` (`origin='faturamento'`).
3. Registros `origin='faturamento'` são protegidos (403): remover = estornar fatura/recebimento.
4. Estorno bloqueia se payable já pago; chama `desfazerAbatimentoFiscal()` (`lib/fiscal-unlink.js`) **antes** de apagar (unidade de reversão = mês).
5. Status de pagamento: soma 0 → pendente; parcial; ≥ total → pago (`PAID_EPSILON`, `lib/payment-status.js`).

### A faturar (`GET /api/invoices?action=pending`, `lib/billing-pending.js`)
Visão calculada, nunca gravada. Agenda: OS de contrato hora/dia fora de todo `time_entry_ids`, agrupada por contrato + mês da OS, valor via `calcularFaturaAgenda`. Contrato: fixo ativo (`mensal|contract`) sem fatura no mês (`contract_id` + month/year; legada sem contrato do mesmo cliente cobre), em todo mês M com início (criação ou 1ª fatura) ≤ M ≤ fim — **sem teto no mês corrente** (Jan/2027 já aparece em Dez/2026; sem fim = todos os meses), via `calcContrato`. Virtual: nada é gravado; o "+ Mês" (`contract_months`) não participa nem duplica. `requires_nf` = `contracts.require_nf` (não existe flag em `financial_rules` — decisão do Victor, 2026-12-03). O "Faturar" da tela manda os mesmos ids ao POST.

### Contrato avulso (`billing_type='avulso'`, `lib/contract-avulso.js`)
Cobrado só nos meses de `contract_schedule` (`contract_id, year, month, amount NULL = valor do contrato, notes`; migração `POST /api/admin?action=migrate-contract-avulso`). Cálculo = `calcContrato(ct, { base: valor do mês })` — sem `base`, idêntico ao de sempre. POST/PUT de fatura: mês fora do calendário → 422; mês já faturado → 409; `contract_value_used` ≠ calendário → 409. Calendário: `PUT /api/contracts?action=schedule` substitui o ano; mês com fatura não sai nem muda de valor (409). Origem "contrato" no A faturar: todo mês do calendário sem fatura, **sem teto no mês corrente** (futuro incluído, igual ao mensal), até o fim do contrato (abaixo). POST/PUT de fatura não recusa mês futuro do calendário.

### Encerramento de contrato (`lib/contract-end.js`)
Fim = `contracts.end_year/end_month` (último mês cobrável). **Vigência** = fim gravado pelo Salvar da edição (POST/PATCH aceitam `end_month/end_year`; ausente preserva, vazio = sem fim, 409 se antes da última fatura) com o contrato ainda ativo. **Encerrado** = fim + `is_active=false` (`contratoEncerrado`) + `ended_at`, `end_reason`; migração `POST /api/admin?action=migrate-contract-end`. `PATCH /api/contracts?action=encerrar` (409 se o fim for anterior à última fatura do contrato; no avulso apaga do calendário os meses após o fim SEM fatura) e `?action=reativar`. A faturar e `victor-momentos` consideram `is_active OR end_year`, até o fim (mensal e avulso no A faturar: sem teto no mês corrente; `victor-momentos` ainda até MIN(mês corrente, fim)); OS já lançadas em contrato encerrado continuam pendentes. Encerrado ou com vigência vencida sai dos seletores de lançamento novo (`contratoSelecionavel(ct, hoje)`) e só aparece "(encerrado)" na edição de registro que já o usa. `is_active=false` sem fim = desativado antigo, fora de tudo. A edição do contrato não manda mais `is_active` (preserva).

### Apuração fiscal → hist. §1 e §4
- `calcularApuracao()` é o núcleo único de `?action=apurar` e da memória de cálculo. RBT12/folha de 12 meses, Fator R (`>= 0.28 − 1e-9`, `FATOR_R_EPSILON`), DAS, INSS (11% do pró-labore), honorários.
- Agrupa NFs por **`emission_date`** (`faturasDoMes`). Mês sem faturamento é apurado (INSS do piso + honorários; sem DAS).
- Rateio por cliente proporcional à NF em `fiscal_allocations`; o resíduo de centavo vai na maior fatia (`ratear`).
- Contrato **sem NF** (`require_nf=false`, hoje Minas): fora de toda base fiscal; continua elegível como origem de caixa, mas vai para o **fim da fila** de consumo e fora da tabela tabulada.
- Linhas `origin='fiscal'` em `payables_victor` (`lib/fiscal-lines.js`) são **marcadores de leitura**: fora de `candidatosDisponiveis()`, totais e distribuição.

### Redistribuição / absorção (`lib/fiscal-redistribution.js`) — **Opção 2 vigente**
- `ABSORVER_IMPOSTO_NO_PAYABLE = true` (decisão do Victor, 2026-08-15): excedente do imposto real sobre a provisão é descontado do Victor — **lucro primeiro, depois serviço**; o que não couber vira `capital_proprio` (nunca payable negativo).
- Idempotente: delta medido contra o baseline da **fatura**. Fabrício nunca é tocado. Prévia por padrão; payable com pagamento trava (409).
- Cascata (`cascataDoLucro()`) parte de `victor_profit + victor_tax_diff + tax_amount` (lucro bruto), não do líquido.
- Absorção rastreada em `payment_sources` (`destination_category='impostos'`, `payment_id NULL`, pode ser **negativa** = devolução), gravada só no `?action=recalcular` com `aplicar`, nunca em função pura chamada por GET.
- Pagar imposto pelo rateio (`pagar-com-rateio`): a fatia rateada **não debita o payable** (`sem_debito`; já foi absorvida); só o excedente desce Lucro → Serviço.

### Hipóteses únicas da cascata (não divergir)
- **O lucro é consumido primeiro** — `quebrarPago`, `prepararCandidatos`, `aplicarDelta`, trilha de origem.
- Ordem de consumo do pool (`ordenar()` em `lib/victor-distribution.js` ⇄ `sortedPending` em `Financial.jsx`, espelhos): com NF antes de sem NF; competência ASC; Pharmalog desempata.
- Ordem de categorias (`ORDEM_CATEGORIA` ⇄ `ORDEM_LINHAS`): `honorarios → das → inss → escritorio → pro_labore → lucros → demais`. "Escritório" na tela = kind `honorarios`; kind `escritorio` é legado sem rateio.
- Modos: **imposto** (Honorários/Escritório/DAS/INSS: própria linha → Lucro → Serviço); **trabalho** (Pró-labore/Lucros/Demais: Lucro → Serviço). Imposto não abate linha de outro imposto.
- Teto de caixa: `curKey = max(mês de caixa do paid_at, reference_*)` — nunca recortar por competência. Pool vazio → 422.
- Âncora do rateio é a **nota** (`invoice_id`), não o mês.
- Ao mudar rótulos de categoria: `CATS` (`lib/victor-distribution.js`) **e** `ALL_VICTOR_CATEGORIES` (`Financial.jsx`) juntos.
- `receber − impostos` **não** é subtotal válido (payable já é líquido).

### Compensação do Fabrício (`lib/fabricio-compensation.js`)
Lançamento quitado sem caixa; crédito vira linha em `payment_sources` (`compensation_fabricio`, `payment_id NULL`).
**Nenhum `payables_victor` é criado.** Valida contra `paid_amount`; limpa antes de gravar; `limparCompensacao`
no estorno/desmarcar. Recusa do restante = segunda linha. Uso do crédito (`pagar-compensacao`) só no mesmo
cliente, sem consumo parcial.

### NFS-e — regras fiscais (→ hist. §4 "dCompet" e "Tomador")
- **`dhEmi` e `dCompet` saem do MESMO instante**: `instanteEmissaoDPS()` (`lib/nfse-xml-builder.js`) = agora − `DPS_DHEMI_MARGEM_SEG` (120 s, env `NFSE_DHEMI_MARGEM_SEG`). A margem evita **E0008** (relógio da Vercel à frente do SEFIN; DPS 70, 09/12/2026). `dCompet = dataISO(instante)` (fuso São Paulo); **nunca** `toISOString().slice(0,10)`. Usar `emission_date` no dhEmi gera **E0015**. Teste: `lib/nfse-dhemi.test.js`.
- E0008 na emissão/substituição → mensagem "Diferença de relógio com a SEFIN…" e o número volta ao contador por compare-and-set (`devolverNumeroDPS`, `lib/nfse-operations.js`).
- A DPS é montada e assinada a cada chamada; o "Confirmar e transmitir" não reaproveita o XML da prévia. Numeração em `numeroDPS()` (`lib/nfse-operations.js`), usada por `nfse-emit` e `nfse-substituir`: a **prévia só lê** o contador (nº provisório = ultimo + 1, `numero_provisorio: true`, a tela mostra "(provisório — confirmado na transmissão)"); **só a transmissão** reserva com `UPDATE … + 1 RETURNING`. A prévia não grava `nfse_operations` nem `nfse_emissions`. Buracos antigos (59, 61, 63, 66, 68, 70…) ficam como estão. Teste: `lib/nfse-dps-numero.test.js`.
- `invoices.competencia` é gravada **só após sucesso** da transmissão e **não é lida** na emissão. Histórico por nota em `nfse_emissions.competencia`; status do documento em `nfse_emissions.status` — **não** tocar `invoices.status`.
- **Substituição mantém a competência, tomador e valor da ORIGINAL**: Simples ME/EPP (`opSimpNac` 2/3, Lumen) → SEFIN recusa com **E0063** se mudar (`SIMPLES_TRAVADO`).
- `emission_date` continua sendo a competência fiscal (apuração), independente do `dCompet`.
- **Leiaute da DPS é configuração por ambiente** (`nfse_emitter_settings.leiaute_dps_prod` = `nt004`, `leiaute_dps_homolog` = `nt009`), regra única em `lib/nfse-ibscbs.js`. `nt004` sem grupo IBSCBS = XML byte a byte igual ao anterior (`versao="1.00"`). `nt009` (NT 009, só na produção restrita em 12/2026): `versao="1.01"`, `finNFSe` após `tpEmit`, `indDest` após `</toma>`, `cNBS` **antes** de `xDescServ` — sem isso, E1235. Trocar o de produção na tela quando a SEFIN implantar. XSDs oficiais em `docs/nfse-schemas/`.
- **Grupo IBSCBS:** `ibscbs_mode` `off|voluntario|auto` (auto = competência ≥ 2027-01-01). Trava **tudo-ou-nada** (CST, cClassTrib, cIndOp, indFinal, indDest) no builder, no setup-check e nas rotas — antes de consumir o número da DPS. A DPS não leva alíquota: quem calcula é a SEFIN. Auditoria em `nfse_operations` (`leiaute_dps`, `ibscbs_enviado`, `ibscbs_cst`, `ibscbs_cclasstrib`). `ptottrib_sn` alimenta o `pTotTribSN` (vazio = 0.00). Teste: `lib/nfse-ibscbs.test.js` (transmite em homologação).
- **Tomador condicional:** `COALESCE(invoice_client_id, client_id)` — escrito por extenso em `nfse-emit`, `nfse-substituir`, `nfse-setup-check`, `nfse-list`, `nfse-operations` (mudar os cinco juntos). Muda **só** o destinatário; rateio, regra e payables seguem `client_id`. A fatura congela o tomador (e `require_nf`) na emissão.

---

## 7. Contratos e regras no banco

| id | Cliente | billing_type | rule_id | tax_client_% | tax_% |
|----|---------|--------------|---------|--------------|-------|
| 1 | SteelDek | contract | 6 | 9,20 | 7 |
| 2 | Pharmalog/ANB | hora | 5 | 0 | 7 |
| 3 | Eurofral | hora | 7 | 0 | 7 |
| 4 | Minas Distribuicao (sem NF) | hora | 10 | 0 | 7 |
| 5 | Bokada(Renato) 85 | hora | 8 | 0 | 7 |
| 6 | Enpla (Atria) | hora | 9 | 0 | 7 |

Regras: #5 Pharmalog 115/100 50/50 · #6 SteelDek 1600/800 50/50 · #7 Eurofral 156/100 50/50 ·
#8 Bokada 85/85 100/0 · #9 Enpla 90/90 100/0 · #10 Minas 115/115 100/0 · #12 Bokada projeto 50/50.
Conferir sempre no banco — a tabela pode estar defasada.

---

## 8. Workflow e convenções

1. Victor descreve → Claude.ai gera prompt técnico → Claude Code implementa em `C:\projetos\gestao_serv` → push em `main` faz deploy.
2. Prompts terminam com "Build, commit e push ao finalizar." — **ao terminar: `npm run build`, commit e push.**
3. **Confirmar lógica financeira com Victor antes de implementar mudança de cálculo.** Decisões ratificadas não se reabrem sem decisão nova.
4. Windows: PowerShell primário (cmdlets nativos); Bash com sintaxe POSIX. Lint: `npm run lint`.
5. Migração: endpoint temporário em `/api/` contra o `DATABASE_URL` do `.env`, confirmar e remover — sem commitar.
6. Testes rodam contra o Neon de **produção**: só limpam o que o próprio teste criou.
7. Ao investigar "bug" de valor, conferir primeiro o histórico em `payable_payments` e `docs/historico.md` — várias denúncias recorrentes eram leitura (saldo × total devido, rateio × saldo, filtro de mês do modal Receber).
8. Ao documentar etapa nova: regra vigente curta aqui, narrativa/investigação em `docs/historico.md`.

### Pendências abertas (lista completa → hist. §6)
- RBT12 do card "Previsão de Impostos" ainda anualiza um mês e agrupa por `month`, não por `emission_date` — decisão do Victor.
- `?action=pagar-distribuido` ainda aceita categorias fiscais (debita saldo sem quitar guia) — decisão pendente.
- Lumen IMAP; migrations de `time_entries.contract_id`/`contracts.financial_rule_id` antigos; unificar `contract-months.js`; regras para Nutribom, LecaCau, Hidronorth e Imperium; rotacionar senha do banco; DNS.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
