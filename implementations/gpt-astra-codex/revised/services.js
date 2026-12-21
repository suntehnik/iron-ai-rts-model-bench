import { context, requestAgent } from './agent.js';
export class Meter {
  constructor(balance = 100, limit = 40) {
    this.balance = balance;
    this.limit = limit;
    this.spent = 0;
    this.rows = Array.from({ length: 4 }, () => ({
      calls: 0,
      input: 0,
      output: 0,
      seconds: 0,
      delay: 0,
      paid: 0,
    }));
    this.ids = new Set();
  }
  get left() {
    return Math.min(this.balance, this.limit - this.spent);
  }
  check(price) {
    if (price > this.left) throw Error('Лимит ИИ исчерпан. Продолжаю последний план');
  }
  charge(service, id, start, input = 0, output = 0, seconds = 0) {
    if (this.ids.has(id)) return;
    const price = service < 2 ? Math.ceil((input + output) / 1000) : Math.ceil(seconds / 5);
    this.check(price);
    this.ids.add(id);
    this.spent += price;
    this.balance -= price;
    let row = this.rows[service];
    row.paid += price;
    row.input += input;
    row.output += output;
    row.seconds += seconds;
    row.calls++;
    row.delay += performance.now() - start;
  }
}
export async function order(m, meter, text, draft, lang) {
  const start = performance.now(),
    ctx = context(m, 0, text, lang, draft);
  const tokens = (value) => Math.ceil(JSON.stringify(value).length / 3);
  meter.check(Math.ceil(tokens(ctx) / 1000));
  const result = await requestAgent(ctx);
  meter.charge(result.type === 'tactic' ? 1 : 0, Symbol(), start, tokens(ctx), tokens(result));
  return result;
}
async function post(kind, lang, body) {
  const res = await fetch('/' + kind + '?' + lang, {
    method: 'POST',
    body,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw Error('Сервис речи недоступен');
  return res;
}
export async function speak(meter, phrase, lang) {
  const start = performance.now();
  meter.check(1);
  const blob = await (await post('tts', lang, phrase)).blob();
  meter.charge(3, Symbol(), start, 0, 0, (blob.size - 44) / 44100);
  const player = new Audio(URL.createObjectURL(blob));
  player.onended = () => URL.revokeObjectURL(player.src);
  await player.play();
}
export class Recorder {
  async start(end) {
    if (!navigator.mediaDevices?.getUserMedia) throw Error('Микрофон недоступен. Используйте localhost');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, autoGainControl: false, noiseSuppression: false, echoCancellation: false },
    });
    this.stream = stream;
    try {
      const ac = (this.ac = new AudioContext());
      await ac.resume();
      const node = ac.createScriptProcessor(2048, 1, 1);
      let chunks = (this.chunks = []),
        voiced = 0;
      node.onaudioprocess = (e) => {
        const a = e.inputBuffer.getChannelData(0).slice();
        chunks.push(a);
        if (a.some((x) => Math.abs(x) > 0.035)) voiced = chunks.length;
        if (voiced > 0 && (chunks.length - voiced) * 2048 > ac.sampleRate * 1.25) end();
      };
      ac.createMediaStreamSource(stream).connect(node);
      node.connect(ac.destination);
      this.timer = setTimeout(end, 12000);
    } catch (e) {
      this.close();
      throw e;
    }
  }
  close() {
    clearTimeout(this.timer);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ac?.close();
  }
  async stop(meter, lang) {
    const start = performance.now(),
      rate = this.ac.sampleRate;
    this.close();
    const source = new Float32Array(this.chunks.length * 2048);
    this.chunks.forEach((v, i) => source.set(v, i * 2048));
    if (!source.length) throw Error('Нет записи');
    // Let Web Audio filter out frequencies above 8 kHz before downsampling to Vosk's rate.
    const renderer = new OfflineAudioContext(1, Math.ceil((source.length * 16000) / rate), 16000);
    const input = renderer.createBufferSource();
    input.buffer = renderer.createBuffer(1, source.length, rate);
    input.buffer.copyToChannel(source, 0);
    input.connect(renderer.destination);
    input.start();
    const samples = (await renderer.startRendering()).getChannelData(0);
    const pcm = Int16Array.from(samples, (x) => Math.round(32767 * Math.max(-1, Math.min(1, x))));
    meter.check(Math.ceil(pcm.length / 80000));
    const text = await (await post('asr', lang, pcm)).text();
    if (!text.trim()) throw Error('Не расслышал приказ');
    meter.charge(2, Symbol(), start, 0, 0, pcm.length / 16000);
    return text;
  }
}
