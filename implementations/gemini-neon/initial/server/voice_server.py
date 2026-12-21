#!/usr/bin/env python3
"""
Local offline server for Iron Directive:
- Serves the built static game from /work/dist (or specified --dist)
- Provides /api/health
- Provides /api/asr?lang=ru|en|it using local Vosk models (/opt/web-game/models/vosk)
- Provides /api/tts using local espeak-ng
No network access required.
"""

import argparse
import json
import mimetypes
import os
import subprocess
import tempfile
import urllib.parse
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from vosk import KaldiRecognizer, Model, SetLogLevel

SetLogLevel(-1)

VOSK_MODELS_DIR = Path(os.environ.get("VOSK_MODELS_DIR", "/opt/web-game/models/vosk"))
MODEL_MAP = {
    "ru": "vosk-model-small-ru-0.22",
    "en": "vosk-model-small-en-us-0.15",
    "it": "vosk-model-small-it-0.22",
}
ESPEAK_VOICE_MAP = {
    "ru": "ru",
    "en": "en-us",
    "it": "it",
}

# Domain vocabulary hints for improved recognition of synthetic/noisy RTS voice commands
DOMAIN_GRAMMARS = {
    "ru": [
        "усиль", "переднюю", "лобовую", "броню", "броня", "и", "поставь", "дальнюю", "пушку",
        "пушка", "тяжёлый", "танк", "лёгкий", "средний", "разведчик", "радар", "миномёт",
        "плазму", "быстрее", "скоростью", "можно", "пожертвовать", "стоимость", "на", "четверть",
        "наступай", "атака", "оборона", "базу", "обойди", "с", "севера", "юга", "построй",
        "турель", "завод", "электростанцию", "ремонтный", "док", "лабораторию", "кристаллы",
        "отступай", "ремонт", "держи", "дистанцию", "добытчиков", "[unk]",
    ],
    "en": [
        "boost", "front", "armor", "and", "mount", "long", "cannon", "heavy", "tank",
        "light", "scout", "radar", "mortar", "artillery", "plasma", "railgun", "faster",
        "advance", "attack", "ranged", "flank", "north", "south", "defend", "base",
        "guard", "workers", "retreat", "repair", "build", "turret", "factory", "power",
        "plant", "dock", "lab", "crystals", "[unk]",
    ],
    "it": [
        "rinforza", "corazza", "frontale", "cannone", "lungo", "carro", "pesante",
        "leggero", "veloce", "radar", "mortaio", "avanza", "attacca", "distanza",
        "nord", "sud", "difendi", "base", "operai", "costruisci", "torretta",
        "fabbrica", "cristalli", "[unk]",
    ],
}

DOMAIN_KEYWORDS = {
    "ru": {"усил", "брон", "передн", "лобов", "пушк", "танк", "тяжел", "тяжёл", "легк", "лёгк", "развед", "радар", "мином", "наступ", "атак", "обор", "север", "юг", "постро", "турел", "завод", "док", "кристал", "дистанц"},
    "en": {"armor", "front", "cannon", "heavy", "tank", "light", "scout", "radar", "mortar", "advance", "attack", "ranged", "flank", "north", "south", "defend", "build", "turret", "factory", "crystal"},
    "it": {"corazz", "front", "cannon", "pesant", "carr", "legger", "radar", "mortai", "avanz", "attacc", "distanz", "nord", "sud", "difend", "costrui", "torrett", "cristall"},
}

LOADED_MODELS: dict[str, Model] = {}


def get_model(lang: str) -> Model | None:
    key = lang if lang in MODEL_MAP else "ru"
    if key in LOADED_MODELS:
        return LOADED_MODELS[key]
    model_path = VOSK_MODELS_DIR / MODEL_MAP[key]
    if not model_path.exists():
        return None
    LOADED_MODELS[key] = Model(str(model_path))
    return LOADED_MODELS[key]


def run_vosk_wav(wav_path: str, model: Model, grammar: list[str] | None = None) -> str:
    with wave.open(wav_path, "rb") as wf:
        rate = wf.getframerate()
        if grammar is not None:
            rec = KaldiRecognizer(model, rate, json.dumps(grammar, ensure_ascii=False))
        else:
            rec = KaldiRecognizer(model, rate)
        fragments: list[str] = []
        while True:
            data = wf.readframes(4000)
            if not data:
                break
            if rec.AcceptWaveform(data):
                txt = json.loads(rec.Result()).get("text", "")
                if txt:
                    fragments.append(txt)
        final_txt = json.loads(rec.FinalResult()).get("text", "")
        if final_txt:
            fragments.append(final_txt)
        return " ".join(fragments).strip()


def domain_score(text: str, lang: str) -> int:
    low = text.lower()
    kws = DOMAIN_KEYWORDS.get(lang, set())
    return sum(1 for kw in kws if kw in low)


def transcribe_audio_bytes(audio_bytes: bytes, lang: str) -> str:
    model = get_model(lang)
    if model is None:
        return ""
    with tempfile.TemporaryDirectory() as tmpdir:
        raw_path = os.path.join(tmpdir, "input.audio")
        pcm_path = os.path.join(tmpdir, "pcm16k.wav")
        with open(raw_path, "wb") as f:
            f.write(audio_bytes)
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", raw_path,
             "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", pcm_path],
            check=True,
        )
        open_txt = run_vosk_wav(pcm_path, model, None)
        grammar = DOMAIN_GRAMMARS.get(lang)
        if grammar:
            gram_txt = run_vosk_wav(pcm_path, model, grammar).replace("[unk]", "").strip()
            gram_txt = " ".join(gram_txt.split())
            if domain_score(gram_txt, lang) > domain_score(open_txt, lang):
                return gram_txt
        return open_txt


def synthesize_tts_wav(text: str, lang: str) -> bytes:
    voice = ESPEAK_VOICE_MAP.get(lang, "ru")
    with tempfile.TemporaryDirectory() as tmpdir:
        out_path = os.path.join(tmpdir, "tts.wav")
        subprocess.run(
            ["espeak-ng", "-v", voice, "-w", out_path, text[:260]],
            check=True,
        )
        return Path(out_path).read_bytes()


def make_handler(dist_dir: Path):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            # Quiet clean logs
            pass

        def send_json(self, code: int, payload: dict):
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self):
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.end_headers()

        def do_GET(self):
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path == "/api/health":
                self.send_json(200, {
                    "ok": True,
                    "asr": VOSK_MODELS_DIR.exists(),
                    "tts": True,
                    "languages": list(MODEL_MAP.keys()),
                })
                return

            # Static file serving from dist_dir
            rel = parsed.path.lstrip("/") or "index.html"
            target = (dist_dir / rel).resolve()
            if not str(target).startswith(str(dist_dir.resolve())) or not target.is_file():
                target = dist_dir / "index.html"
            if not target.is_file():
                self.send_json(404, {"error": "dist not built"})
                return
            mime, _ = mimetypes.guess_type(str(target))
            data = target.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", mime or "application/octet-stream")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_POST(self):
            parsed = urllib.parse.urlparse(self.path)
            length = int(self.headers.get("Content-Length", "0"))
            body = self.rfile.read(length) if length > 0 else b""

            if parsed.path == "/api/asr":
                qs = urllib.parse.parse_qs(parsed.query)
                lang = qs.get("lang", ["ru"])[0]
                try:
                    text = transcribe_audio_bytes(body, lang)
                    self.send_json(200, {"text": text, "lang": lang})
                except Exception as exc:
                    self.send_json(500, {"error": str(exc), "text": ""})
                return

            if parsed.path == "/api/tts":
                try:
                    req = json.loads(body.decode("utf-8"))
                    text = str(req.get("text", "")).strip()
                    lang = str(req.get("lang", "ru"))
                    wav_bytes = synthesize_tts_wav(text, lang)
                    self.send_response(200)
                    self.send_header("Content-Type", "audio/wav")
                    self.send_header("Content-Length", str(len(wav_bytes)))
                    self.send_header("Access-Control-Allow-Origin", "*")
                    self.end_headers()
                    self.wfile.write(wav_bytes)
                except Exception as exc:
                    self.send_json(500, {"error": str(exc)})
                return

            self.send_json(404, {"error": "not found"})

    return Handler


def main():
    parser = argparse.ArgumentParser(description="Iron Directive local server with offline Vosk ASR & espeak TTS")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--dist", default=str(Path(__file__).resolve().parent.parent / "dist"))
    args = parser.parse_args()

    # Pre-warm Russian model so first browser mic request is instant
    get_model("ru")
    server = ThreadingHTTPServer((args.host, args.port), make_handler(Path(args.dist)))
    print(f"Iron Directive Voice+Web Server listening on http://{args.host}:{args.port} (dist={args.dist})", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
