# Plano de retroalimentação do Oráculo SDR por tipo de lead

Gerado em 16/11/2026. Base: 50 conversas conduzidas (13 com reunião), 212 decisões, `aprendizados.md` (41 conversas, 30 dias), `agendamentos.md` e a função `aprender()` do `oraculo.mjs`.

## 0. Aviso de amostra
50 conversas e 13 reuniões é amostra pequena. Nenhuma diferença abaixo é estatisticamente confiável. Os números servem para escolher hipóteses de teste, não para mudar a persona. Percentuais de segmento com menos de 20 conversas são direção, não conclusão.

## 1. Achados honestos dos dados atuais
1. Conversão geral: 13 de 50 conversas conduzidas agendaram reunião (26%).
2. Por classificação final (a última diferente de "indefinido"): quente 9 de 15 (60%), morno 4 de 25 (16%), frio 0 de 1, desqualificado 0 de 3, indefinido 0 de 6. Cuidado: a classificação é feita pela própria IA depois de ver o interesse, então parte do "quente" já é efeito do agendamento (circular). Serve como sinal de triagem, não como prova de causa.
3. Esforço: conversas com reunião tiveram em média 7,2 decisões; sem reunião, 3,2. Mas a reunião só ocorre depois de conversa, então isso não prova que conversar mais converte mais. Sinal útil: o convite (decisão com `agendamento: true`) apareceu na 2ª a 3ª decisão na maioria dos casos (2 em 5, 3 em 5, 5 em 2, 9 em 1). Convite cedo é o padrão dos que agendaram.
4. Conversas longas sem reunião: 7 conversas com 6 ou mais decisões e zero reunião (uma com 12). É o grupo onde a regra de "pausar e chamar depois" e a de convite mais pode ajudar. Amostra de 7: só direção.
5. Palavras no motivo da decisão (busca textual, campo truncado em 160 caracteres, então subconta): "produto próprio/marca/fabrica" 25 conversas, 10 com reunião; Shopee 24 conversas, 6 com reunião; "preço/caro/valor" 12 conversas, 2 com reunião; "iniciante" 14 conversas, 6 com reunião; ML 14, 6 com reunião. Preço como tema parece derrubar a conversão (2 de 12), mas n pequeno.
6. Objeções registradas (aprendizados.md): preço 6 usos, 1 reunião; timing 5 usos, 0 reunião; necessidade 3, 1; dinheiro 3, 1; decisão 1, 0. Timing sem nenhuma reunião em 5 casos reforça a regra de pausar e retomar com data.
7. Cases: nenhum tem mais de 3 usos. Inovar Utilidades (3 usos, 2 reuniões), Rafael Abreu (3, 2) e KYSS CIA (3, 2) lideram, mas é 2 de 3, nada que se chame de padrão.
8. Humano: 5 transferências, todas por motivo legítimo (cliente ativo, jurídico, pedido explícito, pessoal). Não são perda de conversão.
9. 7 decisões "aguardar" por MOSTRAR_PROMPT e 6 conversas sem classificação: houve falha de contexto no início (13/11). Excluir do aprendizado (ver regra R1).
10. Agendamentos: 14 registros em 13/11 a 15/11, todos com horário em dia útil; 2 com falha ao criar atividade no CRM ("ritmo: aguardando a vez"). Concentração de reuniões em segunda 16/11 às 10h (4 leads no mesmo horário), o que sugere conflito de agenda por closer, a conferir.
11. Viés da `aprender()` atual (importante para a retroalimentação ser honesta):
   - "resposta" = existe mensagem de entrada depois da primeira decisão. Como as decisões já são respostas a mensagens de entrada, quase toda conversa "responde". A métrica não discrimina. Evidência: quente 18 respostas em 20 usos, morno 22 em 28.
   - Cada item é contado uma vez por conversa, mas a reunião é creditada a TODOS os cases/horários/objeções usados na conversa, sem separar quem ajudou (atribuição frouxa).
   - Só considera `acao == "responder"`. Lead que sumiu depois da abordagem não entra como derrota por tipo.
   - Não guarda faturamento, canal, nicho nem nível de conhecimento como campo; só classificação, case, hora e objeção.
   - Janela de 30 dias, sem separar abordagem ativa (frio) de inbound.

## 2. Segmentos que o sistema consegue identificar com campos que já tem
Campos hoje disponíveis: `classificacao` (quente/morno/frio/desqualificado/indefinido), `motivo` (texto livre da IA), `case`, `objecao`, hora, `agendamento`, faturamento declarado (faixas da persona: até 7 mil, 7 a 40 mil, acima de 40 mil), `fila.csv` (Motivo da perda, Oferta BF, Recorte), origem `email-bf` x inbound x abordagem ativa, e CRM (nome, empresa, telefone). Os segmentos abaixo usam esses campos; onde falta campo estruturado, a regra diz o que gravar (seção 4, R2).

| Segmento | Como identificar | Hipótese |
|---|---|---|
| S1 Faixa A: até R$ 7 mil/mês (consultoria direta) | faturamento declarado ou "iniciante" no motivo | Quer aprender; responde a passo a passo e prova de que dá para começar; convite curto converte mais que reunião longa |
| S2 Faixa B: R$ 7 a 40 mil | faturamento declarado | Dor é escala e Ads; case de operação parecida pesa mais que método |
| S3 Faixa C: acima de R$ 40 mil, operação ativa | faturamento declarado ou "k/mil" alto + canal ativo | Quer diagnóstico objetivo; convite rápido para o especialista, pouca conversa |
| S4 Iniciante sem conhecimento | motivo com "iniciante/começando/zero" ou sem canal ativo | Precisa de educação (pilares) antes do convite; risco de objeção de necessidade |
| S5 Operação ativa com dor em um canal (Shopee travada, ML bom) | canal citado + palavras de dor no motivo | Aceita reunião se o convite nomear a dor do canal |
| S6 Produto próprio/marca/fabricante | "próprio/marca/fabric/importa" no motivo | Maior alavanca; deve receber convite mais cedo (10 de 25 agendaram) |
| S7 Revendedor sem vantagem | "revende" no motivo ou resposta à pergunta de origem | Só preço; fluxo de encaminhar com educação |
| S8 Caça-preço | primeira mensagem pede preço/desconto sem contar o negócio; objeção `obj-preco` | Baixa conversão (2 de 12 com tema preço); testar mudar eixo para "custo de ficar como está" |
| S9 Ocupado/timing | objeção `obj-timing` ou resposta "estou ocupado/depois/corrido" | Sem reunião em 5 casos de timing; precisa de pausa com data e retomada leve |
| S10 Lead de e-mail BF / perdido reaquecido | origem `email-bf` ou fila.csv com Oferta BF | Já conhece a marca; oferta pelo nome e formato, sem número fora da regra |
| S11 Cliente em negociação pós-reunião | agendamento registrado e passou a data | Follow-up consultivo (preço/pilares), nunca "vamos fechar" |
| S12 Pós-reunião sem conhecimento de preço | notas da reunião: não sabe precificar | Aula curta de precificação antes de falar de fechamento |

Eixos de cruzamento (máximo 2 por vez, para não esvaziar célula): faixa de faturamento x nível de conhecimento; origem x temperatura; canal x nicho. Nicho só vira segmento depois que houver 8 ou mais conversas no nicho.

## 3. Experimentos A/B concretos
Regras comuns: unidade = conversa (nunca mensagem); atribuição = variante sorteada na primeira decisão da conversa e gravada em `variante` (não muda depois); métrica primária = reunião agendada e confirmada (comparecimento é métrica secundária); um experimento por variável por segmento; sorteio 50/50 no início.

Amostra mínima por variante: com taxa base de ~26% e meta de detectar diferença de 20 pontos, são cerca de 40 conversas por variante (80 por teste). Isso é bastante para o volume atual (50 conversas em 30 dias). Por isso: (a) começar pelos segmentos grandes (S6, S2, S5, S4); (b) usar "leitura antecipada" por Bayes (abaixo) e não esperar o n clássico para descartar variantes ruins; (c) agrupar segmentos pequenos até haver volume. A amostra mínima informada em cada experimento é o mínimo para olhar o resultado, e 40 é o mínimo para promover.

| # | Segmento | Variável | Variantes | Métrica | Amostra mínima por variante |
|---|---|---|---|---|---|
| E1 | S6 produto próprio | momento do convite | A: convite na 2ª resposta, depois de origem + faturamento; B: convite só depois da dor e da objeção respondidas (4ª ou mais) | reunião agendada | 40 |
| E2 | S2 faixa B | case usado | A: case do mesmo canal; B: case do mesmo faturamento (da lista de top cases por reunião) | reunião agendada | 40 |
| E3 | S4 iniciante | formato | A: texto curto + 1 pergunta; B: áudio curto de 20 a 30s + 1 pergunta | resposta em 24h e reunião | 30 |
| E4 | S8 caça-preço | abertura | A: pergunta de contexto ("o que vende e em qual canal?"); B: mudar eixo ("quanto custa ficar como está") | resposta com cenário + reunião | 30 |
| E5 | S9 ocupado | retomada | A: retorno em 24h com uma pergunta; B: retorno no dia combinado, com 1 dado útil do nicho dele | resposta + reunião | 25 |
| E6 | S5 operação ativa | abertura | A: nomear a dor do canal citado; B: pergunta aberta sobre o que quer destravar | reunião agendada | 40 |
| E7 | S3 faixa C | momento do convite | A: convite com 2 horários na 1ª resposta; B: 1 pergunta de diagnóstico antes | reunião agendada | 30 |
| E8 | S10 e-mail BF | abertura | A: citar a oferta pelo nome; B: citar a auditoria da concorrência primeiro | resposta + reunião | 30 |
| E9 | S11 e S12 pós-reunião | formato do follow-up | A: mensagem com mini aula de precificação (3 passos) + pergunta; B: material curto (um exemplo de conta de margem) + pergunta | resposta + avanço de etapa (próxima conversa/proposta pedida) | 20 |
| E10 | todos (S1 a S5) | horário do convite/follow-up | A: manhã (9 a 11h); B: tarde (14 a 17h) | resposta em 2h | 50 |

Formato de variante: guardar no log de decisão os campos `segmento`, `experimento`, `variante`, `case` e `momento_convite`. Hoje só `case`, `classificacao`, `objecao` e hora existem.

### Regra de parada e promoção (explorar x aproveitar)
- Método: bandido de Thompson com Beta(1,1) por variante (taxa de reunião). Cada conversa nova sorteia a variante proporcional à probabilidade de ser a melhor.
- Fase 1, exploração fixa: até cada variante ter 15 conversas, 50/50.
- Fase 2, exploração decrescente: de 15 até 40 conversas, usar Thompson, mas com piso de 20% para a variante menos provável (evita travar cedo).
- Parada por perda: se P(variante é a melhor) < 5% depois de 20 conversas, desligar a variante.
- Promoção do vencedor: com 40 ou mais por variante, P(melhor) >= 95% e diferença de pelo menos 10 pontos percentuais absolutos, promover. Promover = virar o padrão do segmento, e manter 10% de exploração permanente (revalidar) com uma variante nova.
- Empate: com 80 conversas totais e P(melhor) entre 20% e 80%, declarar empate e ficar com a variante mais barata/mais simples de manter; abrir outro experimento.
- Guardrails (parada de segurança, vale para todos): suspender a variante se (a) 2 ou mais opt-outs/reclamações em 15 conversas, (b) queda de resposta em 24h abaixo de metade da outra variante com n >= 15, (c) número de envio caiu ou foi banido.
- Reunião que não comparece não vale como vitória plena: no cálculo final, usar "reunião realizada" quando houver dado de presença; até lá, usar agendada.
- Revisão semanal, nunca diária (evita enxergar ruído). Mudança de persona só por promoção; o auto-aprendizado atual segue como "viés", não como regra.

## 4. Regras de decisão que o código pode aplicar
R1. Filtro de qualidade: ignorar na estatística decisões com motivo `MOSTRAR_PROMPT`, conversas só de `aguardar` e conversas de cliente ativo/humano.
R2. Gravar no log de decisão (e no `aprendizados.json`) os campos estruturados que faltam: `faixa` (A/B/C ou desconhecida), `canal`, `nicho`, `conhecimento` (nenhum/básico/avançado), `origem` (inbound/frio/email-bf/pos-reuniao), `segmento`, `variante`, `momento_convite` (nº da decisão em que o convite saiu). A IA já devolve o motivo; pedir também esses campos no JSON de saída (valores fechados).
R3. Corrigir a métrica "resposta" em `aprender()`: contar resposta apenas se houver mensagem de entrada depois da PRIMEIRA mensagem enviada pela variante (e dentro de 24h), e separar o denominador (conversas) do numerador (reuniões). Mostrar sempre `n` ao lado da taxa e marcar "amostra pequena" se n < 20.
R4. Atribuição: creditar a reunião à última variante/case usada antes do convite (e não a todos da conversa); anotar como segunda métrica o case "citado e depois respondeu".
R5. Seleção de case: por segmento. Se o case tem n >= 5 no segmento e taxa de reunião acima da média do segmento, favorecer (peso 2); se n >= 5 e zero respostas, evitar (a regra `mortos` já existe, mas hoje exige 3 usos, e 3 é pouco: subir para 5 e por segmento). Abaixo de 5 usos, rodízio.
R6. Convite: leads S3 e S6 recebem convite com horários já na 2ª decisão, se faixa/origem e dor estiverem conhecidos; S4 só depois de 1 conteúdo educativo + pergunta de necessidade; S8 só após cenário informado.
R7. Pausa quando ocupado: ao detectar sinal de ocupado/timing ("estou ocupado", "depois", "estou em reunião", "mais tarde", `obj-timing`), parar a conversa na hora com uma mensagem curta de acolhimento e combinar quando voltar (marcar `retomar_em`). Se o lead não deu data, usar 3 horas se for horário comercial até 17h, senão o próximo dia útil às 9h30; segunda tentativa em 48h; terceira em 5 dias; depois, parar (máx. 3 retomadas sem resposta). Respeitar o ritmo humano existente e os horários seg a sáb 9 às 18h para frio.
R8. Conversa longa sem avanço: se a conversa chega a 6 decisões sem convite, forçar um convite com 2 horários na decisão seguinte, ou perguntar diretamente o que falta para decidir (hoje há 7 conversas com 6 ou mais decisões sem reunião).
R9. Confirmação de reunião: lembrete no dia anterior e outro 2h antes; se o lead não confirmar até 1h antes, mandar um terceiro toque e oferecer remarcação (a regra de confirmar as reuniões do dia). Dedupe por telefone e por horário. Se a criação da atividade no CRM falhar ("ritmo: aguardando a vez"), registrar e reprocessar a fila (houve 2 falhas em 14).
R10. Conflito de agenda: não marcar mais de N reuniões simultâneas por closer no mesmo horário (hoje 4 em segunda 16/11 às 10h). N deve vir da agenda real; se vazio, oferecer a próxima janela livre.
R11. Proteção de número: se um número de envio cair (estado diferente de open), trocar para a reserva (já existe `numeroEnvio` e `anotarFailover`), e a conversa continua do ponto em que parou, com uma mensagem de continuidade curta ("troquei de número, sou eu mesmo"). Se o ritmo de bloqueios/queda por hora passar de um limiar (a calibrar), reduzir cota do frio.
R12. Pós-reunião (follow-up consultivo): para quem fez reunião, sem "vamos fechar". Escolher conteúdo pelo nível de conhecimento registrado na reunião: S12 sem noção de preço, enviar mini aula (custo + taxa do canal + frete + imposto + margem alvo, um exemplo com os números dele); S4 sem conhecimento, explicar os pilares (anúncio/vitrine, preço, Ads, logística/reputação, operação) em um por mensagem; S3/S2 mais avançado, mandar um dado de diagnóstico da conta dele. Cadência: D+1 agradecimento e 1 pergunta, D+3 conteúdo, D+7 conteúdo + convite leve para retomar, D+14 última. Parar quando o lead disser que não quer; esfriar para "frio" depois de 3 sem resposta.
R13. Continuidade de negociação: para leads já em negociação, ler o histórico (últimas N mensagens e notas do CRM) e retomar do ponto onde parou, sem recomeçar a qualificação. Reaproveitar o estado `agendados` e o motivo da última decisão.
R14. Segurança: a retroalimentação só altera ranking de cases, ordem de perguntas e horário; nunca altera preço, oferta ou o que a persona proíbe (valores, % sobre venda, escadas pagas). Mudanças de persona passam por revisão humana.
R15. Relatório semanal automático (segunda 8h): por segmento, n, taxa de reunião, intervalo (Wilson 90%), experimento em curso, promoções e variantes desligadas. Enviar ao David, com a regra de "amostra pequena".

## 5. Ordem de implementação sugerida
1. R1, R2, R3, R4 (corrigir medição). Sem isso, qualquer experimento aprende errado.
2. R7 e R8 (pausar quando ocupado; convite em conversa longa), dois pedidos explícitos do David.
3. R9 e R10 (confirmações do dia e conflito de agenda), R11 (número).
4. E1, E2, E6 (maiores segmentos), depois E3, E4, E5.
5. R12, R13 e E9 (follow-up consultivo e continuidade em negociação).
6. Relatório semanal (R15).

## 6. O que não dá para saber ainda
- Comparecimento e fechamento por segmento: o dataset não tem presença nem proposta; sem isso, otimizamos para agendar, não para vender.
- Faturamento, canal, nicho e conhecimento como campo estruturado.
- Se há reuniões de outras SDRs do CRM no dataset (só as conduzidas pelo Oráculo).
- Efeito de hora do dia: sem registro por conversa.

---
## Revisão crítica e o que foi realmente implementado (16/11/2026)

A revisão independente apontou que 10 experimentos em 12 segmentos são inviáveis com 50 conversas e 13 reuniões. Ajustes adotados:
- **Um teste de cada vez, global.** Teste 1 (ligado): abertura da boas-vindas. Variante A convida já com 2 horários; variante B faz 1 pergunta de diagnóstico. A variante é fixa por lead (hash do id) e é gravada em cada decisão. Decidir só com 40+ conversas por variante.
- **Métrica principal = reunião.** "Resposta" foi rebaixada (o lead já chega falando e quase sempre "responde"). Toda tabela mostra n e marca "amostra pequena" abaixo de 20.
- **Segmentos fechados.** Por enquanto só faixa de faturamento (até 7 mil, 7 a 40 mil, acima de 40 mil, desconhecida), gravada em cada decisão. O resto fica como etiqueta, sem braço de experimento.
- **Sem regra fixa derivada de n pequeno.** As regras R6 (convite cedo) e R8 (convite forçado na 6ª decisão) viram braços de teste futuros, não regra.
- **Mantidas fixas, por pedido do David:** pausa quando o lead está ocupado, confirmação das reuniões do dia, pós-reunião educativo.
- **Pós-reunião:** sem A/B (13 reuniões por mês não sustentam). O Oráculo grava o nível de conhecimento (N0 a N3 ou desconhecido) de cada toque para medir depois.
- **Pendente (backlog):** capturar a nota da reunião do closer (1 clique: "sabe precificar?"), medir comparecimento e fechamento, relatório semanal com intervalo de confiança só com n ≥ 10 por célula.
