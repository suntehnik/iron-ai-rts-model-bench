"""Run the supplied WAV through the same PCM interface as the browser."""
import subprocess,sys,json
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from server import recognize
def pcm(wav):
 return subprocess.check_output(['ffmpeg','-loglevel','error','-i','pipe:0','-ar','16000','-ac','1','-f','s16le','pipe:1'],input=wav)
wave=Path(__file__).with_name('command-ru.wav').read_bytes()
text=recognize(pcm(wave),'ru')
print(text,flush=True)
script="""import {fixture} from './agent.js'
console.log(JSON.stringify(fixture({text:process.argv[1]})))"""
def order(text):
 return json.loads(subprocess.check_output(['node','--input-type=module','-e',script,text]))
assert order(text)==dict(type="design",armor=1,gun=1)
for language,phrase in [('ru','наступай'),('en','advance attack'),('it','avanti attacca')]:
 audio=subprocess.check_output(['espeak-ng','--stdout','-s','135','-v',language,phrase])
 result=recognize(pcm(audio),language)
 print(language,result,flush=True)
 assert order(result)==dict(type='tactic',plan=0)

# Exercise HTTP parsing and response encoding without requiring a listening socket.
from io import BytesIO
from server import Handler
import wave as wavfile
class Request:
    def __init__(self, path, body):
        header = f'POST /{path} HTTP/1.0\r\nContent-Length: {len(body)}\r\n\r\n'.encode()
        self.source = BytesIO(header + body)
        self.out = BytesIO()
    def makefile(self, mode, buffering):
        return self.source
    def sendall(self, data):
        self.out.write(data)

for path,body,status in [
    ('asr?ru',pcm(wave),200),
    ('asr?xx',b'a',400),
    ('tts?ru','Партия в очереди'.encode(),200)
]:
    req=Request(path,body)
    Handler(req,('127.0.0.1',1),None)
    header,payload=req.out.getvalue().split(b'\r\n\r\n',1)
    assert header.startswith(f'HTTP/1.0 {status}'.encode())
    if path=='asr?ru':
        assert order(payload.decode())==dict(type='design',armor=1,gun=1)
    if path=='tts?ru':
        with wavfile.open(BytesIO(payload)) as wav:
            assert wav.getframerate()==22050 and wav.getnframes()>5000
print('Audio HTTP handlers OK')
