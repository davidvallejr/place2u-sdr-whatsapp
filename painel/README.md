# SDR David Place2u — painel

Painel visual do SDR IA da Place2u (WhatsApp). Mostra o que o Oráculo faz, o que o CRM tem e o que está para fazer. Node 22 puro, sem dependências.

## O que é

Um servidor web pequeno (`server.mjs`) que monta cada tela no servidor, com a barra lateral, o tema claro/escuro e os componentes de `lib/ui.mjs`. As telas ficam em `telas/`, uma por rota. O contrato para quem constrói as telas está em `ARQUITETURA.md`.

## Como rodar

```sh
cd sdr-whatsapp/painel
node server.mjs
```

Abre em `http://127.0.0.1:4310`. Depois de editar qualquer `telas/*.mjs` ou `lib/*.mjs`, reinicie o processo: o Node guarda os módulos na memória e a tela antiga continua aparecendo até reiniciar. Variáveis (todas opcionais):

| Variável | Padrão | O que faz |
|---|---|---|
| `PAINEL_PORTA` | `4310` | porta |
| `PAINEL_HOST` | `127.0.0.1` | endereço. Se não for local, `PAINEL_SENHA` é obrigatória, senão o servidor não sobe |
| `PAINEL_SENHA` | (vazia) | senha do acesso (Basic Auth, usuário qualquer) |
| `ORACULO_DIR` | `../oraculo` | pasta do Oráculo |
| `EMAIL_DIR` | `../email-bf` | pasta do e-mail marketing |
| `PAINEL_DADOS` | `./dados` | onde o painel grava o que o David alimenta (metas, entradas) |

Teste: `node teste.mjs` (sobe o servidor numa porta livre, abre as 21 telas e confere escape, segurança e formulários). `node teste.mjs /pipeline` testa uma rota só.

## Telas com abas novas

| Rota | Aba | O que mostra |
|---|---|---|
| `/reengajamento?aba=campanha` | Campanha | campanha de reengajar do Oráculo (`estado.campanha`): ligada ou desligada, pausa e motivo, fila por temperatura, levas (enviados, pulados por motivo, respostas), taxa de resposta por leva e por temperatura, próximo envio, ritmo por dia e previsão de término. Telefone sempre com o meio escondido. Código em `lib/telas/campanha.mjs` |
| `/agenda?aba=vendedor` | Por vendedor | grade dos próximos 7 dias por vendedor, com hora, lead e origem (Oráculo ou time), marca de conflito quando o mesmo vendedor tem duas reuniões a menos de `REUNIAO_BLOQUEIO_MIN` minutos (padrão 40), carga hoje, amanhã e na semana, desequilíbrio da dupla do primeiro nível e os dias de `CLOSERS_INDISPONIVEIS`. Código em `lib/telas/agenda-vendedor.mjs` |

As outras telas e abas estão na tabela de rotas, em `lib/rotas.mjs`.

## O que ele lê

- **CRM** (`crm.place2u.com.br`, só leitura): negócios, funis, reuniões (atividades), conversas e mensagens de WhatsApp, campos personalizados. Login com as credenciais do `oraculo/.env`; o token fica só na memória do processo.
- **Oráculo**: `estado.json`, log do dia e dos dias anteriores, `aprendizados`, `agendamentos.md`, `risco.md`, `fila.csv`, `fila-40k.csv`, `pedidos/`, `conhecimento/`, `persona.md`, `docs/*.md`, e chaves **não sensíveis** do `.env`.
- **E-mail** (`email-bf/`): recortes, perdidos, logs, quais chaves estão preenchidas (sem valor).

## O que ele não faz

- Não escreve no CRM. Não tem função de escrita no cliente do CRM.
- Não envia WhatsApp nem e-mail.
- Não mexe nos arquivos do Oráculo nem do e-mail, e não reinicia o Oráculo.
- Não mostra senha, token, chave nem valor sensível do `.env`.
- Não grava nada fora de `painel/dados/` (metas e entradas da tela Alimentar).
- Não depende de launchd nem de caminho fixo do Mac: serve para rodar também numa VPS.

## Estrutura

```
server.mjs        servidor (rotas, segurança, erros por tela)
lib/rotas.mjs     tabela única de rotas (título, grupo, ícone, arquivo)
lib/ui.mjs        componentes e layout (escape obrigatório)
lib/crm.mjs       cliente do CRM, só leitura, com cache
lib/oraculo.mjs     leitores dos arquivos do Oráculo
lib/dados.mjs     dados compartilhados entre telas, com cache
telas/            uma tela por rota
public/           app.css, app.js e o que for de cada tela
docs/             escopo e referência (imagens em docs/ref/ não vão para o git)
```
