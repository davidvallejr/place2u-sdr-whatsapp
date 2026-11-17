# Referência: painel "SDR David · Place2u" (http://187.41.123.137:4310)

Lido pelo navegador em 15/11/2026. É um painel do próprio David, montado sobre uma cópia antiga do Oráculo (dados parados em 13/11). O código-fonte não está disponível: esta especificação e as imagens em `docs/ref/` são a fonte para reproduzir estrutura e visual. As imagens têm nome de lead: não vão para o git.

## Visual

Tema escuro por padrão, com botão "Alternar tema" (claro). Classe `dark` no `<html>`. Cores em HSL sem `hsl()`, usadas como `hsl(var(--x))`.

```css
:root { --navy: 227 74% 7%; --background: 220 14% 96%; --foreground: 222 15% 13%; --titulo: 227 74% 7%; --card: 0 0% 100%; --muted: 220 14% 94%; --muted-foreground: 227 14% 40%; --border: 220 16% 90%; --input: 220 14% 96%; --accent: 220 14% 92%; --primary: 21 100% 55%; --primary-foreground: 227 74% 7%; --ring: 21 100% 55%; --tint: 21 88% 38%; --success: 145 60% 28%; --info: 193 72% 26%; --destructive: 2 70% 46%; --priority-urgent: 2 75% 50%; --priority-high: 21 100% 55%; --priority-medium: 40 95% 50%; --priority-low: 145 60% 40%; --sidebar-background: 227 74% 7%; --sidebar-foreground: 225 20% 78%; --sidebar-label: 225 14% 58%; --sidebar-accent: 227 45% 14%; --radius: 10px; --g-base: #007a9e; --g-dest: #e85d10; --g-trilho: 220 14% 93%; }
html.dark { --background: 227 74% 5%; --foreground: 220 20% 94%; --titulo: 0 0% 100%; --card: 227 50% 10%; --muted: 227 35% 15%; --muted-foreground: 225 15% 68%; --border: 227 30% 18%; --input: 227 35% 13%; --accent: 227 35% 18%; --tint: 21 100% 62%; --success: 145 50% 60%; --info: 192 47% 60%; --sidebar-background: 227 74% 4%; --sidebar-accent: 227 40% 13%; --g-base: #2a9cbd; --g-dest: #e8661c; --g-trilho: 227 30% 18%; }
```

- Fonte: `ui-sans-serif, system-ui, sans-serif`, 14px, linha 21px. Números grandes em peso 700–800.
- Laranja `--primary` é o destaque (item ativo, botão principal, barra "de destino"). Azul-petróleo `--g-base` é a cor das barras comuns; laranja `--g-dest` marca a barra que é o objetivo (ex.: "Reunião confirmada", "Quente").
- Layout: barra lateral fixa à esquerda (~250px, fundo `--sidebar-background`), conteúdo com `padding: 28px 32px 48px`, largura máxima 1440px.
- Barra lateral: marca "Place2u" (o "2" em laranja), "SDR David", subtítulo "Atendimento · qualificação · agenda". Grupos com rótulo pequeno ("Operação", "Empresa"). Item: ícone de linha + texto; item ativo com fundo laranja translúcido, texto laranja e borda esquerda laranja. No rodapé: selo de estado do Oráculo (ex.: "Pausa por risco" em vermelho + "há 1 d"), botão "Alternar tema" e a frase "Eles cuidam da sua conta. **A Place2u constrói a sua empresa.**" (segunda parte em laranja).
- Cartões: fundo `--card`, borda `--border` 1px, raio 10px, título 15–16px peso 600 e subtítulo em `--muted-foreground`.
- Cartão de número (KPI): ícone pequeno em quadrado laranja translúcido + rótulo, número grande, e embaixo uma linha "Como contamos: ..." explicando a conta. Essa linha é regra da casa: todo número mostra como é contado.
- Barras horizontais: trilho `--g-trilho`, preenchimento azul ou laranja, valor à direita e percentual pequeno embaixo.
- Selos (badges) em pílula: "Quente" laranja, "Morno" âmbar, "Frio" azul, "Desqualificado" cinza, "Google ok" verde, "aguardando" azul, "falhou" vermelho, "enviado" verde. Selo de tag de objeção em pílula escura (`obj-preco`).
- Abas no topo da tela, com `?aba=` na URL; a aba ativa tem sublinhado laranja. Filtros em pílulas ("Todas", "Quentes"...).
- Tabelas simples: cabeçalho em `--muted-foreground`, linhas separadas por borda fina.

## Telas (o que cada uma tem)

### `/` Visão geral — "Sala de guerra"
Imagens: 01, 02, 03.
1. Painel de topo com selo "SALA DE GUERRA", título "Reuniões marcadas pelo **David do Valle**" (nome em laranja), linha "domingo, 15 de novembro · cada reunião marcada enche o pote. Meta é meta." e botão laranja "Ajustar metas" (leva a `/alimentar?aba=metas`).
2. Três potes (vidros com tampa) que enchem de laranja conforme a meta: Hoje (0 de 5), Semana (3 de 25), Mês (3 de 100). Embaixo de cada um: "faltam N · X%". O líquido tem onda no topo.
3. À direita, quatro números: leads atendidos hoje (meta 30), mensagens hoje (respostas, abordagens, cadência), reuniões por vir (N com presença confirmada), toques de confirmação (véspera, reforço, lembrete). E o cartão "PRÓXIMA REUNIÃO" com borda esquerda laranja: lead, data e hora, "em 2 d", closer.
4. "Ranking da semana · reuniões por closer" (posição, nome, bolinhas laranja, total) e "Últimas reuniões marcadas" (check laranja, lead, data · closer, "há 1 d").
5. "Últimos 30 dias" com quatro KPIs e a linha "Como contamos": Leads atendidos (conversas em que o David respondeu pelo menos uma vez); Mensagens enviadas (respostas, abordagens ativas, follow-ups); Reuniões marcadas (N ainda vão acontecer); Taxa de agendamento (reuniões ÷ leads atendidos · meta 40%).
6. "Funil do SDR" (Conversas conduzidas → Negócio no CRM → Em qualificação ou além → Reunião confirmada, com "↓ N% passam" entre as barras; a última barra é laranja).
7. "Mensagens por dia" (colunas dos últimos 14 dias; bolinha laranja com o número de reuniões marcadas no dia; legenda explicando).
8. Três cartões de barras: "Temperatura dos leads" (Quente, Morno, Frio, Desqualificado, Indefinido), "Encaixe no ICP" (A, B, C, D) e "Objeções que apareceram" (por tipo).
9. "Cases que mais geram reunião" (barra = reuniões; embaixo usos e respostas), "Resultado das reuniões" (informado na tela Alimentar; vazio mostra "Nenhum resultado informado ainda" + botão), "Base do David" (4 números: leads na fila de abordagem, cases para citar, documentos na base, entradas pelo painel).
10. "Próximas reuniões" (lead, closer, data, "em N d") e "Pedem humano" (lead em laranja, motivo, "há 1 d").
11. "Os 5 pilares": cinco cartões numerados (1 Atendimento imediato 24/7; 2 Qualificação (ICP); 3 Contorno de objeções; 4 Agendamento automático; 5 Integração com CRM), cada um com três linhas.

### `/atendimento` Atendimento 24/7
Imagens: 04, 05. Botão "Abrir inbox do CRM". Abas: Conversas (N) · Abordagem ativa (N) · Regras e guardas.
- Conversas: filtros Todas, Quentes, Pedem humano, Com reunião. Lista à esquerda (nome, "há 1 d", selo de temperatura, selo ICP "B · 52", selos "reunião"/"humano", resumo do motivo da última decisão). À direita o detalhe do lead: nome, temperatura, tag de objeção, anel com o score ICP, próxima ação sugerida; "O que o David enviou" (N mensagens em N decisões, cada mensagem em balão com "David · data · tag · case", e eventos como "CRM atualizado" e "erro conversa"); "Briefing para o closer"; "Diagnóstico estratégico" (AIDA, SPIN, Ansoff, SWOT, BCG, Pareto, Porter); "Campos SPIN no CRM"; "ICP" (critérios que pontuaram e "Falta descobrir").
- Abordagem ativa: tabela Quando, Lead (nome e telefone), Case, Mensagem, Status (enviado/falhou + erro).
- Regras e guardas: "Regra de ouro", "Guardas" (espera, humano ativo, robô, limites, pausa por risco, kill switch), "Passa para humano quando" e "Fluxo de cada mensagem" (7 passos).

### `/qualificacao` Qualificação (ICP)
Imagem: 06. Quatro cartões A/B/C/D (nome, quantidade, "score ≥ N · ação"). Abas: Conversas do David · Base de perdidos · Critérios do ICP. Filtros Todos/A/B/C/D.
- Tabela: Lead, ICP, AIDA · Ansoff, Perfil, Faturamento, Já vende, Produto, Etapa CRM, O que falta.
- Critérios (score 0–100): Faturamento: até R$ 7 mil 0; R$ 7–40 mil 12; R$ 40–100 mil 25; R$ 100–300 mil 30; R$ 300 mil–1 milhão 30; acima de R$ 1 milhão 30. Origem do produto: fabrica, importa ou distribui 20; revende 10. Operação ativa (já vende em marketplace, ou fatura R$ 40 mil+ fora dele) 15. Dor clara 15. Objetivo claro 10. Time: 1 a 5 = 4; 6 a 10 = 8; mais de 10 = 10.
- Faixas: A ≥ 70 (oferecer 2 horários já); B ≥ 45 (completar SPIN e oferecer horário); C ≥ 25 (1 pergunta; régua fria se não evoluir); D ≥ 0 (redirecionar com elegância ou encerrar).
- Fora do ICP (vai para D): caça-preço; iniciante sem produto nem investimento; só quer rodar Ads; afiliado ou revendedor sem estoque; pede serviço que a Place2u não faz; vende menos de R$ 30 mil/mês online (ou R$ 50 mil no físico) sem caixa para escalar; ticket abaixo de R$ 30 sem estratégia de kit.
- Também mostra: Método SPIN, mapa rápido (5 perguntas), pergunta-pivot, 3 perfis de empresa (P1, P2, P3) e 4 perfis de conversa (A Iniciante, B Estagnado, C Queimado, D Growth).

### `/objecoes` Contorno de objeções
Imagem: 07. Subtítulo com o P.O.N.T.E. Seis cartões por tag (obj-preco, obj-dinheiro, obj-timing, obj-necessidade, obj-concorrencia, obj-decisao): número de conversas, quantas viraram reunião, histórico (usos, respostas) e fichas ligadas. Cartão "Regras invioláveis" em pílulas. Depois, lista de fichas à esquerda agrupadas (A Preço e dinheiro, B Tempo e momento, C Necessidade e autonomia, D Concorrência, E Decisão e confiança, F Fit e nicho, G Silêncio) e a ficha aberta à direita (tipo, por baixo, P.O.N.T.E. letra a letra, pergunta que move, não faça, tag e régua). O conteúdo vem de `oraculo/conhecimento/banco-de-objecoes.md` e `metodo-ponte.md`.

### `/agenda` Agendamentos
Imagem: 08. Botão "Atividades no CRM". Quatro KPIs (Por acontecer, Já aconteceram, No Google Agenda "3 de 3", Closers com a contagem por nome). "Próximos dias úteis" em cinco colunas (seg a sex) com as reuniões do dia ou "livre"; janela 09:12–18:00. Tabela "Todas as reuniões" (Quando, Lead, Closer, Agenda, Confirmação, Temperatura). "Como o David agenda" e "Checklist do repasse (Jogada 7)".

### `/crm` Integração com CRM
Imagem: 09. Botões "CRM" e "HAD". Três cartões numerados das etapas do funil SDR (Contato Estabelecido; Em Qualificação; Reunião Confirmada: Pronto para Repasse) com a quantidade. "Sincronização" (tabela Quando, Evento, Lead, Detalhe: negócio criado, campos atualizados, reunião criada). "Preenchimento dos campos SPIN" (barras por campo: DOR, Objetivos, Produto Ideal, Justificativa do produto, Nicho, Faturamento, Marketplace escolhido, Já vende em, Link da loja, Funcionários, Objeção, Status da reunião, Próximos passos). "API da SDR IA" e "Etapas do playbook ainda sem automação".

### `/alimentar` Alimentar dados
Abas: Novo lead · Importar lista · Novo case · Conhecimento · Objeção nova · Resultado de reunião · Metas. Formulário por aba e, embaixo, "O que já foi alimentado" (contagem por tipo) e "Últimas entradas".
- Novo lead: Nome*, WhatsApp*, Empresa, O que vende (nicho), Faturamento mensal (as 6 faixas), Onde já vende, Observação.
- Metas: reuniões por dia*, por semana*, por mês*, leads atendidos por dia*. Muda os potes da Visão geral.

### `/playbooks` Playbooks e produtos
Imagem: 10. Abas: Produtos e empresa · Ferramentas estratégicas · Base de conhecimento · Banco de cases.
- Produtos: cartões Assessoria, Consultoria, Place Prime, Estruturação de canal (descrição, "Para quem", lista numerada), "Quem somos", "Canais", "Não fazemos", "A frase-arma".
- Base de conhecimento: lista dos arquivos de `oraculo/conhecimento/` e a persona, com o texto aberto ao lado.
- Banco de cases: cases com situação → ação → número.

### `/saude` Saúde do Oráculo
"Estado" (pausa manual, pausa por risco, abordagem fria), "Erros recentes" (últimas 48 h), "Histórico de risco", "Planilha BF" (eventos pendentes) e "Guardas do atendimento".

## Diferença de regra entre a referência e o Oráculo deste Mac
A referência usa uma persona antiga: "preço nunca em reais" e âncora de "50 mil reais". O Oráculo deste Mac segue as regras mais novas do David (preço só para lead quente, consultoria direta até R$ 7 mil, faixas de assessoria e consultoria acima de R$ 40 mil, Black Friday até 27/11). O sistema novo mostra as regras do Oráculo deste Mac, lidas de `oraculo/persona.md`, e não copia as frases da persona antiga.
