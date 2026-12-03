# Graph Report - gestao_serv  (2026-12-03)

## Corpus Check
- 188 files · ~518,532 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 1335 nodes · 2823 edges · 86 communities (67 shown, 19 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 22 edges (avg confidence: 0.76)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `494f5194`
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
- exceljs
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
- Demands.jsx
- mailparser
- tipoDaRegra
- victor-tabulado.js
- nfse-setup-check.test.js
- NFSeAcoesModal.jsx
- admin.js
- billing-pending.js
- anexo_viii-tabela-correlacao-v01-02-00-20261026_ccf1d3ec.md
- README.md
- anexo-c-indop-ibscbs-snnfse-v1.01_9a362079.md
- anexovii-indop_ibscbs_v1-03-00-nt009_ffa157ef.md
- nf-override.test.js
- EmailRules.jsx

## God Nodes (most connected - your core abstractions)
1. `requireAuth()` - 80 edges
2. `react` - 31 edges
3. `r2()` - 31 edges
4. `tipoDaRegra()` - 30 edges
5. `3. Banco de dados — tabelas, colunas e tipos` - 24 edges
6. `handler()` - 21 edges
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

## Communities (86 total, 19 thin omitted)

### Community 0 - "main.jsx"
Cohesion: 0.24
Nodes (8): baixar(), handler(), ROTULOS_OPERACAO, STATUS_OPERACAO, chamar(), criados, sql, TOKEN

### Community 1 - "dependencies"
Cohesion: 0.06
Nodes (30): 1.1 `contracts`, 1.2 `financial_rules`, 1.3 `invoices` — como referencia regra/contrato, 1.4 Índices — panorama, 1.5 ⚠️ CLAUDE.md está defasado, 1. Schema Neon — DDL atual, 2.1 `api/contracts.js`, 2.2 `api/financial-rules.js` (+22 more)

### Community 2 - "devDependencies"
Cohesion: 0.12
Nodes (17): autoprefixer, oxlint, devDependencies, autoprefixer, oxlint, postcss, tailwindcss, @types/react (+9 more)

### Community 3 - "Financial.jsx"
Cohesion: 0.10
Nodes (20): 4. Regras de negócio — histórico detalhado, 🐞 A regra financeira vinha do cliente, sorteada pela heap — corrigido 2026-08-10, Cascata do lucro persistida — 2026-07-30, Composição fiscal na aba Pagar Victor — 2026-07-28, Contrato sem NF (`require_nf = false`) — 2026-07-27, `dCompet` = dia da transmissão (`invoices.competencia`) — 2026-09-02, Demonstrativo do Fabrício (`lib/fabricio-breakdown.js`) — 2026-08-05, Lançar as guias do contador pelo `/financial` — 2026-07-28 (+12 more)

### Community 4 - "6. Regras de negócio financeiro"
Cohesion: 0.08
Nodes (71): acumular12(), apurar(), brl(), calcularApuracao(), chaveCompetencia(), chaveOrdinal(), contextoRedistribuicao(), corrigirEscritorio() (+63 more)

### Community 5 - "payables-victor.js"
Cohesion: 0.06
Nodes (36): 1. Visão geral, 2. Empresas e clientes, 3. Banco de dados — tabelas, colunas e tipos, 7. Contratos existentes no banco, 8. Workflow de desenvolvimento, CLAUDE.md — Contexto do Projeto gestao_serv, Clientes Imperium (company_id = 2), Clientes Lumen (company_id = 1) (+28 more)

### Community 6 - ".oxlintrc.json"
Cohesion: 0.17
Nodes (17): companies, Layout(), useNotifications(), clearToken(), getToken(), getUser(), installFetchInterceptor(), isLoggedIn() (+9 more)

### Community 7 - "Financial.jsx"
Cohesion: 0.07
Nodes (26): CopyButton(), ALL_VICTOR_CATEGORIES, BREAKDOWN_CATEGORIA_MOTOR, BREAKDOWN_CATEGORIAS, BREAKDOWN_LABEL, CAT_LABEL, DIST_ENTRADA_LINHA, DIST_KIND_LINHA (+18 more)

### Community 8 - "valorDevido"
Cohesion: 0.21
Nodes (20): apurarCompetencia(), calcAgenda(), calcContrato(), calcPorUnidade(), calcProjeto(), calcularFaturaAgenda(), competenciaDaFatura(), fixoMensalJaFaturado() (+12 more)

### Community 9 - "payable-payments.js"
Cohesion: 0.08
Nodes (32): handler(), parseCompanyIds(), handler(), splitPct(), handler(), handler(), handler(), handler() (+24 more)

### Community 10 - "time-entries.js"
Cohesion: 0.21
Nodes (19): apontamentoArrastavel(), calcularHoras(), copiarApontamento(), EMPRESAS, handler(), inserirLancamento(), lancarEmLote(), moverData() (+11 more)

### Community 11 - "taxCalc.js"
Cohesion: 0.19
Nodes (17): handler(), booleano(), camposDoContrato(), COLUNAS_NORMALIZADAS, COLUNAS_TEXTO, idOuNull(), numero(), patchDoContrato() (+9 more)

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
Cohesion: 0.05
Nodes (46): adulterado, assinado, attrs, cert, { certificatePem }, chamar(), comCpf, doc (+38 more)

### Community 18 - "Diagnóstico — "a cascata está zerando o saldo do Pharmalog com os impostos""
Cohesion: 0.18
Nodes (10): 1. Em qual arquivo/função os impostos entram na cascata?, 2. Qual é a ordem de consumo hoje?, 3. Os impostos têm flag/status diferente dos outros?, 4. Para corrigir, o que precisa mudar?, Achado secundário (bug real, independente), Arquivos a tocar quando a decisão vier, Diagnóstico — "a cascata está zerando o saldo do Pharmalog com os impostos", Estado real hoje (produção, 01/2026) (+2 more)

### Community 19 - "email-ingest.js"
Cohesion: 0.07
Nodes (27): handler(), assinaturaConfere(), config, EVENTO_DE, handler(), lerCorpoCru(), MAPA_STATUS, at (+19 more)

### Community 20 - "dependencies"
Cohesion: 0.12
Nodes (17): axios, imap-simple, @neondatabase/serverless, node-forge, nodemailer, dependencies, axios, imap-simple (+9 more)

### Community 22 - "Billing.jsx"
Cohesion: 0.15
Nodes (16): cnpjValido(), handler(), mapearCNPJ(), ouNulo(), soDigitos(), chamar(), formulario, m (+8 more)

### Community 23 - "taxCalc.js"
Cohesion: 0.12
Nodes (16): ⚠️ "A cascata parou no meio do Pharmalog" — não parou (2026-08-15), ⚠️ ABSORVEU não é consumo — o lucro que o imposto comeu, Breakdown por cliente na aba Pagar Victor (`lib/victor-breakdown.js`) — 2026-08-10, Contrato sem NF vai para o fim da fila de consumo — 2026-08-12, "Distribuição do saldo" em cascata — 2026-08-10, "Distribuição do saldo" virou tabela com cascata condicional — 2026-08-12, Expandir e estornar no card "Valores pagos" — 2026-08-12, "Fev aparecendo em Jan" NÃO é o filtro — 2026-08-10 (+8 more)

### Community 24 - "Financial"
Cohesion: 0.20
Nodes (12): aplicarDados(), useCNPJConsulta(), CAMPOS_FISCAIS, Clientes(), COMPANIES, DE_PARA_CNPJ, emptyForm, CAMPOS_TEXTO (+4 more)

### Community 25 - "package.json"
Cohesion: 0.20
Nodes (9): name, private, scripts, build, dev, lint, preview, type (+1 more)

### Community 26 - "scripts"
Cohesion: 0.06
Nodes (63): BILLING_STATUS, FILTROS_FATURAMENTO, GRUPO_DO_STATUS, GRUPO_FATURAMENTO, grupoDoStatus(), GRUPOS_CARD, statusFaturamento(), casos (+55 more)

### Community 27 - "exceljs"
Cohesion: 0.28
Nodes (13): CAMPOS, handler(), numero(), soDigitos(), texto(), configIBSCBS(), deveEnviarIBSCBS(), faltantesIBSCBS() (+5 more)

### Community 28 - "node-forge"
Cohesion: 0.20
Nodes (12): react, brl(), MOTIVOS, NFSeAcoesModal(), brl(), NFSeEmitirModal(), brl(), NFSeReemitirModal() (+4 more)

### Community 29 - "react-dom"
Cohesion: 0.20
Nodes (10): buscar(), handler(), HOSTS, handler(), sql, token, nomeArquivo(), recusa() (+2 more)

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
Cohesion: 0.07
Nodes (29): 1. Visão geral, 2. Empresas e clientes, 3. Banco de dados, 4. APIs principais (`/api/`) — tabela completa → hist. §2, 5. Telas (`/src/pages/`) — detalhes → hist. §3, 6. Regras do motor financeiro, 7. Contratos e regras no banco, 8. Workflow e convenções (+21 more)

### Community 40 - "@neondatabase/serverless"
Cohesion: 0.18
Nodes (24): CANCELAVEIS, handler(), handler(), consultarPortal(), handler(), handler(), SIMPLES_TRAVADO, SUBSTITUIVEIS (+16 more)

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
Cohesion: 0.19
Nodes (18): valoresDaRegra(), brl(), camposDaRegra(), divergenciasDaRegra(), faturaPelaAgenda(), num(), rotuloDaRegra(), chamar() (+10 more)

### Community 55 - "dotenv"
Cohesion: 0.60
Nodes (3): bufferParaBase64(), dataBR(), NFSeSettings()

### Community 59 - "Financial"
Cohesion: 0.20
Nodes (12): base(), alocarCascataDist(), cents(), Financial(), modoDaCategoria(), parseNotesToAmounts(), proportionalCats(), RECEIVE_INPUTS (+4 more)

### Community 60 - "FiscalObligations.jsx"
Cohesion: 0.24
Nodes (7): dataBR(), FiscalObligations(), fmt(), KIND_ICON, months, STATUS_STYLE, tudoQuitadoSemGuia()

### Community 61 - "nfse-competencia.test.js"
Cohesion: 0.25
Nodes (4): emissoesCriadas, HOJE, sql, token

### Community 62 - ".oxlintrc.json"
Cohesion: 0.25
Nodes (7): plugins, rules, react/only-export-components, react/rules-of-hooks, $schema, oxc, warn

### Community 63 - "nfse-emitter-settings.js"
Cohesion: 0.25
Nodes (6): attrs, cert, info, keys, p12Der, pfxBuffer

### Community 64 - "MemoriaCalculo.jsx"
Cohesion: 0.13
Nodes (15): 1. Banco — apuração fiscal e rastreamento, `?action=pagar-compensacao` — usar o crédito, Apuração fiscal (DAS/INSS/Honorários) — criadas 2026-07-25, Cascata de origem ao pagar imposto — rateio → Lucro → Serviço (2026-08-15), Compensação do Fabrício (`lib/fabricio-compensation.js`) — 2026-08-15, "Distribuir guia pelo rateio" na visão Cards — 2026-08-15, `fiscal_allocations` — rateio por cliente, `fiscal_obligations` — o que a empresa deve, por competência (+7 more)

### Community 65 - "NFSeADNClient"
Cohesion: 0.22
Nodes (3): NFSeADNClient, sql, token

### Community 66 - "MemoriaCalculo.jsx"
Cohesion: 0.53
Nodes (4): fmt(), MemoriaCalculo(), Passo(), KIND_LABEL

### Community 67 - "Clientes.jsx"
Cohesion: 0.06
Nodes (79): handler(), periodFromDate(), recalcParent(), TABLES, calcularDistribuicao(), estornarSessao(), handler(), pagarCompensacao() (+71 more)

### Community 69 - "Os três momentos do imposto (`lib/victor-momentos.js`) — 2026-08-11"
Cohesion: 0.50
Nodes (4): Histórico de pagamentos e caixa futuro, Momento 1 puro: o que ainda não virou nota, O que NÃO foi criado, Os três momentos do imposto (`lib/victor-momentos.js`) — 2026-08-11

### Community 70 - "nfse-events.js"
Cohesion: 0.29
Nodes (7): handler(), registrarOperacaoLocal(), chamar(), criados, criarEmissao(), sql, TOKEN

### Community 71 - "dotenv"
Cohesion: 0.25
Nodes (7): Sheet: AJUSTE_BC_REPERCUSSÃO, Sheet: EXPORTACAO_EMISSÃO_NFS-e, Sheet: LEIAUTE DPS_NFS-e - RT, Sheet: MUN.INCID_INFO.SERV., Sheet: NFS-e_AJUSTE_LEIAUTE, Sheet: RN DPS_NFS-e, Sheet: RN_RECEPCAO_DPS

### Community 72 - "Demands.jsx"
Cohesion: 0.50
Nodes (3): Demands(), STATUS_COLORS, STATUS_OPTIONS

### Community 74 - "tipoDaRegra"
Cohesion: 0.19
Nodes (17): handler(), camposDaRegra(), handler(), numOrNull(), splitPct(), cotaDaDiaria(), dividirEmCotas(), nfOverride() (+9 more)

### Community 75 - "victor-tabulado.js"
Cohesion: 0.33
Nodes (5): Sheet: EXPORTACAO_EMISSÃO_NFS-e, Sheet: LEIAUTE DPS_NFS-e, Sheet: MUN.INCID_INFO.SERV., Sheet: RN DPS_NFS-e, Sheet: RN_RECEPCAO_DPS

### Community 76 - "nfse-setup-check.test.js"
Cohesion: 0.18
Nodes (8): handler(), nomes, sql, src, token, verificarSetup(), sql, token

### Community 77 - "NFSeAcoesModal.jsx"
Cohesion: 0.50
Nodes (4): 2. APIs ativas (tabela completa), 4. APIs ativas (`/api/`), 🔒 Autenticação (obrigatória em endpoints novos), Endpoints de setup/migração one-off (standalone)

### Community 78 - "admin.js"
Cohesion: 0.27
Nodes (10): estornarPeriodo(), handler(), migrateBillingType(), migrateIbscbs(), migrateNfOverride(), num(), handler(), handler() (+2 more)

### Community 79 - "billing-pending.js"
Cohesion: 0.28
Nodes (11): chave(), competenciasDoContrato(), n(), origemDaCobranca(), ORIGENS, r2(), ROTULO_ORIGEM, hoje (+3 more)

### Community 84 - "nf-override.test.js"
Cohesion: 0.21
Nodes (7): nfAutomatica(), osTeste, sql, temporarios, token, calcular(), splitPct()

## Knowledge Gaps
- **469 isolated node(s):** `$schema`, `oxc`, `react/rules-of-hooks`, `warn`, `DESTINATARIOS` (+464 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **19 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `requireAuth()` connect `payable-payments.js` to `main.jsx`, `Clientes.jsx`, `6. Regras de negócio financeiro`, `nfse-events.js`, `valorDevido`, `@neondatabase/serverless`, `tipoDaRegra`, `taxCalc.js`, `nfse-setup-check.test.js`, `export-payables-fabricio.js`, `time-entries.js`, `FiscalObligations.jsx`, `Clientes.jsx`, `email-ingest.js`, `Billing.jsx`, `exceljs`, `react-dom`?**
  _High betweenness centrality (0.100) - this node is a cross-community bridge._
- **Why does `react` connect `node-forge` to `imap-simple`, `payment-source-tracker.js`, `6. Regras de negócio financeiro`, `.oxlintrc.json`, `Financial.jsx`, `Demands.jsx`, `tipoDaRegra`, `FiscalObligations.jsx`, `EmailRules.jsx`, `dotenv`, `Financial`, `scripts`, `FiscalObligations.jsx`, `.oxlintrc.json`, `8. Workflow de desenvolvimento`?**
  _High betweenness centrality (0.052) - this node is a cross-community bridge._
- **Why does `signToken()` connect `payable-payments.js` to `main.jsx`, `NFSeADNClient`, `nfse-events.js`, `time-entries.js`, `nfse-setup-check.test.js`, `FiscalObligations.jsx`, `payment-source-tracker.js`, `react-dom`, `email-ingest.js`, `FiscalObligations.jsx`, `nf-override.test.js`, `Billing.jsx`, `nfse-competencia.test.js`?**
  _High betweenness centrality (0.019) - this node is a cross-community bridge._
- **What connects `$schema`, `oxc`, `react/rules-of-hooks` to the rest of the system?**
  _469 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `dependencies` be split into smaller, more focused modules?**
  _Cohesion score 0.06451612903225806 - nodes in this community are weakly interconnected._
- **Should `devDependencies` be split into smaller, more focused modules?**
  _Cohesion score 0.11764705882352941 - nodes in this community are weakly interconnected._
- **Should `Financial.jsx` be split into smaller, more focused modules?**
  _Cohesion score 0.1 - nodes in this community are weakly interconnected._