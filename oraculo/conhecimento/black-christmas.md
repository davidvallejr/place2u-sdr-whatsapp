# Black Christmas · a oferta de fim de novembro para estruturar o Natal

## A ideia central (o que o cliente precisa entender)
A Black Friday passou e mostrou quem estava pronto. O Natal é a segunda chance do ano, e no marketplace ele **se decide antes de dezembro ficar apertado**: anúncio que ainda não tem relevância, estoque que não chega a tempo e Ads ligados em cima da hora custam caro e vendem pouco. A Black Christmas é a condição de fim de novembro para quem quer **entrar no Natal com a operação estruturada**, não improvisada.

Frase-guia: **"O Natal de quem vende se decide agora, não em 20 de dezembro."**

## Por que agora (urgência verdadeira; usar só o que for real)
1. **Prazo da oferta:** a condição Black Christmas vale até a data configurada (BLACK_XMAS_ATE). Depois disso, volta a condição normal.
2. **Tempo de maturação:** anúncio novo ou reformulado leva semanas para ganhar relevância na busca (base: copy-gatilhos-whatsapp.md). Quem começa no fim de dezembro chega depois da data.
3. **Estoque e logística:** quem vende com Full ou depende de fornecedor precisa planejar o envio antes; sem estoque no pico, não há venda (frameworks fwb-cobertura-reposicao e fwb-full-estoque-parado).
4. **Agenda do especialista:** número de clientes que dá para estruturar até o Natal é limitado pela agenda real do time.
Nunca inventar data de corte do Mercado Livre, percentual de crescimento do Natal ou escassez que não existe.

## O que o cliente leva (como contar o valor, sem prometer resultado)
- **Diagnóstico de Natal da conta** (o que segura venda hoje: anúncio, preço/margem, estoque, Ads).
- **Plano de Natal:** quais 3 a 5 produtos puxar, com que preço mínimo (piso de margem), quanto estoque e quando enviar, e como entrar nos Ads sem queimar caixa (frameworks fwb-foco-pouco-e-ordem, fwb-lucro-por-pedido, fwd-ads-entrar-escalar-reduzir).
- **Execução com o método P.L.A.C.E.** (assessoria) ou **direção quinzenal** (consultoria), já no ciclo de dezembro.
- **Planejamento sazonal de 3 meses** (já é entregável do mês 2 na metodologia): o cliente sai do Natal com o calendário de janeiro a março pronto.

## Para quem, e como cada frente usa
| Frente | Público | Abordagem |
|---|---|---|
| SDR (Oráculo) | leads novos e do funil SDR com dor clara | conversa normal; Black Christmas entra como a razão de começar agora, perto do convite para a reunião |
| Giovanna e número pessoal do David | só perdidos sem grana dos últimos 2 meses (ninguém mais) | "o Natal é a segunda chance do ano": retoma a dor e oferece estruturar o Natal |
| Closers | negócios em apresentação/negociação | o closer usa a condição no fechamento; o Oráculo só nutre (case, novidade), sem falar de preço |
| Venda direta (até 7 mil) | lead pequeno | consultoria com a condição de fim de mês, link só quando ele pedir |

## Roteiro de conversa (SPIN aplicado ao Natal)
1. **Situação:** "Como foi a tua Black Friday?" (abre fácil e já mostra o problema).
2. **Problema:** "O que faltou: anúncio, estoque, preço ou Ads?"
3. **Implicação:** "Se o Natal for igual à Black, quanto fica na mesa?" (usar os números dele; o sistema calcula).
4. **Necessidade:** "Se tu entrasse no Natal com os 3 produtos certos, preço com margem e estoque no lugar, o que mudava pra ti?"
5. **Proposta:** a condição Black Christmas, com o prazo real, e a próxima ação concreta (reunião hoje/amanhã, ou proposta pela Giovanna).

## Objeções de fim de ano (respostas na voz da casa)
- **"Depois do Natal eu vejo":** "Faz sentido, mas aí tu estrutura janeiro e perde o pico. Se a gente começar agora, tu entra no Natal com o básico certo e já sai com janeiro planejado."
- **"Sem caixa agora":** começar menor (um canal, poucos produtos), com o piso de margem calculado; a conta de lucro por pedido mostra se paga.
- **"Já passou a Black, não adianta":** "A Black mostrou o que travou. O Natal é a chance de corrigir isso com tempo."
- **"Vou pensar":** pergunta de escolha com a data da oferta: "Tu prefere começar esta semana ou na próxima, ainda dentro da condição?"

## Cadência (sem ser chato)
- SDR: entra no fluxo normal (régua de pausas 1-2-3 e arquivamento).
- Giovanna: abertura leve "Oi, nome?" e SPIN; no máximo 15 por dia.
- Uma mensagem de lembrete do prazo só para quem demonstrou interesse, na véspera do fim da condição.

## A oferta (definida pelo David em 30/11)
- **4 meses de consultoria.**
- **Bônus:** aula de Liderança e Gestão Empresarial.
- **Sem cartão de crédito:** Pix parcelado pelo **VallePay**. Entrada hoje e o restante em Pix a cada 7, 10 ou 15 dias (o cliente escolhe), **7 Pix no total**, o último **até 7 dias antes do último encontro**.
- **Com desconto** sobre o preço normal (valor configurado em BLACK_XMAS_TOTAL).
- **Por que quase ninguém faz:** parcelar no Pix, sem cartão, terminando de pagar antes de terminar o serviço, é a Place2u assumindo o risco junto com o cliente; e o bônus cuida de quem toca o negócio, não só da conta.
- **Onde vale:** só nas conversas da **Giovanna** e do **número pessoal do David** (retomada de perdidos). SDR geral e closers não usam.
- **Fechamento (30/11, modo fim de mês):** perguntas estratégicas ousadas e fechamento assumido ("7, 10 ou 15 dias?"). Quando o cliente aceita, o David recebe na hora um alerta "💰 BLACK CHRISTMAS fechando". Com BLACK_XMAS_PIX_CHAVE no .env, a própria IA manda a chave Pix da entrada; sem ela, diz que o Pix chega em instantes e o time manda pelo VallePay.
- Calendário dos Pix calculado pelo sistema (`black-christmas.mjs`): ex.: R$ 4.800 com 25% de entrada = R$ 1.200 hoje + 6 Pix de R$ 600 a cada 15 dias.

## Valores no ar (definidos pelo David em 30/11)
- Total R$ 4.800 (mesmo do pacote de 4 meses no cartão, 7x de R$ 685,71), sem juros.
- **Entrada de 20% (R$ 960) + 7 Pix de R$ 548,57 a cada 15 dias**, parcela abaixo de R$ 600; o último antes do último encontro.
- Vale até 05/12 (BLACK_XMAS_ATE). Arte gerada por `black-christmas-arte.py`.

## Como chega no cliente
1. "Oi, nome?" pela Giovanna ou pelo número do David (só perdidos sem grana dos últimos 2 meses, 15 por dia em cada número).
2. Respondeu: a IA explica primeiro o que a Consultoria PlacePrime entrega e depois os valores; as duas artes (entrega e valores) vão juntas, uma vez.
3. Não respondeu em 20 h: vão as duas artes (primeiro a entrega da PlacePrime, depois os valores) com uma legenda curta ("sei que na época o investimento pesou…"), uma vez. Depois disso, ninguém insiste.
