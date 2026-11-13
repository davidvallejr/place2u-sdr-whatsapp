import json, sys
from faster_whisper import WhisperModel
model = WhisperModel("small", device="cpu", compute_type="int8")
out = {}
for m in json.load(open('midias.json')):
    if m['tipo'] != 'audio': continue
    segs, info = model.transcribe(f"midias/{m['id']}.ogg", language="pt", vad_filter=True)
    out[m['id']] = " ".join(s.text.strip() for s in segs)
    print(m['id'][:8], m['enviada_em'][5:16], out[m['id']][:120], flush=True)
json.dump(out, open('transcricoes.json','w'), ensure_ascii=False, indent=1)
