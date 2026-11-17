import json, sys
from faster_whisper import WhisperModel
m = WhisperModel("small", device="cpu", compute_type="int8"); out = {}
for p in sys.argv[1:]:
    segs, _ = m.transcribe(p, language="pt", vad_filter=False, word_timestamps=True)
    out[p] = [{"w": w.word.strip(), "ini": round(w.start, 2), "fim": round(w.end, 2)} for s in segs for w in (s.words or [])]
print(json.dumps(out, ensure_ascii=False))
