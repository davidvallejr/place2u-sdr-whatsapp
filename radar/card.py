#!/usr/bin/env python3
"""Gera um card PNG (recorte estratégico) de um case. Uso: card.py saida.png "Cliente" "Nicho · Canal" "Número grande" "Texto curto" """
import sys
from PIL import Image, ImageDraw, ImageFont
out, cliente, sub, numero, texto = sys.argv[1:6]
W, H = 1080, 1080
img = Image.new('RGB', (W, H), '#1A1613'); d = ImageDraw.Draw(img)
def font(sz, bold=False):
    mac = (['/System/Library/Fonts/Supplemental/Arial Bold.ttf'] if bold else []) + ['/System/Library/Fonts/Supplemental/Arial.ttf', '/System/Library/Fonts/Helvetica.ttc']
    linux = (['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'] if bold else []) + ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf']
    for p in mac + linux:
        try: return ImageFont.truetype(p, sz)
        except Exception: pass
    return ImageFont.load_default()
def wrap(t, f, maxw):
    lines, cur = [], ''
    for w in t.split():
        if d.textlength((cur + ' ' + w).strip(), font=f) <= maxw: cur = (cur + ' ' + w).strip()
        else: lines.append(cur); cur = w
    return lines + ([cur] if cur else [])
d.rectangle([0, 0, W, 14], fill='#FF6A00')
d.text((80, 80), 'RESULTADO REAL · PLACE2U', font=font(30), fill='#FF6A00')
y = 150
for l in wrap(cliente, font(64, True), W - 160): d.text((80, y), l, font=font(64, True), fill='#F6F2EA'); y += 76
d.text((80, y + 6), sub, font=font(34), fill='#B8AFA0'); y += 70
d.line([80, y + 20, W - 80, y + 20], fill='#3A332C', width=2); y += 60
f = font(150, True)
while d.textlength(numero, font=f) > W - 160 and f.size > 60: f = font(f.size - 10, True)
d.text((80, y), numero, font=f, fill='#FF6A00'); y += f.size + 40
for l in wrap(texto, font(40), W - 160)[:7]: d.text((80, y), l, font=font(40), fill='#F6F2EA'); y += 52
d.text((80, H - 90), 'Sem promessa. Com número.', font=font(30), fill='#B8AFA0')
img.save(out, optimize=True)
print(out)
