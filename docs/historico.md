# Histórico do projeto gestao_serv

> Movido do `CLAUDE.md` em 2026-12-01 (o arquivo passava de 150k caracteres). Texto **verbatim** —
> nada foi reescrito nem apagado. O `CLAUDE.md` guarda só as regras vigentes, com ponteiros para cá.

## Índice

1. Banco — apuração fiscal, redistribuição, Opções 1/2, `payment_sources`, compensação do Fabrício, visão Rastreio
2. APIs ativas — tabela completa + endpoints de setup/migração one-off
3. Telas — tabela completa + tema claro/escuro
4. Regras de negócio — histórico detalhado (tipo de cobrança, memória de cálculo, linhas fiscais, visões de data, demonstrativo do Fabrício, rateio, breakdown, distribuição do saldo, momentos do imposto, tabela tabulada, dCompet, tomador, contrato sem NF)
5. Estorno e abatimento fiscal; status `estornado`
6. APIs legadas e pendências (lista completa, incluindo as já resolvidas)
7. Texto original das seções reescritas (visão geral, clientes, schema detalhado, fórmulas, contratos, workflow)

---

# 1. Banco — apuração fiscal e rastreamento

### Apuração fiscal (DAS/INSS/Honorários) — criadas 2026-07-25

Separam três eventos que antes viviam colapsados em `payable_payments.notes`:
**apurar a obrigação**, **ratear entre clientes** e **quitar a guia**.
API em `api/fiscal-obligations.js` + `api/fiscal-payments.js`; tela em `/fiscal`.

#### `fiscal_obligations` — o que a empresa deve, por competência
`id` int · `company_id` int · `month` int · `year` int ·
`kind` varchar (`das`|`inss`|`honorarios`|`pro_labore`|`escritorio`) ·
`amount_estimated` numeric (apuração interna, via `taxCalc.js`) ·
`amount_actual` numeric (valor da guia oficial) · `base_amount` numeric (faturamento) ·
`rate_used` numeric (alíquota efetiva) · `calc_snapshot` jsonb (`{rbt12, fatorR, anexo, prolabore}` congelado p/ auditoria) ·
`due_date` date · `doc_number` varchar (nº da guia) · `paid_amount` numeric ·
`status` varchar (`previsto`|`apurado`|`parcial`|`pago`) · `notes` text ·
`created_at` timestamp · `updated_at` timestamp
> `UNIQUE (company_id, month, year, kind)` — uma obrigação por tipo/competência.
> Substituiu `victor_reserves` (4 categorias, sem cliente e sem ciclo de vida), migrada
> e removida em 2026-07-25. Os `kind` `pro_labore` e `escritorio` vieram de lá: são
> lançados à mão e o `?action=apurar` não os recalcula, então sobrevivem a reapurações.

#### `fiscal_payments` — quitação da guia (múltiplos pagamentos)
`id` int · `obligation_id` int **FK → fiscal_obligations ON DELETE CASCADE** ·
`amount` numeric · `paid_at` date · `method` varchar (`boleto`|`pix`|`darf`|`abatimento`) ·
`notes` text · `created_at` timestamp
> Espelha o padrão de `payable_payments`. `paid_at` aqui é quando a **guia** foi paga —
> distinto de `payable_payments.paid_at`, que é quando se descontou dos clientes.

#### `fiscal_allocations` — rateio por cliente
`id` int · `obligation_id` int **FK → fiscal_obligations ON DELETE CASCADE** ·
`client_id` int · `invoice_id` int (âncora da base) · `payable_victor_id` int ·
`payable_payment_id` int **FK → payable_payments ON DELETE CASCADE** ·
`amount` numeric (rateado p/ o cliente) · `provisioned` numeric (`invoices.tax_amount` original) ·
`adjustment` numeric (`amount - provisioned`, a reconciliação) ·
`from_service` numeric · `from_profit` numeric ·
`basis` varchar (`proporcional_nf`) · `created_at` timestamp
> Índice `idx_fiscal_allocations_client_obligation (client_id, obligation_id)`.
> Duas origens de linha: `basis='proporcional_nf'` (rateio criado pelo `?action=apurar`,
> sem payable) e `basis='consumo_payable'` (criada pelo `?action=distribuir`, com
> `payable_victor_id` + `payable_payment_id` preenchidos). O `payable_payment_id` é o
> que permite estornar **só** os pagamentos daquela distribuição.
> Substitui o parse de
> `payable_payments.notes` (`parseNotesToAmounts`/`proportionalCats` em `Financial.jsx`),
> que hoje infere o rateio de uma string no browser.
> `from_service`/`from_profit` passaram a ser gravados pelo `?action=recalcular`: dizem
> de onde saiu o imposto daquele cliente (o lucro absorve antes do serviço).

### Redistribuição fiscal (`lib/fiscal-redistribution.js`) — 2026-07-26

A fatura desconta uma **provisão** de imposto (`contracts.tax_percentage`, hoje 7%);
o custo **real** só se conhece na apuração (alíquota efetiva do Simples + INSS +
honorários, rateados por cliente). A diferença — que já era gravada em
`fiscal_allocations.adjustment` e **nunca lida por ninguém** — agora volta para o que
o Victor recebe, em três etapas que leem a mesma base:

| Etapa | Gatilho | Imposto real vem de |
|-------|---------|---------------------|
| 1 | fatura emitida | `invoices.tax_amount` (provisão) — é o baseline |
| 2 | `?action=apurar` | rateio de `amount_estimated` |
| 3 | `?action=corrigir-escritorio` | rateio de `amount_actual` (guia oficial) |

Regras do motor:
- **Cascata:** o lucro do Victor absorve primeiro, o serviço só depois; o que não couber
  vira `nao_coberto` (sai do capital próprio, nunca vira payable negativo).
- **Idempotente:** o delta é sempre medido contra o baseline da FATURA, nunca contra o
  payable já ajustado — recalcular duas vezes não desconta duas vezes.
- **Só Victor.** `fabricio_total` não é tocado: o percentual dele foi acordado na fatura,
  e o DAS/INSS sai do CNPJ do Victor. Mudar isso é decisão de negócio, não de código.
- **Prévia por padrão.** Nada financeiro é gravado sem `aplicar: true`; payable com
  pagamento já registrado trava a aplicação (409) até ser estornado.

### ⚠️ OPÇÃO 2 — a absorção foi REATIVADA, agora rastreada (2026-08-15)

**Decisão do Victor**, revertendo a Opção 1 do dia anterior: `ABSORVER_IMPOSTO_NO_PAYABLE`
voltou a `true`. O excedente do imposto real sobre a provisão volta a ser descontado do que
o Victor recebe — lucro primeiro, serviço no que não couber.

A flag existir foi o que tornou a volta barata: **uma linha**, e os cinco consumidores
(gravação, cascata exibida, colunas ORIGINAL/ABSORVEU, `a_redistribuir` e a conferência da
NF) voltaram juntos. As três colunas financeiras voltaram ao UPDATE de `?action=recalcular`;
sob a flag `false` elas gravariam o próprio valor da fatura, então a instrução SQL é a mesma
nos dois modos — quem decide é `absorverDelta()`.

Resultado no caso do chamado (Pharmalog jan): payable #28 voltou a **serviço 8.452,95 ·
lucro 0,00**. As 14 competências apuradas foram reprocessadas.

⚠️ **O que a volta implica, e não é código:** o imposto passa a ser pago pelo Victor
**recebendo menos**. Se a guia também for quitada com caixa (aba Pagar Victor ou /fiscal),
o mesmo tributo sai duas vezes do bolso dele. O rastreamento agora deixa isso VISÍVEL.

#### "Distribuir guia pelo rateio" na visão Cards — 2026-08-15

Digita-se o total da guia UMA vez (Escritório, DAS, INSS) e o botão **Distribuir** preenche
o campo de cada cliente com a fatia dele: Honorários 150 → Pharmalog 139,11 + Bokada 10,89.
Só preenche — quem grava continua sendo o **Pagar**, para o valor poder ser conferido.

⚠️ **O peso é o SALDO EM ABERTO, não o percentual exibido.** Duas razões:
- o percentual é arredondado a 2 casas, e `632,40 × 0,9274 = 586,49` — um centavo abaixo do
  que `fiscal_allocations` gravou; a linha ficaria "parcial" com R$ 0,01 e o centavo
  transbordaria para o Serviço (mesmo cuidado de `pesosDaCategoria()`);
- ratear sobre o DEVIDO ignoraria o já pago: com o Pharmalog quitado, digitar os 10,89 que
  faltam mandaria 92,74% para quem não deve mais nada.

⚠️ **Total igual à soma dos saldos → cada um leva o PRÓPRIO saldo**, sem multiplicação. É o
caso normal (pagar a guia inteira) e assim a soma fecha no centavo por construção, em vez de
depender do resíduo. Quando o total difere, rateia proporcional e joga o resíduo na maior
fatia — a regra de `ratear()` da apuração.

Cliente **sem NF** (a Minas) fica de fora: não tem rateio, e dar-lhe uma fatia atribuiria a
ele uma guia que a nota dele não gerou.

Verificado contra a produção, 5 cenários fechando no centavo — guia inteira nas três
categorias (dá exatamente o rateio gravado), pagamento parcial (75 de 150) e valor acima do
devido (1.000 de 632,40). E o fluxo completo em prévia, com o filtro em **janeiro**: os 6
itens saem como `rateio_fiscal`, quitam as três guias e debitam **R$ 0,00** de serviço.

#### Cascata de origem ao pagar imposto — rateio → Lucro → Serviço (2026-08-15)

Pagar **Honorários R$ 150** consome primeiro a fatia que a apuração rateou para cada
cliente — Pharmalog 139,11 + Bokada 10,89, os R$ 150 exatos — e só o que passar disso desce
para o saldo do Victor. Vale igual para DAS, INSS e Escritório.

⚠️ **O consumo do rateio NÃO DEBITA O PAYABLE, e é isso que evita cobrar o imposto duas
vezes.** Com a absorção ligada (Opção 2), o excedente do tributo JÁ foi descontado de
lucro/serviço pela redistribuição — o payable do Pharmalog já saiu de 8.795,38 para
8.452,95. Debitá-lo de novo aqui tiraria o mesmo imposto do bolso dele pela segunda vez.
A linha do rateio registra "esta fatia da guia foi paga"; o saldo por cliente cai porque
`victor-recorte` o deriva do `paid_amount` da obrigação.

O **excedente** sobre o rateio é outra coisa — dinheiro sem lastro fiscal — e esse desce
para Lucro → Serviço debitando de verdade (o passo 2 de `planejarCategoria`).

Conferido em prévia contra a produção:

| digitado | linhas | debita |
|----------|--------|--------|
| Honorários 150 | escritorio→honorarios: Pharma 139,11 + Bokada 10,89 | **0,00** |
| Honorários 200 | as duas acima + `profit` Pharma 50,00 | **50,00** |
| Honorários 100 | escritorio→honorarios: Pharma 100,00 (Pharmalog-first) | 0,00 |
| DAS 632,40 | das→das: Pharma 586,50 + Bokada 45,90 | 0,00 |

Três detalhes que sustentam isso:

- **`sem_debito`** marca a alocação do rateio. `agruparPorPayable()` e o INSERT de
  `fiscal_allocations` a ignoram — não há `payable_payments` a que amarrá-la —, e o
  rastreamento a grava com `payment_id NULL`, por INSERT direto (o `INSERT … SELECT` do
  caminho normal não casaria nada e a trilha sumiria justo no caminho novo).
- **`quitacao_direta` = o que efetivamente saiu** (rateio + o que o fallback cobriu). Se nem
  o fallback der conta, a guia é quitada só pela parte paga: gravar o valor cheio marcaria
  como pago um dinheiro que não saiu.
- **O destino é a categoria PAGA, crua**, em todas as linhas do mesmo pagamento — inclusive
  nas que transbordaram. `DESTINO_POR_CATEGORIA` deixou de ser "o destino" e virou
  `linhaDeSaldoDe()`: a linha de saldo que a categoria consome (`honorarios` → saldo de
  `escritorio`). Sem isso, um pagamento de honorários apareceria repartido entre dois
  destinos e a soma "o que saiu para os honorários" precisaria conhecer o mapa para fechar.

As validações que a especificação pedia já existiam: **422** quando a guia daquela categoria
já está quitada (`ja_quitadas`) e **422** quando o valor não cabe (`faltando`, com o motivo).

#### Rastreamento da absorção (`destination_category = 'impostos'`)

Cada absorção vira linha em `payment_sources`, com `payment_id NULL` (não é pagamento — é
redução do que se tem a receber) e uma linha por ORIGEM (lucro e serviço separados, porque
é justamente essa divisão que a cascata decide).

⚠️ **O registro NÃO mora dentro de `aplicarDelta()` nem de `cascataDoLucro()`**, como a
especificação pedia. As duas são funções puras e `lib/victor-recorte.js` as chama **a cada
GET da aba** para desenhar a cascata: um `await registrarOrigemDestino()` ali gravaria
linhas novas toda vez que alguém abre a tela. O registro mora no ponto de gravação
(`?action=recalcular` com `aplicar: true`), na mesma transação do UPDATE.

⚠️ **`destination_category = 'impostos'`, não `das`/`inss`/`escritorio`.** O valor absorvido
é o EXCEDENTE sobre a provisão — não pertence a um tributo específico, já que a provisão de
7% cobre parte de cada um. Dizer "R$ 47,05 foram para o DAS" seria atribuição inventada.

⚠️ **O valor pode ser NEGATIVO — é DEVOLUÇÃO, e quase se perdeu.** Quando o imposto real
fica abaixo da provisão (o caso comum: NF reserva 7%, Simples cobra ~6%), a sobra volta para
o lucro. Filtrar só positivos registraria os descontos e esconderia as devoluções: o payable
#45 subiu de 377,04 para 1.250,47 de lucro e nada explicaria os R$ 873,43. No conjunto
apurado o efeito líquido é **−942,46** — o imposto devolveu mais do que descontou.

Dois cuidados que custaram uma rodada de teste cada:

- **A trilha roda sobre TODOS os payables da competência, não só os que mudaram.** Ela
  descreve o ESTADO da absorção, não o evento: um payable já ajustado antes tem
  `mudou: false`, sai de `aplicaveis` e ficaria para sempre sem linha.
- **O DELETE de idempotência não olha o texto de `notes`.** A primeira versão filtrava
  `notes LIKE 'Absorção de imposto%'` e as devoluções começam com "Devolução" — não eram
  apagadas, e cada reprocessamento somava uma cópia (14 linhas viraram 17). O que identifica
  a linha é (destino `impostos`, sem pagamento) na competência do payable.

Conferido: 3 reprocessamentos seguidos mantêm 14 linhas e os mesmos valores.

### ⚠️ OPÇÃO 1 — o imposto deixou de ser absorvido pelo Victor (2026-08-14, revertida)

**Decisão do Victor.** A cascata acima continua existindo como CÁLCULO, mas não desconta
mais nada: o imposto real fica devido ao fisco e é pago com caixa. O que mandava era
`ABSORVER_IMPOSTO_NO_PAYABLE` (`lib/fiscal-redistribution.js`), hoje `false` — uma flag, e
não código removido, porque `aplicarDelta()` segue sendo a matemática correta de "quanto o
imposto comeria do lucro", que a cascata e a memória de cálculo exibem.

Eram **três** caminhos por onde o imposto chegava ao saldo do Victor, e os três foram
fechados juntos — fechar só um deixa os outros como porta dos fundos:

| ponto | onde | o que mudou |
|-------|------|-------------|
| **A** | `?action=recalcular` (`api/fiscal-obligations.js`) | `service_amount`/`profit_amount`/`total_amount` saíram do UPDATE (comentados no lugar). `recalcularInvoice` usa `absorverDelta()`, então `mudou` é false e nada é gravado |
| **B** | `?action=pagar-com-rateio` (`lib/victor-rateio.js`) | `CATEGORIAS_IMPOSTO` (das, inss, honorarios, escritorio) não passa mais pela cascata: `planejarCategoria` sai antes dos dois passos e devolve `quitacao_direta`. Zero `payable_payments`, zero `fiscal_allocations` — só `fiscal_payments` |
| **C** | `?action=distribuir` (`api/fiscal-obligations.js`) | responde **422** enquanto a flag estiver `false`. Era o "Abater do Victor" da `/fiscal`, o caminho mais silencioso dos três |

`method` do `fiscal_payments` distingue os dois mundos: **`'direto'`** (caixa próprio, novo)
× `'abatimento'` (saiu do saldo do Victor). Não é cosmético — `lib/fiscal-unlink.js` desfaz
só os de `'abatimento'`, e um pagamento em dinheiro não pode ser revertido pelo estorno de
um payable com que ele nada tem a ver.

Consequências que exigiram mudar a LEITURA junto, cada uma um jeito de a tela mentir:

- **O "pago" do imposto por cliente mudou de fonte.** Era `fiscal_allocations`
  (`consumo_payable`), que sob a Opção 1 nunca mais é criado — o card mostraria o imposto
  eternamente em aberto depois de a guia ser paga. Agora é a **fatia proporcional de
  `fiscal_obligations.paid_amount`** (`lib/victor-recorte.js`), com `Math.max` sobre o
  abatimento histórico: somar os dois contaria duas vezes, porque todo abatimento também
  gravava `fiscal_payments`.
- **`a_redistribuir` é zero por definição** — nada mais é redistribuído. Sem o corte, TODA
  nota exibiria "R$ X ainda não redistribuído" para sempre, apontando para um botão que não
  faz mais nada. (Era, também, o bug do aviso falso: `?action=apurar` recria as linhas do
  rateio e zera `from_service`/`from_profit`.)
- **A absorção exibida vem do backend** (`cascata.absorvido_lucro`/`absorvido_servico`), não
  mais deduzida na tela por `lucro_antes_escritorio − profit_amount`. Com o payable intacto,
  aquela subtração devolveria a **provisão de 7%** como se fosse absorção — R$ 684,25 de
  "ABSORVEU" no Pharmalog, onde o certo é zero.
- **A decomposição da NF passa a NÃO fechar, e isso é correto.** A nota reteve 7%; o imposto
  real é maior, e o excedente agora sai do caixa. `conferencia.excedente_fiscal` +
  `explicado_pelo_excedente` (`lib/victor-recorte.js`) separam esse desvio de um erro de
  conta, e ele aparece por cliente em `breakdown.clientes[].excedente_fiscal` — **dentro** de
  `subtotal_impostos`, nunca somado a ele.

**Reversão de dados:** os dois payables que já carregavam a absorção foram restaurados a
partir da fatura (#28 Pharmalog +342,43 e #42 Bokada +26,80), com `capital_proprio` zerado e
a trilha em `notes`. Foram os únicos — conferido por query contra `invoices`.

⚠️ **`?action=pagar-distribuido` NÃO foi alterado.** Digitar "DAS" no modal "Receber" ainda
debita o saldo do Victor (e continua sem quitar guia nenhuma, como sempre). É o pool genérico
usado pelo Flow B e pela **edição de sessão**, e recusar categorias fiscais ali quebraria a
reedição de sessões antigas que as contêm. Fechar esse quarto caminho é decisão pendente.

### `payment_sources` — rastreamento origem → destino (2026-08-15)

De onde veio cada centavo e para onde foi. Uma linha por movimento:
*Serviço Victor Jan/Pharmalog R$ 100 → Pró-labore R$ 50 + Escritório R$ 30 + Lucros R$ 20*
são três linhas com a mesma origem e destinos diferentes.

`id` int · **`company_id` int NOT NULL** → `companies(id)` ·
`source_type` varchar(50) NOT NULL (`service`|`profit`|`compensation_fabricio`) ·
`client_id` int → `clients(id)` (NULL na compensação do Fabrício) ·
`month` int NOT NULL · `year` int NOT NULL (competência da ORIGEM) ·
`destination_category` varchar(50) NOT NULL
(`pro_labore`|`escritorio`|`das`|`inss`|`lucros`|`pagar_fabricio`) ·
`amount` numeric(15,2) NOT NULL ·
`payment_id` int → `payable_payments(id)` **ON DELETE CASCADE** ·
`fabricio_compensation_id` int → `payables_fabricio(id)` **ON DELETE CASCADE** ·
`notes` text · `created_at` · `updated_at` timestamp

Índices: `(source_type, client_id, month, year)`, `(destination_category)`, `(payment_id)`
e `(company_id, year, month)`.

Populada por `lib/payment-source-tracker.js`, chamado pelos DOIS caminhos de pagamento do
Victor (`?action=pagar-distribuido`, nos três desfechos, e `?action=pagar-com-rateio`).

**`fiscal_payment_id` int → `fiscal_payments(id)` ON DELETE CASCADE** (2026-08-15) liga a
linha à quitação da guia. Sem ele, estornar um pagamento fiscal em `/fiscal` deixava a
trilha órfã afirmando um pagamento desfeito — o mesmo tipo de mentira que a FK
`payment_id` já evitava do lado dos payables. **Estornar a guia agora limpa a trilha
sozinho, sem código de limpeza.** Verificado: pagar o DAS grava 2 linhas com `fp=63`; o
DELETE em `/api/fiscal-payments` devolve a guia a `apurado` e as 2 linhas somem.

⚠️ **Os writes entram na MESMA `sql.transaction` do pagamento.** Trilha gravada à parte
sobrevive a um pagamento que falhou, e a tabela criada para ser a verdade vira a única
fonte errada.

⚠️ **`payment_id` não existe na hora de montar o INSERT** — o driver do Neon não devolve
RETURNING de dentro de transação em lote. `writesDeOrigemDestino()` resolve o id pelo mesmo
`INSERT … SELECT … ORDER BY pp.id DESC LIMIT 1` de `fiscal_allocations`, casando o par
(payable, `paid_at`, `notes`). O `LIMIT 1` não é enfeite: sem ele um pagamento anterior de
mesmo par casaria duas linhas e a origem seria gravada em dobro.

**A precisão do DESTINO difere entre os dois caminhos, e isso é estrutural:**

| caminho | origem (cliente, competência, lucro × serviço) | destino (categoria) |
|---------|-----------------------------------------------|---------------------|
| `pagar-com-rateio` | exata — `planejar()` já devolve tudo | **exata** |
| `pagar-distribuido` | exata — quebra do payable consumido | **rateada** proporcionalmente |

O `pagar-distribuido` soma as categorias num pool único e a quebra sobrevive só como texto
em `notes`; o rateio é o mesmo `proportionalCats()` que a tela já usa para ler o histórico,
e cada linha diz isso no `notes`. Não rastrear esse fluxo deixaria o Flow B e a edição de
sessão sem trilha — buraco é pior que fatia declaradamente proporcional.

⚠️ **Categoria de imposto não gera movimento.** Sob a Opção 1 ela não consome payable
nenhum (quita a guia com caixa), então não há origem no que a empresa deve ao Victor.
Verificado: "DAS 586,50" produz **0 linhas**, e "Lucros 8.900" produz 3 que somam 8.900.

A quebra lucro × serviço usa a hipótese ÚNICA do sistema — **o lucro é consumido primeiro**
—, a mesma de `prepararCandidatos()`, `quebrarPago()` e `aplicarDelta()`. Divergir aqui
faria a trilha contradizer o saldo que ela explica.

**Estorno não precisa de nada**: a FK `payment_id ON DELETE CASCADE` limpa a trilha junto
com o pagamento. Conferido em produção com gravação real e estorno.

Três decisões que diferem da especificação, todas conferidas no banco:

- **`company_id` foi acrescentado.** Não estava na spec, e sem ele a tabela é inutilizável
  pelas telas: toda tela recorta por empresa, e `client_id` é NULL justamente na compensação
  do Fabrício — não haveria nem como inferir. É o mesmo motivo pelo qual `invoices`,
  `payables_*` e `fiscal_obligations` o carregam.
- **`payment_id` e `fabricio_compensation_id` ganharam FK com CASCADE.** A trilha existe POR
  CAUSA do pagamento; estornar o pagamento e deixar a linha apontando para um id morto faria
  o rastreamento mentir — exatamente o que `fiscal_allocations.payable_payment_id` já resolve
  desse jeito. ⚠️ É também o que permite estornar só aquela sessão.
- **`fabricio_compensation_id` aponta para `payables_fabricio`.** Não existe tabela de
  compensação: ela é o par `is_compensation` bool + `compensation_notes` text naquela tabela.

⚠️ **Não há CHECK nos dois vocabulários** (`source_type`, `destination_category`), seguindo
o padrão do resto do schema. Vale a advertência de sempre: valor fora da lista não é
rejeitado pelo banco — ele simplesmente some de todo filtro que a tela fizer.

### Compensação do Fabrício (`lib/fabricio-compensation.js`) — 2026-08-15

O split de um cliente cabe ao Fabrício, mas ele deve ao Victor. Em vez de caixa nos dois
sentidos, o valor é **compensado**: o lançamento fica quitado sem dinheiro sair e o mesmo
valor vira crédito do Victor.

`payables_fabricio` ganhou **`compensation_amount` numeric(15,2)** (`is_compensation` e
`compensation_notes` já existiam desde sempre, e o checkbox "É uma compensação?" já estava
na tela — o que faltava era o VALOR e o rastreamento).

| cenário | `paid_amount` | `compensation_amount` | recusado | sai de caixa |
|---------|---------------|----------------------|----------|--------------|
| A — "compensa tudo" | 1.000 | 1.000 | 0 | 0 |
| B — "compensa 900, me paga 100" | 1.000 | 900 | 0 | **100** |
| C — "compensa 900 e não quero os 100" | 1.000 | 900 | **100** | **0** |

O cenário **C** (2026-08-16) é o checkbox *"Fabrício não vai receber os R$ X restantes"*, que
só aparece quando há sobra. Ele grava **duas linhas** de crédito, não uma soma:

⚠️ **Duas linhas porque as parcelas têm naturezas diferentes.** A compensação quita uma
dívida que o Fabrício tinha com o Victor; a recusa é dinheiro que ele tinha a receber e
abriu mão. Somadas dariam o mesmo crédito, mas o histórico perderia a única informação que
explica por que ele ficou sem nada — e é essa a pergunta que se faz meses depois. As duas
mantêm `source_type='compensation_fabricio'` de propósito: ambas são crédito disponível, e
`compensacoesDisponiveis()` tem de achar as duas; o que as distingue é o texto do `notes`.

Conferido nos três cenários (payable 27, R$ 295,38): A → 1 crédito de 295,38 e 0 em caixa;
B → 1 crédito de 265,84 e 29,54 em dinheiro; C → **2 créditos somando 295,38 e ZERO em
caixa**.

Campo em branco = compensa tudo, que é como a tela funcionava antes de a coluna existir.

⚠️ **NENHUM `payables_victor` é criado.** A compensação vira uma linha de
`payment_sources` (`source_type='compensation_fabricio'`, `destination_category='lucros'`,
`fabricio_compensation_id` apontando para o lançamento) com **`payment_id` NULL — que é o
que significa "crédito disponível"**. Quem o transforma em pagamento é a tela do Victor.

A especificação do PROMPT 3 pedia as duas coisas (o passo 5 esboçava um
`criarPayableVictorCompensacao`, a nota final proibia); vale a nota, e por um motivo
concreto: um payable criado aqui seria uma dívida da empresa que não veio de fatura
nenhuma, e entraria em `candidatosDisponiveis()` como saldo consumível pela cascata. O
crédito existe, mas ele é dinheiro que o Fabrício deixou de receber — não algo que a
empresa deva. É a mesma confusão que obrigou a excluir as linhas `origin='fiscal'` da
distribuição depois de já estarem gravadas.

⚠️ **A origem NÃO sai de `fiscal_allocations`**, como a especificação sugeria: aquela
tabela é o rateio de IMPOSTO por nota e não tem nada do Fabrício. Ela já está na própria
linha — `payables_fabricio` tem `client_id`, `month`, `year` e `invoice_id`. Um lançamento
é de UM cliente, então **não há rateio a inventar**: compensar três clientes são três
linhas, cada uma com a origem exata. Ratear um total entre clientes produziria fatias que
ninguém deve.

Três guardas, cada uma cobrindo um jeito de o crédito mentir:

- **`validarCompensacao`** mede contra o `paid_amount`, não contra o `amount`: compensar
  R$ 900 de um lançamento com R$ 500 baixados registraria crédito inexistente (**422**).
- **`registrarCompensacao` limpa antes de gravar.** O PATCH da tela é chamado de novo a
  cada correção de valor ou nota; sem isso, cada edição somaria um crédito novo sobre o
  anterior.
- **`limparCompensacao` no `?action=estornar` e ao desmarcar o checkbox.** A FK
  `ON DELETE CASCADE` só dispara quando a LINHA do Fabrício é apagada — e o caso comum é
  outro: o estorno devolve o lançamento a `pendente` sem apagá-lo. Sem a limpeza, o crédito
  sobreviveria ao pagamento que o originou, exatamente como os `fiscal_payments` de
  abatimento sobreviviam antes de `lib/fiscal-unlink.js` existir. A resposta devolve
  `compensacoes_desfeitas` e a tela avisa.

Testado contra a produção (payable 27, Pharmalog 1/2026, R$ 295,38) nos dois cenários, com
a idempotência (re-registrar mantém 1 linha), a recusa (compensar acima do pago) e o
estorno — tudo restaurado ao final.

### Visão 🔎 Rastreio e uso do crédito de compensação — 2026-08-15

A aba Pagar Victor ganhou a **terceira visão** no toggle (📋 Tabela · 🗂️ Cards · **🔎
Rastreio**), lendo `payment_sources` por três ângulos: **origem** (por cliente e natureza,
mais os créditos de compensação disponíveis), **destino** (por categoria, com a origem de
cada fatia) e **histórico** (agrupado por pagamento).

É visão e não painel dentro dos cards de propósito: origem e destino são recortes
diferentes do mesmo dinheiro. O card do Pharmalog mostra o que ele deve; o rastreio mostra
que o pró-labore de agosto saiu do serviço do Pharmalog de **janeiro**. Empilhados no mesmo
card, um valor pareceria subtotal do outro.

Rotas novas em `api/payables-victor.js`: `GET ?action=compensacoes` (créditos com
`payment_id IS NULL`), `GET ?action=rastreamento` e `POST ?action=pagar-compensacao`.

⚠️ **O recorte é a COMPETÊNCIA DA ORIGEM, não a data do pagamento.** Um pagamento feito em
agosto consumindo saldo de janeiro aparece em **janeiro** — que é de onde o dinheiro veio.
Recortar por `paid_at` colocaria a linha num mês em que ela não tem origem nenhuma.

⚠️ **Só movimentos realizados** (com `payment_id`) entram em destino e histórico. O que
ainda não virou pagamento são os créditos de compensação, que têm seção e botão próprios —
misturá-los faria a soma dos destinos prometer dinheiro que não saiu.

#### `?action=pagar-compensacao` — usar o crédito

"Usar" um crédito quita um lançamento **do mesmo cliente** com o valor da compensação, sem
sair caixa: é o que a compensação significa (o Fabrício deixou de receber, o dinheiro fica
na empresa e vai para o Victor). O crédito sai de "disponível" no instante em que
`payment_sources.payment_id` deixa de ser NULL — sem coluna de estado nova.

**A especificação propunha `INSERT INTO payable_payments (…, category, amount_paid) VALUES
('victor', NULL, …)` e as três partes são impossíveis:** não existem as colunas `category`
nem `amount_paid` (são `amount` e `notes`), `payable_id` é **NOT NULL**, e um pagamento sem
payable não teria pai para recalcular — sumiria de todas as telas, que leem por
`payable_id`. Ligar a um payable real resolve as três de uma vez.

⚠️ **O alvo é do mesmo cliente da origem.** Usar o crédito do Pharmalog para quitar o
Bokada desfaria a única coisa que esta tabela existe para responder. Sem lançamento em
aberto daquele cliente → **422**, e o crédito continua disponível.

⚠️ **Não há consumo parcial**: crédito maior que o saldo do alvo é recusado (422) com o
saldo na mensagem. A linha de `payment_sources` é uma só — metade usada e metade não exigiria
quebrá-la em duas, e aí o rastreamento passaria a ter dois donos para o mesmo crédito.

Testado ponta a ponta pelo handler real (com JWT): listar → usar (payable #28 foi a
`parcial` com R$ 295,38) → recusar o reuso (404) → ver no rastreamento → apagar o pagamento
e confirmar que o CASCADE limpou a trilha. Tudo restaurado.


---

# 2. APIs ativas (tabela completa)

## 4. APIs ativas (`/api/`)

Todas exportam um `handler(req, res)` default e instanciam
`neon(process.env.DATABASE_URL)`.

### 🔒 Autenticação (obrigatória em endpoints novos)
Todo endpoint começa com `if (!requireAuth(req, res)) return` (de `lib/auth.js`).
Exceções, cada uma com proteção própria:
- `login.js` — público (é o endpoint de entrada).
- `cron-sync.js` — `Bearer $CRON_SECRET` ou header `x-vercel-cron`.
- `users.js` — `requireMaster` (só o ADMIN_USER).
- `migrate-*.js`, `recalc-*.js` — `requireAdmin` (`Bearer $ADMIN_SECRET`).

**Ao criar um endpoint novo, adicione o `requireAuth`** — sem ele a rota nasce
pública na internet.

Variáveis de ambiente exigidas: `JWT_SECRET` (≥16 chars), `ADMIN_USER`,
`ADMIN_PASS`. Sem `JWT_SECRET` a API inteira responde 503 (falha fechada).

No frontend, o token é anexado por um interceptor global de `fetch`
(`src/lib/session.js`), instalado em `main.jsx` — não é preciso passar header
em cada chamada.

| Arquivo | Métodos | O que faz |
|---------|---------|-----------|
| `clients.js` | GET/POST/DELETE | Lista clientes por `company_id`; cria/exclui cliente. |
| `email-rules.js` | GET/POST/DELETE | CRUD de regras de classificação de e-mail (por `company_id`). |
| `demands.js` | GET/POST/PATCH | Lista demandas por empresa; cria demanda manual; atualiza `status`. |
| `ingest-email.js` | POST | Conecta IMAP (Imperium), lê UNSEEN, classifica por regra e insere em `demands`. `company_id=2` apenas. |
| `cron-sync.js` | GET | Igual ao ingest, protegido por `CRON_SECRET`/header `x-vercel-cron`. Chamado pelo cron a cada 10 min. |
| `reclassify-demands.js` | POST | Reaplica regras de e-mail em demandas sem `client_id`. |
| `financial-rules.js` | GET/POST/PUT/DELETE | CRUD de regras financeiras por cliente (`hourly_rate`, `victor_fixed_per_hour`, imposto, split, combustível). |
| `contracts.js` | GET/POST/PATCH/DELETE | CRUD de contratos. Campos: `billing_type`, `contract_value`, `victor_fixed`, split, `has_tax`, `tax_percentage`, **`tax_client_percent`**, deslocamento, `financial_rule_id`. |
| `contract-months.js` | GET/POST/DELETE | Lançamentos mensais de contrato (calculador **legado**, ver seção 6/pendências). |
| `time-entries.js` | GET/POST/PUT/DELETE | Apontamento de horas. Calcula horas a partir de `hora_inicial/intervalo/hora_final`, aplica regra financeira + contrato (deslocamento) e grava split. GET traz `faturado` (id em `invoices.time_entry_ids` — não existe `invoice_id` na OS). **`PUT ?action=move-date`** `{id,date,company_id}` só troca a data (+ `recalcularDia` na origem e no destino); **`POST ?action=copy`** cria cópia pelo mesmo `prepararLancamento` do POST. As duas respondem **409** para OS faturada ou de outra empresa. Usadas pelo arrastar/soltar do calendário (Ctrl = copiar, Desfazer por 6 s). |
| `invoices.js` | GET/POST/PATCH/PUT/DELETE | **Coração do faturamento.** Gera fatura (contrato ou agenda), cria `receivable`, e ao receber propaga `payables`. Calculador unificado (seção 6). |
| `receivables.js` | GET/POST/PATCH/DELETE | Contas a receber. PATCH `pago` gera payables da fatura; PATCH `estorno` reverte. Protege `origin='faturamento'`. |
| `payables-fabricio.js` | GET/POST/PATCH/DELETE | Contas a pagar Fabrício. Valor no campo `amount`. Traz `payments[]`. |
| `payables-victor.js` | GET/POST `?action=pagar-distribuido\|pagar-com-rateio\|calcular-distribuicao`/PATCH/DELETE | Contas a pagar Victor. Valor em `total_amount` (`service_amount`+`profit_amount`). Traz `payments[]`. **`?breakdown=true`** devolve também o breakdown por cliente da aba (5 categorias com saldo — `lib/victor-breakdown.js`). `?action=pagar-com-rateio` paga cada categoria pelos payables que `fiscal_allocations` aponta como donos daquele imposto, com fallback no Pharmalog (ver seção 6); aceita `client_id` e `invoice_ids` por item para prender o consumo ao cliente/nota do card; prévia por padrão, grava só com `aplicar: true`. **`?action=calcular-distribuicao`** monta a tabela tabulada (rateio dos totais digitados + cascata Escritório → DAS → INSS → Lucro → Serviço); **não grava nada** e não tem `aplicar` — ver `lib/victor-tabulado.js`. |
| `payable-payments.js` | GET/POST `?action=calculate-distribution`/DELETE | Múltiplos pagamentos por payable; recalcula `status`/`paid_amount` do pai (pendente/parcial/pago). `?action=calculate-distribution` é **alias** do `?action=calcular-distribuicao` de `payables-victor.js` (caminho da spec da tabela tabulada) — o handler é um só. |
| `fiscal-obligations.js` | GET/POST `?action=apurar\|recalcular`/PATCH `?action=lancar-guia\|corrigir-escritorio` | **Apuração fiscal.** Calcula RBT12 e folha dos 12 meses (proporcionalizados enquanto houver < 12 meses), Fator R, pró-labore (`max(28% do faturamento, R$ 1.621)`), DAS, INSS e honorários; grava `fiscal_obligations` e rateia por cliente em `fiscal_allocations` (proporcional à NF). Idempotente: reapurar substitui o rateio. GET lê o apurado do mês/ano com as alocações. `PATCH ?action=lancar-guia` grava `amount_actual`/`due_date`/`doc_number` quando a guia oficial chega (só sobrescreve os campos enviados); `amount_actual: null` desfaz o lançamento — e **refaz o rateio** com o valor real. `POST ?action=recalcular` é a **redistribuição**: compara a provisão de imposto da fatura (`invoices.tax_amount`) com o custo fiscal real rateado e devolve o antes/depois do que o Victor recebe; é **prévia por padrão** e só grava com `aplicar: true`. `PATCH ?action=corrigir-escritorio` = lançar guia + rerateio + prévia, numa chamada. |
| `fiscal-payments.js` | GET/POST `?action=pagar`/DELETE | **Quitação da guia.** Múltiplos pagamentos por obrigação. `paid_amount`/`status` da obrigação são sempre **re-somados** de `fiscal_payments` (nunca incrementados), em transação com o INSERT/DELETE. Estornar tudo devolve a obrigação a `apurado` (se a guia oficial já chegou) ou `previsto`. Usa o `PAID_EPSILON` de `lib/payment-status.js`. |
| `export-os.js` | GET | Gera Excel (ExcelJS) das horas do mês, opcionalmente filtrado por `client_id`. |
| `export-payables-fabricio.js` | GET/POST | Excel do demonstrativo da aba Pagar Fab. Aceita `month`/`year`/`client_id`/`status`/`mode` e reaplica em JS **a mesma** lógica de recorte da tela — visão de data, status (vocabulário `all`/`pendente_parcial`) **e a ocultação dos R$ 0,00**. Totais por coluna, congelamento do cabeçalho, autofiltro e nota de rodapé com as duas cascatas. |
| `admin.js` | POST `?action=estornar-periodo` | **Operações em massa** (`requireAdmin`, Bearer `$ADMIN_SECRET`). Estorna uma competência inteira na ordem inversa da criação: apaga a apuração fiscal (CASCADE leva pagamentos e alocações), apaga os payables com `origin='faturamento'` e seus pagamentos, recompõe o saldo de payables de outros meses que a distribuição havia consumido, e devolve recebíveis e faturas a `pendente` — prontos para refaturar. **`dry_run: true` é o padrão**; sem `company_id`+`year`+`month_from`+`month_to` explícitos responde 400 (operação destrutiva não tem valor padrão). Payables lançados à mão (`origin IS NULL`) são preservados. |

### Endpoints de setup/migração one-off (standalone)
`setup-db.js`, `setup-clients.js`, `migrate-financial-rules.js`,
`migrate-time-entries.js`, `migrate-invoices.js`, `migrate-finance-origin.js`,
`migrate-contracts-deslocamento.js`, `migrate-payable-payments.js`.
São endpoints temporários já executados em produção — não fazem parte do fluxo normal.

---


---

# 3. Telas (tabela completa)

## 5. Telas (`/src/pages/`)

Rotas definidas em `src/main.jsx` dentro de `<Layout>` (sidebar). `App.jsx` é vazio.

| Rota | Página | Funcionalidades | APIs usadas |
|------|--------|-----------------|-------------|
| `/` | `Dashboard.jsx` | Visão consolidada das **duas** empresas: demandas abertas, a receber/pago, horas do mês. | demands, receivables, payables-*, time-entries |
| `/demands` | `Demands.jsx` | Lista/gestão de demandas; sincronizar e-mail (ingest); criar manual; mudar status. | demands, ingest-email, reclassify-demands |
| `/email-rules` | `EmailRules.jsx` | CRUD de regras de classificação de e-mail. | email-rules, clients |
| `/time-entries` | `TimeEntries.jsx` | Apontamento de horas (por horário + intervalo + deslocamento). Filtros pill mês/ano/cliente. Export Excel. | time-entries, clients, financial-rules, contracts, export-os |
| `/financial-rules` | `FinancialRules.jsx` | CRUD de regras financeiras por cliente; também cadastra clientes. | financial-rules, clients |
| `/contracts` | `Contracts.jsx` | CRUD de contratos (vinculados a uma regra financeira). Cálculo bidirecional de imposto do cliente (NF ↔ %). Lançamentos mensais. | contracts, clients, contract-months, financial-rules |
| `/financial` | `Financial.jsx` | 4 abas: A Receber, Pagar Fab, **Pagar Victor (duas visões: 📋 Tabela tabulada com totais no topo — leitura — e 🗂️ Cards por cliente com 5 categorias e input de pagamento)**, Histórico. Filtro pill de mês + status. Múltiplos pagamentos, estorno, "Receber" (distribui entre payables do Victor). Oculta registros R$ 0,00 nas abas de Pagar. No card de Previsão de Impostos: memória de cálculo e **✏️ Editar valores** (lança as guias reais da competência e redistribui). Em Pagar Fab: demonstrativo em cascata no modal e export Excel. | receivables, payables-*, payable-payments, clients, fiscal-obligations, export-payables-fabricio |
| `/fiscal` | `FiscalObligations.jsx` | **Apuração fiscal.** Cards de DAS/INSS/Honorários (estimado × guia × pago), lançamento da guia oficial, múltiplos pagamentos com estorno, tabela de custo por cliente, painel do `calc_snapshot` (RBT12, Fator R, anexo, pró-labore) e abatimento nos payables do Victor. | fiscal-obligations, fiscal-payments |
| `/billing` | `Billing.jsx` | Geração de fatura por Contrato ou por Agenda (horas). Seção "Impostos" editável (imposto real + imposto do cliente, NF bidirecional) e demonstrativo. Filtros pill mês/cliente. | invoices, contracts, clients, time-entries, financial-rules |

### Tema claro/escuro (tokens de cor) — 2026-11-11

Cores neutras são **tokens** (`tailwind.config.js` → CSS variables em `src/index.css`):
`bg-bg`, `bg-surface`, `bg-surface-2..4`, `bg-sidebar`, `border-border(-strong|-stronger)`,
`text-text`, `text-text-1..3`, `text-muted`, `text-subtle`, `text-faint`, `text-faintest`,
`text-victor`, `text-fabricio` (+ `primary`, `success`, `danger`, `warning`). `:root` é o
claro; `.dark` vale **exatamente** o cinza que a classe antiga usava (surface = gray-900,
muted = gray-400…), conferido por diff de pixels em 24 telas.
- **Não use `bg-gray-*`/`text-gray-*` em código novo** — some no tema claro.
- Cor de destaque é **par**: `text-red-700 dark:text-red-400`, `bg-amber-50 dark:bg-amber-500/10`,
  `border-blue-300 dark:border-blue-500/40`. Botão sólido (`bg-blue-600 text-white`) serve aos dois.
- `text-white` só sobre fundo colorido sólido; sobre superfície é `text-text`.
- Card/modal: `bg-surface shadow-sm dark:shadow-none` + `border border-border`.
- Tema aplicado antes do React pelo script inline do `index.html` (`localStorage.theme`,
  padrão `prefers-color-scheme`); botão no rodapé da sidebar (`src/lib/theme.js`).

Componentes: `src/components/Layout.jsx` (sidebar + switcher de empresa).
Hook: `src/hooks/useNotifications` (notificações; usado no Layout).

---


---

# 4. Regras de negócio — histórico detalhado

### Tipo de cobrança da regra: hora / diária / projeto (`lib/billing-type.js`) — 2026-10-23

`financial_rules.billing_type` define como uma OS vira dinheiro. Migrado de `tipo` por
`POST /api/admin?action=migrate-billing-type` (idempotente): `por_projeto` → `projeto`, o
resto → `hora`; o fixo mensal da regra de projeto (Bokada #12) foi **copiado** de
`hourly_rate`/`victor_fixed_per_hour` para as colunas novas, sem apagar as antigas.

| tipo | valor | horas da OS | Victor fixo |
|------|-------|-------------|-------------|
| `hora` | horas × `hourly_rate` (inalterado) | base do valor | `victor_fixed_per_hour` × horas |
| `diaria` | `daily_rate` × **datas distintas** | informativas | `victor_fixed_daily` × datas |
| `projeto` | `monthly_fixed_value`, 1× por competência | informativas | `victor_fixed_monthly` |

`hourly_rate` **não** é reaproveitado como diária/fixo: colunas próprias por tipo.

**Diária no apontamento — rateio por data.** Cada OS grava a sua **cota** da diária: duas OS
do mesmo contrato na mesma data ficam com ½ cada (resíduo de centavo na de menor id,
`dividirEmCotas`). Assim todo consumidor que soma `time_entries.gross_value` (dashboard,
previsão de `victor-momentos`, totais da tela) continua certo sem cobrar duas diárias.
⚠️ Por isso uma OS de diária **acopla as irmãs**: `recalcularDia()` (`api/time-entries.js`)
regrava a data inteira em todo POST/PUT/DELETE — inclusive o dia de origem quando a OS muda
de data. OS já faturadas não são reescritas, e uma OS nova numa data já faturada fica com
cota 0 (a diária daquela data já foi cobrada).

**Faturamento** (`calcPorUnidade` em `api/invoices.js`, via `calcAgenda`): diária conta as
datas distintas das OS selecionadas **menos as já cobradas noutra fatura do mesmo
contrato**; projeto recusa com **409** ("Fixo mensal de MM/AAAA já faturado na fatura #X")
uma segunda fatura do mesmo contrato na mesma competência — em **todos** os caminhos:
agenda, Contrato, prévia e PUT (que ignora a própria fatura). Dono único:
`fixoMensalJaFaturado()` em `api/invoices.js`. Fatura estornada continua contando (volta a
`pendente`, não existe status estornado); só o DELETE libera a competência. O modo
"projeto" de parcelas (`project_installments`) tem trava própria por parcela e não passa por ela.

**Valor líquido (`is_net_value`, só diária/projeto).** O valor informado é o líquido e base
do split; NF = líquido ÷ (1 − imposto%) e a diferença vai 100% ao Victor (estrutura do
SteelDek / `calcContrato`). `tax_client_percent` não se soma nesse modo. A fatura não guarda
o modo: `lib/fabricio-breakdown.js` o reconhece porque `tax_amount ≈ victor_tax_diff ≈ NF − base`.

**Contrato × regra (`lib/contract-rule.js`) — 2026-10-24.** Quem é a fonte depende de como
o contrato é faturado. **hora/dia** → Agenda, que lê valor, fixo, split e imposto da REGRA
(do contrato só o deslocamento): no modal esses campos são somente leitura, com link
"Editar na regra financeira", e o save grava os valores da regra no contrato.
**mensal/contract/por_projeto** → `calcContrato`/`calcProjeto`, que leem do CONTRATO: a
regra só pré-preenche, e `divergenciasDaRegra()` mostra "Diferente da regra (regra: X)".
Escolher a regra no modal preenche o contrato (`camposDaRegra()`; regra projeto mantém
`por_projeto`/`contract`). ⚠️ Contrato hora/dia **não** é faturado pelo modo Contrato: o
`/billing` não o lista e o POST/PUT de `billing_type='contract'` responde **400**
("Contrato por hora/diária deve ser faturado pela Agenda") — senão o mesmo serviço teria
dois cálculos. O contrato mensal com regra projeto (Bokada #10) continua aparecendo nos
dois modos; quem impede cobrança dupla ali é `fixoMensalJaFaturado()`. Teste:
`lib/contract-rule.test.js`.

**NF digitada (`nf_value_override`) — 2026-10-24.** No modo líquido a NF por unidade
(diária, ou mês no projeto) pode ser digitada para arredondar: Romaneli 1.651,98 → 1.652,00.
NULL = automático. Dono único em `lib/billing-type.js`: `nfAutomatica()` (líquido ÷ (1−%)) e
`nfOverride()` (só vale com `is_net_value` fora da regra por hora); o modal, `calcular()` e
`calcPorUnidade` usam as duas — o modal não tem mais fórmula própria.
- Diária: `cotaDaDiaria()` rateia também a NF (`cota.nf`) entre as OS da data, com o mesmo
  `dividirEmCotas` da diária — a soma fecha no override, e o resíduo de centavo fica na
  **primeira** OS (menor id), mesma convenção do líquido.
- A diferença NF − líquido vai 100% ao Victor (`victor_tax_diff`) e `tax_amount` continua
  sendo `NF − base` — preserva o reconhecimento do modo em `fabricio-breakdown`. O imposto
  "calculado" (NF × %) só aparece no modal, como informação.
- Deslocamento cobrado continua com gross-up automático, por fora do override.
- API recusa (422) NF menor que o líquido; NF igual à automática é gravada NULL.
- O PUT de `/api/financial-rules` agora **regrava as OS em aberto** dos contratos de uma regra
  por diária (`recalcularDia`, que passou a devolver o que mudou) e devolve
  `apontamentos_recalculados`; faturadas ficam congeladas. Teste: `lib/nf-override.test.js`.

**Uma fórmula só.** `calcular()` saiu de `api/time-entries.js` para `lib/time-entry-calc.js`
(puro, sem `neon`) e o preview de `/time-entries` passou a importá-lo — fim da cópia no
browser. Conferido: os 106 apontamentos por hora do banco dão resultado idêntico ao da
versão anterior. O demonstrativo da fatura por agenda em `/billing` também deixou de ter
fórmula própria: vem de `POST /api/invoices?action=preview` (mesmo `calcularFaturaAgenda`
do POST/PUT, sem gravar). Junto saiu o `rules[0]` do cliente que escolhia a regra da
agenda — o sorteio do Bokada de novo; a regra agora é a do contrato efetivo.

Deslocamento em diária/projeto: só existe se o contrato tiver `deslocamento_valor_hora`
(não há "valor hora" do qual cair; dividir a diária por 8 seria inventar tarifa).

### Memória de cálculo da apuração — 2026-07-27

O GET de `/api/fiscal-obligations` devolve `calculo`: o passo a passo de faturamento →
base tributável → RBT12 → Fator R → anexo/alíquota efetiva → DAS, INSS e escritório, cada
passo com a fórmula em texto e o valor. A tela `/fiscal` abre no botão **💡 Como chegamos
aqui?**.

O mesmo painel abre no card **📊 Previsão de Impostos** da aba Pagar Victor
(`/financial`): é o componente `src/components/MemoriaCalculo.jsx`, compartilhado pelas duas
telas, alimentado pelo mesmo `calculo`. Lá a memória chega de carona no `fetchReserves`, que
já consulta esse endpoint — o botão só alterna, e o fetch próprio é o caminho de exceção.
Como o card calcula por outra base (RBT12 estimada), o painel abre com um aviso comparando os
dois totais quando eles divergem, em vez de deixar a diferença para o usuário descobrir.

O ponto do desenho: o núcleo da apuração foi extraído para `calcularApuracao()` e o
`?action=apurar` e a memória chamam **a mesma função** — a memória não recalcula nada, só
traduz. Reimplementar as fórmulas do lado da explicação repetiria a história do pró-labore
(três donos, três números), com o agravante de a explicação poder divergir do valor que ela
explica. `faixaFor`/`tabelaDoAnexo` passaram a ser exportadas de `lib/taxCalc.js` pelo mesmo
motivo: a faixa do Simples é mostrada, não redigitada.

Detalhes que a memória expõe de propósito:
- `gravado.divergente` — o recálculo de agora não bate com `amount_estimated`. Não é erro:
  é o mês ter mudado (NF emitida/editada/excluída) depois da apuração. Pede reapuração.
- `apuravel: false` — sem faturamento tributável o `apurar` responde 404 e nada é gravado;
  a conta continua sendo exibida, mas marcada como hipotética (o piso do pró-labore faria
  aparecer um INSS de R$ 178,31 num mês sem faturamento nenhum).
- `lancados_a_mao` — `pro_labore` e `escritorio` não saem de fórmula; ficam à parte para o
  total da memória fechar com os cards sem fingir que foram calculados.
- ⚠️ O card "Previsão de Impostos" do `/financial` ainda calcula por conta própria (ver
  abaixo) e pode divergir. O aviso do painel diz **qual** das duas causas está em jogo:
  base diferente (mês de referência × data de emissão) ou RBT12 diferente.

As strings de fórmula são formatadas por `brl`/`pctStr` locais, sem `Intl`: num runtime sem
ICU completo, `toLocaleString('pt-BR')` cai em silêncio para o formato inglês.

### Linhas fiscais materializadas (`lib/fiscal-lines.js`) — 2026-07-28

`sincronizarLinhasFiscais(sql, company_id, month, year)` espelha `fiscal_obligations` como
linhas em `payables_victor`: uma por (empresa, mês, ano, `kind`), com `origin='fiscal'`,
`client_id` NULL e `payment_month/year` no vencimento (ou no mês seguinte). Idempotente —
UPDATE quando já existe, DELETE quando a obrigação some (reapuração que deixou de gerar DAS).

Chamada por `?action=apurar`, `lancar-guia`, `corrigir-escritorio` e pelos dois caminhos de
`api/fiscal-payments.js`. `paid_amount`/`status` são **copiados** da obrigação, nunca
calculados — mesmo princípio de `lib/fiscal-status.js`, um dono só por registro.

**São marcadores de leitura, não contas a pagar ao Victor.** A tabela guarda o que a empresa
**deve a ele**; imposto tem o sinal oposto. Por isso ficam fora de:
- `candidatosDisponiveis()` (`origin IS DISTINCT FROM 'fiscal'`) — sem isso a distribuição
  consumiria a linha do DAS para pagar o próprio DAS;
- `distSource` no `Financial.jsx` — a prévia tem de bater com o backend;
- os totais da aba (`availableData` sai de `payData`) e do `Dashboard.jsx`;
- `api/admin.js ?action=estornar-periodo`, que agora as apaga junto com a apuração — são
  derivadas, ao contrário dos lançamentos manuais (`origin` NULL/`manual`), que sobrevivem.

Não têm botão de pagar: a quitação continua sendo em `/fiscal`, via `fiscal_payments`. Dois
canais de pagamento para a mesma guia é como o `paid_amount` de um dos dois passa a mentir.

### Mês sem faturamento agora é apurado — 2026-07-28

`?action=apurar` respondia **404 e não gravava nada** quando o mês não tinha NF. Mas mês seco
não é mês sem obrigação: o pró-labore cai no piso (`proLaboreDoMes`) e há 11% sobre ele a
recolher, mais os honorários do escritório — **R$ 328,31/mês** (INSS R$ 178,31 + R$ 150) que
o sistema simplesmente escondia.

Agora o DAS é o único que some (`kindsDoMes` filtra), e não como R$ 0,00: uma obrigação zerada
nasceria `'pago'` (ver `statusObrigacao`) e poluiria a tela com uma guia que nunca existiu. Se
o mês **passou** a não ter faturamento (a NF foi excluída), o DAS apurado antes é apagado —
mas só se ninguém o tocou (`amount_actual IS NULL AND paid_amount = 0`): guia lançada ou
pagamento registrado é decisão humana e não se desfaz por reapuração.

### Reapuração ao emitir a NF — 2026-07-28

`POST /api/invoices` chama `apurarCompetencia(sql, company_id, m, y)` — exportada de
`api/fiscal-obligations.js`, que captura `{status, payload}` de `apurar` sem HTTP (mesmo
padrão do `raw` de `recalcular`). A competência é a **data de emissão**, não o mês de
referência.

A apuração é do **mês inteiro**, nunca da nota. É a única forma correta: o DAS depende do
faturamento do mês e da RBT12, o INSS tem piso mensal e os honorários são valor fechado.
Calcular por NF faria duas notas no mesmo mês gerarem dois pisos de INSS e dois honorários, e
deixaria o DAS da primeira desatualizado assim que a segunda saísse.

**Best-effort de propósito:** faturar não pode falhar porque a apuração recusou. O caso normal
de recusa é 409 (mês já distribuído nos payables do Victor), que exige estorno consciente — a
fatura fica gravada e o aviso volta em `apuracao.error` na resposta do POST.

### Composição fiscal na aba Pagar Victor — 2026-07-28

Cada payable de faturamento mostra agora **quanto do imposto real do mês coube àquela NF**,
quebrado em DAS / INSS / Honorários, com a linha "Coberto por: provisão da NF + lucro +
serviço". A fonte é `fiscal_allocations` (`basis='proporcional_nf'`) — a MESMA da tabela
"Custo por cliente" da tela `/fiscal`. Montado no GET de `api/payables-victor.js`; nenhum
cálculo no browser.

**O imposto não vira linha em `payables_victor`, e isso é decisão, não omissão.** Ele já está
descontado do que o Victor recebe: a provisão de 7% é retida na fatura e o excedente desce
pela cascata lucro→serviço de `lib/fiscal-redistribution.js`. Materializar DAS/INSS/honorários
como registros descontaria o mesmo imposto duas vezes e — o pior — os colocaria em
`candidatosDisponiveis()`, fazendo a distribuição consumir a linha do DAS como se fosse
dinheiro a receber do Victor. A tabela guarda o que a empresa **deve ao Victor**; imposto tem
o sinal oposto e mora em `fiscal_obligations`.

Pelo mesmo motivo o imposto **não pode ser calculado por NF**: DAS depende do faturamento do
mês inteiro e da RBT12, INSS tem piso mensal (duas NFs no mês gerariam dois pisos de R$ 1.621)
e honorários são R$ 150 fechados por mês. A apuração é mensal e o rateio por cliente é o que
traz o número de volta para a fatura.

`a_redistribuir` é o excedente que a apuração já rateou mas o `?action=recalcular` ainda não
aplicou — enquanto for ≠ 0, o valor exibido do payable ainda é o da fatura. Vira um aviso
âmbar na linha, com o caminho (`/fiscal`) para aplicar. Caso real em Jan/2026: Pharmalog com
imposto real de R$ 1.026,55 contra provisão de R$ 684,25 — R$ 342,30 pendentes.

`payables_victor.kind` (`VARCHAR(20) NOT NULL DEFAULT 'manual'`, índice
`(company_id, year, month, kind)`) existe desde 2026-07-28 para classificar lançamentos
**manuais**. Nenhuma linha é criada com kind fiscal: serviço e lucro continuam sendo colunas
(`service_amount`/`profit_amount`) de um registro único por fatura, e muita coisa depende
disso (`fiscal-redistribution` indexa payable por `invoice_id`, o preview do GET, o estorno).

### Lançar as guias do contador pelo `/financial` — 2026-07-28

O card **📊 Previsão de Impostos** (aba Pagar Victor) ganhou **✏️ Editar valores**: um modal
que lança de uma vez os valores reais de todas as obrigações da competência, sem precisar ir
ao `/fiscal` card a card. Campo em branco = remover o lançamento e voltar a valer o apurado.

Ordem das chamadas, que é o ponto do desenho:
1. um `PATCH ?action=corrigir-escritorio` **por obrigação alterada**, com `aplicar: false` —
   grava `amount_actual` e refaz o rateio por cliente;
2. **um** `POST ?action=recalcular` com `aplicar: true`, ao final — é ele que reescreve os
   payables do Victor.

Aplicar a cada guia também daria o número certo (o motor mede sempre contra o baseline da
FATURA, não contra o payable já ajustado), mas reescreveria os payables N vezes e o
"antes/depois" exibido seria o da última guia, não o da correção inteira. O checkbox
"Atualizar os lançamentos do Victor" vem marcado; desmarcá-lo grava só as guias e deixa a
prévia para o `/fiscal`.

O botão fica desabilitado sem apuração no mês: a guia é lançada **sobre** uma obrigação
existente, e é ela que carrega o `obligation_id`. Não há endpoint para criar obrigação à mão
— `pro_labore` e `escritorio` só existem porque vieram da migração de `victor_reserves`, e
não existe `kind` de "despesas".

O card em si continua sendo **previsão** — ele estima a partir do faturamento do mês e não
muda quando a guia chega. Por isso o bloco **📄 Guias oficiais lançadas** aparece embaixo
quando há `amount_actual`: sem ele a leitura é de que salvar não fez efeito. O que muda de
verdade é o card de Reservas, a memória de cálculo e a lista de Pagar Victor.

### Três visões de data (competência / fiscal / caixa) — 2026-07-30

O toggle do `/financial` tinha duas visões e passou a ter três, porque são três datas
mesmo — e elas divergem de verdade. O payable 28 (Pharmalog, Lumen) é o caso didático:

| visão | fonte | valor no id 28 |
|-------|-------|----------------|
| **competência** | `payables_victor.month/year` | 01/2026 (serviço prestado) |
| **fiscal** | `invoices.emission_date` | 02/2026 (NF emitida) |
| **caixa** | `payables_victor.payment_month/year` | 07/2026 (dinheiro entrou) |

**Nenhuma coluna nova foi criada** — `invoices.emission_date` já existia (22 de 24 faturas
preenchidas) e é a mesma data que `faturasDoMes()` usa para agrupar a apuração. O que
faltava era expor: `emission_date` entrou no SELECT de `payables-victor`, `payables-fabricio`
e `receivables` (as três abas precisam concordar na visão ativa).

O agrupamento é client-side, em `effMonth`/`effYear` (`Financial.jsx`). Sem NF — lançamento
manual, linha `origin='fiscal'` — cai na competência, mesmo `COALESCE` de `faturasDoMes`.

⚠️ **`emission_date` chega como string ISO pelo JSON, mas como `Date` em qualquer consumo
direto do driver.** `String(date)` dá `"Mon Feb 02 2026"`, o `slice(0,10).split('-')` sai sem
hífen e a linha cai no fallback de competência **sem erro nenhum** — a visão fiscal fica
idêntica à de competência e parece que a feature não funciona. `fiscalParts()` normaliza os
dois formatos. Foi exatamente o que aconteceu no primeiro teste desta implementação.

Na visão fiscal o GET devolve **dois anos** de competência (`p.year = ANY([year-1, year])`)
e o ano exato é refiltrado no browser: a NF de dezembro emitida em janeiro tem competência
12/AAAA-1 e data fiscal 01/AAAA, e sem alargar a janela sumiria da tela.

### 🐞 "Receber" gravava zero em silêncio — corrigido 2026-07-30

`?action=pagar-distribuido` comparava dois relógios: o teto (`curKey`) saía do filtro de
**competência** da tela e era comparado, em `candidatosDisponiveis()`, contra o mês de
**caixa** do payable. Como um payable de janeiro é pago em fevereiro POR CONSTRUÇÃO, o caixa
é quase sempre posterior à competência — a regra descartava justamente os payables do mês
que se estava olhando. Caso real: Jan/2026 da Lumen tinha R$ 10.501,35 em aberto e o
"Receber" de R$ 209,16 gravava **zero**, com 200 OK e sem aviso nenhum.

Agora `curKey = max(mês de caixa do paid_at, reference_*)`. É `max` e não só o `paid_at`
porque a **edição de sessão** manda em `reference_*` a competência mais recente já consumida,
e baixar o teto abaixo dela deixaria payables de fora da redistribuição.

O mesmo teto foi espelhado em `effectiveRefKey` (`Financial.jsx`) — os dois lados calculam
igual, senão a prévia da distribuição volta a mentir.

E o pool vazio deixou de responder 200: agora é **422** com a razão. O 200 com `applied: []`
fechava o modal como se tivesse gravado, e o usuário só descobria olhando a lista depois.

### Cascata do lucro persistida — 2026-07-30

`payables_victor` ganhou quatro colunas de **saldo corrente** do waterfall
Escritório → INSS → DAS: `lucro_antes_escritorio`, `lucro_antes_inss`, `lucro_antes_das`
e `capital_proprio` (todas `NUMERIC(10,2) DEFAULT 0`). O fim da cascata é o
`profit_amount` que já existia — não há coluna `lucro_final`.

A fórmula é `cascataDoLucro()` em `lib/fiscal-redistribution.js`, e é **uma só**: grava
pelo `?action=recalcular` (`api/fiscal-obligations.js`) e é recalculada para exibir no GET
de `api/payables-victor.js`. A tela não lê as colunas — elas só são escritas quando a
redistribuição é aplicada, então uma fatura recebida num mês ainda não redistribuído
mostraria a cascata zerada. As colunas são o **histórico**; o display sai da função.

⚠️ **A cascata parte de `victor_profit + victor_tax_diff + invoices.tax_amount`**, não do
`victor_profit` puro. O lucro da fatura já vem líquido da provisão de 7%, que foi retida do
bruto antes do split; partir dele e subtrair DAS/INSS/honorários cheios erraria pela
provisão em toda linha. Com o gross-up a identidade fecha nos dois ramos de `aplicarDelta`:
`lucro_antes_das − das = baseProfit + provisão − real = profit_depois`.

`lucro_final` é aritmético e **pode ser negativo** — nos dois casos reais de Jan/2026 ele é
(Pharmalog −46,92 e Bokada −26,79, o imposto real superando o lucro). O `profit_amount`
gravado é clampado em zero por `aplicarDelta`, o serviço absorve a diferença e só o que
sobrar vira `capital_proprio`. A tela mostra os dois lado a lado: é exatamente aí que o
aporte fica visível.

"Escritório" na cascata é o kind **`honorarios`** (`KINDS = ['das','inss','honorarios']` —
os únicos rateados). O kind `escritorio` é legado da migração de `victor_reserves`, não
gera `fiscal_allocations`, e entra na soma só por defesa.

Junto vai a **conferência** (`r.conferencia`): `imposto real + serviço + lucro + Fabrício`
tem de fechar com `invoices.invoice_value`. Fabrício sai da FATURA, não do payable — é a
decomposição da nota que se confere, e ela existe antes de o recebimento gerar o payable
dele. Tolerância de **R$ 0,05**: a soma atravessa ~6 arredondamentos e o `ratear` joga o
resíduo na maior fatia (Pharmalog Jan/2026 fecha em 9.775,01 contra NF de 9.775,00).

**Backfill não foi feito** — as colunas só se populam quando o mês for redistribuído. Como
o display não depende delas, a tela já está correta; o que falta é o histórico dos meses
antigos.

### Demonstrativo do Fabrício (`lib/fabricio-breakdown.js`) — 2026-08-05

A aba Pagar Fab passou a explicar **como** a fatura chegou ao valor do Fabrício: um
painel em cascata no modal (botão **🧮 Ver cálculo**, presente inclusive nas linhas que
aguardam o cliente e nas de previsão) e um **📥 Exportar Excel** na barra de controles.

`breakdownFabricio(inv)` não recalcula nada — lê as colunas já gravadas em `invoices`
e as remonta na ordem em que o cálculo aconteceu. Roda **só no backend** (GET de
`payables-fabricio.js` e o export), pelo mesmo motivo da memória de cálculo fiscal:
reimplementar a fórmula do lado da explicação a deixaria divergir do valor que ela explica.

⚠️ **A conta intuitiva `(bruto − serviço − imposto) ÷ 2` está errada fora do caso mais
comum.** Ela só fecha em contrato por hora, sem deslocamento e com split 50/50. Os três
desvios, todos presentes no banco:

| Caso | Conta ingênua | Real | Por quê |
|------|---------------|------|---------|
| SteelDek 06/2026 (contrato fixo) | 338,33 | **400,00** | `calcContrato` divide `base − victor_fixed`; o imposto **não** sai antes do split, sai da parte do Victor |
| Eurofral 06/2026 (deslocamento) | 252,86 | **180,32** | deslocamento é 100% Victor e fica fora do split, mas `calcAgenda` o soma dentro de `victor_profit` (invoices.js:118) |
| ALEX 04/2026 (split 100/0) | −210,00 | **0,00** | dividir por 2 inventa valor para quem não tem participação |

Por isso a cascata é ramificada por `billing_type` e o percentual do split é **lido**
(`contracts.remainder_fabricio_pct`, com fallback em `financial_rules`), nunca presumido.

Duas derivações merecem atenção:
- **Base do split:** quando Fabrício tem participação ela é exata (`fabricio_total ÷ %`);
  sem participação (100/0) não é recuperável a partir dele, e o que resta é o que sobrou
  para o Victor.
- **Deslocamento é o resíduo** de `victor_profit − victor_lucro` — a única parte do lucro
  do Victor que não veio do split. Com split 100/0 ele é indistinguível do lucro e cai
  zerado; inofensivo, porque nesses clientes o Fabrício recebe 0 de qualquer forma.

Cada linha carrega `confere`/`desvio` (tolerância de R$ 0,05, a mesma da conferência de
`fiscal-redistribution`): as 24 faturas do banco fecham, e o que não fechar aparece em
vermelho no Excel e com aviso no painel, em vez de passar silenciosamente.

**Linhas previstas no Excel (2026-08-05).** A definição de "previsto" — fatura emitida
cujo recebível ainda não foi pago, logo sem payable (`NOT EXISTS`) — virou
`fetchPreviews()`, exportada de `api/payables-fabricio.js` e usada pela tela **e** pelo
export. Duplicar a query faria o `NOT EXISTS` e o filtro de status do recebível divergirem,
e a divergência só apareceria como uma linha a mais (ou a menos) num arquivo baixado.

Na planilha elas vão **depois** das efetivadas, em itálico cinza, e ficam **fora do total
efetivado** — na tela também não entram nos totalizadores da aba, têm card próprio
("🔮 Previsto cliente"). Por isso os totais usam `SUMIF` sobre a coluna Status
(`"<>previsto"` / `"previsto"`) e não `SUM`: a tabela continua contígua (autofiltro e
tabela dinâmica seguem funcionando) e as três somas permanecem fórmulas vivas. Somar tudo
junto faria a planilha afirmar um valor a pagar que ainda não é devido.

⚠️ Previsão **não** passa pelo corte de R$ 0,00 — na tela o filtro de zerados roda sobre
`realMonthFiltered`, que já excluiu as previsões. E some quando o status pedido é `pago`,
espelhando `previewData` em `Financial.jsx`.

O checkbox **"Incluir linhas previstas"** (ao lado do botão de export) manda
`include_preview`; o default é **true**, e só o `'false'` explícito recorta — chamada sem
o parâmetro continua trazendo a planilha completa. Fica desabilitado com o filtro `pago`,
onde marcar não teria efeito (previsão é, por definição, fatura ainda não paga). A escolha
vai para o subtítulo da planilha: sem isso, um arquivo sem previstas é indistinguível de
um mês que simplesmente não tinha nenhuma.

**O export tem de espelhar TODO o recorte da tela, não só o filtro explícito.** A primeira
versão aplicava visão de data, mês, cliente e status — e ainda assim trazia 22 linhas onde
a tela mostrava 8, porque faltava a regra implícita: as abas de Pagar **ocultam os
lançamentos de R$ 0,00** (`nonZeroFiltered` em `Financial.jsx`). As 14 linhas excedentes
eram os clientes de split 100/0 (Bokada, Enpla, Minas, ALEX), cuja fatura não gera nada
para o Fabrício. O sintoma enganava: uma planilha cheia de R$ 0,00 lê-se como "nenhum
filtro foi aplicado", e o suspeito óbvio vira o filtro de status — que estava correto.
Ao mexer no export, conferir contra `currentData`/`payData`, não contra os query params.

**Nomes de coluna:** não existem `gross_amount`, `victor_servico` nem `invoice_date` em
`invoices` — são `contract_value`, `victor_service` e `emission_date`. O GET expõe os dois
primeiros com os nomes de consumo e mantém `emission_date` (já usado pela visão fiscal).
O merge do breakdown é uma query separada por `invoice_id`, e não colunas novas nos quatro
SELECTs de payables: o driver do Neon não compõe fragmentos, então cada coluna seria
escrita 4×. Mesmo padrão do merge de `payments`.

### 🐞 A regra financeira vinha do cliente, sorteada pela heap — corrigido 2026-08-10

Os cinco pontos de cálculo (`invoices` POST/PUT, `time-entries` POST/PUT e
`recalc-time-entries`) buscavam a regra com `financial_rules WHERE client_id = X LIMIT 1`
— **sem `ORDER BY`**. Com mais de uma regra por cliente, quem decidia era a ordem física
da heap.

O Bokada (`client_id` 13) tem duas: **#8** (hora, R$ 85/h, split 100/0) e **#12**
(por_projeto, R$ 1.500/h, split 50/50). Reproduzido em produção: um
`UPDATE financial_rules SET hourly_rate = hourly_rate WHERE id = 8` — que **não muda
valor nenhum**, só reescreve a tupla no fim da heap — fez a query virar de #8 para #12.
Num apontamento de 9h isso é bruto de R$ 765 → **R$ 13.500** e Fabrício de R$ 0 →
**R$ 2.677,50**. Sem erro, sem aviso: os dois números são plausíveis.

A regra agora sai do **contrato** (`contracts.financial_rule_id`), via
`contratoComRegra()` em `lib/financial-rule.js` — dono único, para os cinco pontos não
voltarem a divergir. O vínculo já existia (FK, preenchido em 10/10 contratos); só não
era lido. Nenhuma migração foi necessária.

Decisões que acompanham:
- **Fallback recusado, não substituído.** Sem contrato → **422** com a razão. Cair na
  regra do cliente é o próprio bug com outra roupa. `time-entries` perdeu junto o
  fallback "contrato ativo mais recente do cliente" — eram dois sorteios encadeados, e
  a tela já exige o contrato (63/63 lançamentos têm `contract_id`).
- **Na agenda o contrato pode vir dos apontamentos** (`contratoDosApontamentos`): o
  seletor do modal não é obrigatório, e as 11 faturas antigas sem `contract_id` provam
  que a chamada sem ele acontece. Apontamentos de contratos diferentes são **recusados**,
  não arbitrados — aplicar a regra de um ao valor do outro é a mesma classe de erro.
- **O contrato resolvido é gravado** em `invoices.contract_id` (POST e PUT). Sem isso a
  próxima edição o derivaria do zero, e novas faturas nasceriam órfãs como as 11 antigas.
- **Faturas antigas não foram tocadas.** As 11 sem contrato estão todas `recebido`, e o
  PUT já recusa fatura recebida — o caminho é inalcançável para elas.

`payables-fabricio.js` e `export-payables-fabricio.js` ainda leem a regra por cliente,
mas com `ORDER BY id` e só como *fallback* de exibição do split quando a fatura não tem
contrato. Não entram em cálculo gravado.

**O preview do `/time-entries` tinha o mesmo bug, em três lugares** (corrigido no mesmo
dia). `calcPreview` fazia `rules.find(r => r.client_id === ...)` e o `GET` de
`financial-rules` ordena por **nome do cliente** — com duas regras do mesmo cliente o
desempate volta a ser a heap. Com "Bokada(Renato) 85" selecionado o preview mostrava
**R$ 6.000** de bruto (regra #12, R$ 1.500/h) onde o contrato dá **R$ 340** (regra #8,
R$ 85/h), e o número exibido não era o que o backend gravava.

Os outros dois eram do mesmo tipo e passariam despercebidos:
- `contratoDoCliente()` escolhia "o primeiro contrato ativo do cliente" e **ignorava o
  contrato selecionado no formulário** — a config de deslocamento vinha do contrato
  errado, e com ela o campo de despesas que aparece só em `hora_despesas`.
- O demonstrativo do mês decompunha `victor_share` usando o `victor_fixed_per_hour` da
  regra do cliente: uma linha do Bokada por hora era quebrada com o fixo de R$ 800 da
  regra de projeto, e o "lucro" saía **negativo**.

Agora os três saem de `contratoSelecionado(form)` / `regraDoContrato(contrato)`, que
espelham `lib/financial-rule.js`. ⚠️ A fórmula do preview continua **duplicada** do
`calcular()` de `api/time-entries.js` (o backend importa `neon`, então não dá para
importá-lo no browser como está). Hoje as duas são linha a linha equivalentes; unificar
exige extrair `calcular` para um módulo puro em `lib/`.

### Pagamento com rateio (`lib/victor-rateio.js`) — 2026-08-10

`?action=pagar-distribuido` soma todas as categorias num **pool único** e o consome do mês
mais antigo ao mais novo. Isso paga o valor certo e no cliente errado: nada liga o INSS do
Pharmalog ao payable do Pharmalog — as categorias sobrevivem só como texto em
`payable_payments.notes`. `?action=pagar-com-rateio` é a alternativa: cada categoria é
consumida **primeiro dos payables que `fiscal_allocations` aponta como donos daquele
imposto**, e só o excedente cai no fallback (Pharmalog inteiro, depois os demais).

O rateio é a fonte da verdade sobre "de quem é este imposto" — é ele que a `/fiscal` exibe
em "Custo por cliente" e que `lib/fiscal-redistribution.js` usa para devolver o excedente ao
Victor. Pagar por outro critério faz o dinheiro sair de um cliente e o custo continuar
registrado em outro.

⚠️ **A âncora é a NOTA, não o mês.** `fiscal_allocations.invoice_id` →
`payables_victor.invoice_id`. Buscar o payable por `month/year = competência da apuração`
parece equivalente e não é, porque a apuração agrupa pela **data de emissão**: a competência
02/2026 rateia as invoices 6 e 11, cujos payables (28 e 42) têm `month = 1`; os payables com
`month = 2` (45, 44, 43) são das invoices 7, 12 e 21, rateadas em **03/2026**. Pelo mês, o
INSS de uma nota seria descontado de outra — sem erro, sem aviso.

Três decisões que fazem o resto encaixar:

- **Grava a MESMA tripla do `?action=distribuir`** — `payable_payments` +
  `fiscal_allocations` (`basis='consumo_payable'`) + `fiscal_payments`
  (`method='abatimento'`). Não há tabela nova: é essa tripla que `lib/fiscal-unlink.js`, o
  `?action=estornar-distribuicao` e o "Estornar abatimento" da `/fiscal` sabem desfazer, e
  a FK `payable_payment_id ON DELETE CASCADE` é o que permite estornar só esta sessão. Um
  registro paralelo deixaria os três estornos cegos.
- **Ordem das categorias é fixa** (`ORDEM_CATEGORIA`: das → inss → honorarios → escritorio →
  pro_labore → lucros → demais), não a ordem digitada. As com rateio têm alvo definido; uma
  categoria de fallback puro processada antes esvaziaria o payable do Pharmalog que o INSS
  dele precisa logo em seguida. Caso real conferido: `demais 8.400 + inss 324,63` mantém o
  rateio do INSS intacto e joga a despesa no que sobrou.
- **Fallback também quita a guia.** Se o INSS do Pharmalog saiu do saldo do Bokada (payable
  indisponível), a guia foi paga do mesmo jeito. Por isso a quitação é por CATEGORIA, não
  pela soma das linhas `tipo:'rateio'`. O teto é `saldoObrigacao` — pagar R$ 500 de uma guia
  de R$ 324,63 debita o payable, mas grava R$ 324,63 na obrigação e devolve o `excedente`.

Diferenças deliberadas em relação ao `?action=distribuir`:

| | `distribuir` | `pagar-com-rateio` |
|---|---|---|
| origem dos valores | apuração | digitados no modal |
| ordem de consumo | competência ASC, Pharmalog desempata | rateio primeiro; fallback = Pharmalog inteiro, depois os demais |
| trava contra duplicar | 409 por MÊS (qualquer elo) | 422 por CATEGORIA (obrigação já quitada) |
| `payable_payment_id` | `SELECT` sem limite | `ORDER BY pp.id DESC LIMIT 1` |

A trava por categoria substitui a do mês porque aqui pagar honorários em fevereiro e INSS em
março é uso normal — bloquear o mês inteiro impediria o segundo. O `LIMIT 1` corrige um bug
latente do `distribuir`: com um pagamento anterior de mesmo `(paid_at, notes)`, o
`INSERT … SELECT` casa duas linhas e grava a alocação em dobro.

**`ordenarFallback` é intencionalmente diferente de `ordenar()`** (`victor-distribution.js`),
onde a competência manda e o Pharmalog só desempata dentro do mês. Aqui a regra é "sem rateio
→ Pharmalog", e ele vem antes mesmo que outro cliente tenha competência mais antiga.

`de_lucro`/`de_servico` (gravados em `from_profit`/`from_service`) são **informativos**:
`payables_victor` tem um `paid_amount` único, não há duas colunas de pago para debitar. O
split segue a cascata de `aplicarDelta` — o lucro absorve primeiro —, inclusive na hipótese
sobre pagamentos anteriores.

Rateio que não pôde ser consumido (recebível pendente, caixa futuro, payable sem saldo) vira
`rateios_sem_saldo` com o motivo, e o valor **desce para o fallback** em vez de sumir. Sem
esse registro, o INSS do Pharmalog saindo do Bokada parece erro de cálculo.

O modal do "Receber" ganhou o checkbox **"Pagar pelo rateio da apuração"**, só no Flow A — o
Flow B (alvo específico) e a edição de sessão continuam no `pagar-distribuido`, porque lá o
usuário já escolheu o destino à mão. A prévia sai do **backend** (`aplicar: false`), não de
uma cópia da cascata no browser: prévia e gravação divergindo é exatamente o bug do teto de
caixa que o "Receber" já teve.

Junto foi corrigido em `estornarSessao` (edição de sessão): ele apagava os `payable_payments`
sem chamar `desfazerAbatimentoFiscal`, então os `fiscal_payments` de abatimento sobreviveriam
a uma sessão criada por esta rota — a obrigação seguiria paga com o dinheiro de volta no
saldo do Victor. Mesma correção que o `PATCH ?action=estornar` já tinha.

### Breakdown por cliente na aba Pagar Victor (`lib/victor-breakdown.js`) — 2026-08-10

A aba listava um card por **lançamento** e mostrava o imposto como leitura. Passou a listar
um card por **cliente**, com as cinco categorias (Lucro, Serviço, DAS, INSS, Escritório),
o saldo de cada uma e um input de pagamento por categoria. `?breakdown=true` no GET de
`api/payables-victor.js` devolve o breakdown ao lado de `data`.

**`montarBreakdown()` não calcula nada — agrega.** Serviço e lucro saem das colunas do
payable, a cascata de `cascataDoLucro()` e o imposto por cliente de `fiscal_allocations`
(`basis='proporcional_nf'`). Recalcular de `invoices`+`receivables`, como o pedido original
sugeria, criaria um segundo dono de cada número — a mesma armadilha do pró-labore com três
donos e da regra financeira sorteada pela heap. Por isso ele recebe as **linhas que o GET já
montou e filtrou**: lista e breakdown são a mesma leitura em dois ângulos.

**As três decisões abaixo foram ratificadas pelo Victor em 2026-08-10**, depois de
implementadas — não reabrir sem decisão nova. O código já estava como ele confirmou; a
revisão não gerou nenhuma alteração.

Três correções em relação à especificação, todas conferidas no banco:
- **`fab_share = lucro / 2` está errado** fora do split 50/50 — SteelDek NF#5 tem lucro 400 e
  Fabrício 400; Eurofral NF#19 tem 325,40 e 180,32. O valor vem de `invoices.fabricio_total`
  (via `r.conferencia`), nunca de uma divisão presumida. Ver `lib/fabricio-breakdown.js`.
- **A cascata parte do lucro BRUTO**, não do líquido. Subtrair o imposto real do
  `victor_profit` descontaria a provisão de 7% duas vezes, em toda linha.
- `invoices.invoice_date` e `das_amount` não existem — são `emission_date` e o rateio.

**Saldo por categoria.** `payables_victor` tem um `paid_amount` único, então serviço e lucro
são quebrados por `quebrarPago()` sob a hipótese de que **o lucro absorve primeiro** — a mesma
de `prepararCandidatos()` e de `aplicarDelta()`. Hipótese única entre exibição e pagamento é o
que impede o saldo mostrado de divergir do consumido. O pago das três categorias fiscais sai
das linhas `consumo_payable` do próprio cliente (inclui fallback: se o INSS do Pharmalog saiu
do Bokada, foi o saldo do Bokada que baixou).

Ficam de fora do breakdown, pelos motivos de sempre: previsões (sem payable, nada a pagar) e
linhas `origin='fiscal'` (o que se deve ao FISCO, não ao Victor — contá-las duplicaria o
imposto que já aparece rateado). Cliente cujo recebível ainda não foi pago vem com
`disponivel: false` e os inputs desabilitados: `candidatosDisponiveis()` o recusaria com 422,
e o usuário leria isso como bug.

#### Pagamento: `?action=pagar-com-rateio` ganhou alvo

O motor foi **reutilizado**, não substituído — é a tripla dele (`payable_payments` +
`fiscal_allocations` + `fiscal_payments`) que `lib/fiscal-unlink.js`, o
`?action=estornar-distribuicao` e o "Estornar abatimento" da `/fiscal` sabem desfazer. Um
endpoint novo nasceria com os três estornos cegos.

Cada item de `pagamentos` aceita agora `client_id` e `invoice_ids`:
- **`client_id`** restringe rateio e fallback àquele cliente. O que não couber **não vaza**
  para outro: vira `restante` e a gravação é recusada com 422 — debitar quem o usuário não
  escolheu seria pior que não gravar. Sem `client_id` o comportamento é o de antes.
- **`invoice_ids`** prende o consumo às notas do card. ⚠️ **Sem ele a prévia diverge do que
  é exibido.** Caso real reproduzido: pedindo "DAS do Pharmalog, R$ 345" no card de 03/2026,
  `ordemRateio` consome a maior fatia do mês (NF #7, 748,65) e debitava o payable **#45**,
  enquanto o serviço caía no **#28** (janeiro, competência mais antiga pelo `ordenarFallback`)
  — os dois fora do card, que seguia exibindo o mesmo saldo depois de pago.

Categorias novas `servico` e `lucro` (kind `null`): são o saldo do próprio payable, e **exigem
`client_id`** — sem alvo não há o que pagar além da cascata genérica, que é justamente o que o
breakdown veio substituir. ⚠️ Os rótulos entraram em `CATS` (`lib/victor-distribution.js`) **e**
em `ALL_VICTOR_CATEGORIES` (`Financial.jsx`) ao mesmo tempo: o parser da tela descarta rótulo
que não conhece (`if (!key) continue`), então uma sessão gravada com "Serviço: R$1000" e lida
por um parser desatualizado voltaria sem essa parcela — e reeditá-la pagaria a menos, sem erro.

**`quitacoesPorObrigacao` passou a acumular por obrigação.** A mesma guia agora chega repartida
em várias entradas ("DAS do Pharmalog" + "DAS do Bokada"); medindo cada uma contra
`saldoDe(ob)` — que só enxerga o já gravado — as duas veriam o saldo cheio e a soma passaria do
devido (guia de 300 recebendo 250 + 100). Agora as entradas do mesmo kind são somadas antes do
corte e sai **uma** linha de `fiscal_payments` por obrigação.

#### "Distribuição do saldo" em cascata — 2026-08-10

O painel do modal "Receber" mostrava uma linha por lançamento (`Saldo → Líquido`) e passou a
abrir cada uma em árvore: **Serviço Victor**, os três impostos rateados com o percentual da
guia, **Lucro** e o total. O cabeçalho `Saldo → Líquido` **ficou**: é o efeito do pagamento
sendo digitado, a razão de ser do painel; a árvore diz de que aquele saldo é feito.

Os dados já vinham prontos — `pendingVictor` sai do mesmo GET de `payables-victor`, que
enriquece toda linha com `.fiscal` e `.cascata`. O que se calcula na tela é só a **quebra do
que resta** em serviço e lucro, sob a hipótese de sempre: **o lucro é consumido primeiro**
(mesma de `quebrarPago`, `prepararCandidatos` e `aplicarDelta`). Hipótese única entre o que a
tela mostra e o que o backend debita — divergir aqui faria a prévia mentir sobre qual parcela
some.

⚠️ **O imposto não é consumido pelo pagamento.** Ele já está descontado do que o Victor recebe
(provisão retida na NF + cascata lucro→serviço) e não entra no pool. Aparece na árvore como
leitura, e o total é rotulado **"Sai de caixa"** — distinto de "Líquido" — para que ninguém o
some ao saldo consumível. `serviço + lucro = líquido` e `líquido + imposto = sai de caixa` são
invariantes verificadas contra as 20 linhas do banco.

**Bruto → menos impostos → Líquido** abre cada linha, antes da árvore. O saldo do payable
chega líquido e não dizia de onde veio; a subtração mostra a origem. `bruto = líquido +
imposto` (a mesma soma que antes se chamava "sai de caixa", agora contada na direção que se
lê de cima para baixo), e o rodapé da árvore saiu para não repetir o número com outra
história. Omitido quando não há imposto (contrato sem NF, como a Minas): "− R$ 0,00" é ruído.

⚠️ **É o bruto da parte do VICTOR, não o total da NF** — o que cabe ao Fabrício sai da nota à
parte e nunca passa por este painel. Confere na NF #6: 8.453,08 + 1.026,68 = 9.479,76, e
9.479,76 + 295,38 do Fabrício = os 9.775,00 da nota.

⚠️ **O bruto é derivado do que RESTA**, então acompanha o valor digitado. Sem nada digitado,
restante = saldo, e o bloco explica exatamente o saldo — que é a pergunta que ele responde.

⚠️ **Com o mês não redistribuído, o bruto fica alto.** O payable ainda carrega a provisão de
7% enquanto o imposto exibido é o real, então a diferença (`fiscal.a_redistribuir`) infla o
bruto — hoje em **13 das 14 notas** do banco, de R$ 0,14 (NF #6) a R$ 356,46 (NF #7). O bloco
diz isso em âmbar, com o caminho para `/fiscal`; sem o aviso, o número mais visível do painel
não reconciliaria com a nota e pareceria erro de cálculo.

**O percentual do rateio agora vem do backend**, em `r.fiscal.linhas[].percentual`, com o
denominador (`obrigacao_total`) trazido por CTE na mesma query — uma ida ao banco a menos, e a
query separada de `pesos` foi eliminada. Calculá-lo no browser como *fatia ÷ soma-dos-visíveis*
daria **100% sempre que a tela estivesse filtrada num mês**, que é o caso normal.

Junto foram corrigidos dois erros no percentual do breakdown por cliente, ambos invisíveis com
o filtro num mês só:
- **Sobrescrita:** `pesos[cliente][kind]` era atribuído por obrigação, então um cliente com
  NFs de competências diferentes ficava com o percentual da última. Agora acumula.
- **Denominador duplicado:** somar `obrigacao_total` por linha faz um cliente com duas NFs na
  MESMA guia contá-la duas vezes. O denominador é deduplicado por `obligation_id` (exato: uma
  NF pertence a uma competência, e há uma obrigação por kind/competência). No ano inteiro o
  Pharmalog saía com 54,55% onde a fatia real é **80,89%** — conferido por query direta.

⚠️ O percentual descreve **as NFs em tela**, não o cliente inteiro: no card de 03/2026 o
Pharmalog aparece com 29,78% do DAS porque só a NF #8 está ali — a #7 mora no card de 02/2026.
Antes exibia 94,39% (a fatia do cliente na guia) ao lado de um valor que era só o da NF #8:
o número e o rótulo descreviam conjuntos diferentes.

#### "Distribuição do saldo" virou tabela com cascata condicional — 2026-08-12

O painel do modal "Receber" trocou a árvore (`├─ Serviço / ├─ DAS / └─ Lucro`) e o bloco
`Bruto → menos impostos → Líquido` por uma tabela **CATEGORIA | BRUTO | LÍQUIDO** por
lançamento: **5 linhas trabalháveis** (Escritório, DAS, INSS, Lucro, Serviço — absorvem o
que é digitado), **SUB** (soma das 5, recalcula sozinha) e **FAB** (estática, sem líquido —
sai da FATURA e é paga na aba do Fabrício).

`alocarCascataDist()` (`Financial.jsx`) aloca cada categoria digitada em **dois passos**, os
mesmos de `planejarCategoria()`: (1) a linha própria da categoria, percorrendo todos os
lançamentos do mais antigo ao mais novo; (2) o que sobrar desce para **Lucro → Serviço**,
lançamento a lançamento.

⚠️ **A cascata é condicional, não posicional: linha já zerada é PULADA.** Digitar
"Escritório 150" com o escritório já quitado manda os 150 inteiros para Lucro/Serviço, em vez
de parar na linha zerada. É o que separa os dois cenários da especificação, e depende de o
backend saber quanto já foi abatido — `lib/victor-recorte.js` passou a trazer
`fiscal.linhas[].pago`/`.saldo` por **payable** (`consumo_payable` agrupado por
`payable_victor_id`, não por cliente como no breakdown da aba: o painel lista lançamentos, e
a mesma guia alcança mais de um).

⚠️ **O total absorvido é exatamente o digitado — nada é contado duas vezes.** Com 139,11 de
escritório em aberto, "Escritório 150" tira 139,11 da linha Escritório e 10,89 do Serviço; o
SUB cai 150, não 289,11. Conferido em Jan/2026 (Pharmalog #28).

⚠️ **Uma categoria não abate a linha de outra.** A capacidade de um pagamento de Escritório é
`escritório + lucro + serviço` — DAS e INSS ficam fora do alcance dele, e é por isso que o
"saldo disponível" da especificação era R$ 2.987,07 (98,57 + 0 + 2.888,50) e não o SUB. O que
passar disso vira `distSobraCategoria`, com aviso próprio, distinto do `distOverflow` (que é
o pool contra o saldo dos lançamentos).

**As 9 colunas** (2026-08-12): 5 de ESTADO — `Original → Absorveu → Ajust. bruto → Pagos →
Líquido` — e 3 de SIMULAÇÃO do que está sendo digitado — `Digitado → Será pago → Sobra`.
As duas últimas já eram calculadas por `alocarCascataDist()` (`absorvido` e o `liquido`
pós-alocação); só faltava expor.

⚠️ **`service_amount` e `profit_amount` JÁ chegam líquidos da cascata** (`aplicarDelta` grava
o lucro clampado em zero e o serviço reduzido). Então **ORIGINAL é reconstruído somando de
volta o absorvido**, não subtraindo: `original = bruto + absorveu`. A leitura intuitiva
(`ajust.bruto = original − absorveu` partindo de `service_amount`) descontaria o mesmo
imposto duas vezes — daria R$ 8.405,90 onde o valor real é R$ 8.452,95. Confere com a
própria tela, que já exibia R$ 429,95 de sobra (e não 382,90) para os R$ 8.000 digitados.

⚠️ **O SUB de ORIGINAL conta o imposto duas vezes por construção** e a tabela diz isso: o
"original" do Lucro é o lucro BRUTO, de onde o imposto ainda ia sair, e as três linhas
fiscais o listam de novo. A coluna que fecha com a nota é **Ajust. bruto** (= `subtotal_saida`).

#### ⚠️ ABSORVEU não é consumo — o lucro que o imposto comeu

Investigação de 2026-08-12: *"Lucros 8.900 consome TUDO do Serviço; deveria consumir 7.920,37
e deixar 323,42, porque o Lucro entra com 979,63"*. **Os 979,63 não existem como saldo.**
`payables_victor.profit_amount` do #28 é **0,00**: o imposto real (R$ 1.026,68) superou o lucro
bruto (R$ 979,63) e o serviço cobriu a diferença — o caso `capital_proprio` já documentado.
Na tabela, a linha Lucro aparece como `ORIGINAL 979,63 · ABSORVEU 979,63 · AJUST 0,00 ·
LÍQUIDO 0,00`, e é o ORIGINAL que se lê como disponível.

O motor estava correto em tudo o que a especificação pedia, verificado com os dados reais:
consumiu **8.900,00 exatos** (Pharmalog Jan 8.243,79 → Bokada Jan 656,21), **não tocou
DAS/INSS/Escritório** (SERÁ PAGO 0,00 nas três linhas dos dois clientes) e deixou **24
lançamentos intactos**. A conta esperada (`979,63 + 7.920,37`) só fecha contando duas vezes
um lucro que o imposto já levou.

A correção foi de leitura: a linha do Lucro passou a dizer **"imposto absorveu tudo, nada a
consumir"** (ou "imposto levou R$ X" quando sobrou algo), e a nota da tabela passou a separar
explicitamente as colunas de HISTÓRICO FISCAL (Original, Absorveu) das de SIMULAÇÃO
(Líquido → Será pago). Um número grande numa coluna chamada "Original", ao lado de um zero,
vai ser somado — não adianta só estar certo.

#### Os dois modos de cascata: IMPOSTO e TRABALHO — 2026-08-12

Cada categoria digitada opera num de dois modos, **derivados de `DIST_ENTRADA_LINHA`** (não
uma segunda lista — derivar é o que impede as duas fontes de divergirem):

| modo | categorias | cascata |
|------|-----------|---------|
| **imposto** | Honorários, Escritório, DAS, INSS | a própria linha → Lucro → Serviço |
| **trabalho** | Pró-labore, Lucros, Demais despesas | Lucro → Serviço |

As duas garantias — imposto não abate a linha de OUTRO imposto, e trabalho não abate imposto
nenhum — **já eram o comportamento** de `alocarCascataDist()` e de `planejarCategoria()`
(cujo passo 2 consome `rec._saldo`, que é serviço + lucro do payable, nunca o rateio de outro
kind). O que faltava era a tela DIZER isso: cada input ganhou etiqueta de modo e o painel uma
legenda. Nenhuma mudança de motor foi necessária.

⚠️ **`honorarios` é IMPOSTO, não trabalho** — ao contrário do que a especificação propunha.
É o kind rateado (`KINDS_COM_RATEIO = das, inss, honorarios`) e é ele que alimenta a linha
"Escritório"; o input `escritorio` é o kind legado de `victor_reserves`, sem rateio, mas
aponta para a mesma linha. Classificá-lo como trabalho tiraria a guia do contador do modo
protegido. É o mesmo par que já havia confundido a ordem da cascata em `ORDEM_CATEGORIA`.

⚠️ **Categoria de trabalho continua descendo para Lucro → Serviço**, e não "sem cascata
nenhuma" como a especificação pedia. Restringi-la à linha `lucro` a tornaria impagável: o
lucro é zerado pelo imposto na maior parte dos clientes, e foi de SERVIÇO que saíram os
R$ 8.900 de Lucros efetivamente gravados. Pró-labore e Demais despesas nem linha própria têm.

Os 4 casos da especificação, verificados contra a produção:

| caso | resultado |
|------|-----------|
| Escritório 500 | 496,16 da própria linha + 3,84 do Serviço; DAS/INSS intactos |
| Lucros 8.900 | 8.900 do Serviço; nenhum imposto tocado |
| Lucros 999.999 | consome Lucro 2.948 + Serviço 50.230,76, sobra 946.820,24; impostos intactos |
| INSS 500 | 500 da linha do INSS; Escritório/DAS intactos |

O aviso de sobra passou a nomear a categoria e a regra que a limitou — "R$ X não coube" sem
dizer de quê obriga a conferir as sete à mão.

🐞 **DIGITADO rateava por proporção enquanto SERÁ PAGO consome por ordem** — corrigido
2026-08-12. A primeira versão espalhava o valor digitado proporcionalmente entre TODAS as
linhas em aberto daquela categoria, em todas as competências do painel; o consumo é
sequencial, do mês mais antigo até o valor acabar. Duas distribuições diferentes para o
mesmo dinheiro: com 13 linhas de Escritório em aberto, "Honorários 150" mostrava
**DIGITADO 4,57** no Bokada de janeiro (3,05% de 150) ao lado de **SERÁ PAGO 10,89**, e
pintava números arbitrários em meses que a cascata nem alcançava.

Agora `direcionado` é gravado **no momento do consumo**, na mesma ordem e na mesma medida —
e só na primeira passada. O que transborda para Lucro/Serviço foi direcionado ao ALVO, não a
eles, então `total digitado − Σ DIGITADO` é exatamente o transbordo. Conferido: "Honorários
150" dá Σ DIGITADO = Σ SERÁ PAGO = 150 com DIGITADO igual a SERÁ PAGO em toda linha;
"Escritório 500" dá Σ DIGITADO 357,05 (o que coube) contra Σ SERÁ PAGO 500.

Categorias sem linha própria (Pró-labore, Lucros, Demais despesas) entram direto na cascata
Lucro → Serviço, que para elas É a primeira passada — então aparecem em DIGITADO ali. O modal passou de `max-w-md` para `max-w-3xl` (9 colunas não
cabiam em 448px) e a tabela rola na horizontal.

Identidades verificadas contra a produção em três cenários (nada digitado, `demais 8000`,
`escritorio 150` com transbordo): `original − absorveu = ajust. bruto`,
`será pago + sobra = líquido` e `SUB.será pago = total que coube`, em toda linha.

⚠️ **A tabela é ALOCAÇÃO por categoria; o cabeçalho é o saldo do lançamento.** São duas
leituras do mesmo pagamento e elas não coincidem por construção: o `?action=pagar-distribuido`
debita o saldo do payable (serviço + lucro) e grava a quebra por categoria em
`payable_payments.notes` — é essa quebra que a tabela mostra. Sem a frase de legenda, "Serviço
caiu 10,89" ao lado de "Saldo caiu 150,00" se lê como erro de conta. E **pagar aqui não quita
guia nenhuma**: `pagar-distribuido` não grava `fiscal_payments`. Quitação é na `/fiscal` ou
pela visão Cards da aba (`?action=pagar-com-rateio`).

#### Contrato sem NF vai para o fim da fila de consumo — 2026-08-12

`ordenar()` (`lib/victor-distribution.js`) ganhou um critério ANTES da competência:
**quem emite nota vem antes de quem não emite**. A Minas é recebida e paga à parte, então o
saldo dela só é consumido quando não sobrou mais nada — e nunca no meio dos outros clientes.
`candidatosDisponiveis()` passou a trazer `i.require_nf` para isso.

⚠️ **É ORDEM, não elegibilidade.** O payable da Minas continua elegível — consumir saldo é
origem de caixa, não incidência de tributo (a decisão registrada acima segue valendo). Só
foi para o fim. Isto é diferente da **tabela tabulada**, que a exclui por completo: lá se
rateia tributo, aqui se consome saldo.

⚠️ **A competência ASC agora vale DENTRO de cada grupo.** A Minas de janeiro vem depois do
Bokada de agosto — é o que "processar por último" significa. Antes o critério de competência
era global.

⚠️ **Os dois lados mudaram juntos.** `ordenar()` e o `sortedPending` de `Financial.jsx` são
espelhos: a ordem não é cosmética, é a sequência em que o pool é consumido, e mexer só na
exibição faria a prévia mostrar um consumo e a gravação fazer outro. Verificado contra a
produção com o comparador REAL extraído da tela: os 26 candidatos saem na mesma ordem nos
dois, com os 2 payables sem NF (#70 e #61) no fim e Pharmalog #28 → Bokada #42 abrindo
janeiro. A linha ganhou a etiqueta "sem NF · consumido por último", senão um cliente fora da
ordem de competência se lê como erro de ordenação.

⚠️ **`ordenarFallback()` (`lib/victor-rateio.js`) NÃO foi alterado.** Ele serve o
`?action=pagar-com-rateio`, onde o usuário escolhe o cliente à mão e a regra é
"sem rateio → Pharmalog". Mudá-lo alteraria o que os cards já em produção gravam, e a tabela
tabulada — o outro consumidor daquele motor — já exclui a Minas antes de chegar lá.

#### "Valores distribuídos" e "Valores a distribuir" — 2026-08-12

Duas seções acima da tabela de distribuição, no modal "Receber":

**Distribuídos** (verde) — o que já saiu, por categoria, com data e clientes atingidos.
Lido de `payable_payments` dos lançamentos listados. ⚠️ `notes` guarda as categorias da
**sessão inteira**, não a fatia de cada pagamento: uma sessão de R$ 173 espalhada por dois
payables grava a MESMA string nos dois, e somar as strings direto multiplicaria o valor pelo
número de lançamentos atingidos. Passa por `proportionalCats()`, o mesmo caminho de
`paymentEntries`/`editEntries`. Conferido contra a produção: soma das categorias = soma dos
`payable_payments` (R$ 23,00 nos dois).

**A distribuir** (âmbar) — saldo em aberto das obrigações da competência, por categoria.
Sai de `reserves` (o mesmo `devido − pago` que `fetchReserves()` já montava de
`fiscal_obligations`), menos o que está sendo digitado. `lucros` e `demais` têm `kind` null
em `CATEGORIA_KIND` e portanto nunca têm pendência — aparecem zeradas. O mapa é **importado**
de `lib/victor-rateio.js`, não copiado: uma segunda versão faria a seção procurar a obrigação
por um nome que o backend não conhece.

#### ⚠️ "Saldo do lançamento" e "imposto rateado" são coisas diferentes

Investigação de 2026-08-12: *"a cascata pulou o Pharmalog Jan, que tem R$ 139,11 de saldo
em Escritório"*. **Não pulou.** O payable #28 estava `pago` (8.452,95 de 8.452,95, saldo
zero) e por isso nem entra na lista de candidatos. Os R$ 139,11 são o **rateio de Escritório
da NF#6** — o que a empresa deve ao FISCO por aquela nota —, não dinheiro disponível no
lançamento, que é o que a empresa deve ao VICTOR. A cascata do modal consome saldo do
Victor; imposto rateado é leitura.

Os dois números vivem lado a lado na mesma linha da tabela justamente porque descrevem a
mesma NF por ângulos opostos, e é fácil somá-los mentalmente. O painel passou a dizer, para
cada lançamento quitado e escondido, quanto de imposto ficou em aberto nele e como alcançá-lo
(estornar em "Valores pagos" ou quitar em `/fiscal`).

A ordenação foi conferida no mesmo passo e está correta: competência ASC, Pharmalog primeiro
dentro do mês, depois saldo desc — `#42 Bokada jan → #45 Pharmalog fev → #44 Bokada fev →
#43 Enpla fev → #48 Pharmalog mar`. ⚠️ Um trace anterior sugeriu desordem porque o script de
teste lia a resposta crua da API sem aplicar o comparador da tela; ao investigar ordem, o
teste precisa usar `sortedPending`, não `data`.

#### ⚠️ "A cascata parou no meio do Pharmalog" — não parou (2026-08-15)

Relatado como bug de distribuição: *"paguei 8.900 e o Pharmalog ficou com 8.586,22 em vez
de 8.795,38; faltaram 209,16, e o Bokada recebeu 209,16 a mais"*. **A conta fecha exata.**

| payable | devido | pago ANTES | nesta sessão | pago | status |
|---------|--------|-----------|--------------|------|--------|
| #28 Pharmalog | 8.795,38 | **209,16** | 8.586,22 | 8.795,38 | **pago** |
| #42 Bokada | 711,45 | 0 | 313,78 | 313,78 | parcial |

Os 209,16 são a sessão de **10/02** (Pró-labore 186,16 + Demais despesas 23,00), cinco dias
anterior. O Pharmalog **foi esgotado 100%** — `paid_amount = total_amount`, status `pago` —
e o Bokada recebeu exatamente o que sobrou: `8.900 − 8.586,22 = 313,78`. A sessão inteira
soma **8.900,00**, e o total pago aos dois é 9.109,16 — o mesmo 9.109,16 que o próprio
relato cita como "Lucros + Pró-labore + Demais".

O esperado do relato (Pharmalog 8.795,38 **nesta sessão** + Bokada 104,62) pagaria os
209,16 **duas vezes**: 8.900 cobrindo 9.109,16.

A causa é de leitura, e é a terceira vez que a mesma confusão gera um chamado: o cabeçalho
mostrava só `Saldo: 8.586,22`, indistinguível de um lançamento que devesse isso. Agora diz
**`(de 8.795,38 · 209,16 já pago)`** — a cascata consome o SALDO, nunca o total devido, e
o par ao lado é o que torna isso visível sem abrir o histórico.

⚠️ Ao investigar isto por SQL: as colunas são `payable_payments.payable_id` +
`payable_type='victor'` e `amount` — **não** `payable_victor_id` nem `amount_paid`. Uma
query com os nomes errados falha em vez de mentir, mas custa tempo.

#### Lançamento quitado some do painel — e agora diz que sumiu (2026-08-12)

`sortedPending` filtra `saldoOf(r) > 0`, então um pagamento que QUITA o lançamento o faz
desaparecer da distribuição no mesmo instante. É correto — não há mais saldo a consumir —,
mas indistinguível de "o filtro quebrou": os R$ 8.900 em Lucros quitaram o Pharmalog #28 e
ele sumiu da tela sem explicação, junto com os R$ 139,11 de Escritório de janeiro que a
cascata usava. O painel passou a listar `quitadosOcultos` numa linha discreta, apontando
para "Valores pagos", onde o histórico deles continua acessível e estornável.

#### 🐞 Pagamento que QUITAVA o lançamento sumia do card — corrigido 2026-08-12

`fetchPendingVictor()` carregava só `pendente,parcial`. Quando um pagamento zerava o saldo,
o payable virava `pago` e **saía da lista** — levando junto o próprio pagamento que acabara
de ser feito, e com ele o botão de estornar. O total pago subia e o card não mudava.

Caso real: R$ 8.900 em Lucros + R$ 186,16 de Pró-labore foram gravados em DOIS payables
(#28 Pharmalog, R$ 8.429,95 — que quitou o lançamento — e #42 Bokada, R$ 656,21). O card
mostrava **R$ 642,77 de Lucros** (só a fatia do Bokada) em vez de R$ 8.900, e o R$ 23,00 de
"Demais despesas" que estava ali antes também tinha desaparecido, porque morava no #28.

A correção é `status: 'pendente,parcial,pago'`. **A distribuição não muda**: `sortedPending`
filtra `saldoOf(r) > 0` e um payable quitado tem saldo zero — o mesmo corte que
`candidatosDisponiveis()` faz no backend. Conferido: 39 linhas distribuíveis antes e depois,
e o card passou a somar exatamente os R$ 9.109,16 gravados.

⚠️ A lição estrutural: `pendingVictor` serve a DOIS consumidores com necessidades opostas —
a distribuição quer só o que tem saldo, o card quer todo o histórico. Filtrar na origem pelo
que um deles precisa quebra o outro em silêncio.

#### Expandir e estornar no card "Valores pagos" — 2026-08-12

O card verde (antes "Valores distribuídos") virou **"Valores pagos"**: cada categoria abre
em clique e lista os pagamentos individuais — data, cliente, competência, **de onde saiu**
(Lucro/Serviço) e um botão **Estornar** com modal de confirmação.

**Não foi criado um segundo card.** A especificação pedia um "VALORES PAGOS" separado, mas
no próprio mockup ele exibia os mesmos R$ 23,00 do card acima — mesma fonte
(`payable_payments` agrupado por categoria). Dois cards com o número idêntico leem como
R$ 46. O que faltava era **abrir** e **estornar**, e foi isso que entrou no card existente.

**Não foi criado `?action=reverter-pagamento`.** O `DELETE /api/payable-payments?id=X` já
recompõe `paid_amount`, `status` e o mês de caixa — uma rota nova nasceria sem as três
coisas. A tabela de distribuição recalcula sozinha por ser derivada de `paid_amount`, e por
isso o estorno **não devolve o valor para os campos de input**: ele recompõe o SALDO.

🐞 **O DELETE não desfazia o abatimento fiscal.** Era a lacuna documentada em
`lib/fiscal-unlink.js`, que `payables-victor.js`, `receivables.js` e `invoices.js` já
cobriam e só este caminho não: o CASCADE levava `fiscal_allocations`, mas o
`fiscal_payments` de `'abatimento'` sobrevivia e ninguém recalculava a obrigação — o DAS
seguia marcado como pago com o dinheiro de volta no saldo do Victor. Passava despercebido
porque não havia botão; agora há. Junto foi trocado o `DELETE … RETURNING` por um SELECT
antes: `desfazerAbatimentoFiscal` precisa **enxergar** as alocações, e o CASCADE já as teria
levado.

⚠️ **A unidade de reversão do abatimento é o MÊS, não o pagamento** — estornar um pagamento
que fazia parte de uma distribuição derruba a competência inteira. A resposta devolve
`fiscal: { obrigacoes, pagamentos_removidos }` e a tela avisa; sem isso, sumiriam pagamentos
que o usuário não mandou estornar.

⚠️ **`payable_payments` é UMA linha por sessão.** Se o pagamento cobria várias categorias, o
estorno devolve todas — o modal diz isso quando `categorias_da_sessao > 1`, senão o valor do
botão não bateria com o que some da tela.

Nada de `status='reversed'`: o estorno apaga a linha e grava a trilha em `notes`
(`Estornado em DD/MM/AAAA HH:MM (motivo)`), o padrão documentado — status fora do
vocabulário sumiria dos filtros de todas as telas.

A origem (Lucro/Serviço) é **derivada**, não lida: os pagamentos são percorridos em ordem
cronológica e cada um pega a sobreposição de `[acumulado, acumulado+valor]` com
`[0, profit_amount]`. É a hipótese única do sistema — o lucro absorve primeiro —, a mesma de
`quebrarPago()`, `prepararCandidatos()` e `aplicarDelta()`.

**Estorno em LOTE** (2026-08-12): checkbox por pagamento e "Estornar selecionados (N)". Roda
pelo **mesmo** `DELETE`, que passou a aceitar `ids: []` além de `id` — uma rota separada
duplicaria o unlink fiscal, o recálculo do pai e a trilha de auditoria.

⚠️ **Um POST só para o lote, nunca N chamadas.** O unlink fiscal apaga a distribuição
inteira da competência, então pode levar junto pagamentos que também estão na seleção: em
chamadas separadas, a segunda veria 404 num pagamento que o próprio estorno acabou de
remover. A resposta traz `pedidos`/`removidos`, e a diferença entre os dois é o que a tela
usa para explicar um lote de 3 que fez sumir 5.

⚠️ **Deduplicado por `payment_id`, nos dois lados.** A mesma sessão aparece em várias
categorias do card (um pagamento de "DAS + INSS" é UMA linha em `payable_payments`), então
a tela pode mandar o mesmo id duas vezes; o total da confirmação soma `valor_pagamento` de
ids distintos, não as fatias. E o pai é recalculado e anotado **uma vez** por payable — dois
pagamentos do mesmo lançamento gerariam duas linhas idênticas de "Estornado em".

Testado contra a produção com rollback, em dois cenários: (1) um pagamento — apagado,
`paid_amount` zerado, status `pendente`, trilha gravada, mês de caixa fora do mês apagado;
(2) lote de 3 pagamentos em 2 payables, com id repetido de propósito — `pedidos: 3` (não 4),
`removidos: 3`, os dois payables de volta a `pendente` e o que tinha dois pagamentos anotado
**uma** vez. Em ambos, as linhas foram restauradas ao estado original.

⚠️ Ao zerar os pagamentos, `recalcParent` devolve o mês de caixa ao do **recebimento do
cliente** (`mesDeCaixaOriginal`), não ao valor que estava gravado. É pré-existente e
deliberado: preservar o valor atual deixaria o payable encalhado no mês do pagamento
apagado, fora do teto de `candidatosDisponiveis()`.

⚠️ **A seção verde renderiza sempre, inclusive vazia**, e o nome "Valores a distribuir"
é exclusivo do modal. A primeira versão se escondia sem histórico e a visão Tabela da aba
tinha um "💸 Valores a distribuir" que era só o grid de inputs — a combinação gerou um
relatório de bug ("a verde não aparece") que não era bug: as duas seções vivem no **modal
Receber**, e o único `payable_payments` do banco é da **Lumen**, então em Imperium a verde
fica corretamente vazia. Conferido rodando a lógica da tela sobre a resposta real:
`distribuidosLista.length` = 1 na empresa 1 e 0 na empresa 2. O grid da aba virou
"💸 Valores a lançar" e a verde ganhou empty-state — sumir é indistinguível de quebrar.

⚠️ **A segunda seção NÃO desconta a primeira, de propósito.** O `?action=pagar-distribuido`
deste modal não grava `fiscal_payments`, então alocar R$ 150 ao Escritório aqui **não quita a
guia** — ela segue devida. Descontar os dois faria a pendência sumir da tela enquanto a
`/fiscal` continua cobrando. Quando a mesma categoria aparece nas duas seções, é exatamente
isso que está acontecendo, e a linha diz (`alocadoSemQuitar`).

#### "Fev aparecendo em Jan" NÃO é o filtro — 2026-08-10

Reportado como bug do filtro de mês (Bokada #42 comp 01 e #44 comp 02 aparecendo juntos).
Investigado com o handler real: **o filtro está correto onde ele existe.**

| rota | `month=1` | `month=2` |
|------|-----------|-----------|
| aba Pagar Victor (`?breakdown=true`) | só #42 | só #44 |
| `?status=pendente,parcial` competência | **todos os meses** | **todos os meses** |
| `?status=...` + `mode=caixa` | acumula até o mês | acumula até o mês |

A segunda linha é a "Distribuição do saldo" do modal "Receber", e ela **ignora month/year de
propósito**: o pool é consumido da competência mais antiga para a mais nova, e
`candidatosDisponiveis()` no backend também não filtra por competência — só pelo teto de
caixa. Recortar a prévia por mês a faria mostrar menos do que a gravação consome: a versão em
espelho do 🐞 "Receber gravava zero em silêncio", em que tela e backend usavam relógios
diferentes. **Não filtrar ali é o conserto, não o defeito.**

O que faltava era dizer isso. Duas mudanças, ambas só de leitura:
- o painel passou a declarar que lista **todas as competências em aberto até o mês de caixa**,
  da mais antiga para a mais nova;
- o card do breakdown mostra as **competências que agrega** — com o filtro num mês é uma
  etiqueta discreta, com "todos os meses" fica em âmbar e lista as oito. Um card por cliente
  somando jan+fev sem dizer que são dois meses é indistinguível de um filtro quebrado.

Cobertura de regressão: jan..ago × todos os clientes, nenhum lançamento aparece sob
competência que não é a sua.

#### 🐞 `month` na visão fiscal trazia o conjunto errado

Descoberto ao recortar o breakdown: as colunas do payable são de **competência**, e a query do
GET aplicava `p.month = ${month}` também no `mode=fiscal`. Pedindo fevereiro vinham os payables
de competência fev (#43, #44, #45) — cujas notas foram emitidas em **março** —, e o recorte por
`emission_date` zerava o conjunto inteiro. Agora `monthSql = fiscal ? null : month`: a query
devolve o superconjunto de dois anos e o mês fiscal é aplicado sobre `emission_date`, com o
mesmo `COALESCE` de `faturasDoMes` (e o mesmo cuidado de `emission_date` chegar como `Date`
pelo driver e string ISO pelo JSON). A lista nunca passou `month`, então só o breakdown expunha
o problema.

#### O que saiu

O checkbox **"Pagar pelo rateio da apuração"** e seu painel de prévia foram removidos do modal
"Receber", junto com `rateioBody`/`confirmReceiveRateio` e o efeito de debounce: o breakdown já
digita cada categoria no cliente a que ela pertence, então não há o que rotear. O modal ficou
sendo só o `?action=pagar-distribuido` (pool único) do **Flow B** e da **edição de sessão** —
que continuam existindo porque lá o usuário escolhe o destino à mão. O estorno segue por
lançamento (Histórico) e o abatimento fiscal na `/fiscal`: dois canais de pagamento para a
mesma guia é como o `paid_amount` de um dos dois passa a mentir.

⚠️ **Os três subtotais do card são rotulados de propósito.** `receber` (serviço + lucro) é o que
entra nos totais da aba; `impostos` é o que se deve ao fisco por conta daquele cliente; `saida`
é a soma. Colapsá-los num número só — como o `subtotal: 5232.25` da especificação — é como o
sinal do imposto se perde: `payables_victor` guarda o que a empresa deve **ao Victor**, e
imposto tem o sinal oposto. O card destaca `saida` (o desembolso total por aquele cliente) e
mostra `receber + imposto` embaixo: leitura de holerite, com o total e o desconto visíveis ao
mesmo tempo.

⚠️ **`receber − impostos` NÃO é um subtotal válido**, por mais natural que pareça ao ler
"quanto sobra". O que o payable registra já está líquido: em Jan/2026 o Pharmalog recebe
R$ 8.453,08 porque a provisão de R$ 684,25 foi retida na NF e a cascata absorveu outros
R$ 342,30 — juntos, os R$ 1.026,55 do imposto real (contra R$ 1.026,68 rateados; a diferença
de 13 centavos é o resíduo de arredondamento de sempre). Subtrair os impostos de novo daria
R$ 7.426,40 e descontaria o mesmo tributo duas vezes — o erro da cascata, deslocado para o
subtotal. Foi proposto e recusado na revisão de 2026-08-10.

### Os três momentos do imposto (`lib/victor-momentos.js`) — 2026-08-11

O custo fiscal de um cliente muda três vezes, e a aba só mostrava o último estado — o
número "mudava sozinho" entre duas visitas sem nada explicar. Agora os três aparecem lado
a lado no card, com o delta entre eles.

| momento | fonte | o que muda |
|---------|-------|-----------|
| **1 · Prévio** | `invoices.tax_amount` das notas do card | provisão de 7% retida na NF |
| **2 · Real** | `amount_estimated` rateado | DAS vira a alíquota efetiva do Simples |
| **3 · Final** | `amount_actual` rateado | guia oficial do contador |

São as MESMAS três etapas de `lib/fiscal-redistribution.js`, não um quarto caminho.

**Só o DAS muda entre 1 e 2 — e isso não é simplificação.** INSS e escritório prévios saem
da mesma fórmula mensal que a apuração usa (`proLaboreDoMes` → `calcINSS`; honorários é
valor fechado), então `previo.inss === real.inss` por construção. Inventar um "INSS prévio"
distinto daria um segundo dono a um número que só tem uma fórmula. Há uma invariante de
teste sobre isso.

⚠️ **Os três têm de descrever as MESMAS notas.** A primeira versão ancorava o prévio na
previsão do **mês de emissão** enquanto o card agrupa por **competência**: no card de
03/2026 o Pharmalog saía com prévio R$ 1.978,93 contra real R$ 566,77, e a "diferença entre
os momentos" era a troca das notas por baixo, não a alíquota. O prévio passou a sair de
`r.fiscal.provisionado`, que é por nota.

⚠️ **Os momentos 2 e 3 são reconstruídos pela PROPORÇÃO, não relidos.** `fiscal_allocations`
guarda um estado por vez — `lancar-guia` sobrescreve o rateio do estimado. Como `ratear()` é
proporcional à NF, o peso do cliente na guia é o mesmo nos dois, e `momentosDaLinha()` faz
`real = peso × amount_estimated` / `final = peso × amount_actual`. Um segundo motor de
rateio divergiria do primeiro no arredondamento — centavos que aparecem e somem.
`amount_actual` nulo é "guia não lançada", distinto de uma guia de R$ 0,00.

#### Momento 1 puro: o que ainda não virou nota

Bloco à parte (`breakdown.previstos`), fora dos cards: **horas apontadas sem fatura**
(`time_entries` cujo id não está em nenhum `invoices.time_entry_ids`) e **contrato mensal
sem nota no mês**. Não há input — sem payable não há o que pagar, e o lançamento do Victor
só nasce quando o cliente paga o recebível.

⚠️ **Contrato mensal não é projetado em mês fechado** (`projetarContratos: false`).
`contracts` não tem data de início nem de fim: um contrato ativo hoje parece ativo desde
sempre, e "sem nota no mês" seria lido como pendência em todo mês anterior à sua criação.
Os três contratos fixos faturaram só 06-07/2026 (SteelDek), 04/2026 (ALEX) e 07-08/2026
(Bokada) — sem o corte, janeiro aparecia devendo R$ 6.000 de um contrato que nem existia, e
a previsão do mês fechado ficava maior que o faturamento real dele. Horas apontadas entram
em qualquer mês: ali existe registro do trabalho, não uma inferência do calendário.

⚠️ **A previsão exige filtro de mês.** O piso do pró-labore é mensal e os honorários são
valor fechado; "a previsão de todos os meses" somaria dois pisos de INSS. Sem mês o bloco é
omitido — os momentos dos cards continuam funcionando, porque não dependem dele.

#### Histórico de pagamentos e caixa futuro

`historico_pagamentos` por cliente, com saldo corrente que parte do **total devido** e
desce. A última linha tem de terminar no `saldo_atual`; terminar noutro lugar denuncia
pagamento gravado fora de `payable_payments` — é a mesma conferência que `saldo_atual` ×
`subtotal_receber` faz por outro caminho.

A quebra por categoria de cada pagamento sai de **`parseNotes()`**, nova em
`lib/victor-distribution.js` — a inversa exata de `montarNotes()`, derivada de `CATS` e
morando ao lado dele. A advertência em `CATS` ("mudar um acento aqui quebra a leitura de
todo o histórico") só se sustenta com um lugar só para mudar.

`bloqueado_futuro` marca o saldo cujo mês de caixa é posterior a **hoje**.
`candidatosDisponiveis()` já o recusava, mas **em silêncio** — o card mostrava saldo, o
pagamento não acontecia e isso se lia como bug. O teto é a data corrente, não o mês do
filtro: a restrição é "não consumir dinheiro que ainda não entrou".

⚠️ **A restrição temporal NÃO foi implementada por competência**, como
`WHERE month <= mesRef AND year <= anoRef`. Esse filtro tem dois defeitos: quebra na virada
de ano (dez/2025 com referência mar/2026 dá `12 <= 3` = false) e filtra a coluna errada — um
payable de janeiro é pago em fevereiro *por construção*, então recortar por competência
descarta justamente o mês que se está olhando. É o 🐞 "Receber gravava zero em silêncio"
(2026-07-30) de volta. O teto correto é o de caixa, que já existia.

#### O que NÃO foi criado

Boa parte do pedido já existia e foi reusada em vez de reimplementada:

| pedido | onde já estava |
|--------|----------------|
| rateio de INSS e Escritório por cliente | `victor-breakdown.js:224`, desde 2026-08-10 |
| campo `competencias` | `victor-breakdown.js`, idem |
| Pharmalog-first no motor | `ordemRateio()` + `ordenarFallback()` em `victor-rateio.js` |
| cascata Lucro → Serviço | `debitar()` / `prepararCandidatos()`, idem |
| `?action=pagar-das`, `?action=pagar-pro-labore` | `?action=pagar-com-rateio`, com `categoria` |

Endpoints separados por categoria **não** foram criados de propósito: é a tripla do
`pagar-com-rateio` (`payable_payments` + `fiscal_allocations` + `fiscal_payments`) que
`lib/fiscal-unlink.js`, o `?action=estornar-distribuicao` e o "Estornar abatimento" da
`/fiscal` sabem desfazer. Uma rota nova nasceria cega aos três estornos.

**Pró-labore não quita guia** (decisão do Victor, 2026-08-11): `pro_labore` está fora de
`KINDS_COM_RATEIO`, cai no fallback Pharmalog-first com cascata lucro→serviço e grava só
`payable_payments`. Conferido em prévia: R$ 1.442,69 → payable #28, `sem_obrigacao:
['pro_labore']`, nenhum `fiscal_payments`. Criar a obrigação exigiria apurá-la junto com
DAS/INSS/honorários e reapurar todos os meses.

⚠️ **Os 7% de `contracts.tax_percentage` não são o DAS**, embora a tela chame o Momento 1
de "DAS prévio". São a provisão retida antes do split; o DAS sai da tabela do Simples
(`lib/taxCalc.js`), depende do faturamento do mês e da RBT12, e só existe após a apuração.
O rótulo é aceitável — é o que o Victor reserva —, mas no código a provisão nunca é
recalculada como se fosse imposto apurado.

### Tabela tabulada (`lib/victor-tabulado.js`) — 2026-08-12

A aba Pagar Victor ganhou uma segunda visão (**📋 Tabela** | **🗂️ Cards**, toggle no
cabeçalho): os totais são digitados **uma vez em cima** (as 7 categorias de
`RECEIVE_VICTOR_CATEGORIES`) e a tela mostra, por cliente e categoria,
**CLIENTE | CATEGORIA | BRUTO | % | LÍQUIDO | STATUS**, com uma linha **SUB** fechando o
cliente e **FAB** (informativa) embaixo. Endpoint:
`POST /api/payables-victor?action=calcular-distribuicao`, com alias em
`POST /api/payable-payments?action=calculate-distribution` (o caminho da spec — o handler
é um só).

`montarTabulado()` **não calcula valor financeiro novo**: BRUTO sai de
`categorias[cat].devido`, o % de `rateio_percentual` e o LÍQUIDO do `saldo` menos o que o
digitado absorve. A absorção segue **Escritório → DAS → INSS → Lucro → Serviço → próximo
cliente**, com o excedente de cada categoria descendo para o pool de Lucro/Serviço junto
com Pró-labore, Lucros e Demais despesas.

⚠️ **Esta visão é LEITURA e não grava.** A cascata dela **não é** a de
`lib/victor-rateio.js`, e a diferença é material: no `?action=pagar-com-rateio` o imposto é
quitado por **abatimento** — o dinheiro sai do payable do Victor, então pagar o DAS reduz
também o que ele recebe. Aqui cada categoria é independente: pagar o Escritório do
Pharmalog baixa a linha Escritório e o SUB, e não toca em Serviço. É o modelo pedido
("BRUTO sempre, LÍQUIDO reduz conforme paga") e é coerente enquanto ninguém gravar por
aqui. Ligar um botão de pagar a esta tabela recria o bug do teto de caixa que o "Receber"
já teve — prévia e gravação com semânticas diferentes. Por isso a barra de pagamento só
aparece na visão **Cards**, onde cada valor é digitado no cliente e na categoria a que
pertence.

⚠️ **O peso do rateio sai dos valores alocados, não do percentual exibido.** O percentual
é arredondado a 2 casas, e `632,40 × 0,9274 = 586,49` — um centavo abaixo dos R$ 586,50 que
`fiscal_allocations` gravou para o Pharmalog. A linha ficava "parcial" com R$ 0,01 em aberto
e o centavo transbordava para o Serviço: duas linhas mentindo por um arredondamento de
exibição. `pesosDaCategoria()` usa os próprios valores rateados, então digitar o total da
guia zera as linhas no centavo. Conferido em Jan/2026: Escritório 150 → Pharmalog 139,11 +
Bokada 10,89; DAS 632,40 → 586,50 + 45,90.

⚠️ **Cliente sem NF fica de fora** (`require_nf = false`, hoje só a Minas). Sem nota não há
`fiscal_allocations`, logo não há fatia de DAS/INSS/Escritório — e mantê-lo na tabela com as
três linhas zeradas convidaria a absorver imposto no saldo dele. Decisão do Victor
(2026-08-12): *"Minas fica apenas com lucro, sem DAS sem INSS sem escritório; geralmente
Minas eu recebo e pago à parte."* Isto é **diferente** do `?action=distribuir`, que continua
elegendo o payable da Minas como origem de caixa — lá se consome saldo, aqui se rateia
tributo. `breakdown.clientes[].sem_nf` é o marcador; quem sai aparece em `excluidos`, com o
motivo, para o total da tabela não parecer divergir do total da aba.

A **ordem de exibição/absorção** (`ORDEM_LINHAS`) e a do motor (`ORDEM_CATEGORIA` em
`lib/victor-rateio.js`) foram **alinhadas em 2026-08-12** — ver a seção seguinte. Mexer numa
exige mexer na outra: lembrando que o "Escritório" da tela é o kind `honorarios`, e que o
kind `escritorio` é o legado sem rateio.

### Ordem da cascata alinhada entre tela e motor — 2026-08-12

`ORDEM_CATEGORIA` passou de `das → inss → honorarios → …` para
`honorarios → das → inss → escritorio → pro_labore → lucros → demais`, batendo com a
`ORDEM_LINHAS` da tabela tabulada. Enquanto divergiam, a tela mostrava uma absorção e o
`?action=pagar-com-rateio` gravava outra — e só quando o dinheiro **não cobria tudo**, que é
exatamente quando alguém está olhando a tela para decidir o que pagar primeiro.

⚠️ **O item movido é `honorarios`, não `escritorio`.** "Escritório" na tela são os R$ 150 da
contabilidade, que é o kind `honorarios` — o único dos dois com rateio. O kind `escritorio`
é legado da migração de `victor_reserves`, nunca entrou em `KINDS_COM_RATEIO` e segue depois
dos três rateados, preservando a invariante original ("rateio antes de fallback puro", senão
uma Demais despesas processada primeiro esvaziaria o payable do Pharmalog que o INSS dele
precisa em seguida). Mover o `escritorio` legado não teria efeito nenhum sobre a cascata.

Conferido contra a produção, motor antigo × novo sobre os mesmos candidatos:

| cenário | resultado |
|---------|-----------|
| pool folgado (Jan/2026, 1.107,03 pedidos) | **idêntico** — `{payable 28: 1.107,03}` nos dois |
| `demais 8.400` + rateados | **idêntico** — a invariante do fallback continua valendo |
| pedido acima do pool (60.000 sobre 51.888) | **muda**: antes faltavam 6.611,94 de **honorários**; agora falta de **INSS**, e o Escritório é quitado 100% primeiro |

O **total debitado por payable é igual em todos os cenários**, inclusive no de escassez — o
que muda é qual categoria fica descoberta (e, portanto, o 422 que a gravação devolve). A
atribuição `from_profit`/`from_service` também fecha igual (Ago/2026: lucro 173,83 / serviço
1.326,17 nos dois); só a sequência das linhas troca, e ela já era informativa.

Três avisos existem porque cada um é um jeito de a tabela parecer quebrada:
`nao_coberto` (o digitado passou do devido), `origem_peso: 'nf'` (competência não apurada —
sem rateio, tudo cai em Lucro/Serviço) e `soma_percentual < 100` (parte da guia é de nota
fora do recorte, e o digitado foi repartido só entre os presentes).

#### `lib/victor-recorte.js` — o recorte da aba, extraído

A query de linhas + enriquecimento fiscal + `montarBreakdown()` vivia inline no GET de
`api/payables-victor.js` e passou a ter dois consumidores (o GET e a tabela). Virou
`carregarRecorte(sql, …)`. Se a tabela montasse a própria query, bastaria um filtro de mês
divergir para ela somar clientes que os cards não mostram — e a diferença apareceria como
erro de rateio, não como recorte diferente. Mesma razão pela qual `montarBreakdown()` recebe
linhas prontas em vez de ir ao banco. A extração foi conferida byte a byte contra a versão
anterior em 7 recortes (as 3 visões de data, com e sem mês, com `include_preview`, as duas
empresas): saída idêntica, exceto os campos novos `require_nf` e `sem_nf`.

### `dCompet` = dia da transmissão (`invoices.competencia`) — 2026-09-02

**Decisão do Victor.** A competência da NFS-e passa a ser o dia em que a nota é
**transmitida**, não o mês de referência da fatura nem a `emission_date` dela.

O bug era mudo: `invoices.competencia` existia mas **nunca havia sido gravada** (NULL nas
41 faturas), então o `dCompet` caía sempre no fallback `${year}-${month}-01`. As notas 29,
30 e 31, transmitidas em 01 e 02/09, saíram com **2026-08-01**.

| momento | fonte | vale para |
|---------|-------|-----------|
| `dCompet` da nota | `dataISO(new Date())` na transmissão | o documento fiscal |
| competência FISCAL | `invoices.emission_date` | DAS, RBT12, Fator R, rateio, visão fiscal |

As duas continuam **independentes**: transmitir hoje uma fatura de agosto emite a nota com
`dCompet` de hoje e mantém a apuração em agosto. Há teste sobre isso.

⚠️ **`dhEmi` teve de mudar junto, e só o SEFIN contou o porquê.** Ele saía de
`inv.emission_date`; com `dCompet` = hoje, a primeira transmissão real em homologação
voltou **E0015**: *"a data de competência informada na DPS não pode ser posterior à data de
emissão (dhEmi) da DPS"*. Toda fatura criada antes do dia da transmissão seria recusada —
que é o caso normal. `dhEmi` agora é `new Date()`, o instante em que a DPS é emitida, o que
também é o que ele significa (a `emission_date` é dado interno, não a emissão do documento).

⚠️ **`dataISO`, nunca `toISOString().slice(0,10)`.** `dataISO` desloca para o fuso de São
Paulo. Das 21h à meia-noite BRT o UTC já virou o dia: o `dCompet` sairia AMANHÃ e cairia no
mesmo E0015 — todo dia, por três horas.

⚠️ **`invoices.competencia` é REGISTRO, não fonte.** Gravada com `UPDATE` depois do sucesso
da transmissão (nunca antes: gravar ao montar o XML marcaria como transmitida uma nota que
o SEFIN recusou). Ela deixou de ser lida na emissão de propósito — reler faria uma segunda
emissão da mesma fatura, depois de um cancelamento, repetir a data da primeira. O histórico
por nota continua em `nfse_emissions.competencia`, que é onde ele tem de estar: uma fatura
tem várias emissões e agora elas têm datas diferentes.

⚠️ **`invoices.status` NÃO é tocada.** Foi pedido gravar `'ENVIADO'`/`'SUBSTITUIDA'` ali; o
vocabulário da coluna é `pendente|recebido` e é o que move "A Receber", o estorno e a
geração de payables — a armadilha inteira de "Não existe status estornado". O estado do
documento fiscal já tem dono: `nfse_emissions.status`.

⚠️ **A substituição continua com a competência da ORIGINAL.** Foi pedido que ela também
usasse o dia da transmissão; não foi aplicado porque o SEFIN recusa com **E0063** quando o
emitente é Simples ME/EPP (`opSimpNac` 2 ou 3 — o caso da Lumen) e a substituta altera
`dCompet`, tomador ou valor. Verificado em homologação com o certificado da empresa, e já
era a razão da trava de valor em `SIMPLES_TRAVADO`. Como substituir acontece noutro dia por
definição, mudar ali faria **toda** substituição ser recusada — depois de a DPS já ter
consumido um número no fisco.

A lista de NFS-e ganhou a coluna **Competência** ao lado de "Envio": nas notas novas as duas
coincidem, e é nas antigas que a diferença aparece.

Teste em `lib/nfse-competencia.test.js`, com **transmissão real em homologação** de uma
fatura com `emission_date` de 2020 — o cenário que o E0015 derrubava. Confere o `dCompet` no
XML que saiu, a gravação em `invoices.competencia`, que a prévia não grava nada, que a
apuração segue em 01/2020 e o corte de fuso das 22h30. Limpa emissões, operações, fatura,
recebível e a apuração.

### Tomador condicional da NFS-e (`invoice_client_id`) — 2026-09-01

Há cliente que contrata o serviço e pede a nota **em outro CNPJ** (a holding, uma
coligada). `contracts.invoice_client_id` diz para quem a nota sai; NULL — ou o próprio
`client_id` — é "emite para o cliente do contrato". O radio Sim/Não do formulário de
contratos escreve essa coluna.

⚠️ **Muda SÓ o destinatário do documento fiscal.** `client_id` continua sendo o dono do
serviço, e com ele o rateio Victor/Fabrício, a regra financeira (que sai do contrato — ver
`lib/financial-rule.js`), o recebível, os payables e a apuração. Ratear pelo tomador faria
o custo do serviço de um cliente aparecer no card de outro; é a mesma separação que já
existe entre "de quem é o imposto" e "de quem é o saldo".

⚠️ **A fatura CONGELA o tomador**, como já fazia com `require_nf`: `invoices.invoice_client_id`
é gravado na emissão (POST) e reescrito enquanto a fatura estiver pendente (PUT, que é o
único momento em que ela ainda é editável). Sem congelar, apontar o contrato para outra
empresa hoje reescreveria para quem uma nota **já transmitida** foi endereçada — e a
substituição, que relê a fatura, emitiria a substituta para outra pessoa.

A regra inteira é um COALESCE, e ele está escrito por extenso em **cinco** lugares porque o
driver do Neon não compõe fragmentos de SQL (mesmo motivo da trilha de auditoria em `notes`):

| arquivo | o que quebraria ao divergir |
|---------|------------------------------|
| `api/nfse-emit.js` | a nota sairia no CNPJ errado |
| `api/nfse-substituir.js` | a substituta trocaria de tomador no meio |
| `lib/nfse-setup-check.js` | a validação aprovaria o cadastro de um cliente e a emissão usaria o de outro |
| `api/nfse-list.js` | a lista de notas discordaria da nota transmitida |
| `api/nfse-operations.js` | o histórico fiscal nomearia o cliente errado |

⚠️ **A validação (`nfse-validate-setup`) tinha de mudar junto, não depois.** Ela é quem diz
"pronto para emitir": olhando o cliente do contrato, ela liberaria a emissão com base num
cadastro que a nota não usa — e a recusa por CNPJ/endereço faltando só apareceria na hora
de transmitir, apontando para a tela errada.

O dropdown do formulário **exclui o cliente base** e mostra o CNPJ de cada opção, avisando em
âmbar quando o escolhido está sem CNPJ (a emissão o recusaria com 422). O radio tem estado
próprio na tela (`tomadorOutro`): "Não" com o select ainda vazio é um estado legítimo da
interface que não tem representação no form, onde vazio significa "usar o cliente base" —
derivá-lo da coluna fecharia o select no primeiro clique. Salvar nesse estado é **recusado**,
senão a tela diria "outro tomador" e a nota sairia para o cliente base em silêncio.

Teste ponta a ponta em `lib/tomador-nfse.test.js`, contra a produção e em prévia: grava o
tomador, normaliza o caso "igual ao cliente base" para NULL, confere que o split
Victor/Fabrício não se mexe, e lê o **CNPJ dentro do `<toma>` do XML assinado**. A fatura de
teste usa a competência 01/2020 (vazia) e o `finally` apaga também a apuração que o POST
dispara — fatura, recebível, `fiscal_obligations` e as linhas `origin='fiscal'`.

### Contrato sem NF (`require_nf = false`) — 2026-07-27

Cliente que não pede nota (hoje só a **Minas Distribuicao**, contrato 4) fatura, recebe e
gera payables como qualquer outro — mas **não existe para o fisco**. A fatura herda
`require_nf` do contrato **na emissão** e o congela: é dado de competência, e desligar a NF
de um contrato hoje não pode reescrever notas já emitidas e apuradas.

Fica de fora de tudo que é fiscal, sempre pelo mesmo predicado (`temNf`, só `false` exclui —
coluna nula é tributável):
- `apurar` — faturamento do mês, RBT12, folha do Fator R e rateio por cliente;
- `faturasDoMes({ comNf })` — a base do rerateio (`lancar-guia`, `corrigir-escritorio`) e da
  redistribuição, para que o rateio enxergue exatamente a base que gerou a obrigação;
- previsão de impostos (`Financial.jsx`) e `faturamento_medio_mensal` (`Billing.jsx`).

`?action=distribuir` **não** foi filtrado de propósito: ele consome saldo dos payables do
Victor para quitar a guia, o que é origem de caixa, não incidência de tributo — o payable da
Minas continua elegível. Mudar isso é decisão de negócio.

A tela `/fiscal` mostra o que ficou de fora (`sem_nf` no GET), para que um DAS menor que o
faturamento do mês não pareça erro de apuração.

---

# 5. Estorno e abatimento fiscal

### Estorno e o abatimento fiscal (`lib/fiscal-unlink.js`) — 2026-07-26

`?action=distribuir` quita obrigações consumindo saldo dos payables do Victor, deixando
três registros amarrados: `payable_payments` (o dinheiro saindo), `fiscal_allocations`
(`basis='consumo_payable'`, o elo) e `fiscal_payments` (`method='abatimento'`, a quitação).

Os estornos do lado do faturamento apagavam só o primeiro. A FK
`fiscal_allocations.payable_payment_id ON DELETE CASCADE` levava o segundo junto, mas o
**terceiro sobrevivia** e ninguém recalculava a obrigação: o DAS seguia marcado como pago
enquanto o dinheiro voltava para o Victor — o mesmo valor contado duas vezes. E sem
alocação com `payable_victor_id`, o "Estornar abatimento" da tela `/fiscal` passava a
dizer "não foi distribuído", deixando o estado sem conserto pela interface.

`desfazerAbatimentoFiscal(sql, payableIds)` é chamado por `payables-victor.js`,
`receivables.js` e `invoices.js` **antes** de apagarem qualquer coisa. A unidade de
reversão é o **mês**, não o payable: a distribuição é um pool rateado entre vários
payables e o `?action=distribuir` já trata o mês como atômico.
`payables-fabricio.js` não chama — Fabrício não participa da distribuição fiscal
(`candidatosDisponiveis` só lê `payables_victor`).

Junto foi corrigido em `invoices.js`: o estorno apagava os payables **sem** apagar antes
os `payable_payments`, e `payable_payments.payable_id` não tem FK — os pagamentos ficavam
órfãos. A trava existente só recusa payable com status `pago`, então um payable
parcialmente consumido pela distribuição passava direto.

### ⚠️ Não existe status `estornado`
Os vocabulários reais são: `invoices` pendente|recebido · `receivables` pendente|pago ·
`payables_*` pendente|parcial|pago · `fiscal_obligations` previsto|apurado|parcial|pago.
Gravar um status fora dessa lista não arquiva o registro — ele sai dos filtros de todas
as telas, escapa do CASE de `recalcularObrigacao()` e do `status IN ('pendente','parcial')`
de `candidatosDisponiveis()`, e a cascata de consumo passa a ignorá-lo em silêncio.
Estorno é reversão de verdade (apagar o que a fatura gerou e voltar a `pendente`), não
marcação — e é semanticamente correto: estornar um payable não o mata, devolve-o a
`pendente`, porque o valor continua devido; estornar uma fatura a devolve a `pendente`
justamente para poder ser refaturada.

A **auditoria** que se quer de um "estornado" vive em `notes`, preservando o conteúdo
anterior em vez de sobrescrevê-lo:
```sql
notes = COALESCE(NULLIF(notes,'') || ' | ', '') || 'Estornado em ' ||
        to_char(now() AT TIME ZONE 'America/Sao_Paulo','DD/MM/YYYY HH24:MI') ||
        COALESCE(' (' || ${motivo}::text || ')', '')
```
Fica repetido em cada rota porque o driver do Neon não compõe fragmentos: uma tagged
template aninhada viraria parâmetro, não SQL. As rotas aceitam `motivo` opcional no body.
Ver `api/admin.js`, `lib/fiscal-unlink.js` e os PATCH `estorno`/`estornar` de
`invoices.js`, `receivables.js`, `payables-victor.js` e `payables-fabricio.js`.


---

# 6. APIs legadas e pendências

## 9. APIs legadas / mortas

- **`finance.js`** — ⚠️ LEGADO/MORTO. Não usar, não modificar.
- `contract-months.js` — calculador **antigo** (não considera `tax_client_percent`
  nem os dois tipos de imposto de forma unificada). Ver pendências.
- Tabela `projects` e `financial_rules.project_id` — modelo antigo por projeto,
  substituído por cliente.
- Tabelas `monthly_closings` / `payments` — fechamento mensal antigo.

---

## 10. Pendências conhecidas

- [x] 🐞 **Fator R travava no Anexo V** — corrigido com epsilon. `Billing.jsx:202`
      grava `prolabore = faturamento × 0.28`, exatamente na fronteira; em ponto
      flutuante `1316.35 / 4701.25 = 0.27999999999999997`, e o `fatorR >= 0.28`
      literal dava **false**, caindo no Anexo V (15,5%) em vez do III (6%).
      Agora `fatorR >= FATOR_R_MIN - FATOR_R_EPSILON` (`taxCalc.js`), com
      `FATOR_R_EPSILON = 1e-9`. Impacto: DAS de 2026 caiu R$ 5.189,94 no acumulado
      (~R$ 447/mês). **Nada foi reprocessado** — nenhuma obrigação fiscal havia sido
      gravada ainda; se o Victor já recolheu DAS pelo valor antigo, a diferença é
      crédito a apurar com a contabilidade, fora do sistema.
- [x] **`victor_reserves` → `fiscal_obligations`** — migrada (4 linhas, jul/2026,
      R$ 2.658,00) e a tabela + `api/victor-reserves.js` removidos. O card de Reservas
      da aba Pagar Victor passou a **ler** a apuração em vez de ter valores digitados:
      mostra o que ainda falta pagar (devido − pago), então cai sozinho conforme as
      guias são quitadas. Editar é em `/fiscal`.
- [ ] **Apuração fiscal — o que falta.** Já feito: `api/fiscal-obligations.js`
      (`?action=apurar`, `lancar-guia`, `distribuir`, `estornar-distribuicao`, GET),
      `api/fiscal-payments.js` (quitação), `lib/fiscal-status.js` (status da obrigação)
      e `lib/victor-distribution.js` (cascata de consumo — motor único do
      `pagar-distribuido` e do `distribuir`). O ciclo apurar → lançar guia → quitar →
      abater dos payables está fechado pela API, e a tela `/fiscal`
      (`src/pages/FiscalObligations.jsx`) cobre o ciclo inteiro. O backend fiscal está
      completo.
- [x] **Redistribuição do imposto real** — feito em 2026-07-26. `lib/fiscal-redistribution.js`
      + `?action=recalcular` + `?action=corrigir-escritorio`; `lancar-guia` passou a refazer
      o rateio. A tela `/fiscal` mostra as três etapas com antes/depois e um botão explícito
      de aplicar. Validado contra o caso Bokada (765 a 7%): só DAS a 6% → Victor 711,45 →
      719,10; com INSS e escritório → 685,98.
- [x] 🐞 **Reapurar mês distribuído apagava o vínculo do abatimento** — o DELETE do rateio
      em `?action=apurar` não filtrava `basis` e levava junto as linhas `consumo_payable`,
      deixando `payable_payments` órfãos (o estorno passava a dizer "não foi distribuído")
      e derrubando a guarda dos 409, o que liberava uma segunda distribuição sobre os mesmos
      saldos. Agora o DELETE é restrito a `proporcional_nf` e reapurar mês distribuído
      responde 409 pedindo o estorno antes.
- [x] 🐞 **`?action=distribuir` ignorava o que já fora pago** — o pool usava `valorDevido()`
      cheio em vez do saldo em aberto, então uma guia quitada no pix entrava inteira de novo
      na distribuição e `paid_amount` passava do devido. Agora o pool é o saldo.
- [x] **Honorários e piso do pró-labore hardcoded** — feito: viraram
      `company_settings.prolabore_percentual` / `prolabore_minimo` / `honorarios_mensal`,
      editáveis por `api/settings.js` (PATCH parcial). As constantes em
      `api/fiscal-obligations.js` sobraram só como fallback (`PARAMS_PADRAO`) para
      empresa sem linha cadastrada. Os parâmetros usados ficam congelados em
      `calc_snapshot.params`, então uma apuração antiga continua legível depois que
      o piso mudar.
- [x] **Pró-labore: dois donos** — resolvido de vez. O pró-labore deixou de ser dado
      guardado e virou cálculo: `proLaboreDoMes()` em `lib/taxCalc.js` é a fórmula
      única usada pela apuração, pelo Billing e pela previsão da tela. A coluna
      `company_settings.prolabore_mensal` (cache) foi removida, e com ela o problema
      de sincronização — não há mais valor para ficar defasado. `Settings.jsx` passou
      a editar os parâmetros (percentual, piso, honorários) em vez do valor final.
      Previsão e apuração agora dão exatamente o mesmo INSS (jul/2026: 178,31).
- [ ] **RBT12 estimada — parcialmente resolvido (2026-07-27).** O card "Previsão de
      Impostos" do `/financial` deixou de ler `company_settings.faturamento_medio_mensal`:
      a RBT12 dele passou a ser o **faturamento real do mês** (NFs com `require_nf`,
      somadas em `fetchTaxPreview`) × 12. Aquele campo é escrito pelo `Billing.jsx` com o
      total de **um** mês e envelhece — em Jan/2026 ele valia 24.100 (de fevereiro)
      enquanto o mês faturava 10.540, o que jogava a empresa na 2ª faixa e previa R$
      1.163,98 onde cabiam R$ 957,03 (alíquota 7,96% × 6%).
      **O que falta:** o card ainda anualiza um mês (× 12) em vez de somar os 12 meses
      reais como o `acumular12` da apuração, e ainda agrupa a NF pelo campo `month` da
      fatura, enquanto a apuração agrupa pela **data de emissão** — uma NF de dezembro
      emitida em janeiro cai em meses diferentes nas duas telas. Fechar isso é alimentar o
      card pelo `calculo` do GET de `/api/fiscal-obligations` em vez de recalcular no
      browser; muda o mês em que cada NF aparece no card, então é decisão do Victor.
      `faturamento_medio_mensal` continua existindo e sendo escrito pelo Billing — hoje
      só a tela de Configurações o usa.
- [ ] **Lumen IMAP** (`victor@lumendev.com.br`) — ingestão de e-mail só cobre Imperium hoje.
- [ ] **Migrations faltantes** para popular `time_entries.contract_id` e
      `contracts.financial_rule_id` em registros antigos (colunas já existem no schema).
- [ ] **Unificar o calculador do `contract-months.js`** com a lógica de `invoices.js`
      (impostos duplos, deslocamento).
- [ ] **Deslocamento no faturamento por agenda** — o calculador de fatura
      (`calcAgenda`) usa `horas × hourly_rate`, sem aplicar a lógica de deslocamento
      de `time-entries.js`.
- [x] **Autenticação nos endpoints** — feito: login JWT (8h) + `requireAuth` em
      todos os endpoints. Ver seção 4. Trocar `ADMIN_PASS` do valor inicial.
- [ ] Regras financeiras/contratos para os demais clientes Lumen (Nutribom, LecaCau,
      Hidronorth) e Imperium.
- [ ] Editar/rotacionar senha do banco; DNS `lumendev.com.br`.

---


---

# 7. Texto original das seções reescritas no CLAUDE.md

> Versão integral das partes que o CLAUDE.md agora resume (visão geral, clientes, schema, fórmulas, contratos, workflow).

# CLAUDE.md — Contexto do Projeto gestao_serv

> Estado atual do projeto (atualizado 2026-07). Documento gerado a partir da
> leitura completa de `/api`, `/src` e do banco Neon em produção.

---

## 1. Visão geral

- **Stack:** React 19 + Vite 8 + Tailwind CSS 3 (tema escuro) no frontend;
  Vercel Serverless Functions (ESM) em `/api/` no backend.
- **Banco:** Neon PostgreSQL (projeto `gestao_serv`), acessado via
  `@neondatabase/serverless`. Conexão por `process.env.DATABASE_URL`.
- **Repositório:** GitHub `victorfgm0190/gestao_serv`, branch principal `main`.
- **Deploy:** Vercel (Pro). Push em `main` → deploy automático.
- **Domínios:** `gestao-serv.vercel.app` / `lumendev.com.br`.
- **Roteamento SPA:** `vercel.json` reescreve tudo para `/index.html`.
- **Cron:** `vercel.json` agenda `/api/cron-sync` a cada 10 min (`*/10 * * * *`).

### 🔒 Regra crítica
**O Neon NUNCA é acessado direto do browser.** Todo acesso ao banco passa por
endpoints em `/api/`. Não criar código no frontend que fale com o Neon.

### Dependências principais
`@neondatabase/serverless`, `exceljs` (export Excel), `imap-simple` +
`mailparser` (ingestão de e-mail), `react-router-dom` 7, `dotenv`.
`xlsx` também está presente. Lint: `oxlint`.

---

## 2. Empresas e clientes

### Empresas (tabela `companies`)
- **Lumen** — `company_id = 1` (cor `#3B82F6`)
- **Imperium** — `company_id = 2` (cor `#8B5CF6`)

O switcher de empresa fica no `Layout.jsx` (lista fixa no frontend). Toda tela
recebe `activeCompany` via `useOutletContext()`.

### Clientes Lumen (company_id = 1)
| id | Nome | Domínio |
|----|------|---------|
| 7  | Pharmalog/ANB | — |
| 8  | SteelDek | — |
| 9  | Eurofral | — |
| 10 | Nutribom | — |
| 11 | LecaCau | — |
| 12 | Hidronorth | — |
| 13 | Bokada | — |
| 14 | Enpla (Atria) | — |
| 15 | Minas Distribuicao | — |

### Clientes Imperium (company_id = 2)
| id | Nome | Domínio(s) / regra de e-mail |
|----|------|------------------------------|
| 1  | Braga | bragacont.com.br |
| 2  | Dental | higimaster.com.br, dentalclean.com.br |
| 3  | The Best Açaí | ogrupothebest.com |
| 4  | Ucelo | ucelo.com.br + e-mail `no_reply@alerts.runrun.it` |
| 5  | Bokada | bokada.com.br |
| 6  | Sunstar | sunstar.com |

> Regras de classificação de e-mail vivem na tabela `email_rules` (só há regras
> cadastradas para Imperium). Ver seção 4 (`email-rules.js`, `ingest-email.js`).

---

## 3. Banco de dados — tabelas, colunas e tipos

Consultar sempre que necessário:
```sql
SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
ORDER BY table_name, ordinal_position;
```

### `companies`
`id` int · `name` varchar · `color` varchar · `created_at` timestamp

### `clients`
`id` int · `name` varchar · `email_domain` varchar · `created_at` timestamp
> ⚠️ **Não há `company_id` aqui** (conferido no banco em 2026-08-05; esta doc afirmava que
> havia). Os JOINs são sempre `clients c ON c.id = <tabela>.client_id`, e o recorte por
> empresa vem da tabela dona da linha (`invoices.company_id`, `payables_*.company_id`…).

### `projects`
`id` int · `company_id` int · `client_id` int · `name` varchar · `created_at` timestamp
> Legado (modelo antigo por projeto). O sistema hoje trabalha por cliente.

### `email_rules`
`id` int · `company_id` int · `rule_type` varchar (`domain`|`email`|`keyword`) ·
`rule_value` varchar · `target_client_id` int · `target_project_id` int · `created_at` timestamp

### `demands`
`id` int · `company_id` int · `client_id` int · `project_id` int ·
`sender_email` varchar · `sender_name` varchar · `subject` varchar · `body` text ·
`received_at` timestamp · `status` varchar · `origin` varchar (`email`|`manual`) · `created_at` timestamp

### `financial_rules`
`id` int · `project_id` int (legado) · `client_id` int · `hourly_rate` numeric ·
`has_tax` bool · `tax_percentage` numeric · `victor_fixed_per_hour` numeric ·
`has_fuel` bool · `fuel_value` numeric · `remainder_victor_pct` numeric ·
`remainder_fabricio_pct` numeric · `created_at` timestamp ·
`billing_type` varchar NOT NULL default `'hora'` (`hora`|`diaria`|`projeto`) ·
`daily_rate` · `victor_fixed_daily` · `monthly_fixed_value` · `victor_fixed_monthly` numeric ·
`is_net_value` bool default false · `nf_value_override` numeric(12,2) NULL (NF digitada no
modo líquido: por diária ou mensal; NULL = automático) · `tipo` varchar (legado, espelho de `billing_type`)
> Tipo de cobrança — ver "Tipo de cobrança da regra" na seção 6. `tipo` ('hora'|'por_projeto')
> continua sendo gravado em espelho por `api/financial-rules.js`, mas **ninguém lê**:
> a fonte é `billing_type`, interpretado por `tipoDaRegra()` (`lib/billing-type.js`).

### `contracts`
`id` int · `company_id` int · `client_id` int · `name` varchar ·
`billing_type` varchar (`contract`|`mensal`|`hora`|`dia`) · `contract_value` numeric ·
`victor_fixed` numeric · `remainder_victor_pct` numeric · `remainder_fabricio_pct` numeric ·
`has_tax` bool · `tax_percentage` numeric · `is_active` bool · `notes` text · `created_at` timestamp ·
`deslocamento_tipo` varchar (`nao_cobrado`|`hora`|`hora_despesas`) · `deslocamento_valor_hora` numeric ·
`financial_rule_id` int · `tax_client_percent` numeric · `require_nf` bool NOT NULL default true ·
`invoice_client_id` int FK → `clients(id)` ON DELETE SET NULL
> Tomador da NF quando ele **não** é o cliente do contrato. NULL (ou igual ao próprio
> `client_id`) = emite para o cliente do contrato — ver "Tomador condicional" na seção 6.

### `contract_months`
`id` int · `contract_id` int · `company_id` int · `client_id` int · `month` int · `year` int ·
`invoice_value` numeric · `contract_value` numeric · `victor_share` numeric · `fabricio_share` numeric ·
`tax_amount` numeric · `net_value` numeric · `notes` text · `created_at` timestamp

### `time_entries`
`id` int · `company_id` int · `client_id` int · `project_id` int · `entry_date` date ·
`description` text · `hours` numeric · `hourly_rate` numeric · `gross_value` numeric ·
`tax_amount` numeric · `net_value` numeric · `victor_share` numeric · `fabricio_share` numeric ·
`fuel_cost` numeric · `notes` text · `created_at` timestamp ·
`hora_inicial` varchar · `intervalo_inicio` varchar · `intervalo_fim` varchar · `hora_final` varchar ·
`horas_deslocamento` numeric · `valor_deslocamento` numeric · `despesas_deslocamento` numeric · `contract_id` int

### `invoices`
`id` int · `company_id` int · `client_id` int · `contract_id` int · `month` int · `year` int ·
`invoice_number` varchar · `invoice_value` numeric (NF) · `contract_value` numeric (base/bruto) ·
`tax_amount` numeric (imposto real) · `victor_service` numeric · `victor_profit` numeric ·
`victor_tax_diff` numeric (diff NF → Victor) · `victor_total` numeric · `fabricio_total` numeric ·
`billing_type` varchar (`contract`|`agenda`) · `time_entry_ids` int[] · `receivable_id` int ·
`status` varchar (`pendente`|`recebido`) · `notes` text · `created_at` timestamp ·
`require_nf` bool NOT NULL default true · `invoice_client_id` int FK → `clients(id)` ON DELETE SET NULL ·
`emission_date` date · `competencia` date
> `invoice_client_id`: tomador **congelado** na emissão da fatura, herdado de
> `contracts.invoice_client_id`.
> `emission_date` é a competência **fiscal** (DAS, RBT12, visão fiscal); `competencia` é o
> `dCompet` que **foi transmitido** na última NFS-e — registro, não fonte. Ver
> "`dCompet` = dia da transmissão" na seção 6.

### `receivables`
`id` int · `company_id` int · `client_id` int · `month` int · `year` int · `description` varchar ·
`amount` numeric · `paid_amount` numeric · `paid_at` date · `status` varchar · `notes` text ·
`created_at` timestamp · `origin` varchar (`faturamento`|null) · `invoice_id` int

### `payables_fabricio`
`id` int · `company_id` int · `client_id` int · `month` int · `year` int · `description` varchar ·
`amount` numeric · `paid_amount` numeric · `paid_at` date · `payment_method` varchar ·
`is_compensation` bool · `compensation_notes` text · `status` varchar · `notes` text ·
`created_at` timestamp · `origin` varchar · `invoice_id` int

### `payables_victor`
`id` int · `company_id` int · `client_id` int · `month` int · `year` int · `description` varchar ·
`service_amount` numeric · `profit_amount` numeric · `total_amount` numeric · `paid_amount` numeric ·
`paid_at` date · `status` varchar · `notes` text · `created_at` timestamp · `origin` varchar · `invoice_id` int ·
`payment_month` int · `payment_year` int (mês de caixa) ·
`kind` varchar(20) NOT NULL default `'manual'` (classificação de lançamento manual — o
imposto **não** vira linha aqui; ver "Composição fiscal na aba Pagar Victor") ·
`lucro_antes_escritorio` numeric · `lucro_antes_inss` numeric · `lucro_antes_das` numeric ·
`capital_proprio` numeric (saldo corrente da cascata Escritório → INSS → DAS; o fim da
cascata é o próprio `profit_amount` — ver "Cascata do lucro persistida")

### `payable_payments` (múltiplos pagamentos por payable)
`id` int · `payable_type` varchar (`victor`|`fabricio`) · `payable_id` int · `amount` numeric ·
`paid_at` date · `notes` text · `created_at` timestamp

### `company_settings` (configuração fiscal por empresa)
`id` int · `company_id` int · `regime` varchar (`simples_iii`|`simples_v`|`lucro_presumido`) ·
`faturamento_medio_mensal` numeric · `salarios_mensal` numeric · `iss_percent` numeric ·
`prolabore_percentual` numeric (default 0.28) · `prolabore_minimo` numeric (default 1621.00) ·
`honorarios_mensal` numeric (default 150.00) · `updated_at` timestamp
> `UNIQUE (company_id)`. Escrita **só** por `api/settings.js` — não criar endpoint
> paralelo para os mesmos campos. Os três parâmetros alimentam a apuração de
> `api/fiscal-obligations.js`; o piso acompanha o salário mínimo e muda todo janeiro.
>
> ⚠️ **Não existe coluna de pró-labore.** Ele é **derivado**:
> `proLaboreDoMes(faturamento, settings) = max(faturamento × percentual, piso)`,
> em `lib/taxCalc.js`. A coluna `prolabore_mensal` existiu como cache desse cálculo
> e foi removida em 2026-07-25 — três lugares a recalculavam de formas diferentes
> (Billing com 28% fixo sem piso, apuração com os parâmetros, previsão lendo a coluna)
> e os números divergiam. Ao mexer em pró-labore, use a função, não recrie a coluna.


### `monthly_closings` / `payments`
Tabelas do fechamento mensal (modelo antigo). Pouco/ não usadas pelas telas atuais.

---



### Dois tipos de imposto (distintos!)
1. **`tax_percentage`** — imposto **real** pago por Victor (ex.: 7%).
   **Desconta do bruto antes de dividir** entre Victor e Fabrício.
2. **`tax_client_percent`** — imposto **cobrado do cliente** por fora (ex.: 9,20%).
   **Majora o valor da NF** (gross-up). A diferença NF−base vai 100% para Victor.

### Contrato fixo (`billing_type = 'contract'` ou `'mensal'`)
```
base   = contract_value
NF     = tax_client_percent > 0 ? base / (1 - tax_client_percent/100) : base
diffNF = NF - base                              → 100% Victor
imposto_real = NF × tax_percentage/100          (informativo; sai da parte do Victor)
Victor   = victor_fixed + (base - victor_fixed) × victor_pct/100 + diffNF
Fabrício = (base - victor_fixed) × fabricio_pct/100
```

### Contrato por hora (`billing_type = 'hora'` / fatura `agenda`)
```
bruto   = hourly_rate × horas
imposto = bruto × tax_percentage/100
liquido = bruto - imposto
Victor fixo = victor_fixed_per_hour × horas
restante    = liquido - Victor fixo
Victor lucro = restante × victor_pct/100
Fabrício     = restante × fabricio_pct/100
NF      = tax_client_percent > 0 ? bruto / (1 - tax_client_percent/100) : bruto
diffNF  = NF - bruto                             → 100% Victor
Victor total = Victor fixo + Victor lucro + diffNF
```

O calculador está unificado em `api/invoices.js` (`calcContrato` e `calcAgenda`).
Ele recebe do frontend `tax_percentage_used` e `tax_client_percent_used` (percentuais
efetivamente usados na fatura, que podem diferir dos cadastrados no contrato — o
frontend oferece atualizar o contrato quando o valor digitado é maior).

### Split Victor/Fabrício
Definido por `remainder_victor_pct` / `remainder_fabricio_pct` (na regra financeira
e/ou no contrato). Padrão 50/50. Alguns clientes são 100/0 (só Victor).

### Deslocamento (por contrato)
`deslocamento_tipo`: `nao_cobrado` | `hora` | `hora_despesas`.
As **horas de deslocamento faturadas vão 100% para Victor** (fora do split com
Fabrício). Lógica em `api/time-entries.js` (`calcular`). Configurável em `deslocamento_valor_hora`.

### Fluxo de faturamento
1. Gera fatura (`invoices` POST) → cria `receivable` automaticamente (`origin='faturamento'`).
2. Marca receber como pago → cria `payables_victor` + `payables_fabricio` (`origin='faturamento'`).
3. **Registros com `origin='faturamento'` são protegidos** — não deletar direto
   (retorna 403). Para remover, **estornar a fatura/recebimento**.
4. Estorno verifica se algum payable já foi pago; se sim, bloqueia.

### Múltiplos pagamentos
`payable_payments` guarda cada pagamento; `payable-payments.js` recalcula o status
do pai: soma 0 → `pendente`; 0 < soma < total → `parcial`; soma ≥ total → `pago`.

---

## 7. Contratos existentes no banco

```sql
SELECT c.id, cl.name AS cliente, c.name AS contrato, c.billing_type,
       c.financial_rule_id, c.tax_client_percent
FROM contracts c JOIN clients cl ON cl.id = c.client_id ORDER BY c.id;
```

| id | Cliente | Contrato | billing_type | rule_id | tax_client_% | tax_% | has_tax |
|----|---------|----------|--------------|---------|--------------|-------|---------|
| 1 | SteelDek | Stelldek | contract | 6 | 9,20 | 7 | sim |
| 2 | Pharmalog/ANB | PHARMALOG HORA | hora | 5 | 0 | 7 | sim |
| 3 | Eurofral | EUROFRAL POR HORA | hora | 7 | 0 | 7 | sim |
| 4 | Minas Distribuicao | Minas(Borsato)115 | hora | 10 | 0 | 7 | sim |
| 5 | Bokada | Bokada(Renato) 85 | hora | 8 | 0 | 7 | sim |
| 6 | Enpla (Atria) | Enpla hora 90 | hora | 9 | 0 | 7 | sim |

### Regras financeiras vinculadas (`financial_rules`)
| id | Cliente | hourly_rate | victor_fixed/h | tax_% | split V/F |
|----|---------|-------------|----------------|-------|-----------|
| 5 | Pharmalog/ANB | 115,00 | 100,00 | 7 | 50/50 |
| 6 | SteelDek | 1600,00 | 800,00 | — | 50/50 |
| 7 | Eurofral | 156,00 | 100,00 | 7 | 50/50 |
| 8 | Bokada | 85,00 | 85,00 | 7 | 100/0 |
| 9 | Enpla (Atria) | 90,00 | 90,00 | 7 | 100/0 |
| 10 | Minas Distribuicao | 115,00 | 115,00 | 7 | 100/0 |

> No contrato fixo do SteelDek, `hourly_rate=1600` é reaproveitado como valor do
> contrato e `victor_fixed_per_hour=800` como o fixo do Victor.

---

## 8. Workflow de desenvolvimento

1. **Victor descreve** o que precisa (em linguagem natural).
2. **Claude.ai** transforma em um prompt técnico detalhado.
3. **Claude Code** implementa no diretório `C:\projetos\gestao_serv`.
4. **Vercel** faz deploy automático ao dar push em `main`.

Convenções dos prompts:
- Todo prompt **começa com o aviso do diretório** (`C:\projetos\gestao_serv`) e o
  contexto de stack.
- Todo prompt **termina com:** "Build, commit e push ao finalizar."
- Confirmar lógica financeira com Victor antes de implementar mudanças de cálculo.

Ambiente (Windows):
- Shell primário PowerShell; Bash (POSIX) também disponível.
- Build: `npm run build` (Vite). Lint: `npm run lint` (oxlint).
- Migrações de banco: criar endpoint temporário em `/api/`, rodar contra o
  `DATABASE_URL` do `.env`, confirmar e remover — sem commitar a migração.

---


## Observações para Claude Code
- Windows: no PowerShell usar cmdlets nativos; via Bash usar sintaxe POSIX.
- Não criar endpoints/queries que acessem o Neon direto do frontend.
- Confirmar lógica financeira com Victor antes de implementar.
- Ao terminar uma tarefa: **build, commit e push**.


---

# 8. IBS/CBS na DPS e leiaute por ambiente — 2026-12-01

**Diagnóstico.** A DPS saía sem o grupo `IBSCBS`. Baixado o pacote oficial (gov.br/nfse →
Documentação atual / RTC) para `docs/nfse-schemas/`: o XSD de **produção** (v1.01,
2026-02-09) ainda é o da NT 004; a NT 009 (Anexo VI v1.04) só foi implantada na **produção
restrita** (20/10 e 25/11/2026, página "Atualizações e implantações"). As estruturas
diferem — e a restrita já recusava o XML de produção inteiro:

| transmissão em homologação | retorno |
|----------------------------|---------|
| XML de sempre (`versao 1.00`, sem `finNFSe`) | **E1235** "invalid child element 'cLocEmi' … expected 'cMotivoEmisTI, finNFSe'" |
| + `finNFSe`/`indDest` na raiz, `versao 1.01` | **E1235** "invalid child element 'cNBS'" — na NT 009 o `cNBS` vem antes do `xDescServ` |
| + ordem do `cServ` corrigida | **autorizada** (nº 25) |
| + grupo IBSCBS (CST 000 / cClassTrib 000001 / cIndOp 100301 / NBS 1.1501.10.00) | **autorizada**; SEFIN calculou IBS UF 0,05% + Mun 0,05% (vIBSTot 1,24) e CBS 11,20% (vCBS 138,26) sobre vBC 1.234,50; vTotNF 1.234,50; verCalcIBSCBS 1.7.3 |

⚠️ A primeira comparação dos XSDs olhou presença/ocorrência e não ORDEM — foi o que deixou o
`cNBS` passar. A comparação final (`ordem.py`, por tipo alcançável a partir de `TCInfDPS`)
mostra que, no que emitimos, só mudam: `finNFSe`/`indDest` na raiz, o grupo IBSCBS e a ordem
do `TCCServ`.

**Decisão do Victor (opção C ajustada):** leiaute é configuração por ambiente
(`leiaute_dps_prod`/`leiaute_dps_homolog`), não regra fixa por `tpAmb` — quando a NT 009 for
para produção, troca-se na tela sem deploy.

**Diferenças de estrutura do grupo:**
- `nt004`: `IBSCBS/{finNFSe, indFinal, cIndOp, indDest, valores/trib/gIBSCBS/{CST, cClassTrib}}`.
- `nt009`: `finNFSe` e `indDest` na raiz de TODA DPS; grupo `IBSCBS/{indFinal, cIndOp, valores/trib/{CST, cClassTrib}}`.
- Em ambos o grupo é irmão de `<valores>` (fim do `infDPS`), não fica dentro de `valores/trib`.

**Migração** (`POST /api/admin?action=migrate-ibscbs`, idempotente, com CHECK nos
vocabulários). Rodada pela função exportada `migrateIbscbs` com o `DATABASE_URL` — a
chamada HTTP com o `CRON_SECRET` como token admin foi bloqueada pela política do agente.

**Anexo VIII, item 01.06** (para escolher o NBS): 1.1501.10.00, 1.1501.20.00, 1.1507.10.00,
1.1507.20.00, 1.1507.90.00, 1.1510.00.00 — todos com cIndOp 100301 e cClassTrib 000001
(1.1501.20.00 e 1.1510.00.00 admitem também 200043/200044). O NBS cadastrado na época,
1.1503.00.00, só aparece correlacionado ao item **01.01**.

---

## Gestão de Processos — subclientes (2026-12-05)

**Pedido:** um cliente (ex.: grupo com várias empresas/CNPJs) passa a ter subclientes, e o
check de cada etapa passa a ser por subcliente.

**Verificação antes de criar tabela:** não havia cadastro reaproveitável. `clients.cpf_cnpj`
é um CNPJ único (o do tomador da NFS-e); `client_companies` é cliente × Lumen/Imperium;
`contracts.cnpj` é texto livre por contrato (5 contratos preenchidos). Criado `client_units`.

**Modelo:** `client_units` (global, sem exclusão — inativar tira dos seletores, mantém nos
projetos), `proc_project_units` (quem participa do projeto) e `proc_stage_checks.unit_id`
(NULL = no cliente). O `UNIQUE(stage_id, client_id)` virou índice único por expressão
`(stage_id, client_id, COALESCE(unit_id, 0))`; o `ON CONFLICT` cita a expressão igual.
FKs de `unit_id` com CASCADE: só disparam quando o cliente é apagado.

**Transições** (`set-clients` com `units`, ou `set-units`, numa transação):
- 0 → N: com `copiar`, as linhas do cliente (concluído, data, observação) são copiadas para
  cada subcliente; com ou sem cópia, as linhas no nível do cliente são apagadas.
- N → 0: decisão de implementação (o pedido só dizia "confirmar e voltar"): etapa concluída em
  TODOS os subclientes volta marcada no cliente, com a data mais recente; o resto é apagado.
- Subcliente desvinculado: checks dele apagados. Cliente desvinculado: checks e subclientes.
A tela mostra um passo "Confirmar alterações" com o Sim/Não da cópia por cliente.

**Percentuais** saíram do SQL do `list-projects` e do browser para `lib/proc-progress.js`
(um dono): cada subcliente conta 1, cliente sem subclientes conta 1; checks órfãos não contam.

**Teste:** `api/processes.js` exporta as ações; elas rodaram contra a produção numa conexão
`BEGIN … ROLLBACK` (migração 2×, CNPJ inválido/duplicado, cópia, marcar todos, 5/6 no
list-projects, desvincular, N→0, inativo). Nada ficou no banco. CNPJ: DV movido para
`lib/cnpj.js` (re-exportado por `api/consultar-cnpj.js`).

### Subclientes — complemento (2026-12-05)

- **Coluna-resumo e rodapé:** contagem "2/3" com três estados (`estadoDe()` em
  `lib/proc-progress.js`): pendente cinza, parcial amarelo, concluído verde ✓. Tooltip lista o
  que falta (subclientes na etapa; etapas por coluna; no resumo do rodapé, subclientes que não
  concluíram todas as etapas — estado e % seguem os checks).
- **Nome único por cliente:** produção tinha 0 subclientes (sem duplicados). `unaccent` estava
  disponível mas não instalada, e não é IMMUTABLE — criada `client_unit_nome_chave(text)`
  (`lower(translate(btrim()))`), dona única da regra, usada pelo índice e pela pré-checagem da
  API. Inativos contam. A migração recusa (409, com a lista) se houver duplicado.
- **Sem nome automático:** a consulta BrasilAPI no formulário só oferece fantasia/razão social
  como botão "Usar como nome"; o campo nunca é preenchido sozinho.
- Regra N→0 mantida (decisão do Victor).


### Status geral e comentário do cliente no projeto (2026-12-29)

- Três colunas em `proc_project_clients` (`status_ok`, `comentario`, `status_em`). `status_em` só
  anda quando o status muda (inclusive ao voltar para não avaliado), nunca pelo comentário.
- `set-clients`/`update-project` já eram incrementais (DELETE dos desvinculados + INSERT com
  `ON CONFLICT DO NOTHING`); nada mudou ali. Desvincular o cliente apaga status e comentário.
- `get-project` lê as colunas por `to_jsonb(pc) ->> '…'`: antes da migração saem NULL, sem erro;
  `set-client-status` responde 503 com a orientação.
- Popover próprio em portal (o `ObsModal` das células é modal de tela cheia preso à etapa).
- Teste: ações contra a produção em `BEGIN … ROLLBACK`; tela no Edge headless com API simulada.

## Contrato mensal propaga para meses futuros + vigência no Salvar (2026-12-18)

**Sintoma:** ROMANELLI REFORMA (#19, mensal R$ 4.500) e SteelDek (#1) apareciam em Dez/2026
(faturados) e sumiam em Jan/2027, inclusive do filtro de clientes. Pensava-se que dependia do
"+ Mês" (`contract_months`).

**Diagnóstico (dados de 18/12/2026):** `contract_months` tem 0 linhas e nunca participou. O A
faturar já era virtual (`pendenciasDoPeriodo` → `competenciasDoContrato`), mas filtrava
`M ≤ mês corrente`: em Dez/2026, Jan/2027 era "futuro" e não gerava pendência. O filtro de
clientes do Faturamento é derivado de faturas + pendências do mês, então o cliente sumia junto.
Os dois contratos estavam ativos, sem fim, com fatura em Dez/2026.

**Correção:** `competenciasDoContrato` sem teto quando `hoje` não é passado; o A faturar não passa.
Mensal/contract aparece em todo M com início ≤ M ≤ fim. Avulso segue limitado ao mês corrente.

**"Editar não salva":** a reprodução (PATCH do mesmo body da tela, em transação desfeita) não deu
erro: `tax_percentage ''` já virava NULL. O que "não salvava" era o **Último mês cobrado**: ficava
na seção Encerrar, o Salvar não o enviava e o PATCH não o lia. Ele só era gravado pelo botão
Encerrar (que também desativa). Agora o campo "Vigência — último mês cobrado" fica no formulário e é
gravado pelo Salvar (contrato continua ativo; 409 se antes da última fatura). O Encerrar usa o
mesmo mês. `contratoEncerrado` = fim + `is_active=false`; `contratoSelecionavel` aceita
vigência futura. O contrato #19 tem `has_tax=true` com `tax_percentage` NULL (veio da regra #25,
igual): o card mostrava "Imposto: %". Agora o Salvar recusa imposto marcado sem %, e o card mostra
"% não informado". Com o imposto desmarcado, `tax_percentage` vazio grava 0.

**Avulso, mesmo ajuste (2026-12-18, em seguida):** MINAS REFORMA - 3 MESES (#20, avulso R$ 6.000,
calendário Nov/26, Dez/26, Jan/27, vigência até Jan/2027, só Nov/26 faturado) não aparecia em
Jan/2027. Causa: `competenciasDoAvulso` ainda filtrava `≤ mês corrente`. O `hoje` virou opcional e o
A faturar não passa mais. `baseDoAvulso` (POST/PUT) nunca teve trava de mês futuro; os 422/409 ficam.
Teste: `lib/contract-avulso.test.js`.
