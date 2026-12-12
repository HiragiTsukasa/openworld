// MUGEN CITY — sandbox build pieces + placement (module `sandbox`).
//
// * `pieces`: persistent stunt pieces (sbx_pieces.js kinds) placed in the world. Records live in
//   `pieces.list` (saved), each one is materialized (mesh + colliders + entity) while the player
//   is within 380 m and released beyond 470 m. Pads (boost / bounce / trampoline) act on the
//   player and on vehicles every fixed tick. The giant ball is a dynamic body.
// * `placer`: the ghost-preview placement controller shared by build mode (pieces: grid snap,
//   rotate, scale, height, delete, undo, multi-place) and the spawn flow (vehicles, people,
//   animals, props: one ghost, rotate, place). DOM toolbar above the touch controls; keys on
//   desktop (R rotate, Enter place, Backspace leave, Z undo, Delete delete, T grid, +/- scale,
//   PageUp/PageDown height).

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';
import { el, onTap, injectCSS, icon, esc } from '../ui/theme.js';
import { fitSoon } from '../ui/listpanel.js';
import { PIECES, PIECE_IDS, pieceObject, pieceColliders, pieceRadius, applyGhost, restoreGhost, tickPieces } from './sbx_pieces.js';

const MAX_PIECES = 160;
const LIVE_R = 380;
const DROP_R = 470;
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _lin = { x: 0, y: 0, z: 0 };
const _near = [];

// ---- pieces ---------------------------------------------------------------------------------------

class Piece {
  constructor(kind, x, y, z, yaw, s) {
    const def = PIECES[kind];
    this.type = def.dynamic ? 'prop' : 'structure';
    this.piece = kind;
    this.kind = 'sbx_' + kind;
    this.name = def.name;
    this.pos = new THREE.Vector3(x, y, z);
    this.yaw = yaw || 0;
    this.scale = s > 0 ? s : 1;
    this.radius = pieceRadius(kind, this.scale);
    this.alive = true;
    this.sandbox = true;
    this.dynamic = !!def.dynamic;
    this.pad = def.pad || null;
    this.mass = def.dynamic ? Math.round((def.mass || 200) * this.scale * this.scale * this.scale) : 0;
    this.velocity = def.dynamic ? new THREE.Vector3() : null;
    this.obj = null;
    this.colliders = [];
    this.body = null;
    this.live = false;
    this.cool = []; // [{e, t}] pad cooldowns
    this.frozen = false;
  }

  /** world-space point → pad-local coordinates (lx across, lz along the forward axis) */
  local(x, z, out) {
    const dx = x - this.pos.x;
    const dz = z - this.pos.z;
    const c = Math.cos(this.yaw);
    const s = Math.sin(this.yaw);
    out.x = dx * c - dz * s;
    out.z = dx * s + dz * c;
    return out;
  }
}

export const pieces = {
  list: [],
  /** set when the list changed since the last save */
  dirty: false,

  add(kind, x, y, z, yaw, s, opts) {
    if (!PIECES[kind]) return null;
    while (this.list.length >= MAX_PIECES) this.remove(this.list[0]);
    const p = new Piece(kind, x, Number.isFinite(y) ? y : G.world ? G.world.groundAt(x, z) : 0, z, yaw, s);
    this.list.push(p);
    this.dirty = true;
    if (!(opts && opts.lazy)) this.materialize(p);
    if (G.events) G.events.emit('sandbox:piece', { piece: p, added: true });
    return p;
  },

  remove(p) {
    const i = this.list.indexOf(p);
    if (i < 0) return false;
    this.list.splice(i, 1);
    this.release(p);
    p.alive = false;
    this.dirty = true;
    if (G.events) G.events.emit('sandbox:piece', { piece: p, added: false });
    return true;
  },

  clear() {
    for (let i = this.list.length - 1; i >= 0; i--) this.release(this.list[i]);
    for (const p of this.list) p.alive = false;
    this.list.length = 0;
    this.dirty = true;
  },

  materialize(p) {
    if (p.live || !G.scene || !G.physics || !G.physics.world) return;
    try {
      p.obj = pieceObject(p.piece);
      if (!p.obj) return;
      p.obj.scale.setScalar(p.scale);
      p.obj.rotation.y = p.yaw;
      if (p.dynamic) {
        const r = PIECES[p.piece].size[1] / 2;
        const mesh = p.obj.children[0];
        if (mesh) mesh.position.y = 0;
        const descs = pieceColliders(p.piece, p.scale);
        for (const c of descs) c.desc.setRestitution(0.72).setFriction(0.6);
        p.body = G.physics.addBody({
          type: 'dynamic',
          pos: { x: p.pos.x, y: p.pos.y + r * p.scale, z: p.pos.z },
          rot: p.yaw,
          colliders: descs.map((c) => c.desc),
          mass: p.mass,
          linearDamping: 0.08,
          angularDamping: 0.25,
          ccd: true,
          entity: p,
        });
        p.obj.position.set(p.pos.x, p.pos.y + r * p.scale, p.pos.z);
        G.physics.bind(p.body, p.obj);
      } else {
        p.obj.position.copy(p.pos);
        const c = Math.cos(p.yaw);
        const s = Math.sin(p.yaw);
        for (const d of pieceColliders(p.piece, p.scale)) {
          const ox = d.x * c + d.z * s;
          const oz = -d.x * s + d.z * c;
          d.desc.setFriction(p.piece === 'trampoline' || p.piece === 'castle' ? 0.2 : p.piece === 'rail' ? 0.15 : 1.0);
          p.colliders.push(G.physics.addStatic(d.desc, { pos: { x: p.pos.x + ox, y: p.pos.y + d.y, z: p.pos.z + oz }, rot: p.yaw, entity: p }));
        }
      }
      G.scene.add(p.obj);
      p.live = true;
      G.entities.add(p);
    } catch (err) {
      reportError(err, 'sandbox', 'piece.materialize');
    }
  },

  release(p) {
    if (!p.live) return;
    p.live = false;
    try {
      if (p.body) {
        const t = p.body.translation();
        const r = PIECES[p.piece].size[1] / 2;
        p.pos.set(t.x, t.y - r * p.scale, t.z);
        G.physics.unbind(p.body);
        G.physics.remove(p.body);
        p.body = null;
      }
      for (const c of p.colliders) G.physics.remove(c);
      p.colliders.length = 0;
      if (p.obj && p.obj.parent) p.obj.parent.remove(p.obj);
      p.obj = null;
      G.entities.remove(p);
    } catch (err) {
      reportError(err, 'sandbox', 'piece.release');
    }
  },

  /** nearest piece whose footprint contains (x, z) (+ margin), or null */
  at(x, y, z, margin) {
    let best = null;
    let bd = Infinity;
    for (const p of this.list) {
      const dx = p.pos.x - x;
      const dz = p.pos.z - z;
      const d = Math.sqrt(dx * dx + dz * dz) - p.radius;
      if (d < (margin || 0) && d < bd && Math.abs(p.pos.y - y) < 30) {
        bd = d;
        best = p;
      }
    }
    return best;
  },

  save() {
    const out = [];
    for (const p of this.list) {
      if (p.body) {
        const t = p.body.translation();
        p.pos.set(t.x, t.y - (PIECES[p.piece].size[1] / 2) * p.scale, t.z);
      }
      out.push([p.piece, +p.pos.x.toFixed(2), +p.pos.y.toFixed(2), +p.pos.z.toFixed(2), +p.yaw.toFixed(3), +p.scale.toFixed(2)]);
    }
    this.dirty = false;
    return out;
  },

  load(arr) {
    this.clear();
    if (!Array.isArray(arr)) return;
    for (const r of arr) {
      if (!Array.isArray(r) || !PIECES[r[0]]) continue;
      const [k, x, y, z, yaw, s] = r;
      if (![x, y, z].every(Number.isFinite)) continue;
      this.add(k, x, y, z, Number(yaw) || 0, Math.max(0.5, Math.min(3, Number(s) || 1)), { lazy: true });
    }
    this.dirty = false;
  },

  /** streaming: materialize near the player, release far away (called ~2 Hz) */
  stream() {
    const pl = G.player;
    if (!pl || !pl.pos) return;
    for (const p of this.list) {
      const d = Math.hypot(p.pos.x - pl.pos.x, p.pos.z - pl.pos.z);
      if (!p.live && d < LIVE_R) {
        // wait for the ground under it (chunk physics) unless it floats on its own
        if (G.chunks && G.chunks.isReady && !G.chunks.isReady(p.pos.x, p.pos.z) && !p.dynamic) continue;
        this.materialize(p);
      } else if (p.live && d > DROP_R) this.release(p);
    }
  },

  fixedUpdate(dt) {
    const pl = G.player;
    for (const p of this.list) {
      if (!p.live) continue;
      if (p.dynamic && p.body) {
        const t = p.body.translation();
        const lv = p.body.linvel();
        p.pos.set(t.x, t.y - (PIECES[p.piece].size[1] / 2) * p.scale, t.z);
        p.velocity.set(lv.x, lv.y, lv.z);
        G.physics.keepInWorld(p.body);
        if (t.y < -200) this.remove(p);
        continue;
      }
      if (!p.pad) continue;
      for (let i = p.cool.length - 1; i >= 0; i--) {
        p.cool[i].t -= dt;
        if (p.cool[i].t <= 0) p.cool.splice(i, 1);
      }
      // player on foot
      if (pl && pl.alive !== false && !pl.vehicle) this._padPlayer(p, pl);
      // vehicles
      if (G.vehicles && G.vehicles.inRadius) {
        G.vehicles.inRadius(p.pos, p.radius + 4, _near);
        for (let i = 0; i < _near.length; i++) this._padVehicle(p, _near[i]);
      }
    }
  },

  _cooling(p, e) {
    for (const c of p.cool) if (c.e === e) return true;
    return false;
  },

  _inside(p, x, y, z, margin) {
    const d = PIECES[p.piece].size;
    p.local(x, z, _v2);
    const hy = d[1] * p.scale;
    return Math.abs(_v2.x) < (d[0] / 2) * p.scale + margin && Math.abs(_v2.z) < (d[2] / 2) * p.scale + margin && y > p.pos.y - 0.6 && y < p.pos.y + hy + 1.4;
  },

  _padPlayer(p, pl) {
    const st = pl.state;
    if (st !== 'foot' && st !== 'jetpack' && st !== 'skate' && st !== 'hoverboard' && st !== 'glide') return;
    if (this._cooling(p, pl) || !this._inside(p, pl.pos.x, pl.pos.y, pl.pos.z, 0.1)) return;
    const m = pl.motion;
    if (!m) return;
    const pd = PIECES[p.piece];
    const top = p.pos.y + (pd.padTop || pd.size[1]) * p.scale;
    if (p.pad === 'tramp') {
      if (pl.pos.y > top + 0.4 || (m.vy > 1 && !pl.grounded)) return;
      const jumpBoost = G.input.btn('jump').down ? 7 : 0;
      const vy = Math.min(32, Math.max(13, -m.vy * 0.9 + 3) + jumpBoost);
      this._launchPlayer(pl, m, vy, null);
      p.cool.push({ e: pl, t: 0.35 });
      if (G.audio) G.audio.play('jump', { pos: p.pos, pitch: 0.7, volume: 0.8 });
    } else if (p.pad === 'bounce') {
      this._launchPlayer(pl, m, 20 * Math.sqrt(p.scale), null);
      p.cool.push({ e: pl, t: 0.6 });
      this._padFx(p, 'bounce');
    } else if (p.pad === 'boost') {
      const fx = Math.sin(p.yaw);
      const fz = Math.cos(p.yaw);
      this._launchPlayer(pl, m, 7, { x: fx * 26, z: fz * 26 });
      p.cool.push({ e: pl, t: 0.8 });
      this._padFx(p, 'boost');
    }
  },

  _launchPlayer(pl, m, vy, h) {
    if (pl.state !== 'foot' && pl.state !== 'jetpack' && pl.setState) {
      /* custom movement states keep their own physics; only the vertical kick applies */
    }
    m.vy = vy;
    if (h) {
      m.vx = h.x;
      m.vz = h.z;
    }
    if ('fallSpeed' in m) m.fallSpeed = 0;
    if ('fallStartY' in m) m.fallStartY = pl.pos.y + 50;
    if ('airTime' in m) m.airTime = 0.2;
    if ('jumping' in m) m.jumping = false;
    pl.grounded = false;
  },

  _padVehicle(p, v) {
    if (!v.body || v.wrecked || this._cooling(p, v)) return;
    if (!this._inside(p, v.pos.x, v.pos.y, v.pos.z, 0.6)) return;
    const lv = v.body.linvel();
    if (p.pad === 'boost') {
      const fx = Math.sin(p.yaw);
      const fz = Math.cos(p.yaw);
      const cur = lv.x * fx + lv.z * fz;
      const sp = Math.min(78, Math.max(cur, 6) + 24);
      _lin.x = fx * sp;
      _lin.y = Math.max(lv.y, 0.5);
      _lin.z = fz * sp;
      v.body.setLinvel(_lin, true);
      p.cool.push({ e: v, t: 0.9 });
      this._padFx(p, 'boost');
    } else {
      _lin.x = lv.x;
      _lin.y = (p.pad === 'tramp' ? 12 : 17) * Math.sqrt(p.scale);
      _lin.z = lv.z;
      v.body.setLinvel(_lin, true);
      p.cool.push({ e: v, t: 0.8 });
      this._padFx(p, 'bounce');
    }
  },

  _padFx(p, kind) {
    _v.set(p.pos.x, p.pos.y + 0.3, p.pos.z);
    if (G.particles) G.particles.emit(kind === 'boost' ? 'electric' : 'spark', _v, { count: 14, scale: 1.2, color: kind === 'boost' ? 0x2de2e6 : 0xff3d71 });
    if (G.audio) G.audio.play(kind === 'boost' ? 'whoosh' : 'jump', { pos: _v, volume: 0.9, pitch: kind === 'boost' ? 0.8 : 0.6 });
    if (G.events) G.events.emit('stimulus', { kind: 'stunt', pos: p.pos, radius: 30, intensity: 0.6, source: G.player });
  },

  update(dt) {
    tickPieces(dt);
  },

  stats() {
    let live = 0;
    for (const p of this.list) if (p.live) live++;
    return { total: this.list.length, live };
  },
};

// ---- placement controller ------------------------------------------------------------------------

const CSS = `
.sbx-bar{position:absolute;left:8px;right:8px;bottom:calc(var(--sab,0px) + var(--mg-ctl-h,200px) + 8px);display:flex;flex-direction:column;gap:6px;pointer-events:none;z-index:3}
.sbx-bar>*{pointer-events:auto}
.sbx-strip{display:flex;gap:6px;overflow-x:auto;padding:2px;scrollbar-width:none;-webkit-overflow-scrolling:touch}
.sbx-strip::-webkit-scrollbar{display:none}
.sbx-chip{flex:none;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;width:64px;height:58px;border-radius:14px;
 background:rgba(10,12,22,.72);border:1px solid rgba(255,255,255,.1);color:#e9ecf5;font:700 11px/1.15 var(--mg-font);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
.sbx-chip.on{border-color:var(--mg-cyan);box-shadow:0 0 0 1px var(--mg-cyan) inset,0 0 14px rgba(45,226,230,.35);color:#fff}
.sbx-chip>span{max-width:60px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:center}
.sbx-row{display:flex;gap:6px;align-items:center}
.sbx-btn{flex:1;min-width:44px;height:48px;border-radius:14px;border:1px solid rgba(255,255,255,.12);background:rgba(10,12,22,.74);color:#fff;
 display:flex;align-items:center;justify-content:center;gap:6px;font:800 13px var(--mg-font);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
.sbx-btn.pri{flex:2;background:linear-gradient(135deg,#ff3d71,#ff6a5a);border-color:transparent;box-shadow:0 6px 18px rgba(255,61,113,.35)}
.sbx-btn.cy{color:var(--mg-cyan)}
.sbx-btn.on{border-color:var(--mg-cyan);color:var(--mg-cyan)}
.sbx-btn.dim{opacity:.45}
.sbx-tools{position:absolute;left:8px;top:calc(var(--sat,0px) + 178px);display:grid;grid-template-columns:repeat(var(--tc,1),48px);gap:6px;pointer-events:auto;z-index:3}
.sbx-tools .sbx-btn{width:48px;flex:none;font-size:11px;flex-direction:column;gap:0;height:46px}
.sbx-tools.lay{visibility:hidden}
.sbx-info{align-self:center;padding:6px 14px;border-radius:999px;background:rgba(10,12,22,.72);color:#fff;font:700 12px var(--mg-font);
 border:1px solid rgba(255,255,255,.1);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);display:flex;gap:8px;align-items:center;pointer-events:none}
.sbx-info b{color:var(--mg-cyan);font-weight:800}
.sbx-info i{font-style:normal;color:var(--mg-yellow)}
.sbx-cross{position:absolute;left:50%;top:34%;width:26px;height:26px;margin:-13px 0 0 -13px;pointer-events:none;z-index:2;
 border:2px solid rgba(45,226,230,.9);border-radius:50%;box-shadow:0 0 10px rgba(45,226,230,.6)}
.sbx-cross::after{content:"";position:absolute;left:50%;top:50%;width:4px;height:4px;margin:-2px 0 0 -2px;border-radius:50%;background:#fff}
`;

// chip labels: long piece names break at a word boundary (index) instead of being cut; 6-char
// names are condensed by fitSoon()
const CHIP_BR = { quarter: 5, boost_pad: 4, bounce_pad: 4, halfpipe: 3, funbox: 3, rail: 5 };
const chipLabel = (id, name) => {
  const k = CHIP_BR[id];
  return k > 0 && k < name.length ? esc(name.slice(0, k)) + '<br>' + esc(name.slice(k)) : esc(name);
};

const castOpts = { groups: 0, excludeBody: null };
const DOWN = { x: 0, y: -1, z: 0 };
// aim height in NDC; .sbx-cross sits at top:34% (= 0.32) until _layout() moves both into the free
// band between the top HUD clusters and the tool bar
let aimNdcY = 0.32;
const TOOL_W = 48;
const TOOL_H = 46;
const TOOL_GAP = 6;
const LAYOUT_DT = 0.25;
const LOOK_DOWN = 0.36; // camera pitch while placing, so the cross lands on nearby ground

function lookDown() {
  const rig = G.cameraRig;
  if (rig && rig.mode !== 'free' && Number.isFinite(rig.pitch) && rig.pitch < LOOK_DOWN) rig.pitch = LOOK_DOWN;
}

export const placer = {
  active: false,
  /** 'build' | 'spawn' */
  mode: null,
  kind: null,
  yaw: 0,
  /** yaw relative to the camera (spawn mode keeps the object facing the same way relative to the view) */
  relYaw: 0,
  scale: 1,
  height: 0,
  snap: true,
  valid: false,
  point: new THREE.Vector3(),
  ghost: null,
  grid: null,
  history: [],
  /** spawn-mode spec: {label, icon, makeGhost() → Object3D, disposeGhost(obj), place(pos, yaw) → bool, multi, radius} */
  spec: null,
  dom: null,
  _keys: null,
  _onPlace: null,
  _layoutT: 0,
  _held: false,
  _undock: null,

  /** begin build mode (pieces) */
  startBuild(kind) {
    this.stop();
    this.mode = 'build';
    this.active = true;
    this.kind = PIECES[kind] ? kind : 'ramp';
    this.scale = 1;
    this.height = 0;
    this.relYaw = 0;
    this._makeGhost();
    this._buildDom();
    this._bindKeys(true);
    lookDown();
    if (G.ui && G.ui.hint) G.ui.hint('sbx_build', 'カメラの中心にゴーストが表示されます。「設置」で置き、「回転」「拡大」で調整。', { title: 'ビルドモード', icon: 'block', duration: 5 });
    G.events.emit('sandbox:build', { active: true });
    return true;
  },

  /** begin a single-item placement (spawn flow) */
  startSpawn(spec) {
    this.stop();
    if (!spec || typeof spec.place !== 'function') return false;
    this.mode = 'spawn';
    this.active = true;
    this.spec = spec;
    this.kind = null;
    this.scale = 1;
    this.height = 0;
    this.relYaw = spec.yaw !== undefined ? spec.yaw : Math.PI / 2;
    this._makeGhost();
    this._buildDom();
    this._bindKeys(true);
    lookDown();
    return true;
  },

  stop() {
    if (!this.active) return;
    const wasBuild = this.mode === 'build';
    this.active = false;
    this._dropGhost();
    if (this.grid) {
      if (this.grid.parent) this.grid.parent.remove(this.grid);
      this.grid.geometry.dispose();
      this.grid.material.dispose();
      this.grid = null;
    }
    if (this._undock) {
      this._undock();
      this._undock = null;
    }
    this._holdInteract(false);
    if (this.dom && this.dom.parentNode) this.dom.parentNode.removeChild(this.dom);
    if (this.toolsDom && this.toolsDom.parentNode) this.toolsDom.parentNode.removeChild(this.toolsDom);
    if (this.crossDom && this.crossDom.parentNode) this.crossDom.parentNode.removeChild(this.crossDom);
    this.dom = this.toolsDom = this.crossDom = null;
    this._bindKeys(false);
    this.mode = null;
    this.spec = null;
    if (wasBuild) G.events.emit('sandbox:build', { active: false });
  },

  select(kind) {
    if (!PIECES[kind] || this.mode !== 'build') return;
    this.kind = kind;
    this._makeGhost();
    this._refreshDom();
  },

  rotate(step) {
    const s = step || Math.PI / 4;
    this.relYaw = (this.relYaw + s) % (Math.PI * 2);
  },

  resize(f) {
    this.scale = Math.max(0.5, Math.min(3, Math.round(this.scale * f * 4) / 4));
    if (this.ghost) this.ghost.scale.setScalar(this.mode === 'build' ? this.scale : 1);
    this._refreshDom();
  },

  raise(d) {
    this.height = Math.max(-4, Math.min(40, this.height + d));
    this._refreshDom();
  },

  toggleSnap() {
    this.snap = !this.snap;
    this._refreshDom();
  },

  /** place() → the placed piece / spawned entity, or null */
  place() {
    if (!this.active || !this.valid) {
      if (G.audio) G.audio.play('ui_error', { volume: 0.5 });
      return null;
    }
    let out = null;
    if (this.mode === 'build') {
      out = pieces.add(this.kind, this.point.x, this.point.y, this.point.z, this.yaw, this.scale);
      if (out) {
        this.history.push({ op: 'add', piece: out });
        if (this.history.length > 40) this.history.shift();
        if (G.sandbox && G.sandbox.markUsed) G.sandbox.markUsed();
      }
    } else if (this.spec) {
      try {
        out = this.spec.place(this.point, this.yaw) || null;
      } catch (err) {
        reportError(err, 'sandbox', 'place');
      }
      if (!this.spec || !this.spec.multi) this.stop();
    }
    if (G.audio) G.audio.play(out ? 'ui_buy' : 'ui_error', { volume: 0.5 });
    if (out && G.particles) {
      _v.copy(this.point);
      _v.y += 0.2;
      G.particles.emit('dust', _v, { count: 10, scale: 1.4 });
    }
    return out;
  },

  /** deletes the piece under the ghost → true */
  deleteAt() {
    const p = pieces.at(this.point.x, this.point.y, this.point.z, 0.5);
    if (!p) {
      if (G.audio) G.audio.play('ui_error', { volume: 0.5 });
      return false;
    }
    const rec = [p.piece, p.pos.x, p.pos.y, p.pos.z, p.yaw, p.scale];
    pieces.remove(p);
    this.history.push({ op: 'del', rec });
    if (G.particles) G.particles.emit('dust', p.pos, { count: 16, scale: 2 });
    if (G.audio) G.audio.play('ui_close', { volume: 0.6 });
    return true;
  },

  undo() {
    const h = this.history.pop();
    if (!h) return false;
    if (h.op === 'add') pieces.remove(h.piece);
    else if (h.op === 'del') {
      const r = h.rec;
      const p = pieces.add(r[0], r[1], r[2], r[3], r[4], r[5]);
      // a later 'add' entry pointing at the old object stays valid only for that object
      void p;
    }
    if (G.audio) G.audio.play('ui_back', { volume: 0.5 });
    return true;
  },

  // ---- per frame -------------------------------------------------------------------------------

  update(dt) {
    if (!this.active) return;
    const cam = G.camera;
    const pl = G.player;
    if (!cam || !pl) return;
    if (pl.alive === false || pl.state === 'dead' || pl.state === 'busted') {
      this.stop();
      return;
    }
    this._layoutT -= Number.isFinite(dt) && dt > 0 ? dt : 1 / 60;
    if (this._layoutT <= 0) {
      this._layoutT = LAYOUT_DT;
      this._layout();
    }
    // ray from the camera through the cross (upper third: the tool bar covers the middle)
    cam.updateMatrixWorld();
    _v.setFromMatrixPosition(cam.matrixWorld);
    _v2.set(0, aimNdcY, 0.5).unproject(cam).sub(_v).normalize();
    castOpts.groups = G.physics.GROUPS.TERRAIN | G.physics.GROUPS.STATIC;
    castOpts.excludeBody = pl.body || null;
    const maxD = this.mode === 'build' ? 70 : 45;
    const hit = G.physics.raycast(_v, _v2, maxD, castOpts);
    const pt = this.point;
    if (hit && hit.distance > 1.5) pt.copy(hit.point);
    else {
      // nothing hit: a point 14 m ahead on the ground
      const fx = _v2.x;
      const fz = _v2.z;
      const l = Math.hypot(fx, fz) || 1;
      pt.set(pl.pos.x + (fx / l) * 14, 0, pl.pos.z + (fz / l) * 14);
      pt.y = G.world ? G.world.groundAt(pt.x, pt.z) : pl.pos.y;
    }
    // keep a minimum distance from the player so nothing spawns inside them
    const minD = (this.spec && this.spec.radius ? this.spec.radius : this.kind ? pieceRadius(this.kind, this.scale) * 0.6 : 2) + 1.5;
    const dx = pt.x - pl.pos.x;
    const dz = pt.z - pl.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < minD) {
      const k = d > 0.01 ? minD / d : 0;
      const fx = d > 0.01 ? dx * k : Math.sin(pl.yaw) * minD;
      const fz = d > 0.01 ? dz * k : Math.cos(pl.yaw) * minD;
      pt.x = pl.pos.x + fx;
      pt.z = pl.pos.z + fz;
      _v.set(pt.x, pt.y + 20, pt.z);
      const h2 = G.physics.raycast(_v, DOWN, 60, castOpts);
      pt.y = h2 ? h2.point.y : G.world ? G.world.groundAt(pt.x, pt.z) : pt.y;
    }
    const camYaw = G.cameraRig ? G.cameraRig.yaw : pl.yaw;
    let yaw = camYaw + this.relYaw;
    if (this.mode === 'build' && this.snap) {
      pt.x = Math.round(pt.x);
      pt.z = Math.round(pt.z);
      yaw = Math.round(yaw / (Math.PI / 4)) * (Math.PI / 4);
    }
    pt.y += this.height;
    if (this.mode === 'build' && this.snap) pt.y = Math.round(pt.y * 4) / 4;
    this.yaw = yaw;
    // validity: not under water (except boats / pads?), within the world
    const water = G.world && G.world.isWater ? G.world.isWater(pt.x, pt.z) : false;
    const wantsWater = this.spec && this.spec.water;
    this.valid = Number.isFinite(pt.x + pt.y + pt.z) && (wantsWater ? true : !water || this.mode === 'build' || (this.spec && this.spec.anywhere));
    const g = this.ghost;
    if (g) {
      g.position.copy(pt);
      g.rotation.set(0, yaw, 0);
      if (g.userData.bad !== !this.valid) {
        g.userData.bad = !this.valid;
        applyGhost(g, !this.valid);
      }
      // gentle bob so the ghost reads as a preview
      g.position.y += 0.05 + Math.sin(G.time.now * 4) * 0.04;
    }
    if (this.grid) {
      this.grid.visible = this.mode === 'build' && this.snap;
      this.grid.position.set(Math.round(pt.x), pt.y - this.height + 0.04, Math.round(pt.z));
    }
    if (this._infoEl && G.time.frame % 6 === 0) this._info();
  },

  // ---- ghost --------------------------------------------------------------------------------------

  _makeGhost() {
    this._dropGhost();
    let obj = null;
    try {
      if (this.mode === 'build') obj = pieceObject(this.kind);
      else if (this.spec && this.spec.makeGhost) obj = this.spec.makeGhost();
    } catch (err) {
      reportError(err, 'sandbox', 'ghost');
    }
    if (!obj) {
      obj = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.8, 1.2).translate(0, 0.9, 0), null);
      obj.userData.ownGeo = true;
    }
    applyGhost(obj, false);
    if (this.mode === 'build') obj.scale.setScalar(this.scale);
    // facing arrow
    const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.9, 12).rotateX(Math.PI / 2).translate(0, 0.25, 1.2), null);
    applyGhost(arrow, false);
    arrow.userData.sbxArrow = true;
    obj.add(arrow);
    this.ghost = obj;
    if (G.scene) G.scene.add(obj);
    if (this.mode === 'build' && !this.grid) {
      this.grid = new THREE.GridHelper(16, 16, 0x2de2e6, 0x2de2e6);
      this.grid.material.transparent = true;
      this.grid.material.opacity = 0.35;
      this.grid.material.depthWrite = false;
      if (G.scene) G.scene.add(this.grid);
    }
  },

  _dropGhost() {
    const g = this.ghost;
    if (!g) return;
    this.ghost = null;
    if (g.parent) g.parent.remove(g);
    restoreGhost(g);
    const arrows = [];
    g.traverse((o) => {
      if (o.userData && o.userData.sbxArrow) arrows.push(o);
    });
    for (const a of arrows) {
      a.geometry.dispose();
      if (a.parent) a.parent.remove(a);
    }
    if (g.userData.ownGeo && g.geometry) g.geometry.dispose();
    if (this.mode === 'spawn' && this.spec && this.spec.disposeGhost) {
      try {
        this.spec.disposeGhost(g);
      } catch (err) {
        reportError(err, 'sandbox', 'ghost.dispose');
      }
    }
  },

  // ---- DOM -------------------------------------------------------------------------------------------

  _btn(label, ic, fn, cls) {
    const b = el('button', { class: 'sbx-btn' + (cls ? ' ' + cls : ''), attrs: { type: 'button' }, html: (ic ? icon(ic, 18) : '') + (label ? '<span>' + esc(label) + '</span>' : '') });
    onTap(b, fn);
    return b;
  },

  _buildDom() {
    if (!G.ui || !G.ui.layer) return;
    injectCSS('sbx-place', CSS);
    const layer = G.ui.layer('hud');
    const bar = el('div', { class: 'sbx-bar' });
    this._infoEl = el('div', { class: 'sbx-info' });
    bar.appendChild(this._infoEl);
    if (this.mode === 'build') {
      const strip = el('div', { class: 'sbx-strip' });
      this._chips = {};
      for (const id of PIECE_IDS) {
        const d = PIECES[id];
        const c = el('button', { class: 'sbx-chip', attrs: { type: 'button' }, html: icon(d.icon, 22) + '<span>' + chipLabel(id, d.name) + '</span>' });
        onTap(c, () => this.select(id));
        this._chips[id] = c;
        strip.appendChild(c);
      }
      bar.appendChild(strip);
      this._strip = strip;
      const row = el('div', { class: 'sbx-row' });
      row.appendChild(this._btn('削除', 'trash', () => this.deleteAt()));
      row.appendChild(this._btn('戻す', 'undo', () => this.undo()));
      row.appendChild(this._btn('設置', 'plus', () => this.place(), 'pri'));
      row.appendChild(this._btn('完了', 'check', () => this.stop(), 'cy'));
      bar.appendChild(row);
      const tools = el('div', { class: 'sbx-tools' });
      tools.appendChild(this._btn('回転', 'rotate_right', () => this.rotate(this.snap ? Math.PI / 4 : Math.PI / 12)));
      tools.appendChild(this._btn('拡大', 'scale_up', () => this.resize(1.25)));
      tools.appendChild(this._btn('縮小', 'scale_down', () => this.resize(0.8)));
      tools.appendChild(this._btn('上へ', 'arrow_up', () => this.raise(0.5)));
      tools.appendChild(this._btn('下へ', 'arrow_down', () => this.raise(-0.5)));
      this._snapBtn = this._btn('グリッド', 'grid', () => this.toggleSnap());
      tools.appendChild(this._snapBtn);
      layer.appendChild(tools);
      this.toolsDom = tools;
    } else {
      const row = el('div', { class: 'sbx-row' });
      row.appendChild(this._btn('回転', 'rotate_right', () => this.rotate(Math.PI / 4)));
      row.appendChild(this._btn('ここに出す', 'plus', () => this.place(), 'pri'));
      row.appendChild(this._btn('やめる', 'close', () => this.stop()));
      bar.appendChild(row);
    }
    layer.appendChild(bar);
    this.dom = bar;
    const cross = el('div', { class: 'sbx-cross' });
    layer.appendChild(cross);
    this.crossDom = cross;
    // the bar sits on top of the touch controls in the HUD's bottom stack: prompt / subtitle /
    // hint cards stack above it instead of covering it; the door / car pill is paused meanwhile
    // (its slot would push the bar up into the aim area on short screens)
    this._holdInteract(true);
    if (G.hud && typeof G.hud.dock === 'function') this._undock = G.hud.dock(bar, { slot: 'bottom', order: -10 });
    if (this.toolsDom) this.toolsDom.classList.add('lay');
    this._layoutT = 0;
    if (this._strip) fitSoon(this._strip);
    this._strip = null;
    this._refreshDom();
  },

  _holdInteract(on) {
    const I = G.interaction;
    if (!I || typeof I.suspend !== 'function') return;
    if (on && !this._held) {
      I.suspend('sbx_place');
      this._held = true;
    } else if (!on && this._held) {
      I.resume('sbx_place');
      this._held = false;
    }
  },

  /**
   * _layout() — throttled (LAYOUT_DT, never per frame): the tool grid takes the first free spot of
   * [2x3, 3x2, 6x1] under the bar (left of the util buttons, above the stick), else the left column
   * / a grid above the bar (desktop); the aim cross centres in the band between the top HUD
   * clusters and whatever sits on top of the bar.
   */
  _layout() {
    const bar = this.dom;
    const layer = bar && bar.parentNode;
    if (!layer || typeof layer.getBoundingClientRect !== 'function') return;
    const lr = layer.getBoundingClientRect();
    const H = lr.height;
    if (!(H > 0)) return;
    const br = bar.getBoundingClientRect();
    const barTop = br.top - lr.top;
    const barBot = br.bottom - lr.top;
    const x0 = Math.max(8, br.left - lr.left);
    let topY = 150;
    const hud = document.querySelector('.mg-hud');
    if (hud) {
      const v = parseFloat(getComputedStyle(hud).getPropertyValue('--mg-flow-top'));
      if (v > 0) topY = Math.min(v, H * 0.3);
    }
    let bandBot = barTop;
    const tools = this.toolsDom;
    if (tools) {
      const n = tools.children.length;
      const ctl = G.ui && G.ui.layer ? G.ui.layer('controls') : null;
      const nodes = ctl ? ctl.querySelectorAll('.mg-tb, .mg-sld, .mg-joy') : [];
      const boxes = [];
      for (let i = 0; i < nodes.length; i++) {
        const b = nodes[i].getBoundingClientRect();
        if (b.width > 2 && b.height > 2 && !nodes[i].classList.contains('mg-hidden')) boxes.push(b.left - lr.left, b.top - lr.top, b.right - lr.left, b.bottom - lr.top);
      }
      const free = (l, t, r, b) => {
        if (t < 0 || b > H - 4) return false;
        for (let i = 0; i < boxes.length; i += 4) if (boxes[i] < r + 6 && boxes[i + 2] > l - 6 && boxes[i + 1] < b + 6 && boxes[i + 3] > t - 6) return false;
        return true;
      };
      let cols = 0;
      let top = 0;
      for (const c of [2, 3, n]) {
        const rows = Math.ceil(n / c);
        const w = c * TOOL_W + (c - 1) * TOOL_GAP;
        const h = rows * TOOL_H + (rows - 1) * TOOL_GAP;
        if (free(x0, barBot + 8, x0 + w, barBot + 8 + h)) {
          cols = c;
          top = barBot + 8;
          break;
        }
      }
      if (!cols) {
        // no room under the bar (no touch controls): a column left of the aim band, else a grid
        for (const c of [1, 2, 3, n]) {
          const rows = Math.ceil(n / c);
          const h = rows * TOOL_H + (rows - 1) * TOOL_GAP;
          if (barTop - 8 - h >= topY || c === n) {
            cols = c;
            top = Math.max(topY, barTop - 8 - h);
            break;
          }
        }
        if (cols >= 3) bandBot = Math.min(bandBot, top);
      }
      tools.style.setProperty('--tc', String(cols));
      tools.style.left = Math.round(x0) + 'px';
      tools.style.top = Math.round(top) + 'px';
      tools.classList.remove('lay');
    }
    const y = Math.round(Math.max(H * 0.18, Math.min(H * 0.4, (topY + bandBot) / 2)));
    if (this.crossDom) this.crossDom.style.top = y + 'px';
    aimNdcY = 1 - (2 * y) / H;
  },

  _refreshDom() {
    if (!this.dom) return;
    if (this._chips) for (const id in this._chips) this._chips[id].classList.toggle('on', id === this.kind);
    if (this._snapBtn) this._snapBtn.classList.toggle('on', this.snap);
    this._info();
  },

  _info() {
    const n = this._infoEl;
    if (!n) return;
    if (this.mode === 'build') {
      const d = PIECES[this.kind];
      const txt = icon(d.icon, 16) + '<b>' + esc(d.name) + '</b> ×' + this.scale.toFixed(2).replace(/0$/, '') + (this.height ? ' <i>高さ ' + (this.height > 0 ? '+' : '') + this.height.toFixed(1) + 'm</i>' : '') + ' ・ ' + pieces.list.length + '/' + MAX_PIECES;
      if (n._t !== txt) n.innerHTML = n._t = txt;
    } else if (this.spec) {
      const txt = icon(this.spec.icon || 'spawn', 16) + '<b>' + esc(this.spec.label || '') + '</b>' + (this.valid ? '' : ' <i>ここには置けません</i>');
      if (n._t !== txt) n.innerHTML = n._t = txt;
    }
  },

  _bindKeys(on) {
    if (typeof window === 'undefined') return;
    if (on && !this._keys) {
      this._keys = (e) => {
        if (!this.active || (G.input && G.input.context === 'menu')) return;
        const c = e.code;
        if (c === 'Enter' || c === 'NumpadEnter') this.place();
        else if (c === 'KeyR') this.rotate(this.mode === 'build' && !this.snap ? Math.PI / 12 : Math.PI / 4);
        else if (c === 'Backspace') this.stop();
        else if (this.mode !== 'build') return;
        else if (c === 'KeyZ') this.undo();
        else if (c === 'Delete') this.deleteAt();
        else if (c === 'KeyT') this.toggleSnap();
        else if (c === 'Equal' || c === 'NumpadAdd') this.resize(1.25);
        else if (c === 'Minus' || c === 'NumpadSubtract') this.resize(0.8);
        else if (c === 'PageUp') this.raise(0.5);
        else if (c === 'PageDown') this.raise(-0.5);
        else if (c.startsWith('Digit')) {
          const i = Number(c.slice(5)) - 1;
          if (PIECE_IDS[i]) this.select(PIECE_IDS[i]);
        }
      };
      window.addEventListener('keydown', this._keys);
    } else if (!on && this._keys) {
      window.removeEventListener('keydown', this._keys);
      this._keys = null;
    }
  },
};
