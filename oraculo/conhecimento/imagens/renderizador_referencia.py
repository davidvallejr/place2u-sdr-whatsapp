"""Três layouts precisos de referência para explicações comerciais.
Não usa API, não edita fotografias e não envia mensagens. Requer Pillow.
Uso: python renderizador_referencia.py exemplo.json pasta_destino
"""
import json
import math
import sys
from pathlib import Path
from xml.sax.saxutils import escape
from PIL import Image, ImageDraw, ImageFont

COLORS={'ink':'#202629','petrol':'#123B46','orange':'#F56A22',
        'gray':'#64747A','line':'#D7E0E3','pale':'#F1F5F6','focus':'#FFF0E7','white':'#FFFFFF'}
FONT_DIR=Path('/usr/share/fonts/truetype/dejavu')

class Canvas:
    def __init__(self):
        self.image=Image.new('RGB',(1200,1500),COLORS['white'])
        self.d=ImageDraw.Draw(self.image)
        self.svg=['<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1500" viewBox="0 0 1200 1500">',
                  '<rect width="1200" height="1500" fill="#FFFFFF"/>']
        self.boxes=[]

    def rect(self,x,y,w,h,fill='white',stroke=None,r=0,width=2):
        f=COLORS.get(fill,fill);s=COLORS.get(stroke,stroke) if stroke else None
        self.d.rounded_rectangle((x,y,x+w,y+h),radius=r,fill=f,outline=s,width=width)
        self.svg.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{f}" stroke="{s or "none"}" stroke-width="{width}"/>')

    def line(self,pts,color='line',width=3,arrow=False):
        col=COLORS.get(color,color)
        self.d.line(pts,fill=col,width=width,joint='curve')
        self.svg.append('<polyline points="'+' '.join(f'{x},{y}' for x,y in pts)+f'" fill="none" stroke="{col}" stroke-width="{width}" stroke-linejoin="round"/>')
        if arrow:
            a,b=pts[-2],pts[-1];theta=math.atan2(b[1]-a[1],b[0]-a[0]);length=16
            ends=[b,(b[0]-length*math.cos(theta-.5),b[1]-length*math.sin(theta-.5)),
                  (b[0]-length*math.cos(theta+.5),b[1]-length*math.sin(theta+.5))]
            self.d.polygon(ends,fill=col)
            self.svg.append('<polygon points="'+' '.join(f'{x},{y}' for x,y in ends)+f'" fill="{col}"/>')

    def polygon(self,pts,fill='white',stroke='petrol',width=3):
        f,s=COLORS.get(fill,fill),COLORS.get(stroke,stroke)
        self.d.polygon(pts,fill=f);self.d.line(pts+[pts[0]],fill=s,width=width,joint='curve')
        self.svg.append('<polygon points="'+' '.join(f'{x},{y}' for x,y in pts)+f'" fill="{f}" stroke="{s}" stroke-width="{width}"/>')

    def text(self,x,y,value,size=40,color='ink',bold=False,maxw=1040,align='left',line_height=1.22):
        font=ImageFont.truetype(str(FONT_DIR/('DejaVuSans-Bold.ttf' if bold else 'DejaVuSans.ttf')),size)
        lines=[]
        for paragraph in str(value).split('\n'):
            words=paragraph.split();current=''
            for word in words:
                if self.d.textlength(word,font=font)>maxw:raise ValueError('Palavra excede a largura: '+word)
                candidate=(current+' '+word).strip()
                if current and self.d.textlength(candidate,font=font)>maxw:
                    lines.append(current);current=word
                else:current=candidate
            lines.append(current)
        for i,line in enumerate(lines):
            yy=y+i*size*line_height;ww=self.d.textlength(line,font=font)
            xx=x if align=='left' else x-ww/2
            if xx<0 or yy<0 or xx+ww>1200 or yy+size*1.25>1500:
                raise ValueError('Texto excede a tela: '+line)
            self.d.text((xx,yy),line,font=font,fill=COLORS.get(color,color),anchor='lt')
            self.svg.append(f'<text x="{xx}" y="{yy+size*.83}" font-family="DejaVu Sans,sans-serif" font-size="{size}" font-weight="{700 if bold else 400}" fill="{COLORS.get(color,color)}">{escape(line)}</text>')
            self.boxes.append((line,xx,yy,ww,size))
        return len(lines)*size*line_height

    def vertical(self,x,y,value,size=34):
        font=ImageFont.truetype(str(FONT_DIR/'DejaVuSans.ttf'),size)
        box=font.getbbox(value);layer=Image.new('RGBA',(box[2]-box[0]+12,size+14),(0,0,0,0))
        ImageDraw.Draw(layer).text((6,0),value,font=font,fill=COLORS['petrol'],anchor='lt')
        layer=layer.rotate(90,expand=True);self.image.paste(layer,(x,y-layer.height//2),layer)
        self.svg.append(f'<text transform="translate({x+size},{y}) rotate(-90)" text-anchor="middle" font-family="DejaVu Sans,sans-serif" font-size="{size}" fill="{COLORS["petrol"]}">{escape(value)}</text>')

    def header(self,kicker,title,subtitle):
        self.text(72,55,kicker,size=24,color='gray',maxw=1050)
        hh=self.text(72,120,title,size=62,bold=True,maxw=1050,line_height=1.15)
        self.text(72,135+hh,subtitle,size=35,color='gray',maxw=1050)

    def footer(self,classification='Esquema conceitual'):
        self.line([(72,1420),(1128,1420)])
        self.text(72,1450,classification,size=25,color='gray',maxw=850)
        self.text(960,1447,'Place2u',size=30,color='petrol',bold=True,maxw=210)

    def save(self,path):
        path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
        self.image.save(path.with_suffix('.png'))
        path.with_suffix('.svg').write_text('\n'.join(self.svg+['</svg>']))

def validate(spec):
    if spec.get('version')!='2.0':raise ValueError('Versão incompatível')
    if spec.get('output')!={'width':1200,'height':1500,'format':'png'}:
        raise ValueError('Layouts de referência usam PNG 1200 por 1500')
    nodes=spec.get('nodes',[]);ids=[n['id'] for n in nodes]
    if len(ids)!=len(set(ids)):raise ValueError('IDs repetidos')
    if spec.get('data_status')!='conceptual' or spec.get('data'):
        raise ValueError('Layouts de referência são conceituais; dados numéricos exigem adaptação')
    for e in spec.get('edges',[]):
        if e['from'] not in ids or e['to'] not in ids:raise ValueError('Conexão inválida')
    return nodes

def cycle(spec):
    nodes=validate(spec);n=len(nodes)
    if not 3<=n<=5:raise ValueError('Layout vertical aceita entre três e cinco etapas')
    expected={(nodes[i]['id'],nodes[(i+1)%n]['id']) for i in range(n)}
    if {(e['from'],e['to']) for e in spec['edges']}!=expected:
        raise ValueError('Layout requer um ciclo simples com retorno')
    c=Canvas();c.header('OPERAÇÃO EM MARKETPLACES',spec['title'],'Cinco decisões conectadas pelo aprendizado' if n==5 else 'Etapas conectadas pelo aprendizado')
    top=340;step=162
    for i,node in enumerate(nodes):
        yy=top+i*step;focus=node['id']==spec.get('focus_id')
        c.rect(72,yy,986,140,fill='focus' if focus else 'pale',r=18)
        c.rect(98,yy+28,74,74,fill='orange' if focus else 'white',r=17)
        c.text(135,yy+40,str(i+1),size=44,bold=True,color='white' if focus else 'petrol',align='center',maxw=70)
        c.text(204,yy+24,node['label'],size=45,bold=True,maxw=800)
        c.text(204,yy+84,node.get('detail',''),size=35,color='petrol',maxw=800)
        if i<n-1:c.line([(135,yy+143),(135,yy+160)],color='petrol',width=3,arrow=True)
    c.line([(1058,top+(n-1)*step+70),(1123,top+(n-1)*step+70),
            (1123,top+70),(1062,top+70)],color='orange',width=4,arrow=True)
    c.text(72,1210,'Escala exige margem, estoque,\ncaixa e capacidade.',size=40,color='petrol',maxw=1050)
    c.footer();return c

def matrix(spec):
    nodes=validate(spec)
    slots={'top_left':(260,430),'top_right':(690,430),'bottom_left':(260,770),'bottom_right':(690,770)}
    if len(nodes)!=4 or {n.get('quadrant') for n in nodes}!=set(slots):raise ValueError('Quatro quadrantes distintos são obrigatórios')
    if spec.get('edges'):raise ValueError('Matriz não recebe conexões')
    c=Canvas();c.header('PORTFÓLIO E CAPITAL',spec['title'],'Cruze os critérios antes de priorizar')
    for node in nodes:
        xx,yy=slots[node['quadrant']];focus=node['id']==spec.get('focus_id')
        c.rect(xx,yy,410,320,fill='focus' if focus else 'pale',r=16)
        hh=c.text(xx+28,yy+38,node['label'],size=40,bold=True,color='petrol',maxw=350)
        c.text(xx+28,yy+62+hh,node.get('detail',''),size=33,color='gray',maxw=350)
        if focus:c.rect(xx+28,yy+20,74,5,fill='orange',r=2)
    c.line([(235,1120),(1120,1120)],color='petrol',width=3,arrow=True)
    c.line([(225,1120),(225,408)],color='petrol',width=3,arrow=True)
    x,y=spec['axes']['x'],spec['axes']['y']
    xl,xh=(x['low'],x['high']) if x.get('direction','low_to_high')=='low_to_high' else (x['high'],x['low'])
    yl,yh=(y['low'],y['high']) if y.get('direction','low_to_high')=='low_to_high' else (y['high'],y['low'])
    c.text(265,1145,xl,size=32,color='gray',maxw=330)
    c.text(1030,1145,xh,size=32,color='gray',maxw=150)
    c.text(690,1200,x['label'],size=39,color='petrol',align='center',maxw=840)
    c.vertical(57,770,y['label'],size=38)
    c.text(122,430,yh,size=29,color='gray',maxw=100)
    c.text(110,1050,yl,size=29,color='gray',maxw=110)
    c.text(72,1300,'A posição orienta a análise.\nCaixa e capacidade também contam.',size=36,color='petrol',maxw=1060)
    c.footer();return c

def industrial(spec):
    nodes=validate(spec);lookup={n['id']:n for n in nodes}
    edges={(e['from'],e['to'],e.get('label','')) for e in spec['edges']}
    required={('produzir','qualidade',''),('qualidade','corrigir','Não'),('qualidade','liberar','Sim'),
              ('corrigir','qualidade','Reavaliar'),('liberar','estoque','')}
    if set(lookup)!={'produzir','qualidade','corrigir','liberar','estoque'} or edges!=required:
        raise ValueError('Layout industrial de referência requer o grafo de qualidade do exemplo')
    c=Canvas();c.header('FLUXO INDUSTRIAL',spec['title'],'Qualidade define o próximo passo')
    c.line([(600,485),(600,555)],color='petrol',arrow=True)
    c.line([(350,675),(245,675),(245,910)],color='orange',arrow=True)
    c.line([(850,675),(950,675),(950,910)],color='petrol',arrow=True)
    c.line([(80,1000),(38,1000),(38,540),(600,540),(600,557)],color='orange',arrow=True)
    c.line([(910,1080),(910,1148),(600,1148),(600,1180)],color='petrol',arrow=True)
    c.rect(210,335,780,150,fill='pale',r=18)
    # Pictograma funcional de fábrica, sem representação técnica ou escala.
    c.polygon([(250,440),(250,386),(280,405),(280,386),(311,405),(311,372),(330,372),(330,440)],fill='white',stroke='petrol')
    c.text(370,360,lookup['produzir']['label'],size=44,bold=True,maxw=570)
    c.text(370,420,lookup['produzir'].get('detail',''),size=35,color='gray',maxw=570)
    c.polygon([(600,555),(850,675),(600,795),(350,675)],fill='white',stroke='petrol',width=4)
    c.text(600,620,lookup['qualidade']['label'],size=40,bold=True,align='center',maxw=350)
    c.text(275,735,'Não',size=38,color='orange',bold=True,maxw=120)
    c.text(968,735,'Sim',size=38,color='petrol',bold=True,maxw=130)
    for key,xx in [('corrigir',80),('liberar',700)]:
        node=lookup[key];c.rect(xx,910,420,170,fill='focus' if key=='corrigir' else 'pale',r=18)
        c.text(xx+28,936,node['label'],size=39,bold=True,color='petrol',maxw=364)
        c.text(xx+28,997,node.get('detail',''),size=30,color='gray',maxw=364)
    c.rect(300,1180,600,134,fill='pale',r=18)
    c.text(600,1203,lookup['estoque']['label'],size=40,bold=True,align='center',maxw=550)
    c.text(600,1260,lookup['estoque'].get('detail',''),size=32,color='gray',align='center',maxw=550)
    c.text(72,1350,'Retorno para reavaliar o lote corrigido',size=32,color='petrol',maxw=1060)
    c.footer('Esquema didático sem escala');return c

def render(spec,dest):
    functions={'cycle':cycle,'matrix_2x2':matrix,'industrial_flow':industrial}
    if spec.get('visual_type') not in functions:raise ValueError('Formato sem layout implementado no renderizador de referência')
    c=functions[spec['visual_type']](spec)
    out=Path(dest)/spec['request_id'];c.save(out)
    return out.with_suffix('.png')

if __name__=='__main__':
    if len(sys.argv)!=3:raise SystemExit('Uso: renderizador_referencia.py arquivo.json pasta_destino')
    print(render(json.loads(Path(sys.argv[1]).read_text()),sys.argv[2]))
