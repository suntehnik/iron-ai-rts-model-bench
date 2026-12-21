#!/opt/web-game/venv/bin/python
import json
import os
import subprocess
import sys
import tempfile
import time
import wave
from pathlib import Path

from vosk import KaldiRecognizer, Model, SetLogLevel

SetLogLevel(-1)

MODELS_ROOT = Path("/opt/web-game/models/vosk")
MODEL_DIRS = {
    "ru": MODELS_ROOT / "vosk-model-small-ru-0.22",
    "en": MODELS_ROOT / "vosk-model-small-en-us-0.15",
    "it": MODELS_ROOT / "vosk-model-small-it-0.22",
}

DOMAIN_PHRASES = {
    "ru": [
        "усиль переднюю броню и поставь дальнюю пушку",
        "усиль лобовую броню и поставь пушку",
        "больше брони меньше скорости",
        "усиль броню",
        "тяжёлую броню",
        "лёгкую броню",
        "реактивную броню",
        "поставь дальнюю пушку",
        "поставь ближнюю пушку",
        "поставь лазер",
        "поставь артиллерию",
        "поставь плазму",
        "лёгкое шасси",
        "среднее шасси",
        "тяжёлое шасси",
        "мощный двигатель",
        "поставь охлаждение",
        "поставь радар",
        "наступай",
        "атакуй",
        "дальний бой",
        "ближний бой",
        "держи позицию",
        "оборона",
        "отступай",
        "построй турель",
        "построй ремонтный док",
        "построй радар",
        "построй завод",
        "построй электростанцию",
        "построй лабораторию",
        "построй пункт приёма",
        "кристаллы",
        "выпусти партию",
        "подтверди",
        "отмена",
    ],
    "en": [
        "reinforce front armor and mount long range cannon",
        "more armor less speed",
        "heavy armor",
        "light armor",
        "reactive armor",
        "long range cannon",
        "close autocannon",
        "mount laser",
        "mount artillery",
        "mount plasma",
        "light chassis",
        "medium chassis",
        "heavy chassis",
        "turbo drive",
        "add cooling",
        "add radar",
        "advance",
        "attack",
        "long range attack",
        "hold position",
        "retreat",
        "defend harvesters",
        "build turret",
        "build repair dock",
        "build radar tower",
        "build factory",
        "build power plant",
        "build laboratory",
        "build forward depot",
        "harvest crystals",
        "confirm batch",
        "cancel",
    ],
    "it": [
        "rinforza corazza frontale e monta cannone a lunga gittata",
        "più corazza meno velocità",
        "corazza pesante",
        "corazza leggera",
        "corazza reattiva",
        "cannone lungo",
        "cannone leggero",
        "monta laser",
        "monta artiglieria",
        "monta plasma",
        "telaio leggero",
        "telaio medio",
        "telaio pesante",
        "motore turbo",
        "raffreddamento",
        "radar",
        "avanza",
        "attacca",
        "attacco a distanza",
        "tieni posizione",
        "ritirata",
        "costruisci torretta",
        "costruisci officina",
        "costruisci radar",
        "costruisci fabbrica",
        "costruisci centrale",
        "costruisci laboratorio",
        "cristalli",
        "conferma",
        "annulla",
    ],
}

LOADED_MODELS = {}


def get_model(lang: str) -> Model:
    key = lang if lang in MODEL_DIRS else "ru"
    if key not in LOADED_MODELS:
        model_path = MODEL_DIRS[key]
        if not model_path.exists():
            raise FileNotFoundError(f"Vosk model not found: {model_path}")
        LOADED_MODELS[key] = Model(str(model_path))
    return LOADED_MODELS[key]


def run_vosk_pass(model: Model, wav_path: str, grammar_list=None) -> str:
    with wave.open(wav_path, "rb") as audio:
        rate = audio.getframerate()
        if grammar_list is not None:
            rec = KaldiRecognizer(model, rate, json.dumps(grammar_list, ensure_ascii=False))
        else:
            rec = KaldiRecognizer(model, rate)
        parts = []
        while True:
            frames = audio.readframes(4000)
            if not frames:
                break
            if rec.AcceptWaveform(frames):
                txt = json.loads(rec.Result()).get("text", "")
                if txt:
                    parts.append(txt)
        final_txt = json.loads(rec.FinalResult()).get("text", "")
        if final_txt:
            parts.append(final_txt)
        return " ".join(parts).strip()


def handle_asr(req: dict) -> dict:
    t0 = time.perf_counter()
    lang = req.get("lang", "ru")[:2].lower()
    if lang not in MODEL_DIRS:
        lang = "ru"
    src_path = req["audioPath"]

    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        pcm_path = tmp.name

    try:
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-loglevel",
                "error",
                "-i",
                src_path,
                "-ar",
                "16000",
                "-ac",
                "1",
                "-c:a",
                "pcm_s16le",
                pcm_path,
            ],
            check=True,
        )
        with wave.open(pcm_path, "rb") as w:
            duration_sec = round(w.getnframes() / float(w.getframerate() or 16000), 2)

        model = get_model(lang)
        guided_text = run_vosk_pass(model, pcm_path, DOMAIN_PHRASES.get(lang))
        free_text = "" if guided_text else run_vosk_pass(model, pcm_path, None)
        chosen = guided_text if guided_text else free_text
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)
        return {
            "ok": True,
            "text": chosen,
            "rawText": free_text,
            "durationSec": max(0.2, duration_sec),
            "latencyMs": latency_ms,
            "lang": lang,
            "engine": "vosk-offline",
        }
    finally:
        if os.path.exists(pcm_path):
            os.unlink(pcm_path)


def handle_tts(req: dict) -> dict:
    t0 = time.perf_counter()
    lang = req.get("lang", "ru")[:2].lower()
    voice = {"ru": "ru", "en": "en", "it": "it"}.get(lang, "ru")
    text = (req.get("text") or "").strip()[:360]
    out_path = req["outPath"]
    subprocess.run(
        ["espeak-ng", "-v", voice, "-s", "168", "-w", out_path, text or "OK"],
        check=True,
    )
    with wave.open(out_path, "rb") as w:
        duration_sec = round(w.getnframes() / float(w.getframerate() or 22050), 2)
    latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    return {
        "ok": True,
        "durationSec": max(0.2, duration_sec),
        "latencyMs": latency_ms,
        "engine": "espeak-ng-offline",
    }


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            cmd = req.get("cmd")
            if cmd == "asr":
                res = handle_asr(req)
            elif cmd == "tts":
                res = handle_tts(req)
            elif cmd == "ping":
                res = {"ok": True, "models": list(MODEL_DIRS.keys())}
            else:
                res = {"ok": False, "error": f"Unknown cmd: {cmd}"}
        except Exception as exc:
            res = {"ok": False, "error": str(exc)}
        res["id"] = req_id
        sys.stdout.write(json.dumps(res, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
