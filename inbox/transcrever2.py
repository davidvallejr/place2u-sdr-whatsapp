import json
from faster_whisper import WhisperModel
model = WhisperModel("small", device="cpu", compute_type="int8")
names={'9745a0cf':'Thais','3358a294':'Tania','cdd15eb9':'Delaine','caa01e43':'Wania'}
for m in json.load(open('midias2.json')):
    segs,_ = model.transcribe(f"midias2/{m['id']}.ogg", language="pt", vad_filter=True)
    print(names[m['conversa_id'][:8]], m['enviada_em'][5:16], '>>', " ".join(s.text.strip() for s in segs), flush=True)
