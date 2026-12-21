"""Feed the supplied audio to the same recognizer used by the game server."""
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from server import transcribe

print(json.dumps(transcribe((ROOT / "tests" / "command-ru.wav").read_bytes(), "ru"), ensure_ascii=False))
