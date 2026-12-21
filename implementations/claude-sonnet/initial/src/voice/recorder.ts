// Microphone capture -> 16 kHz mono Int16 PCM (what /api/asr expects).
const WORKLET = `class Tap extends AudioWorkletProcessor { process(inputs){ const c=inputs[0][0]; if(c) this.port.postMessage(c.slice(0)); return true; } } registerProcessor('tap', Tap);`;

export interface Recording { stop(): Promise<Int16Array>; cancel(): void }
export const MAX_SECONDS = 15;

export async function startRecording(onLevel?: (rms: number) => void, onAuto?: () => void): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false } });
  const AC: typeof AudioContext = (window as any).AudioContext || (window as any).webkitAudioContext;
  let ctx: AudioContext;
  try { ctx = new AC({ sampleRate: 16000 }); } catch { ctx = new AC(); }
  const src = ctx.createMediaStreamSource(stream);
  const chunks: Float32Array[] = [];
  let total = 0;
  const push = (f: Float32Array): void => {
    chunks.push(f); total += f.length;
    if (onLevel) { let s = 0; for (let i = 0; i < f.length; i++) s += f[i] * f[i]; onLevel(Math.sqrt(s / f.length)); }
    if (total >= MAX_SECONDS * ctx.sampleRate && onAuto) onAuto();
  };
  let node: AudioNode;
  try {
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
    await ctx.audioWorklet.addModule(url);
    const wn = new AudioWorkletNode(ctx, 'tap');
    wn.port.onmessage = e => push(e.data as Float32Array);
    node = wn;
  } catch {
    const sp = ctx.createScriptProcessor(4096, 1, 1);
    sp.onaudioprocess = e => push(new Float32Array(e.inputBuffer.getChannelData(0)));
    node = sp;
  }
  const mute = ctx.createGain(); mute.gain.value = 0;
  src.connect(node); node.connect(mute); mute.connect(ctx.destination);
  const cleanup = (): void => { try { stream.getTracks().forEach(t => t.stop()); node.disconnect(); src.disconnect(); void ctx.close(); } catch { /* ignore */ } };
  return {
    cancel: cleanup,
    stop: async () => {
      const rate = ctx.sampleRate;
      cleanup();
      const all = new Float32Array(total);
      let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
      return toPcm16k(all, rate);
    },
  };
}

export function toPcm16k(f: Float32Array, rate: number): Int16Array {
  let data = f;
  if (rate !== 16000) {
    const ratio = rate / 16000, n = Math.floor(f.length / ratio);
    data = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const p = i * ratio, i0 = Math.floor(p), fr = p - i0;
      data[i] = f[i0] * (1 - fr) + (f[Math.min(f.length - 1, i0 + 1)] ?? 0) * fr;
    }
  }
  const out = new Int16Array(data.length);
  for (let i = 0; i < data.length; i++) out[i] = Math.max(-32768, Math.min(32767, Math.round(data[i] * 32767)));
  return out;
}
