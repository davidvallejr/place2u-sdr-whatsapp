# Algoritmo portável dos ciclos do negócio

Especificação para reimplementar a lógica em qualquer sistema (planilha, Python, outro backend), sem Mercado Livre nem Notion. Entrada = séries e cadastros; saída = diagnóstico, ações priorizadas e previsões. O explicativo das fórmulas está em `ciclos-do-negocio-logica.md`; aqui é o contrato.

A parte de **medição e aprendizado** (antes × depois com controle, escada de evidência, fator) já existe como módulo sem domínio em `~/place2u-plugins/merovingio` (Python puro com autoteste). Este documento cobre o que vem antes: diagnóstico → regras → prioridade → ciclos.

---

## 1. Contrato de entrada

```
Produto {
  id, nome, curva?                 // curva é calculada; só entra se já existir
  serie_unidades: {dia: n}         // ≥ 56 dias para comparar 28 × 28
  serie_receita:  {dia: valor}
  serie_visitas:  {dia: n}?        // opcional; sem ela não há conversão
  estoque: n | null                // null = não lido (≠ 0)
  preco, custo_unit | null
  frete_gratis: bool, n_fotos: n?
  ads: {custo, receita, cliques}?  // mesma janela de 28 d
  lead_time_dias | null, lead_time_fonte: 'cliente'|'equipe'|null
}
Conta {
  produtos: Produto[]
  tarifa_pct?, frete_medio?        // só para a DRE
  metas: {roas_min?, acos_max?, margem_min?}?
  compras_mes?, ads_mes?           // só para o caixa
}
Config = algoritmo.json (limiares, compras, priors, max_por_regra, dependencias)
```

Regra de ouro do contrato: **ausente é `null`, nunca 0**. Toda saída que depende de um `null` sai `null` + `motivo`.

---

## 2. Pipeline (ordem fixa)

```
1. janelas()        → atual [hoje−28, hoje−1], anterior [hoje−56, hoje−29]
2. base(produto)    → u, u0, r, r0, v, v0, u14
3. ritmo(produto)   → v28, tend, vBase, vCons
4. curvaABC(conta)  → A ≤ 80 % receita acum., B ≤ 95 %, C resto
5. estoque(produto) → cobertura, ponto_reposicao, corte_ruptura, em_ruptura, risco
6. conversao(conta) → benchmark = conv dos A/B cobertos; conv de cada produto
7. ads(conta)       → roas_conta, roas_item, acos
8. margem(produto)  → só com custo
9. regras(conta)    → candidatas [{regra, produto?, urgencia, esforco, causal, previsao}]
10. filtros()       → alinhado, descartado, catálogo de terceiros, exige consultor
11. nota()          → 0,40 fin + 0,20 grav + 0,25 causal + 0,15 facil, × fator aprendido
12. foco()          → teto por regra, 5 da semana, fila, dependências (prazo ≥ dep + 2 d)
13. ciclos(conta)   → compras, estoque, financeiro, lucro, caixa, escalabilidade, reinvestimento
14. estado(conta)   → queda | estagnação | crescimento | sem_base (14 × 14)
```

---

## 3. Funções (pseudocódigo)

### 3.1 Ritmo
```
ritmo(u, u14, estoque, C):
  v28  = u / 28
  tend = (u14/14) / v28  se v28 > 0  senão 1
  se estoque == 0: tend = clamp(tend, 1, C.tend_max)         // sem estoque não há queda de demanda
  senão:           tend = clamp(tend, C.tend_min, C.tend_max) // [0,7 ; 1,5]
  vBase = v28 × tend ; vCons = v28 × min(tend, 1)
```

### 3.2 Estoque
```
estoque(p, L):
  vel   = p.u / 28
  cob   = p.estoque / vel                       se estoque != null e vel > 0, senão null
  lead  = p.lead_time_dias ?? L.lead_time_premissa (21)
  inf   = p.lead_time_fonte in {cliente, equipe}
  ponto = ceil(vel × (lead + L.seguranca(7)))
  corte = min( inf ? max(L.critica(10), lead) : L.critica , lead )
  em_ruptura = cob != null e cob < corte
  dias_sem   = max(0, lead − cob)
  risco      = (p.r / 28) × dias_sem            // cenários ×0,5 / ×1 / ×1,3
  horizonte  = lead + C.ciclo_compra(30) + L.seguranca
  pedir      = [ceil(vCons×horizonte − estoque), ceil(vBase×horizonte − estoque)]  (≥ 0)
  zera_em    = estoque / vBase
  gargalo_prazo = zera_em < lead
```

### 3.3 Conversão e benchmark
```
benchmark(conta):
  elegiveis = produtos A/B com visitas cobertas e v ≥ L.benchmark_min_visitas(100)
  retorna Σu / Σv dos elegíveis   (null se < 3 elegíveis)
conv(p) = p.u / p.v   se v ≥ F.min_visitas_item(150) e u ≥ F.min_unidades_item(3)
```

### 3.4 Regras (as que não dependem de catálogo externo)
Cada regra devolve `{dispara, urgencia 1–5, esforco 1–5, causal 0–100, previsao{formula, premissas, conservador, base, otimista}}`.

```
estoque_ruptura:   em_ruptura ∧ curva ∈ {A,B}                     urg 5 esf 2 causal 90   prev = risco
margem_negativa:   custo != null ∧ preco − tarifa − frete − custo < 0  urg 4 esf 2 causal 85  prev = perda evitada
ads_reduzir:       roas_item ≤ 0,5 × roas_conta  ∨ cliques ≥ 30 sem venda   urg 4 esf 1 causal 85  prev = custo × {0,5;0,7;1}
ads_escalar:       roas_item ≥ 1,3 × roas_conta ∧ custo ≥ 20 ∧ cob ≥ 21 ∧ conv ≥ bench   urg 3 esf 1 causal 65
                   prev = verba_extra(30 %) × roas × fator_marginal{0,5;0,6;0,7} / preco
ads_abaixo_meta:   acos > metas.acos_max                            urg 3 esf 1
ima_conversao:     conv < bench × (1 − 0,25) ∧ v ≥ 150 ∧ u ≥ 3       urg 3 esf 3 causal 45–70
                   prev = v × gap × fração{0,25;0,5;0,75}
frete_gratis:      curva A ∧ ¬frete_gratis ∧ u ≥ 3                   prev = u × ganho_premissa
conteudo_fotos:    n_fotos < padrão ∧ catálogo próprio               prev = u × ganho_premissa
promocao_giro:     cob > L.excesso(90) ∧ margem > 0                  prev = giro do excesso
queda_conversao:   conv/conv0 ≤ 0,75 ∧ controle (demais) ≥ 0,95    causal 70
queda_exposicao:   v/v0 ≤ 0,70 ∧ controle estável                    causas: ads_desligou | preco_subiu | conteudo | sazonal
preco_mudou_vendas_cairam: preco subiu ∧ u/u0 caiu ∧ controle estável
sazonal:           data comercial do calendário na janela ∧ curva A  prev = ritmo × dias_efeito × (fator − 1)
```

### 3.5 Nota e foco
```
nota(a, gmv, fator):
  pct   = 100 × a.prev.base / gmv
  fin   = pct ≥ 5 → 100 | ≥ 3 → 85 | ≥ 2 → 70 | ≥ 1 → 55 | ≥ 0,5 → 40 | senão pct × 60
  grav  = a.urgencia × 20 ; facil = (6 − a.esforco) × 20
  base  = 0,40 fin + 0,20 grav + 0,25 a.causal + 0,15 facil
  retorna clamp( odds⁻¹( odds(base/100) × fator ) × 100 , 0, 100 )   // fator ∈ [0,70 ; 1,35]

foco(acoes, F):
  ordenar por nota desc
  manter até F.max_por_regra[regra] por regra (omitidas contadas, nunca sumidas)
  para a em mantidas: para d em mantidas do mesmo produto com d.regra ∈ DEP[a.regra]:
      a.prazo = max(a.prazo, d.prazo + 2)
  primeiras F.max_acoes_semana(5) = 'esta_semana', resto = 'fila'
  id(a) = hash(cliente | regra | produto)        // estável entre gerações
```

### 3.6 Estado da conta
```
estado(serie, hoje):
  ua, ra = soma 14 d ; ub, rb = 14 d anteriores
  se ub < 8 ∨ rb ≤ 0 → sem_base
  var = (ra − rb) / rb ; z = (ua − ub) / √(ua + ub)
  est = var ≥ 0,10 → crescimento | var ≤ −0,10 → queda | senão estagnação
  se est ≠ estagnação ∧ (|z| < 1,645 ∨ sinal(ua−ub) ≠ sinal(ra−rb)) → estagnação (ruído / sinal misto)
  forte = |var| ≥ 0,25
```

### 3.7 Ciclos
```
dre(mes):   bruta − cancelados − reembolsos = líquida ; − tarifas − frete − ads − custo − impostos = margem
            cada parcela só se lida em 100 % das linhas, senão null + cobertura
caixa(mes): líquida − ads_mes − compras_mes          (null se qualquer parcela null)
ciclo_caixa = dias_estoque + prazo_recebimento − prazo_pagamento
escalabilidade(g ∈ {0,10;0,25;0,50}):
  por produto: compra_g = ceil(ritmo×(1+g)×horizonte − estoque) ; capital_g = Σ compra_g × custo
  ads_g = g × receita28 / (roas × fator_marginal)
  gargalo = prazo (zera_em < lead) → estoque (compra_g > 0) → caixa (capital_g > caixa) → ads
reinvestimento:
  opções = { estoque: inv = pedir × custo, ret = lucro_un × pedir } ∪ { ads: inv = 0,25 verba, ret = inv×roas×{0,5;0,7}×margem − inv }
  ordem = ret_base × p_regra ; pode_voltar = min(caixa, Σ opções com ret_cons > 0)
```

### 3.8 Prior e aprendizado (gancho para o módulo Merovíngio)
```
p_efetivo(regra) = aprendido[regra].p ?? priors[regra] ?? 0,30
fator(regra, estado):
  t = (melhorou, n) da família no geral ; e = idem neste estado
  se t.n < 8 ∨ e.n < 8 → 1
  p_est = (e.k + 5 × t.k/t.n) / (e.n + 5)
  se Wilson(e) não diverge de t.k/t.n → 1
  retorna clamp(p_est / (t.k/t.n), 0,70, 1,35)
isentas (nunca julgadas por «vendas subiram»): estoque_ruptura, ads_reduzir, margem_negativa
```

---

## 4. Saída

```
Diagnostico { periodo, resumo{gmv, u, conv_bench, roas_conta}, itens[Produto + cobertura, ponto, em_ruptura, risco, conv, curva], pendencias[] }
Acoes[]      { id, regra, produto?, nota, fila, posicao, prazo, depende_de[], previsao{formula, premissas, faixa}, p_sucesso{valor, fonte} }
Ciclos       { compras, estoque, financeiro, lucro, caixa, escalabilidade, reinvestimento }  cada linha {previsao, chance, medido, motivo?}
Estado       { estado, variacao, z, forte, motivo? }
```

---

## 5. Invariantes (o que não pode quebrar em nenhuma implementação)

1. `null ≠ 0`; toda saída nula carrega motivo.
2. Toda previsão tem fórmula + premissas + faixa (conservador/base/otimista); nunca um número só.
3. Hipótese é hipótese: «caiu depois de» ≠ «caiu por causa de». Causalidade só com controle.
4. Dependências nunca removem ação; só empurram prazo.
5. Ação omitida pelo teto é contada, não apagada.
6. IDs estáveis: regerar não duplica nem sobrescreve decisão humana.
7. Regras de risco (estoque, margem, reduzir Ads) não entram no aprendizado por «vendas subiram».
8. Premissas vivem em um só arquivo de config; a implementação nunca tem número mágico no código.

---

## 6. Mapa de equivalência com o Place Sprints

| Função aqui | Código |
|---|---|
| ritmo | `compras-previsao.ritmoPrevisto` |
| estoque | `lead-time.corteRuptura/emRuptura/riscoRuptura`, `diagnostico-conta` (ponto_reposicao) |
| benchmark/conv | `diagnostico-conta.benchmarkPorCategoria`, `DEFINICOES` |
| regras | `plano-anuncios.regras()` |
| nota/foco | `plano-anuncios.construirAcao/montarAcoes` |
| estado | `retroalimentacao.classificarEstado` |
| ciclos | `relatorios-ciclo.js`, `lucro.js` |
| prior/fator | `calibracao.priorEfetivo`, `retroalimentacao.fatoresDoPlano` |
| medição | plugin `merovingio` (Python puro) |
