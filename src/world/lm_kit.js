// MUGEN CITY — landmarks: shared kit (sign atlas, interior room shell + furniture, exterior
// parts). Pure helpers over `Builder` (lm_geom.js); used by lm_types.js.
//
// Every function works in the lot frame (x along the frontage, +z = street). Interiors always
// open towards +z (the door wall is the +z wall of the room).

import * as THREE from 'three';
import { G } from '../core/game.js';
import { col, WHITE, dirYaw } from './lm_geom.js';
import { drawGoods } from './lm_goods.js';

// ------------------------------------------------------------------------------------------------
// sign atlas: one canvas for every landmark sign (cells drawn with G.textures.makeSign)
// ------------------------------------------------------------------------------------------------

/** atlas cells sub-uploaded per frame (more are queued for the following frames) */
const CELL_BUDGET = 32;
const CELL_W = 320;
const CELL_H = 80;
const VCELL_W = 80;
const VCELL_H = 320;

export class SignAtlas {
  constructor(size) {
    const k = size || 1;
    this.w = Math.round(2048 * k);
    this.h = Math.round(2048 * k);
    this.k = k;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.w;
    this.canvas.height = this.h;
    const ctx = this.canvas.getContext('2d');
    ctx.fillStyle = '#6e6a66';
    ctx.fillRect(0, 0, this.w, this.h);
    this.ctx = ctx;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.name = 'landmarks:signs';
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.texture.generateMipmaps = true;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.wrapS = this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.cells = new Map();
    this.cols = Math.floor(this.w / (CELL_W * k));
    this.rows = Math.floor((this.h - VCELL_H * k) / (CELL_H * k));
    this.nextH = 0;
    this.vcols = Math.floor(this.w / (VCELL_W * k));
    this.vrow0 = this.rows * CELL_H * k;
    this.nextV = 0;
    // released cells (no live user), oldest first — recycled when the atlas is full
    this.freeH = [];
    this.freeV = [];
    this.recycled = 0;
    // cells rasterised so far (text → canvas): build-slice timing keeps those slices apart
    this.drawn = 0;
    this.dirty = false;
    // cells changed since the last flush: uploaded one by one (texSubImage2D) once the atlas
    // lives on the GPU, instead of re-sending the whole 2048² canvas for one new sign
    // (queued: more than CELL_BUDGET new cells in a frame wait for the next frames instead of
    // forcing a full re-upload; mipmaps are regenerated at most once per frame)
    this.dirtyRects = [];
    this.uploads = { full: 0, cells: 0, mips: 0, mipsMaxFrame: 0, deferred: 0, queued: 0 };
    this._frame = -1;
    this._budget = CELL_BUDGET;
    this._mipPending = false;
    this._mipFrame = -1;
    this._mipsFrame = 0;
    this._scratch = null;
    // a plain white cell (unlit prints use it with vertex colours)
    this.white = this.solid(0xffffff);
  }
  /** solid(hex) → uv rect of a flat colour cell */
  solid(hex) {
    const key = 'solid:' + hex;
    let r = this.cells.get(key);
    if (r) return r;
    r = this._alloc(false);
    if (!r) return this.white || [0, 0, 1, 1];
    this.ctx.fillStyle = '#' + hex.toString(16).padStart(6, '0');
    this.ctx.fillRect(r.px, r.py, r.pw, r.ph);
    r.lit = true;
    this.cells.set(key, r);
    this._mark(r);
    return r;
  }
  _alloc(vertical) {
    const k = this.k;
    if (!vertical) {
      if (this.nextH >= this.cols * this.rows) return null;
      const i = this.nextH++;
      const px = (i % this.cols) * CELL_W * k;
      const py = Math.floor(i / this.cols) * CELL_H * k;
      return this._rect(px, py, CELL_W * k, CELL_H * k);
    }
    if (this.nextV >= this.vcols) return null;
    const i = this.nextV++;
    return this._rect(i * VCELL_W * k, this.vrow0, VCELL_W * k, VCELL_H * k);
  }
  _rect(px, py, pw, ph) {
    // half-texel inset against bleeding; CanvasTexture flipY → v from the bottom
    const e = 1.5;
    const r = [(px + e) / this.w, 1 - (py + ph - e) / this.h, (px + pw - e) / this.w, 1 - (py + e) / this.h];
    r.px = px;
    r.py = py;
    r.pw = pw;
    r.ph = ph;
    r.aspect = pw / ph;
    return r;
  }
  /**
   * sign(text, style) → uv rect [u0, v0, u1, v1] (+ .aspect). `style` is a makeSign style
   * (preset name or object, see docs/api/tex.md); vertical styles get a vertical cell.
   */
  sign(text, style) {
    const st = style || 'shop';
    const key = text + '|' + (typeof st === 'string' ? st : JSON.stringify(st));
    let r = this.cells.get(key);
    if (r) return r;
    const vertical = typeof st === "object" ? !!(st.vertical || st.base === "vertical" || st.base === "banner" || st.base === "wood") : st === "vertical" || st === "banner" || st === "wood";
    r = this._alloc(vertical) || this._recycle(vertical);
    if (!r) return this.white;
    r.key = key;
    r.vertical = vertical;
    r.users = 0;
    this.drawn++;
    r.free = false;
    try {
      const tex = G.textures && G.textures.makeSign ? G.textures.makeSign(text, st) : null;
      const img = tex && tex.image;
      if (img && img.width) this.ctx.drawImage(img, r.px, r.py, r.pw, r.ph);
      else {
        this.ctx.fillStyle = '#f4f1e8';
        this.ctx.fillRect(r.px, r.py, r.pw, r.ph);
      }
    } catch (_e) {
      this.ctx.fillStyle = '#f4f1e8';
      this.ctx.fillRect(r.px, r.py, r.pw, r.ph);
    }
    // lit (back-lit / neon) cells glow at night; printed boards only catch a little light
    r.lit = typeof st === 'object' ? !!(st.lit || st.base === 'neon') : st === 'neon' || st === 'lightbox';
    r.neon = typeof st === 'object' ? st.base === 'neon' : st === 'neon';
    this.cells.set(key, r);
    this._mark(r);
    return r;
  }
  /**
   * goods(kind, variant) → uv rect of a painted shelf strip (lm_goods.js kinds: snack, box,
   * drink, cup, book, ammo, oil, parts, bento). Cached and reference counted like signs.
   */
  goods(kind, variant) {
    const key = 'goods:' + kind + ':' + (variant | 0);
    let r = this.cells.get(key);
    if (r) return r;
    r = this._alloc(false) || this._recycle(false);
    if (!r) return this.white;
    r.key = key;
    r.vertical = false;
    r.users = 0;
    r.free = false;
    r.lit = false;
    this.drawn++;
    try {
      drawGoods(this.ctx, r.px, r.py, r.pw, r.ph, kind, variant | 0);
    } catch (_e) {
      this.ctx.fillStyle = '#d5d8db';
      this.ctx.fillRect(r.px, r.py, r.pw, r.ph);
    }
    this.cells.set(key, r);
    this._mark(r);
    return r;
  }
  _mark(r) {
    this.dirty = true;
    if (r.queued) return;
    r.queued = true;
    this.dirtyRects.push(r);
  }
  /**
   * retain(cell) / release(cell) — reference counting for sign cells (the rects `sign()` returns).
   * A cell nobody uses any more stays valid (a later `sign()` of the same text revives it) until
   * the atlas runs out of fresh cells; then the oldest unused cell is redrawn for the new text.
   * Cells that were never retained are never recycled.
   */
  retain(r) {
    if (!r || r.key === undefined) return;
    r.users = (r.users || 0) + 1;
  }
  release(r) {
    if (!r || r.key === undefined || !r.users) return;
    if (--r.users === 0 && !r.free) {
      r.free = true;
      (r.vertical ? this.freeV : this.freeH).push(r);
    }
  }
  _recycle(vertical) {
    const list = vertical ? this.freeV : this.freeH;
    while (list.length) {
      const old = list.shift();
      old.free = false;
      if (old.users > 0 || this.cells.get(old.key) !== old) continue; // revived meanwhile
      this.cells.delete(old.key);
      this.recycled++;
      return this._rect(old.px, old.py, old.pw, old.ph);
    }
    return null;
  }
  /**
   * flush() — upload what changed. Safe to call several times per frame (chunk builds flush as they
   * go): new cells go up by texSubImage2D, at most CELL_BUDGET per frame (the rest stay queued for
   * the next frames, `uploads.deferred`), and the mip chain is regenerated at most once per frame
   * (`uploads.mips`, `uploads.mipsMaxFrame`; a later flush in the same frame leaves it pending). A
   * full upload only happens while the texture is not on the GPU yet.
   */
  flush() {
    const frame = G.time ? G.time.frame : 0;
    if (frame !== this._frame) {
      this._frame = frame;
      this._budget = CELL_BUDGET;
      this._mipsFrame = 0;
    }
    const R = G.renderer && G.renderer.three;
    if (this._mipPending && this._mipFrame !== frame && R) this._mips(R, frame);
    if (!this.dirty) return;
    const rects = this.dirtyRects;
    let live = false;
    try {
      live = !!R && this._live(R);
    } catch (_e) {
      live = false;
    }
    if (!live) {
      // not on the GPU yet (or no renderer): one full upload carries every queued cell
      for (let i = 0; i < rects.length; i++) rects[i].queued = false;
      rects.length = 0;
      this.dirty = false;
      this.texture.needsUpdate = true;
      this.uploads.full++;
      this.uploads.queued = 0;
      return;
    }
    const n = Math.min(rects.length, this._budget);
    if (n > 0) {
      let ok = false;
      try {
        ok = this._subUpload(R, rects, n);
      } catch (_e) {
        ok = false;
      }
      if (!ok) {
        for (let i = 0; i < rects.length; i++) rects[i].queued = false;
        rects.length = 0;
        this.dirty = false;
        this.texture.needsUpdate = true;
        this.uploads.full++;
        this.uploads.queued = 0;
        return;
      }
      for (let i = 0; i < n; i++) rects[i].queued = false;
      rects.splice(0, n);
      this._budget -= n;
      this._mipPending = true;
      if (this._mipFrame !== frame) this._mips(R, frame);
    }
    if (rects.length) this.uploads.deferred++;
    this.uploads.queued = rects.length;
    this.dirty = rects.length > 0;
  }
  /** the texture lives on the GPU at its current version (sub-uploads possible) */
  _live(R) {
    const tex = this.texture;
    const props = R.properties.get(tex);
    return !!(props && props.__webglTexture && props.__version === tex.version && tex.version !== 0);
  }
  _mips(R, frame) {
    this._mipPending = false;
    this._mipFrame = frame;
    const tex = this.texture;
    if (!tex.generateMipmaps) return;
    const props = R.properties.get(tex);
    if (!props || !props.__webglTexture) return;
    const gl = R.getContext();
    R.state.bindTexture(gl.TEXTURE_2D, props.__webglTexture);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.uploads.mips++;
    this._mipsFrame++;
    if (this._mipsFrame > this.uploads.mipsMaxFrame) this.uploads.mipsMaxFrame = this._mipsFrame;
  }
  /** texSubImage2D of the first `n` dirty cells into the live GL texture (false → full upload) */
  _subUpload(R, rects, n) {
    const tex = this.texture;
    const props = R.properties.get(tex);
    if (!props || !props.__webglTexture) return false;
    const gl = R.getContext();
    if (!this._scratch) {
      this._scratch = document.createElement('canvas');
      this._scratchCtx = this._scratch.getContext('2d');
    }
    R.state.bindTexture(gl.TEXTURE_2D, props.__webglTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
    const sc = this._scratch;
    for (let i = 0; i < n; i++) {
      const r = rects[i];
      if (sc.width !== r.pw || sc.height !== r.ph) {
        sc.width = r.pw;
        sc.height = r.ph;
      }
      this._scratchCtx.clearRect(0, 0, r.pw, r.ph);
      this._scratchCtx.drawImage(this.canvas, r.px, r.py, r.pw, r.ph, 0, 0, r.pw, r.ph);
      // flipY: canvas row py lands on texture row h − 1 − py
      gl.texSubImage2D(gl.TEXTURE_2D, 0, r.px, this.h - r.py - r.ph, gl.RGBA, gl.UNSIGNED_BYTE, sc);
      this.uploads.cells++;
    }
    return true;
  }
  dispose() {
    this.texture.dispose();
  }
}

// ------------------------------------------------------------------------------------------------
// palettes
// ------------------------------------------------------------------------------------------------

export const C = {
  white: col(0xffffff), offwhite: col(0xf2f1ec), grey: col(0xb9b5ad), darkgrey: col(0x55575a), charcoal: col(0x2b2d31),
  black: col(0x151517), steel: col(0x8d949a), chrome: col(0xd8dde2), navy: col(0x1d3b6e), blue: col(0x1f5fb8), skyblue: col(0x2d9ad6),
  cyan: col(0x2de2e6), orange: col(0xf08a24), red: col(0xc0392b), brightred: col(0xe23b2e), coral: col(0xff3d71), yellow: col(0xffd23f),
  green: col(0x1e8a4f), mint: col(0x6fbf9a), gold: col(0xc9a24a), wood: col(0xc8a37a), darkwood: col(0x6b4a30), beige: col(0xd9d2c3),
  cream: col(0xe8e3d7), pink: col(0xf3b7c6), purple: col(0x7a3e8e), floor: col(0xe9e9e4), marble: col(0xe8e4dc), carpet: col(0x9b1b30),
  felt: col(0x1f7a4d), shelf: col(0xd8d8d2), ceiling: col(0xf5f5f2), lamp: col(0xfff4dc), ivory: col(0xf0e8dc), tyre: col(0x1a1a1c),
  asphalt: col(0x5a5b5d), concrete: col(0xa9a59d), warmwhite: col(0xffe9c4), neonpink: col(0xff4fa3), neoncyan: col(0x4ff0f4),
  stock: col(0x4a4c52),
};
/** bright(rgb, k) → HDR copy of a linear colour triple (light sources) */
export function bright(c, k) {
  return [c[0] * k, c[1] * k, c[2] * k];
}
export const PRODUCT_COLORS = [0xe53935, 0x1e88e5, 0x43a047, 0xfdd835, 0xfb8c00, 0x8e24aa, 0x00acc1, 0xf06292, 0x6d4c41, 0xffffff, 0x90a4ae, 0xc0ca33, 0x3949ab, 0xff7043].map(col);
export const CLOTH_COLORS = [0x2b2d31, 0xffffff, 0xc0392b, 0x1d3b6e, 0xf3b7c6, 0x6fbf9a, 0xffd23f, 0x7a3e8e, 0x8d6e63, 0x2de2e6, 0xf08a24].map(col);

// ------------------------------------------------------------------------------------------------
// interior kit
// ------------------------------------------------------------------------------------------------

/**
 * room(ctx, r) — shell of a street-facing room. r = {x0, x1, z0, z1, h, wallCol, floorCol,
 * floorKey ('int_floor' | 'int_marble'), door: {x, w} (sliding glass door on the +z wall),
 * front: 'glass' | 'wall' | 'open' (the +z wall), glassFrom (sill height), mullions (m),
 * sideGlass (left / right end panes), lights: n×m ceiling panels, lightCol}.
 * Emits floor, ceiling, back / side walls (+ colliders), the glass front as breakable panes
 * (ctx.out.panes), the door (ctx.out.doors) and the ceiling light panels. Returns the room.
 */
export function room(ctx, r) {
  const B = ctx.B;
  const h = r.h || 3.2;
  const t = 0.25;
  const wallCol = r.wallCol || C.offwhite;
  const floorKey = r.floorKey || 'int_floor';
  // floor + ceiling
  B.flat(floorKey, r.x0, r.z0, r.x1, r.z1, 0.04, { tile: r.floorTile || 2.4, col: r.floorCol || C.floor });
  B.ceiling('int_wall', r.x0, r.z0, r.x1, r.z1, h, { tile: 2.4, col: r.ceilCol || C.ceiling });
  // back wall (−z) and side walls, inner faces only matter but boxes are cheap
  B.box('int_wall', r.x0 - t, 0, r.z0 - t, r.x1 + t, h, r.z0, { col: wallCol, tile: 2.4, faces: 's' });
  B.collide(r.x0 - t, 0, r.z0 - t, r.x1 + t, h + 0.2, r.z0);
  B.box('int_wall', r.x0 - t, 0, r.z0, r.x0, h, r.z1, { col: wallCol, tile: 2.4, faces: 'e' });
  B.collide(r.x0 - t, 0, r.z0, r.x0, h + 0.2, r.z1);
  B.box('int_wall', r.x1, 0, r.z0, r.x1 + t, h, r.z1, { col: wallCol, tile: 2.4, faces: 'w' });
  B.collide(r.x1, 0, r.z0, r.x1 + t, h + 0.2, r.z1);
  // skirting
  B.box('int_furn', r.x0, 0.04, r.z0, r.x1, 0.14, r.z0 + 0.03, { col: C.darkgrey, faces: 's' });
  B.box('int_furn', r.x0, 0.04, r.z0, r.x0 + 0.03, 0.14, r.z1, { col: C.darkgrey, faces: 'e' });
  B.box('int_furn', r.x1 - 0.03, 0.04, r.z0, r.x1, 0.14, r.z1, { col: C.darkgrey, faces: 'w' });
  // baked ambient occlusion: floor / ceiling perimeter + wall feet and heads
  const ao = r.ao === undefined ? 1 : r.ao;
  if (ao > 0) {
    shadeEdge(ctx, r.x0, r.z0, r.x1, r.z1, 0.05, 1.1, 0.34 * ao, false);
    shadeEdge(ctx, r.x0, r.z0, r.x1, r.z1, h - 0.012, 1.0, 0.3 * ao, true);
    shadeWall(ctx, r.x0, r.x1, 0.04, 0.9, r.z0, 's', 0.26 * ao);
    shadeWall(ctx, r.x0, r.x1, h, h - 0.8, r.z0, 's', 0.26 * ao);
    shadeWall(ctx, r.z0, r.z1, 0.04, 0.9, r.x0, 'e', 0.26 * ao);
    shadeWall(ctx, r.z0, r.z1, h, h - 0.8, r.x0, 'e', 0.26 * ao);
    shadeWall(ctx, r.z0, r.z1, 0.04, 0.9, r.x1, 'w', 0.26 * ao);
    shadeWall(ctx, r.z0, r.z1, h, h - 0.8, r.x1, 'w', 0.26 * ao);
  }
  // dado band (accent stripe on the three solid walls)
  if (r.dado) {
    const dy0 = r.dadoY !== undefined ? r.dadoY : 0.95;
    const dh = r.dadoH || 0.12;
    B.box('int_furn', r.x0, dy0, r.z0, r.x1, dy0 + dh, r.z0 + 0.03, { col: r.dado, faces: 's' });
    B.box('int_furn', r.x0, dy0, r.z0, r.x0 + 0.03, dy0 + dh, r.z1, { col: r.dado, faces: 'e' });
    B.box('int_furn', r.x1 - 0.03, dy0, r.z0, r.x1, dy0 + dh, r.z1, { col: r.dado, faces: 'w' });
  }
  // pillars (free-standing columns inside large rooms): [[x, z], ...]
  if (r.pillars) {
    for (const [px, pz] of r.pillars) {
      B.boxC('int_wall', px - 0.35, 0, pz - 0.35, px + 0.35, h, pz + 0.35, { col: r.pillarCol || wallCol });
      if (r.dado) B.box('int_furn', px - 0.37, 0.95, pz - 0.37, px + 0.37, 1.07, pz + 0.37, { col: r.dado, faces: 'nsew' });
    }
  }
  // ceiling: collider so the camera / jumps stay below it (the building roof is above)
  B.collide(r.x0 - t, h, r.z0 - t, r.x1 + t, h + 0.3, r.z1 + t);
  // front (+z) wall
  const front = r.front || 'glass';
  const door = r.door || null;
  const sill = r.glassFrom !== undefined ? r.glassFrom : 0.35;
  const z = r.z1;
  if (front === 'glass') {
    const pitch = r.mullions || 2.2;
    // split the frontage into panes around the door
    const segs = [];
    if (door) {
      segs.push([r.x0, door.x - door.w * 0.5]);
      segs.push([door.x + door.w * 0.5, r.x1]);
    } else segs.push([r.x0, r.x1]);
    for (const [a, b] of segs) {
      const n = Math.max(1, Math.round((b - a) / pitch));
      const pw = (b - a) / n;
      for (let i = 0; i < n; i++) {
        const px0 = a + i * pw;
        // mullion
        B.box('metal_painted', px0 - 0.04, 0, z - 0.08, px0 + 0.04, h, z + 0.08, { col: r.frameCol || C.charcoal });
        // sill wall
        if (sill > 0) {
          B.box('int_wall', px0, 0, z - 0.12, px0 + pw, sill, z + 0.12, { col: r.sillCol || wallCol, tile: 2.4 });
          B.collide(px0, 0, z - 0.12, px0 + pw, sill, z + 0.12);
        }
        pane(ctx, px0 + pw * 0.5, (sill + h) * 0.5, z, pw - 0.08, h - sill - 0.04, 's');
      }
      B.box('metal_painted', b - 0.04, 0, z - 0.08, b + 0.04, h, z + 0.08, { col: r.frameCol || C.charcoal });
    }
    lightSpill(ctx, r.x0 + 0.3, r.x1 - 0.3, z + 0.15, r.spill || 4.5, r.spillCol || r.lightCol || C.warmwhite, r.spillK === undefined ? 0.42 : r.spillK);
    // header beam above the glass line
    B.box('metal_painted', r.x0 - t, h - 0.04, z - 0.12, r.x1 + t, h + 0.25, z + 0.12, { col: r.frameCol || C.charcoal });
    B.collide(r.x0 - t, h - 0.04, z - 0.12, r.x1 + t, h + 0.25, z + 0.12);
  } else if (front === 'wall') {
    const ops = door ? [{ x0: door.x - door.w * 0.5, x1: door.x + door.w * 0.5, y0: 0, y1: door.h || 2.3 }] : [];
    if (r.windows) for (const w of r.windows) ops.push(w);
    B.wall('int_wall', r.x0 - t, r.x1 + t, 0, h + 0.25, z, t, { col: wallCol, tile: 2.4, openings: ops });
    frontColliders(B, r.x0 - t, r.x1 + t, 0, h + 0.25, z, t, ops);
    if (r.windows) for (const w of r.windows) pane(ctx, (w.x0 + w.x1) * 0.5, (w.y0 + w.y1) * 0.5, z, w.x1 - w.x0 - 0.08, w.y1 - w.y0 - 0.06, 's');
  }
  if (door) slidingDoor(ctx, door.x, z, door.w, door.h || 2.3, 's', door);
  // ceiling light panels (emissive, bloom a little at night)
  const nx = r.lights ? r.lights[0] : Math.max(1, Math.round((r.x1 - r.x0) / 3.5));
  const nz = r.lights ? r.lights[1] : Math.max(1, Math.round((r.z1 - r.z0) / 3.5));
  const pw = Math.min(2.4, ((r.x1 - r.x0) / nx) * 0.6);
  const lc = r.lightCol || C.lamp;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const lx = r.x0 + ((i + 0.5) / nx) * (r.x1 - r.x0);
      const lz = r.z0 + ((j + 0.5) / nz) * (r.z1 - r.z0);
      B.ceiling('int_furn', lx - pw * 0.5 - 0.05, lz - 0.37, lx + pw * 0.5 + 0.05, lz + 0.37, h - 0.015, { col: C.grey });
      B.ceiling('int_glow', lx - pw * 0.5, lz - 0.32, lx + pw * 0.5, lz + 0.32, h - 0.03, { col: bright(lc, r.lightK || 2.2) });
    }
  }
  const out = ctx.out;
  out.rooms.push({ x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1, h, door, y0: B.yOff });
  return r;
}

/**
 * shadeRing(ctx, x0, z0, x1, z1, y, spread, a) — soft contact shadow on a floor around a
 * footprint: alpha `a` at the footprint edge fading to 0 over `spread` metres outwards.
 */
export function shadeRing(ctx, x0, z0, x1, z1, y, spread, a) {
  if (!ctx.detail) return;
  const B = ctx.B;
  const s = spread || 0.35;
  const k = a === undefined ? 0.4 : a;
  const up = [0, 1, 0];
  B.quadA('int_shade', [x0 - s, y, z1 + s], [x1 + s, y, z1 + s], [x1, y, z1], [x0, y, z1], up, 0, 0, k, k);
  B.quadA('int_shade', [x0, y, z0], [x1, y, z0], [x1 + s, y, z0 - s], [x0 - s, y, z0 - s], up, k, k, 0, 0);
  B.quadA('int_shade', [x1, y, z1], [x1 + s, y, z1 + s], [x1 + s, y, z0 - s], [x1, y, z0], up, k, 0, 0, k);
  B.quadA('int_shade', [x0 - s, y, z1 + s], [x0, y, z1], [x0, y, z0], [x0 - s, y, z0 - s], up, 0, k, k, 0);
}

/**
 * shadeEdge(ctx, x0, z0, x1, z1, y, spread, a, down) — ambient-occlusion band along the inside
 * of a rectangle (room floor / ceiling perimeter): alpha `a` at the walls fading inwards.
 */
export function shadeEdge(ctx, x0, z0, x1, z1, y, spread, a, down) {
  if (!ctx.detail) return;
  const B = ctx.B;
  const s = Math.min(spread || 0.8, (x1 - x0) * 0.45, (z1 - z0) * 0.45);
  const k = a === undefined ? 0.35 : a;
  const n = down ? [0, -1, 0] : [0, 1, 0];
  B.quadA('int_shade', [x0, y, z1], [x1, y, z1], [x1 - s, y, z1 - s], [x0 + s, y, z1 - s], n, k, k, 0, 0);
  B.quadA('int_shade', [x0 + s, y, z0 + s], [x1 - s, y, z0 + s], [x1, y, z0], [x0, y, z0], n, 0, 0, k, k);
  B.quadA('int_shade', [x1 - s, y, z1 - s], [x1, y, z1], [x1, y, z0], [x1 - s, y, z0 + s], n, 0, k, k, 0);
  B.quadA('int_shade', [x0, y, z1], [x0 + s, y, z1 - s], [x0 + s, y, z0 + s], [x0, y, z0], n, k, 0, 0, k);
}

/** shadeWall(ctx, x0, x1, y0, y1, z, dir, a) — vertical gradient on a wall (alpha a at y0 → 0 at y1). */
export function shadeWall(ctx, x0, x1, y0, y1, zOrX, dir, a) {
  if (!ctx.detail) return;
  const B = ctx.B;
  const k = a === undefined ? 0.3 : a;
  const e = 0.012;
  if (dir === 's') B.quadA('int_shade', [x0, y0, zOrX + e], [x1, y0, zOrX + e], [x1, y1, zOrX + e], [x0, y1, zOrX + e], [0, 0, 1], k, k, 0, 0);
  else if (dir === 'n') B.quadA('int_shade', [x1, y0, zOrX - e], [x0, y0, zOrX - e], [x0, y1, zOrX - e], [x1, y1, zOrX - e], [0, 0, -1], k, k, 0, 0);
  else if (dir === 'e') B.quadA('int_shade', [zOrX + e, y0, x1], [zOrX + e, y0, x0], [zOrX + e, y1, x0], [zOrX + e, y1, x1], [1, 0, 0], k, k, 0, 0);
  else B.quadA('int_shade', [zOrX - e, y0, x0], [zOrX - e, y0, x1], [zOrX - e, y1, x1], [zOrX - e, y1, x0], [-1, 0, 0], k, k, 0, 0);
}

/**
 * lightPool(ctx, x, z, r, colour, k) — night light pool on the ground (additive disc fading
 * to its rim; shown only at night). The rim follows the real ground outside the lot.
 */
export function lightPool(ctx, x, z, r, colour, k) {
  if (!ctx.detail || ctx.dry) return;
  const B = ctx.B;
  const c = colour || C.warmwhite;
  const a = k === undefined ? 0.5 : k;
  const segs = 12;
  const up = [0, 1, 0];
  const y0 = ctx.groundY(x, z);
  const ri = r * 0.42;
  const am = a * 0.36;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    const xi0 = x + c0 * ri;
    const zi0 = z + s0 * ri;
    const xi1 = x + c1 * ri;
    const zi1 = z + s1 * ri;
    const xo0 = x + c0 * r;
    const zo0 = z + s0 * r;
    const xo1 = x + c1 * r;
    const zo1 = z + s1 * r;
    const yi0 = ctx.groundY(xi0, zi0);
    const yi1 = ctx.groundY(xi1, zi1);
    // hot core (triangle-fan slice as a degenerate quad), then a soft skirt fading to nothing
    B.quadA('ext_pool', [x, y0, z], [xi1, yi1, zi1], [xi0, yi0, zi0], [x, y0, z], up, a, am, am, a, c);
    B.quadA('ext_pool', [xi0, yi0, zi0], [xi1, yi1, zi1], [xo1, ctx.groundY(xo1, zo1), zo1], [xo0, ctx.groundY(xo0, zo0), zo0], up, am, am, 0, 0, c);
  }
}

/**
 * lightSpill(ctx, x0, x1, z, depth, colour, k) — light falling out of a lit front (glass wall,
 * open bay, canopy edge at lot-frame z, towards +z) onto the forecourt / sidewalk at night.
 */
export function lightSpill(ctx, x0, x1, z, depth, colour, k) {
  if (!ctx.detail || ctx.dry) return;
  const B = ctx.B;
  const c = colour || C.warmwhite;
  const a = k === undefined ? 0.45 : k;
  const up = [0, 1, 0];
  const n = Math.max(1, Math.round((x1 - x0) / 3));
  const zm = z + depth * 0.4;
  const zf = z + depth;
  const side = Math.min(1.5, depth * 0.4);
  for (let i = 0; i < n; i++) {
    const xa = x0 + ((x1 - x0) * i) / n;
    const xb = x0 + ((x1 - x0) * (i + 1)) / n;
    B.quadA('ext_pool', [xa, ctx.groundY(xa, zm), zm], [xb, ctx.groundY(xb, zm), zm], [xb, ctx.groundY(xb, z), z], [xa, ctx.groundY(xa, z), z], up, a * 0.45, a * 0.45, a, a, c);
    B.quadA('ext_pool', [xa, ctx.groundY(xa, zf), zf], [xb, ctx.groundY(xb, zf), zf], [xb, ctx.groundY(xb, zm), zm], [xa, ctx.groundY(xa, zm), zm], up, 0, 0, a * 0.45, a * 0.45, c);
  }
  // soft ends
  for (const [xe, dx] of [[x0, -side], [x1, side]]) {
    const xo = xe + dx;
    const pa = [Math.min(xe, xo), 0, zm];
    const pb = [Math.max(xe, xo), 0, zm];
    const pc = [Math.max(xe, xo), 0, z];
    const pd = [Math.min(xe, xo), 0, z];
    for (const p of [pa, pb, pc, pd]) p[1] = ctx.groundY(p[0], p[2]);
    const inner = dx < 0 ? [0, a * 0.45, a, 0] : [a * 0.45, 0, 0, a];
    B.quadA('ext_pool', pa, pb, pc, pd, up, inner[0], inner[1], inner[2], inner[3], c);
  }
}

/** colliders for a wall with openings (lot frame) */
export function frontColliders(B, x0, x1, y0, y1, z, t, ops) {
  const half = t * 0.5;
  if (!ops || !ops.length) {
    B.collide(x0, y0, z - half, x1, y1, z + half);
    return;
  }
  const sorted = ops.slice().sort((a, b) => a.x0 - b.x0);
  let x = x0;
  for (const op of sorted) {
    const ax = Math.max(x, Math.min(op.x0, x1));
    const bx = Math.max(ax, Math.min(op.x1, x1));
    if (ax > x + 1e-3) B.collide(x, y0, z - half, ax, y1, z + half);
    if (bx > ax + 1e-3) {
      if (op.y1 < y1 - 1e-3) B.collide(ax, op.y1, z - half, bx, y1, z + half);
      if (op.y0 > y0 + 1e-3) B.collide(ax, y0, z - half, bx, op.y0, z + half);
    }
    x = bx;
  }
  if (x < x1 - 1e-3) B.collide(x, y0, z - half, x1, y1, z + half);
}

/**
 * pane(ctx, x, y, z, w, h, dir) — breakable glass pane (geometry in the 'glass' bucket +
 * record in ctx.out.panes: solid for characters / bullets, a sensor for vehicles).
 */
export function pane(ctx, x, y, z, w, h, dir, opts) {
  const B = ctx.B;
  const q = B.panel('glass', x, y, z, w, h, dir, { col: (opts && opts.col) || WHITE });
  // inner face too (visible from inside, double-sided look without DoubleSide)
  const back = dir === 's' ? 'n' : dir === 'n' ? 's' : dir === 'e' ? 'w' : 'e';
  const q2 = B.panel('glass', x, y, z, w, h, back, { col: (opts && opts.col) || WHITE, inset: -0.01 });
  const rec = { x, y: y + B.yOff, z, w, h, dir, first: q.first, first2: q2.first, broken: false, id: ctx.out.panes.length };
  ctx.out.panes.push(rec);
  return rec;
}

/** slidingDoor(ctx, x, z, w, h, dir, opts) — automatic glass door record (two sliding leaves). */
export function slidingDoor(ctx, x, z, w, h, dir, opts) {
  const B = ctx.B;
  const o = opts || {};
  // frame posts
  const fc = o.frameCol || C.charcoal;
  if (dir === 's' || dir === 'n') {
    B.box('metal_painted', x - w * 0.5 - 0.08, 0, z - 0.1, x - w * 0.5, h + 0.12, z + 0.1, { col: fc });
    B.box('metal_painted', x + w * 0.5, 0, z - 0.1, x + w * 0.5 + 0.08, h + 0.12, z + 0.1, { col: fc });
    B.box('metal_painted', x - w * 0.5 - 0.08, h, z - 0.12, x + w * 0.5 + 0.08, h + 0.14, z + 0.12, { col: fc });
    // door mat
    B.flat('int_furn', x - w * 0.5, z - 1.0, x + w * 0.5, z - 0.15, 0.045, { col: C.charcoal });
  } else {
    B.box('metal_painted', x - 0.1, 0, z - w * 0.5 - 0.08, x + 0.1, h + 0.12, z - w * 0.5, { col: fc });
    B.box('metal_painted', x - 0.1, 0, z + w * 0.5, x + 0.1, h + 0.12, z + w * 0.5 + 0.08, { col: fc });
    B.box('metal_painted', x - 0.12, h, z - w * 0.5 - 0.08, x + 0.12, h + 0.14, z + w * 0.5 + 0.08, { col: fc });
  }
  const rec = { x, y: h * 0.5 + B.yOff, z, w, h, dir, kind: "slide", id: ctx.out.doors.length, label: o.label || null, yOff: B.yOff };
  ctx.out.doors.push(rec);
  ctx.out.spots.door = ctx.out.spots.door || [];
  // the door spot: just outside the leaves, facing in
  const yaw = dirYaw(dir);
  const ox = dir === 'e' ? 1.4 : dir === 'w' ? -1.4 : 0;
  const oz = dir === 's' ? 1.4 : dir === 'n' ? -1.4 : 0;
  ctx.out.spots.door.push({ x: x + ox, y: B.yOff, z: z + oz, yaw: yaw + Math.PI, kind: "door" });
  return rec;
}

/** shutter(ctx, x, z, w, h, dir, opts) — roller shutter record over a bay opening. */
export function shutter(ctx, x, z, w, h, dir, opts) {
  const B = ctx.B;
  const o = opts || {};
  const fc = o.frameCol || C.darkgrey;
  // housing above the opening
  if (dir === 's' || dir === 'n') {
    B.box('metal_painted', x - w * 0.5 - 0.15, h, z - 0.35, x + w * 0.5 + 0.15, h + 0.5, z + 0.1, { col: fc });
    B.collide(x - w * 0.5 - 0.15, h, z - 0.35, x + w * 0.5 + 0.15, h + 0.5, z + 0.1);
    B.box('metal_painted', x - w * 0.5 - 0.12, 0, z - 0.12, x - w * 0.5, h, z + 0.08, { col: fc });
    B.box('metal_painted', x + w * 0.5, 0, z - 0.12, x + w * 0.5 + 0.12, h, z + 0.08, { col: fc });
  }
  const rec = { x, y: h * 0.5 + B.yOff, z, w, h, dir, kind: "shutter", col: o.col || C.steel, id: ctx.out.shutters.length, open: o.open || false, fixed: !!o.fixed, yOff: B.yOff };
  ctx.out.shutters.push(rec);
  return rec;
}

/** planter(ctx, x, z, opts) — a potted plant (square pot, bushy top to ~1.6 m) with a collider. */
export function planter(ctx, x, z, o) {
  const B = ctx.B;
  const q = o || {};
  const s = q.s || 0.38;
  const h = q.h || 1.6;
  B.boxC('int_furn', x - s, 0.04, z - s, x + s, 0.5, z + s, { col: q.pot || C.darkgrey });
  B.box('int_furn', x - s * 0.85, 0.5, z - s * 0.85, x + s * 0.85, h * 0.72, z + s * 0.85, { col: C.green });
  B.box('int_furn', x - s * 0.55, h * 0.72, z - s * 0.55, x + s * 0.55, h, z + s * 0.55, { col: col(0x2a9d5c) });
  shadeRing(ctx, x - s, z - s, x + s, z + s, 0.045, 0.3, 0.3);
}

/**
 * displayCase(ctx, x, z, len, axis, opts) — a waist-high showcase: plinth, lit bed with a row of
 * items, chrome hood frame. opts: {col, bed, items: [rgb…], depth}.
 */
export function displayCase(ctx, x, z, len, axis, o) {
  const B = ctx.B;
  const q = o || {};
  const ax = axis === 'x';
  const hl = len * 0.5;
  const hd = (q.depth || 0.7) * 0.5;
  const x0 = ax ? x - hl : x - hd;
  const x1 = ax ? x + hl : x + hd;
  const z0 = ax ? z - hd : z - hl;
  const z1 = ax ? z + hd : z + hl;
  B.box('int_furn', x0, 0.04, z0, x1, 0.78, z1, { col: q.col || C.darkwood });
  B.flat('int_glow', x0 + 0.05, z0 + 0.05, x1 - 0.05, z1 - 0.05, 0.79, { col: bright(q.bed || C.cream, 0.6) });
  if (q.goods) {
    // a painted bed seen from above (one quad per ~1.6 m, u along the case)
    const nseg = Math.max(1, Math.round(len / 1.6));
    const sl = len / nseg;
    for (let i = 0; i < nseg; i++) {
      const uv = ctx.goods(q.goods, ctx.rng.int(3));
      const a0 = (ax ? x0 : z0) + i * sl + 0.04;
      const a1 = a0 + sl - 0.08;
      const y = 0.8;
      const UV = [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]];
      if (ax) B.quad('int_print', [a0, y, z1 - 0.06], [a1, y, z1 - 0.06], [a1, y, z0 + 0.06], [a0, y, z0 + 0.06], [0, 1, 0], UV, WHITE);
      else B.quad('int_print', [x0 + 0.06, y, a0], [x0 + 0.06, y, a1], [x1 - 0.06, y, a1], [x1 - 0.06, y, a0], [0, 1, 0], UV, WHITE);
    }
  } else {
    const n = Math.max(1, Math.floor(len / 0.55));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const ix = ax ? x0 + t * len : x;
      const iz = ax ? z : z0 + t * len;
      const a = ax ? 0.18 : 0.08;
      const b = ax ? 0.08 : 0.18;
      B.box('int_furn', ix - a, 0.8, iz - b, ix + a, 0.86, iz + b, { col: q.items ? q.items[i % q.items.length] : C.black });
    }
  }
  // hood: corner posts + a rim (the "glass" is left to the imagination: no transparent draw)
  for (const cx of [x0 + 0.02, x1 - 0.02]) for (const cz of [z0 + 0.02, z1 - 0.02]) B.box('int_furn', cx - 0.02, 0.78, cz - 0.02, cx + 0.02, 1.04, cz + 0.02, { col: C.chrome });
  B.box('int_furn', x0, 1.02, z0, x1, 1.05, z0 + 0.04, { col: C.chrome, faces: 'nsewtb' });
  B.box('int_furn', x0, 1.02, z1 - 0.04, x1, 1.05, z1, { col: C.chrome, faces: 'nsewtb' });
  B.box('int_furn', x0, 1.02, z0, x0 + 0.04, 1.05, z1, { col: C.chrome, faces: 'nsewtb' });
  B.box('int_furn', x1 - 0.04, 1.02, z0, x1, 1.05, z1, { col: C.chrome, faces: 'nsewtb' });
  B.collide(x0, 0.04, z0, x1, 1.05, z1);
  shadeRing(ctx, x0, z0, x1, z1, 0.045, 0.35, 0.34);
}

/**
 * desk(ctx, x, z, dir, opts) — office desk (1.4 × 0.72 m) with a monitor and a chair on the
 * `dir` side ('n' | 's' | 'e' | 'w'). opts: {col, top, chair}.
 */
export function desk(ctx, x, z, dir, o) {
  const B = ctx.B;
  const q = o || {};
  const ax = dir === 'n' || dir === 's';
  const sg = dir === 'n' || dir === 'w' ? -1 : 1;
  const hw = ax ? 0.7 : 0.36;
  const hd = ax ? 0.36 : 0.7;
  B.box('int_furn', x - hw, 0.7, z - hd, x + hw, 0.75, z + hd, { col: q.top || C.wood, faces: 'nsewtb' });
  B.box('int_furn', x - hw + 0.05, 0.04, z - hd + 0.05, x + hw - 0.05, 0.7, z + hd - 0.05, { col: q.col || C.grey });
  B.collide(x - hw, 0.04, z - hd, x + hw, 0.75, z + hd);
  if (ax) {
    B.box('int_furn', x - 0.25, 0.78, z - sg * 0.14 - 0.02, x + 0.25, 1.12, z - sg * 0.14 + 0.02, { col: C.black });
    B.panel('int_glow', x, 0.95, z - sg * 0.14 + sg * 0.025, 0.44, 0.28, sg > 0 ? 's' : 'n', { col: C.skyblue, glow: 0.6 });
  } else {
    B.box('int_furn', x - sg * 0.14 - 0.02, 0.78, z - 0.25, x - sg * 0.14 + 0.02, 1.12, z + 0.25, { col: C.black });
    B.panel('int_glow', x - sg * 0.14 + sg * 0.025, 0.95, z, 0.44, 0.28, sg > 0 ? 'e' : 'w', { col: C.skyblue, glow: 0.6 });
  }
  const cx = ax ? x : x + sg * 0.78;
  const cz = ax ? z + sg * 0.78 : z;
  const cc = q.chair || C.charcoal;
  B.box('int_furn', cx - 0.22, 0.3, cz - 0.22, cx + 0.22, 0.46, cz + 0.22, { col: cc, faces: 'nsewtb' });
  B.box('int_furn', cx - 0.04, 0.04, cz - 0.04, cx + 0.04, 0.3, cz + 0.04, { col: C.chrome });
  if (ax) B.box('int_furn', cx - 0.22, 0.46, cz + sg * 0.17, cx + 0.22, 0.95, cz + sg * 0.22, { col: cc });
  else B.box('int_furn', cx + sg * 0.17, 0.46, cz - 0.22, cx + sg * 0.22, 0.95, cz + 0.22, { col: cc });
  shadeRing(ctx, x - hw, z - hd, x + hw, z + hd, 0.045, 0.3, 0.3);
}

/** ropeLine(ctx, pts, opts) — queue stanchions at pts [[x, z]…] joined by ropes (axis-aligned runs). */
export function ropeLine(ctx, pts, o) {
  const B = ctx.B;
  const q = o || {};
  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i];
    B.cyl('int_furn', x, 0.04, z, 0.16, 0.03, { col: q.col || C.gold, segs: 8 });
    B.cyl('int_furn', x, 0.04, z, 0.035, 0.95, { col: q.col || C.gold, segs: 6 });
    if (i === 0) continue;
    const [px, pz] = pts[i - 1];
    B.box('int_furn', Math.min(x, px) - 0.015, 0.84, Math.min(z, pz) - 0.015, Math.max(x, px) + 0.015, 0.88, Math.max(z, pz) + 0.015, { col: q.rope || C.carpet, faces: 'nsewtb' });
  }
}

/** bars(ctx, x0, z0, x1, z1, h, opts) — a run of vertical steel bars (cell front) with a collider. */
export function bars(ctx, x0, z0, x1, z1, h, o) {
  const B = ctx.B;
  const q = o || {};
  const len = Math.hypot(x1 - x0, z1 - z0);
  const n = Math.max(2, Math.round(len / 0.16));
  const c = q.col || C.darkgrey;
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    const z = z0 + ((z1 - z0) * i) / n;
    B.box('int_furn', x - 0.018, 0.04, z - 0.018, x + 0.018, h, z + 0.018, { col: c, faces: 'nsew' });
  }
  for (const y of [0.1, h * 0.5, h - 0.06]) B.box('int_furn', Math.min(x0, x1) - 0.03, y, Math.min(z0, z1) - 0.03, Math.max(x0, x1) + 0.03, y + 0.05, Math.max(z0, z1) + 0.03, { col: c, faces: 'nsewtb' });
  B.collide(Math.min(x0, x1) - 0.04, 0.04, Math.min(z0, z1) - 0.04, Math.max(x0, x1) + 0.04, h, Math.max(z0, z1) + 0.04);
}

/**
 * counter(ctx, x, z, w, dir, opts) — sales counter (lot frame centre, length w along the
 * facing side) with a register; registers clerk + counter spots. dir = the side customers stand.
 */
export function counter(ctx, x, z, w, dir, opts) {
  const B = ctx.B;
  const o = opts || {};
  const d = o.depth || 0.7;
  const h = o.h || 0.95;
  const cc = o.col || C.wood;
  const top = o.topCol || C.offwhite;
  if (dir === 's' || dir === 'n') {
    B.boxC('int_furn', x - w * 0.5, 0.04, z - d * 0.5, x + w * 0.5, h, z + d * 0.5, { col: cc });
    B.box('int_furn', x - w * 0.5 - 0.03, h, z - d * 0.5 - 0.03, x + w * 0.5 + 0.03, h + 0.05, z + d * 0.5 + 0.03, { col: top });
  } else {
    B.boxC('int_furn', x - d * 0.5, 0.04, z - w * 0.5, x + d * 0.5, h, z + w * 0.5, { col: cc });
    B.box('int_furn', x - d * 0.5 - 0.03, h, z - w * 0.5 - 0.03, x + d * 0.5 + 0.03, h + 0.05, z + w * 0.5 + 0.03, { col: top });
  }
  if (dir === 's' || dir === 'n') shadeRing(ctx, x - w * 0.5, z - d * 0.5, x + w * 0.5, z + d * 0.5, 0.052, 0.4, 0.42);
  else shadeRing(ctx, x - d * 0.5, z - w * 0.5, x + d * 0.5, z + w * 0.5, 0.052, 0.4, 0.42);
  // register + screen
  const rx = dir === 's' || dir === 'n' ? x + Math.min(w * 0.3, 1.2) : x;
  const rz = dir === 's' || dir === 'n' ? z : z + Math.min(w * 0.3, 1.2);
  B.box('int_furn', rx - 0.22, h + 0.05, rz - 0.18, rx + 0.22, h + 0.3, rz + 0.18, { col: C.darkgrey });
  B.box('int_glow', rx - 0.16, h + 0.3, rz - 0.02, rx + 0.16, h + 0.55, rz + 0.02, { col: C.cyan, faces: dir === 's' ? 's' : dir === 'n' ? 'n' : 'e', glow: 1 });
  const yaw = dirYaw(dir);
  const bx = dir === 'e' ? -1 : dir === 'w' ? 1 : 0;
  const bz = dir === 's' ? -1 : dir === 'n' ? 1 : 0;
  const clerk = { x: x + bx * (d * 0.5 + 0.45), y: B.yOff, z: z + bz * (d * 0.5 + 0.45), yaw, kind: "clerk" };
  const cust = { x: x - bx * (d * 0.5 + 0.6), y: B.yOff, z: z - bz * (d * 0.5 + 0.6), yaw: yaw + Math.PI, kind: "counter" };
  ctx.out.spots.clerk = ctx.out.spots.clerk || [];
  ctx.out.spots.counter = ctx.out.spots.counter || [];
  ctx.out.spots.clerk.push(clerk);
  ctx.out.spots.counter.push(cust);
  return { clerk, cust };
}

const GOODS_VARIANTS = 3;
const GONDOLA_MIX = ['snack', 'box', 'cup', 'snack', 'book', 'box', 'snack'];
/** goods kind of shelf level l: opts.goods as a kind, a list (per level), or the konbini mix */
function goodsKind(g, rng, l) {
  if (typeof g === 'string') return g;
  if (Array.isArray(g) && g.length) return g[l % g.length];
  return GONDOLA_MIX[rng.int(GONDOLA_MIX.length)];
}

/**
 * shelfUnit(ctx, x, z, len, axis, opts) — gondola shelf along x ('x': faces n / s) or z, stocked
 * with painted goods strips (opts.goods: kind | [kind per level]; default a konbini mix).
 */
export function shelfUnit(ctx, x, z, len, axis, opts) {
  const B = ctx.B;
  const o = opts || {};
  const rng = ctx.rng;
  const h = o.h || 1.6;
  const depth = o.depth || 0.9;
  const levels = o.levels || 4;
  const both = o.both !== false;
  const sc = o.col || C.shelf;
  const ax = axis === 'x';
  const x0 = ax ? x - len * 0.5 : x - depth * 0.5;
  const x1 = ax ? x + len * 0.5 : x + depth * 0.5;
  const z0 = ax ? z - depth * 0.5 : z - len * 0.5;
  const z1 = ax ? z + depth * 0.5 : z + len * 0.5;
  // back board + base + shelves
  B.collide(x0, 0.04, z0, x1, h, z1);
  shadeRing(ctx, x0, z0, x1, z1, 0.052, 0.4, 0.45);
  B.box('int_furn', x0, 0.04, z0, x1, 0.2, z1, { col: C.darkgrey });
  if (ax) B.box('int_furn', x0, 0.2, z - 0.03, x1, h, z + 0.03, { col: sc });
  else B.box('int_furn', x - 0.03, 0.2, z0, x + 0.03, h, z1, { col: sc });
  for (let l = 0; l < levels; l++) {
    const y = 0.2 + (l * (h - 0.25)) / levels;
    B.box('int_furn', x0, y, z0, x1, y + 0.04, z1, { col: sc, faces: 'nsewtb' });
    // goods: one painted strip per ~0.9 m and side (sign atlas, interior shading) in front of a
    // dark block that gives the stock its depth
    const gap = (h - 0.25) / levels;
    const ph = Math.min(0.3, gap - 0.05);
    const pd = depth * 0.5 - 0.06;
    const kind = goodsKind(o.goods, rng, l);
    const sides = both ? [-1, 1] : [o.side || 1];
    for (const side of sides) {
      const nseg = Math.max(1, Math.round(len / 0.9));
      const sw = len / nseg;
      const v0 = rng.int(GOODS_VARIANTS);
      const yc = y + 0.04 + ph * 0.5;
      if (ax) {
        const za = side > 0 ? z + 0.03 : z - 0.03 - pd;
        B.box('int_furn', x0 + 0.02, y + 0.04, za, x1 - 0.02, y + 0.04 + ph * 0.55, za + pd, { col: C.stock, faces: 't' });
        const zf = side > 0 ? za + pd : za;
        for (let i = 0; i < nseg; i++) B.panel('int_print', x0 + (i + 0.5) * sw, yc, zf, sw - 0.02, ph, side > 0 ? 's' : 'n', { uvs: ctx.goods(kind, (v0 + i) % GOODS_VARIANTS) });
      } else {
        const xa = side > 0 ? x + 0.03 : x - 0.03 - pd;
        B.box('int_furn', xa, y + 0.04, z0 + 0.02, xa + pd, y + 0.04 + ph * 0.55, z1 - 0.02, { col: C.stock, faces: 't' });
        const xf = side > 0 ? xa + pd : xa;
        for (let i = 0; i < nseg; i++) B.panel('int_print', xf, yc, z0 + (i + 0.5) * sw, sw - 0.02, ph, side > 0 ? 'e' : 'w', { uvs: ctx.goods(kind, (v0 + i) % GOODS_VARIANTS) });
      }
    }
  }
  // end caps
  if (ax) {
    B.box('int_furn', x0 - 0.03, 0.04, z0, x0, h, z1, { col: sc });
    B.box('int_furn', x1, 0.04, z0, x1 + 0.03, h, z1, { col: sc });
  } else {
    B.box('int_furn', x0, 0.04, z0 - 0.03, x1, h, z0, { col: sc });
    B.box('int_furn', x0, 0.04, z1, x1, h, z1 + 0.03, { col: sc });
  }
}

/** fridgeWall(ctx, x0, x1, z, dir, opts) — lit glass-door fridges along the wall at z (facing dir). */
export function fridgeWall(ctx, x0, x1, z, dir, opts) {
  const B = ctx.B;
  const o = opts || {};
  const h = o.h || 2.1;
  const d = 0.8;
  const n = Math.max(1, Math.floor((x1 - x0) / 1.0));
  const w = (x1 - x0) / n;
  const zf = dir === 's' ? z + d : z - d;
  const za = Math.min(z, zf);
  const zb = Math.max(z, zf);
  B.collide(x0, 0.04, za, x1, h, zb);
  shadeRing(ctx, x0, za, x1, zb, 0.052, 0.45, 0.4);
  B.box('int_furn', x0, 0.04, za, x1, h, zb, { col: C.charcoal, faces: dir === 's' ? 'ewt' : 'ewt' });
  // top light band
  B.box('int_glow', x0, h - 0.18, za, x1, h - 0.04, zb, { col: C.white, faces: dir, glow: 1 });
  for (let i = 0; i < n; i++) {
    const fx0 = x0 + i * w;
    // interior back (bright) + bottle rows
    const bz = dir === 's' ? zf - 0.06 : zf + 0.06;
    B.panel('int_glow', fx0 + w * 0.5, (h - 0.2) * 0.5 + 0.1, dir === 's' ? za + 0.04 : zb - 0.04, w - 0.1, h - 0.4, dir, { col: C.offwhite, glow: 0.6 });
    for (let l = 0; l < 4; l++) {
      const y = 0.3 + l * 0.42;
      B.box('int_furn', fx0 + 0.05, y, za + 0.1, fx0 + w - 0.05, y + 0.03, zb - 0.1, { col: C.chrome });
      const zm = (za + zb) * 0.5;
      B.box('int_furn', fx0 + 0.08, y + 0.03, zm - 0.15, fx0 + w - 0.08, y + 0.2, zm + 0.15, { col: C.stock, faces: 't' });
      B.panel('int_print', fx0 + w * 0.5, y + 0.03 + 0.17, dir === 's' ? zm + 0.15 : zm - 0.15, w - 0.16, 0.34, dir, { uvs: ctx.goods(l === 0 && o.bento ? 'bento' : 'drink', ctx.rng.int(GOODS_VARIANTS)) });
    }
    // glass door + frame
    pane(ctx, fx0 + w * 0.5, (h - 0.2) * 0.5 + 0.1, bz, w - 0.08, h - 0.4, dir, { col: C.white });
    B.box('metal_painted', fx0 - 0.02, 0.04, za, fx0 + 0.02, h, zb, { col: C.charcoal });
  }
  B.box('metal_painted', x1 - 0.02, 0.04, za, x1 + 0.02, h, zb, { col: C.charcoal });
}

/** rack(ctx, x, z, len, axis, opts) — clothes rail with hanging garments. */
export function clothesRack(ctx, x, z, len, axis, opts) {
  const B = ctx.B;
  const o = opts || {};
  const h = o.h || 1.5;
  const ax = axis === 'x';
  const rail = C.chrome;
  if (ax) {
    B.box('int_furn', x - len * 0.5, h - 0.03, z - 0.03, x + len * 0.5, h + 0.03, z + 0.03, { col: rail });
    B.cyl('int_furn', x - len * 0.5 + 0.1, 0.04, z, 0.03, h, { col: rail, segs: 6 });
    B.cyl('int_furn', x + len * 0.5 - 0.1, 0.04, z, 0.03, h, { col: rail, segs: 6 });
    B.collide(x - len * 0.5, 0.04, z - 0.3, x + len * 0.5, h, z + 0.3);
  } else {
    B.box('int_furn', x - 0.03, h - 0.03, z - len * 0.5, x + 0.03, h + 0.03, z + len * 0.5, { col: rail });
    B.cyl('int_furn', x, 0.04, z - len * 0.5 + 0.1, 0.03, h, { col: rail, segs: 6 });
    B.cyl('int_furn', x, 0.04, z + len * 0.5 - 0.1, 0.03, h, { col: rail, segs: 6 });
    B.collide(x - 0.3, 0.04, z - len * 0.5, x + 0.3, h, z + len * 0.5);
  }
  const n = Math.floor(len / 0.22);
  for (let i = 0; i < n; i++) {
    if (ctx.rng.chance(0.15)) continue;
    const c = ctx.rng.pick(CLOTH_COLORS);
    const gl = 0.6 + ctx.rng.range(0, 0.4);
    const s = -len * 0.5 + 0.15 + i * 0.22;
    if (ax) B.box('int_furn', x + s, h - 0.08 - gl, z - 0.22, x + s + 0.1, h - 0.08, z + 0.22, { col: c, faces: 'nsewtb' });
    else B.box('int_furn', x - 0.22, h - 0.08 - gl, z + s, x + 0.22, h - 0.08, z + s + 0.1, { col: c, faces: 'nsewtb' });
  }
}

/** mannequin(ctx, x, z, yaw, opts) — simple figure with a coloured outfit on a round base. */
export function mannequin(ctx, x, z, yaw, opts) {
  const B = ctx.B;
  const o = opts || {};
  const top = o.top || ctx.rng.pick(CLOTH_COLORS);
  const bottom = o.bottom || ctx.rng.pick(CLOTH_COLORS);
  const skin = C.ivory;
  B.cyl('int_furn', x, 0.04, z, 0.25, 0.04, { col: C.chrome, segs: 10 });
  B.cyl('int_furn', x, 0.08, z, 0.02, 0.2, { col: C.chrome, segs: 6 });
  // legs / skirt
  B.cyl('int_furn', x, 0.28, z, 0.17, 0.75, { col: bottom, segs: 8, r2: 0.15 });
  // torso
  B.cyl('int_furn', x, 1.02, z, 0.16, 0.55, { col: top, segs: 8, r2: 0.19 });
  // shoulders / arms
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  for (const side of [-1, 1]) {
    const ax = x + c * side * 0.24;
    const az = z - s * side * 0.24;
    B.cyl('int_furn', ax, 0.95, az, 0.05, 0.6, { col: top, segs: 6 });
  }
  // neck + head
  B.cyl('int_furn', x, 1.56, z, 0.05, 0.1, { col: skin, segs: 6 });
  B.cyl('int_furn', x, 1.65, z, 0.11, 0.24, { col: skin, segs: 8, r2: 0.08 });
  B.collide(x - 0.25, 0.04, z - 0.25, x + 0.25, 1.9, z + 0.25);
  shadeRing(ctx, x - 0.15, z - 0.15, x + 0.15, z + 0.15, 0.052, 0.3, 0.35);
}

/** booth(ctx, x, z, opts) — fitting booth (three walls + curtain). */
export function fittingBooth(ctx, x, z, opts) {
  const B = ctx.B;
  const o = opts || {};
  const w = 1.2;
  const d = 1.2;
  const h = 2.2;
  const cc = o.col || C.offwhite;
  const open = o.dir || 's';
  B.box('int_furn', x - w * 0.5, 0.04, z - d * 0.5, x + w * 0.5, h, z - d * 0.5 + 0.06, { col: cc });
  B.box('int_furn', x - w * 0.5, 0.04, z - d * 0.5, x - w * 0.5 + 0.06, h, z + d * 0.5, { col: cc });
  B.box('int_furn', x + w * 0.5 - 0.06, 0.04, z - d * 0.5, x + w * 0.5, h, z + d * 0.5, { col: cc });
  B.collide(x - w * 0.5, 0.04, z - d * 0.5, x + w * 0.5, h, z - d * 0.5 + 0.06);
  B.collide(x - w * 0.5, 0.04, z - d * 0.5, x - w * 0.5 + 0.06, h, z + d * 0.5);
  B.collide(x + w * 0.5 - 0.06, 0.04, z - d * 0.5, x + w * 0.5, h, z + d * 0.5);
  B.box('int_furn', x - w * 0.5, h, z - d * 0.5, x + w * 0.5, h + 0.06, z + d * 0.5, { col: cc });
  shadeRing(ctx, x - w * 0.5, z - d * 0.5, x + w * 0.5, z + d * 0.5, 0.052, 0.35, 0.35);
  // curtain (half drawn), rail
  B.box('int_furn', x - w * 0.5, h - 0.05, z + d * 0.5 - 0.05, x + w * 0.5, h, z + d * 0.5, { col: C.chrome });
  const cw = w * (0.45 + ctx.rng.range(0, 0.3));
  B.box('int_furn', x - w * 0.5 + 0.05, 0.1, z + d * 0.5 - 0.06, x - w * 0.5 + 0.05 + cw, h - 0.06, z + d * 0.5 - 0.02, { col: o.curtain || C.coral, faces: 'nsewtb' });
  // mirror
  B.panel('int_glow', x, 1.2, z - d * 0.5 + 0.08, w - 0.3, 1.8, open, { col: C.skyblue, glow: 0.25 });
}

/** chairs(ctx, x, z, n, axis, opts) — a row of waiting chairs. */
export function chairRow(ctx, x, z, n, axis, opts) {
  const B = ctx.B;
  const o = opts || {};
  const cc = o.col || C.navy;
  const pitch = 0.6;
  const len = n * pitch;
  const ax = axis === 'x';
  const facing = o.facing || 's';
  const x0 = ax ? x - len * 0.5 : x - 0.25;
  const x1 = ax ? x + len * 0.5 : x + 0.25;
  const z0 = ax ? z - 0.25 : z - len * 0.5;
  const z1 = ax ? z + 0.25 : z + len * 0.5;
  B.box('int_furn', x0, 0.4, z0, x1, 0.47, z1, { col: cc });
  // backrest on the far side from `facing`
  if (ax) {
    const bz = facing === 's' ? z0 : z1 - 0.06;
    B.box('int_furn', x0, 0.47, bz, x1, 0.95, bz + 0.06, { col: cc });
  } else {
    const bx = facing === 'e' ? x0 : x1 - 0.06;
    B.box('int_furn', bx, 0.47, z0, bx + 0.06, 0.95, z1, { col: cc });
  }
  B.box('int_furn', x0 + 0.1, 0.04, z0 + 0.1, x0 + 0.16, 0.4, z1 - 0.1, { col: C.steel });
  B.box('int_furn', x1 - 0.16, 0.04, z0 + 0.1, x1 - 0.1, 0.4, z1 - 0.1, { col: C.steel });
  B.collide(x0, 0.04, z0, x1, 0.95, z1);
  shadeRing(ctx, x0 + 0.05, z0 + 0.05, x1 - 0.05, z1 - 0.05, 0.052, 0.3, 0.3);
}

/** poster(ctx, x, y, z, w, h, dir, uv, glow) — a sign cell on a wall. */
export function poster(ctx, x, y, z, w, h, dir, uv, glow) {
  return ctx.B.panel('sign', x, y, z, w, h, dir, { uvs: uv, glow: glow || 0 });
}

// ------------------------------------------------------------------------------------------------
// exterior kit
// ------------------------------------------------------------------------------------------------

/**
 * massing(ctx, m) — upper storeys / solid building mass: a box with a facade material on
 * its sides and a flat roof with parapet (+ one collider). m = {x0, x1, z0, z1, y0, y1, fac
 * (facade key or null → 'tiles' / 'plaster'), col, roofCol, parapet (m), skipFaces}.
 */
export function massing(ctx, m) {
  const B = ctx.B;
  const key = m.fac ? ctx.facade(m.fac) : m.key || 'plaster';
  const tile = m.fac ? ctx.facadeTile(m.fac) : m.tile || 2.4;
  const uvO = m.fac ? ctx.facadeTile(m.fac, true) : null;
  const opts = { col: m.col || WHITE, tile, faces: m.faces || 'nsew' };
  if (uvO) {
    // facade textures: u per bay, v per floor → scale x by tileW and y by tileH separately
    facadeBox(ctx, key, m.x0, m.y0, m.z0, m.x1, m.y1, m.z1, uvO, m.faces || 'nsew', m.col || WHITE);
  } else B.box(key, m.x0, m.y0, m.z0, m.x1, m.y1, m.z1, opts);
  // roof
  const rc = m.roofCol || C.grey;
  B.flat('roof_flat', m.x0, m.z0, m.x1, m.z1, m.y1, { tile: 3, col: rc });
  const p = m.parapet !== undefined ? m.parapet : 0.6;
  if (p > 0) {
    const pc = m.parapetCol || m.col || WHITE;
    const pk = m.fac ? 'concrete' : key;
    B.box(pk, m.x0, m.y1, m.z0, m.x1, m.y1 + p, m.z0 + 0.3, { col: pc, tile: 2.4 });
    B.box(pk, m.x0, m.y1, m.z1 - 0.3, m.x1, m.y1 + p, m.z1, { col: pc, tile: 2.4 });
    B.box(pk, m.x0, m.y1, m.z0, m.x0 + 0.3, m.y1 + p, m.z1, { col: pc, tile: 2.4 });
    B.box(pk, m.x1 - 0.3, m.y1, m.z0, m.x1, m.y1 + p, m.z1, { col: pc, tile: 2.4 });
    B.collide(m.x0, m.y1, m.z0, m.x1, m.y1 + p, m.z0 + 0.3);
    B.collide(m.x0, m.y1, m.z1 - 0.3, m.x1, m.y1 + p, m.z1);
    B.collide(m.x0, m.y1, m.z0, m.x0 + 0.3, m.y1 + p, m.z1);
    B.collide(m.x1 - 0.3, m.y1, m.z0, m.x1, m.y1 + p, m.z1);
  }
  if (m.collide !== false) B.collide(m.x0, m.y0, m.z0, m.x1, m.y1, m.z1);
  if (m.roofKit !== false) roofKit(ctx, m.x0 + 0.4, m.z0 + 0.4, m.x1 - 0.4, m.z1 - 0.4, m.y1, m.roofKit || null);
}

/**
 * roofKit(ctx, x0, z0, x1, z1, y, opts) — rooftop clutter on a flat roof (LOD0 only): condensing
 * units with fan grilles, a duct run, a stair hut on big roofs, sometimes a water tank.
 * opts: {avoid: {x0, z0, x1, z1} (e.g. a helipad), hut: false, tank: false}
 */
export function roofKit(ctx, x0, z0, x1, z1, y, opts) {
  if (!ctx.detail) return;
  const B = ctx.B;
  const rng = ctx.rng;
  const o = opts || {};
  const w = x1 - x0;
  const d = z1 - z0;
  if (w < 4 || d < 3.5) return;
  const av = o.avoid;
  const clear = (a0, b0, a1, b1) => !av || a1 < av.x0 || a0 > av.x1 || b1 < av.z0 || b0 > av.z1;
  const unitCol = rng.chance(0.5) ? C.offwhite : C.chrome;
  // stair / lift hut at a back corner
  let hut = null;
  if (o.hut !== false && w * d > 160) {
    const hx0 = rng.chance(0.5) ? x0 + 0.8 : x1 - 3.8;
    const hz0 = z0 + 0.8;
    if (clear(hx0, hz0, hx0 + 3, hz0 + 2.6)) {
      hut = [hx0, hz0, hx0 + 3, hz0 + 2.6];
      B.box('plaster', hx0, y, hz0, hx0 + 3, y + 2.6, hz0 + 2.6, { col: C.offwhite, tile: 2.4, faces: 'nsew' });
      B.flat('roof_flat', hx0 - 0.1, hz0 - 0.1, hx0 + 3.1, hz0 + 2.7, y + 2.6, { tile: 3, col: C.grey });
      B.panel('metal_painted', hx0 + 1.5, y + 1.0, hz0 + 2.61, 0.9, 2.0, 's', { col: C.steel });
      B.collide(hx0, y, hz0, hx0 + 3, y + 2.6, hz0 + 2.6);
    }
  }
  // condensing units in a row along the back half, a duct joining them
  const n = Math.max(1, Math.min(5, Math.floor(w / 3.2)));
  const uz = z0 + Math.min(d * 0.45, 1.6 + rng.range(0, 1.2));
  let first = null;
  let last = null;
  for (let i = 0; i < n; i++) {
    const uw = rng.range(1.0, 1.5);
    const ud = rng.range(0.7, 0.95);
    const uh = rng.range(0.75, 1.05);
    const ux = x0 + 1.0 + ((i + 0.5) / n) * (w - 2.0) - uw * 0.5;
    if (!clear(ux, uz, ux + uw, uz + ud)) continue;
    if (hut && ux < hut[2] + 0.3 && ux + uw > hut[0] - 0.3 && uz < hut[3] + 0.3) continue;
    B.box('metal_painted', ux, y, uz, ux + uw, y + uh, uz + ud, { col: unitCol, faces: 'nsewt' });
    B.box('metal_painted', ux - 0.05, y, uz - 0.05, ux + uw + 0.05, y + 0.12, uz + ud + 0.05, { col: C.darkgrey, faces: 'nsew' });
    B.cyl('metal', ux + uw * 0.5, y + uh, uz + ud * 0.5, Math.min(uw, ud) * 0.36, 0.03, { col: C.charcoal, segs: 12 });
    if (!first) first = [ux + uw * 0.5, uz + ud];
    last = [ux + uw * 0.5, uz + ud];
  }
  if (first && last && last[0] - first[0] > 1.5) {
    const dz = first[1] + 0.35;
    B.box('metal', first[0], y + 0.12, dz - 0.14, last[0], y + 0.38, dz + 0.14, { col: C.steel, faces: 'nst' });
  }
  // water tank on legs
  if (o.tank !== false && w * d > 120 && rng.chance(0.45)) {
    const tx = rng.chance(0.5) ? x0 + 2.0 : x1 - 2.0;
    const tz = z1 - 2.2;
    if (clear(tx - 1.2, tz - 1.2, tx + 1.2, tz + 1.2)) {
      for (const sx of [-0.7, 0.7]) for (const sz of [-0.7, 0.7]) B.box('metal_painted', tx + sx - 0.05, y, tz + sz - 0.05, tx + sx + 0.05, y + 1.0, tz + sz + 0.05, { col: C.steel, faces: 'nsew' });
      B.cyl('metal_painted', tx, y + 1.0, tz, 1.05, 1.6, { col: C.offwhite, segs: 16 });
      B.collide(tx - 1.05, y, tz - 1.05, tx + 1.05, y + 2.6, tz + 1.05);
    }
  }
}

/** facadeBox — box whose side UVs follow a facade's bay / floor metrics ({tileW, tileH}). */
export function facadeBox(ctx, key, x0, y0, z0, x1, y1, z1, t, faces, c) {
  const B = ctx.B;
  const uw = 1 / (t.tileW || 3);
  const vh = 1 / (t.tileH || 3.4);
  const off = ctx.rng.int(6);
  const uv = (a0, b0, a1, b1) => [[(a0 + off) * uw, b0 * vh], [(a1 + off) * uw, b0 * vh], [(a1 + off) * uw, b1 * vh], [(a0 + off) * uw, b1 * vh]];
  const cc = c || WHITE;
  if (faces.indexOf('s') >= 0) B.quad(key, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], uv(x0, y0, x1, y1), cc);
  if (faces.indexOf('n') >= 0) B.quad(key, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], uv(-x1, y0, -x0, y1), cc);
  if (faces.indexOf('e') >= 0) B.quad(key, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], uv(-z1, y0, -z0, y1), cc);
  if (faces.indexOf('w') >= 0) B.quad(key, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], uv(z0, y0, z1, y1), cc);
}

/** fascia(ctx, x0, x1, y0, y1, z, opts) — coloured band over a shop front (+z face), optional stripes. */
export function fascia(ctx, x0, x1, y0, y1, z, opts) {
  const B = ctx.B;
  const o = opts || {};
  B.box('metal_painted', x0, y0, z - 0.3, x1, y1, z + 0.05, { col: o.col || C.blue, faces: 'nsewt' });
  if (o.stripes) {
    const n = o.stripes.length;
    const sh = (y1 - y0) / n;
    for (let i = 0; i < n; i++) B.box('metal_painted', x0, y0 + i * sh, z + 0.05, x1, y0 + (i + 1) * sh, z + 0.09, { col: o.stripes[i], faces: 's' });
  }
  B.collide(x0, y0, z - 0.3, x1, y1, z + 0.09);
}

/** night glow of a sign cell: back-lit cells 1, printed boards 0.4 */
// glow > 1.25 marks a neon cell for the sign shader (full night boost, no highlight cap)
const litGlow = (uv) => (uv && uv.lit === false ? 0.4 : uv && uv.neon ? 1.5 : 1);

/** signBoard(ctx, x, y, z, w, dir, uv, opts) — backed sign board (board depth 0.12) with the cell's aspect. */
export function signBoard(ctx, x, y, z, w, dir, uv, opts) {
  const B = ctx.B;
  const o = opts || {};
  const h = o.h || w / (uv.aspect || 4);
  const d = o.depth || 0.12;
  const bc = o.backCol || C.charcoal;
  const glow = o.glow !== undefined ? o.glow : litGlow(uv);
  const hw = w * 0.5;
  const hh = h * 0.5;
  if (dir === 's') {
    B.box('metal_painted', x - hw - 0.05, y - hh - 0.05, z - d, x + hw + 0.05, y + hh + 0.05, z, { col: bc, faces: 'newtb' });
    B.panel('sign', x, y, z + 0.005, w, h, 's', { uvs: uv, glow });
  } else if (dir === 'n') {
    B.box('metal_painted', x - hw - 0.05, y - hh - 0.05, z, x + hw + 0.05, y + hh + 0.05, z + d, { col: bc, faces: 'sewtb' });
    B.panel('sign', x, y, z - 0.005, w, h, 'n', { uvs: uv, glow });
  } else if (dir === 'e') {
    B.box('metal_painted', x - d, y - hh - 0.05, z - hw - 0.05, x, y + hh + 0.05, z + hw + 0.05, { col: bc, faces: 'nswtb' });
    B.panel('sign', x + 0.005, y, z, w, h, 'e', { uvs: uv, glow });
  } else {
    B.box('metal_painted', x, y - hh - 0.05, z - hw - 0.05, x + d, y + hh + 0.05, z + hw + 0.05, { col: bc, faces: 'nsetb' });
    B.panel('sign', x - 0.005, y, z, w, h, 'w', { uvs: uv, glow });
  }
  if (o.collide) B.collide(x - hw, y - hh, z - d, x + hw, y + hh, z + d);
}

/** pylon(ctx, x, z, h, uvTop, opts) — tall pole sign (two-sided: +z and −z) at a lot corner. */
export function pylon(ctx, x, z, h, uv, opts) {
  const B = ctx.B;
  const o = opts || {};
  const w = o.w || 2.4;
  const bh = o.boardH || w / (uv.aspect || 4);
  const pc = o.poleCol || C.steel;
  B.cyl('metal_painted', x, 0, z, o.poleR || 0.18, h - bh, { col: pc, segs: 10 });
  B.collide(x - 0.25, 0, z - 0.25, x + 0.25, h, z + 0.25);
  B.box('metal_painted', x - w * 0.5 - 0.1, h - bh - 0.1, z - 0.2, x + w * 0.5 + 0.1, h + 0.1, z + 0.2, { col: o.backCol || C.charcoal, faces: 'ewtb' });
  B.panel('sign', x, h - bh * 0.5, z + 0.205, w, bh, 's', { uvs: uv, glow: litGlow(uv) });
  B.panel('sign', x, h - bh * 0.5, z - 0.205, w, bh, 'n', { uvs: uv, glow: litGlow(uv) });
  if (o.sub) {
    const sh = w / (o.sub.aspect || 4);
    B.box('metal_painted', x - w * 0.5 - 0.1, h - bh - sh - 0.2, z - 0.2, x + w * 0.5 + 0.1, h - bh - 0.1, z + 0.2, { col: o.backCol || C.charcoal, faces: 'ewtb' });
    B.panel('sign', x, h - bh - 0.15 - sh * 0.5, z + 0.205, w, sh, 's', { uvs: o.sub, glow: litGlow(o.sub) });
    B.panel('sign', x, h - bh - 0.15 - sh * 0.5, z - 0.205, w, sh, 'n', { uvs: o.sub, glow: litGlow(o.sub) });
  }
}

/** verticalSign(ctx, x, y, z, h, dir, uv) — narrow vertical sign hung off a wall corner (Japanese 袖看板). */
export function verticalSign(ctx, x, y, z, h, uv, opts) {
  const B = ctx.B;
  const w = h / 4;
  const o = opts || {};
  B.box('metal_painted', x - 0.12, y, z - w * 0.5 - 0.05, x + 0.12, y + h, z + w * 0.5 + 0.05, { col: o.backCol || C.charcoal, faces: 'nstb' });
  B.panel('sign', x + 0.125, y + h * 0.5, z, w, h, 'e', { uvs: uv, glow: litGlow(uv) });
  B.panel('sign', x - 0.125, y + h * 0.5, z, w, h, 'w', { uvs: uv, glow: litGlow(uv) });
  B.collide(x - 0.12, y, z - w * 0.5, x + 0.12, y + h, z + w * 0.5);
}

/** canopy(ctx, c) — flat roof on columns. c = {x0, x1, z0, z1, y, thick, cols:[[x,z]...], colR, col, underCol, bandCol, lit} */
export function canopy(ctx, c) {
  const B = ctx.B;
  const th = c.thick || 0.9;
  const cc = c.col || C.offwhite;
  B.box('metal_painted', c.x0, c.y, c.z0, c.x1, c.y + th, c.z1, { col: cc, faces: 'nsewt' });
  if (c.bandCol) {
    const bh = th * 0.45;
    B.box('metal_painted', c.x0 - 0.02, c.y + th * 0.3, c.z0 - 0.02, c.x1 + 0.02, c.y + th * 0.3 + bh, c.z1 + 0.02, { col: c.bandCol, faces: 'nsew' });
  }
  // underside: lit panel at night
  B.ceiling('metal_painted', c.x0 + 0.3, c.z0 + 0.3, c.x1 - 0.3, c.z1 - 0.3, c.y, { col: c.underCol || C.white });
  if (c.lit) {
    // recessed downlights and the pools they throw on the forecourt
    const n = Math.max(1, Math.round((c.x1 - c.x0) / 5.5));
    const m = c.z1 - c.z0 > 9 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < m; j++) {
        const lx = c.x0 + ((i + 0.5) / n) * (c.x1 - c.x0);
        const lz = c.z0 + ((j + 0.5) / m) * (c.z1 - c.z0);
        B.ceiling('int_glow', lx - 0.7, lz - 0.28, lx + 0.7, lz + 0.28, c.y - 0.02, { col: bright(c.lightCol || C.lamp, 2.2) });
        lightPool(ctx, lx, lz, Math.min(6.5, c.y * 1.15), c.lightCol || C.warmwhite, 0.34);
      }
    }
  }
  B.ceiling('metal_painted', c.x0, c.z0, c.x1, c.z1, c.y + 0.01, { col: cc });
  B.collide(c.x0, c.y, c.z0, c.x1, c.y + th, c.z1);
  for (const [x, z] of c.cols || []) {
    B.cyl('metal_painted', x, 0, z, c.colR || 0.28, c.y, { col: c.colCol || C.steel, segs: 10 });
    B.collide(x - (c.colR || 0.28), 0, z - (c.colR || 0.28), x + (c.colR || 0.28), c.y, z + (c.colR || 0.28));
  }
}

/** bollards(ctx, x0, x1, z, n) — short steel bollards along the front. */
export function bollards(ctx, x0, x1, z, n, colr, opts) {
  const B = ctx.B;
  const o = opts || {};
  for (let i = 0; i < n; i++) {
    const x = x0 + ((i + 0.5) / n) * (x1 - x0);
    B.cyl('metal_painted', x, 0, z, 0.08, 0.9, { col: colr || C.steel, segs: 8 });
    B.box('metal_painted', x - 0.08, 0.86, z - 0.08, x + 0.08, 0.94, z + 0.08, { col: C.yellow, faces: 'nsewt' });
    // soft: flexible posts a car drives over (drive-through fronts)
    B.collide(x - 0.1, 0, z - 0.1, x + 0.1, 0.95, z + 0.1, o.soft ? { soft: true } : undefined);
  }
}

/** acUnits(ctx, x0, x1, z0, z1, y, n) — rooftop clutter (AC units, a water tank). */
export function roofClutter(ctx, x0, x1, z0, z1, y, n) {
  const B = ctx.B;
  const rng = ctx.rng;
  for (let i = 0; i < n; i++) {
    const w = 0.9 + rng.range(0, 0.6);
    const d = 0.4 + rng.range(0, 0.3);
    const x = rng.range(x0 + 1, x1 - 1 - w);
    const z = rng.range(z0 + 1, z1 - 1 - d);
    B.box('metal', x, y, z, x + w, y + 0.8, z + d, { col: C.offwhite });
    B.collide(x, y, z, x + w, y + 0.8, z + d);
  }
  if (x1 - x0 > 8 && rng.chance(0.6)) {
    const x = rng.range(x0 + 1.5, x1 - 1.5);
    const z = rng.range(z0 + 1.5, z1 - 1.5);
    B.cyl('metal', x, y, z, 0.7, 1.6, { col: C.grey, segs: 12 });
    B.collide(x - 0.7, y, z - 0.7, x + 0.7, y + 1.6, z + 0.7);
  }
}

/** lampPost(ctx, x, z, h, dir) — area light pole with a (night-lit) head. */
export function lampPost(ctx, x, z, h, opts) {
  const B = ctx.B;
  const o = opts || {};
  B.cyl('metal_painted', x, 0, z, 0.1, h, { col: o.col || C.steel, segs: 8 });
  B.collide(x - 0.12, 0, z - 0.12, x + 0.12, h, z + 0.12);
  const dx = o.dx || 0;
  const dz = o.dz || 0;
  B.box('metal_painted', x + Math.min(0, dx) - 0.08, h - 0.1, z + Math.min(0, dz) - 0.08, x + Math.max(0, dx) + 0.08, h, z + Math.max(0, dz) + 0.08, { col: o.col || C.steel });
  B.box('metal_painted', x + dx - 0.35, h - 0.25, z + dz - 0.2, x + dx + 0.35, h, z + dz + 0.2, { col: o.col || C.steel, faces: 'nsewt' });
  B.ceiling('int_glow', x + dx - 0.3, z + dz - 0.15, x + dx + 0.3, z + dz + 0.15, h - 0.25, { col: C.warmwhite, glow: 1.4 });
  ctx.out.lights.push({ x: x + dx, y: h - 0.3, z: z + dz, r: 11, col: 0xffe9c4 });
  lightPool(ctx, x + dx, z + dz, Math.min(8, h * 1.1), C.warmwhite, 0.4);
}

/** entranceLight(ctx, x, y, z, dir) — small down-light over a door, lit at night. */
export function entranceLight(ctx, x, y, z, w) {
  const B = ctx.B;
  B.box('metal_painted', x - w * 0.5, y, z - 0.3, x + w * 0.5, y + 0.12, z + 0.1, { col: C.charcoal, faces: 'nsewt' });
  B.ceiling('int_glow', x - w * 0.5 + 0.1, z - 0.25, x + w * 0.5 - 0.1, z + 0.05, y, { col: C.warmwhite, glow: 1.2 });
  lightPool(ctx, x, z + 0.6, Math.max(2.2, w * 1.1), C.warmwhite, 0.4);
}

/** bayLines(ctx, spots, B) — white bay outlines for parking spots given in the lot frame. */
export function bayLine(ctx, x, z, yaw, len, wid, colr) {
  const B = ctx.B;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const hw = wid * 0.5;
  const hl = len * 0.5;
  const P = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
  const a = P(-hw, -hl);
  const b = P(-hw, hl);
  const d = P(hw, hl);
  const e = P(hw, -hl);
  const cc = colr || C.white;
  B.line('mark', a[0], a[1], b[0], b[1], 0.045, 0.12, { col: cc });
  B.line('mark', d[0], d[1], e[0], e[1], 0.045, 0.12, { col: cc });
  B.line('mark', b[0], b[1], d[0], d[1], 0.045, 0.12, { col: cc });
}

/** flagPole(ctx, x, z, h, flagCol) */
export function flagPole(ctx, x, z, h, flagCol) {
  const B = ctx.B;
  B.cyl('metal_painted', x, 0, z, 0.06, h, { col: C.chrome, segs: 6 });
  B.collide(x - 0.08, 0, z - 0.08, x + 0.08, h, z + 0.08);
  B.panel('metal_painted', x + 0.6, h - 0.45, z, 1.2, 0.8, 's', { col: flagCol || C.white });
  B.panel('metal_painted', x + 0.6, h - 0.45, z, 1.2, 0.8, 'n', { col: flagCol || C.white });
}

/** steps(ctx, x0, x1, z, n, rise, run, dir) — entrance steps rising towards −z from z. */
export function steps(ctx, x0, x1, z, n, rise, run) {
  const B = ctx.B;
  for (let i = 0; i < n; i++) {
    const y1 = (i + 1) * rise;
    B.box('concrete', x0, 0, z - (i + 1) * run, x1, y1, z - i * run, { col: C.concrete, tile: 2 });
    B.collide(x0, 0, z - (i + 1) * run, x1, y1, z - i * run);
  }
}

/** helipadMarking(ctx, x, y, z, r) — circle + H in white/yellow, edge lights. */
export function helipadMarking(ctx, x, y, z, r, opts) {
  const B = ctx.B;
  const o = opts || {};
  B.ring('mark', x, y, z, r - 0.5, r, { col: o.col || C.white, segs: 40 });
  const hw = r * 0.55;
  const hb = r * 0.14;
  B.flat('mark', x - hw, z - hb * 0.5, x + hw, z + hb * 0.5, y, { col: o.col || C.white });
  B.flat('mark', x - hw, z - hw, x - hw + hb, z + hw, y, { col: o.col || C.white });
  B.flat('mark', x + hw - hb, z - hw, x + hw, z + hw, y, { col: o.col || C.white });
  if (o.lights !== false) {
    const n = 8;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const lx = x + Math.cos(a) * (r + 0.8);
      const lz = z + Math.sin(a) * (r + 0.8);
      B.box('int_glow', lx - 0.12, y, lz - 0.12, lx + 0.12, y + 0.22, lz + 0.12, { col: i % 2 ? C.yellow : C.green, glow: 1.6 });
    }
  }
}

/** windsock(ctx, x, z) */
export function windsock(ctx, x, z) {
  const B = ctx.B;
  B.cyl('metal_painted', x, 0, z, 0.05, 4, { col: C.chrome, segs: 6 });
  B.collide(x - 0.08, 0, z - 0.08, x + 0.08, 4, z + 0.08);
  B.cyl('metal_painted', x + 0.4, 3.75, z, 0.12, 0.05, { col: C.orange, segs: 8 });
  B.box('metal_painted', x + 0.1, 3.6, z - 0.14, x + 1.6, 3.9, z + 0.14, { col: C.orange });
  B.box('metal_painted', x + 0.6, 3.63, z - 0.15, x + 0.95, 3.87, z + 0.15, { col: C.white });
}

export { dirYaw };
