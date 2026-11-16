#!/usr/bin/env python3
"""Card de agenda feito por código (dados exatos, sem IA de imagem). Uso:
agenda_card.py saida.png agenda|novo "Primeiro nome" "Terça, 17/11" "14h00" "Luis" "Mercado Livre" ["Segunda, 16/11" "10h00"]"""
import sys
from PIL import Image, ImageDraw, ImageFont
out, modo, nome, data, hora, closer, canal = sys.argv[1:8]
antes = sys.argv[8:10]
W, H = 1080, 1350
img = Image.new('RGB', (W, H), '#1A1613'); d = ImageDraw.Draw(img)
def font(sz, bold=False):
    mac = (['/System/Library/Fonts/Supplemental/Arial Bold.ttf'] if bold else []) + ['/System/Library/Fonts/Supplemental/Arial.ttf', '/System/Library/Fonts/Helvetica.ttc']
    linux = (['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'] if bold else []) + ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf']
    for p in mac + linux:
        try: return ImageFont.truetype(p, sz)
        except Exception: pass
    return ImageFont.load_default()
def centro(txt, y, f, fill):
    w = d.textlength(txt, font=f); d.text(((W - w) / 2, y), txt, font=f, fill=fill); return w
d.rectangle([0, 0, W, 16], fill='#FF6A00')
rot = 'REUNIÃO CONFIRMADA' if modo == 'agenda' else 'NOVO HORÁRIO'
centro(rot, 150, font(44, True), '#FF6A00')
d.line([W / 2 - 60, 225, W / 2 + 60, 225], fill='#3A332C', width=3)
y = 290
if modo == 'novo' and len(antes) == 2:
    t = f'{antes[0]} · {antes[1]}'; f = font(40); w = centro(t, y, f, '#B8AFA0'); d.line([(W - w) / 2, y + 26, (W + w) / 2, y + 26], fill='#B8AFA0', width=4)
    centro('↓', y + 70, font(60, True), '#FF6A00'); y += 190
centro(data, y, font(78, True), '#F6F2EA'); y += 130
centro(hora, y, font(170, True), '#FF6A00'); y += 250
centro(f'Com {closer}, especialista Place2u', y, font(46), '#F6F2EA'); y += 80
if canal: centro(f'Diagnóstico de {canal} · online', y, font(36), '#B8AFA0')
centro(f'{nome}, salva aí pra não esquecer.', H - 230, font(38), '#B8AFA0')
mk = font(40, True); tw = d.textlength('place2u', font=mk)
d.rounded_rectangle([W - tw - 90, H - 120, W - 40, H - 50], radius=18, fill='#26211D'); d.text((W - tw - 65, H - 112), 'place2u', font=mk, fill='#FF6A00')
img.save(out, 'PNG')
