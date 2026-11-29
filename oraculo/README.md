# Oráculo SDR — Place2u (responde o inbox do CRM com foco em agendar)

Vigia `whatsapp_conversas` do CRM (crm.place2u.com.br). Quando a última mensagem é do lead e ninguém do time respondeu em `ESPERA_S` segundos, o Oráculo:
1. baixa e transcreve áudios (faster-whisper, local), lê imagem como "[imagem]";
2. monta o contexto: contato, organização, negócio (etapa, closer, campos personalizados) + 4 cases do nicho/canal mais próximos (`conhecimento/cases.tsv`);
3. gera a resposta com `claude -p` (persona em `persona.md` + base de conhecimento Place2u em `conhecimento/` — pilares de prova, P.O.N.T.E., banco de objeções, dores e desejos, metodologia sem preços, história dos sócios);
4. envia pelo mesmo endpoint do inbox (`functions/v1/whatsapp-send`, `{conversa_id, texto}`), 1–3 mensagens curtas;
5. registra em `log/AAAA-MM-DD.jsonl`; agendamentos em `agendamentos.md`; avisa `ALERTA_TELEFONE` quando agenda ou pede humano.

Regras fixas da persona: **objetivo único = agendar 15 min**; nunca mostra preço (fixo mensal, 3/6/9/12 meses, sem comissão; âncora "nada que 50 mil reais não pague rsrs" uma vez por conversa); 1 case por resposta (situação → ação → número); máx. 1 emoji; não responde robô de atendimento; passa pra humano quando é cliente, reclamação, contrato ou "para de me mandar".

## Ligar
```
cp .env.example .env   # preencha CRM_EMAIL / CRM_PASSWORD (usuário do CRM que assina as mensagens)
claude auth login      # o Oráculo usa o claude do terminal (assinatura), não precisa de API key
./ativar.sh            # testa em simulação e instala o serviço (launchd, reinicia sozinho)
```
Kill switch: `touch PAUSADO` (para de responder na hora) · `rm PAUSADO` retoma · `launchctl unload ~/Library/LaunchAgents/br.place2u.oraculo.plist` desliga.

## Testar sem enviar
```
node oraculo.mjs --simular                      # lê o CRM de verdade, mostra o que responderia
node oraculo.mjs --simular --uma <conversa_id>  # uma conversa
node oraculo.mjs --teste ../inbox/sem-resposta-teste.json   # offline, com o export de 13/11
MOSTRAR_PROMPT=1 node oraculo.mjs --teste ...   # só mostra o prompt montado
```

## Guardas
- Humano ativo (`HUMANO_MIN`): se alguém do CRM mandou mensagem nos últimos N min, o Oráculo não entra.
- Janela `HORA_INICIO`–`HORA_FIM`; limites `MAX_POR_HORA` e `MAX_POR_CONVERSA_DIA`.
- Cada mensagem do lead é tratada uma vez (`estado.json: respondidas`).
- Os preços da metodologia foram removidos da base (`conhecimento/metodologia.md` não tem a seção 7).

## Arquivos
`oraculo.mjs` motor · `persona.md` regras/voz · `conhecimento/` base · `transcrever.py` áudio · `ativar.sh` serviço · `br.place2u.oraculo.plist` launchd · `estado.json` memória · `log/` decisões · `agendamentos.md`.

## Agendamento no CRM (motor de 15/11)
Quando o lead confirma dia e hora, o Oráculo escolhe o vendedor, cria o evento no Google Agenda dele (`google-calendar-sync`), insere `activities` (type meeting, responsible = vendedor, notes = resumo SPIN), avisa o vendedor no WhatsApp e avisa `ALERTA_TELEFONE`.

Regras (todas no `.env`, ver `.env.example`):
- **Bloqueio** `REUNIAO_BLOQUEIO_MIN=40`: uma reunião às 10h00 bloqueia 9h40 e 10h20 da mesma pessoa. Vale o horário real da atividade no CRM, mesmo fora da grade de 20 min.
- **Ordem** `CLOSERS_ORDEM=Luis Fernando+Amanda Augusto > Ricardo Gomes > Gabriela Rezende`: "+" é o mesmo nível, ">" é o próximo. Dentro do nível vai quem tem menos reuniões no dia, depois na semana, depois no total; no empate, quem recebeu reunião há mais tempo. O nível seguinte só entra quando o anterior está todo ocupado. Fora do horário comercial só recebe quem está em `CLOSERS_FORA`.
- **Nunca gera conflito**: sem vendedor livre o Oráculo lança CONFLITO, não marca e avisa o David. Ele nunca muda sozinho o horário combinado com o lead. No reagendamento, a reunião antiga só é cancelada depois de a nova existir.
- **Aviso ao vendedor** `CLOSERS_TELEFONES`: uma mensagem quando ele recebe, perde ou tem uma reunião remarcada. A chave (atividade, tipo, vendedor, horário) é gravada em `avisos-vendedor.json` antes do envio, então nunca repete. Sai mesmo com a pausa de risco.
- **Indisponibilidade** `CLOSERS_INDISPONIVEIS=Nome:AAAA-MM-DD, Nome:AAAA-MM-DD..AAAA-MM-DD`: relida a cada rodada, não precisa reiniciar.
- **O CRM manda**: a cada rodada o Oráculo confere as reuniões futuras de `estado.reunioes` com as atividades do CRM. Cancelada ou apagada lá: sai do estado e os lembretes param. Trocaram o vendedor ou o horário lá: o estado acompanha e o vendedor é avisado. Se a leitura falhar, nada muda. Na primeira vez só sincroniza, sem aviso retroativo.

Comandos:
- `node oraculo.mjs --agenda` (só leitura): regra em vigor, reuniões por vendedor, conflitos já existentes e próximos horários livres.
- `node oraculo.mjs --indisponivel "Nome" AAAA-MM-DD [AAAA-MM-DD]`: mostra o plano (quem recebe cada reunião e quais precisam ser remarcadas). Com `--aplicar` no fim: troca os vendedores, avisa cada um e manda ao David a lista do que precisa remarcar. Depois ponha a pessoa em `CLOSERS_INDISPONIVEIS`.
- `node oraculo.mjs --reatribuir <atividade_id> "Nome"`: recusa se o novo vendedor está ocupado no horário; `--forcar` troca assim mesmo.
- `node oraculo.mjs --cancelar <atividade_id> "motivo"`: cancela no CRM e no Google e avisa o vendedor.
- `node oraculo.mjs --agendar <conversa_id> 2026-11-17 15:00 "terça 17/11 às 15h" --resumo "..."`: grava `pedidos/agendar-<conversa>.json`; quem marca é o serviço, na rodada seguinte (resultado em `.feito.json`).
- `node oraculo.mjs --lembretes-teste`: só simula os lembretes, não envia e não grava.
- `node oraculo.mjs --autoteste-agenda`: teste offline das regras acima (sem rede, sem `.env`, sem `estado.json`).
- `node --test oraculo/guardas.test.mjs`: teste offline das guardas por regras na resposta do modelo (`guardas.mjs`: no máximo 1 emoji por mensagem, aplicado em `gerar` e `gerarA` junto com o `semTravessao`).

## Retroalimentação, recortes e abordagem ativa (13/11)
- `aprender()` (a cada hora; manual `--aprender`): cruza as decisões do log com o CRM (lead respondeu? reunião marcada?) e escreve `aprendizados.md` (cases/perfis/objeções com uso → resposta → reunião), injetado em todo prompt como viés.
- Cards: quando a resposta cita um case com número, `card.py` gera um PNG (dark + laranja) e o Oráculo envia logo após as mensagens (`whatsapp-send` com `midia {base64 data-URL, nome, tipo, mime}`); 1 por conversa; arquivos em `recortes/`.
- Abordagem ativa: `fila.csv` (perdidos por preço da planilha BF, 238 com telefone). No loop, seg–sex 9–18h, `DISPARO_POR_HORA`/`DISPARO_MAX_DIA` openers pelo número `NUMERO_NOME` (Conexao 2 - sdr), gerados na hora (sem preço, 1 case, 2 horários), via `whatsapp-send {numero_id, telefone, contact_id, texto}`. Pula quem já tem conversa aberta. Manual: `node oraculo.mjs --disparar 3 [--simular]`. Registro em `estado.json: disparos`.
- Vídeos dos cases (vitorias.json, pastas do Drive) NÃO são enviados: as pastas estão "qualquer pessoa com o link = editor" — arrumar permissão antes de compartilhar.

## Planilha BF (13/11)
Eventos do Oráculo (toque 1/2/3, resposta do lead, envio, reunião, humano) vão para `SHEET_WEBHOOK_BF` (App da Web de `apps-script-bf.gs`: appendRow em REGISTRO DE AÇÕES + datas AK/AL/AM + Resultado AN por telefone/ID CRM). Sem a URL, ficam em `planilha-pendente.jsonl` e são reenviados quando ela existir. Registro manual das 10 abordagens de 13/11 feito via Chrome (REGISTRO A2:J11 + AK2:AK11).

## CRM: negócio + campos via SPIN (13/11)
A cada decisão o modelo devolve `crm` (DOR, Objetivos, Produto Ideal + justificativa, Nicho, Faturamento, Marketplace escolhido, Já vende, Link da loja, Funcionários, Objeção, Próximos passos). `atualizarCRM()`: cria contato (se a conversa não tem) e negócio no funil SDR (etapa Contato Estabelecido) quando não existe; faz upsert em `custom_field_values` (on_conflict entity_id,field_id; não encurta valor já preenchido); move para Qualificação quando DOR+Objetivos+Produto Ideal existem e para "Reunião Confirmada: Pronto para Repasse" ao agendar (+ Status Confirmação = Aguardando). Backfill: `node oraculo.mjs --qualificar <conversa_id|hoje>`.
Conhecimento extra: `conhecimento/playbooks.md` (digest dos playbooks do Drive: SDR 7 jogadas, cadência, vendas, manual do analista, CSM) e entregáveis Assessoria (9) / Place Prime (7) na persona.

## Gestão de risco de restrição (13/11)
`gerirRisco()` roda a cada rodada: estado do número no CRM (≠ open por >5 min → pausa TOTAL), taxa de não-entrega das mensagens do Oráculo nas últimas 2h (≥50% → pausa só da abordagem fria; ≥80% → total), falhas de status/erros do whatsapp-send (≥3 → frio; ≥5 → total), aquecimento (número com <7 dias envia lote pela metade). Pausa cria `PAUSADO-RISCO` e avisa `ALERTA_TELEFONE` por outro número aberto; retoma sozinho após `RISCO_COOLDOWN_MIN` com sinais limpos (máx. 2x/dia), senão fica até `rm PAUSADO-RISCO`. Pausa manual só da abordagem: `PAUSADO-ABORDAGEM` (vazio = indefinido, ou data ISO até quando). Histórico em `risco.md`; `node oraculo.mjs --saude` mostra os sinais.

## Notas de voz na voz do David (13/11)
`voz/referencia.ogg` (43 s, gravação do David) + `voz/falar.py` (Chatterbox Multilingual, pt, MIT, roda local em MPS; venv Python 3.11 via uv em `voz/venv`) → ogg/opus 48k mono. O modelo devolve `audio_texto` só quando vale áudio (lead mandou áudio, objeção, confirmação); `enviarAudio()` gera, transcreve de volta com whisper e só envia se ≥60% das palavras baterem; máx. `AUDIO_MAX_CONVERSA_DIA`. Liga com `AUDIO_VOZ=sim`. Teste: `node oraculo.mjs --audio-teste "texto"` (manda pro ALERTA_TELEFONE). Uso autorizado pelo David em 13/11/2026, só neste Oráculo.

## Frente: boas-vindas a lead novo (13/11)
`boasVindas()` a cada rodada: lê `lead_inbox` (status new, criado depois de `estado.boasvindas_desde`), espera `BOASVINDAS_ATRASO_MIN` (3 min) para o SDR humano, pula quem não tem telefone ou já recebeu mensagem do time depois de entrar, e manda 1–2 mensagens diretas (lê nicho/faturamento/marketplaces/equipe das notas do lead, 1 pergunta SPIN ou 2 horários, sem preço) pelo número do CRM. Janela 7–23h; respeita risco total. A conversa segue no fluxo normal do Oráculo. Quando o Oráculo precisa do negócio, converte o lead pela função `convert-lead-to-deal`. Simular: `node oraculo.mjs --boasvindas-teste 6` (leads das últimas 6 h, nada enviado).

## Acompanhamento de quem agendou (14/11)
`lembretes()` por reunião registrada em `estado.reunioes`: **c1** (2h após marcar; fato VERDADEIRO do nicho com fonte, via `claude -p` com WebSearch; se não achar, só rapport), **c2** (dia seguinte; outro fato ou case + "segue de pé?"), **d1** (véspera, 9h+: confirmação com joinha), **h2** (2h antes), **m30** (30 min antes). Só 8–21h, nunca quando o lead falou por último (o fluxo normal responde). Se o número da conversa caiu, vai pelo número ativo. Reagendamento cancela a atividade anterior (CRM + Google) antes de criar a nova. `--repasse` leva todo agendado para "Reunião Confirmada: Pronto para Repasse"; `--lembretes-teste` simula.

## Fila 40k+ (14/11)
`node oraculo.mjs --fila40k` monta `fila-40k.csv` do CRM: negócios com "Faturamento mensal?" ≥ R$ 40 mil, não ganhos, sem reunião pendente e sem resposta do lead há `FILA40K_DIAS_SEM_CONTATO` dias. No loop (seg–sex 9–18h, sem risco): `FILA40K_LOTE` leads a cada `FILA40K_INTERVALO_MIN` min, método AIDA (atenção com o dado dele, prova, desejo em 60 dias, pergunta fácil obrigatória no fim; sem horário ainda, sem preço). Linhas manuais: adicionar no CSV (Status=manual). Simular: `--fila40k-teste 2`.
