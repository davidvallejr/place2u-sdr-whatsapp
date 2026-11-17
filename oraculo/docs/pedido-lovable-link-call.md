# Pedido para o Lovable (CRM): guardar o link da call em cada reunião

Cole este texto no Lovable:

---

No CRM, quando uma reunião (atividade do tipo `meeting`) é criada e o evento é gerado no Google Agenda (função `google-calendar-sync`, action `create`), o Google devolve o campo `meetingLink`. Hoje esse link só aparece no aviso do Discord (botão "Entrar na call") e não fica salvo na atividade. Preciso de 5 coisas, sem mexer em mais nada:

1. Criar a coluna `meeting_link` (text, opcional) na tabela `activities`.
2. Gravar o `meetingLink` nessa coluna assim que o evento do Google é criado. Quando o evento for recriado por troca de responsável, gravar o novo link.
3. Preencher agora, de forma retroativa, as atividades `meeting` pendentes e futuras que já têm `google_event_id`: buscar o evento no Google Agenda (events.get, link do Meet em `hangoutLink` ou `conferenceData`) e gravar em `meeting_link`.
4. Manter o aviso do Discord exatamente como está, usando o mesmo link no botão "Entrar na call".
5. Deixar `meeting_link` legível pela API REST (PostgREST) com as mesmas regras de acesso (RLS) das outras colunas de `activities`, para o usuário de serviço do Oráculo ler.

Quando terminar, me diga o nome exato da coluna e se o preenchimento retroativo funcionou.

---

Depois que isso estiver pronto, o Oráculo passa a ler `activities.meeting_link` e manda o link 25 minutos antes para as reuniões de qualquer SDR.
