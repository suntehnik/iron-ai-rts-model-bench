// Models are rasterised once per (part set, faction, heading, size) and reused.
import { designKey } from '../sim/design.ts';
import type { Design } from '../sim/design.ts';
import type { BuildingType, Side } from '../sim/types.ts';
import {
  PALETTES, buildingModel, defenceGun, depositModel, minerModel, rockModel, robotHull, treeModel, turretModel,
} from './models.ts';
import { renderSprite, transform } from './solid.ts';
import type { Sprite } from './solid.ts';

const HULL_STEPS = 24;
const TURRET_STEPS = 32;

const bucket = (angle: number, steps: number) => ((Math.round((angle / (Math.PI * 2)) * steps) % steps) + steps) % steps;

export interface RobotSprites {
  hull: Sprite;
  turret: Sprite;
  /** turret pivot in model units */
  tx: number;
  ty: number;
  tz: number;
  shadow: [number, number];
}

export class SpriteCache {
  private map = new Map<string, Sprite>();
  private specs = new Map<string, { mount: [number, number]; scale: number; shadow: [number, number] }>();
  private u = 16;

  /** pixels per world unit, quantised so that zooming does not thrash the cache */
  setScale(u: number) {
    const q = Math.round(u * 1.0);
    if (q !== this.u) {
      this.u = q;
      this.map.clear();
    }
  }
  get scale() {
    return this.u;
  }

  private get(key: string, make: () => Sprite): Sprite {
    let s = this.map.get(key);
    if (!s) {
      s = make();
      if (this.map.size > 2500) this.map.clear();
      this.map.set(key, s);
    }
    return s;
  }

  robot(d: Design, side: Side, heading: number, aim: number, phase: number): RobotSprites {
    const key = designKey(d);
    const p = PALETTES[side];
    const h = bucket(heading, HULL_STEPS);
    const a = bucket(aim, TURRET_STEPS);
    const ph = phase & 3;
    const hullAngle = (h / HULL_STEPS) * Math.PI * 2;
    let spec = this.specs.get(key);
    const hull = this.get(`h:${key}:${side}:${h}:${ph}`, () => {
      const r = robotHull(d, p, ph);
      this.specs.set(key, (spec = { mount: r.mount, scale: r.turretScale, shadow: r.shadow }));
      return renderSprite(transform(r.model, hullAngle), this.u);
    });
    if (!spec) {
      const r = robotHull(d, p, 0);
      this.specs.set(key, (spec = { mount: r.mount, scale: r.turretScale, shadow: r.shadow }));
    }
    const turret = this.get(`t:${d.weapon}:${d.chassis}:${side}:${a}`, () =>
      renderSprite(transform(turretModel(d, p), (a / TURRET_STEPS) * Math.PI * 2, [0, 0, 0], spec!.scale), this.u));
    return {
      hull, turret,
      tx: Math.cos(hullAngle) * spec.mount[0],
      ty: Math.sin(hullAngle) * spec.mount[0],
      tz: spec.mount[1],
      shadow: spec.shadow,
    };
  }

  miner(side: Side, heading: number, phase: number, cargo: 'none' | 'metal' | 'crystals'): Sprite {
    const h = bucket(heading, HULL_STEPS);
    return this.get(`m:${side}:${h}:${phase & 3}:${cargo}`, () =>
      renderSprite(transform(minerModel(PALETTES[side], phase & 3, cargo), (h / HULL_STEPS) * Math.PI * 2), this.u));
  }

  building(type: BuildingType, side: Side): Sprite {
    return this.get(`b:${type}:${side}`, () => renderSprite(buildingModel(type, PALETTES[side], side), this.u));
  }

  gun(type: 'turret' | 'arty' | 'hq', side: Side, aim: number): { sprite: Sprite; height: number } {
    const a = bucket(aim, TURRET_STEPS);
    const g = defenceGun(type, PALETTES[side]);
    const sprite = this.get(`g:${type}:${side}:${a}`, () => renderSprite(transform(g.model, (a / TURRET_STEPS) * Math.PI * 2), this.u));
    return { sprite, height: g.height };
  }

  tree(variant: number, dim: boolean): Sprite {
    return this.get(`tree:${variant}:${dim}`, () => tint(renderSprite(treeModel(variant), this.u), dim));
  }

  rock(variant: number): Sprite {
    return this.get(`rock:${variant}`, () => renderSprite(rockModel(variant), this.u));
  }

  deposit(kind: 'metal' | 'crystals', level: number): Sprite {
    const n = Math.max(1, Math.ceil(level * 9));
    return this.get(`dep:${kind}:${n}`, () => renderSprite(depositModel(kind, n / 9), this.u));
  }
}

function tint(s: Sprite, dim: boolean): Sprite {
  if (!dim) return s;
  const ctx = s.canvas.getContext('2d')!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = 'rgba(38,34,52,0.55)';
  ctx.fillRect(0, 0, s.canvas.width, s.canvas.height);
  return s;
}
