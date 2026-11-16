#!/usr/bin/env python3
"""Mede qual referência e quais parâmetros deixam a voz gerada mais parecida com a do David (similaridade de locutor) e com ritmo natural."""
import sys, os, json, glob, itertools
import numpy as np, torch, librosa, soundfile as sf, av
import perth
if getattr(perth, 'PerthImplicitWatermarker', None) is None: perth.PerthImplicitWatermarker = perth.DummyWatermarker
from chatterbox.mtl_tts import ChatterboxMultilingualTTS
HERE = os.path.dirname(os.path.abspath(__file__)); NOV = os.path.join(HERE, 'novas')
def ler(p, sr=24000):
    c = av.open(p); st = c.streams.audio[0]; res = av.AudioResampler(format='flt', layout='mono', rate=sr); out = []
    for fr in c.decode(st):
        for o in res.resample(fr): out.append(o.to_ndarray().reshape(-1))
    return np.concatenate(out).astype(np.float32)
dev = 'mps' if torch.backends.mps.is_available() else 'cpu'
model = ChatterboxMultilingualTTS.from_pretrained(device=dev)
amostras = {os.path.basename(p): ler(p) for p in sorted(glob.glob(os.path.join(NOV, '*.opus')))}
def emb(w24): return model.ve.embeds_from_wavs([librosa.resample(w24, orig_sr=24000, target_sr=16000)], sample_rate=16000).mean(axis=0)
cent = np.mean([emb(w) for w in amostras.values()], axis=0); cent /= np.linalg.norm(cent)
def sim(w24): e = emb(w24); return float(np.dot(e / np.linalg.norm(e), cent))
refs = {k: v[:24000 * 10] for k, v in amostras.items() if k not in ('wa-0714b.opus',)}
refs['combo_1110+resposta'] = np.concatenate([amostras['wa-1110.opus'][:24000 * 6], amostras['david-resposta.opus'][:24000 * 6]])
TEXTOS = ['Opa, David aqui. Temos uma reunião marcada às duas da tarde, posso confirmar?', 'Cara, vi que tu vende óculos no Mercado Livre, e eu queria te mostrar uma coisa que um cliente nosso fez, tá bom?']
res = []
for rn, rw in refs.items():
    wp = f'/tmp/ref_{rn}.wav'; sf.write(wp, rw, 24000)
    for ex, cfg in [(0.5, 0.3), (0.65, 0.3), (0.5, 0.45)]:
        try:
            sims, ritmos = [], []
            for t in TEXTOS:
                w = model.generate(t, language_id='pt', audio_prompt_path=wp, exaggeration=ex, cfg_weight=cfg).squeeze(0).cpu().numpy()
                sims.append(sim(w)); ritmos.append(len(t.split()) / (len(w) / model.sr))
            res.append({'ref': rn, 'exag': ex, 'cfg': cfg, 'similaridade': round(float(np.mean(sims)), 4), 'palavras_por_s_bruto': round(float(np.mean(ritmos)), 2)})
            print(json.dumps(res[-1]), flush=True)
        except Exception as e: print(json.dumps({'ref': rn, 'erro': str(e)[:120]}), flush=True)
json.dump(sorted(res, key=lambda r: -r['similaridade']), open('/tmp/experimento_voz.json', 'w'), indent=1)
print('FIM', flush=True)
