# Régua 7 · Curiosidade e Conversa (e-mail, ActiveCampaign)

Criada em 16/11/2026. Objetivo único: o lead abrir, ler, clicar e falar com a gente (responder o e-mail ou chamar no WhatsApp). Sem preço, sem parcela, sem desconto, sem promessa de resultado.

## 1. Público e entrada
- Quem entra: lead que já mostrou interesse e esfriou ou não respondeu (perdido, parou de responder, lead novo sem reply). Quem também recebe WhatsApp do David.
- Tag de entrada: `re-curiosidade` (aplicada pela ponte CRM → n8n → AC; a automação começa quando a tag entra).
- Não entra: cliente ativo, lead com reunião marcada, lead em negociação com closer (esses seguem nutrição de pós-reunião), quem já se descadastrou.
- Remetente: David (nome pessoal, não "equipe"). Responder o e-mail cai na caixa do David/CRM.

## 2. Campos usados e fallback
`%FIRSTNAME%`, `%NICHO%`, `%MARKETPLACE%`, `%FATURAMENTO%`, `%DOR%`, `%OBJETIVO%`, `%OBJEO%`, `%CLOSER%`, `%EMPRESA%`, `%CASE_PROVA%`, `%TEXTO_IA%`, `%LINK_AGENDAMENTO%` (link de WhatsApp).
- Campo vazio nunca pode aparecer cru. Usar texto condicional do AC: se `%FIRSTNAME%` vazio, "Oi"; se `%MARKETPLACE%` vazio, "marketplace"; se `%NICHO%` vazio, "teu nicho"; se `%DOR%` ou `%OBJETIVO%` vazios, usar a versão alternativa indicada no e-mail.
- `%TEXTO_IA%` e `%CASE_PROVA%` vazios: o e-mail 1 e o e-mail 3 NÃO saem. A automação pula para o próximo e-mail. O sistema só preenche esses campos com dado de mercado com fonte e case real do mesmo nicho; nenhum número é escrito à mão aqui.
- Os e-mails não trazem número, case, notícia nem prazo fixos. Tudo que é fato vem dos campos.

## 3. Regras de escrita (valem para os 6)
Voz do David: tu, pra, tá. Frase curta, sem travessão, sem coach, sem "prezado". Um CTA por e-mail, sempre o mesmo botão/link `%LINK_AGENDAMENTO%` mais a opção de responder o e-mail. Texto simples, estilo e-mail de pessoa (sem banner pesado, sem imagem obrigatória). Nada de preço, parcela, desconto ou promessa. Sem exclamação, sem caixa alta, sem "grátis", "última chance", "urgente", "garantido". Rodapé obrigatório do AC com descadastro.

## 4. Cadência
| E-mail | Dia | Formato | Gatilho principal |
|---|---|---|---|
| 1 | 0 | Dado/novidade do canal dele | Curiosidade |
| 2 | 2 | Pergunta de uma linha | Compromisso |
| 3 | 5 | Case do mesmo nicho | Prova social |
| 4 | 9 | Dica aplicável hoje | Reciprocidade |
| 5 | 14 | Bastidor do diagnóstico | Autoridade |
| 6 | 21 | Porta aberta | Afinidade |

Envio: dias úteis, entre 8h e 10h ou 17h e 19h (horário de Brasília), nunca no mesmo dia de um áudio/mensagem de WhatsApp do David para o mesmo lead (se houver conflito, adia 1 dia útil). Testar o horário com a métrica de abertura.

---

## E-mail 1 · Dia 0 · Dado do canal dele
**Gatilho:** curiosidade
**Assunto A:** %FIRSTNAME%, uma coisa de %MARKETPLACE% que mexe com %NICHO%
**Assunto B:** Separei isso pra ti, %FIRSTNAME%
**Preheader:** Não sei se já chegou na tua operação.

**Corpo:**
Oi, %FIRSTNAME%, David da Place2u.

Separei uma coisa do teu cenário em %MARKETPLACE%:

%TEXTO_IA%

Não sei se isso já pegou a tua operação de %NICHO% ou se ainda nem chegou. Tu sabe me dizer?

Responde esse e-mail com uma linha ou me chama no WhatsApp que eu te conto o que eu olharia primeiro: %LINK_AGENDAMENTO%

David

**CTA:** chamar o David no WhatsApp (ou responder o e-mail).
**Por que a pessoa clica:** o assunto promete algo específico do canal e do nicho dela, o parágrafo é personalizado e vem com fonte, e a pergunta fecha uma lacuna ("já chegou ou não?") que só se resolve respondendo.

---

## E-mail 2 · Dia 2 · Pergunta de uma linha
**Gatilho:** compromisso (um sim pequeno)
**Assunto A:** Uma pergunta rápida, %FIRSTNAME%
**Assunto B:** Dá pra responder com uma palavra
**Preheader:** Anúncio, preço, Ads, frete ou tempo?

**Corpo:**
%FIRSTNAME%, uma pergunta só.

Hoje, o que mais te segura em %MARKETPLACE%: anúncio, preço, Ads, frete ou tempo?

Pode responder com uma palavra só. Eu leio tudo pessoalmente e te devolvo uma dica direta pro teu caso, sem pitch e sem te empurrar nada.

Pergunto porque cada trava pede um caminho diferente, e eu prefiro entender antes de sugerir qualquer coisa.

Se for mais fácil, me manda no WhatsApp: %LINK_AGENDAMENTO%

David

*Versão alternativa quando `%DOR%` está preenchido:* trocar a pergunta por "Tu tinha comentado de %DOR%. Isso ainda é o que mais pesa hoje?"
**CTA:** responder com uma palavra (e-mail ou WhatsApp).
**Por que a pessoa clica:** responder custa cinco segundos, as opções estão prontas e a pergunta é dela, não da gente. Quem responde uma vez costuma responder de novo.

---

## E-mail 3 · Dia 5 · Case do mesmo nicho
**Gatilho:** prova social
**Assunto A:** Um vendedor de %NICHO% que saiu do teu ponto
**Assunto B:** Como isso foi resolvido em %MARKETPLACE%
**Preheader:** Situação, o que foi feito e o número, sem enrolação.

**Corpo:**
%FIRSTNAME%, lembrei de um caso parecido com o teu.

%CASE_PROVA%

Isso não é promessa pra ti. É o que aconteceu na conta dele, com o cenário dele. A tua é outra, por isso a gente começa olhando ela.

Quer que eu te diga o que desse caso serve pro teu e o que não serve? Me chama aqui: %LINK_AGENDAMENTO%

David

**CTA:** chamar no WhatsApp para saber o que do case se aplica.
**Por que a pessoa clica:** é gente do nicho dela, com situação, ação e número, e o e-mail admite que o resultado não é automático. A pergunta final é sobre o negócio dela, não sobre contratar.
**Regra:** só sai com `%CASE_PROVA%` preenchido pelo sistema (case real do mesmo nicho; na falta, do mesmo canal).

---

## E-mail 4 · Dia 9 · Dica aplicável hoje
**Gatilho:** reciprocidade
**Assunto A:** Um teste de 2 minutos no teu anúncio, %FIRSTNAME%
**Assunto B:** Abre teu anúncio como se fosse cliente
**Preheader:** Dá pra fazer agora, pelo celular.

**Corpo:**
%FIRSTNAME%, uma dica que tu faz hoje, sem ferramenta.

Abre pelo celular o anúncio que mais vende em %MARKETPLACE%, como se fosse cliente. Olha só a primeira tela.

Dá pra entender o que é, pra quem é e por que comprar de ti? Se não, a vitrine tá perdendo gente que o Ads já trouxe pra dentro do shopping.

Fez o teste? Me conta o que achou, ou me manda o link do anúncio no WhatsApp: %LINK_AGENDAMENTO%

David

**CTA:** contar o resultado do teste ou mandar o link do anúncio no WhatsApp.
**Por que a pessoa clica:** entrega valor antes de pedir qualquer coisa, é uma ação concreta e pequena, e a analogia da vitrine faz a pessoa se enxergar. Depois de fazer o teste, é natural comentar.

---

## E-mail 5 · Dia 14 · Bastidor do diagnóstico
**Gatilho:** autoridade
**Assunto A:** O que a gente olha primeiro numa conta de %MARKETPLACE%
**Assunto B:** Por dentro de um diagnóstico, %FIRSTNAME%
**Preheader:** Sem mistério: é o que a gente faz todo dia.

**Corpo:**
%FIRSTNAME%, tu já se perguntou o que a gente faz quando abre uma conta?

Sem mistério. A gente olha o título, as fotos, o preço, o Ads, o frete e a reputação, e monta um plano por escrito com o que mexer primeiro. São 13 anos de marketplace e mais de 1.000 clientes atendidos fazendo essa ronda.

Se quiser, manda o link da tua loja de %NICHO% no WhatsApp e eu te devolvo o que mais chamou atenção: %LINK_AGENDAMENTO%

David

**CTA:** mandar o link da loja pelo WhatsApp.
**Por que a pessoa clica:** mostra o processo real sem vender nada, tira o medo do desconhecido ("o que vão fazer comigo?") e o pedido é só um link.
**Observação:** 13 anos e 1.000 clientes são os números oficiais da persona; não trocar nem arredondar.

---

## E-mail 6 · Dia 21 · Porta aberta
**Gatilho:** afinidade (respeito pelo momento dele)
**Assunto A:** Vou parar de te escrever, %FIRSTNAME%
**Assunto B:** A porta continua aberta
**Preheader:** Se o momento mudou, tudo bem.

**Corpo:**
%FIRSTNAME%, mandei alguns e-mails nas últimas semanas e não quero ser chato.

Esse é o último dessa sequência. Se o momento mudou, tudo bem, sem ressentimento. Eu sei como é a rotina de quem toca operação em marketplace: a lista de coisa urgente nunca acaba.

Se ainda faz sentido conversar sobre %OBJETIVO%, a porta tá aberta. Responde "depois" que eu volto no tempo que tu falar, ou "agora" e me chama no WhatsApp: %LINK_AGENDAMENTO%

Valeu, estamos juntos.
David

*Versão alternativa quando `%OBJETIVO%` está vazio:* trocar por "conversar sobre a tua operação em %MARKETPLACE%".
**CTA:** responder "agora" ou "depois" (ou chamar no WhatsApp).
**Por que a pessoa clica:** o assunto é honesto e curioso, o tom tira a pressão, e responder "depois" é um sim pequeno que reabre a conversa. É o e-mail com mais resposta em sequências de reativação porque dá uma saída fácil; medir para confirmar, sem presumir.

---

## 5. Teste A/B
- Cada e-mail testa assunto A contra assunto B em 50/50 na primeira semana, até ter volume. Vencedor por taxa de abertura única; em empate, pelo clique/resposta.
- Medir sempre resposta e conversa iniciada, não só abertura (a abertura é inflada por proteção de privacidade de e-mail).
- Mudar uma variável por vez. Não misturar teste de assunto com teste de horário.

## 6. Regras de saída (o lead sai da régua e a tag `re-curiosidade` é removida)
1. **Respondeu** o e-mail: sai na hora. Cai na caixa do David/CRM e a conversa viva (WhatsApp ou e-mail) substitui a régua.
2. **Clicou no link do WhatsApp**: sai da régua e entra em acompanhamento humano/SDR (tag `conversa-iniciada`). Se não houver mensagem em 24 horas depois do clique, o SDR faz um toque de WhatsApp na voz do David e não manda mais e-mail da régua.
3. **Avançou de etapa** no CRM (reunião marcada, negócio em Apresentação, proposta, ganho): sai na hora; passa para a régua da etapa (ver `mapa-etapa-tag-regua`).
4. **Descadastro** ou reclamação de spam: sai de todas as réguas, sem exceção, e entra na lista de supressão.
5. **2 e-mails seguidos sem abrir = pausa.** A automação para e marca `re-curiosidade-pausa`. Não retoma sozinha; só volta com motivo novo e real (lead voltou a interagir, novo dado de mercado com fonte) e decisão do time. Não forçar os e-mails restantes.
6. **Pediu para parar** por qualquer canal (WhatsApp inclusive): sai e vira descadastro.
7. **Virou cliente ou entrou em negociação** com closer: sai.
8. **E-mail com bounce** (endereço inválido): sai e marca o contato para limpeza.
9. Ao terminar o e-mail 6 sem resposta: tag `re-curiosidade-concluida`; não reentra antes de 60 dias e só com motivo novo.

Observação: abertura pode ser falsa (pré-carregamento de imagens). A regra de pausa por "não abriu" deve ser lida junto com clique e resposta; abertura sozinha não mantém o lead na régua além do e-mail 6.

## 7. Integração com o WhatsApp
O WhatsApp do David e esta régua falam com o mesmo lead. Regras: (a) lead que respondeu no WhatsApp sai da régua; (b) o e-mail não repete a pergunta que o áudio acabou de fazer, então o SDR registra no CRM o último assunto abordado; (c) o link `%LINK_AGENDAMENTO%` abre o WhatsApp com mensagem pré-preenchida identificando o e-mail de origem (ex.: "Vim pelo e-mail 3"), para medir qual e-mail gerou a conversa.

## 8. Métricas
Medir por e-mail e pela régua inteira, por nicho e por origem do lead:
- **Abertura única** (com a ressalva de proteção de privacidade); comparar A contra B.
- **Clique** no link do WhatsApp (clique único por lead).
- **Resposta**: respostas ao e-mail, contadas por e-mail de origem.
- **Conversas iniciadas**: leads que mandaram a primeira mensagem no WhatsApp depois do clique (a métrica que importa; rastrear pelo texto pré-preenchido).
- **Descadastro** e reclamação de spam, por e-mail (alerta se passar de um nível que o time definir depois da 1ª semana de dados; não há benchmark inventado aqui).
- **Pausa por 2 sem abrir**: quantos leads pararam em qual e-mail.
- **Reuniões marcadas** a partir das conversas iniciadas (fecha o ciclo com o SDR).
Primeira leitura depois de 14 dias e volume mínimo definido pelo time; sem número-alvo prometido. As metas saem da primeira rodada real, não de suposição.

## 9. Checklist antes de ligar
1. Campos `%TEXTO_IA%` e `%CASE_PROVA%` sendo preenchidos pelo sistema com fonte (sem isso, e-mails 1 e 3 não saem).
2. Fallbacks de campos vazios configurados no AC.
3. Tag `re-curiosidade` mapeada na ponte CRM → n8n → AC e regras de saída ativas.
4. Remetente, rodapé de descadastro e texto pré-preenchido do `%LINK_AGENDAMENTO%` testados com um lead de teste.
5. Teste de envio em celular (assunto + preheader + corpo curto) e checagem de spam.
6. Piloto com um lote pequeno antes de abrir para todos.
