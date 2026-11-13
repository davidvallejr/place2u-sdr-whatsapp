# Monta a planilha "Recuperação por Preço — Black Friday" a partir dos negócios perdidos do CRM
# (crm-perdidos-preco.json, exportado pelo REST do CRM Lovable) + base de cases (../cases).
# Saída: recuperacao-preco-bf.xlsx (sobe no Drive e vira Google Sheets). Rodar: python3 montar-bf.py
import json, re, sys, os, statistics as st, collections as C, datetime as dt, unicodedata
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.utils import get_column_letter as L
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'cases'))
mc = __import__('montar-cases')  # base de cases, cat(), resumo(), norm()

d = json.load(open(os.path.join(HERE, 'crm-perdidos-preco.json'), encoding='utf-8'))
lr = {x['id']: x['name'] for x in d['lr']}
cf = {x['id']: x['name'] for x in d['cfs']}
stg = {x['id']: x for x in d['stages']}; fun = {x['id']: x['name'] for x in d['funnels']}
ori = {x['id']: x['name'] for x in d['origins']}
con = {x['id']: x for x in d['contacts']}; org = {x['id']: x for x in d['orgs']}
cfv = C.defaultdict(dict)
for v in d['cfv'] + d['wcf']: cfv[v['entity_id']][cf.get(v['field_id'], '?')] = v['value']

FAIXAS = ['1. Até 7k', '2. 7–40k', '3. 40–100k', '4. 100–300k', '5. 300k+', 'sem info']
def faixa(s):
    s = mc.norm(s).replace(' ', '')
    if not s: return 'sem info'
    if '7.000' in s or 'ater$7' in s: return '1. Até 7k'
    if '7mil' in s or 'r$7' in s: return '2. 7–40k'
    if '40mil' in s: return '3. 40–100k'
    if '100mil' in s: return '4. 100–300k'
    if '300mil' in s or 'milh' in s: return '5. 300k+'
    return 'sem info'
def motivo(x): return re.sub(r'^❌ PERDA: ', '', lr.get(x['loss_reason_id'], '')).strip()
def prazo(s):
    m = re.match(r'(\d+)', s or ''); return int(m.group(1)) if m else None
def vende(s):
    n = mc.norm(s)
    if not n: return ''
    return 'ainda não vende' if ('ainda nao' in n or n in ('nao', 'não')) else s.strip()
def fone(t):
    dg = re.sub(r'\D', '', t or '').lstrip('0')
    if dg.startswith('55') and len(dg) >= 12: return dg
    return '55' + dg if 10 <= len(dg) <= 11 else dg
def recorte(mot, fx, val, vd):
    if 'concorr' in mot: return 'R5 Migração'
    if 'valor' in mot or 'Objeção' in mot: return 'R6 Prova'
    if fx == '1. Até 7k' or vd == 'ainda não vende': return 'R1 Entrada'
    if fx == '2. 7–40k': return 'R2 Ajuste de ticket'
    if fx == '3. 40–100k': return 'R3 Parcelamento'
    if fx in ('4. 100–300k', '5. 300k+'): return 'R4 Modelo'
    return 'R1 Entrada' if (val or 0) < 4000 else 'R2 Ajuste de ticket' if (val or 0) < 8000 else 'R3 Parcelamento'

# ---- estatísticas por faixa (perdidos × ganhos) ----
def q(a, p): a = sorted(a); return a[int(len(a) * p)] if a else 0
lost_v = C.defaultdict(list); won_v = C.defaultdict(list); lost_n = C.Counter()
for x in d['deals']:
    f = faixa(cfv[x['id']].get('Faturamento mensal?')); lost_n[f] += 1
    if x['value']: lost_v[f].append(x['value'])
for x in d['won']:
    f = faixa(cfv[x['id']].get('Faturamento mensal?'))
    if x['value']: won_v[f].append(x['value'])
PRECO_BF = {'1. Até 7k': 2500, '2. 7–40k': 4800, '3. 40–100k': 5000, '4. 100–300k': 5500, '5. 300k+': 7000, 'sem info': 4000}
LEITURA = {
 '1. Até 7k': 'Proposta ≈ 70% do faturamento mensal: ticket de entrada ou não fecha',
 '2. 7–40k': 'Perde a R$ 7.250 e ganha a R$ 4.700: é ajuste de ticket, não de produto',
 '3. 40–100k': 'Cabe no bolso, falta parcelar (ganhos fecham a R$ 5.000, 60% no cartão)',
 '4. 100–300k': 'Proposta 8k+ vs aceito 5k: oferecer fixo menor + variável',
 '5. 300k+': 'Proposta 16k vs aceito 7k: modelo de performance, não desconto',
 'sem info': 'Sem faturamento no CRM — usar o valor proposto como régua'}

# ---- cases por categoria ----
ok_cases = [c for c in mc.base if c['ok']]
used = C.Counter()
def escolher_case(categoria):
    cand = [c for c in ok_cases if c['categoria'] == categoria] or [c for c in ok_cases if c['categoria'] == 'Multinicho / Outros'] or ok_cases
    c = min(cand, key=lambda c: (used[c['cliente']], -(int((c['data'] or '0000-00-00')[:4] + (c['data'] or '0000-00-00')[5:7] + (c['data'] or '0000-00-00')[8:10] or 0))))
    used[c['cliente']] += 1; return c

# ---- linhas de LEADS ----
H = ['ID CRM', 'Nome', 'Empresa', 'Telefone (wa)', 'E-mail', 'Nicho', 'Categoria (nicho)', 'Faturamento (faixa)', 'Já vende em',
     'Produto proposto', 'Valor proposto (R$)', 'Prazo (meses)', 'Forma pgto', 'Motivo da perda', 'Observação da perda', 'Objeção',
     'Última atualização', 'Closer', 'Funil', 'Origem', 'Link CRM', 'Recorte', 'Ticket aceito na faixa (R$)', 'Preço BF (R$)',
     'Desconto vs proposta', 'Parcelas (n)', 'Oferta BF', 'Case escolhido', 'Conquista do case', 'Frase do case (toque 2)',
     'Toques feitos', 'Próximo toque', 'Data próximo envio', 'Gatilho', 'Mensagem pronta', 'Link wa.me',
     'Data toque 1', 'Data toque 2', 'Data toque 3', 'Resultado', 'Observações']
leads = []
for x in sorted(d['deals'], key=lambda x: x['updated_at'], reverse=True):
    c = con.get(x['contact_id'], {}); o = org.get(x['organization_id'], {}); v = cfv[x['id']]
    nicho = (v.get('Nicho em que atua') or o.get('segment') or '').strip()
    fx = faixa(v.get('Faturamento mensal?')); vd = vende(v.get('Já vende nos marketplaces? Se sim, quais?') or v.get('Marketplace escolhido'))
    mot = motivo(x); cat = mc.cat(nicho); case = escolher_case(cat)
    frase = f"a {case['cliente']} ({case['nicho'].strip() or case['categoria']}) está com a gente{' há ' + case['tempo'].strip() if case['tempo'].strip() else ''} — {mc.resumo(case['conquista'])}"
    leads.append([x['id'], (c.get('name') or x['title'] or '').strip(), (o.get('name') or '').strip(), fone(c.get('phone')), (c.get('email') or '').strip(),
                  nicho, cat, fx, vd, (v.get('Produto Ideal') or '').strip(), x['value'] or None, prazo(v.get('Prazo do contrato')), (v.get('Forma de pagamento') or '').strip(),
                  mot, re.sub(r'\s+', ' ', x['loss_notes'] or '').strip(), (v.get('Objeção') or '').strip(),
                  dt.datetime.fromisoformat(x['updated_at'][:19]).date(), (x['responsible'] or '').strip(), fun.get(stg.get(x['stage_id'], {}).get('funnel_id'), ''),
                  ori.get(x['origin_id'], ''), f"https://crm.place2u.com.br/deal/{x['id']}", recorte(mot, fx, x['value'], vd),
                  None, None, None, None, None, case['cliente'], mc.resumo(case['conquista']), frase])

wb = Workbook()
B = Font(bold=True); FILL = PatternFill('solid', fgColor='FFE8D9'); TIT = Font(bold=True, size=14, color='B34100')
def header(ws, row, vals, fill=True):
    for i, v in enumerate(vals, 1):
        cell = ws.cell(row=row, column=i, value=v); cell.font = B; cell.alignment = Alignment(wrap_text=True, vertical='top')
        if fill: cell.fill = FILL
def widths(ws, w):
    for i, x in enumerate(w, 1): ws.column_dimensions[L(i)].width = x

# ---- aba LEADS ----
ws = wb.active; ws.title = 'LEADS'
header(ws, 1, H)
# dados vão por clipboard (leads-A.tsv → A2, leads-AB.tsv → AB2); o xlsx leva só cabeçalho + fórmulas da linha 2
# (depois do import: selecionar W2:AA243 e AE2:AJ243 e cmd+D). Mantém o arquivo pequeno para subir pelo Drive MCP.
def tsv(v):
    if v is None or v == '': return ''
    if isinstance(v, dt.date): return v.strftime('%d/%m/%Y')
    return mc.guard(v) if not (isinstance(v, str) and v.isdigit()) else "'" + v  # telefone/uuid numérico vira texto
open(os.path.join(HERE, 'leads-A.tsv'), 'w', encoding='utf-8').write('\n'.join('\t'.join(tsv(v) for v in row[:22]) for row in leads))
open(os.path.join(HERE, 'leads-AB.tsv'), 'w', encoding='utf-8').write('\n'.join('\t'.join(tsv(v) for v in row[27:30]) for row in leads))
for r in (2,):
    f = lambda col: f'{col}{r}'
    ws[f('W')] = f"=IFERROR(VLOOKUP(H{r},RECORTES!$A$4:$I$9,5,0),\"\")"
    P = f"IF(ISNUMBER(VLOOKUP(V{r},RECORTES!$A$14:$H$19,5,0)),VLOOKUP(V{r},RECORTES!$A$14:$H$19,5,0),VLOOKUP(H{r},RECORTES!$A$4:$I$9,9,0))"
    ws[f('X')] = f"=IFERROR(IF(AND(ISNUMBER(K{r}),K{r}>0),MIN({P},ROUND(K{r}*RECORTES!$B$11,-2)),{P}),\"\")"  # nunca acima de proposta × fator
    ws[f('Y')] = f"=IF(AND(ISNUMBER(K{r}),K{r}>0,ISNUMBER(X{r})),1-X{r}/K{r},\"\")"
    ws[f('Z')] = f"=IFERROR(VLOOKUP(V{r},RECORTES!$A$14:$H$19,6,0),3)"
    ws[f('AA')] = f"=IFERROR(VLOOKUP(V{r},RECORTES!$A$14:$H$19,4,0),\"\")"
    ws[f('AE')] = f"=COUNTA(AK{r}:AM{r})"
    ws[f('AF')] = f"=IF(AE{r}>=3,\"fim\",AE{r}+1)"
    ws[f('AG')] = f"=IF(AN{r}<>\"\",\"\",IF(AE{r}=0,TODAY(),IF(AF{r}=\"fim\",\"\",MAX(AK{r}:AM{r})+VLOOKUP(AF{r},'CADÊNCIAS'!$A$4:$C$6,3,0))))"
    ws[f('AH')] = f"=IF(AN{r}<>\"\",\"parar — \"&AN{r},IF(D{r}=\"\",\"sem telefone\",IF(AF{r}=\"fim\",\"fim\",IF(MAX(AK{r}:AM{r})=TODAY(),\"enviado hoje\",IF(AG{r}<=TODAY(),\"ENVIAR HOJE\",\"aguardar\")))))"
    nome1 = f"TRIM(LEFT(TRIM(B{r}),FIND(\" \",TRIM(B{r})&\" \")-1))"
    closer1 = f"IF(R{r}=\"\",\"nosso time\",LEFT(TRIM(R{r}),FIND(\" \",TRIM(R{r})&\" \")-1))"
    tpl = f"VLOOKUP(AF{r},'CADÊNCIAS'!$A$4:$E$6,5,0)"
    subs = [('{nome}', nome1), ('{empresa}', f"IF(C{r}=\"\",\"sua operação\",TRIM(C{r}))"), ('{closer}', closer1), ('{oferta}', f"AA{r}"),
            ('{preco_bf}', f"TEXT(X{r},\"R$ #,##0\")"), ('{parcelas}', f"Z{r}&\"× de \"&TEXT(X{r}/Z{r},\"R$ #,##0\")"),
            ('{case}', f"AD{r}"), ('{valor_proposto}', f"IF(ISNUMBER(K{r}),TEXT(K{r},\"R$ #,##0\"),\"o valor da proposta\")"), ('{nicho}', f"IF(F{r}=\"\",\"seu nicho\",F{r})")]
    expr = tpl
    for k, v in subs: expr = f"SUBSTITUTE({expr},\"{k}\",{v})"
    ws[f('AI')] = f"=IF(OR(AF{r}=\"fim\",AN{r}<>\"\"),\"\",{expr})"
    ws[f('AJ')] = f"=IF(OR(AI{r}=\"\",D{r}=\"\"),\"\",HYPERLINK(\"https://wa.me/\"&D{r}&\"?text=\"&ENCODEURL(AI{r}),\"abrir WhatsApp\"))"
    for col in ('K', 'W', 'X'): ws[f(col)].number_format = '"R$" #,##0'
    ws[f('Y')].number_format = '0%'
    for col in ('Q', 'AG', 'AK', 'AL', 'AM'): ws[f(col)].number_format = 'dd/mm/yyyy'
ws.freeze_panes = 'C2'
widths(ws, [8, 24, 24, 15, 24, 18, 22, 14, 18, 16, 12, 8, 12, 24, 40, 16, 12, 16, 10, 16, 10, 18, 12, 12, 10, 8, 36, 20, 40, 50, 8, 8, 12, 16, 60, 14, 12, 12, 12, 14, 24])
ws.auto_filter.ref = f"A1:{L(len(H))}{len(leads) + 1}"

# ---- aba RECORTES ----
ws = wb.create_sheet('RECORTES')
ws['A1'] = 'RECORTES DE PRECIFICAÇÃO — perdidos por preço × ganhos (CRM, mai–nov/2026)'; ws['A1'].font = TIT
ws['A2'] = f"{len(leads)} negócios perdidos por Orçamento / concorrência / valor / objeção × {len(d['won'])} negócios ganhos. Edite a coluna I (Preço BF) e a tabela de recortes: a aba LEADS recalcula sozinha."
header(ws, 3, ['Faixa de faturamento', 'Perdidos (n)', 'Proposta mediana (R$)', 'Ganhos (n)', 'Ticket aceito mediano (R$)', 'Aceito p25 (R$)', 'Aceito p75 (R$)', 'Gap proposta ÷ aceito', 'Preço BF por faixa (R$) — editável', 'Leitura'])
for i, f in enumerate(FAIXAS, 4):
    lv, wv = lost_v[f], won_v[f]
    ws.append([f, lost_n[f], st.median(lv) if lv else None, len(wv), st.median(wv) if wv else None, q(wv, .25), q(wv, .75), None, PRECO_BF[f], LEITURA[f]])
    ws[f'H{i}'] = f"=IFERROR(C{i}/E{i},\"\")"; ws[f'H{i}'].number_format = '0.00"×"'
    for col in 'CEFGI': ws[f'{col}{i}'].number_format = '"R$" #,##0'
    ws[f'I{i}'].fill = PatternFill('solid', fgColor='FFF4CC')
ws['A10'] = 'Fato central: em todas as faixas o ticket perdido é ~1,5× o ticket que fecha. Mediana geral: perdido R$ 5.600 × ganho R$ 4.800 (≈ R$ 1.600/mês em 3 meses). 60% dos ganhos pagam no cartão.'
ws['A10'].font = Font(italic=True)
ws['A11'] = 'Desconto mínimo sobre a proposta: Preço BF nunca passa de (valor proposto × fator da célula B11)'; ws['B11'] = 0.8
ws['A12'] = 'RECORTES DE AÇÃO (quem entra em cada um e a oferta de Black Friday) — sugestões a validar'; ws['A12'].font = B
header(ws, 13, ['Recorte', 'Regra (quem entra)', 'Leads (n)', 'Oferta BF', 'Preço BF (R$) — vazio = usa a faixa', 'Parcelas (n)', 'Bônus', 'Urgência / validade'])
REC = [
 ('R1 Entrada', 'Perdido por orçamento e fatura até R$ 7k, ou ainda não vende em marketplace', 'Plano de entrada: Consultoria de 1 mês + diagnóstico da conta (upgrade para Assessoria sem taxa)', 2500, 3, 'Diagnóstico da conta grátis', 'Válido até 27/11 (BF); só 20 vagas'),
 ('R2 Ajuste de ticket', 'Perdido por orçamento, fatura R$ 7–40k', 'Assessoria 3 meses no ticket de entrada (mesmo escopo da proposta)', None, 3, '1º mês de Ads assistido', 'Válido até 27/11; preço não reabre em dez'),
 ('R3 Parcelamento', 'Perdido por orçamento, fatura R$ 40–100k', 'Assessoria 3 meses em 12× no cartão, sem juros', None, 12, 'Pacote de imagens (IMA) para 10 anúncios', 'Válido até 27/11'),
 ('R4 Modelo', 'Perdido por orçamento, fatura R$ 100k+', 'Fixo reduzido + variável sobre o crescimento (skin in the game)', None, 6, 'Auditoria completa da conta antes de assinar', 'Proposta nova até 27/11; reunião de 20 min'),
 ('R5 Migração', 'Fechou com a concorrência', 'Condição de migração: 1º mês com 50% + auditoria do que a concorrência fez', None, 3, 'Auditoria da conta grátis', 'Válido até 30/11 (Cyber Monday)'),
 ('R6 Prova', 'Não viu valor / objeção não contornada', 'Diagnóstico gratuito + 30 dias com garantia (não gostou, não paga o 2º mês)', None, 3, 'Case do nicho + plano de 90 dias por escrito', 'Válido até 27/11'),
]
for i, r in enumerate(REC, 14):
    ws.append([r[0], r[1], None, r[2], r[3], r[4], r[5], r[6]])
    ws[f'C{i}'] = f"=COUNTIF(LEADS!$V$2:$V$1000,A{i})"
    ws[f'E{i}'].number_format = '"R$" #,##0'; ws[f'E{i}'].fill = PatternFill('solid', fgColor='FFF4CC')
ws['A21'] = 'POR MOTIVO DA PERDA'; ws['A21'].font = B
header(ws, 22, ['Motivo', 'n', 'Proposta mediana (R$)', 'Mín', 'Máx'])
bym = C.defaultdict(list)
for x in d['deals']: bym[motivo(x)].append(x['value'] or 0)
for i, (k, v) in enumerate(sorted(bym.items(), key=lambda kv: -len(kv[1])), 23):
    vv = [a for a in v if a]; ws.append([k, len(v), st.median(vv) if vv else None, min(vv) if vv else None, max(vv) if vv else None])
    for col in 'CDE': ws[f'{col}{i}'].number_format = '"R$" #,##0'
r0 = 23 + len(bym) + 1
ws[f'A{r0}'] = 'DISTRIBUIÇÃO DO TICKET (n de negócios)'; ws[f'A{r0}'].font = B
header(ws, r0 + 1, ['Faixa de valor', 'Perdidos', 'Ganhos'])
bk = lambda v: '< 3k' if v < 3000 else '3–5k' if v < 5000 else '5–8k' if v < 8000 else '8–12k' if v < 12000 else '12k+'
lb = C.Counter(bk(x['value']) for x in d['deals'] if x['value']); wbk = C.Counter(bk(x['value']) for x in d['won'] if x['value'])
for k in ['< 3k', '3–5k', '5–8k', '8–12k', '12k+']: ws.append([k, lb[k], wbk[k]])
r1 = r0 + 8
ws[f'A{r1}'] = 'OUTROS FATOS'; ws[f'A{r1}'].font = B
pg = C.Counter(cfv[x['id']].get('Forma de pagamento') for x in d['won'] if cfv[x['id']].get('Forma de pagamento'))
vd = C.Counter(vende(cfv[x['id']].get('Já vende nos marketplaces? Se sim, quais?') or cfv[x['id']].get('Marketplace escolhido')) for x in d['deals'])
mens_w = [x['value'] / prazo(cfv[x['id']].get('Prazo do contrato')) for x in d['won'] if x['value'] and prazo(cfv[x['id']].get('Prazo do contrato'))]
mens_l = [x['value'] / prazo(cfv[x['id']].get('Prazo do contrato')) for x in d['deals'] if x['value'] and prazo(cfv[x['id']].get('Prazo do contrato'))]
for t in [f"Forma de pagamento dos ganhos: {', '.join(f'{k} {v}' for k, v in pg.most_common())}",
          f"Perdidos que ainda não vendem em marketplace: {vd['ainda não vende']} de {len(leads)} (entrada, não assessoria cheia)",
          f"Ticket mensal (valor ÷ prazo): ganhos R$ {st.median(mens_w):,.0f}/mês (n={len(mens_w)}) × perdidos R$ {st.median(mens_l):,.0f}/mês (n={len(mens_l)})".replace(',', '.'),
          f"Prazo mais comum nos ganhos: 3 meses (71 de 116 com prazo). Contratos de 1 mês: 17.",
          f"Perdidos por mês (última atualização): {', '.join(f'{k} {v}' for k, v in sorted(C.Counter(x['updated_at'][:7] for x in d['deals']).items()))}"]:
    ws.append([t])
widths(ws, [22, 48, 16, 60, 20, 12, 36, 34, 22, 70])

# ---- aba ESTRATÉGIA BF ----
ws = wb.create_sheet('ESTRATÉGIA BF')
ws['A1'] = 'BLACK FRIDAY 2026 — plano para reconquistar quem perdemos por preço'; ws['A1'].font = TIT
ws['A2'] = 'Black Friday: sexta 27/11/2026. Cyber Monday: 30/11. Campanha de 13/11 a 27/11 em 3 toques pelo WhatsApp do David (+ régua de e-mail opcional). Tudo abaixo é proposta: validar oferta, preço e bônus antes do 1º envio.'
header(ws, 4, ['Recorte', 'Para quem', 'O que o dado mostra', 'Oferta BF', 'Âncora de preço (como falar)', 'Urgência', 'Bônus', 'Script do closer (ligação de 3 min)', 'Meta (hipótese)'])
EST = [
 ('R1 Entrada', 'Fatura até 7k ou ainda não vende', 'Perdemos 87 leads nessa faixa a R$ 5.000 — 70% do faturamento deles. Fechamos a R$ 2.500 quando fechamos.', 'Consultoria 1 mês + diagnóstico; upgrade p/ Assessoria sem taxa', '"Em vez dos R$ {valor_proposto}, você entra com R$ 2.500 e cresce o plano quando a conta pagar o plano."', 'Só 20 vagas de entrada até 27/11', 'Diagnóstico grátis', '1) Lembrar a conversa e o valor que travou. 2) Mostrar que o produto agora cabe no caixa. 3) Pedir o sim para o diagnóstico (compromisso pequeno).', '87 leads × 8% = 7 vendas × R$ 2.500'),
 ('R2 Ajuste de ticket', 'Fatura 7–40k, perdido por orçamento', 'Proposta mediana R$ 7.250; ganhos nessa faixa fecham a R$ 4.700. O produto está certo, o ticket não.', 'Assessoria 3 meses a R$ 4.800 (3× R$ 1.600)', '"Mesmo escopo que a {closer} te mostrou, no preço que praticamos na Black: 3× de R$ 1.600."', 'Preço de BF não reabre em dezembro', '1º mês de Ads assistido', '1) Reconhecer que o valor ficou alto. 2) Apresentar o preço BF como preço de campanha, não desconto pessoal. 3) Fechar a data de início.', '64 × 8% = 5 × R$ 4.800'),
 ('R3 Parcelamento', 'Fatura 40–100k', 'Perde a R$ 7.500, ganha a R$ 5.000; 60% dos ganhos pagam no cartão. O problema é fluxo de caixa, não preço.', 'Assessoria 3 meses em 12× sem juros', '"R$ 420 por mês no cartão enquanto a assessoria dura 3 meses — o resultado paga a parcela."', 'Parcelamento 12× só até 27/11', 'IMA: imagens para 10 anúncios', '1) Perguntar o que mudou na operação. 2) Levar direto para a parcela mensal. 3) Oferecer a auditoria como passo 1.', '43 × 8% = 3 × R$ 5.000'),
 ('R4 Modelo', 'Fatura 100k+', 'Propostas de R$ 8–21k contra ticket aceito de R$ 5–7k. Esse cliente não quer desconto, quer risco compartilhado.', 'Fixo reduzido + variável sobre crescimento', '"Fixo de R$ X e o resto só sobre o que crescer — a gente ganha quando você ganha."', 'Proposta nova fechada em 20 min de reunião até 27/11', 'Auditoria completa antes de assinar', '1) Reunião curta, não mensagem longa. 2) Mostrar a auditoria com 3 oportunidades concretas. 3) Propor o modelo variável.', '24 × 10% = 2 × R$ 7.000'),
 ('R5 Migração', 'Fechou com a concorrência', '69 leads; proposta mediana R$ 8.050. Parte já está insatisfeita ou no fim do contrato (mensalistas).', '1º mês com 50% + auditoria do que foi feito', '"Não precisa cancelar nada hoje: a gente audita o que fizeram e você compara."', 'Até 30/11 (Cyber)', 'Auditoria da conta grátis', '1) Perguntar como está com o fornecedor atual (sem falar mal). 2) Oferecer a auditoria. 3) Deixar a porta aberta para o fim do contrato.', '69 × 5% = 3 × R$ 6.000'),
 ('R6 Prova', 'Não viu valor / objeção', '31 leads; objeções "faço sozinho" e "dinheiro/caixa" dominam. Falta prova, não preço.', 'Diagnóstico + 30 dias com garantia', '"Se em 30 dias não fizer sentido, você não paga o 2º mês."', 'Até 27/11', 'Case do nicho + plano de 90 dias', '1) Levar o case do mesmo nicho. 2) Mostrar o plano de 90 dias. 3) Fechar com a garantia.', '31 × 6% = 2 × R$ 5.000'),
]
for r in EST: ws.append(list(r))
for row in ws.iter_rows(min_row=5, max_row=10):
    for c in row: c.alignment = Alignment(wrap_text=True, vertical='top')
ws['A12'] = 'CALENDÁRIO'; ws['A12'].font = B
header(ws, 13, ['Quando', 'O quê', 'Canal', 'Quem'])
for r in [('13–17/11', 'Toque 1: reabrir a conversa com a condição BF (máx. 40 msgs/dia por número → 242 leads em ~6 dias)', 'WhatsApp (David)', 'script enviar.mjs --perfil preco'),
          ('16–20/11', 'Toque 2 (D+3): case do mesmo nicho + lembrete da condição', 'WhatsApp (David)', 'script'),
          ('19–25/11', 'Toque 3 (D+6): último dia — encerra 27/11', 'WhatsApp (David)', 'script'),
          ('a cada resposta', 'Closer original liga em até 2 h (coluna Closer) e registra em Resultado', 'Telefone', 'closers'),
          ('26–27/11', 'Fechamentos; quem respondeu e não fechou recebe extensão até 30/11', 'Telefone + WhatsApp', 'closers'),
          ('30/11', 'Encerramento (Cyber Monday) — última chamada só para quem respondeu', 'WhatsApp', 'David')]:
    ws.append(list(r))
ws['A21'] = 'RÉGUA DE E-MAIL (rascunho — montar no ActiveCampaign se for usar)'; ws['A21'].font = B
header(ws, 22, ['E-mail', 'Dia', 'Assunto', 'Conteúdo'])
for r in [('E1', '13/11', 'Abrimos a Black Friday para quem já conversou com a gente', 'Carta do David: por que o preço travou, o que muda na BF, 1 CTA (responder o WhatsApp)'),
          ('E2', '19/11', 'Como a {case} saiu do zero no marketplace', 'Case do nicho do lead (campo Case escolhido) + condição do recorte'),
          ('E3', '25/11', 'Faltam 48 h: sua condição de Black Friday', 'Resumo da oferta + preço + parcelas; CTA ligar/responder'),
          ('E4', '27/11', 'Hoje encerra', 'Última chamada; quem responder até 23h59 mantém a condição até 30/11')]:
    ws.append(list(r))
widths(ws, [20, 30, 50, 40, 50, 28, 30, 60, 24])

# ---- aba CADÊNCIAS ----
ws = wb.create_sheet('CADÊNCIAS')
ws['A1'] = 'CADÊNCIA BLACK FRIDAY — 3 toques pelo WhatsApp do David'; ws['A1'].font = TIT
ws['A2'] = 'Variáveis: {nome} {empresa} {closer} {oferta} {preco_bf} {parcelas} {case} {valor_proposto} {nicho}. Edite o texto aqui; a coluna "Mensagem pronta" da aba LEADS muda sozinha.'
header(ws, 3, ['Toque', 'D+', 'Dias após o anterior', 'Objetivo', 'Template'])
for r in [(1, 0, 0, 'Reabrir a conversa com a condição BF',
           'Oi {nome}, aqui é o David, fundador da Place2u. Você conversou com {closer} sobre a {empresa} e na época o valor não fechou — normal. Abrimos uma condição de Black Friday só para quem já esteve com a gente: {oferta}, por {preco_bf} ({parcelas}). Vale até 27/11. Faz sentido retomar?'),
          (2, 3, 3, 'Prova: case do mesmo nicho',
           '{nome}, uma história rápida: {case}. Dá para fazer um caminho parecido com a {empresa} — e na condição de Black Friday ({preco_bf}) o risco fica bem menor. Quer que eu te mande o passo a passo?'),
          (3, 6, 3, 'Último dia / urgência',
           '{nome}, última chamada: a condição de Black Friday ({oferta} por {preco_bf}) encerra sexta, 27/11, e esse valor não volta em dezembro. Se quiser garantir, me responde "quero" que eu já travo sua vaga com {closer}.')]:
    ws.append(list(r))
for row in ws.iter_rows(min_row=4, max_row=6):
    for c in row: c.alignment = Alignment(wrap_text=True, vertical='top')
ws['A8'] = 'REGRAS'; ws['A8'].font = B
for t in ['Janela: seg–sex, 09h–18h. Máximo 40 mensagens por dia por número (anti-bloqueio).',
          'Respondeu (qualquer coisa) → preencher Resultado na aba LEADS (respondeu / fechou / recusou / sem whats) → cadência para.',
          'Quem responde é repassado ao Closer da linha, que liga em até 2 h.',
          'Cada envio preenche a Data do toque (colunas AK/AL/AM) — pelo script (TSV registro-*.tsv → aba REGISTRO DE AÇÕES) ou à mão.',
          'Preço BF vem da aba RECORTES (coluna I por faixa, ou coluna E do recorte). Mude lá, não na mensagem.']:
    ws.append([t])
widths(ws, [8, 6, 12, 34, 110])

# ---- aba CASES ----
ws = wb.create_sheet('CASES')
header(ws, 1, ['Data', 'Cliente', 'Categoria', 'Nicho', 'Canal', 'Tempo de parceria', 'Conquista', 'Produto', 'Fonte', 'Usável'])
open(os.path.join(HERE, 'cases.tsv'), 'w', encoding='utf-8').write('\n'.join('\t'.join(mc.guard(v) for v in [c['data'], c['cliente'], c['categoria'], c['nicho'], c['canal'], c['tempo'], c['conquista'][:400], c['produto'], c['fonte'], 'sim']) for c in ok_cases))  # colar em CASES!A2 (pbcopy)
widths(ws, [12, 24, 26, 20, 16, 14, 90, 16, 22, 8]); ws.freeze_panes = 'A2'

# ---- aba REGISTRO DE AÇÕES ----
ws = wb.create_sheet('REGISTRO DE AÇÕES')
header(ws, 1, ['Data/hora', 'Linha (LEADS)', 'Nome', 'Empresa', 'Telefone', 'Toque', 'Quem enviou', 'Mensagem', 'Status', 'Origem'])
widths(ws, [18, 10, 24, 24, 15, 8, 14, 60, 18, 10])

out = os.path.join(HERE, 'recuperacao-preco-bf.xlsx'); wb.save(out)
print(out, len(leads), 'leads;', C.Counter(l[21] for l in leads).most_common())
