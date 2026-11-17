#!/usr/bin/env python3
"""Assinatura discreta Place2u no canto inferior direito (Prompt Mestre v2.0: sem marca d'água diagonal).
Uso: marca.py entrada.png saida.png"""
import sys
from PIL import Image, ImageDraw, ImageFont
src, out = sys.argv[1:3]
img = Image.open(src).convert('RGBA'); W, H = img.size
def font(sz):
    for p in ['/usr/share/fonts/opentype/inter/Inter-Bold.otf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf']:
        try: return ImageFont.truetype(p, sz)
        except Exception: pass
    return ImageFont.load_default()
# cor da assinatura conforme o fundo do canto: petróleo em fundo claro, branco em fundo escuro
canto = img.crop((int(W * 0.75), int(H * 0.9), W, H)).convert('L').resize((1, 1)).getpixel((0, 0))
cor = (18, 59, 70, 200) if canto > 140 else (255, 255, 255, 200)
cam = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(cam)
f = font(max(18, W // 48)); t = 'Place2u'; tw = d.textlength(t, font=f)
d.text((W - tw - W * 0.035, H - f.size - H * 0.03), t, font=f, fill=cor)
Image.alpha_composite(img, cam).convert('RGB').save(out, 'PNG')
