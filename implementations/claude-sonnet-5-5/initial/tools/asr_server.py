#!/usr/bin/env python3
"""Локальный ASR-сервер на vosk (офлайн). POST /asr?lang=ru|en|it  — тело: PCM16 mono 16 кГц. Ответ: {"text": "..."}.
Запуск: /opt/web-game/venv/bin/python tools/asr_server.py  (модели: /opt/web-game/models/vosk)."""
import json, os, sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlparse, parse_qs
from vosk import Model, KaldiRecognizer, SetLogLevel

SetLogLevel(-1)
ROOT = os.environ.get("VOSK_MODELS", "/opt/web-game/models/vosk")
NAMES = {"ru": "vosk-model-small-ru-0.22", "en": "vosk-model-small-en-us-0.15", "it": "vosk-model-small-it-0.22"}
models = {}

def model(lang):
    if lang not in models:
        models[lang] = Model(os.path.join(ROOT, NAMES.get(lang, NAMES["en"])))
    return models[lang]

class H(BaseHTTPRequestHandler):
    def _send(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.end_headers()

    def do_POST(self):
        u = urlparse(self.path)
        if u.path not in ("/asr", "/api/asr"):
            return self._send(404, {"error": "not found"})
        q = parse_qs(u.query)
        lang = q.get("lang", ["ru"])[0]
        rate = int(q.get("rate", ["16000"])[0])
        n = int(self.headers.get("Content-Length", "0"))
        data = self.rfile.read(n)
        rec = KaldiRecognizer(model(lang), rate)
        rec.AcceptWaveform(data)
        self._send(200, {"text": json.loads(rec.FinalResult()).get("text", ""), "seconds": len(data) / 2 / rate})

    def log_message(self, *a):
        pass

if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    print(f"vosk ASR server on 127.0.0.1:{port}", flush=True)
    HTTPServer(("127.0.0.1", port), H).serve_forever()
