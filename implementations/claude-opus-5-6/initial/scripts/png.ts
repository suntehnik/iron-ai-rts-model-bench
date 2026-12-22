import { deflateSync } from 'node:zlib';
const T = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b: Uint8Array): number => { let c = 0xffffffff; for (const x of b) c = T[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
/** Минимальный кодировщик PNG RGBA без внешних зависимостей. */
export function encodePng(w: number, h: number, rgba: Uint8ClampedArray | Uint8Array): Buffer {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { // фильтр Up заметно улучшает сжатие спрайтов
    raw[y * (w * 4 + 1)] = 2;
    for (let i = 0; i < w * 4; i++) raw[y * (w * 4 + 1) + 1 + i] = (rgba[y * w * 4 + i]! - (y ? rgba[(y - 1) * w * 4 + i]! : 0)) & 255;
  }
  const chunk = (t: string, d: Uint8Array): Buffer => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); b.set(d, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', new Uint8Array())]);
}
export interface Img { w: number; h: number; data: Uint8ClampedArray }
export function canvas(w: number, h: number, bg: [number, number, number, number]): Img { const data = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) data.set(bg, i * 4); return { w, h, data }; }
export function blit(d: Img, s: Img, x: number, y: number): void {
  for (let j = 0; j < s.h; j++) for (let i = 0; i < s.w; i++) {
    const X = x + i, Y = y + j; if (X < 0 || Y < 0 || X >= d.w || Y >= d.h) continue;
    const p = (Y * d.w + X) * 4, q = (j * s.w + i) * 4, a = s.data[q + 3]! / 255, b = d.data[p + 3]! / 255, o = a + b * (1 - a);
    if (!o) continue;
    for (let c = 0; c < 3; c++) d.data[p + c] = (s.data[q + c]! * a + d.data[p + c]! * b * (1 - a)) / o;
    d.data[p + 3] = o * 255;
  }
}
