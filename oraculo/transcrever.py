#!/usr/bin/env python3
"""Transcreve áudios e vídeos (WhatsApp: .ogg, vídeo bolinha .mp4) com faster-whisper. Uso: transcrever.py a.ogg b.mp4 → JSON {path: texto}
O áudio é decodificado pelo ffmpeg (16 kHz mono) e entra como array: não depende da versão do PyAV (o av 14+ quebrou o av.open do faster-whisper)."""
import json, sys, subprocess
import numpy as np
from faster_whisper import WhisperModel

def carregar(p):
    r = subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-i", p, "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "-"], capture_output=True, timeout=240)
    if r.returncode != 0 or not r.stdout:
        raise RuntimeError((r.stderr.decode(errors="ignore") or "sem audio")[-200:])
    return np.frombuffer(r.stdout, np.int16).astype(np.float32) / 32768.0

model = WhisperModel("small", device="cpu", compute_type="int8")
out = {}
for p in sys.argv[1:]:
    try:
        segs, _ = model.transcribe(carregar(p), language="pt", vad_filter=True)
        out[p] = " ".join(s.text.strip() for s in segs)
    except Exception as e:  # ponytail: áudio corrompido não derruba o Oráculo
        out[p] = "[áudio não transcrito: %s]" % e
print(json.dumps(out, ensure_ascii=False))
