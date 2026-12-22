#!/usr/bin/env python3
"""Local game server: static files from dist/, offline speech recognition (Vosk) and a proxy
to an OpenAI-compatible LLM. Standard library only; Vosk is optional.

Environment:
  VOSK_MODEL_DIR   directory with vosk-model-small-{ru,en-us,it}-*  (default /opt/web-game/models/vosk or ./models)
  LLM_BASE_URL     e.g. https://host/v1          (without it the LLM endpoint is disabled)
  LLM_API_KEY      sent as a Bearer token, never exposed to the browser
  LLM_MODEL        model name, e.g. a small Qwen
"""
import argparse
import io
import json
import os
import sys
import threading
import urllib.request
import wave
from collections import OrderedDict
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent.parent
MAX_AUDIO = 2_000_000  # about a minute of 16 kHz mono
MAX_JSON = 64_000
MAX_DRAIN = 8_000_000  # how much of a refused upload is read before answering
MODEL_PREFIX = {"ru": "vosk-model-small-ru", "en": "vosk-model-small-en-us", "it": "vosk-model-small-it"}


def find_models():
    dirs = [os.environ.get("VOSK_MODEL_DIR"), str(ROOT / "models"), "/opt/web-game/models/vosk"]
    found = {}
    for base in filter(None, dirs):
        for lang, prefix in MODEL_PREFIX.items():
            for path in sorted(Path(base).glob(prefix + "-*")):
                found.setdefault(lang, path)
    return found


class Recognizer:
    """Loads Vosk models on first use and recognises each clip twice."""

    def __init__(self):
        self.lock = threading.Lock()
        self.models = {}
        try:
            import vosk  # noqa: PLC0415

            vosk.SetLogLevel(-1)
            self.vosk = vosk
            self.paths = find_models()
        except ImportError:
            self.vosk = None
            self.paths = {}
        self.grammar = json.loads((Path(__file__).parent / "grammar.json").read_text(encoding="utf-8"))

    def languages(self):
        return sorted(self.paths)

    def model(self, lang):
        with self.lock:
            if lang not in self.models:
                model = self.vosk.Model(str(self.paths[lang]))
                source = self.grammar[lang]

                def known(text):
                    return " ".join(w for w in text.split() if model.vosk_model_find_word(w) >= 0)

                # whole commands keep their word order; single words cover everything else
                entries = [known(p) for p in source["phrases"]]
                entries += [w for w in sorted(set(source["words"].split())) if known(w)]
                grammar = json.dumps([e for e in entries if e] + ["[unk]"], ensure_ascii=False)
                self.models[lang] = (model, grammar)
            return self.models[lang]

    def transcribe(self, lang, data):
        with wave.open(io.BytesIO(data)) as audio:
            if audio.getnchannels() != 1 or audio.getsampwidth() != 2:
                raise ValueError("expected 16-bit mono WAV")
            rate = audio.getframerate()
            if not 8000 <= rate <= 48000:
                raise ValueError("unsupported sample rate")
            frames = audio.readframes(audio.getnframes())
        model, grammar = self.model(lang)

        def run(*extra):
            rec = self.vosk.KaldiRecognizer(model, rate, *extra)
            parts = []
            for i in range(0, len(frames), 8000):
                if rec.AcceptWaveform(frames[i : i + 8000]):
                    parts.append(json.loads(rec.Result()).get("text", ""))
            parts.append(json.loads(rec.FinalResult()).get("text", ""))
            return " ".join(p for p in parts if p).replace("[unk]", "").strip()

        return {"free": run(), "grammar": run(grammar)}


class LlmProxy:
    """One upstream call per request id: a technical retry gets the cached answer."""

    def __init__(self):
        self.base = os.environ.get("LLM_BASE_URL", "").rstrip("/")
        self.key = os.environ.get("LLM_API_KEY", "")
        self.model = os.environ.get("LLM_MODEL", "")
        self.cache = OrderedDict()
        self.pending = {}
        self.lock = threading.Lock()

    @property
    def enabled(self):
        return bool(self.base and self.model)

    def complete(self, request_id, messages):
        with self.lock:
            if request_id in self.cache:
                return self.cache[request_id]
            gate = self.pending.setdefault(request_id, threading.Lock())
        with gate:
            with self.lock:
                if request_id in self.cache:
                    return self.cache[request_id]
            body = json.dumps(
                {
                    "model": self.model,
                    "messages": messages,
                    "temperature": 0.2,
                    "max_tokens": 600,
                    "response_format": {"type": "json_object"},
                }
            ).encode()
            headers = {"Content-Type": "application/json"}
            if self.key:
                headers["Authorization"] = "Bearer " + self.key
            request = urllib.request.Request(self.base + "/chat/completions", data=body, headers=headers)
            with urllib.request.urlopen(request, timeout=20) as response:
                data = json.load(response)
            usage = data.get("usage") or {}
            result = {
                "text": data["choices"][0]["message"]["content"],
                "inputTokens": usage.get("prompt_tokens"),
                "outputTokens": usage.get("completion_tokens"),
            }
            with self.lock:
                self.cache[request_id] = result
                self.pending.pop(request_id, None)
                while len(self.cache) > 200:
                    self.cache.popitem(last=False)
            return result


class Handler(SimpleHTTPRequestHandler):
    recognizer: Recognizer
    llm: LlmProxy

    def log_message(self, fmt, *args):
        if "/api/" in (self.path or ""):
            sys.stderr.write("%s %s\n" % (self.command, fmt % args))

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def list_directory(self, path):
        self.send_error(404)
        return None

    def reply(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def refuse(self, status, message):
        """Answer without using the body. It is still read first (up to a bound), otherwise the
        client may see a broken pipe instead of the status."""
        try:
            left = min(int(self.headers.get("Content-Length", "0")), MAX_DRAIN)
        except ValueError:
            left = 0
        while left > 0:
            chunk = self.rfile.read(min(left, 65536))
            if not chunk:
                break
            left -= len(chunk)
        self.close_connection = True
        return self.reply(status, {"error": message})

    def local_host(self):
        """Refuse DNS-rebinding: the API only answers to a loopback Host name."""
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0].strip("[]")
        return host in ("127.0.0.1", "localhost", "::1") or host == self.server.server_address[0]

    def do_GET(self):
        if urlparse(self.path).path == "/api/health":
            if not self.local_host():
                return self.reply(403, {"error": "forbidden host"})
            return self.reply(200, {"asr": self.recognizer.languages(), "llm": self.llm.enabled})
        return super().do_GET()

    def do_POST(self):
        url = urlparse(self.path)
        # a custom header cannot be sent cross-origin without a preflight, which we never grant
        if not self.local_host() or self.headers.get("X-Foundry") != "1":
            return self.refuse(403, "forbidden")
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self.refuse(400, "bad length")
        limit = MAX_AUDIO if url.path == "/api/asr" else MAX_JSON
        if not 0 < length <= limit:
            return self.refuse(413, "body too large or empty")
        body = self.rfile.read(length)
        try:
            if url.path == "/api/asr":
                lang = parse_qs(url.query).get("lang", ["ru"])[0]
                if lang not in self.recognizer.languages():
                    return self.reply(503, {"error": "no speech model for this language"})
                return self.reply(200, self.recognizer.transcribe(lang, body))
            if url.path == "/api/llm":
                if not self.llm.enabled:
                    return self.reply(503, {"error": "LLM is not configured (LLM_BASE_URL, LLM_MODEL)"})
                data = json.loads(body)
                messages = data["messages"]
                if not isinstance(messages, list) or not all(
                    isinstance(m, dict) and m.get("role") in ("system", "user") and isinstance(m.get("content"), str)
                    for m in messages
                ):
                    return self.reply(400, {"error": "bad messages"})
                return self.reply(200, self.llm.complete(str(data["id"])[:80], messages))
        except (ValueError, KeyError, TypeError, wave.Error, EOFError) as error:
            return self.reply(400, {"error": f"bad request: {type(error).__name__}"})
        except OSError as error:
            return self.reply(502, {"error": f"upstream failed: {getattr(error, 'reason', type(error).__name__)}"})
        return self.reply(404, {"error": "not found"})


def make_server(host="127.0.0.1", port=8787, static=None):
    static = Path(static or ROOT / "dist")
    Handler.recognizer = Recognizer()
    Handler.llm = LlmProxy()
    return ThreadingHTTPServer((host, port), partial(Handler, directory=str(static)))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8787)
    parser.add_argument("--static", default=None, help="directory to serve (default: dist)")
    args = parser.parse_args()
    server = make_server(args.host, args.port, args.static)
    args.port = server.server_address[1]
    if not (Path(args.static or ROOT / "dist") / "index.html").exists():
        print("warning: no build found, run `npm run build` first", file=sys.stderr)
    voice = ", ".join(Handler.recognizer.languages()) or "off (install vosk and models)"
    print(f"Foundry Front: http://{args.host}:{args.port}/  voice: {voice}  LLM: {'on' if Handler.llm.enabled else 'off'}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
