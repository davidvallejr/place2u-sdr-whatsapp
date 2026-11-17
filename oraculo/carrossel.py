#!/usr/bin/env python3
"""Carrossel educativo estilo Instagram (feito por código: texto exato). Paleta do Manual de Imagens v2.0: petróleo #123B46, laranja #F56A22 (só no destaque), grafite #202629, branco.
Uso: carrossel.py roteiro.json pasta_saida [visao_geral.png]  → grava 01.png, 02.png ... e imprime os caminhos
visao_geral.png (opcional, do renderizador oficial) entra como 2º slide: o mapa inteiro antes do passo a passo.
roteiro.json: {"titulo": "...", "gancho": "...", "passos": [{"titulo": "...", "texto": "...", "formula": "..."|null}], "fechamento": "...", "pergunta": "..."}"""
import sys, json, os
from PIL import Image, ImageDraw, ImageFont

W, H = 1080, 1350
LARANJA, PETROLEO, CINZA, BRANCO, CREME, CLARO = '#F56A22', '#123B46', '#202629', '#FFFFFF', '#FEEFE7', '#EEF2F3'
FONTES = '/usr/share/fonts/opentype/inter/Inter-{}.otf'
def f(peso, tam):
    for p in [FONTES.format(peso), '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf' if peso in ('Bold', 'ExtraBold', 'Black') else '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf']:
        try: return ImageFont.truetype(p, tam)
        except Exception: pass
    return ImageFont.load_default()

def quebra(d, txt, fonte, largura):
    linhas = []
    for par in str(txt).split('\n'):
        cur = ''
        for w in par.split():
            t = (cur + ' ' + w).strip()
            if d.textlength(t, font=fonte) <= largura: cur = t
            else: linhas.append(cur); cur = w
        linhas.append(cur)
    return [l for l in linhas if l is not None]

def cabe(d, txt, peso, tam, largura, max_linhas, minimo=28):
    while tam > minimo:
        fo = f(peso, tam); ls = quebra(d, txt, fo, largura)
        if len(ls) <= max_linhas: return fo, ls
        tam -= 4
    fo = f(peso, minimo); return fo, quebra(d, txt, fo, largura)[:max_linhas]

def rodape(d, i, n, claro=True):
    cor = PETROLEO if claro else BRANCO
    d.text((80, H - 92), 'Place2u', font=f('ExtraBold', 34), fill=LARANJA if claro else BRANCO)
    x0 = W / 2 - (n * 26) / 2
    for k in range(n): d.ellipse([x0 + k * 26, H - 78, x0 + k * 26 + 12, H - 66], fill=((LARANJA if claro else BRANCO) if k == i else ('#C9D3D6' if claro else '#FFFFFF66')))
    t = f'{i + 1}/{n}'; d.text((W - 80 - d.textlength(t, font=f('Medium', 30)), H - 90), t, font=f('Medium', 30), fill=cor)

def capa(r, n):
    img = Image.new('RGB', (W, H), PETROLEO); d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 18], fill=LARANJA)
    d.text((80, 120), 'PLACE2U · PASSO A PASSO', font=f('Bold', 32), fill=LARANJA)
    fo, ls = cabe(d, r['titulo'], 'Black', 104, W - 160, 4, 60); y = 230
    for l in ls: d.text((80, y), l, font=fo, fill=BRANCO); y += int(fo.size * 1.12)
    y += 40; d.rectangle([80, y, 200, y + 8], fill=LARANJA); y += 60
    fo2, ls2 = cabe(d, r.get('gancho', ''), 'Medium', 48, W - 160, 5, 32)
    for l in ls2: d.text((80, y), l, font=fo2, fill='#CFE0E3'); y += int(fo2.size * 1.3)
    d.text((80, H - 200), 'Arrasta pro lado  →', font=f('Bold', 40), fill=LARANJA)
    rodape(d, 0, n, claro=False); return img

def passo(p, k, i, n):
    img = Image.new('RGB', (W, H), BRANCO); d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 18], fill=LARANJA)
    d.ellipse([80, 110, 210, 240], fill=LARANJA); num = str(k); fn = f('Black', 76)
    d.text((145 - d.textlength(num, font=fn) / 2, 128), num, font=fn, fill=BRANCO)
    d.text((240, 140), f'PASSO {k}', font=f('Bold', 32), fill=LARANJA)
    fo, ls = cabe(d, p['titulo'], 'ExtraBold', 76, W - 160, 3, 48); y = 290
    for l in ls: d.text((80, y), l, font=fo, fill=PETROLEO); y += int(fo.size * 1.15)
    y += 36
    fo2, ls2 = cabe(d, p.get('texto', ''), 'Regular', 44, W - 160, 9, 32)
    for l in ls2: d.text((80, y), l, font=fo2, fill=CINZA); y += int(fo2.size * 1.42)
    if p.get('formula'):
        y += 40; fo3, ls3 = cabe(d, p['formula'], 'Bold', 42, W - 240, 3, 30); h = 60 + len(ls3) * int(fo3.size * 1.3)
        if y + h < H - 140:
            d.rounded_rectangle([80, y, W - 80, y + h], radius=24, fill=CREME, outline=LARANJA, width=3); yy = y + 30
            for l in ls3: d.text((120, yy), l, font=fo3, fill=PETROLEO); yy += int(fo3.size * 1.3)
            y += h
    if p.get('exemplo'):
        y += 44; fo4, ls4 = cabe(d, p['exemplo'], 'Medium', 38, W - 240, 4, 28); h = 100 + len(ls4) * int(fo4.size * 1.35)
        if y + h < H - 130:
            d.rounded_rectangle([80, y, W - 80, y + h], radius=24, fill=CLARO); d.text((120, y + 28), 'EXEMPLO', font=f('Bold', 28), fill=LARANJA); tag = 'Números ilustrativos'; ft = f('Medium', 24); d.text((W - 120 - d.textlength(tag, font=ft), y + 31), tag, font=ft, fill='#6B7A80'); yy = y + 74
            for l in ls4: d.text((120, yy), l, font=fo4, fill=CINZA); yy += int(fo4.size * 1.35)
    rodape(d, i, n); return img

def final(r, n):
    img = Image.new('RGB', (W, H), PETROLEO); d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 18], fill=LARANJA)
    d.text((80, 140), 'RESUMINDO', font=f('Bold', 34), fill=LARANJA)
    fo, ls = cabe(d, r.get('fechamento', ''), 'Black', 76, W - 160, 6, 44); y = 220
    for l in ls: d.text((80, y), l, font=fo, fill=BRANCO); y += int(fo.size * 1.14)
    y += 60; fo2, ls2 = cabe(d, r.get('pergunta', ''), 'Bold', 46, W - 260, 4, 30); d.rounded_rectangle([80, y, W - 80, y + 90 + len(ls2) * int(fo2.size * 1.3)], radius=30, fill=BRANCO); yy = y + 45
    for l in ls2: d.text((130, yy), l, font=fo2, fill=PETROLEO); yy += int(fo2.size * 1.3)
    d.text((80, H - 200), 'Me responde que eu faço com os teus números.', font=f('Medium', 36), fill='#CFE0E3')
    rodape(d, n - 1, n, claro=False); return img

if __name__ == '__main__':
    r = json.load(open(sys.argv[1], encoding='utf-8')); out = sys.argv[2]; os.makedirs(out, exist_ok=True)
    passos = r['passos'][:5]; vg = sys.argv[3] if len(sys.argv) > 3 and os.path.isfile(sys.argv[3]) else None; x = 1 if vg else 0; n = len(passos) + 2 + x
    mapa = [Image.open(vg).convert('RGB').resize((W, H), Image.LANCZOS)] if vg else []
    slides = [capa(r, n)] + mapa + [passo(p, k + 1, k + 1 + x, n) for k, p in enumerate(passos)] + [final(r, n)]
    for k, s in enumerate(slides): caminho = os.path.join(out, f'{k + 1:02d}.png'); s.save(caminho, optimize=True); print(caminho)
