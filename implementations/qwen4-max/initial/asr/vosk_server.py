#!/usr/bin/env python3
"""Offline ASR bridge: browser mic PCM (16 kHz mono s16le) over WebSocket -> Vosk.

Run: /opt/web-game/venv/bin/python asr/vosk_server.py [port]
No network calls leave the machine; models are local (/opt/web-game/models/vosk).
"""
import asyncio
import json
import sys
from pathlib import Path
from urllib.parse import urlparse, parse_qs

import websockets
from vosk import KaldiRecognizer, Model, SetLogLevel

SetLogLevel(-1)
MODELS_DIR = Path("/opt/web-game/models/vosk")
MODEL_PATHS = {
    "ru": MODELS_DIR / "vosk-model-small-ru-0.22",
    "en": MODELS_DIR / "vosk-model-small-en-us-0.15",
    "it": MODELS_DIR / "vosk-model-small-it-0.22",
}
_models: dict[str, Model] = {}

PHRASES = {
    "ru": [
        "усиль переднюю броню и поставь дальнобойную пушку",
        "больше брони меньше скорости", "усиль броню", "сделай машину быстрее",
        "дешёвые массовые роботы", "наступай", "обороняйся", "отступай",
        "рейд на рабочих", "охраняй рабочих", "дальнобойная атака держи дистанцию",
        "построй турель", "построй ремонтный док", "построй радар", "построй лабораторию",
        "построй пункт приёма", "построй завод", "построй электростанцию",
        "резерв кристаллов", "больше добытчиков", "производи компоненты", "запусти партию",
        "поставь плазму", "поставь рельсотрон", "поставь гаубицу", "реактивная броня",
    ],
    "en": [
        "reinforce the front armor and mount a long range cannon",
        "more armor less speed", "make it faster", "cheap mass robots",
        "attack", "defend", "retreat", "harass workers", "guard the workers",
        "long range attack keep distance", "build a turret", "build a repair dock",
        "build a radar", "build a laboratory", "build a forward depot", "build a factory",
        "build a power plant", "crystal reserve", "more workers", "produce components",
        "launch a batch", "plasma gun", "railgun", "howitzer", "reactive armor",
    ],
    "it": [
        "rinforza la corazza frontale e monta un cannone a lunga gittata",
        "più corazza meno velocità", "più veloce", "robot economici di massa",
        "attacca", "difendi", "ritirati", "incursione sui raccoglitori", "proteggi i raccoglitori",
        "attacco a distanza mantieni le distanze", "costruisci una torretta", "costruisci un dock",
        "costruisci un radar", "costruisci un laboratorio", "costruisci un deposito",
        "costruisci una fabbrica", "costruisci una centrale", "riserva di cristalli",
        "più raccoglitori", "produci componenti", "lancia un lotto", "plasma", "railgun", "obice",
        "corazza reattiva",
    ],
}


def get_model(lang: str) -> Model:
    if lang not in _models:
        _models[lang] = Model(str(MODEL_PATHS[lang]))
    return _models[lang]


async def handler(ws):
    qs = parse_qs(urlparse(ws.request.path).query)
    lang = (qs.get("lang", ["ru"])[0])[:2]
    if lang not in MODEL_PATHS:
        lang = "ru"
    model = await asyncio.get_event_loop().run_in_executor(None, get_model, lang)
    phrases = PHRASES[lang] + ["[unk]"]
    rec_g = KaldiRecognizer(model, 16000, json.dumps(phrases, ensure_ascii=False))
    rec_f = KaldiRecognizer(model, 16000)
    print(f"ASR session: {lang}", flush=True)
    try:
        async for msg in ws:
            if isinstance(msg, (bytes, bytearray)):
                done_g = rec_g.AcceptWaveform(msg)
                done_f = rec_f.AcceptWaveform(msg)
                if not done_g and not done_f:
                    partial = json.loads(rec_f.PartialResult()).get("partial", "")
                    if partial:
                        await ws.send(json.dumps({"partial": partial}, ensure_ascii=False))
                    continue
                g = json.loads(rec_g.Result() if done_g else rec_g.FinalResult()).get("text", "")
                f = json.loads(rec_f.Result() if done_f else rec_f.FinalResult()).get("text", "")
                g_clean = g.replace("[unk]", "").strip()
                text = g_clean if g_clean else f
                await ws.send(json.dumps({"text": text, "grammar": g, "free": f}, ensure_ascii=False))
                rec_g.Reset()
                rec_f.Reset()
            else:
                try:
                    cmd = json.loads(msg)
                    if cmd.get("eof"):
                        g = json.loads(rec_g.FinalResult()).get("text", "").replace("[unk]", "").strip()
                        f = json.loads(rec_f.FinalResult()).get("text", "")
                        await ws.send(json.dumps({"text": g or f, "free": f}, ensure_ascii=False))
                except json.JSONDecodeError:
                    pass
    except websockets.ConnectionClosed:
        pass


async def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    async with websockets.serve(handler, "127.0.0.1", port, max_size=2**22):
        print(f"Vosk ASR WebSocket on ws://127.0.0.1:{port}/?lang=ru|en|it", flush=True)
        await asyncio.Future()


if __name__ == "__main__":
    asyncio.run(main())
