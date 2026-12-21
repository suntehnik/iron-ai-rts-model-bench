"""Check the real audio endpoint handler with WAV and browser-format audio."""
import io
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from server import Handler


class FixtureRequest(Handler):
    """Supply an in-memory request body and capture the handler's response."""

    def __init__(self, audio, content_type):
        self.path = "/api/transcribe?lang=ru"
        self.headers = {"Content-Length": str(len(audio)), "Content-Type": content_type}
        self.rfile = io.BytesIO(audio)

    def reply(self, status, data):
        self.status = status
        self.data = data

    def log_error(self, message, *args):
        print(message % args, file=sys.stderr)


def transcribe(audio, content_type):
    request = FixtureRequest(audio, content_type)
    request.do_POST()
    if request.status != 200:
        raise RuntimeError(f"{content_type}: HTTP {request.status}: {request.data}")
    return request.data["text"]


fixture = ROOT / "tests" / "command-ru.wav"
webm = subprocess.run(
    ["ffmpeg", "-nostdin", "-v", "error", "-i", str(fixture), "-af", "adelay=600:all=1,apad=pad_dur=0.9",
     "-ar", "48000", "-ac", "1", "-c:a", "libopus", "-f", "webm", "pipe:1"],
    stdout=subprocess.PIPE,
    check=True,
    timeout=15,
).stdout
print(json.dumps({
    "WAV": transcribe(fixture.read_bytes(), "audio/wav"),
    "WebM/Opus": transcribe(webm, "audio/webm;codecs=opus"),
}, ensure_ascii=False))
