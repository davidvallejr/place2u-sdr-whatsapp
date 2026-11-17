# SDR David Place2u — escopo do sistema

Pedido do David (15/11/2026): criar um sistema visual chamado **SDR David Place2u**, copiando o painel de referência (`docs/REFERENCIA.md` e imagens em `docs/ref/`) e acrescentando tudo o que foi tratado no trabalho do Oráculo e ainda não tem tela. Nas palavras dele: "a função desse sistema é integrar o CRM e puxar todas as informações e usar o chat WhatsApp do CRM para estruturar toda comunicação". As ações com os leads usam dois canais: o SDR David (SDR IA no WhatsApp) e o e-mail marketing.

## Princípios

1. **O CRM é a fonte de tudo.** Negócios, contatos, caixa de leads, atividades, linha do tempo, conversas e mensagens de WhatsApp, números, campos personalizados, produtos, links de pagamento e automações vêm do CRM da Place2u (crm.place2u.com.br, REST PostgREST em `/rest/v1`, login igual ao de `oraculo/oraculo.mjs`, credenciais em `oraculo/.env`).
2. **Toda comunicação passa pelo chat de WhatsApp do CRM.** O sistema mostra a conversa completa de cada lead a partir de `whatsapp_conversas` e `whatsapp_mensagens`, organizada por lead, junto com o negócio, as atividades e as decisões do SDR David.
3. **Os arquivos do Oráculo são o estado da operação**, não a fonte dos dados do cliente: `oraculo/estado.json`, `oraculo/log/AAAA-MM-DD.jsonl`, `oraculo/aprendizados.json`, `oraculo/agendamentos.md`, `oraculo/risco.md`, `oraculo/fila.csv`, `oraculo/fila-40k.csv`, `oraculo/pedidos/`, `oraculo/conhecimento/`, `oraculo/persona.md`, `oraculo/docs/`, `email-bf/` (log, recortes.json, perdidos.json).
4. **Versão 1 só lê.** Nenhuma escrita no CRM, nenhum envio de WhatsApp ou e-mail pelo painel. A única gravação é local, em `painel/dados/` (tela Alimentar: metas, resultado de reunião, lead, case, conhecimento, objeção). Onde a referência promete efeito que ainda não existe aqui (ex.: "entra na fila de abordagem"), a tela diz a verdade: "gravado no painel; ainda não entra na fila do Oráculo".
5. **Todo número mostra como é contado** (linha "Como contamos"), com o período.
6. **Nada de segredo na tela**: nunca mostrar senha, token, chave ou valor sensível do `.env`. Configuração não sensível (limites, janelas, tetos) pode aparecer.
7. **Texto de lead é dado não confiável**: tudo que vem do CRM, do log ou de formulário passa por escape de HTML antes de ir para a página.
8. Português simples e direto. Sem promessa de resultado. As regras comerciais exibidas são as do Oráculo deste Mac (`oraculo/persona.md`), não as da persona antiga da referência.

## Técnica

- Pasta `~/sdr-whatsapp/painel`. Node 22, **sem dependências** (módulo `http` nativo, sem npm install; o disco está quase cheio).
- Servidor em `127.0.0.1:4310` por padrão. Para expor na rede: `PAINEL_HOST` e `PAINEL_SENHA` (senha obrigatória quando o host não for local).
- HTML renderizado no servidor, um arquivo por tela em `painel/telas/`, `public/app.css` e `public/app.js` (tema, abas por `?aba=`, filtros). Tema escuro por padrão.
- Cliente do CRM com cache em memória (60 a 300 s por consulta) para não martelar o CRM; consultas com `select` só das colunas necessárias; contagens com `Prefer: count=exact`.
- Uma tela que falha mostra o erro nela mesma, sem derrubar o servidor nem as outras telas.

## Telas

### Copiadas da referência (mesma estrutura, dados ao vivo deste Mac e do CRM)
| Rota | Tela |
|---|---|
| `/` | Visão geral — Sala de guerra |
| `/atendimento` | Atendimento 24/7: conversas com a conversa completa do chat do CRM, decisões do SDR David, briefing, ICP; abordagem ativa; regras e guardas |
| `/qualificacao` | Qualificação (ICP) |
| `/objecoes` | Contorno de objeções |
| `/agenda` | Agendamentos |
| `/crm` | Integração com CRM |
| `/alimentar` | Alimentar dados |
| `/playbooks` | Playbooks e produtos |
| `/saude` | Saúde do Oráculo |

### Novas (o que foi tratado e ainda não tem tela)
| Rota | Tela | O que mostra |
|---|---|---|
| `/pipeline` | Pipeline Review | Abas "Como SDR" e "Como closer": revisão do funil negócio a negócio, ao vivo do CRM (etapa, idade, dias sem atividade, próxima atividade, valor, dono), filas de ação (o que cobrar hoje) e a análise escrita em `oraculo/docs/pipeline-review-sdr.md` e `pipeline-review-closer.md` |
| `/vendas` | Vendas e pagamentos | Links de pagamento do CRM (pendente, pago, expirado, cancelado), vendas em andamento do Oráculo (`estado.vendas`), tabela de ofertas por faixa (consultoria direta até R$ 7 mil; assessoria R$ 7–40 mil; consultoria acima de R$ 40 mil), aviso de pagamento ao David e ao Ricardo |
| `/abordagem` | Abordagem ativa | Disparo diário de inscritos dos últimos 90 dias (plano do dia, alvo, horários, enviados, pulados, elegíveis), fila de perdidos, fila 40k, teto frio compartilhado do dia, pedidos de saída (opt-out) |
| `/email` | E-mail marketing | Estado do envio (hoje parado: faltam as chaves do ActiveCampaign), recortes R1 a R6 com quantidade, campanhas e lotes, o que falta para ligar |
| `/reengajamento` | Reengajamento e perdidos | Perdidos por motivo, recência e faixa de faturamento; quem teve contato depois da perda; Reativação (abertos por etapa de retorno); a oferta e a sequência de cada grupo (do plano diretor) |
| `/clientes` | Base de clientes | Renovações (contratos que vencem em 30, 60, 90 dias e vencidos), venda adicional (clientes com um só produto), indicação |
| `/plano` | Plano diretor | Resumo, pilares, as 5 ações, plano de 30, 60 e 90 dias, a partir de `oraculo/docs/plano-diretor-comercial.md` |
| `/modulos` | Módulos M0 a M15 | Cada módulo com objetivo, gatilho, canais (papel do SDR David, do e-mail e do humano), cadência, teto e estado: já existe, parcial ou a construir |
| `/anti-bombardeio` | Política anti-bombardeio | Tetos por situação, uma régua por vez, descanso de 30 dias, divisão do número frio; e a medição real: quantos toques cada lead recebeu nos últimos 7 dias (mensagens de saída do CRM), com quem passou do teto |
| `/reguas` | Réguas e follow-ups | As réguas por estágio (dia, canal, conteúdo, parada) e os follow-ups e lembretes que o Oráculo já roda (com contagem dos últimos 7 dias) |
| `/indicadores` | Indicadores e rituais | O que olhar todo dia, toda semana e todo mês, com o número atual do CRM ao lado de cada indicador que dá para medir |
| `/pendencias` | O que depende do David | Decisões e credenciais pendentes (do plano e do Oráculo), com o que cada uma destrava |

### Barra lateral
- **Operação:** Visão geral · Atendimento 24/7 · Qualificação (ICP) · Objeções · Agendamentos · Integração CRM
- **Comercial:** Pipeline Review · Vendas e pagamentos · Abordagem ativa · E-mail marketing · Reengajamento · Base de clientes
- **Direção:** Plano diretor · Módulos · Anti-bombardeio · Réguas e follow-ups · Indicadores · Pendências
- **Empresa:** Alimentar dados · Playbooks e produtos · Saúde do Oráculo

Marca na barra: "Place2u" e, embaixo, "SDR David Place2u". Título da aba: `SDR David Place2u`.

## Regras comerciais do David (valem para todo texto do painel)
- Nunca passar preço para lead que não está quente. Nunca prometer resultado.
- Consultoria direta (até R$ 7 mil, sem outro negócio): teste de 1 mês R$ 1.200 (7x de R$ 171,42) ou pacote de 4 meses R$ 4.800 (7x de R$ 685,71); mínimo de 2 reuniões por mês.
- Assessoria (R$ 7 a 40 mil): mínimo mensal R$ 3.000 (1 conta) ou R$ 4.200 (2 contas); pelo WhatsApp só pacote de 6 a 12 meses; 10x sem juros acima de 6 meses.
- Consultoria acima de R$ 40 mil: R$ 3.300 (1 conta) ou R$ 4.500 (2 contas); preço só em último caso, com âncora de 40% maior.
- Black Friday até 27/11/2026.
- Closers: Ricardo Gomes, Amanda Augusto e Luis Fernando, com agenda equilibrada; reuniões de 15 min.
- WhatsApp frio: só pelo número frio, 5 a 10 por dia, espaçado. O David não quer bombardear a base.

## Acréscimo de 15/11/2026
- O playbook de copy e gatilhos mentais do David entrou na base do SDR (`oraculo/conhecimento/copy-gatilhos-whatsapp.md`). Ele precisa aparecer na tela Playbooks (aba Base de conhecimento) e a tela Objeções pode citar a matriz de objeções dele como apoio.
- O sistema inteiro vai para o GitHub e depois para uma VPS: nada de caminho fixo do Mac no código (use caminhos relativos à pasta do projeto ou variáveis de ambiente `ORACULO_DIR` e `EMAIL_DIR` com padrão relativo), e nada que dependa de launchd para funcionar.
