# Graph Report - gestao_serv  (2026-12-03)

## Corpus Check
- 190 files · ~525,243 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 1381 nodes · 2962 edges · 81 communities (62 shown, 19 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 24 edges (avg confidence: 0.76)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `15df9926`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- main.jsx
- dependencies
- devDependencies
- Financial.jsx
- 6. Regras de negócio financeiro
- payables-victor.js
- .oxlintrc.json
- Financial.jsx
- valorDevido
- payable-payments.js
- time-entries.js
- taxCalc.js
- CryptoManager
- export-payables-fabricio.js
- cron-nfse-check.test.js
- vercel.json
- FiscalObligations.jsx
- payment-source-tracker.js
- Diagnóstico — "a cascata está zerando o saldo do Pharmalog com os impostos"
- email-ingest.js
- dependencies
- destinoDe
- Billing.jsx
- taxCalc.js
- Financial
- package.json
- scripts
- exceljs
- node-forge
- react-dom
- react-router-dom
- 8. Workflow de desenvolvimento
- Visão 🔎 Rastreio e uso do crédito de compensação — 2026-08-15
- imap-simple
- payment-source-tracker.js
- tailwind.config.js
- CLAUDE.md — Contexto do Projeto gestao_serv
- @neondatabase/serverless
- What You Must Do When Invoked
- @xmldom/xmldom
- graphify reference: extra exports and benchmark
- graphify reference: query, path, explain
- graphify reference: add a URL and watch a folder
- graphify reference: commit hook and native CLAUDE.md integration
- graphify reference: incremental update and cluster-only
- React + Vite
- graphify reference: GitHub clone and cross-repo merge
- graphify reference: transcribe video and audio
- Clientes.jsx
- FiscalObligations.jsx
- CLAUDE.md
- extraction-spec.md
- dotenv
- billing-pending.test.js
- pdfkit
- react
- Financial
- FiscalObligations.jsx
- nfse-competencia.test.js
- .oxlintrc.json
- nfse-emitter-settings.js
- MemoriaCalculo.jsx
- NFSeADNClient
- MemoriaCalculo.jsx
- Clientes.jsx
- EmailRules.jsx
- Os três momentos do imposto (`lib/victor-momentos.js`) — 2026-08-11
- nfse-events.js
- dotenv
- EmailRules.jsx
- mailparser
- exceljs
- victor-tabulado.js
- NFSeAcoesModal.jsx
- anexo_viii-tabela-correlacao-v01-02-00-20261026_ccf1d3ec.md
- README.md
- anexo-c-indop-ibscbs-snnfse-v1.01_9a362079.md
- anexovii-indop_ibscbs_v1-03-00-nt009_ffa157ef.md

## God Nodes (most connected - your core abstractions)
1. `requireAuth()` - 80 edges
2. `react` - 31 edges
3. `r2()` - 31 edges
4. `tipoDaRegra()` - 30 edges
5. `3. Banco de dados — tabelas, colunas e tipos` - 24 edges
6. `handler()` - 22 edges
7. `signToken()` - 21 edges
8. `montarDPS()` - 21 edges
9. `4. Regras de negócio — histórico detalhado` - 21 edges
10. `handler()` - 17 edges

## Surprising Connections (you probably didn't know these)
- `chamar()` --calls--> `handler()`  [EXTRACTED]
  lib/contract-rule.test.js → api/invoices.js
- `buscar()` --indirect_call--> `partes()`  [INFERRED]
  api/nfse-download-pdf-oficial.js → src/components/LoteAgendas.jsx
- `chamar()` --calls--> `handler()`  [EXTRACTED]
  lib/nfse-emit.test.js → api/nfse-emit.js
- `XmlPrevia()` --indirect_call--> `texto()`  [INFERRED]
  src/components/XmlPrevia.jsx → api/nfse-emitter-settings.js
- `NFSeOperacoes()` --indirect_call--> `texto()`  [INFERRED]
  src/pages/Faturamento/NFSeOperacoes.jsx → api/nfse-emitter-settings.js

## Import Cycles
- None detected.

## Communities (81 total, 19 thin omitted)

### Community 0 - "main.jsx"
Cohesion: 0.15
Nodes (18): CANCELAVEIS, handler(), handler(), consultarPortal(), baixar(), handler(), NFSeADNClient, abrirOperacao() (+10 more)

### Community 1 - "dependencies"
Cohesion: 0.06
Nodes (30): 1.1 `contracts`, 1.2 `financial_rules`, 1.3 `invoices` — como referencia regra/contrato, 1.4 Índices — panorama, 1.5 ⚠️ CLAUDE.md está defasado, 1. Schema Neon — DDL atual, 2.1 `api/contracts.js`, 2.2 `api/financial-rules.js` (+22 more)

### Community 2 - "devDependencies"
Cohesion: 0.12
Nodes (17): autoprefixer, oxlint, devDependencies, autoprefixer, oxlint, postcss, tailwindcss, @types/react (+9 more)

### Community 3 - "Financial.jsx"
Cohesion: 0.05
Nodes (40): 4. Regras de negócio — histórico detalhado, ⚠️ "A cascata parou no meio do Pharmalog" — não parou (2026-08-15), 🐞 A regra financeira vinha do cliente, sorteada pela heap — corrigido 2026-08-10, ⚠️ ABSORVEU não é consumo — o lucro que o imposto comeu, Breakdown por cliente na aba Pagar Victor (`lib/victor-breakdown.js`) — 2026-08-10, Cascata do lucro persistida — 2026-07-30, Composição fiscal na aba Pagar Victor — 2026-07-28, Contrato sem NF (`require_nf = false`) — 2026-07-27 (+32 more)

### Community 4 - "6. Regras de negócio financeiro"
Cohesion: 0.07
Nodes (75): acumular12(), apurar(), brl(), calcularApuracao(), chaveCompetencia(), chaveOrdinal(), contextoRedistribuicao(), corrigirEscritorio() (+67 more)

### Community 5 - "payables-victor.js"
Cohesion: 0.08
Nodes (24): 3. Banco de dados — tabelas, colunas e tipos, `clients`, `companies`, `company_settings` (configuração fiscal por empresa), `contract_months`, `contracts`, Contrato fixo (`billing_type = 'contract'` ou `'mensal'`), Contrato por hora (`billing_type = 'hora'` / fatura `agenda`) (+16 more)

### Community 6 - ".oxlintrc.json"
Cohesion: 0.17
Nodes (17): companies, Layout(), useNotifications(), clearToken(), getToken(), getUser(), installFetchInterceptor(), isLoggedIn() (+9 more)

### Community 7 - "Financial.jsx"
Cohesion: 0.05
Nodes (48): fmt(), MemoriaCalculo(), Passo(), KIND_LABEL, ALL_VICTOR_CATEGORIES, alocarCascataDist(), BREAKDOWN_CATEGORIA_MOTOR, BREAKDOWN_CATEGORIAS (+40 more)

### Community 8 - "valorDevido"
Cohesion: 0.20
Nodes (12): aplicarDados(), useCNPJConsulta(), CAMPOS_FISCAIS, Clientes(), COMPANIES, DE_PARA_CNPJ, emptyForm, CAMPOS_TEXTO (+4 more)

### Community 9 - "payable-payments.js"
Cohesion: 0.09
Nodes (30): handler(), parseCompanyIds(), handler(), splitPct(), handler(), handler(), handler(), handler() (+22 more)

### Community 10 - "time-entries.js"
Cohesion: 0.07
Nodes (52): estornarPeriodo(), handler(), migrateBillingType(), migrateContractAvulso(), migrateContractEnd(), migrateIbscbs(), migrateNfOverride(), num() (+44 more)

### Community 11 - "taxCalc.js"
Cohesion: 0.14
Nodes (24): calendarios(), comCalendario(), encerrar(), handler(), reativar(), salvarCalendario(), conflitoComFaturados(), fimDoBody() (+16 more)

### Community 12 - "CryptoManager"
Cohesion: 0.11
Nodes (8): CryptoManager, adulterado, bufferDecrypt, bufferOriginal, { encrypted: encBin, iv: ivBin }, { encrypted: encSenha, iv: ivSenha }, senhaDecrypt, thumbprint

### Community 13 - "export-payables-fabricio.js"
Cohesion: 0.21
Nodes (19): fiscalParts(), handler(), MESES, num(), periodo(), fetchBreakdowns(), fetchPreviews(), handler() (+11 more)

### Community 14 - "cron-nfse-check.test.js"
Cohesion: 0.13
Nodes (16): destinatarioDe(), DESTINATARIOS, handler(), chamar(), hoje, naoVigente, recemVencido, botao() (+8 more)

### Community 16 - "FiscalObligations.jsx"
Cohesion: 0.08
Nodes (28): handler(), brl(), DANFSEGenerator, formatarCEP(), formatarCompetencia(), formatarData(), formatarDocumento(), ou() (+20 more)

### Community 17 - "payment-source-tracker.js"
Cohesion: 0.06
Nodes (27): URLS_ADN, URLS_SEFIN, adulterado, assinado, attrs, cert, { certificatePem }, chamar() (+19 more)

### Community 18 - "Diagnóstico — "a cascata está zerando o saldo do Pharmalog com os impostos""
Cohesion: 0.18
Nodes (10): 1. Em qual arquivo/função os impostos entram na cascata?, 2. Qual é a ordem de consumo hoje?, 3. Os impostos têm flag/status diferente dos outros?, 4. Para corrigir, o que precisa mudar?, Achado secundário (bug real, independente), Arquivos a tocar quando a decisão vier, Diagnóstico — "a cascata está zerando o saldo do Pharmalog com os impostos", Estado real hoje (produção, 01/2026) (+2 more)

### Community 19 - "email-ingest.js"
Cohesion: 0.08
Nodes (24): assinaturaConfere(), config, EVENTO_DE, handler(), lerCorpoCru(), MAPA_STATUS, at, builder (+16 more)

### Community 20 - "dependencies"
Cohesion: 0.12
Nodes (17): axios, imap-simple, @neondatabase/serverless, node-forge, nodemailer, dependencies, axios, imap-simple (+9 more)

### Community 22 - "Billing.jsx"
Cohesion: 0.15
Nodes (16): cnpjValido(), handler(), mapearCNPJ(), ouNulo(), soDigitos(), chamar(), formulario, m (+8 more)

### Community 23 - "taxCalc.js"
Cohesion: 0.19
Nodes (22): cotaDaDiaria(), nfOverride(), valoresDaRegra(), chaveMes(), conflitoDoFim(), contratoEncerrado(), fimDoContrato(), fimPadrao() (+14 more)

### Community 24 - "Financial"
Cohesion: 0.20
Nodes (16): blocoDocumento(), blocoEndereco(), blocoIBSCBS(), buscar(), camposFaltantes(), dataHoraISO(), decimal(), escaparXML() (+8 more)

### Community 25 - "package.json"
Cohesion: 0.20
Nodes (9): name, private, scripts, build, dev, lint, preview, type (+1 more)

### Community 26 - "scripts"
Cohesion: 0.06
Nodes (66): ROTULO_ORIGEM, BILLING_STATUS, FILTROS_FATURAMENTO, GRUPO_DO_STATUS, GRUPO_FATURAMENTO, grupoDoStatus(), GRUPOS_CARD, statusFaturamento() (+58 more)

### Community 27 - "exceljs"
Cohesion: 0.28
Nodes (13): CAMPOS, handler(), numero(), soDigitos(), texto(), configIBSCBS(), deveEnviarIBSCBS(), faltantesIBSCBS() (+5 more)

### Community 28 - "node-forge"
Cohesion: 0.20
Nodes (12): react, brl(), MOTIVOS, NFSeAcoesModal(), brl(), NFSeEmitirModal(), brl(), NFSeReemitirModal() (+4 more)

### Community 29 - "react-dom"
Cohesion: 0.24
Nodes (9): buscar(), handler(), HOSTS, handler(), sql, token, nomeArquivo(), recusa() (+1 more)

### Community 31 - "8. Workflow de desenvolvimento"
Cohesion: 0.28
Nodes (8): BADGES, dataHora(), ICONES, kb(), NFSeOperacoes(), STATUS, TIPOS, XmlBloco()

### Community 32 - "Visão 🔎 Rastreio e uso do crédito de compensação — 2026-08-15"
Cohesion: 0.14
Nodes (13): 10. Pendências conhecidas, 3. Telas (tabela completa), 5. Estorno e abatimento fiscal, 5. Telas (`/src/pages/`), 6. APIs legadas e pendências, 7. Texto original das seções reescritas no CLAUDE.md, 8. IBS/CBS na DPS e leiaute por ambiente — 2026-12-01, 9. APIs legadas / mortas (+5 more)

### Community 33 - "imap-simple"
Cohesion: 0.36
Nodes (7): ABERTAS, COMPANIES, Dashboard(), decimalToHHMM(), FinanceBlock(), fmt(), months

### Community 34 - "payment-source-tracker.js"
Cohesion: 0.22
Nodes (12): NFSeCancelModal(), CORES, dataHora(), ICONES, NFSeTimeline(), ACIONAVEIS, badges, brl() (+4 more)

### Community 39 - "CLAUDE.md — Contexto do Projeto gestao_serv"
Cohesion: 0.06
Nodes (32): 1. Visão geral, 2. Empresas e clientes, 3. Banco de dados, 4. APIs principais (`/api/`) — tabela completa → hist. §2, 5. Telas (`/src/pages/`) — detalhes → hist. §3, 6. Regras do motor financeiro, 7. Contratos e regras no banco, 8. Workflow e convenções (+24 more)

### Community 40 - "@neondatabase/serverless"
Cohesion: 0.09
Nodes (20): handler(), handler(), emissoesCriadas, HOJE, sql, token, sql, token (+12 more)

### Community 41 - "What You Must Do When Invoked"
Cohesion: 0.07
Nodes (26): For /graphify add and --watch, For /graphify query, For the commit hook and native CLAUDE.md integration, For --update and --cluster-only, /graphify, Honesty Rules, Interpreter guard for subcommands, Part A - Structural extraction for code files (+18 more)

### Community 43 - "graphify reference: extra exports and benchmark"
Cohesion: 0.22
Nodes (8): graphify reference: extra exports and benchmark, Step 6b - Wiki (only if --wiki flag), Step 7 - Neo4j export (only if --neo4j or --neo4j-push flag), Step 7a - FalkorDB export (only if --falkordb or --falkordb-push flag), Step 7b - SVG export (only if --svg flag), Step 7c - GraphML export (only if --graphml flag), Step 7d - MCP server (only if --mcp flag), Step 8 - Token reduction benchmark (only if total_words > 5000)

### Community 44 - "graphify reference: query, path, explain"
Cohesion: 0.33
Nodes (5): For /graphify explain, For /graphify path, graphify reference: query, path, explain, Step 0 — Constrained query expansion (REQUIRED before traversal), Step 1 — Traversal

### Community 45 - "graphify reference: add a URL and watch a folder"
Cohesion: 0.50
Nodes (3): For /graphify add, For --watch, graphify reference: add a URL and watch a folder

### Community 46 - "graphify reference: commit hook and native CLAUDE.md integration"
Cohesion: 0.50
Nodes (3): For git commit hook, For native CLAUDE.md integration, graphify reference: commit hook and native CLAUDE.md integration

### Community 47 - "graphify reference: incremental update and cluster-only"
Cohesion: 0.50
Nodes (3): For --cluster-only, For --update (incremental re-extraction), graphify reference: incremental update and cluster-only

### Community 48 - "React + Vite"
Cohesion: 0.50
Nodes (3): Expanding the Oxlint configuration, React Compiler, React + Vite

### Community 51 - "Clientes.jsx"
Cohesion: 0.44
Nodes (7): handler(), handler(), classify(), fetchEmailsFromAccount(), imperiumAccounts(), ingestAccounts(), makeImapConfig()

### Community 52 - "FiscalObligations.jsx"
Cohesion: 0.20
Nodes (21): apurarCompetencia(), calcAgenda(), calcContrato(), calcPorUnidade(), calcProjeto(), calcularFaturaAgenda(), competenciaDaFatura(), fixoMensalJaFaturado() (+13 more)

### Community 55 - "dotenv"
Cohesion: 0.60
Nodes (3): bufferParaBase64(), dataBR(), NFSeSettings()

### Community 56 - "billing-pending.test.js"
Cohesion: 0.13
Nodes (21): cent(), chave(), competenciasDoContrato(), n(), origemDaCobranca(), ORIGENS, somaPendentes(), atuais (+13 more)

### Community 59 - "Financial"
Cohesion: 0.17
Nodes (11): handler(), SIMPLES_TRAVADO, SUBSTITUIVEIS, auditoriaIBSCBS(), chamar(), CHAVE, chaveRuim, comSubst (+3 more)

### Community 60 - "FiscalObligations.jsx"
Cohesion: 0.17
Nodes (12): 1. Visão geral, 2. Empresas e clientes, 7. Contratos existentes no banco, 8. Workflow de desenvolvimento, CLAUDE.md — Contexto do Projeto gestao_serv, Clientes Imperium (company_id = 2), Clientes Lumen (company_id = 1), Dependências principais (+4 more)

### Community 61 - "nfse-competencia.test.js"
Cohesion: 0.33
Nodes (10): baseDoAvulso(), competenciasDoAvulso(), doMes(), ehAvulso(), MESES, normalizarMeses(), resumoDoAvulso(), valorDoContratoObrigatorio() (+2 more)

### Community 62 - ".oxlintrc.json"
Cohesion: 0.25
Nodes (7): plugins, rules, react/only-export-components, react/rules-of-hooks, $schema, oxc, warn

### Community 63 - "nfse-emitter-settings.js"
Cohesion: 0.25
Nodes (6): attrs, cert, info, keys, p12Der, pfxBuffer

### Community 64 - "MemoriaCalculo.jsx"
Cohesion: 0.18
Nodes (11): 1. Banco — apuração fiscal e rastreamento, `?action=pagar-compensacao` — usar o crédito, Apuração fiscal (DAS/INSS/Honorários) — criadas 2026-07-25, Compensação do Fabrício (`lib/fabricio-compensation.js`) — 2026-08-15, `fiscal_allocations` — rateio por cliente, `fiscal_obligations` — o que a empresa deve, por competência, `fiscal_payments` — quitação da guia (múltiplos pagamentos), ⚠️ OPÇÃO 1 — o imposto deixou de ser absorvido pelo Victor (2026-08-14, revertida) (+3 more)

### Community 65 - "NFSeADNClient"
Cohesion: 0.32
Nodes (6): chamar(), contrato(), novoContrato, regraPorId(), sql, token

### Community 66 - "MemoriaCalculo.jsx"
Cohesion: 0.50
Nodes (4): Cascata de origem ao pagar imposto — rateio → Lucro → Serviço (2026-08-15), "Distribuir guia pelo rateio" na visão Cards — 2026-08-15, ⚠️ OPÇÃO 2 — a absorção foi REATIVADA, agora rastreada (2026-08-15), Rastreamento da absorção (`destination_category = 'impostos'`)

### Community 67 - "Clientes.jsx"
Cohesion: 0.05
Nodes (79): handler(), periodFromDate(), recalcParent(), TABLES, calcularDistribuicao(), estornarSessao(), handler(), pagarCompensacao() (+71 more)

### Community 69 - "Os três momentos do imposto (`lib/victor-momentos.js`) — 2026-08-11"
Cohesion: 0.50
Nodes (3): Demands(), STATUS_COLORS, STATUS_OPTIONS

### Community 70 - "nfse-events.js"
Cohesion: 0.21
Nodes (12): handler(), handler(), EVENTOS, listarEventos(), registrarEvento(), ROTULOS, registrarOperacaoLocal(), chamar() (+4 more)

### Community 71 - "dotenv"
Cohesion: 0.25
Nodes (7): Sheet: AJUSTE_BC_REPERCUSSÃO, Sheet: EXPORTACAO_EMISSÃO_NFS-e, Sheet: LEIAUTE DPS_NFS-e - RT, Sheet: MUN.INCID_INFO.SERV., Sheet: NFS-e_AJUSTE_LEIAUTE, Sheet: RN DPS_NFS-e, Sheet: RN_RECEPCAO_DPS

### Community 75 - "victor-tabulado.js"
Cohesion: 0.33
Nodes (5): Sheet: EXPORTACAO_EMISSÃO_NFS-e, Sheet: LEIAUTE DPS_NFS-e, Sheet: MUN.INCID_INFO.SERV., Sheet: RN DPS_NFS-e, Sheet: RN_RECEPCAO_DPS

### Community 77 - "NFSeAcoesModal.jsx"
Cohesion: 0.50
Nodes (4): 2. APIs ativas (tabela completa), 4. APIs ativas (`/api/`), 🔒 Autenticação (obrigatória em endpoints novos), Endpoints de setup/migração one-off (standalone)

## Knowledge Gaps
- **484 isolated node(s):** `$schema`, `oxc`, `react/rules-of-hooks`, `warn`, `DESTINATARIOS` (+479 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **19 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `requireAuth()` connect `payable-payments.js` to `main.jsx`, `Clientes.jsx`, `6. Regras de negócio financeiro`, `nfse-events.js`, `@neondatabase/serverless`, `Financial`, `time-entries.js`, `taxCalc.js`, `export-payables-fabricio.js`, `FiscalObligations.jsx`, `Clientes.jsx`, `FiscalObligations.jsx`, `Billing.jsx`, `exceljs`, `react-dom`?**
  _High betweenness centrality (0.113) - this node is a cross-community bridge._
- **Why does `react` connect `node-forge` to `imap-simple`, `payment-source-tracker.js`, `6. Regras de negócio financeiro`, `Os três momentos do imposto (`lib/victor-momentos.js`) — 2026-08-11`, `.oxlintrc.json`, `Financial.jsx`, `valorDevido`, `EmailRules.jsx`, `time-entries.js`, `taxCalc.js`, `dotenv`, `scripts`, `.oxlintrc.json`, `8. Workflow de desenvolvimento`?**
  _High betweenness centrality (0.042) - this node is a cross-community bridge._
- **Why does `statusDoCertificado()` connect `cron-nfse-check.test.js` to `payable-payments.js`, `react-dom`?**
  _High betweenness centrality (0.015) - this node is a cross-community bridge._
- **What connects `$schema`, `oxc`, `react/rules-of-hooks` to the rest of the system?**
  _484 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `dependencies` be split into smaller, more focused modules?**
  _Cohesion score 0.06451612903225806 - nodes in this community are weakly interconnected._
- **Should `devDependencies` be split into smaller, more focused modules?**
  _Cohesion score 0.11764705882352941 - nodes in this community are weakly interconnected._
- **Should `Financial.jsx` be split into smaller, more focused modules?**
  _Cohesion score 0.05 - nodes in this community are weakly interconnected._