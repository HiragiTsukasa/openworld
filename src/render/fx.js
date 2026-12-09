// MUGEN CITY — composite effects (G.fx, ARCHITECTURE §17). Owner: fx module.
//
// Composites built from G.particles / G.decals / lights / audio / post:
//   explosion(pos, size=1, opts)         flash, fireball, smoke column, sparks, embers, debris,
//                                        shock ring + dust ring, scorch, light, shake, sound
//   impact(kind, pos, normal, opts)      concrete metal wood glass dirt sand water flesh rubber
//                                        grass snow paint electric (+ aliases, unknown → dust)
//   splash(pos, size), dustPuff(pos, size), bloodHit(pos, dir, amount), glassShatter(pos, size,
//   dir), tracer(from, to), muzzleFlash(pos, dir, size), sparks(pos, dir, amount)
//   attachFire / attachSmoke / attachSparks(target, opts) → handle {stop(), setSize(), …}
//   trail(opts) → ribbon (+ optional particle) trail following an entity / Object3D / position
//   shake(amount, pos?) trauma model → G.fx.trauma, G.fx.shakeOffset (m), G.fx.shakeRot (rad)
//   flash(color, alpha)  screen flash (DOM overlay + post exposure kick)
//   slowmo(scale, duration, opts)  instant slow motion, smooth ramp back (G.time.pushScale)
//   lightFlash(pos, color, intensity, duration)  pooled point lights (≤ 4, constant count)

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';
import { RibbonSystem, RIBBON_STYLES } from './fx_ribbons.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _n = new THREE.Vector3();
const _c = new THREE.Color();
const _c2 = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);
const eo = { dir: null, normal: null, velocity: null, count: 0, scale: 1, color: undefined, speed: 0, life: 0, delay: 0, alpha: 0, floor: undefined };

function E(preset, pos, scale, count, dir, color, speed, delay) {
  const p = G.particles;
  if (!p || !p.emit) return;
  eo.dir = dir || null;
  eo.normal = null;
  eo.velocity = null;
  eo.count = count || 0;
  eo.scale = scale > 0 ? scale : 1;
  eo.color = color === undefined ? undefined : color;
  eo.speed = speed || 0;
  eo.life = 0;
  eo.delay = delay || 0;
  eo.alpha = 0;
  p.emit(preset, pos, eo);
}

function groundY(x, z) {
  const w = G.world;
  try {
    if (w && typeof w.groundAt === 'function') return w.groundAt(x, z);
    if (w && typeof w.heightAt === 'function') return w.heightAt(x, z);
  } catch (_) {
    /* ignore */
  }
  return NaN;
}

function waterLevel(x, z) {
  try {
    const wa = G.water;
    if (wa && typeof wa.levelAt === 'function') return wa.levelAt(x, z);
    const w = G.world;
    if (w && typeof w.waterLevelAt === 'function') return w.waterLevelAt(x, z);
  } catch (_) {
    /* ignore */
  }
  return -Infinity;
}

function camDist(pos) {
  const cam = G.camera;
  if (!cam || !pos) return 0;
  const dx = cam.position.x - pos.x;
  const dy = cam.position.y - pos.y;
  const dz = cam.position.z - pos.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function play(name, pos, volume, pitch) {
  const a = G.audio;
  if (!a || typeof a.play !== 'function') return null;
  try {
    return a.play(name, { pos, volume: volume === undefined ? 1 : volume, pitch: pitch || 1 });
  } catch (_) {
    return null;
  }
}

// ------------------------------------------------------------------------------------------------
// point light pool
// ------------------------------------------------------------------------------------------------

const lights = [];
function lightPoolSize() {
  let n = 4;
  try {
    n = (G.quality && G.quality.get && G.quality.get('dynamicLights')) || 4;
  } catch (_) {
    n = 4;
  }
  return Math.max(1, Math.min(4, n - 2));
}

function pickLight(pos) {
  let best = null;
  let bestScore = Infinity;
  for (let i = 0; i < lights.length; i++) {
    const l = lights[i];
    let score;
    if (l.mode === 'idle') score = -1;
    else if (l.mode === 'flash') score = l.left / Math.max(0.01, l.dur); // most faded first
    else score = 10 + (l.owner ? 1 / (1 + camDist(l.light.position)) : 0); // holds: farthest first
    if (score < bestScore) {
      bestScore = score;
      best = l;
    }
  }
  if (best && best.mode === 'hold' && best.owner) best.owner._light = null;
  return best;
}

// ------------------------------------------------------------------------------------------------
// shake / flash / slowmo state
// ------------------------------------------------------------------------------------------------

let shakeT = 0;
let flashNode = null;
let flashAlpha = 0;
let expKick = 0;
let expBase = 1;
let expSet = -1;
let blurKick = 0;
let blurSet = -1;
let blurBase = 0;
let slowRelease = null;
let slowLeft = 0;
let slowRamp = 0;
let slowRampDur = 0.35;
let slowScale = 1;
let ribbons = null;
const attachments = [];
const trails = [];

// ------------------------------------------------------------------------------------------------
// attachments (fire / smoke / sparks following a target)
// ------------------------------------------------------------------------------------------------

function resolveTarget(h, target, o) {
  h.follow = null;
  h.static = null;
  if (target && target.isObject3D) h.follow = target;
  else if (target && target.pos && typeof target.pos.x === 'number') h.follow = target;
  else if (target && typeof target.x === 'number') h.static = new THREE.Vector3(target.x, target.y, target.z);
  h.offset = new THREE.Vector3();
  if (o && o.offset) h.offset.set(o.offset.x || 0, o.offset.y || 0, o.offset.z || 0);
}

function targetPos(h, out) {
  if (h.static) return out.copy(h.static).add(h.offset);
  const f = h.follow;
  if (!f) return null;
  if (f.isObject3D) {
    if (!f.parent) return null;
    // the target may not have been rendered this frame (culled, hidden, sim without render):
    // bring its world matrix (and its parents') up to date before following it
    f.updateWorldMatrix(true, false);
    return out.copy(h.offset).applyMatrix4(f.matrixWorld);
  }
  if (f.alive === false) return null;
  return out.set(f.pos.x + h.offset.x, f.pos.y + h.offset.y, f.pos.z + h.offset.z);
}

function attachStop() {
  if (!this.active) return;
  this.active = false;
  for (let i = 0; i < this.emitters.length; i++) {
    const e = this.emitters[i];
    if (!e) continue;
    if (e._linger > 0 && e.alive) {
      // smoke lingers and thins out after the flames are gone
      e.duration = e.age + e._linger;
      e.rate *= 0.6;
    } else e.stop();
  }
  if (this._light) {
    this._light.mode = 'flash';
    this._light.left = this._light.dur = 0.4;
    this._light.peak = this._light.light.intensity;
    this._light.owner = null;
    this._light = null;
  }
  if (this._sound) {
    try {
      this._sound.stop(0.6);
    } catch (_) {
      /* ignore */
    }
    this._sound = null;
  }
}

function attachSetSize(s) {
  const size = Math.max(0.05, Number(s) || 1);
  this.size = size;
  for (let i = 0; i < this.emitters.length; i++) {
    const e = this.emitters[i];
    if (!e) continue;
    e.scale = size * e._scaleK;
    e.rate = e._rateK * Math.pow(size, e._rateP);
  }
}

function makeAttachment(kind, target, o) {
  const h = {
    kind,
    active: true,
    size: 1,
    emitters: [],
    pos: new THREE.Vector3(),
    stop: attachStop,
    setSize: attachSetSize,
    _light: null,
    _sound: null,
    _lightWant: 0,
    _color: 0xff8a3a,
    duration: o && o.duration > 0 ? o.duration : 0,
    age: 0,
  };
  resolveTarget(h, target, o);
  targetPos(h, h.pos);
  return h;
}

function addEmitter(h, preset, rateK, rateP, scaleK, lingerS, extra) {
  const P = G.particles;
  if (!P || !P.emitter) return null;
  const e = P.emitter(preset, {
    follow: h.follow,
    pos: h.static ? h.pos : undefined,
    offset: h.follow ? _v3.copy(h.offset).add(extra || _v2.set(0, 0, 0)) : undefined,
    rate: rateK * Math.pow(h.size, rateP),
    scale: h.size * scaleK,
  });
  if (h.static && extra) e.pos.add(extra);
  e._rateK = rateK;
  e._rateP = rateP;
  e._scaleK = scaleK;
  e._linger = lingerS || 0;
  h.emitters.push(e);
  return e;
}

// ------------------------------------------------------------------------------------------------
// system
// ------------------------------------------------------------------------------------------------

const IMPACT_ALIAS = {
  body: 'flesh',
  flesh: 'flesh',
  npc: 'flesh',
  player: 'flesh',
  animal: 'flesh',
  vehicle: 'metal',
  metal: 'metal',
  steel: 'metal',
  concrete: 'concrete',
  stone: 'concrete',
  rock: 'concrete',
  road: 'concrete',
  asphalt: 'concrete',
  sidewalk: 'concrete',
  brick: 'concrete',
  wood: 'wood',
  tree: 'wood',
  glass: 'glass',
  dirt: 'dirt',
  mud: 'dirt',
  sand: 'sand',
  water: 'water',
  rubber: 'rubber',
  tire: 'rubber',
  grass: 'grass',
  leaves: 'grass',
  foliage: 'grass',
  snow: 'snow',
  paint: 'paint',
  electric: 'electric',
};
const IMPACT_SOUND = { metal: 'hit_metal', wood: 'hit_wood', glass: 'hit_glass', flesh: 'hit_body', concrete: 'ricochet' };

export const fx = registerSystem({
  name: 'fx',
  order: 38,
  runWhenPaused: true,

  /** camera shake trauma 0..1 (decays ~1.1 / s); strength = trauma² */
  trauma: 0,
  /** camera position offset (m) the camera rig may add after placing the camera */
  shakeOffset: new THREE.Vector3(),
  /** camera rotation offset (rad): x = pitch, y = yaw, z = roll */
  shakeRot: new THREE.Vector3(),
  /** number of explosions so far (diagnostics) */
  explosions: 0,

  // ------------------------------------------------------------------------------- composites

  /**
   * explosion(pos, size=1, opts) — full explosion. size 1 ≈ a car (radius ~5 m), 0.4 grenade,
   * 3 fuel tank. opts: {fire: seconds of lingering flames, sound: true, decal: true, shake: true,
   * light: true, debris: 'mixed'|'metal'|'concrete'|false, smoke: true}.
   */
  explosion(pos, size, opts) {
    if (!pos || !Number.isFinite(pos.x)) return;
    const o = opts || {};
    const s = Math.max(0.2, Math.min(6, size > 0 ? size : 1));
    this.explosions++;
    const P = G.particles;
    const gy = groundY(pos.x, pos.z);
    const wl = waterLevel(pos.x, pos.z);
    const onWater = Number.isFinite(wl) && wl > (Number.isFinite(gy) ? gy : -1e9) + 0.3 && pos.y < wl + 1.5 * s;
    const nearGround = Number.isFinite(gy) && pos.y - gy < 2.5 * s;
    const p = _v.set(pos.x, pos.y, pos.z);
    if (onWater) {
      _v2.set(pos.x, wl, pos.z);
      this.splash(_v2, 2.2 * s, { sound: false });
      E('splash', _v2, 1.8 * s, Math.round(28 * Math.sqrt(s)), UP, undefined, 2.2);
      E('steam', _v2, 2 * s, 8);
      E('flash_big', p, 0.8 * s);
      E('explosion', _v2.set(pos.x, wl + 0.6 * s, pos.z), 0.6 * s, 8);
    } else if (P) {
      E('explosion', p, s);
      if (o.debris === 'metal' || o.debris === 'mixed' || o.debris === undefined) E('debris_metal', p, s, Math.round(5 * Math.sqrt(s)));
      if (nearGround) {
        _v2.set(pos.x, gy + 0.05, pos.z);
        E('shockwave', _v2, s);
        E('dust_ring', _v2.set(pos.x, gy + 0.4, pos.z), s);
        if (o.smoke !== false && P.emitter) {
          P.emitter('smoke_column', { pos: _v2.set(pos.x, gy + 0.8 * s, pos.z), rate: 3.2 * Math.sqrt(s), scale: s, duration: 2.5 + 1.5 * s });
        }
        if (o.decal !== false && G.decals) G.decals.add('scorch', _v2.set(pos.x, pos.y, pos.z), UP, 3.4 * s);
      }
      if (o.fire > 0) {
        const f = this.attachFire(_v2.set(pos.x, (nearGround ? gy : pos.y) + 0.1, pos.z), { size: 0.7 * s, duration: o.fire, sound: false });
        if (f) f.duration = o.fire;
      }
    }
    if (o.light !== false) this.lightFlash(_v3.set(pos.x, pos.y + 1.2 * s, pos.z), 0xff9a48, 900 * s, 0.55 + 0.2 * s, { distance: 30 + 20 * s });
    if (o.shake !== false) this.shake(Math.min(1.4, 0.85 * s), pos);
    const d = camDist(pos);
    const near = 1 - d / (45 * Math.sqrt(s));
    if (near > 0) {
      this.flash(0xffc890, 0.32 * near * Math.min(1.5, s));
      this._kickBlur(0.55 * near * Math.min(1.5, s));
    }
    if (o.sound !== false) play(s > 1.3 ? 'explosion_big' : 'explosion', pos, Math.min(1, 0.6 + 0.3 * s), 1.05 - Math.min(0.3, s * 0.08));
  },

  /**
   * impact(kind, pos, normal, opts) — hit on a surface (bullets, melee, debris).
   * kind: concrete | metal | wood | glass | dirt | sand | water | flesh | rubber | grass | snow |
   * paint | electric (+ aliases body / vehicle / stone / road / mud / tree / leaves …; unknown →
   * concrete). opts: {scale=1, dir (incoming direction), sound (default false), decal (default
   * false: adds a 'bullet' decal on hard surfaces), color (paint)}.
   */
  impact(kind, pos, normal, opts) {
    if (!pos || !Number.isFinite(pos.x)) return;
    const o = opts || {};
    const k = IMPACT_ALIAS[kind] || 'concrete';
    const s = o.scale > 0 ? o.scale : 1;
    const n = normal && Number.isFinite(normal.x) ? _n.set(normal.x, normal.y, normal.z) : _n.copy(UP);
    if (n.lengthSq() < 1e-6) n.copy(UP);
    n.normalize();
    // reflect the incoming direction a little into the spray direction
    if (o.dir && Number.isFinite(o.dir.x)) {
      _v3.set(o.dir.x, o.dir.y, o.dir.z).normalize();
      const dn = _v3.dot(n);
      if (dn < 0) n.addScaledVector(_v3.addScaledVector(n, -2 * dn), 0.35).normalize();
    }
    const p = _v.set(pos.x + n.x * 0.02, pos.y + n.y * 0.02, pos.z + n.z * 0.02);
    switch (k) {
      case 'metal':
        E('spark', p, 0.8 * s, Math.round(10 * s), n, undefined, 1);
        E('flash', p, 0.25 * s);
        E('dust_small', p, 0.4 * s, 1, n, 0x8a8a8a);
        break;
      case 'wood':
        E('wood', p, s, Math.round(3 * s), n);
        break;
      case 'glass':
        E('glass', p, 0.6 * s, Math.round(5 * s), n);
        break;
      case 'dirt':
        E('dirt', p, s, Math.round(8 * s), n);
        break;
      case 'sand':
        E('sand', p, s, 0, n);
        break;
      case 'water':
        this.splash(p, 0.25 * s, { sound: false });
        break;
      case 'flesh':
        this.bloodHit(p, o.dir || n, s, { decal: o.decal !== false });
        break;
      case 'rubber':
        E('rubber', p, s, 0, n);
        break;
      case 'grass':
        E('grass', p, s, 0, n);
        break;
      case 'snow':
        E('snow_puff', p, 0.7 * s, 0, n);
        break;
      case 'paint':
        E('paint', p, s, 0, n, o.color);
        if (G.decals) G.decals.add('paint', pos, n, 0.5 * s, { color: o.color });
        break;
      case 'electric':
        E('electric', p, 0.6 * s, 0, n);
        break;
      default:
        E('concrete', p, s, Math.round(3 * s), n);
        if (Math.random() < 0.35) E('spark', p, 0.5, 3, n);
    }
    if (o.sound && IMPACT_SOUND[k]) play(IMPACT_SOUND[k], pos, 0.6);
    if (o.decal && G.decals && (k === 'concrete' || k === 'metal' || k === 'wood' || k === 'glass')) {
      G.decals.add('bullet', pos, n, 0.12 * s, { surface: k, exact: true });
    }
  },

  /** splash(pos, size=1, {sound, velocity}) — water entry: crown, sheet, spray, ripples, sound. */
  splash(pos, size, opts) {
    if (!pos || !Number.isFinite(pos.x)) return;
    const s = Math.max(0.1, Math.min(6, size > 0 ? size : 1));
    let y = pos.y;
    const wl = waterLevel(pos.x, pos.z);
    if (Number.isFinite(wl) && Math.abs(wl - y) < 3) y = wl;
    const p = _v2.set(pos.x, y + 0.02, pos.z);
    E('splash', p, s, Math.round(10 + 14 * Math.sqrt(s)));
    if (s > 1.2) E('spray', p, s * 1.3, Math.round(4 * s));
    if (s > 0.5) E('ripple', p, s * 1.4, 2);
    if (!opts || opts.sound !== false) play('splash', pos, Math.min(1, 0.3 + 0.35 * s), 1.2 - Math.min(0.5, s * 0.15));
  },

  /** dustPuff(pos, size=1, {color}) — landing / footstep / impact dust cloud. */
  dustPuff(pos, size, opts) {
    if (!pos || !Number.isFinite(pos.x)) return;
    const s = size > 0 ? size : 1;
    E('dust', pos, s, Math.round(4 + 4 * s), UP, opts && opts.color);
  },

  /** bloodHit(pos, dir, amount=1, {decal=true}) — droplets + mist along dir, blood pool below. */
  bloodHit(pos, dir, amount, opts) {
    if (!pos || !Number.isFinite(pos.x)) return;
    const a = Math.max(0.2, Math.min(3, amount > 0 ? amount : 1));
    const d = dir && Number.isFinite(dir.x) ? _v3.set(dir.x, dir.y, dir.z) : _v3.set(0, 0.3, 0);
    if (d.lengthSq() < 1e-6) d.set(0, 1, 0);
    d.normalize();
    E('blood', pos, a, Math.round(8 * a), d);
    if (!opts || opts.decal !== false) {
      const gy = groundY(pos.x, pos.z);
      if (G.decals && Number.isFinite(gy) && pos.y - gy < 2.2) {
        _v2.set(pos.x + d.x * 0.6, pos.y, pos.z + d.z * 0.6);
        G.decals.add('blood', _v2, UP, 0.5 + 0.35 * a);
      }
    }
  },

  /** glassShatter(pos, size=1, dir) — window / windscreen burst: shards, glints, sound. */
  glassShatter(pos, size, dir) {
    if (!pos || !Number.isFinite(pos.x)) return;
    const s = Math.max(0.2, Math.min(4, size > 0 ? size : 1));
    const d = dir && Number.isFinite(dir.x) ? dir : UP;
    E('glass', pos, Math.sqrt(s), Math.round(10 * s), d);
    E('glass_glint', pos, Math.sqrt(s), Math.round(14 * s), d);
    play('glass_break', pos, Math.min(1, 0.5 + 0.25 * s));
  },

  /**
   * tracer(from, to, {color, width}) — bright streak travelling from → to (bullets) plus a
   * short-lived ribbon line.
   */
  tracer(from, to, opts) {
    if (!from || !to) return;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (!(d > 0.5)) return;
    const speed = 380;
    const life = Math.max(0.03, Math.min(0.5, d / speed));
    const P = G.particles;
    if (P && P.emit) {
      _v3.set((dx / d) * speed, (dy / d) * speed, (dz / d) * speed);
      eo.dir = null;
      eo.normal = null;
      eo.velocity = _v3;
      eo.count = 1;
      eo.scale = 1;
      eo.color = opts && opts.color;
      eo.speed = 0;
      eo.life = life / 0.05;
      eo.delay = 0;
      eo.alpha = 0;
      _v2.set(from.x + (dx / d) * 1.5, from.y + (dy / d) * 1.5, from.z + (dz / d) * 1.5);
      P.emit('tracer', _v2, eo);
    }
    if (ribbons && (!opts || opts.ribbon !== false)) {
      const t = ribbons.create('tracer', { color: opts && opts.color, width: opts && opts.width });
      t.a = 0.35;
      ribbons.segment(t, from.x, from.y, from.z, to.x, to.y, to.z);
    }
  },

  /** muzzleFlash(pos, dir, size=1, {light=true}) — gun flash, petals, smoke, light pop. */
  muzzleFlash(pos, dir, size, opts) {
    if (!pos) return;
    const s = size > 0 ? size : 1;
    E('muzzle', pos, s, 1, dir || UP);
    if (!opts || opts.light !== false) this.lightFlash(pos, 0xffc070, 40 * s, 0.06, { distance: 8 });
  },

  /** sparks(pos, dir, amount=1) — spark shower (grinding, rim on asphalt, electrics). */
  sparks(pos, dir, amount) {
    if (!pos) return;
    const a = amount > 0 ? amount : 1;
    E('spark', pos, a, Math.round(12 * a), dir || UP);
  },

  /**
   * attachFire(target, opts | size) → handle {stop(), setSize(s), size, pos, active}.
   * target: Object3D (opts.offset local), entity with `pos` (offset in world axes) or a fixed
   * position. opts: {size=1, offset, duration (auto stop, s), light=true, sound=true, smoke=true}.
   * Flames + fire smoke column + embers + a flickering light lease while near the camera.
   */
  attachFire(target, opts) {
    const o = typeof opts === 'number' ? { size: opts } : opts || {};
    const h = makeAttachment('fire', target, o);
    h.size = Math.max(0.1, Math.min(8, o.size > 0 ? o.size : 1));
    addEmitter(h, 'fire', 22, 0.9, 1, 0);
    if (o.smoke !== false) addEmitter(h, 'smoke_fire', 2.6, 0.75, 1, 3.5, _v.set(0, 0.7 * h.size, 0));
    addEmitter(h, 'ember', 2.5, 0.8, 1, 0, _v.set(0, 0.4 * h.size, 0));
    h._lightWant = o.light === false ? 0 : 1;
    h._color = 0xff8a3a;
    if (o.sound !== false) {
      const a = G.audio;
      if (a && a.play) {
        try {
          h._sound = a.play('fire', { pos: h.pos, loop: true, volume: Math.min(1, 0.35 + 0.2 * h.size) });
        } catch (_) {
          h._sound = null;
        }
      }
    }
    attachments.push(h);
    return h;
  },

  /** attachSmoke(target, {size, dark, offset, duration}) → handle (engine smoke, chimneys …) */
  attachSmoke(target, opts) {
    const o = typeof opts === 'number' ? { size: opts } : opts || {};
    const h = makeAttachment('smoke', target, o);
    h.size = Math.max(0.1, Math.min(8, o.size > 0 ? o.size : 1));
    if (o.dark) addEmitter(h, 'smoke_column', 2.2, 0.7, 0.8, 0);
    else addEmitter(h, 'smoke', 5, 0.7, 1, 0);
    attachments.push(h);
    return h;
  },

  /** attachSparks(target, {size, offset, duration, interval}) → handle: random spark showers */
  attachSparks(target, opts) {
    const o = typeof opts === 'number' ? { size: opts } : opts || {};
    const h = makeAttachment('sparks', target, o);
    h.size = Math.max(0.1, Math.min(4, o.size > 0 ? o.size : 1));
    h._interval = o.interval > 0 ? o.interval : 0.7;
    h._next = 0;
    attachments.push(h);
    return h;
  },

  /**
   * trail(opts) → handle {pos, active, stop(), emitter, style}. opts: {entity | object (Object3D)
   * | pos, offset, style: 'smoke'|'rocket'|'tracer'|'light'|'tyre'|'water'|'spark', color, width,
   * grow, life, alpha, emissive, preset (particle preset emitted along the trail, e.g.
   * 'flame_jet'), rate, scale}. Legacy: {preset: 'smoke'} alone → particle trail.
   */
  trail(opts) {
    const o = opts || {};
    const follow = o.object || o.entity || null;
    let style = o.style || null;
    let preset = o.preset || null;
    if (!style && preset && RIBBON_STYLES[preset] && !(G.particles && G.particles.preset && G.particles.preset(preset))) style = preset;
    if (!style && !preset) style = 'smoke';
    const t = {
      style,
      pos: new THREE.Vector3(),
      active: true,
      entity: o.entity || null,
      follow,
      offset: new THREE.Vector3(),
      emitter: null,
      ribbon: style && ribbons ? ribbons.create(style, o) : null,
      stop() {
        if (!t.active) return;
        t.active = false;
        if (t.emitter) t.emitter.stop();
        const i = trails.indexOf(t);
        if (i >= 0) trails.splice(i, 1);
      },
    };
    if (o.offset) t.offset.set(o.offset.x || 0, o.offset.y || 0, o.offset.z || 0);
    const p0 = o.pos || (follow && (follow.isObject3D ? null : follow.pos));
    if (p0) t.pos.set(p0.x, p0.y, p0.z);
    if (follow && follow.isObject3D) {
      follow.updateWorldMatrix(true, false);
      t.pos.copy(t.offset).applyMatrix4(follow.matrixWorld);
    }
    if (preset && G.particles && G.particles.emitter) {
      t.emitter = G.particles.emitter(preset, { pos: t.pos, rate: o.rate, scale: o.scale, color: o.color, follow: follow || undefined, offset: t.offset });
    }
    if (t.ribbon) ribbons.feed(t.ribbon, t.pos.x, t.pos.y, t.pos.z);
    trails.push(t);
    return t;
  },

  /**
   * shake(amount, pos?) — adds camera trauma (0..1+). With `pos` the amount falls off with the
   * distance to the camera (none beyond ~30 + 40 × amount m). The rig reads G.fx.shakeOffset /
   * shakeRot; rigs that do (`G.cameraRig.consumesFxShake = true`) are not also poked through
   * G.cameraRig.shake().
   */
  shake(amount, pos) {
    let a = Number(amount) || 0;
    if (a <= 0) return;
    if (pos && G.camera) {
      const d = camDist(pos);
      const r = 30 + 40 * Math.min(2, a);
      const k = Math.max(0, 1 - d / r);
      a *= k * Math.sqrt(k);
    }
    if (a < 0.01) return;
    this.trauma = Math.min(1, this.trauma + a * 0.6);
    const rig = G.cameraRig;
    if (rig && !rig.consumesFxShake && typeof rig.shake === 'function') {
      try {
        rig.shake(Math.min(2, a), 0.25 + Math.min(1, a) * 0.45);
      } catch (_) {
        /* ignore */
      }
    }
  },

  /** flash(color=0xffffff, alpha=0.6) — full-screen colour flash + exposure kick, fades out. */
  flash(color, alpha) {
    const a = Math.min(1, Math.max(0, alpha === undefined ? 0.6 : Number(alpha) || 0));
    if (a <= 0) return;
    if (flashNode) {
      _c.set(color === undefined || color === null ? 0xffffff : color);
      flashNode.style.background = '#' + _c.getHexString();
      flashAlpha = Math.max(flashAlpha, a);
      flashNode.style.opacity = String(flashAlpha);
      flashNode.style.display = '';
    }
    this._kickExposure(a * 0.9);
  },

  _kickExposure(k) {
    const post = G.renderer && G.renderer.post;
    if (!post || typeof post.set !== 'function') return;
    if (expKick <= 0) {
      const cur = typeof post.get === 'function' ? Number(post.get('exposure')) : 1;
      expBase = Number.isFinite(cur) && cur > 0 ? cur : 1;
    }
    expKick = Math.max(expKick, k);
  },

  _kickBlur(k) {
    const post = G.renderer && G.renderer.post;
    if (!post || typeof post.set !== 'function' || !(k > 0.02)) return;
    if (blurKick <= 0) {
      const cur = typeof post.get === 'function' ? Number(post.get('radialBlur')) : 0;
      blurBase = Number.isFinite(cur) ? cur : 0;
    }
    blurKick = Math.max(blurKick, Math.min(1, k));
  },

  /**
   * slowmo(scale=0.3, duration=1.5 real s, {ramp=0.35}) — slows the game clock instantly, holds,
   * then eases back to normal over `ramp` real seconds. A new call replaces the running one.
   */
  slowmo(scale, duration, opts) {
    const s = Math.max(0.05, Math.min(1, scale === undefined ? 0.3 : Number(scale) || 0.3));
    if (slowRelease) slowRelease();
    slowRelease = G.time && G.time.pushScale ? G.time.pushScale(s) : null;
    slowScale = s;
    slowLeft = duration > 0 ? duration : 1.5;
    slowRampDur = opts && opts.ramp >= 0 ? opts.ramp : 0.35;
    slowRamp = 0;
  },

  /** slowmoActive → true while a slow motion request is held */
  get slowmoActive() {
    return !!slowRelease;
  },

  /**
   * lightFlash(pos, color, intensity, duration=0.3, {distance}) → boolean. Short point light
   * from a pool of ≤ 4 lights that always stay in the scene (constant light count: no shader
   * recompiles). Picks an idle light, else the most faded flash, else the farthest fire light.
   */
  lightFlash(pos, color, intensity, duration, opts) {
    if (!pos || !Number.isFinite(pos.x) || lights.length === 0) return false;
    const l = pickLight(pos);
    if (!l) return false;
    l.mode = 'flash';
    l.owner = null;
    l.light.position.set(pos.x, pos.y, pos.z);
    l.light.color.set(color === undefined ? 0xffffff : color);
    l.light.distance = opts && opts.distance > 0 ? opts.distance : 30;
    l.peak = intensity > 0 ? intensity : 50;
    l.dur = l.left = duration > 0 ? duration : 0.3;
    l.light.intensity = l.peak;
    return true;
  },

  /** stats() → diagnostics */
  stats() {
    let busy = 0;
    for (let i = 0; i < lights.length; i++) if (lights[i].mode !== 'idle') busy++;
    return { trauma: this.trauma, lights: lights.length, lightsBusy: busy, attachments: attachments.length, trails: trails.length, ribbonQuads: ribbons ? ribbons.used : 0, slowmo: !!slowRelease, explosions: this.explosions };
  },

  /** clear() — stops attachments / trails, resets lights, shake and slow motion. */
  clear() {
    for (let i = attachments.length - 1; i >= 0; i--) attachments[i].stop();
    attachments.length = 0;
    for (let i = trails.length - 1; i >= 0; i--) trails[i].stop();
    trails.length = 0;
    if (ribbons) ribbons.clear();
    for (let i = 0; i < lights.length; i++) {
      lights[i].mode = 'idle';
      lights[i].owner = null;
      lights[i].light.intensity = 0;
    }
    this.trauma = 0;
    this.shakeOffset.set(0, 0, 0);
    this.shakeRot.set(0, 0, 0);
    if (slowRelease) slowRelease();
    slowRelease = null;
  },

  init() {
    if (G.scene) {
      const n = lightPoolSize();
      for (let i = 0; i < n; i++) {
        const light = new THREE.PointLight(0xffffff, 0, 30, 2);
        light.name = 'fx.light' + i;
        light.castShadow = false;
        G.scene.add(light);
        lights.push({ light, mode: 'idle', left: 0, dur: 1, peak: 0, owner: null, flick: Math.random() * 10 });
      }
      const lvl = G.quality && G.quality.level;
      ribbons = new RibbonSystem(lvl === 'low' ? 600 : 1600);
      G.scene.add(ribbons.mesh);
    }
    if (G.ui && typeof G.ui.layer === 'function' && typeof document !== 'undefined') {
      try {
        flashNode = document.createElement('div');
        flashNode.style.cssText = 'position:absolute;inset:0;pointer-events:none;opacity:0;display:none;mix-blend-mode:screen';
        G.ui.layer('overlay').appendChild(flashNode);
      } catch (_) {
        flashNode = null;
      }
    }
    if (G.debug && G.debug.register) G.debug.register('fx', () => this.stats());
  },

  update(dt) {
    const T = G.time;
    const rdt = (T && T.realDt) || dt || 0;
    const paused = T && T.paused;
    // ---- screen flash / exposure / blur kicks (real time, also while paused)
    if (flashAlpha > 0 && flashNode) {
      flashAlpha = Math.max(0, flashAlpha - rdt * 3.2);
      flashNode.style.opacity = String(flashAlpha);
      if (flashAlpha === 0) flashNode.style.display = 'none';
    }
    const post = G.renderer && G.renderer.post;
    if (post && typeof post.set === 'function') {
      if (expKick > 0) {
        const cur = typeof post.get === 'function' ? Number(post.get('exposure')) : expSet;
        if (expSet >= 0 && Math.abs(cur - expSet) > 1e-4) expBase = cur; // someone else changed it
        expKick = Math.max(0, expKick - rdt * 2.6);
        expSet = expBase * (1 + expKick * 1.6);
        post.set('exposure', expSet);
        if (expKick === 0) {
          post.set('exposure', expBase);
          expSet = -1;
        }
      }
      if (blurKick > 0) {
        const cur = typeof post.get === 'function' ? Number(post.get('radialBlur')) : blurSet;
        if (blurSet >= 0 && Math.abs(cur - blurSet) > 1e-4) blurBase = cur;
        blurKick = Math.max(0, blurKick - rdt * 3.5);
        blurSet = Math.max(blurBase, blurKick);
        post.set('radialBlur', blurSet);
        if (blurKick === 0) {
          post.set('radialBlur', blurBase);
          blurSet = -1;
        }
      }
    }
    // ---- slow motion (real time)
    if (slowRelease && !paused) {
      if (slowLeft > 0) slowLeft -= rdt;
      else {
        slowRamp += rdt;
        const k = slowRampDur > 0 ? Math.min(1, slowRamp / slowRampDur) : 1;
        const e = k * k * (3 - 2 * k);
        slowRelease();
        slowRelease = null;
        if (k < 1) slowRelease = G.time.pushScale(slowScale + (1 - slowScale) * e);
      }
    }
    // ---- shake (trauma model)
    if (this.trauma > 0) {
      this.trauma = Math.max(0, this.trauma - rdt * 1.1);
      shakeT += rdt;
      const s = this.trauma * this.trauma;
      const t = shakeT * 22;
      this.shakeOffset.set((Math.sin(t * 1.0) + Math.sin(t * 2.31) * 0.5) * 0.18 * s, (Math.sin(t * 1.37 + 1.3) + Math.sin(t * 2.71) * 0.5) * 0.14 * s, (Math.sin(t * 0.91 + 2.1) + Math.sin(t * 1.93) * 0.5) * 0.12 * s);
      this.shakeRot.set((Math.sin(t * 1.13 + 0.7) + Math.sin(t * 2.07) * 0.5) * 0.035 * s, (Math.sin(t * 0.97 + 3.1) + Math.sin(t * 1.77) * 0.5) * 0.03 * s, (Math.sin(t * 1.29 + 5.2) + Math.sin(t * 2.43) * 0.5) * 0.04 * s);
    } else if (this.shakeOffset.x !== 0 || this.shakeRot.x !== 0) {
      this.shakeOffset.set(0, 0, 0);
      this.shakeRot.set(0, 0, 0);
    }
    if (paused) return;
    // ---- lights
    for (let i = 0; i < lights.length; i++) {
      const l = lights[i];
      if (l.mode === 'flash') {
        l.left -= dt;
        if (l.left <= 0) {
          l.mode = 'idle';
          l.light.intensity = 0;
        } else {
          const k = l.left / l.dur;
          l.light.intensity = l.peak * k * k;
        }
      } else if (l.mode === 'hold') {
        const h = l.owner;
        if (!h || !h.active) {
          l.mode = 'idle';
          l.owner = null;
          l.light.intensity = 0;
          continue;
        }
        l.flick += dt * 14;
        const f = 0.78 + 0.14 * Math.sin(l.flick) + 0.08 * Math.sin(l.flick * 2.7 + 1.3);
        l.light.position.set(h.pos.x, h.pos.y + 0.8 * h.size, h.pos.z);
        l.light.intensity = 70 * h.size * f;
        l.light.distance = 10 + 8 * h.size;
      }
    }
    // ---- attachments
    for (let i = attachments.length - 1; i >= 0; i--) {
      const h = attachments[i];
      if (h.active) {
        h.age += dt;
        if ((h.duration > 0 && h.age >= h.duration) || !targetPos(h, h.pos)) h.stop();
      }
      if (!h.active) {
        attachments[i] = attachments[attachments.length - 1];
        attachments.pop();
        continue;
      }
      if (h._sound && h._sound.setPos) h._sound.setPos(h.pos);
      if (h.kind === 'sparks') {
        h._next -= dt;
        if (h._next <= 0) {
          h._next = h._interval * (0.4 + Math.random() * 1.2);
          if (camDist(h.pos) < 120) E('spark_shower', h.pos, h.size, Math.round(6 + 14 * Math.random() * h.size));
          if (Math.random() < 0.35) E('electric', h.pos, 0.5 * h.size, 2);
        }
      }
      // light lease for fires near the camera
      if (h._lightWant && !h._light && lights.length > 0) {
        const d = camDist(h.pos);
        if (d < 60) {
          for (let j = 0; j < lights.length; j++) {
            const l = lights[j];
            if (l.mode === 'idle') {
              l.mode = 'hold';
              l.owner = h;
              l.light.color.set(h._color);
              h._light = l;
              break;
            }
          }
        }
      } else if (h._light && camDist(h.pos) > 80) {
        h._light.mode = 'idle';
        h._light.owner = null;
        h._light.light.intensity = 0;
        h._light = null;
      }
    }
    // ---- trails
    for (let i = trails.length - 1; i >= 0; i--) {
      const t = trails[i];
      const f = t.follow;
      if (f) {
        if (f.isObject3D) {
          if (!f.parent) {
            t.stop();
            continue;
          }
          f.updateWorldMatrix(true, false);
          t.pos.copy(t.offset).applyMatrix4(f.matrixWorld);
        } else if (f.alive === false) {
          t.stop();
          continue;
        } else if (f.pos) t.pos.set(f.pos.x + t.offset.x, f.pos.y + t.offset.y, f.pos.z + t.offset.z);
      }
      if (t.emitter && !f) t.emitter.pos.copy(t.pos);
      if (t.ribbon) ribbons.feed(t.ribbon, t.pos.x, t.pos.y, t.pos.z);
    }
    if (ribbons) {
      const sky = G.sky;
      if (sky && sky.sunLight && sky.ambientColor) {
        _c.copy(sky.sunLight.color).multiplyScalar(sky.sunLight.intensity * 0.36);
        ribbons.update(dt, _c, _c2.copy(sky.ambientColor).multiplyScalar(0.62));
      } else ribbons.update(dt, null, null);
    }
  },
});

export default fx;
