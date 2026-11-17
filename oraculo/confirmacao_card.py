#!/usr/bin/env python3
"""Card da confirmação de reunião (feito por código: dados exatos, sem IA de imagem). Uso:
confirmacao_card.py saida.png "Primeiro nome" "Hoje" "14h00" "Ricardo" "pauta (a dor dele, curta)" "o que ele leva (curto)"
Pauta e ganho vazios = card direto (horário, especialista e o que trazer)."""
import sys
from PIL import Image, ImageDraw, ImageFont
out, nome, dia, hora, closer = sys.argv[1:6]
pauta = sys.argv[6] if len(sys.argv) > 6 else ''
ganho = sys.argv[7] if len(sys.argv) > 7 else ''
W, H = 1080, 1350
img = Image.new('RGB', (W, H), '#123B46'); d = ImageDraw.Draw(img)
def font(sz, bold=False):
    caminhos = (['/usr/share/fonts/opentype/inter/Inter-Bold.otf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'] if bold else []) + ['/usr/share/fonts/opentype/inter/Inter-Regular.otf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/System/Library/Fonts/Supplemental/Arial.ttf']
    for p in caminhos:
        try: return ImageFont.truetype(p, sz)
        except Exception: pass
    return ImageFont.load_default()
def centro(txt, y, f, fill):
    w = d.textlength(txt, font=f); d.text(((W - w) / 2, y), txt, font=f, fill=fill); return w
def wrap(t, f, maxw):
    linhas, cur = [], ''
    for w in t.split():
        if d.textlength((cur + ' ' + w).strip(), font=f) <= maxw: cur = (cur + ' ' + w).strip()
        else: linhas.append(cur); cur = w
    return linhas + ([cur] if cur else [])
d.rectangle([0, 0, W, 16], fill='#F56A22')
centro('SUA CONVERSA COM O ESPECIALISTA', 110, font(38, True), '#F56A22')
centro(f'{nome}, está confirmada?' if nome else 'Está confirmada?', 175, font(46), '#FFFFFF')
d.line([W / 2 - 60, 250, W / 2 + 60, 250], fill='#2E5560', width=3)
centro(dia, 300, font(72, True), '#FFFFFF')
centro(hora, 395, font(160, True), '#F56A22')
centro(f'com {closer}, especialista Place2u', 590, font(42), '#FFFFFF')
y0 = 690; blocos = []  # (texto, fonte, cor, espaço depois)
if pauta:
    blocos.append(('NA PAUTA', font(30, True), '#F56A22', 52))
    blocos += [(l, font(42, True), '#FFFFFF', 54) for l in wrap(pauta, font(42, True), W - 220)[:3]]
    blocos.append(('', font(10), '#000', 24))
if ganho:
    blocos.append(('VOCÊ SAI COM', font(30, True), '#F56A22', 52))
    blocos += [(l, font(38), '#FFFFFF', 50) for l in wrap(ganho, font(38), W - 220)[:3]]
if not pauta and not ganho:
    blocos.append(('PRA APROVEITAR OS 15 MINUTOS', font(30, True), '#F56A22', 60))
    blocos += [(l, font(40), '#FFFFFF', 62) for l in ['• acesso à sua conta (ou o link da loja)', '• o produto que mais vende', '• a sua maior dúvida hoje']]
altura = 40 + sum(b[3] for b in blocos) + 30
d.rounded_rectangle([70, y0, W - 70, y0 + altura], radius=28, outline='#2E5560', width=3)
y = y0 + 40
for txt, f, cor, esp in blocos:
    if txt: d.text((110, y), txt, font=f, fill=cor)
    y += esp
centro('Responde OK pra confirmar ou pede outro horário', H - 120, font(32), '#CFE0E3')
centro('Place2u', H - 70, font(30, True), '#F56A22')
img.save(out, optimize=True)
print(out)
