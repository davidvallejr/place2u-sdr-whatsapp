#!/usr/bin/env python3
"""Gera uma nota de voz (ogg/opus, formato do WhatsApp) com a voz de referência, 100% local.
Uso: falar.py "texto" saida.ogg [referencia.ogg]
Imprime JSON {ok, segundos, arquivo} ou {ok:false, erro}."""
import sys, json, os, re
HERE = os.path.dirname(os.path.abspath(__file__))
LOTE = sys.argv[1] == '--lote'  # --lote arquivo.json: lista de {texto, saida}; o modelo carrega uma vez só
if LOTE: itens = json.load(open(sys.argv[2], encoding='utf-8')); texto, saida = itens[0]['texto'], itens[0]['saida']
else: texto, saida = sys.argv[1], sys.argv[2]
ref = sys.argv[3] if len(sys.argv) > 3 and not LOTE else os.path.join(HERE, 'referencia.ogg')
try:
    import torch, torchaudio, av, numpy as np
    import perth
    if getattr(perth, 'PerthImplicitWatermarker', None) is None: perth.PerthImplicitWatermarker = perth.DummyWatermarker  # ponytail: marca d'água opcional indisponível neste build
    from chatterbox.mtl_tts import ChatterboxMultilingualTTS
    dev = 'mps' if torch.backends.mps.is_available() else 'cpu'
    # referência: ogg/opus → wav 24k mono (o modelo lê wav)
    import glob
    refs = sorted(glob.glob(os.path.join(HERE, 'referencia*.ogg')), key=lambda r: (0 if 'principal' in os.path.basename(r) else 1, os.path.basename(r)))  # as gravações 'principal' primeiro: o modelo só ouve os primeiros ~10 s da referência
    refwav = os.path.join(HERE, 'referencia.wav')
    if not os.path.exists(refwav) or any(os.path.getmtime(refwav) < os.path.getmtime(r) for r in refs):
        import soundfile as sf
        pcm = []
        for r in refs:
            c = av.open(r); st = c.streams.audio[0]
            res = av.AudioResampler(format='s16', layout='mono', rate=24000)
            for fr in c.decode(st):
                for o in res.resample(fr): pcm.append(o.to_ndarray())
            pcm.append(np.zeros((1, 12000), dtype=np.int16))  # 0,5 s entre gravações
        sf.write(refwav, np.concatenate(pcm, axis=1)[0].astype(np.int16), 24000)
    model = ChatterboxMultilingualTTS.from_pretrained(device=dev)
    def gerar_um(texto, saida):
        sys.path.insert(0, HERE); from ritmo import acelerar
        vel = float(os.environ.get('VOZ_VELOCIDADE', '1.55')); pausa_s = float(os.environ.get('VOZ_PAUSA', '0.45'))
        partes = [p.strip() for p in texto.split('[pausa]') if p.strip()]  # [pausa] = respiro de verdade (não é cortado pelo ritmo)
        pedacos = []
        for k, parte in enumerate(partes):
            frases = [p.strip() for p in re.split(r'(?<=[.!?])\s+', parte) if p.strip()]
            blocos, cur = [], ''
            for p in frases:
                if len(cur) + len(p) < 480: cur = (cur + ' ' + p).strip()
                else: blocos.append(cur); cur = p
            if cur: blocos.append(cur)
            ex = 0.5 if (k == len(partes) - 1 and parte.rstrip().endswith('?')) else 0.35  # a pergunta final sobe o tom
            wavs = [model.generate(b, language_id='pt', audio_prompt_path=refwav, exaggeration=ex, cfg_weight=0.2).squeeze(0).cpu().numpy() for b in blocos]
            pedacos.append(acelerar(np.concatenate(wavs), model.sr, atempo=vel))  # corta pausas longas e acelera sem mudar o tom
        sr = model.sr; respiro = np.zeros(int(sr * pausa_s), dtype=np.float32)
        audio = np.concatenate([x for i, p in enumerate(pedacos) for x in ((p, respiro) if i < len(pedacos) - 1 else (p,))])
        # wav → ogg/opus 48k mono (nota de voz)
        out = av.open(saida, 'w', format='ogg'); s = out.add_stream('libopus', rate=48000); s.layout = 'mono'; s.bit_rate = 32000
        res = av.AudioResampler(format='s16', layout='mono', rate=48000)
        frame = av.AudioFrame.from_ndarray((np.clip(audio, -1, 1) * 32767).astype(np.int16).reshape(1, -1), format='s16', layout='mono'); frame.sample_rate = sr
        for fr in res.resample(frame):
            for pk in s.encode(fr): out.mux(pk)
        for pk in s.encode(None): out.mux(pk)
        out.close()
        return round(len(audio) / sr, 1), len(pedacos)
    if LOTE:
        res_l = []
        for it in itens:
            try: seg, bl = gerar_um(it['texto'], it['saida']); res_l.append({'ok': True, 'segundos': seg, 'arquivo': it['saida']})
            except Exception as e: res_l.append({'ok': False, 'erro': str(e)[:200], 'arquivo': it['saida']})
        print(json.dumps({'ok': True, 'lote': res_l, 'device': dev}))
    else:
        seg, bl = gerar_um(texto, saida)
        print(json.dumps({'ok': True, 'segundos': seg, 'arquivo': saida, 'blocos': bl, 'device': dev}))
except Exception as e:
    import traceback; print(json.dumps({"ok": False, "erro": str(e)[:400], "trace": traceback.format_exc()[-1500:]}))
