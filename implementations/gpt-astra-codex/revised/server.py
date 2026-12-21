"""Local-only static game server with Vosk ASR and eSpeak voice replies."""
import json
import os
import subprocess
import threading
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from functools import lru_cache
import vosk

vosk.SetLogLevel(-1)
langs={'ru':'ru-0.22','en':'en-us-0.15','it':'it-0.22'}
grammar={
 'ru': 'усиль переднюю броню и поставь дальнюю пушку наступай отступай оборона дальняя атака скорость броня добавь больше меньше сделай быстрее медленнее укрепи тяжёлую лёгкую двигатель привод запускай партию роботов танков пушек шасси вперёд назад защищай базу держи дистанцию лёгкое тяжёлое среднее поставь автомат плазму радар повтор выпуск выпусти робота рабочего построй завод генератор турель ремонтный док на передовой севере юге один два три четыре пять шесть семь восемь девять десять атакуй штаб противника обход фланга охраняй рабочих',
 'en':'attack retreat defense ranged advance hold distance guard workers flank produce three robots heavy light armor more front cannon long range fast turbo repeat build factory generator turret worker radar plasma',
 'it':'attacca ritirata difendi avanti distanza proteggi fianco produci tre robot pesante leggero corazza frontale cannone veloce turbo ripeti costruisci fabbrica generatore torretta minatore radar plasma'}


@lru_cache(3)
def model(lang):
    path = os.environ.get('VOSK_PATH', '/opt/web-game/models/vosk')
    return vosk.Model(path + '/vosk-model-small-' + langs[lang])


def recognize(data, lang):
    words = []
    hints = json.dumps([grammar[lang]], ensure_ascii=False)
    rec = vosk.KaldiRecognizer(model(lang), 16000, hints)
    for i in range(0, len(data), 8000):
        if rec.AcceptWaveform(data[i:i+8000]):
            words.append(json.loads(rec.Result())['text'])
    words.append(json.loads(rec.FinalResult())['text'])
    return ' '.join(filter(None, words))


def speak(data, lang):
    out = subprocess.check_output(
        ['espeak-ng', '-v', lang, '-s', '156', '--stdout', '--stdin'],
        input=data[:600], timeout=5
    )
    # Streaming eSpeak output has placeholder lengths. Supply actual WAV sizes.
    header = out[:4] + (len(out)-8).to_bytes(4, 'little') + out[8:40]
    return header + (len(out)-44).to_bytes(4, 'little') + out[44:]


class Handler(SimpleHTTPRequestHandler):
    def do_POST(self):
        try:
            path, lang = self.path.split('?')
            length = int(self.headers.get('Content-Length', 0))
            if lang not in langs or not 0 < length <= 640000:
                raise ValueError()
            data = self.rfile.read(length)
            if path == '/asr' and length % 2 == 0:
                body = recognize(data, lang).encode()
                mime = 'text/plain; charset=utf-8'
            elif path == '/tts':
                body = speak(data, lang)
                mime = 'audio/wav'
            else:
                raise ValueError()
        except (ValueError, KeyError):
            return self.send_error(400)
        except Exception as error:
            self.log_error('%s', error)
            return self.send_error(503)
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == '__main__':
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    port = int(os.environ.get('PORT', '8000'))
    with ThreadingHTTPServer(('127.0.0.1', port), Handler) as server:
        print(f'http://127.0.0.1:{port}', flush=True)
        threading.Thread(target=model, args=('ru',), daemon=True).start()
        server.serve_forever()
