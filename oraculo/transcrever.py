#!/usr/bin/env python3
"""Transcreve um ou mais .ogg (WhatsApp) com faster-whisper. Uso: transcrever.py a.ogg b.ogg → JSON {path: texto}"""
import json, sys
from faster_whisper import WhisperModel
model = WhisperModel("small", device="cpu", compute_type="int8")
out = {}
for p in sys.argv[1:]:
    try:
        segs, _ = model.transcribe(p, language="pt", vad_filter=True)
        out[p] = " ".join(s.text.strip() for s in segs)
    except Exception as e:  # ponytail: áudio corrompido não derruba o Oráculo
        out[p] = "[áudio não transcrito: %s]" % e
print(json.dumps(out, ensure_ascii=False))
