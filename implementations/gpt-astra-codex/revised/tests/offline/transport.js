import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';

export const origin = 'http://127.0.0.1:8000';
export const launch = {
  env: { ...process.env, LD_PRELOAD: resolve('dist/test-ipc.so'), XDG_CACHE_HOME: resolve('dist/xdg') },
  args: ['--disable-gpu', '--single-process', '--no-zygote'],
};

// The host allows pipes but no loopback listener. Only game files and the real ASR POST
// are routed, with no audio, transcript, application code or DOM substitution.
export async function connect(page) {
  const http = spawn('/opt/web-game/venv/bin/python', ['tests/offline/http_stdio.py'], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const replies = createInterface({ input: http.stdout })[Symbol.asyncIterator]();
  const files = /^\/(?:[a-z0-9-]+\.(?:js|css)|assets\/atlas\.png|assets\/fonts\/[\w-]+\.woff2)?$/;
  await page.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname + url.search;
    if (
      url.origin !== origin ||
      !((req.method() === 'GET' && files.test(path)) || (req.method() === 'POST' && path === '/asr?ru'))
    ) {
      return route.abort('blockedbyclient');
    }
    const data = req.postDataBuffer()?.toString('base64') || '';
    http.stdin.write(JSON.stringify({ method: req.method(), path, data }) + '\n');
    const reply = await replies.next();
    if (reply.done) throw Error('Local HTTP handler exited before responding');
    const { status, headers, data: body } = JSON.parse(reply.value);
    await route.fulfill({ status, headers, body: Buffer.from(body, 'base64') });
  });
  return () => http.stdin.end();
}
