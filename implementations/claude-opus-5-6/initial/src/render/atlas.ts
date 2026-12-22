export interface Spr { img: CanvasImageSource; x: number; y: number; w: number; h: number; ax: number; ay: number }
/** Готовые спрайты из public/assets (собираются командой npm run assets). */
export class Atlas {
  private map = new Map<string, Spr>();
  async load(base = './assets/'): Promise<void> {
    const r = await fetch(base + 'atlas.json');
    if (!r.ok) throw new Error('atlas.json: ' + r.status);
    const j = await r.json() as Record<string, [string, number, number, number, number, number, number]>, sheets = new Map<string, HTMLImageElement>();
    await Promise.all([...new Set(Object.values(j).map((v) => v[0]))].map(async (n) => { const i = new Image(); i.src = base + n + '.png'; await i.decode(); sheets.set(n, i); }));
    for (const [k, [s, x, y, w, h, ax, ay]] of Object.entries(j)) this.map.set(k, { img: sheets.get(s)!, x, y, w, h, ax, ay });
  }
  get(k: string): Spr | undefined { return this.map.get(k); }
  /** Отдельная картинка для DOM: значки и портреты. */
  canvas(key: string, w: number, h: number, dpr = Math.min(2, window.devicePixelRatio || 1)): HTMLCanvasElement {
    const c = document.createElement('canvas'), s = this.map.get(key); c.width = w * dpr; c.height = h * dpr; c.style.width = w + 'px'; c.style.height = h + 'px';
    if (s) { const g = c.getContext('2d')!, k = Math.min(c.width / s.w, c.height / s.h); g.imageSmoothingQuality = 'high'; g.drawImage(s.img, s.x, s.y, s.w, s.h, (c.width - s.w * k) / 2, (c.height - s.h * k) / 2, s.w * k, s.h * k); }
    return c;
  }
}
export function drawSpr(g: CanvasRenderingContext2D, s: Spr, x: number, y: number, k: number): void { g.drawImage(s.img, s.x, s.y, s.w, s.h, x - s.ax * k, y - s.ay * k, s.w * k, s.h * k); }
