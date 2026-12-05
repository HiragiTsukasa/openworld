// MUGEN CITY — camera-centred grass field (helper of G.vegetation, module `veg`).
//
// World-anchored jittered grid of instanced tufts (7 tapered blades each) around the camera,
// rebuilt when the camera has moved a few metres. Per 2 m cell a cached ground weight decides
// where grass grows (terrain splat: grass / forest floor / dry grass), never on roads, sidewalks,
// buildings, water, sand, rock, gravel, concrete or snow. Tufts thin out with distance and
// dither out at the field radius (no visible edge); colour follows the ground (dry → straw).
import { G } from '../core/game.js';
import { hash2 } from '../core/rng.js';
import { cover } from './veg_place.js';
import { grassGeometry } from './veg_models.js';
import { vegMaterial, Pool, setFade } from './veg_render.js';

const GRASS = 0, DRY = 1, FOREST = 2, FARM = 3, DIRT = 4, MUD = 5, SAND = 6, GRAVEL = 7, ROCK = 8, CLIFF = 9, SNOW = 10, CONC = 11;
const CELL = 2;
const _c = new Float32Array(16);
const _corr = { kind: 0 };
const _p = { x: 0, z: 0 };
const rnd = (x, z, s) => (hash2(x, z, s) >>> 0) / 4294967296;

function lotLocal(lot, x, z, out) {
  const W = G.world;
  if (!W.lotToWorld) return null;
  const c = W.lotToWorld(lot, 0, 0, { x: 0, y: 0, z: 0 });
  const a = W.lotToWorld(lot, 1, 0, { x: 0, y: 0, z: 0 });
  const b = W.lotToWorld(lot, 0, 1, { x: 0, y: 0, z: 0 });
  const dx = x - c.x, dz = z - c.z;
  out.x = dx * (a.x - c.x) + dz * (a.z - c.z);
  out.z = dx * (b.x - c.x) + dz * (b.z - c.z);
  return out;
}

export class GrassField {
  constructor(parent) {
    const { mat } = vegMaterial({ name: 'grass', wind: { strength: 0.1, speed: 1.5, height: 0.9, flutter: 0.025 }, alphaTest: 0.05 });
    this.mat = mat;
    this.pool = new Pool(parent, grassGeometry(10, 5), mat, null, { cap: 2048, name: 'veg:grass' });
    this.cache = new Map();
    this.cx = 1e9;
    this.cz = 1e9;
    this.R = 0;
    this.burns = null;
    this.count = 0;
  }
  /** cached grass weight / dryness / tint of a 2 m cell, packed */
  cellValue(ix, iz) {
    const key = (ix + 8192) * 16384 + (iz + 8192);
    let v = this.cache.get(key);
    if (v !== undefined) return v;
    v = this._compute(ix * CELL + CELL * 0.5, iz * CELL + CELL * 0.5);
    if (this.cache.size > 12000) this.cache.clear();
    this.cache.set(key, v);
    return v;
  }
  _compute(x, z) {
    const W = G.world;
    try {
      if (W.isWater && W.isWater(x, z)) return 0;
      cover(x, z, _c);
      let g = _c[GRASS] + _c[FOREST] * 0.55 + _c[DRY] * 0.9 + _c[FARM] * 0.2 + _c[DIRT] * 0.15;
      const bad = _c[SAND] + _c[GRAVEL] + _c[ROCK] + _c[CLIFF] + _c[SNOW] + _c[CONC] + _c[MUD] * 0.6;
      g = g - bad * 1.4;
      if (g <= 0.05) return 0;
      if (G.roads && G.roads.corridorAt) {
        const c = G.roads.corridorAt(x, z, _corr);
        if (c && c.kind > 0) return 0;
      }
      if (G.buildings && G.buildings.at && G.buildings.at(x, z)) return 0;
      const lot = W.lotAt ? W.lotAt(x, z) : null;
      if (lot) {
        if (lot.zone === 'park') {
          const l = lotLocal(lot, x, z, _p);
          if (l) {
            if (Math.abs(l.x) < 1.8 || Math.abs(l.z) < 1.8) return 0;
            const fr = Math.max(3, Math.min(lot.w, lot.d) * 0.1) + 3.5;
            if (l.x * l.x + l.z * l.z < fr * fr) return 0;
          }
        } else if (lot.zone !== 'house') return 0;
      }
      g = Math.min(1, g);
      const dry = Math.min(1, (_c[DRY] + _c[DIRT] * 0.5) / (g + 0.2));
      return Math.round(g * 255) + Math.round(dry * 255) * 256;
    } catch (e) {
      return 0;
    }
  }
  /** rebuild(x, z, R, density) — R field radius (m), density 0..1 (quality grassDensity) */
  rebuild(x, z, R, density) {
    const P = this.pool;
    P.begin();
    this.cx = x;
    this.cz = z;
    this.R = R;
    setFade(this.mat, 0, 0, R - 7, R);
    if (density <= 0.01 || R <= 2) {
      P.end();
      this.count = 0;
      return;
    }
    const W = G.world;
    const s = 0.72 / Math.sqrt(Math.max(0.2, density));
    const M = R + 4;
    const gx0 = Math.floor((x - M) / s), gx1 = Math.ceil((x + M) / s);
    const gz0 = Math.floor((z - M) / s), gz1 = Math.ceil((z + M) / s);
    const burns = this.burns;
    const M2 = M * M;
    for (let gz = gz0; gz <= gz1; gz++) {
      for (let gx = gx0; gx <= gx1; gx++) {
        const r0 = rnd(gx, gz, 501);
        const px = (gx + rnd(gx, gz, 502)) * s, pz = (gz + rnd(gx, gz, 503)) * s;
        const dx = px - x, dz = pz - z;
        const d2 = dx * dx + dz * dz;
        if (d2 > M2) continue;
        const d = Math.sqrt(d2);
        const keep = d < 9 ? 1 : 1 - Math.min(1, (d - 9) / (R - 9)) * 0.62;
        if (r0 > keep) continue;
        const v = this.cellValue(Math.floor(px / CELL), Math.floor(pz / CELL));
        const w = (v & 255) / 255;
        if (w <= 0 || rnd(gx, gz, 504) > w * 1.25) continue;
        if (burns && burns.length) {
          let hit = false;
          for (let i = 0; i < burns.length; i += 3) {
            const bx = px - burns[i], bz = pz - burns[i + 1];
            if (bx * bx + bz * bz < burns[i + 2] * burns[i + 2]) {
              hit = true;
              break;
            }
          }
          if (hit) continue;
        }
        const y = W.heightAt(px, pz);
        const dry = (v >> 8) / 255;
        const r1 = rnd(gx, gz, 505);
        const h = (0.22 + 0.2 * w) * (0.8 + r1 * 0.5) * (d > 14 ? 1.15 : 1);
        const wd = (0.8 + r1 * 0.5) * (d > 14 ? 1.3 : 1);
        const k = 0.9 + rnd(gx, gz, 506) * 0.25;
        const r = (1 + dry * 0.9) * k, gg = (1 + dry * 0.25) * k, b = (1 - dry * 0.25) * k;
        P.add(px, y - 0.03, pz, r0 * 40, wd, h, wd, r, gg, b);
      }
    }
    P.end();
    this.count = P.n;
  }
  get tris() {
    return this.pool.n * this.pool.tris;
  }
  clearCache() {
    this.cache.clear();
  }
  dispose() {
    this.pool.dispose();
    this.mat.dispose();
    this.cache.clear();
  }
}
