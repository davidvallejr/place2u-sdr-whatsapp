#!/usr/bin/env python3
"""Aplica a marca d'água Place2u numa imagem. Uso: marca.py entrada.png saida.png"""
import sys
from PIL import Image, ImageDraw, ImageFont
src, out = sys.argv[1:3]
img = Image.open(src).convert('RGBA'); W, H = img.size
def font(sz):
    for p in ['/System/Library/Fonts/Supplemental/Arial Bold.ttf', '/System/Library/Fonts/Helvetica.ttc', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf']:
        try: return ImageFont.truetype(p, sz)
        except Exception: pass
    return ImageFont.load_default()
cam = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(cam)
# selo discreto no canto inferior direito + marca diagonal bem leve no centro
f = font(max(28, W // 24)); t = 'place2u'; tw = d.textlength(t, font=f)
d.rounded_rectangle([W - tw - 70, H - f.size - 64, W - 30, H - 26], radius=18, fill=(26, 22, 19, 170))
d.text((W - tw - 50, H - f.size - 56), t, font=f, fill=(255, 106, 0, 255))
g = Image.new('RGBA', (W, H), (0, 0, 0, 0)); gd = ImageDraw.Draw(g); fg = font(max(60, W // 9))
gd.text(((W - gd.textlength(t, font=fg)) / 2, H / 2 - fg.size / 2), t, font=fg, fill=(255, 255, 255, 38)); g = g.rotate(25, resample=Image.BICUBIC)
Image.alpha_composite(Image.alpha_composite(img, g), cam).convert('RGB').save(out, 'PNG')
