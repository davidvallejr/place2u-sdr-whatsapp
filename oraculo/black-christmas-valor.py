#!/usr/bin/env python3
"""Arte 1 da Black Christmas: o que a Consultoria PlacePrime entrega (1080x1350). Uso: black-christmas-valor.py saida.png"""
import sys
from PIL import Image, ImageDraw, ImageFont
out = sys.argv[1]
W, H = 1080, 1350
LARANJA, CREME, CINZA, FUNDO, LINHA = '#FF6A00', '#F6F2EA', '#B8AFA0', '#1A1613', '#3A332C'
img = Image.new('RGB', (W, H), FUNDO); d = ImageDraw.Draw(img)
def font(sz, peso='Regular'):
    for p in [f'/usr/share/fonts/opentype/inter/Inter-{peso}.otf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf' if peso != 'Regular' else '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf']:
        try: return ImageFont.truetype(p, sz)
        except Exception: pass
    return ImageFont.load_default()
def wrap(t, f, maxw):
    lines, cur = [], ''
    for w in t.split():
        if d.textlength((cur + ' ' + w).strip(), font=f) <= maxw: cur = (cur + ' ' + w).strip()
        else: lines.append(cur); cur = w
    return lines + ([cur] if cur else [])
M = 80
d.rectangle([0, 0, W, 16], fill=LARANJA)
d.text((M, 70), 'CONSULTORIA PLACEPRIME · 4 MESES', font=font(32, 'Bold'), fill=LARANJA)
y = 140
for l in wrap('O personal da tua conta no Mercado Livre.', font(62, 'Bold'), W - 2 * M): d.text((M, y), l, font=font(62, 'Bold'), fill=CREME); y += 74
y += 6
for l in wrap('A gente monta o plano, tu executa e a gente corrige junto, toda quinzena.', font(34), W - 2 * M): d.text((M, y), l, font=font(34), fill=CINZA); y += 44
y += 24; d.line([M, y, W - M, y], fill=LINHA, width=2); y += 36
itens = [
    ('Diagnóstico da conta', 'o que segura tua venda hoje: anúncio, preço e margem, estoque ou Ads'),
    ('Plano de Natal', 'os 3 a 5 produtos pra puxar, preço com piso de margem, estoque e Ads sem queimar caixa'),
    ('No mínimo 2 encontros por mês', 'com especialista, com direção estratégica e plano de ação'),
    ('Janeiro a março planejados', 'tu sai do Natal com o calendário dos próximos 3 meses pronto'),
    ('Bônus', 'aula de Liderança e Gestão Empresarial'),
]
for tit, txt in itens:
    d.ellipse([M, y + 12, M + 26, y + 38], fill=LARANJA)
    d.text((M + 46, y), tit, font=font(38, 'Bold'), fill=CREME); y += 50
    for l in wrap(txt, font(31), W - 2 * M - 46): d.text((M + 46, y), l, font=font(31), fill=CINZA); y += 40
    y += 22
d.rectangle([0, H - 130, W, H], fill=LARANJA)
d.text((M, H - 98), 'Próxima imagem: a condição de Natal', font=font(38, 'Bold'), fill=FUNDO)
img.save(out, optimize=True); print(out)
