"""Локальное распознавание речи (Vosk). Протокол: строка JSON {id, lang, wav(base64)} -> строка JSON {id, text, sec}."""
import base64, io, json, os, sys, wave
from vosk import KaldiRecognizer, Model, SetLogLevel

SetLogLevel(-2)
ROOT = os.environ.get("VOSK_MODELS", "/opt/web-game/models/vosk")
NAMES = {"ru": "vosk-model-small-ru-0.22", "en": "vosk-model-small-en-us-0.15", "it": "vosk-model-small-it-0.22"}
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "grammar.json"), encoding="utf-8") as f:
    GRAMMAR = json.load(f)
models = {}


def grammar(lang, model):
    """Слова вне словаря модели выбрасываем заранее: иначе Vosk засоряет stderr предупреждениями."""
    out = [" ".join(w for w in p.split() if model.vosk_model_find_word(w) >= 0) for p in GRAMMAR[lang]["phrases"]]
    return json.dumps(sorted({p for p in out if p}) + ["[unk]"], ensure_ascii=False)


def recognize(lang, wav):
    if lang not in models:
        m = Model(os.path.join(ROOT, NAMES[lang]))
        models[lang] = (m, grammar(lang, m))
    model, gr = models[lang]
    with wave.open(io.BytesIO(wav)) as w:
        if w.getnchannels() != 1 or w.getsampwidth() != 2:
            raise ValueError("нужен моно PCM16")
        rate, n = w.getframerate(), min(w.getnframes(), (len(wav) - 44) // 2)  # потоковый WAV врёт о длине
        if n > rate * 20:
            raise ValueError("запись длиннее 20 секунд")
        rec = KaldiRecognizer(model, rate, gr)
        parts = []
        while True:
            data = w.readframes(4000)
            if not data:
                break
            if rec.AcceptWaveform(data):
                parts.append(json.loads(rec.Result())["text"])
        parts.append(json.loads(rec.FinalResult())["text"])
    text = " ".join(p for p in parts if p).replace("[unk]", " ")
    text = " ".join(text.split())
    for a, b in GRAMMAR[lang]["fix"]:
        text = text.replace(a, b)
    return text, n / rate


print(json.dumps({"ready": [k for k, v in NAMES.items() if os.path.isdir(os.path.join(ROOT, v))]}), flush=True)
for line in sys.stdin:
    req = {}
    try:
        req = json.loads(line)
        text, sec = recognize(req["lang"], base64.b64decode(req["wav"]))
        print(json.dumps({"id": req["id"], "text": text, "sec": sec}, ensure_ascii=False), flush=True)
    except Exception as e:  # ошибка одного запроса не должна ронять распознаватель
        print(json.dumps({"id": req.get("id"), "error": str(e)}, ensure_ascii=False), flush=True)
