"""Local static server and offline microphone transcription."""
import argparse
import io
import json
import os
import subprocess
import threading
import wave
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from vosk import KaldiRecognizer, Model, SetLogLevel

from vocabulary import GRAMMAR

ROOT = Path(__file__).resolve().parent
MODELS = Path(os.environ.get("VOSK_MODELS", "/opt/web-game/models/vosk"))
VERSIONS = {"ru": "ru-0.22", "en": "en-us-0.15", "it": "it-0.22"}
loaded_models = {}
model_lock = threading.Lock()
SetLogLevel(-1)


def transcribe(payload, language):
    wav = subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "pipe",
         "-i", "pipe:0", "-t", "20",
         "-ar", "16000", "-ac", "1", "-f", "wav", "pipe:1"],
        input=payload, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        timeout=15, check=True,
    ).stdout
    with model_lock:
        if language not in loaded_models:
            loaded_models[language] = Model(str(MODELS / f"vosk-model-small-{VERSIONS[language]}"))
    recognizer = KaldiRecognizer(
        loaded_models[language], 16000, json.dumps(GRAMMAR[language], ensure_ascii=False),
    )
    fragments = []
    with wave.open(io.BytesIO(wav), "rb") as audio:
        while frames := audio.readframes(4000):
            if recognizer.AcceptWaveform(frames):
                fragments.append(json.loads(recognizer.Result())["text"])
    fragments.append(json.loads(recognizer.FinalResult())["text"])
    return " ".join(word for part in fragments for word in part.split() if word != "[unk]")


class Handler(SimpleHTTPRequestHandler):
    def reply(self, status, data):
        body = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        target = urlsplit(self.path)
        if target.path != "/api/transcribe":
            self.reply(404, {"error": "endpoint"})
            return
        language = parse_qs(target.query).get("lang", ["ru"])[0]
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if not 0 < length <= 4_000_000 or language not in VERSIONS:
            self.reply(400, {"error": "input"})
            return
        try:
            transcript = transcribe(self.rfile.read(length), language)
        except (OSError, ValueError, RuntimeError, wave.Error, subprocess.SubprocessError) as error:
            self.log_error("Transcription failed: %s", error)
            self.reply(422, {"error": "audio"})
            return
        self.reply(200, {"text": transcript})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    with ThreadingHTTPServer((args.host, args.port), partial(Handler, directory=ROOT / "public")) as server:
        print(f"Мехфронт · http://{args.host}:{server.server_port}", flush=True)
        server.serve_forever()
