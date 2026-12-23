"""Offline speech recognition for the game's dev/preview server.

Usage: python asr_vosk.py <wav16k_mono> <lang ru|en|it>
Prints JSON {"text": ..., "seconds": ...}. Uses the local Vosk small models and
restricts recognition to the game vocabulary (plus [unk]) for robustness.
"""
import json
import os
import sys
import wave

from vosk import KaldiRecognizer, Model, SetLogLevel

MODELS = os.environ.get("VOSK_MODELS", "/opt/web-game/models/vosk")
MODEL_DIRS = {
    "ru": "vosk-model-small-ru-0.22",
    "en": "vosk-model-small-en-us-0.15",
    "it": "vosk-model-small-it-0.22",
}
HERE = os.path.dirname(os.path.abspath(__file__))


def main() -> None:
    SetLogLevel(-1)
    path, lang = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else "ru")
    model = Model(os.path.join(MODELS, MODEL_DIRS.get(lang, MODEL_DIRS["ru"])))
    with open(os.path.join(HERE, "vocabulary.json"), encoding="utf-8") as f:
        vocab = json.load(f).get(lang, [])
    with wave.open(path) as audio:
        rate = audio.getframerate()
        seconds = audio.getnframes() / float(rate)
        if vocab:
            rec = KaldiRecognizer(model, rate, json.dumps([" ".join(vocab) + " [unk]"], ensure_ascii=False))
        else:
            rec = KaldiRecognizer(model, rate)
        parts = []
        while True:
            frames = audio.readframes(4000)
            if not frames:
                break
            if rec.AcceptWaveform(frames):
                parts.append(json.loads(rec.Result()).get("text", ""))
        parts.append(json.loads(rec.FinalResult()).get("text", ""))
    text = " ".join(p for p in parts if p).replace("[unk]", "").strip()
    text = " ".join(text.split())
    print(json.dumps({"text": text, "seconds": round(seconds, 2)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
