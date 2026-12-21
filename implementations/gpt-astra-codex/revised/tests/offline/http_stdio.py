"""Feed each Chromium request to the application's real HTTP handler without a listening socket."""
import base64
import io
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from server import Handler


class Exchange:
    def __init__(self, request):
        body = base64.b64decode(request['data'])
        headers = (
            f"{request['method']} {request['path']} HTTP/1.0\r\n"
            f"Content-Length: {len(body)}\r\n\r\n"
        )
        self.source = io.BytesIO(headers.encode() + body)
        self.output = io.BytesIO()

    def makefile(self, mode, buffering):
        return self.source

    def sendall(self, data):
        self.output.write(data)

    def serve(self):
        Handler(self, ('127.0.0.1', 1), None)
        head, body = self.output.getvalue().split(b'\r\n\r\n', 1)
        status, *fields = head.decode('latin1').split('\r\n')
        return dict(status=int(status.split()[1]), headers=dict(f.split(': ', 1) for f in fields),
                    data=base64.b64encode(body).decode('ascii'))


for line in sys.stdin:
    print(json.dumps(Exchange(json.loads(line)).serve()), flush=True)
