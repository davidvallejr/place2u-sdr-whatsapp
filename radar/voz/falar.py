#!/usr/bin/env python3
"""Gera uma nota de voz (ogg/opus, formato do WhatsApp) com a voz de referência, 100% local.
Uso: falar.py "texto" saida.ogg [referencia.ogg]
Imprime JSON {ok, segundos, arquivo} ou {ok:false, erro}."""
import sys, json, os, re
HERE = os.path.dirname(os.path.abspath(__file__))
texto, saida = sys.argv[1], sys.argv[2]
ref = sys.argv[3] if len(sys.argv) > 3 else os.path.join(HERE, 'referencia.ogg')
try:
    import torch, torchaudio, av, numpy as np
    import perth
    if getattr(perth, 'PerthImplicitWatermarker', None) is None: perth.PerthImplicitWatermarker = perth.DummyWatermarker  # ponytail: marca d'água opcional indisponível neste build
    from chatterbox.mtl_tts import ChatterboxMultilingualTTS
    dev = 'mps' if torch.backends.mps.is_available() else 'cpu'
    # referência: ogg/opus → wav 24k mono (o modelo lê wav)
    import glob
    refs = sorted(glob.glob(os.path.join(HERE, 'referencia*.ogg')))  # todas as gravações do David, em sequência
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
    # ponytail: frases curtas soam melhor; quebra em até ~220 chars e concatena
    partes = [p.strip() for p in re.split(r'(?<=[.!?])\s+', texto.strip()) if p.strip()]
    blocos, cur = [], ''
    for p in partes:
        if len(cur) + len(p) < 220: cur = (cur + ' ' + p).strip()
        else: blocos.append(cur); cur = p
    if cur: blocos.append(cur)
    wavs = []
    for b in blocos:
        w = model.generate(b, language_id='pt', audio_prompt_path=refwav, exaggeration=0.45, cfg_weight=0.5)
        wavs.append(w.squeeze(0).cpu().numpy())
        wavs.append(np.zeros(int(model.sr * 0.25), dtype=np.float32))  # pausa entre frases
    audio = np.concatenate(wavs); sr = model.sr
    # wav → ogg/opus 48k mono (nota de voz)
    out = av.open(saida, 'w', format='ogg'); s = out.add_stream('libopus', rate=48000); s.layout = 'mono'; s.bit_rate = 32000
    res = av.AudioResampler(format='s16', layout='mono', rate=48000)
    frame = av.AudioFrame.from_ndarray((np.clip(audio, -1, 1) * 32767).astype(np.int16).reshape(1, -1), format='s16', layout='mono'); frame.sample_rate = sr
    for fr in res.resample(frame):
        for pk in s.encode(fr): out.mux(pk)
    for pk in s.encode(None): out.mux(pk)
    out.close()
    print(json.dumps({'ok': True, 'segundos': round(len(audio) / sr, 1), 'arquivo': saida, 'blocos': len(blocos), 'device': dev}))
except Exception as e:
    import traceback; print(json.dumps({"ok": False, "erro": str(e)[:400], "trace": traceback.format_exc()[-1500:]}))
