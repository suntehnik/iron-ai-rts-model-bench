#!/usr/bin/env python
"""Long-lived offline ASR worker (vosk). Protocol: JSON lines on stdin/stdout.

Request : {"id": 1, "lang": "ru"|"en"|"it", "path": "/tmp/x.pcm"}   (16 kHz mono s16le raw file)
          or {"id": 1, "lang": "ru", "b64": "<base64 pcm>"}
          {"id": 2, "cmd": "ping"} | {"cmd": "warm", "lang": "ru"} | {"cmd": "exit"}
Response: {"id": 1, "ok": true, "text": "...", "ms": 123, "audioSec": 3.0}
          {"id": 1, "ok": false, "error": "..."}
A first line {"ready": true, "langs": [...]} is written when the worker has started.
Models load lazily per language and stay cached. Run: /opt/web-game/venv/bin/python tools/asr_worker.py
"""
import base64
import json
import os
import sys
import time

MODEL_ROOT = os.environ.get("VOSK_MODEL_ROOT", "/opt/web-game/models/vosk")
MODEL_DIRS = {
    "ru": "vosk-model-small-ru-0.22",
    "en": "vosk-model-small-en-us-0.15",
    "it": "vosk-model-small-it-0.22",
}
RATE = 16000
CHUNK = 8000 * 2  # bytes (0.5 s)

_models = {}


def available_langs():
    return [k for k, d in MODEL_DIRS.items() if os.path.isdir(os.path.join(MODEL_ROOT, d))]


def get_model(lang):
    if lang not in MODEL_DIRS:
        raise ValueError("unsupported language: %s" % lang)
    if lang not in _models:
        from vosk import Model, SetLogLevel
        SetLogLevel(-1)
        path = os.path.join(MODEL_ROOT, MODEL_DIRS[lang])
        if not os.path.isdir(path):
            raise FileNotFoundError("model missing: " + path)
        _models[lang] = Model(path)
    return _models[lang]


def recognise(lang, pcm):
    from vosk import KaldiRecognizer
    rec = KaldiRecognizer(get_model(lang), RATE)
    for i in range(0, len(pcm), CHUNK):
        rec.AcceptWaveform(pcm[i:i + CHUNK])
    return json.loads(rec.FinalResult()).get("text", "").strip()


def handle(req):
    cmd = req.get("cmd")
    if cmd == "ping":
        return {"ok": True, "langs": available_langs(), "loaded": sorted(_models)}
    if cmd == "warm":
        get_model(req.get("lang", "ru"))
        return {"ok": True}
    t0 = time.time()
    lang = req.get("lang", "ru")
    if "path" in req:
        with open(req["path"], "rb") as f:
            pcm = f.read()
    elif "b64" in req:
        pcm = base64.b64decode(req["b64"])
    else:
        raise ValueError("no audio: need 'path' or 'b64'")
    if len(pcm) % 2:
        pcm = pcm[:-1]
    text = recognise(lang, pcm)
    return {"ok": True, "text": text, "ms": round((time.time() - t0) * 1000), "audioSec": round(len(pcm) / 2 / RATE, 3)}


def main():
    out = sys.stdout
    out.write(json.dumps({"ready": True, "langs": available_langs()}) + "\n")
    out.flush()
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        rid = None
        try:
            req = json.loads(line)
            rid = req.get("id")
            if req.get("cmd") == "exit":
                break
            res = handle(req)
        except Exception as e:  # keep the worker alive on any per-request failure
            res = {"ok": False, "error": "%s: %s" % (type(e).__name__, e)}
        res["id"] = rid
        out.write(json.dumps(res, ensure_ascii=False) + "\n")
        out.flush()


if __name__ == "__main__":
    main()
