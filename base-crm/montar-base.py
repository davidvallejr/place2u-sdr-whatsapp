#!/usr/bin/env python3
"""Cruza o export do CRM (crm-dump.json) e gera Base CRM Place2u: base-crm.xlsx + um TSV por aba (para colar no Sheets)."""
import json, csv, re, collections, datetime
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
d = json.load(open('crm-dump.json', encoding='utf-8'))
by = lambda rows, k='id': {r[k]: r for r in rows}
contatos, orgs, stages, funis = by(d['contacts']), by(d['orgs']), by(d['stages']), by(d['funnels'])
origens, loss, ipc, outcomes, users = by(d['origins']), by(d['loss']), by(d['ipc']), by(d['outcomes']), by(d['users'])
cfs = {c['id']: c['name'] for c in d['cfs']}
campos = collections.defaultdict(dict)
for v in d['cfv']:
    if v['value'] not in (None, ''): campos[v['entity_id']][cfs.get(v['field_id'], v['field_id'])] = v['value']
resp = collections.defaultdict(dict)
for r in d['resp']:
    if r['active']: resp[r['deal_id']][r['role']] = r['user_name']
acts_deal = collections.defaultdict(list)
for a in d['acts']: acts_deal[a['deal_id']].append(a)
acts_contact = collections.defaultdict(list)
for a in d['acts']: acts_contact[a['contact_id']].append(a)
convs_contact = collections.defaultdict(list); convs_tel = collections.defaultdict(list)
for c in d['convs']:
    c['agg'] = d['msg_agg'].get(c['id'], {})
    convs_contact[c['contact_id']].append(c); convs_tel[re.sub(r'\D', '', c['telefone'] or '')].append(c)
leads_contact = collections.defaultdict(list)
for l in d['lead_inbox']: leads_contact[l['contact_id']].append(l)

def dt(s): return s[:10] if s else ''
def dth(s): return (s[:16].replace('T', ' ')) if s else ''
def dias(a, b=None):
    if not a: return ''
    t0 = datetime.datetime.fromisoformat(a[:19]); t1 = datetime.datetime.fromisoformat(b[:19]) if b else datetime.datetime.utcnow()
    return (t1 - t0).days
def tel(c): return re.sub(r'\D', '', (c or {}).get('phone') or '')
def notas(n):
    o = {}
    for m in re.finditer(r'(Nicho|Faturamento|Marketplaces|Equipe)\s*:\s*([^|]+)', n or ''): o[m.group(1)] = m.group(2).strip()
    return o

CF_ORDEM = ['Nicho em que atua', 'Faturamento mensal?', 'Já vende nos marketplaces? Se sim, quais?', 'Marketplace escolhido', 'Quantos funcionários tem na empresa?', 'Link da loja', 'Origem do lead', 'DOR', 'Objetivos', 'Produto Ideal', 'Justificativa do Produto', 'Objeção', 'Status Confirmação da reunião', 'Próximos passos', 'Prazo do contrato', 'Forma de pagamento', 'Validade Proposta', 'Link da proposta', 'Resultado/Prova', 'Data fim do ciclo', 'Ofereceu a última caçada ?', 'Data de nascimento']
CF_ORDEM = [c for c in CF_ORDEM if c in cfs.values()] + [c for c in cfs.values() if c not in CF_ORDEM]

# ---------- NEGÓCIOS ----------
neg_cols = ['ID', 'Título', 'Contato', 'Telefone', 'E-mail', 'Organização', 'Segmento', 'Cidade', 'UF', 'Instagram', 'Funil', 'Etapa', 'Status', 'Valor (R$)', 'Responsável', 'SDR', 'Closer', 'Origem', 'Motivo da perda', 'Tipo de perda', 'Motivo IPC', 'Obs. da perda', 'Criado em', 'Atualizado em', 'Ganho em', 'Dias desde criação', 'Mês de criação', 'Tags'] + CF_ORDEM + ['1ª reunião', 'Última reunião', 'Status última reunião', 'Closer da reunião', 'Resultado da reunião', 'Nº reuniões', 'Nº ligações', 'Nº tarefas', 'Nº follow-ups', 'WhatsApp: status', 'WhatsApp: msgs recebidas', 'WhatsApp: msgs enviadas', 'WhatsApp: áudios', 'WhatsApp: última msg do lead', 'WhatsApp: última msg nossa', 'Caixa: entrou em', 'Caixa: fonte', 'Caixa: status', 'Caixa: resgates', 'Notas']
neg = []
for x in d['deals']:
    c = contatos.get(x['contact_id'], {}); o = orgs.get(x['organization_id'] or c.get('organization_id'), {})
    st = stages.get(x['stage_id'], {}); f = funis.get(st.get('funnel_id'), {})
    cf = campos.get(x['id'], {})
    reun = sorted([a for a in acts_deal[x['id']] if a['type'] == 'meeting'], key=lambda a: a['date_time'] or '')
    if not reun and x['contact_id']: reun = sorted([a for a in acts_contact[x['contact_id']] if a['type'] == 'meeting'], key=lambda a: a['date_time'] or '')
    ult = reun[-1] if reun else {}
    acts = acts_deal[x['id']]
    cv = sorted(convs_contact.get(x['contact_id'], []) or convs_tel.get(tel(c), []), key=lambda z: z['ultima_mensagem_em'] or '')
    cvu = cv[-1] if cv else {}; ag = cvu.get('agg', {})
    li = sorted(leads_contact.get(x['contact_id'], []), key=lambda z: z['created_at'])
    l0 = li[0] if li else {}
    row = [x['id'], x['title'], c.get('name', ''), tel(c), c.get('email', ''), o.get('name', ''), o.get('segment', '') or cf.get('Nicho em que atua', ''), o.get('address_city', '') or c.get('address_city', ''), o.get('address_state', '') or c.get('address_state', ''), o.get('instagram', ''), f.get('name', ''), st.get('name', ''), x['status'], x['value'] or 0, x['responsible'] or '', resp[x['id']].get('sdr', ''), resp[x['id']].get('closer', ''), origens.get(x['origin_id'], {}).get('name', ''), loss.get(x['loss_reason_id'], {}).get('name', ''), x['loss_type'] or '', ipc.get(x['ipc_reason_id'], {}).get('name', ''), x['loss_notes'] or '', dt(x['created_at']), dt(x['updated_at']), dt(x['won_at']), dias(x['created_at']), (x['created_at'] or '')[:7], ', '.join(x['tags'] or []) if isinstance(x['tags'], list) else (x['tags'] or '')]
    row += [cf.get(k, '') for k in CF_ORDEM]
    row += [dth(reun[0]['date_time']) if reun else '', dth(ult.get('date_time')), ult.get('status', ''), ult.get('responsible', ''), outcomes.get(ult.get('meeting_outcome_id'), {}).get('name', '') or (ult.get('result') or ''), len(reun), sum(1 for a in acts if a['type'] == 'call'), sum(1 for a in acts if a['type'] == 'task'), sum(1 for a in acts if a['type'] == 'follow_up'), cvu.get('status', ''), ag.get('entrada', ''), ag.get('saida', ''), ag.get('audios', ''), dth(ag.get('ultima_entrada')), dth(ag.get('ultima_saida')), dth(l0.get('created_at')), l0.get('source', ''), l0.get('status', ''), l0.get('rescue_count', ''), x['notes'] or '']
    neg.append(row)

# ---------- outras abas ----------
con_cols = ['ID', 'Nome', 'Telefone', 'E-mail', 'Organização', 'Segmento', 'Origem', 'Canal', 'Cidade', 'UF', 'Nº negócios', 'Status do último negócio', 'Criado em']
deals_contact = collections.defaultdict(list)
for x in d['deals']: deals_contact[x['contact_id']].append(x)
con = []
for c in d['contacts']:
    o = orgs.get(c['organization_id'], {}); ds = sorted(deals_contact.get(c['id'], []), key=lambda z: z['created_at'])
    con.append([c['id'], c['name'], tel(c), c['email'] or '', o.get('name', ''), o.get('segment', ''), c['origin'] or '', c['channel'] or '', c.get('address_city') or '', c.get('address_state') or '', len(ds), ds[-1]['status'] if ds else '', dt(c['created_at'])])
org_cols = ['ID', 'Nome', 'CNPJ', 'Segmento', 'Site', 'Instagram', 'Funcionários', 'Faturamento estimado', 'Cidade', 'UF', 'Nº negócios', 'Criado em']
deals_org = collections.Counter(x['organization_id'] for x in d['deals'])
org = [[o['id'], o['name'], o.get('cnpj') or '', o.get('segment') or '', o.get('website') or '', o.get('instagram') or '', o.get('employee_count') or '', o.get('estimated_revenue') or '', o.get('address_city') or '', o.get('address_state') or '', deals_org.get(o['id'], 0), dt(o['created_at'])] for o in d['orgs']]
reu_cols = ['ID', 'Data/hora', 'Título', 'Closer', 'Status', 'Resultado', 'Negócio', 'Etapa do negócio', 'Status do negócio', 'Contato', 'Telefone', 'Criada em', 'Notas']
deals_by = by(d['deals'])
reu = []
for a in sorted([a for a in d['acts'] if a['type'] == 'meeting'], key=lambda a: a['date_time'] or ''):
    x = deals_by.get(a['deal_id'], {}); c = contatos.get(a['contact_id'] or x.get('contact_id'), {})
    reu.append([a['id'], dth(a['date_time']), a['title'], a['responsible'] or '', a['status'] or '', outcomes.get(a['meeting_outcome_id'], {}).get('name', '') or (a['result'] or ''), x.get('title', ''), stages.get(x.get('stage_id'), {}).get('name', ''), x.get('status', ''), c.get('name', ''), tel(c), dt(a['created_at']), a['notes'] or ''])
cx_cols = ['ID', 'Entrou em', 'Título', 'Contato', 'Telefone', 'Organização', 'Responsável', 'Origem', 'Fonte', 'Status', 'Convertido em', 'Negócio convertido', 'Resgates', 'Nicho', 'Faturamento', 'Marketplaces', 'Equipe', 'Mês']
cx = []
for l in d['lead_inbox']:
    c = contatos.get(l['contact_id'], {}); o = orgs.get(l['organization_id'], {}); n = notas(l['notes'])
    cx.append([l['id'], dth(l['created_at']), l['title'], c.get('name', ''), tel(c), o.get('name', ''), l['responsible'] or '', origens.get(l['origin_id'], {}).get('name', ''), l['source'] or '', l['status'], dt(l['converted_at']), deals_by.get(l['converted_deal_id'], {}).get('title', ''), l['rescue_count'] or 0, n.get('Nicho', ''), n.get('Faturamento', ''), n.get('Marketplaces', ''), n.get('Equipe', ''), (l['created_at'] or '')[:7]])
cv_cols = ['ID', 'Telefone', 'Nome', 'Contato (CRM)', 'Status', 'Criada em', 'Última mensagem', 'Msgs recebidas', 'Msgs enviadas', 'Áudios', 'Última do lead', 'Última nossa', 'Negócio', 'Etapa']
cv = []
for c in d['convs']:
    ag = c['agg']; ct = contatos.get(c['contact_id'], {}); ds = sorted(deals_contact.get(c['contact_id'], []), key=lambda z: z['updated_at'] or '')
    x = ds[-1] if ds else {}
    cv.append([c['id'], c['telefone'], c['nome_contato'] or '', ct.get('name', ''), c['status'], dth(c['created_at']), dth(c['ultima_mensagem_em']), ag.get('entrada', 0), ag.get('saida', 0), ag.get('audios', 0), dth(ag.get('ultima_entrada')), dth(ag.get('ultima_saida')), x.get('title', ''), stages.get(x.get('stage_id'), {}).get('name', '')])
dic = [['Tipo', 'Nome', 'Detalhe', 'ID']]
for f in d['funnels']: dic.append(['Funil', f['name'], '', f['id']])
for s in sorted(d['stages'], key=lambda s: (s['funnel_id'], s.get('order') or 0)): dic.append(['Etapa', s['name'], funis.get(s['funnel_id'], {}).get('name', ''), s['id']])
for o in d['origins']: dic.append(['Origem', o['name'], '', o['id']])
for l in d['loss']: dic.append(['Motivo de perda', l['name'], '', l['id']])
for i in d['ipc']: dic.append(['Motivo IPC', i['name'], '', i['id']])
for o in d['outcomes']: dic.append(['Resultado de reunião', o['name'], '', o['id']])
for c in d['cfs']: dic.append(['Campo personalizado', c['name'], c['field_type'] + (': ' + ', '.join(c['options']) if c.get('options') else ''), c['id']])
for u in d['users']: dic.append(['Usuário', u['name'], f"{u['role']}{' / ' + u['role2'] if u.get('role2') else ''}{'' if u['active'] else ' (inativo)'}", u['id']])

# ---------- RESUMO (fórmulas) ----------
def col(n):  # 1-based → letra
    s = ''
    while n: n, r = divmod(n - 1, 26); s = chr(65 + r) + s
    return s
C = {n: col(i + 1) for i, n in enumerate(neg_cols)}
N = len(neg) + 1
resumo = [['BASE CRM PLACE2U', f'exportado em {datetime.date.today():%d/%m/%Y}', '', ''], ['', '', '', ''],
          ['Totais', '', '', ''], ['Negócios', f'=COUNTA(NEGÓCIOS!A2:A{N})', 'Contatos', f'=COUNTA(CONTATOS!A2:A{len(con)+1})'],
          ['Ganhos', f'=COUNTIF(NEGÓCIOS!{C["Status"]}2:{C["Status"]}{N},"won")', 'Perdidos', f'=COUNTIF(NEGÓCIOS!{C["Status"]}2:{C["Status"]}{N},"lost")'],
          ['Abertos', f'=COUNTIF(NEGÓCIOS!{C["Status"]}2:{C["Status"]}{N},"open")', 'Taxa de ganho (fechados)', f'=IFERROR(B5/(B5+D5),0)'],
          ['Receita ganha (R$)', f'=SUMIF(NEGÓCIOS!{C["Status"]}2:{C["Status"]}{N},"won",NEGÓCIOS!{C["Valor (R$)"]}2:{C["Valor (R$)"]}{N})', 'Ticket médio ganho', f'=IFERROR(B7/B5,0)'],
          ['Reuniões (total)', f'=COUNTA(REUNIÕES!A2:A{len(reu)+1})', 'Leads na Caixa', f'=COUNTA(\'CAIXA DE LEADS\'!A2:A{len(cx)+1})'],
          ['', '', '', ''], ['Por etapa', 'Negócios', 'Abertos', 'Ganhos']]
for s in sorted(d['stages'], key=lambda s: (funis.get(s['funnel_id'], {}).get('name', ''), s.get('order') or 0)):
    nm = s['name']; resumo.append([f"{funis.get(s['funnel_id'], {}).get('name', '')} · {nm}", f'=COUNTIF(NEGÓCIOS!{C["Etapa"]}2:{C["Etapa"]}{N},A{len(resumo)+1}&"")'.replace(f'A{len(resumo)+1}&""', f'"{nm}"'), f'=COUNTIFS(NEGÓCIOS!{C["Etapa"]}2:{C["Etapa"]}{N},"{nm}",NEGÓCIOS!{C["Status"]}2:{C["Status"]}{N},"open")', f'=COUNTIFS(NEGÓCIOS!{C["Etapa"]}2:{C["Etapa"]}{N},"{nm}",NEGÓCIOS!{C["Status"]}2:{C["Status"]}{N},"won")'])
resumo += [['', '', '', ''], ['Por origem', 'Negócios', 'Ganhos', 'Taxa']]
for o in d['origins']:
    nm = o['name']; r = len(resumo) + 1
    resumo.append([nm, f'=COUNTIF(NEGÓCIOS!{C["Origem"]}2:{C["Origem"]}{N},"{nm}")', f'=COUNTIFS(NEGÓCIOS!{C["Origem"]}2:{C["Origem"]}{N},"{nm}",NEGÓCIOS!{C["Status"]}2:{C["Status"]}{N},"won")', f'=IFERROR(C{r}/B{r},0)'])
resumo += [['', '', '', ''], ['Por motivo de perda', 'Perdidos', '', '']]
for l in d['loss']: resumo.append([l['name'], f'=COUNTIF(NEGÓCIOS!{C["Motivo da perda"]}2:{C["Motivo da perda"]}{N},"{l["name"]}")', '', ''])
resumo += [['', '', '', ''], ['Por faturamento declarado', 'Negócios', 'Ganhos', 'Taxa']]
for fx in ['Até R$ 7.000', 'R$ 7 Mil a R$40 Mil', 'R$ 40 Mil a R$ 100 Mil', 'R$100 Mil a R$300 Mil', 'R$300 Mil a R$1 Milhão', 'Acima de R$ 1 Milhão']:
    r = len(resumo) + 1; cfc = C['Faturamento mensal?']
    resumo.append([fx, f'=COUNTIF(NEGÓCIOS!{cfc}2:{cfc}{N},"{fx}")', f'=COUNTIFS(NEGÓCIOS!{cfc}2:{cfc}{N},"{fx}",NEGÓCIOS!{C["Status"]}2:{C["Status"]}{N},"won")', f'=IFERROR(C{r}/B{r},0)'])
resumo += [['', '', '', ''], ['Por mês de criação', 'Negócios', 'Ganhos', 'Reuniões']]
meses = sorted({(x['created_at'] or '')[:7] for x in d['deals'] if x['created_at']})[-12:]
for m in meses:
    resumo.append([m, f'=COUNTIF(NEGÓCIOS!{C["Mês de criação"]}2:{C["Mês de criação"]}{N},"{m}")', f'=COUNTIFS(NEGÓCIOS!{C["Mês de criação"]}2:{C["Mês de criação"]}{N},"{m}",NEGÓCIOS!{C["Status"]}2:{C["Status"]}{N},"won")', f'=COUNTIF(REUNIÕES!B2:B{len(reu)+1},"{m}*")'])

# ---------- escrever xlsx + tsv ----------
wb = Workbook(); ws = wb.active; ws.title = 'RESUMO'
for r in resumo: ws.append(r)
ws['A1'].font = Font(bold=True, size=14)
abas = [('NEGÓCIOS', neg_cols, neg), ('REUNIÕES', reu_cols, reu), ('CAIXA DE LEADS', cx_cols, cx), ('CONTATOS', con_cols, con), ('ORGANIZAÇÕES', org_cols, org), ('CONVERSAS', cv_cols, cv), ('DICIONÁRIO', dic[0], dic[1:])]
for nome, cols, rows in abas:
    w = wb.create_sheet(nome); w.append(cols)
    for c in w[1]: c.font = Font(bold=True, color='FFFFFF'); c.fill = PatternFill('solid', fgColor='1A1613')
    w.freeze_panes = 'A2'
    for r in rows: w.append([('' if v is None else v) for v in r])
    with open(f'tsv/{nome}.tsv', 'w', encoding='utf-8', newline='') as f:
        wr = csv.writer(f, delimiter='\t', quoting=csv.QUOTE_MINIMAL, lineterminator='\n')
        for r in rows: wr.writerow([str(v).replace('\t', ' ').replace('\r', ' ').replace('\n', ' / ') if v is not None else '' for v in r])
    print(f'{nome}: {len(rows)} linhas × {len(cols)} colunas')
wb.save('base-crm.xlsx'); print('base-crm.xlsx salvo')
# esqueleto leve (só cabeçalhos + RESUMO + DICIONÁRIO) para subir ao Drive e converter em Sheets
wb2 = Workbook(); ws2 = wb2.active; ws2.title = 'RESUMO'
for r in resumo: ws2.append(r)
for nome, cols, rows in abas:
    w = wb2.create_sheet(nome); w.append(cols); w.freeze_panes = 'A2'
    if nome == 'DICIONÁRIO':
        for r in rows: w.append(r)
wb2.save('base-crm-esqueleto.xlsx'); print('esqueleto salvo')
