# Ciclos do negócio — a lógica matemática, sem Notion

Condensado de `config/algoritmo.json`, `src/lib/diagnostico-conta.js`, `lead-time.js`, `compras-previsao.js`, `relatorios-ciclo.js`, `plano-anuncios.js`, `retroalimentacao.js`, `lucro.js`, `calibracao.js` (16/11/2026). Tudo aqui é cálculo sobre dados do Mercado Livre + 3 números que o cliente informa. Notion é só onde a tarefa aparece; não entra em nenhuma fórmula.

Convenção: **u** = unidades vendidas em 28 dias · **r** = receita 28 d · **v** = visitas 28 d · «premissa» = número da casa em `config/algoritmo.json`, substituído pelo informado quando existe.

---

## 0. Os 3 dados que o cliente precisa dar

Sem eles, metade das fórmulas devolve «—». Nenhum é inventado.

| Dado | Onde entra | Sem ele |
|---|---|---|
| **Custo por produto** (ou CMV % da conta) | margem, capital em estoque, lucro, reinvestimento, caixa | sem margem, sem capital, sem lucro |
| **Prazo do fornecedor** (lead time, dias entre pedir e chegar) | ponto de reposição, corte de ruptura, quando pedir | premissa 21 d |
| **Metas do mês** (GMV, ROAS/ACOS máx., margem) | regra `ads_abaixo_meta`, probabilidade da meta | Ads só pelo equilíbrio da conta |

---

## 1. A base de tudo: ritmo de venda e curva ABC

**Ritmo (vendas/dia)**
```
v28   = u ÷ 28
tend  = (u14 ÷ 14) ÷ v28           limitado a [0,7 ; 1,5]
vBase = v28 × tend                 (ritmo previsto)
vCons = v28 × min(tend, 1)         (conservador: nunca assume alta)
```
Estoque zerado: a tendência não cai (quem não tem estoque não vende, não é queda de demanda) e o base usa o ritmo de antes da falta.

**Curva ABC** (por receita acumulada): A até 80 % da receita, B até 95 %, C o resto. Só curva A e B entram em compras; sem receita = C.

**Cobertura** = `estoque ÷ vel_dia` (dias de estoque). **Giro** = `u ÷ estoque`.

---

## 2. Estoque: por que fura e o que impede de furar

### O que gera o problema
Furo = o estoque acaba **antes** da reposição chegar. Não é «estoque baixo»; é estoque baixo *em relação ao prazo do fornecedor*.

### A matemática
```
ponto_reposicao = ⌈ vel_dia × (lead_time + segurança) ⌉     segurança = 7 d (premissa)
```
É o nível de estoque em que você **tem** que pedir. Abaixo dele, mesmo pedindo hoje, falta.

```
corte_ruptura  = min( max(10 d, lead_time informado) , lead_time )
em_ruptura     = cobertura < corte_ruptura
```
Lê-se: com prazo informado de 30 d, qualquer anúncio com menos de 30 dias de estoque já está em ruptura. Com a premissa (21 d), o corte fica em 10 d (a premissa não amplia o alarme).

**Receita em risco** (a fórmula única da regra `estoque_ruptura` e dos avisos):
```
dias_sem_estoque = max(0, lead_time − cobertura)
risco            = (r ÷ 28) × dias_sem_estoque
cenários         = 50 % / 100 % / 130 % do risco
```

### O que fazer (o que o sistema calcula)
```
horizonte     = lead_time + ciclo_compra (30 d) + segurança (7 d)
quanto_pedir  = ⌈ ritmo × horizonte − estoque ⌉          (faixa: vCons … vBase)
quando_pedir  = o dia em que estoque cai ao ponto_reposicao
zera_em       = estoque ÷ vBase
```
Se `zera_em < lead_time`, o gargalo é o **prazo do fornecedor**: comprar hoje não resolve — a saída é adiantar o pedido do próximo ciclo ou negociar prazo.

**Estratégia:** a reposição que chega antes de zerar **não é ruptura, é o ciclo**. O jogo é manter `estoque ≥ ponto_reposicao` nos produtos A/B. Prioridade da regra `estoque_ruptura` é a mais alta do sistema (p = 0,85, urgência 5) porque é a única perda que não volta: visita sem estoque é venda do concorrente e o anúncio perde relevância.

---

## 3. Ciclo financeiro: venda → liberação → caixa

### A ideia
Dinheiro entra em três tempos: o cliente compra (venda), o ML libera (dias depois), você paga o fornecedor (antes ou depois). O ciclo de caixa é o descompasso entre eles.

```
ciclo_de_caixa = dias_de_estoque + prazo_recebimento − prazo_pagamento_fornecedor
```
Positivo = você financia a operação (precisa de capital de giro). Negativo = o fornecedor financia você.

### O que o sistema calcula hoje
```
vendas 30 d previstas = faixa(vCons, vBase) × 30
líquido               = vendas × fator_líquido      fator = (receita − tarifas − frete − reembolsos) ÷ receita, medido
a pagar               = pedidos ao fornecedor em aberto (quando registrados)
```
Prazo de recebimento: «—» (o ML não entrega `money_release_date` na coleta atual) — a receber por semana só com notas fiscais autorizadas.

### O que fazer
- Reduzir **dias de estoque** dos produtos C (capital parado) e nunca dos A (ruptura).
- Alinhar o **ciclo de compra** ao prazo de liberação do ML: pedir perto de receber.
- Produto com margem baixa e giro alto é bom para o caixa; margem alta e giro baixo prende capital — o relatório de estoque mostra os dois.

---

## 4. Lucro: a DRE por venda

```
Receita bruta
(−) cancelados · (−) reembolsos        = Receita líquida
(−) tarifas ML · (−) frete pago pelo vendedor
(−) Ads · (−) custo dos produtos · (−) impostos (só se % informado)
= Margem de contribuição
```
Só sai número quando tarifas/frete/custo foram lidos em 100 % das linhas do período — nunca extrapola.

**Margem negativa** (regra `margem_negativa`, p = 0,70): preço − tarifa − frete − custo < 0. Vende e perde. Antes de qualquer Ads ou promoção nesse anúncio (é dependência declarada).

**Lucro por unidade** = `margem % × preço médio`. É o que alimenta o reinvestimento.

---

## 5. Caixa gerado no mês

```
caixa = receita líquida − Ads do mês − compras do mês
```
Por competência. Exige as três parcelas medidas; compra não registrada ≠ R$ 0. É o **teto** do reinvestimento.

---

## 6. Escalabilidade: crescer X % sem quebrar

Para cada cenário g ∈ {10 %, 25 %, 50 %}:
```
compra_g   = ⌈ ritmo × (1+g) × horizonte − estoque ⌉     por produto
capital_g  = Σ compra_g × custo
ads_g      = (g × receita28) ÷ (ROAS × fator_marginal)    fator = 0,5–0,7 (retorno piora ao escalar)
```
**Gargalo em ordem:** prazo do fornecedor (produtos que zeram antes do pedido chegar) → estoque (precisa comprar) → caixa (capital > caixa gerado) → Ads.

Lição: escalar venda sem antes resolver o gargalo de cima só antecipa a ruptura.

---

## 7. Reinvestimento: onde o dinheiro rende mais

Opções por produto:
```
Estoque:  investir = compra × custo ;  retorno = lucro/un × unidades
Ads:      investir = 25 % da verba ;   retorno = verba × ROAS × 0,5–0,7 × margem − verba
ordem   = retorno_base × p_da_regra          (estoque_ruptura 0,85 · ads_escalar 0,50)
pode voltar = min( caixa gerado , Σ opções com retorno > 0 no cenário conservador )
```
Nunca investe mais que gerou, nem em opção que só rende no otimista.

---

## 8. Ads: quando entrar, escalar, reduzir

| Regra | Condição | O que fazer | p |
|---|---|---|---|
| `ads_entrar` | anúncio A/B sem Ads, conversão ≥ benchmark, estoque ok | começar com verba pequena | 0,45 |
| `ads_escalar` | ROAS ≥ 1,3 × ROAS da conta, custo ≥ R$ 20, cobertura ≥ 21 d, conversão ≥ benchmark | +30 % de verba, conferir em 7 e 14 d | 0,50 |
| `ads_reduzir` | ROAS ≤ 0,5 × ROAS da conta (ou ≥ 30 cliques sem venda) | realocar 50–100 % da verba | 0,70 |
| `ads_abaixo_meta` | ACOS acima do máximo informado nas metas | reduzir até a meta | 0,55 |

**Receita extra prevista** = `verba extra × ROAS × fator marginal`. **Dependências:** Ads nunca nasce antes de ruptura, margem negativa e anúncio restrito estarem tratados — tráfego em cima de problema só amplifica o problema.

**Equilíbrio econômico** (quando há custo): `ROAS_alvo = 1 ÷ margem`. Abaixo disso, cada venda via Ads perde dinheiro.

---

## 9. Conversão e exposição: o que vende mais

**Benchmark de conversão** = conversão dos anúncios A/B da própria conta (nunca um número universal).

| Regra | Lógica | Ganho previsto |
|---|---|---|
| `ima_conversao` | conv < benchmark × 0,75 com v ≥ 150 e u ≥ 3 → gap de conversão com sinais (preço acima do «preço para ganhar», sem frete grátis, poucas fotos) | `v × gap × fração fechada` |
| `frete_gratis` | curva A sem frete grátis | `u × ganho de conversão (premissa)` |
| `conteudo_fotos` | abaixo do nº de fotos padrão (só catálogo próprio) | idem |
| `catalogo_buybox` | perdeu a caixa de compra no catálogo | fração da queda recuperada |
| `queda_conversao_anuncio` | conv caiu ≥ 25 % contra o próprio histórico enquanto o controle (demais anúncios) não caiu | recuperar o que caiu |
| `queda_exposicao_anuncio` | visitas −30 % vs controle; causas: Ads desligou, preço subiu, conteúdo mudou, sazonal | idem |
| `preco_mudou_vendas_cairam` | preço subiu e vendas caíram, controle estável | reverter/testar preço |
| `promocao_giro` | estoque > 90 d de cobertura (excesso) com margem positiva | promoção para girar |
| `sazonal` | data comercial do calendário na janela (curva A) | pico × fator da data |

**O que mais vende, na evidência do sistema** (priors + regras, do mais confiável ao menos):
1. **Não furar estoque** (0,85) — a única ação que nunca depende de hipótese.
2. **Cortar Ads sem retorno** (0,70) e **margem negativa** (0,70) — parar de perder é certo; ganhar é hipótese.
3. **Ads com ROAS comprovado** (0,50) e **promoção de giro** (0,50).
4. **Conversão** (frete grátis 0,40, fotos 0,35, ficha/título 0,30) — funciona, mas o efeito é menor e demora a medir.
5. **Duplicação** (0,30) — só com objetivo e briefing; é aposta.

Esses priors se movem: a calibração diária compara previsto × realizado por regra e o Neo re-estima (encolhimento K = 5).

---

## 10. Prioridade: o que vai primeiro

```
nota = 0,40 × impacto_financeiro + 0,20 × gravidade + 0,25 × evidência_causal + 0,15 × facilidade
impacto = valor_esperado ÷ GMV   (≥ 5 % → 100 · 3 % → 85 · 2 % → 70 · 1 % → 55 · 0,5 % → 40)
gravidade = urgência × 20 · facilidade = (6 − esforço) × 20
nota_final = nota ajustada em odds × fator aprendido   fator ∈ [0,70 ; 1,35]
```
**Foco:** teto por regra (3 frete grátis, 4 fotos…), **5 ações na semana**, resto na fila. Sequência do Manual: saúde → disponibilidade → cadastro/duplicação → otimização → tráfego/promoção → expansão.

---

## 11. Estado da conta: queda, estagnação, crescimento

Receita dos últimos 14 d vs 14 anteriores:
```
variação ≥ +10 % → crescimento · ≤ −10 % → queda · entre → estagnação
z = (ua − ub) ÷ √(ua + ub) ; só conta se |z| ≥ 1,645 e unidades e receita andam na mesma direção
≥ 25 % = forte · base < 8 unidades = sem_base
```
Pequena variação sem significância = ruído = estagnação. Nunca «queda» com 8 → 5 vendas.

O estado muda **o peso das famílias**: em queda, defesa (estoque, preço, Ads ruim) sobe; em crescimento, expansão (Ads, duplicação) sobe.

---

## 12. Aprendizado: por que o plano de um cliente fica diferente do outro

Para cada família de ação, mede-se **antes × depois com controle** (anúncios parecidos sem a ação). Taxa de melhora da família **neste estado** da conta vs no geral:
```
p_est = (melhorou + 5 × p_geral) ÷ (n + 5)       só se n ≥ 8 e Wilson diverge do geral
fator = p_est ÷ p_geral  limitado a [0,70 ; 1,35]
```
Regras de risco (estoque, reduzir Ads) **não** são julgadas por «vendas subiram» — são isentas.

**Honestidade embutida:** associação temporal ajustada, nunca causalidade confirmada; cada previsão tem fórmula + premissas + fonte da probabilidade; «—» com motivo em vez de zero.

---

## 13. Plano para absorver a estrutura (ordem de estudo)

| Semana | Foco | Prova de que absorveu |
|---|---|---|
| 1 | **§1–2**: ritmo, ABC, ponto de reposição, corte de ruptura, quanto/quando pedir | Pegar 1 cliente, 3 produtos A, calcular à mão ponto de reposição e comparar com `/cliente › Produtos e estoque` |
| 2 | **§3–5**: ciclo financeiro, DRE, caixa | Montar a DRE de um mês no papel; dizer qual das 3 parcelas falta e por quê |
| 3 | **§8–9**: Ads e conversão | Para 5 anúncios, classificar: entrar/escalar/reduzir/nada, com ROAS da conta e benchmark; conferir com o plano |
| 4 | **§10–11**: prioridade e estado | Dado um plano gerado, explicar a ordem das 5 primeiras ações pela fórmula da nota |
| 5 | **§6–7**: escalabilidade e reinvestimento | Para +25 %, nomear o gargalo e o reinvestimento com maior retorno × p |
| 6 | **§12**: aprendizado e calibração | Ler `/metodologia › calibração` e explicar por que um prior subiu ou caiu |

Regra de ouro ao estudar: toda vez que um número aparecer, pergunte **de qual fórmula veio e qual premissa usou**. Se não souber responder, está na tela errada — vá a `/metodologia`, que lista fórmula, fonte e janela de cada métrica.

---

## Onde confirmar cada fórmula no código

- Ritmo/compras: `src/lib/compras-previsao.js` (`ritmoPrevisto`, `preverCompras`)
- Ruptura/risco: `src/lib/lead-time.js` (`corteRuptura`, `emRuptura`, `riscoRuptura`)
- Ponto de reposição, cobertura, ABC, benchmark: `src/lib/diagnostico-conta.js` (`DEFINICOES`)
- 8 relatórios: `src/lib/relatorios-ciclo.js`
- DRE: `src/lib/lucro.js`
- Regras e previsões: `src/lib/plano-anuncios.js`; priors e limiares: `config/algoritmo.json`
- Estado e fatores: `src/lib/retroalimentacao.js`, `config/retroalimentacao.json`
- Prior efetivo e calibração: `src/lib/calibracao.js`
