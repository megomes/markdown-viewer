"""Transcreve um áudio com o Whisper (faster-whisper) e imprime JSON.

Uso: python -E whisper.py <audio> [idioma]

Saída (stdout): {"idioma": "pt", "segmentos": [{"t": 0.0, "d": 3.2, "texto": "..."}]}
Progresso (stderr): uma linha "progresso <0..1>" por segmento.

O modelo (large-v3, ~3 GB) é baixado na primeira vez para o cache do
Hugging Face e reaproveitado depois. Roda na GPU NVIDIA quando dá; sem ela,
na CPU, bem mais devagar.
"""

import json
import os
import sys
import site


def _dlls_da_cuda():
    # No Windows, as DLLs do cuBLAS e do cuDNN instaladas pelo pip (pacotes
    # nvidia-*) não ficam no PATH; sem isto a GPU falha na hora de carregar.
    if os.name != "nt":
        return
    for base in site.getsitepackages() + [site.getusersitepackages()]:
        nvidia = os.path.join(base, "nvidia")
        if not os.path.isdir(nvidia):
            continue
        for pacote in os.listdir(nvidia):
            bin_dir = os.path.join(nvidia, pacote, "bin")
            if os.path.isdir(bin_dir):
                os.add_dll_directory(bin_dir)
                os.environ["PATH"] = bin_dir + os.pathsep + os.environ.get("PATH", "")


def main():
    audio = sys.argv[1]
    idioma = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] else None
    modelo_nome = os.environ.get("ANNOTATOR_WHISPER_MODEL", "large-v3")
    _dlls_da_cuda()
    from faster_whisper import WhisperModel

    try:
        modelo = WhisperModel(modelo_nome, device="cuda", compute_type="float16")
        segmentos, info = modelo.transcribe(audio, language=idioma, vad_filter=True, beam_size=5)
        lista = _coletar(segmentos, info)
    except Exception as erro:  # sem GPU utilizável: CPU
        print(f"aviso GPU indisponível ({erro}); usando a CPU", file=sys.stderr, flush=True)
        modelo = WhisperModel(modelo_nome, device="cpu", compute_type="int8")
        segmentos, info = modelo.transcribe(audio, language=idioma, vad_filter=True, beam_size=5)
        lista = _coletar(segmentos, info)

    json.dump({"idioma": info.language, "segmentos": lista}, sys.stdout, ensure_ascii=False)


def _coletar(segmentos, info):
    lista = []
    for s in segmentos:
        lista.append({"t": round(s.start, 2), "d": round(s.end - s.start, 2), "texto": s.text.strip()})
        if info.duration:
            print(f"progresso {min(s.end / info.duration, 1):.3f}", file=sys.stderr, flush=True)
    return lista


if __name__ == "__main__":
    main()
