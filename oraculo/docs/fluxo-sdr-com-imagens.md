# Fluxo do SDR com imagens (16/11/2026)

Objetivo: em cada momento da jornada, a imagem certa faz o lead parar, entender em 3 segundos e sentir que está falando com uma empresa organizada. A imagem nunca substitui a mensagem: ela acompanha um texto ou áudio curto na voz do David (tu, pra, ta). A persona vence em qualquer conflito. Negociação e proposta continuam do closer.

## 1. Regras globais
1. **Teto:** no máximo 1 imagem por lead por dia e 4 por lead na jornada inteira até a reunião; mais 3 no pós-reunião/negociação. Nunca duas imagens seguidas sem resposta do lead entre elas (exceção: confirmação 7h e aviso 25 min, que são serviço).
2. **Quando NÃO mandar:** lead pediu "só texto" ou parou; resposta hostil, "quem é você", "para"; primeira mensagem de lead frio que nunca respondeu; número em modo reduzido; fora de seg-sex 9h-18h (exceto confirmação 7h e aviso 25 min de reunião já marcada); quando o dado do CRM necessário estiver vazio; imagem já mandada do mesmo tipo nos últimos 7 dias.
3. **Nunca número inventado.** Número só no card de case (card.py), vindo da base de cases real. No gerador de imagem (gpt-image), proibido qualquer número de resultado, %, R$ ou gráfico com eixo.
4. **Ilustrativo tem rótulo.** Toda imagem conceitual leva no rodapé "ilustrativo" e não usa logotipo de cliente, print de painel ou gráfico que pareça real. Antes x depois é conceitual, sem número.
5. **Texto dentro da imagem:** no máximo 12 palavras no título + até 3 itens de até 5 palavras. Fonte grande (legível a 6 cm de largura), formato 1080x1080 (agenda e aviso podem ser 1080x1350). Dado sensível (telefone, e-mail, CNPJ, link) nunca vai na imagem: o link vai no texto.
6. **Identidade:** fundo #1A1613, laranja #FF6A00 como destaque único, letras claras #F6F2EA, cinza #B8AFA0, faixa laranja no topo, marca d'água "place2u" discreta no canto inferior direito. Visual flat, editorial, sem pessoas geradas, sem stock de aperto de mão, sem emoji.
7. **Tempo:** gpt-image leva ~30 s. Gerar antes (no agendamento ou na véspera) tudo que tem data marcada; nunca deixar o lead esperando. Se falhar, sai só o texto.
8. **Revisão automática antes de enviar:** OCR/checagem de que nome, data, hora e closer da imagem batem com o CRM; se divergir, descarta e manda só texto.
9. **Registro:** cada imagem enviada vira atividade no CRM (tipo, data, arquivo) para contar o teto e medir resposta.

## 2. Prefixo de identidade (vai no início de todo prompt)
`Arte quadrada 1080x1080, estilo editorial minimalista e flat. Fundo sólido marrom quase preto #1A1613. Faixa fina laranja #FF6A00 no topo. Texto em português do Brasil, tipografia sans-serif grossa, cor creme #F6F2EA, destaques em laranja #FF6A00, textos secundários em cinza #B8AFA0. Muito respiro, alto contraste, legível no celular. Marca d'água discreta "place2u" no canto inferior direito. Sem pessoas, sem fotos, sem logos de terceiros, sem números além dos indicados, sem gráficos com eixos.`

## 3. Momentos

| # | Momento | Vale imagem? | Tipo |
|---|---|---|---|
| 1 | Boas-vindas | Não na 1ª msg; só se o lead responder | Fluxo do processo (3 passos) |
| 2 | Qualificação | Só se o lead hesitar ou pedir prova | Card de case real (card.py) |
| 3 | Convite com horários | Não | Texto com 2 horários converte melhor |
| 4 | Reunião marcada | Sim | Card de agenda |
| 5 | Véspera / pós-agendamento | Sim (1x) | Checklist do que preparar |
| 6 | Confirmação 7h | Sim (reuso do card de agenda com selo "hoje") | Card de agenda |
| 7 | 25 min antes | Não (link no texto, rápido) | Só texto com link |
| 8 | Remarcação | Sim | Aviso de mudança de horário |
| 9 | Pós-reunião D+1 | Sim | Resumo da reunião em 3 pontos |
| 10 | Negociação (15 toques) | Até 2 nos 15 | Explicação visual (pilares / conta de preço) |
| 11 | Objeção preço/tempo/confiança | Sim, 1 por objeção | Antes x depois ilustrativo / fluxo / case real |
| 12 | Mentoria (baixa consciência) | Sim | Explicação visual dos 6 pilares |
| 13 | Reativação de perdidos | Só com motivo novo e real | Card de case real do nicho |
| 14 | Porta aberta (toque 15) | Não | Texto/áudio de encerramento |

### 1. Boas-vindas (fluxo do processo)
- Objetivo: mostrar que existe um processo claro, sem custo, antes de pedir tempo.
- Quando: depois da 1ª resposta do lead, nunca na abertura fria. 1 vez.
- CRM: nome, canal.
- Prompt: `{prefixo} Título no topo: "Como funciona com a Place2u". Três blocos horizontais conectados por setas laranja, cada um com um ícone de linha simples: 1 "Conversa rápida", 2 "Diagnóstico da conta", 3 "Plano de ação". Abaixo, em cinza pequeno: "{canal}". Nada mais.`
- Legenda: "{nome}, pra tu ver o caminho: é assim que a gente trabalha. Qual é o canal que mais pesa hoje?"
- Profissionalismo: processo desenhado = empresa organizada, não vendedor improvisando.

### 2. Qualificação (card de case real)
- Objetivo: prova social do nicho quando o lead hesita ou pergunta "funciona?".
- Quando: só se existir case real do mesmo nicho/canal na base. Máx 1 antes da reunião.
- CRM: nicho, canal, case_prova (cliente autorizado, número, texto).
- Geração: `card.py saida.png "{cliente}" "{nicho} · {canal}" "{numero_real}" "{texto_real}"` (sem gpt-image: número é dado, não arte).
- Legenda: "Caso real de {nicho} no {canal}. Na tua conta o ponto seria outro, por isso o diagnóstico. Fecha melhor pra ti de manhã ou à tarde?"
- Profissionalismo: número verificável e o rodapé "Sem promessa. Com número."

### 4. Reunião marcada (card de agenda)
- Objetivo: transformar o "ok" em compromisso visual que ele salva/printa.
- Quando: até 5 min após confirmar o horário. Gerado em background; texto sai na hora.
- CRM: nome, data, hora, closer, canal.
- Prompt: `{prefixo} Formato 1080x1350. Pequeno rótulo laranja "REUNIÃO CONFIRMADA". Em destaque grande: "{data}" e abaixo "{hora}" em laranja. Linha divisória fina. Texto: "Com {closer}, especialista Place2u". Abaixo em cinza: "Diagnóstico de {canal} · 30 min · online". Ícone simples de calendário em linha.`
- Legenda: "Fechado, {nome}. Te mando o link no dia. Salva aí pra não esquecer."
- Profissionalismo: parece convite de consultoria grande; dia, hora e nome do especialista sem ambiguidade.

### 5. Checklist de preparação
- Objetivo: lead chega preparado, a reunião rende e o no-show cai (compromisso).
- Quando: véspera às 17h, ou no agendamento se for no mesmo dia. 1 vez.
- CRM: nome, canal, produto.
- Prompt: `{prefixo} Título: "Pra tua reunião render". Três itens com caixas de seleção laranja: "Link da loja ou anúncio", "Produtos que mais vendem", "Tua maior dúvida hoje". Rodapé cinza: "Leva 2 minutos".`
- Legenda: "Se tiver isso à mão, o {closer} já entra direto no que importa. Tu vende mais pelo {canal} hoje?"
- Profissionalismo: quem pede preparação leva o tempo do cliente a sério.

### 6. Confirmação 7h
- Objetivo: lembrar sem parecer cobrança.
- Quando: 7h do dia da reunião, só se reunião antes das 15h; senão 9h. Reusa a arte do item 4 com selo.
- CRM: data, hora, closer.
- Prompt: igual ao card de agenda, trocando o rótulo por "É HOJE" em laranja.
- Legenda: "Bom dia, {nome}! Hoje às {hora} com o {closer}. Tá de pé?"
- Profissionalismo: consistência visual com o card do agendamento = sistema, não improviso.

### 7. 25 min antes
- Sem imagem: o lead precisa do link clicável e rápido. Texto: "Daqui 25 min, {nome}. Link: {link}".

### 8. Remarcação (aviso)
- Objetivo: mudança de horário impossível de confundir.
- Quando: na hora da remarcação; substitui o card antigo.
- CRM: data_antiga, hora_antiga, data, hora, closer.
- Prompt: `{prefixo} Formato 1080x1350. Rótulo laranja "NOVO HORÁRIO". Linha em cinza riscada: "{data_antiga} · {hora_antiga}". Seta para baixo laranja. Em destaque: "{data}" e "{hora}". Abaixo: "Com {closer}".`
- Legenda: "Ajustei pra ti, {nome}. Vale este novo horário."
- Profissionalismo: o antigo riscado evita erro e mostra cuidado.

### 9. Pós-reunião D+1 (resumo em 3 pontos)
- Objetivo: o lead lembra do que ouviu e mostra pro sócio.
- Quando: D+1 junto do toque 1 do playbook pós-reunião. Só se o closer registrou o resumo.
- CRM: nome, resumo da reunião (3 pontos do closer), dor, canal.
- Prompt: `{prefixo} Título: "O que vimos na tua conta". Três itens numerados em laranja, até 5 palavras cada: "{ponto1}", "{ponto2}", "{ponto3}". Rodapé cinza: "Próximo passo: {proximo_passo}".`
- Legenda: "Resumo do que o {closer} te mostrou. Qual desses pesa mais pra ti agora?"
- Profissionalismo: ata de reunião é coisa de consultoria séria; facilita a decisão com sócio.

### 10. Negociação (explicação visual)
- Objetivo: ensinar uma coisa útil por toque (reciprocidade), no nível do lead.
- Quando: no máximo 2 imagens nos 15 toques, nunca em toques seguidos.
- CRM: nível (N0-N3), canal, dor.
- Prompt N1 (conta de preço): `{prefixo} Título: "Como nasce o preço certo". Escada vertical de 5 degraus laranja com rótulos: "Custo", "Taxa do {canal}", "Frete", "Imposto", "Margem". No topo: "Preço de venda". Sem valores. Rodapé: "ilustrativo".`
- Prompt N0 (pilares): ver item 12.
- Legenda: "Sem número aqui de propósito: cada produto tem o seu. Tu já tem o custo de cada um anotado?"
- Profissionalismo: ensina antes de vender.

### 11. Objeções
- **Preço** (antes x depois ilustrativo): `{prefixo} Duas colunas. Esquerda, título cinza "Sozinho": ícones de "tentativa", "erro pago", "tempo". Direita, título laranja "Com método": "diagnóstico", "plano", "acompanhamento". Sem números. Rodapé: "ilustrativo".` Legenda: "O custo que ninguém vê é o erro pago. O que te pesa mais, valor ou prazo?"
- **Tempo** (fluxo): `{prefixo} Título: "O que fica contigo e o que fica com a gente". Duas listas curtas: "Contigo: produto e decisão". "Place2u: anúncio, preço, Ads". Rodapé: "ilustrativo".` Legenda: "Tua parte é pequena. Quanto tempo por semana tu tem hoje pra loja?"
- **Confiança**: card de case real (card.py) do nicho; se não houver, sem imagem, só a frase dos 13 anos e +1.000 clientes.
- Quando: 1 imagem por objeção, só depois de o lead verbalizá-la.
- Profissionalismo: responde objeção com estrutura, não com pressão.

### 12. Mentoria em Grupo (baixa consciência, N0)
- Objetivo: mostrar o mapa do que ele ainda não sabe e por que a mentoria é o primeiro passo.
- Quando: lead N0 sem fit para assessoria; 1 imagem antes do convite da mentoria.
- CRM: nível, canal.
- Prompt: `{prefixo} Título: "Os 6 pilares de quem vende no {canal}". Grade 3x2 de cartões com ícone de linha e rótulo: "Anúncio", "Preço", "Logística", "Atendimento", "Ads", "Reputação". Rodapé: "ilustrativo".`
- Legenda: "A mentoria passa por esses 6, em grupo e com especialista. Qual deles hoje tu sente mais fraco?"
- Profissionalismo: mapa claro antes da oferta = venda responsável.

### 13. Reativação de perdidos
- Objetivo: motivo novo e real pra voltar a conversar.
- Quando: só com case novo do nicho ou fato de mercado com fonte; 1 vez a cada 60 dias.
- CRM: nicho, canal, motivo_perda, case_prova.
- Geração: card.py com case real. Sem case real, sem imagem.
- Legenda: "{nome}, saiu esse caso de {nicho} essa semana e lembrei da tua {dor}. Faz sentido ainda pra ti?"

### 14. Porta aberta
- Sem imagem: encerramento respeitoso é pessoal (áudio/texto). Imagem aqui pareceria disparo.

## 4. Variáveis
`{nome} {data} {hora} {closer} {nicho} {canal} {dor} {produto}` + derivadas `{data_antiga} {hora_antiga} {ponto1..3} {proximo_passo} {cliente} {numero_real} {texto_real}`. Variável vazia: a imagem não é gerada.

## 5. Plano de evolução
1. Fase 1 (sem risco): card de agenda, confirmação 7h e remarcação, com checagem de dados.
2. Fase 2: checklist de preparação e resumo D+1; medir no-show e resposta D+1.
3. Fase 3: explicações visuais (pilares, conta de preço) e objeções; medir resposta por toque com e sem imagem (A/B 50/50).
4. Métricas: taxa de comparecimento, resposta em 24 h, pedidos de parar. Imagem que aumentar pedido de parar sai.
