import { buffer, tex, sprite, drawBot, robot } from './art.js';
import { clamp } from './engine.js';
const W = 1672,
  H = 941;
export function point(u) {
  return [50 + u.x * 15.7, 218 + u.y * 11.4 - 1.6 * u.x];
}
export const color = ['#1cf4ff', '#ff6922'];
function circle(c, x, y, r, s, fill) {
  c.beginPath();
  c.ellipse(x, y, r, s, 0, 0, Math.PI * 2);
  c.fillStyle = fill;
  c.fill();
}
function glow(c, x, y, r, col) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, '#fff');
  g.addColorStop(0.24, col);
  g.addColorStop(1, col + '00');
  circle(c, x, y, r, r, g);
}
function line(c, x, y, a, b, w, col) {
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(a, b);
  c.lineWidth = w;
  c.strokeStyle = col;
  c.stroke();
}
function dust(c, x, y, t, n, scale = 1) {
  for (let j = 0; j < n; j++) {
    const z = (t + j * 0.37) % 1;
    circle(
      c,
      x + Math.sin(j * 31) * 20 * scale,
      y - z * 24 * scale,
      (5 + 10 * z) * scale,
      (4 + 11 * z) * scale,
      'rgba(130,87,62,' + 0.34 * (1 - z) + ')',
    );
  }
}
function ground() {
  let surface = buffer(W, H),
    c = surface.getContext('2d');
  c.fillStyle = '#f3dbb9';
  c.fillRect(0, 0, W, H);
  let seed = 127;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let s of [18, 55, 400, 1672]) {
    let tmp = buffer(s, Math.round(s * 0.56)),
      p = tmp.getContext('2d'),
      im = p.createImageData(tmp.width, tmp.height);
    for (let i = 0; i < im.data.length; i += 4) {
      im.data[i] = 117;
      im.data[i + 1] = 60;
      im.data[i + 2] = 20;
      im.data[i + 3] = rnd() * (s === 18 ? 23 : 9);
    }
    p.putImageData(im, 0, 0);
    c.drawImage(tmp, 0, 0, W, H);
  }
  for (let i = 0; i < 200; i++) {
    let x = rnd() * W,
      y = rnd() * H;
    for (let j = 0; j < 4; j++)
      circle(c, x + rnd() * 23, y + rnd() * 12, 1 + rnd() * 3, 1 + rnd(), '#86533720');
  }
  return surface;
}
export class View {
  constructor(canvas, mini) {
    this.canvas = canvas;
    this.c = canvas.getContext('2d');
    this.mini = mini.getContext('2d');
    this.sand = ground();
    this.zoom = 1;
    this.x = W / 2;
    this.y = H / 2;
    this.hits = [];
    this.marks = buffer(W, H);
    this.lastTick = -1;
  }
  focus(x, y, z) {
    this.zoom = clamp(z, 1, 2.4);
    this.x = clamp(x, (W * 0.5) / this.zoom, W - (W * 0.5) / this.zoom);
    this.y = clamp(y, (H * 0.5) / this.zoom, H - (H * 0.5) / this.zoom);
  }
  hit(x, y) {
    return this.hits.findLast((h) => Math.abs(h.x - x) < h.w * 0.43 && h.y > y && h.y - h.h < y)?.u;
  }
  coords(event) {
    const r = this.canvas.getBoundingClientRect();
    return [
      this.x + (((event.clientX - r.left) / r.width - 0.5) * W) / this.zoom,
      this.y + (((event.clientY - r.top) / r.height - 0.5) * H) / this.zoom,
    ];
  }
  draw(m, hover) {
    const c = this.c,
      t = m.time;
    if (m.tick < this.lastTick) this.marks.width = W;
    this.lastTick = m.tick;
    c.setTransform((c.canvas.width / W) * this.zoom, 0, 0, (c.canvas.height / H) * this.zoom, 0, 0);
    c.translate(W / 2 / this.zoom - this.x, H / 2 / this.zoom - this.y);
    c.drawImage(this.sand, 0, 0);
    if (m.level) {
      m.map.layer ??= terrain(m.map);
      c.drawImage(m.map.layer, 0, 0);
    }
    c.drawImage(this.marks, 0, 0);
    this.hits = [];
    for (const b of m.sides) {
      let [x, y] = point(b.power),
        [a, h] = point(b.hq),
        [v, z] = point(b.factory);
      for (let [ex, ey] of [
        [a, h - 22],
        [v, z - 63],
      ])
        for (let offset of [0, 6]) {
          for (let [w, col] of [
            [6, '#251d15'],
            [3, offset ? '#fcab10' : color[b.id]],
          ]) {
            c.beginPath();
            c.moveTo(x, y - 55 + offset);
            c.quadraticCurveTo(a, y - 38 + offset, ex, ey + offset);
            c.lineWidth = w;
            c.strokeStyle = col;
            c.stroke();
          }
        }
    }
    if (m.level && !m.spectate) {
      if (this.fogMap !== m.map || m.tick - this.fogTick > 5) this.updateFog(m);
      c.drawImage(this.fog, 0, 0, W, H);
    }
    if (this.pad) {
      const [x, y] = point(this.pad);
      circle(c, x, y, 70, 30, '#09cfc595');
      c.strokeStyle = '#edffff';
      c.lineWidth = 3;
      c.stroke();
    }
    const list = [...m.mines, ...m.units.filter((u) => m.shown(u))].sort((a, b) => point(a)[1] - point(b)[1]);
    for (let u of list) {
      const [x, y] = point(u),
        i = u.side,
        k = u.kind,
        bot = k === 'bot',
        worker = k === 'worker',
        mine = !k;
      const key =
        {
          dock: 'dock',
          radar: 'power',
          depot: 'ore',
          lab: 'dock',
          turret: i ? 'etank' : 'tank',
          artillery: i ? 'etank' : 'heavy',
        }[k] ||
        (bot
          ? robot(u)
          : worker
            ? u.load
              ? i
                ? 'eminer'
                : 'miner'
              : i
                ? 'elight'
                : 'cart'
            : mine
              ? u.gem
                ? 'gem'
                : u.x < 45
                  ? 'ore'
                  : 'eore'
              : (i ? 'e' : '') + k);
      let w = bot
        ? [83, 137, 166][u.d.chassis] + (u.d.gun ? 15 : 0) + u.d.armor * 3
        : worker
          ? u.load
            ? 92
            : 69
          : mine
            ? 128
            : k === 'hq'
              ? i
                ? 332
                : 382
              : k === 'power'
                ? i
                  ? 142
                  : 197
                : i
                  ? 263
                  : 333;
      const label = { dock: '✚', radar: '◎', depot: '▣', lab: 'II', turret: '⌖', artillery: '▲' }[k];
      if (label) w = k === 'dock' ? 152 : 121;
      if (u.build) {
        circle(c, x, y, 65, 21, '#544737c0');
        sprite(c, 'crane', x, y, 87, !!i);
        for (let j = -1; j < 2; j++) line(c, x + j * 46, y, x + j * 46, y - 64, 5, '#4e433d');
        for (let j = 0; j < 3; j++) line(c, x - 50, y - j * 26, x + 50, y - j * 26, 6, '#ffa820');
        line(c, x - 53, y + 6, x + 53, y + 6, 10, '#202930');
        line(c, x - 53, y + 6, x - 53 + (106 * u.build.work) / u.build.duration, y + 6, 6, color[i]);
        this.hits.push({ x, y, w: 120, h: 110, u });
        continue;
      }
      if (k === 'factory' && u !== m.sides[i].factory) w = 185;
      const h = (w * tex[key].height) / tex[key].width;
      this.hits.push({ x, y, w, h, u });
      const active = (u.moving && bot) || (worker && u.moving);
      circle(c, x - w * 0.1, y - h * 0.09, w * 0.49, h * 0.146, '#572a2154');
      circle(c, x, y - h * 0.086, w * 0.38, h * 0.116, '#301e174d');
      if (hover === u) {
        c.strokeStyle = i ? '#ff8b38' : '#00edff';
        c.lineWidth = 3;
        c.beginPath();
        c.ellipse(x, y - h * 0.14, w * 0.57, w * 0.206, 0, 0, Math.PI * 2);
        c.stroke();
      }
      if (active) {
        dust(c, x - u.face * w * 0.37, y - 6, t * 1.6 + u.id, 6, 0.86);
        if (!u.stamp || m.tick - u.stamp > 5) {
          u.stamp = m.tick;
          let mc = this.marks.getContext('2d');
          for (let j of [-1, 1])
            line(mc, x - 10, y - 9 + j * w * 0.08, x + 7, y - 11 + j * w * 0.08, 6, '#95563820');
        }
      }
      const bob = active ? Math.sin(t * 21 + u.id) * 1.6 : 0;
      if (bot) drawBot(c, u, x - (m.tick - u.shot < 3 ? u.face * 5 : 0), y + bob, w);
      else if (k === 'factory' && !i && u === m.sides[0].factory) {
        sprite(c, 'crane', x + 170, y - 65, 114);
        sprite(c, 'belt', x + 179, y + 45, 244);
        sprite(c, key, x, y, w);
      } else sprite(c, key, x, y + bob, w, worker && (i ? u.face > 0 : u.face < 0));
      if (label) {
        circle(c, x, y - 2, 21, 15, '#14202a');
        c.strokeStyle = color[i];
        c.lineWidth = 2;
        c.stroke();
        c.fillStyle = color[i];
        c.textAlign = 'center';
        c.font = 'bold 22px sans-serif';
        c.fillText(label, x, y + 5);
      }
      if (u.gem) {
        glow(c, x, y - h * 0.53, 36, '#aa4bff');
      }
      if (k === 'power' || k === 'factory')
        glow(
          c,
          x + (k === 'factory' ? (i ? -1 : 1) * w * 0.17 : 0),
          y - h * 0.44,
          18 + 5 * Math.sin(t * 6),
          k === 'factory' ? '#ffae22' : color[i],
        );
      if (k === 'factory' && u === m.sides[i].factory && m.sides[i].queue.length) {
        const item = m.sides[i].queue[0],
          phase = 1 - item.left / item.time;
        if (!i) {
          for (let j = 0; j < 8; j++) {
            const u = (j + phase * 3) % 8;
            glow(c, x + 76 + u * 23, y - 25 + u * 11, 6, '#20dbff');
          }
        }
        if (phase > 0.7) dust(c, x + (i ? -36 : 70), y - 37, t * 1.6, 6, 0.86);
      }
      if (u.hot) glow(c, x, y - h * 0.8, 14, '#ff6308');
      if (!mine && u.hp < u.max * 0.54) dust(c, x, y - h * 0.69, t, 8, 1.3);
      if (k === 'hq' || hover === u || (u.hp < u.max * 0.92 && m.tick - u.last < 65)) {
        const bw = k === 'hq' ? 125 : bot || worker ? 54 : 90;
        let by = Math.max(65, y - h - 10);
        if (k === 'hq') by = y - 5;
        if (!mine) {
          c.fillStyle = '#141e25';
          c.fillRect(x - bw / 2 - 2, by - 2, bw + 4, 10);
          c.fillStyle = u.hot ? '#ffb324' : color[i];
          c.fillRect(x - bw / 2, by, (bw * u.hp) / u.max, 6);
          for (let j = 1; j < 5; j++)
            ((c.fillStyle = '#10151f99'), c.fillRect(x - bw / 2 + (bw * j) / 5, by, 1, 6));
        }
      }
    }
    for (const f of m.fx) {
      if (m.level && !m.spectate && f.side && !m.sides[0].seen.has(f.id)) continue;
      const age = t - f.t,
        [x, y] = point(f),
        col = color[f.side];
      c.save();
      if (f.type === 'shot' && age < 0.34) {
        let { h = 78, w = 94 } = this.hits.find((h) => h.u.id === f.id) || {};
        let p = this.hits.find((h) => h.u.id === f.to);
        const [a, b] = point({ x: f.tx, y: f.ty }),
          tx = a,
          ty = b - (p?.h || 65) * 0.39;
        const sx = x + Math.sign(tx - x) * w * 0.38,
          sy = y - h * 0.57;
        c.globalAlpha = clamp(1 - age * 4, 0, 1);
        const light = f.gun === 2 ? '#ff5fff' : f.side ? '#ff4220' : '#12cfff';
        c.shadowColor = light;
        c.shadowBlur = 10;
        for (let [size, fill] of [
          [4, light],
          [2, '#fffde2'],
        ]) {
          if (f.gun === 4) {
            c.beginPath();
            c.moveTo(sx, sy);
            c.quadraticCurveTo((sx + tx) / 2, Math.min(sy, ty) - 115, tx, ty);
            c.lineWidth = size;
            c.strokeStyle = fill;
            c.stroke();
          } else line(c, sx, sy, tx, ty, size, fill);
        }
        c.shadowBlur = 0;
        glow(c, sx, sy, 31, light);
        glow(c, tx, ty, 33, '#ffb521');
        c.globalAlpha = 1;
        sparks(c, tx, ty, age * 3, 11);
      } else if (f.type === 'boom') {
        if (!f.marked) {
          f.marked = true;
          let mc = this.marks.getContext('2d');
          circle(mc, x, y - 6, 32, 14, '#73372930');
          for (let j = 0; j < 11; j++) {
            let a = Math.sin(j * 12.23) * j * 4,
              b = Math.cos(j * 8.224) * j * 3;
            circle(mc, x + a, y + b, 3 + (j % 3), 2 + (j % 3), '#49302ccb');
            line(mc, x + a - 2, y + b - 1, x + a + 2, y + b - 2, 2, '#9b7958');
          }
        }
        const z = age / 1.6;
        c.globalAlpha = 1 - z;
        for (let j = 0; j < 11; j++)
          circle(
            c,
            x + Math.sin(j * 43) * 44,
            y - 23 - z * 92 + Math.cos(j * 11) * 24,
            8 + z * 20,
            11 + z * 23,
            '#4e4143a0',
          );
        if (z < 0.42) {
          glow(c, x, y - 29, 81, '#ff5f0d');
          glow(c, x, y - 29, 48, '#ffda31');
          sparks(c, x, y - 29, z * 2.35, 25);
        }
      } else if (f.type === 'gain') {
        c.globalAlpha = clamp(1 - age * 0.7, 0, 1);
        c.textAlign = 'center';
        c.font = 'bold 22px Hud';
        c.lineWidth = 5;
        c.strokeStyle = '#1f2c37';
        c.strokeText('+' + f.amount, x, y - 64 - age * 38);
        c.fillStyle = '#e7ffff';
        c.fillText('+' + f.amount, x, y - 64 - age * 38);
      }
      c.restore();
    }
    this.map(m);
  }
  updateFog(m) {
    this.fogMap = m.map;
    this.fogTick = m.tick;
    const scratch = (this.scratch ??= buffer(418, 236)),
      c = scratch.getContext('2d');
    c.clearRect(0, 0, 418, 236);
    c.fillStyle = '#19213489';
    c.fillRect(0, 0, 418, 236);
    this.light = new Uint8Array(6000);
    c.globalCompositeOperation = 'destination-out';
    c.fillStyle = '#fff';
    for (let u of m.sides[0].eyes) {
      const r = m.sight(u);
      for (let y = Math.max(0, Math.floor(u.y - r)); y < Math.min(60, u.y + r); y++) {
        for (let x = Math.max(0, Math.floor(u.x - r)); x < Math.min(100, u.x + r); x++) {
          let n = y * 100 + x;
          if (
            this.light[n] ||
            (x + 0.5 - u.x) ** 2 + (y + 0.5 - u.y) ** 2 > r * r ||
            !m.map.clear(u, { x: x + 0.5, y: y + 0.5 })
          )
            continue;
          this.light[n] = 1;
          const [a, b] = point({ x, y });
          c.fillRect(a / 4 - 0.5, b / 4 - 1, 5, 4);
        }
      }
    }
    c.globalCompositeOperation = 'source-over';
    const f = (this.fog ??= buffer(418, 236)).getContext('2d');
    f.clearRect(0, 0, 418, 236);
    f.filter = 'blur(3px)';
    f.drawImage(scratch, 0, 0);
  }
  map(m) {
    let c = this.mini,
      w = c.canvas.width,
      h = c.canvas.height;
    c.fillStyle = '#14232b';
    c.fillRect(0, 0, w, h);
    for (let j = 0; j < 45; j++) circle(c, (j * 67) % w, (j * j * 17) % h, (j % 14) + 8, 12, '#6370802a');
    if (m.level)
      for (let j = 0; j < 6000; j++)
        if (m.map.tiles[j]) {
          c.fillStyle = ['', '#43673a', '#766973', '#526955'][m.map.tiles[j]];
          c.fillRect(((j % 100) * w) / 100, (Math.floor(j / 100) * h) / 60, w / 100 + 1, h / 60 + 1);
        }
    if (m.level && !m.spectate)
      for (let j = 0; j < 6000; j++)
        if (!this.light[j]) {
          c.fillStyle = '#0408177a';
          c.fillRect(((j % 100) * w) / 100, (Math.floor(j / 100) * h) / 60, w / 100 + 0.2, h / 60 + 0.2);
        }
    for (let u of [...m.mines, ...m.units.filter((u) => m.shown(u))]) {
      const x = (u.x * w) / 100,
        y = (u.y * h) / 60,
        r = u.kind === 'hq' ? 9 : !u.kind || u.s || u.kind === 'worker' ? 3.4 : 6;
      c.shadowBlur = 6;
      c.shadowColor = c.fillStyle = color[u.side] || (u.gem ? '#e374ff' : '#ffb72b');
      c.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    c.shadowBlur = 0;
    c.strokeStyle = '#d2faff9a';
    c.lineWidth = 2;
    c.strokeRect(
      (this.x / W) * w - w / 2 / this.zoom,
      (this.y / H) * h - h / 2 / this.zoom,
      w / this.zoom,
      h / this.zoom,
    );
  }
}
function sparks(c, x, y, z, n) {
  c.globalAlpha = clamp(1 - z, 0, 1);
  for (let j = 0; j < n; j++) {
    let a = Math.sin(j * 2.39) * z * n * (2 + (j % 5)),
      b = Math.cos(j * 2.39) * z * n * (1.9 + (j % 3));
    line(c, x + a * 0.2, y + b * 0.2, x + a, y + b, 2, j % 2 ? '#ff9b27' : '#fff9cf');
    circle(c, x + a, y + b, 2.6, 2.4, '#602a14');
  }
}
function terrain(map) {
  const layer = buffer(W, H),
    c = layer.getContext('2d');
  for (let i = 0; i < 6000; i++) {
    const k = map.tiles[i];
    if (!k) continue;
    let [x, y] = point({ x: (i % 100) + 0.5, y: Math.floor(i / 100) + 0.5 });
    if (k === 3) {
      circle(c, x, y, 15, 12, '#70865771');
      circle(c, x, y, 8, 5, '#506c555c');
      if (i % 3 === 0) line(c, x - 4, y, x + 6, y - 1, 1, '#d7dc88');
      if (i % 7 === 0) for (let a of [-5, 0, 6]) line(c, x, y, x + a, y - 12, 2, '#44532e');
      continue;
    }
    if (i % 2 !== Math.floor(i / 100) % 2) continue;
    x += Math.sin(i * 37) * 6;
    y += Math.sin(i * 27) * 6;
    circle(c, x - 6, y, 19, 7, '#4e412570');
    if (k === 1) {
      const size = 1 + 0.22 * Math.sin(i * 77);
      const poly = (points, fill, outline) => {
        c.beginPath();
        for (const [a, b] of points) c.lineTo(x + a * size, y + b * size);
        c.closePath();
        c.fillStyle = fill;
        c.fill();
        if (outline) {
          c.strokeStyle = outline;
          c.lineWidth = 1.6;
          c.stroke();
        }
      };
      poly(
        [
          [-5, -20],
          [5, -20],
          [5, 0],
          [1, 2],
          [-5, 0],
        ],
        '#64422c',
        '#2b2626',
      );
      for (let j = 0; j < 3; j++) {
        const h = -7 - j * 12,
          w = 21 - j * 4,
          t = h - 29;
        const edge = [
          [w, h - 3],
          [w * 0.67, h - 4],
          [w * 0.85, h],
          [w * 0.3, h - 1],
          [0, h + 4],
          [-w * 0.36, h],
          [-w * 0.85, h + 1],
          [-w * 0.7, h - 4],
          [-w, h - 3],
        ];
        poly([[0, t], ...edge], ['#164339', '#245b43', '#2f6942'][j], '#132f29');
        poly(
          [[0, t + 1], [w * 0.16, h - 8], edge[4], ...edge.slice(5)],
          ['#307347', '#4c8a47', '#7fa94b'][j],
        );
        poly(
          [
            [0, t + 1],
            [-w * 0.25, h - 10],
            [-w * 0.52, h - 6],
            [-w * 0.39, h - 12],
            [-w * 0.87, h - 5],
          ],
          ['#6fa24a', '#98b747', '#ccda60'][j],
        );
        poly(
          [
            [0, t + 2],
            [w * 0.7, h - 8],
            [w * 0.42, h - 10],
            [w * 0.25, h - 7],
          ],
          i % 3 ? '#54974b' : '#87a349',
        );
      }
    } else {
      c.beginPath();
      c.moveTo(x - 20, y);
      c.lineTo(x - 11, y - 22);
      c.lineTo(x + 4, y - 27);
      c.lineTo(x + 18, y - 16);
      c.lineTo(x + 21, y - 2);
      c.lineTo(x, y + 5);
      c.closePath();
      c.fillStyle = '#56586a';
      c.fill();
      c.strokeStyle = '#342c36';
      c.lineWidth = 2;
      c.stroke();
      c.beginPath();
      c.moveTo(x - 18, y);
      c.lineTo(x - 10, y - 21);
      c.lineTo(x + 4, y - 25);
      c.lineTo(x + 8, y - 10);
      c.closePath();
      c.fillStyle = '#a1a1ab';
      c.fill();
      line(c, x - 10, y - 20, x + 4, y - 25, 3, '#e6e3d6');
    }
  }
  return layer;
}
