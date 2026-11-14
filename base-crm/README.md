# Base CRM Place2u

Export completo do CRM cruzado em uma planilha: https://docs.google.com/spreadsheets/d/1rSSfwEcf8SZMVzJlfyXnf10_qMl1ICaVXC0niR4HVpU/edit

Como regerar: no Chrome logado no CRM, rodar o exportador (JS no console: `window.__all` para deals, contacts, organizations, funnels, funnel_stages, deal_origins, loss_reasons, ipc_reasons, custom_fields, custom_field_values, activities, lead_inbox, deal_responsibilities, whatsapp_conversas + agregado de whatsapp_mensagens, meeting_outcomes, list-users) → copiar JSON → `crm-dump.json` → `python3 montar-base.py` → `base-crm.xlsx` (subir ao Drive com conversão para Sheets) + `tsv/` por aba.

Abas: RESUMO (fórmulas: totais, por etapa, origem, motivo de perda, faturamento declarado, mês) · NEGÓCIOS (1 linha por negócio: contato, organização, funil/etapa/status, SDR e closer, origem, perda, 22 campos personalizados, reuniões, atividades, WhatsApp, Caixa) · REUNIÕES · CAIXA DE LEADS (notas parseadas: nicho, faturamento, marketplaces, equipe) · CONTATOS · ORGANIZAÇÕES · CONVERSAS · DICIONÁRIO (funis, etapas, origens, motivos, campos, usuários com IDs).
