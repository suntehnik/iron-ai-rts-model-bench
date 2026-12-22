import type { Design } from '../sim/catalog.ts';
import type { BakeJob, BakeResult } from './bake.worker.ts';
import type { Spr } from './atlas.ts';
import { BAKE } from './atlas-spec.ts';
import { FRAMES, hullParts } from './units.ts';

const TAU = Math.PI * 2;
interface Set_ { key: string; kind: 'hull' | 'turret'; design: Design; side: 0 | 1; dirs: number; frames: number; spr: (Spr | null)[]; asked: Uint8Array; bytes: number; used: number; ready: number }
const mod = (a: number, n: number): number => ((a % n) + n) % n;

/**
 * Модели боевых машин печёт пул Web Worker по чертежу: каждая деталь проекта меняет спрайт.
 * Сначала идут редкие ракурсы, затем остальные; пока нужного нет, берётся ближайший готовый.
 */
export class RobotBank {
  private sets = new Map<string, Set_>(); private pool: { w: Worker; load: number }[] = []; private hot: [Set_, number][] = []; private cold: [Set_, number][] = [];
  private wait = new Map<number, (r: BakeResult) => void>(); private id = 0; private bytes = 0; baked = 0;
  constructor() {
    const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL('./bake.worker.ts', import.meta.url), { type: 'module' }), s = { w, load: 0 };
      w.onmessage = (e: MessageEvent<BakeResult>) => { s.load--; const f = this.wait.get(e.data.id); this.wait.delete(e.data.id); f?.(e.data); this.pump(); };
      w.onerror = (e) => { console.error('bake worker', e.message); };
      this.pool.push(s);
    }
  }
  get idle(): boolean { return !this.wait.size && !this.hot.length && !this.cold.length; }
  private send(j: Omit<BakeJob, 'id'>): Promise<BakeResult> {
    const s = this.pool.reduce((a, b) => (b.load < a.load ? b : a)), id = ++this.id;
    s.load++;
    return new Promise((ok) => { this.wait.set(id, ok); s.w.postMessage({ ...j, id } satisfies BakeJob); });
  }
  private pump(): void {
    while (this.pool.some((s) => s.load < 2)) {
      const q = this.hot.pop() ?? this.cold.shift();
      if (!q) return;
      const [s, i] = q;
      if (s.asked[i] === 2 || !this.sets.has(s.key)) continue;
      s.asked[i] = 2;
      const dir = Math.floor(i / s.frames);
      void this.send({ kind: s.kind, hull: hullParts(s.design), weapon: s.design.weapon, side: s.side, yaw: (dir / s.dirs) * TAU, frame: i % s.frames, scale: BAKE, ss: 2, shadow: s.kind === 'hull' }).then((r) => {
        if (!this.sets.has(s.key)) { r.bmp.close(); return; }
        s.spr[i] = { img: r.bmp, x: 0, y: 0, w: r.bmp.width, h: r.bmp.height, ax: r.ax, ay: r.ay };
        const b = r.bmp.width * r.bmp.height * 4; s.bytes += b; this.bytes += b; s.ready++; this.baked++;
      });
    }
  }
  private set(kind: 'hull' | 'turret', d: Design, side: 0 | 1): Set_ {
    const legs = d.drive === 'legs';
    const key = kind === 'hull' ? `h${side}/${d.chassis}/${d.drive}/${d.engine}/${d.armorFront}/${d.armorSide}/${d.cooling}/${d.module}` : `t${side}/${d.chassis}/${d.weapon}/${d.armorFront}/${legs}/${d.module === 'radar'}`;
    let s = this.sets.get(key);
    if (!s) {
      const dirs = kind === 'turret' ? 32 : legs ? 16 : 24, frames = kind === 'turret' ? 1 : FRAMES[d.drive]!, n = dirs * frames;
      s = { key, kind, design: { ...d }, side, dirs, frames, spr: Array<Spr | null>(n).fill(null), asked: new Uint8Array(n), bytes: 0, used: performance.now(), ready: 0 };
      this.sets.set(key, s);
      for (const step of [8, 4, 2, 1]) for (let f = 0; f < frames; f++) for (let q = 0; q < dirs; q += step) if (step === 8 || q % (step * 2)) if (step === 1 || f === 0 || step <= 2) this.queue(s, q * frames + f);
      for (let i = 0; i < n; i++) this.queue(s, i);
      this.trim(); this.pump();
    }
    s.used = performance.now();
    return s;
  }
  private queue(s: Set_, i: number): void { if (!s.asked[i]) { s.asked[i] = 1; this.cold.push([s, i]); } }
  /** Заранее готовит модель: например, как только проект подтверждён. */
  prepare(d: Design, side: 0 | 1): void { this.set('hull', d, side); this.set('turret', d, side); }
  /** yaw — курс относительно экрана; frame — фаза хода. */
  get(kind: 'hull' | 'turret', d: Design, side: 0 | 1, yaw: number, frame: number): Spr | null {
    const s = this.set(kind, d, side), dir = mod(Math.round((yaw / TAU) * s.dirs), s.dirs), f = mod(frame, s.frames), i = dir * s.frames + f, hit = s.spr[i];
    if (hit) return hit;
    if (s.asked[i] === 1) { s.asked[i] = 3; this.hot.push([s, i]); if (this.hot.length > 80) this.hot.shift(); this.pump(); }
    for (let k = 0; k <= s.dirs / 2; k++) for (const q of k ? [dir + k, dir - k] : [dir]) for (let j = 0; j < s.frames; j++) { const v = s.spr[mod(q, s.dirs) * s.frames + mod(f + j, s.frames)]; if (v) return v; }
    return null;
  }
  private trim(): void {
    if (this.bytes < 230e6) return;
    const old = [...this.sets.values()].filter((s) => performance.now() - s.used > 15000).sort((a, b) => a.used - b.used);
    for (const s of old) { if (this.bytes < 160e6) break; this.sets.delete(s.key); this.bytes -= s.bytes; for (const p of s.spr) (p?.img as ImageBitmap | undefined)?.close(); }
  }
  private icons = new Map<string, Promise<HTMLCanvasElement>>();
  /** Крупный рендер проекта для карточек и панели предпросмотра. */
  portrait(d: Design, side: 0 | 1, w: number, h: number, yaw = 0.5): Promise<HTMLCanvasElement> {
    const key = `${side}/${Object.values(d).join('/')}/${w}x${h}/${yaw}`;
    let p = this.icons.get(key);
    if (!p) {
      p = this.paint(d, side, w, h, yaw); this.icons.set(key, p);
      if (this.icons.size > 90) this.icons.delete(this.icons.keys().next().value!);
    }
    return p.then((c) => { const q = document.createElement('canvas'); q.width = c.width; q.height = c.height; q.style.width = w + 'px'; q.style.height = h + 'px'; q.getContext('2d')!.drawImage(c, 0, 0); return q; });
  }
  private async paint(d: Design, side: 0 | 1, w: number, h: number, yaw: number): Promise<HTMLCanvasElement> {
    const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(w * dpr), H = Math.round(h * dpr);
    const base = d.chassis === 'heavy' ? 0.2 : d.chassis === 'medium' ? 0.255 : 0.33, scale = Math.min(W * base * 0.86, H * base * 1.1), job = { hull: hullParts(d), weapon: d.weapon, side, yaw, frame: 0, scale, ss: 3, shadow: false } as const;
    const [a, b] = await Promise.all([this.send({ ...job, kind: 'hull' }), this.send({ ...job, kind: 'turret' })]);
    const x0 = Math.min(-a.ax, -b.ax), y0 = Math.min(-a.ay, -b.ay), x1 = Math.max(a.bmp.width - a.ax, b.bmp.width - b.ax), y1 = Math.max(a.bmp.height - a.ay, b.bmp.height - b.ay), k = Math.min(1.15, W / (x1 - x0), H / (y1 - y0));
    const c = document.createElement('canvas'); c.width = W; c.height = H; c.style.width = w + 'px'; c.style.height = h + 'px';
    const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.translate(W / 2 - ((x0 + x1) / 2) * k, H / 2 - ((y0 + y1) / 2) * k); g.scale(k, k);
    g.fillStyle = 'rgba(0,0,0,.32)'; g.beginPath(); g.ellipse(0, 2, scale * (d.chassis === 'heavy' ? 2.3 : 1.7), scale * (d.chassis === 'heavy' ? 1.25 : 0.9), 0, 0, TAU); g.fill();
    g.drawImage(a.bmp, -a.ax, -a.ay); g.drawImage(b.bmp, -b.ax, -b.ay); a.bmp.close(); b.bmp.close();
    return c;
  }
}
