# Monta a base de CASES (xlsx Vitórias do Time + Discord #vitorias) e correlaciona com o nicho
# de cada lead da Página1 (Processo Copy SDR). Saídas: cases.tsv (aba CASES), leads-W.tsv (W2:AC194),
# t-formulas.tsv (T3:T194). Rodar: python3 montar-cases.py Página1.csv
import json, re, csv, sys, unicodedata, io, os
HERE = os.path.dirname(os.path.abspath(__file__))
def guard(v):
    v=str(v).replace('\t',' ').replace('\n',' ')
    return ("'"+v) if v[:1] in '+=-' else v  # Sheets trataria +1 ano / =x como fórmula
def norm(s): return unicodedata.normalize('NFKD', str(s or '')).encode('ascii','ignore').decode().lower()

CATS = [  # ordem importa: primeira que casar vence
 ('Pet', ['pet','cachorro','gato','racao','tapete higi']),
 ('Sexshop', ['sex']),
 ('Brinquedos & Infantil', ['brinqued','infantil','bebe','escolar','livro','jogos']),
 ('Moda & Acessórios', ['moda','roupa','vestu','confec','camiset','jeans','fitness','plus size','intima','bikini','biquini','praia','pijama','lingerie','fantasia','uniforme','bolsa','calcad','sapato','tenis','meia','acessorios femin','bijuter','semijoia','oculos','estamp','textil','malha']),
 ('Beleza & Cosméticos', ['cosm','beleza','capilar','perfum','maquiagem','estetic','barba']),
 ('Saúde & Suplementos', ['suplement','encapsul','vitamin','hospital','farm','cirurg','saude','fisiot','ortop']),
 ('Automotivo', ['auto','peca','pecas','motosserra','rocadeira','moto','caminhao','pneu','bike','bicicleta','som ']),
 ('Ferramentas, Construção & Elétrica', ['ferrament','eletric','construc','tinta','impermeab','concertina','solda','maquina','equipament','industrial','fertiliz','agro','jardim']),
 ('Eletrônicos & Informática', ['eletron','eletôn','smartwatch','celular','cartucho','informat','gamer','tecnolog','3d']),
 ('Alimentos & Bebidas', ['aliment','cafe','tempero','molho','doce','bala','pimenta','cha','bebida','food']),
 ('Limpeza & Embalagens', ['limpeza','higien','descart','embalag','papelao']),
 ('Casa, Decoração & Utilidades', ['cama','mesa','banho','toalha','utilidad','cozinha','churrasc','decora','vaso','movel','moveis','casa','papel de parede','organiza','ilumina','lumin','persiana','cortina','tapete']),
 ('MDF, Artesanato & Personalizados', ['mdf','acril','personaliz','convite','artesan','laser','papelaria','quadro','festa','aviament','armarinho','costura']),
]
def cat(nicho):
    n = norm(nicho)
    for name, keys in CATS:
        if any(k in n for k in keys): return name
    return 'Multinicho / Outros'

# ---- base de cases ----
cases = []
for w in json.load(open(os.path.join(HERE,'discord-wins.json'))):
    cases.append(dict(fonte='Discord #vitorias', data=w['data'], **{k: w[k] for k in ('cliente','nicho','canal','tempo','conquista','produto')}))
for w in json.load(open(os.path.join(HERE,'vitorias.json'))):
    cases.append(dict(fonte='Planilha Vitórias do Time', data='', cliente=w['cliente'] or '', nicho=w['nicho'] or '', canal=w['canal'] or '', tempo=w['tempo'] or '', conquista=w['conquista'] or '', produto=w['produto'] or ''))
seen, base = set(), []
for c in cases:
    c['conquista'] = re.sub(r'\s+', ' ', c['conquista']).strip()
    c['cliente'] = c['cliente'].strip()
    if c['cliente'].upper() == 'GRAVADO' or not c['conquista']: continue
    key = (norm(c['cliente']), norm(c['conquista'])[:40])
    if key in seen: continue
    seen.add(key)
    c['categoria'] = cat(c['nicho'])
    t = norm(c['conquista'])
    c['forca'] = (2 if re.search(r'r\$|\d+\s*k\b|\d+\s*%|\d+x', t) else 0) + (1 if 'zero' in t else 0) + (1 if re.search(r'dobr|tripl|record|recorde|hist', t) else 0)
    c['ok'] = c['forca'] >= 2 and 'feedback' not in t and 'elogio' not in t
    base.append(c)
base.sort(key=lambda c: (c['data'] or '0000'), reverse=True)

def resumo(conq):
    # frase com mais sinal de resultado (R$, k, %, x, zero); empate → a primeira
    frases = [f.strip() for f in re.split(r'(?<=[.!])\s', conq.strip()) if f.strip()]
    def sc(f): t = norm(f); return len(re.findall(r'r\$|\d+\s*k\b|\d+\s*%|\d+x|zero|dobr|record', t))
    s = max(reversed(frases), key=sc) if frases else conq  # empate → última frase (resultado costuma vir no fim)
    s = re.split(r'\s(?:Estratégia|Estrategia)\s*>', s)[0].strip().rstrip('.!,;: ')
    if len(s) > 180: s = s[:177].rsplit(' ', 1)[0] + '…'
    return s[0].lower() + s[1:] if s and s[1:2].islower() else s
def main():
    # ---- leads ----
    rows = list(csv.reader(open(sys.argv[1], encoding='utf-8')))
    hdr = ['Categoria (nicho)','Case escolhido','Nicho do case','Canal do case','Tempo de parceria','Conquista do case','Mensagem com case (toque 3)']
    out = ['\t'.join(hdr)]; tform = []
    used = {}
    for i in range(2, len(rows)):
        r = rows[i]; rnum = i + 1
        nicho, vende, nome, empresa = (r[5] if len(r) > 5 else ''), norm(r[6] if len(r) > 6 else ''), (r[2] if len(r) > 2 else '').strip(), (r[4] if len(r) > 4 else '').strip()
        c = cat(nicho)
        pool = [x for x in base if x['categoria'] == c and x['ok']] or [x for x in base if x['categoria'] == c] or [x for x in base if x['ok']]
        if not pool: out.append('\t'.join([c] + [''] * 6)); continue
        # canal do lead (Shopee / Mercado Livre / Amazon) puxa cases do mesmo canal; quem ainda não vende puxa cases "do zero"
        canal = 'shopee' if 'shopee' in vende else 'mercado' if 'mercado' in vende or ' ml' in vende else 'amazon' if 'amazon' in vende else ''
        def score(x):
            s = x['forca']
            if canal and canal in norm(x['canal']): s += 2
            if 'ainda' in vende or 'nao' in vende[:4]:
                if 'zero' in norm(x['conquista']): s += 2
            return s
        pool = sorted(pool, key=score, reverse=True)[:4]
        k = used.get(c, 0); used[c] = k + 1
        x = pool[k % len(pool)]  # ponytail: rodízio simples para não repetir o mesmo case em todos os leads da categoria
        pnome = nome.split()[0].capitalize() if nome else 'Olá'
        tempo = (' há ' + x['tempo'].strip()) if re.search(r'm[eê]s|ano|dia|semana', norm(x['tempo'])) and not norm(x['tempo']).startswith(('indo','inic','menos')) else ''
        canal_txt = (' no ' + x['canal'].strip()) if x['canal'] else ''
        msg = (f"{pnome}, uma história rápida: a {x['cliente']} ({x['nicho'].strip() or x['categoria']}) está com a gente{tempo}{canal_txt} — "
               f"{resumo(x['conquista'])}. Vi que a {empresa or 'sua loja'} trabalha com {nicho.strip() or 'um nicho parecido'}; dá pra fazer um caminho parecido. "
               f"Topa 15 min pra eu te mostrar o que fizemos com eles?")
        out.append('\t'.join(guard(v) for v in [c, x['cliente'], x['nicho'], x['canal'], x['tempo'], x['conquista'][:300], msg]))
        tform.append(f'=IF(Q{rnum}="fim";"";IF(AND(Q{rnum}=3;AC{rnum}<>"");AC{rnum};SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(VLOOKUP(Q{rnum};CADÊNCIAS!$A$4:$E$8;5;0);"{{nome}}";TRIM(LEFT(TRIM(C{rnum});FIND(" ";TRIM(C{rnum})&" ")-1)));"{{empresa}}";TRIM(E{rnum}));"{{nicho}}";TRIM(F{rnum}));"{{sdr}}";IF(N{rnum}="";"a equipe";LEFT(TRIM(N{rnum});FIND(" ";TRIM(N{rnum})&" ")-1)))))')
    open('leads-W.tsv','w',encoding='utf-8').write('\n'.join(out))
    open('t-formulas.tsv','w',encoding='utf-8').write('\n'.join(tform))
    ch = ['Data','Cliente','Categoria','Nicho','Canal','Tempo de parceria','Conquista','Produto','Fonte','Forte?']
    lines = ['\t'.join(ch)] + ['\t'.join(guard(v) for v in [c['data'],c['cliente'],c['categoria'],c['nicho'],c['canal'],c['tempo'],c['conquista'],c['produto'],c['fonte'],'sim' if c['ok'] else '']) for c in base]
    open('cases.tsv','w',encoding='utf-8').write('\n'.join(lines))
    import collections
    print('cases', len(base), 'fortes', sum(c['ok'] for c in base)); print(collections.Counter(c['categoria'] for c in base).most_common())
    print('leads', len(out)-1); print(collections.Counter(l.split('\t')[0] for l in out[1:]).most_common())
    for l in out[1:6]+out[14:17]: print('>>', l.split('\t')[-1][:330])

if __name__ == '__main__': main()