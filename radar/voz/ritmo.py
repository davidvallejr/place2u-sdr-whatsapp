"""Deixa a fala mais corrida: corta pausas longas e acelera sem mudar o tom (atempo do ffmpeg embutido no PyAV; librosa como reserva)."""
import numpy as np

def acelerar(audio, sr, atempo=1.22, pausa_max=0.18, pausa_fica=0.05):
    audio = np.asarray(audio, dtype=np.float32)
    try:
        import av
        g = av.filter.Graph()
        src = g.add_abuffer(format='flt', sample_rate=sr, layout='mono')
        f1 = g.add('silenceremove', f'stop_periods=-1:stop_duration={pausa_max}:stop_threshold=-40dB:stop_silence={pausa_fica}:detection=peak')
        f2 = g.add('atempo', f'{atempo}')
        sink = g.add('abuffersink')
        src.link_to(f1); f1.link_to(f2); f2.link_to(sink); g.configure()
        fr = av.AudioFrame.from_ndarray(audio.reshape(1, -1), format='flt', layout='mono'); fr.sample_rate = sr; fr.pts = 0
        src.push(fr); src.push(None)
        saida = []
        while True:
            try: o = sink.pull()
            except (EOFError, av.error.EOFError): break
            except BlockingIOError: break
            saida.append(o.to_ndarray().reshape(-1))
        if saida: return np.concatenate(saida).astype(np.float32)
    except Exception:
        pass
    try:
        import librosa
        return librosa.effects.time_stretch(audio, rate=atempo).astype(np.float32)
    except Exception:
        return audio
