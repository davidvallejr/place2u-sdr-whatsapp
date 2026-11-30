#!/usr/bin/env python3
"""Arte da Black Christmas (1080x1350). Uso: black-christmas-arte.py saida.png dados.json
dados: {entrada, entrada_pct, parcelas, parcela, intervalo, ate, total}"""
import sys, json
from PIL import Image, ImageDraw, ImageFont
out, dados = sys.argv[1], json.load(open(sys.argv[2]))
W, H = 1080, 1350
LARANJA, CREME, CINZA, FUNDO, LINHA, VERDE = '#FF6A00', '#F6F2EA', '#B8AFA0', '#1A1613', '#3A332C', '#2E7D4F'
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
d.text((M, 70), 'BLACK CHRISTMAS · PLACE2U', font=font(32, 'Bold'), fill=LARANJA)
y = 140
for l in wrap('O teu Natal se decide agora, não em 20 de dezembro.', font(62, 'Bold'), W - 2 * M): d.text((M, y), l, font=font(62, 'Bold'), fill=CREME); y += 74
y += 10; d.text((M, y), '4 meses de consultoria em Mercado Livre', font=font(36), fill=CINZA); y += 70
d.line([M, y, W - M, y], fill=LINHA, width=2); y += 40
# bloco do pagamento
d.rounded_rectangle([M, y, W - M, y + 400], radius=28, fill='#241E19', outline=LARANJA, width=3)
d.text((M + 40, y + 34), f"Entrada de {dados['entrada_pct']}%" if dados.get('entrada_pct') else f"Entrada de R$ {dados['entrada']}", font=font(40, 'Bold'), fill=CREME)
d.text((M + 40, y + 86), f"R$ {dados['entrada']} hoje" if dados.get('entrada_pct') else 'hoje', font=font(34), fill=CINZA)
d.text((M + 40, y + 150), f"+ {dados['parcelas']}x no Pix de", font=font(40, 'Bold'), fill=CREME)
f = font(130, 'ExtraBold'); d.text((M + 36, y + 200), f"R$ {dados['parcela']}", font=f, fill=LARANJA)
d.text((M + 40, y + 350), f"a cada {dados['intervalo']} dias" + (" · parcela abaixo de R$ 600" if dados.get('abaixo600') else ''), font=font(28), fill=CINZA)
y += 450
itens = ['Sem cartão de crédito: Pix parcelado pelo VallePay', 'Tu termina de pagar antes do nosso último encontro', 'Bônus: aula de Liderança e Gestão Empresarial']
for t in itens:
    d.ellipse([M, y + 10, M + 26, y + 36], fill=LARANJA)
    for i, l in enumerate(wrap(t, font(34), W - 2 * M - 50)): d.text((M + 46, y + i * 44), l, font=font(34), fill=CREME)
    y += 44 * len(wrap(t, font(34), W - 2 * M - 50)) + 26
y += 14
for l in wrap(f"Pensada pra quem quer começar sem apertar o caixa. Total de R$ {dados['total']}, sem juros.", font(30), W - 2 * M): d.text((M, y), l, font=font(30), fill=CINZA); y += 40
d.rectangle([0, H - 130, W, H], fill=LARANJA)
d.text((M, H - 98), f"Condição válida até {dados['ate']}", font=font(40, 'Bold'), fill=FUNDO)
img.save(out, optimize=True); print(out)
