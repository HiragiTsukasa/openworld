// MUGEN CITY — transit: ambient air traffic (G.transit.air).
//
// * Airliners (ムゲン航空, own model): a schedule of arrivals and departures at ムゲン空港 — straight-in
//   approach from the east (3° glide, gear down, landing lights), flare, roll-out, taxi to a stand
//   in front of the terminal, turnaround, pushback, taxi to the west hold, line-up, take-off roll
//   to the east, rotation, gear up, climb-out over the sea. One runway lock. On the ground near the
//   player an airliner carries a kinematic body (stand on the wing, ride the taxiing jet).
// * General aviation (vehicle models prop_plane / jet): land, taxi to the spur apron and park —
//   parked they are REAL G.vehicles (enterable, stealable, destructible); later they are taken back
//   (if untouched) and depart.
// * Helicopters (news_heli / police_heli models): cruise over the city; the news helicopter
//   orbits big events (explosions, fires, Air.newsTo(pos, s)); a helicopter waits on the airport
//   heliport as a real vehicle while the player is near.
// * Light planes cruise around the island at a safe altitude.
// * Everything carries navigation lights (red / green / white, beacons, strobes) visible from afar
//   at night (NavLights) and engine sound near the camera.
// * They can be shot down: within ~340 m of the player every craft carries a kinematic hit body
//   and an entity with takeDamage (G.combat bullets / explosions / rams reach it). Health by kind
//   (heli 260, light plane 220, GA 280, airliner 1500); below 60 % it trails grey smoke, below
//   30 % black smoke and sparks, at 0 it crashes (falls, explodes on the ground, burns out).
//   A close explosion still downs it at once.
//
// API: enabled, airport, liners, ga, helis, planes, timeScale, setEnabled(on), newsTo(pos, s),
//   forceArrival(i), forceDeparture(i), stats(), damage(craft, amount, info). Events: air:land
//   {craft}, air:takeoff {craft}, air:park {craft, vehicle?}, air:crash {craft, instigator}.
//   airportStandOffsets(tw, tv) (export): lateral offset of the airliner stand line.

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';
import { Path3, fillet, resample, NavLights, camDist2, setYPR, quatYPR } from './trf_tutil.js';
import { createAirliner, LINER, LINER_LIGHTS, disposeAirlinerKit } from './trf_air_model.js';

const GRAV = 9.81;
const HIT_R = 340; // m from the player: craft closer carry a hit body (bullets reach them)
const HEALTH = { heli: 260, plane: 220, ga: 280, liner: 1500 };
const HIT_SIZE = { heli: [1.5, 1.4, 4.2], plane: [3.6, 1.1, 3.6], ga: [3.8, 1.2, 4.2], liner: [2.4, 2.4, 17] }; // half extents x, y, z
const CRAFT_NAME = { news_heli: '報道ヘリ', police_heli: '警察ヘリ', prop_plane: '軽飛行機', jet: 'ビジネスジェット' };
const BODY_R = 300;
const MODEL_R = 4200;
const AUDIO_R = 650;
const RED = 0xff2a2a;
const GREEN = 0x2aff5a;
const WHITE = 0xfff6e8;

const _s = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, yaw: 0, pitch: 0 };
const _h = { yaw: 0, pitch: 0 };
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _t = { x: 0, y: 0, z: 0 };
const _r = { x: 0, y: 0, z: 0, w: 1 };
const _box = new THREE.Box3();
const SPARKS = { count: 6, scale: 0.9 };

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const rnd = (a, b) => a + Math.random() * (b - a);

// ---------------------------------------------------------------------------------------------
// airport geometry (runway frame: u along the runway heading, v to its right)
// ---------------------------------------------------------------------------------------------

/**
 * airportStandOffsets(tw, tv) → {v, along}: where the airliner stands are, in the runway frame.
 * `tw` signed lateral offset of the parallel taxiway from the runway centre line, `tv` lateral
 * distance of the terminal. `v` = unsigned lateral offset of the stand line (58 m in front of the
 * terminal, kept 62..84 m beyond the taxiway), `along` = offsets of the three stands along the
 * runway, relative to the terminal. Shared with the landmark that draws the apron markings.
 */
export function airportStandOffsets(tw, tv) {
  const t = Math.abs(+tw || 0);
  return { v: clamp(tv - 58, t + 62, t + 84), along: STAND_ALONG };
}
const STAND_ALONG = [-84, 0, 84];

function airportGeo() {
  const W = G.world;
  const R = G.roads;
  const rw = W && W.sites ? W.sites.runway : null;
  if (!rw || !R || !R.segments) return null;
  const yaw = rw.yaw || 0;
  const dx = Math.sin(yaw);
  const dz = Math.cos(yaw);
  const rx = -Math.cos(yaw);
  const rz = Math.sin(yaw);
  const cx = rw.x;
  const cz = rw.z;
  const U = (x, z) => (x - cx) * dx + (z - cz) * dz;
  const V = (x, z) => (x - cx) * rx + (z - cz) * rz;
  const half = (rw.length || 1800) / 2;
  const width = rw.width || 45;
  let sum = 0;
  let wsum = 0;
  let uLo = Infinity;
  let uHi = -Infinity;
  const links = [];
  for (const s of R.segments) {
    if (s.type !== 'taxiway' || !s.points || s.points.length < 2) continue;
    const a = s.points[0];
    const b = s.points[s.points.length - 1];
    const ua = U(a.x, a.z);
    const va = V(a.x, a.z);
    const ub = U(b.x, b.z);
    const vb = V(b.x, b.z);
    const len = Math.hypot(ub - ua, vb - va);
    if (len < 5) continue;
    if (Math.abs(vb - va) < len * 0.12) {
      sum += ((va + vb) / 2) * len;
      wsum += len;
      uLo = Math.min(uLo, ua, ub);
      uHi = Math.max(uHi, ua, ub);
    } else links.push({ ua, va, ub, vb });
  }
  const tw = wsum ? sum / wsum : 170;
  if (!wsum) {
    uLo = -half + 60;
    uHi = half - 60;
  }
  const side = tw >= 0 ? 1 : -1;
  const conns = [];
  const spurs = [];
  for (const l of links) {
    const ra = Math.abs(l.va) < width;
    const rb = Math.abs(l.vb) < width;
    if (ra || rb) conns.push(ra ? { uR: l.ua, uT: l.ub } : { uR: l.ub, uT: l.ua });
    else {
      const aOn = Math.abs(l.va - tw) < 14;
      const far = aOn ? { u: l.ub, v: l.vb } : { u: l.ua, v: l.va };
      if (Math.abs(far.v) > Math.abs(tw) + 25) spurs.push(far);
    }
  }
  if (!conns.length) {
    conns.push({ uR: -half + 40, uT: -half + 80 });
    conns.push({ uR: 0, uT: 40 });
    conns.push({ uR: half - 40, uT: half - 80 });
  }
  conns.sort((a, b) => a.uR - b.uR);
  spurs.sort((a, b) => a.u - b.u);
  let y = W.groundAt ? W.groundAt(cx, cz) : W.heightAt(cx, cz);
  if (!Number.isFinite(y)) y = W.heightAt(cx, cz);
  const term = W.pois ? W.pois.find((p) => p.type === 'airport_terminal') : null;
  const tu = term ? clamp(U(term.x, term.z), uLo + 130, uHi - 130) : (uLo + uHi) / 2;
  const tv = term ? Math.abs(V(term.x, term.z)) : Math.abs(tw) + 160;
  const so = airportStandOffsets(tw, tv);
  const sv = side * so.v;
  const stands = so.along.map((o) => ({ u: tu + o, v: sv, busy: null }));
  const gaSpots = spurs.map((s) => ({ u: s.u, v: s.v - side * 8, busy: null, vehicle: null }));
  const pad = W.pois ? W.pois.find((p) => p.type === 'helipad' && Math.hypot(p.x - cx, p.z - cz) < 1500) : null;
  return {
    name: rw.name || 'ムゲン空港',
    yaw,
    dx,
    dz,
    rx,
    rz,
    cx,
    cz,
    y,
    half,
    tw,
    side,
    conns,
    spurs,
    stands,
    gaSpots,
    pad,
    uLo,
    uHi,
    U,
    V,
    P(u, v, h, out) {
      const o = out || {};
      o.x = cx + dx * u + rx * v;
      o.z = cz + dz * u + rz * v;
      o.y = y + (h || 0);
      return o;
    },
  };
}

/** a path through runway-frame points [[u, v, h], ...] with filleted corners */
function mkPath(A, pts, radius, step) {
  const w = pts.map((p) => A.P(p[0], p[1], p[2] || 0, {}));
  const f = radius > 0 && w.length > 2 ? fillet(w, radius, { step: step || 4 }) : w;
  return new Path3(resample(f, step || 4, false), false);
}

function leg(kind, path, v0, vc, v1, a, o) {
  return Object.assign({ kind, path, len: path.length, v0, vc, v1, a, ground: true, reverse: false, gear: 1, runway: false }, o || {});
}

// ---------------------------------------------------------------------------------------------
// crafts
// ---------------------------------------------------------------------------------------------

function vehicleModel(id, color) {
  const VM = G.vehicleModels;
  if (!VM || !VM.create) return null;
  const m = VM.create(id, { color, seed: (Math.random() * 1e9) | 0, lod: 0 });
  if (!m || !m.group) return null;
  if (m.setGear) m.setGear(1);
  m.group.updateMatrixWorld(true);
  _box.setFromObject(m.group);
  m._minY = Number.isFinite(_box.min.y) ? _box.min.y : 0;
  m._span = Number.isFinite(_box.max.x) ? Math.max(Math.abs(_box.min.x), Math.abs(_box.max.x)) : 5;
  m._tailZ = Number.isFinite(_box.min.z) ? _box.min.z : -4;
  m._topY = Number.isFinite(_box.max.y) ? _box.max.y : 3;
  return m;
}

function navSet(c) {
  // red left (+x), green right, white tail, red beacon, white strobes
  const n = c.nav;
  if (n) return n;
  c.nav = {
    L: NavLights.add(RED, 0.9),
    R: NavLights.add(GREEN, 0.9),
    T: NavLights.add(WHITE, 0.7),
    B: NavLights.add(RED, 1.1, { blink: 1 }),
    S1: c.kind === 'heli' ? -1 : NavLights.add(WHITE, 1.2, { blink: 2 }),
    S2: c.kind === 'heli' ? -1 : NavLights.add(WHITE, 1.2, { blink: 2, phase: 0.5 }),
    LL: c.kind === 'heli' ? -1 : NavLights.add(WHITE, 2.4, { day: 0.25 }),
  };
  return c.nav;
}

function navFree(c) {
  if (!c.nav) return;
  for (const k in c.nav) NavLights.remove(c.nav[k]);
  c.nav = null;
}

function navHide(c) {
  if (!c.nav) return;
  for (const k in c.nav) NavLights.set(c.nav[k], 0, -1e5, 0);
}

export const Air = {
  enabled: false,
  airport: null,
  liners: [],
  ga: [],
  helis: [],
  planes: [],
  timeScale: 1,
  runway: null, // craft holding the runway
  padHeli: null,
  _offs: [],
  _built: false,

  init() {
    const E = G.events;
    this._offs.push(
      E.on('explosion', (e) => {
        try {
          this._boom(e);
        } catch (err) {
          reportError(err, 'transit', 'air boom');
        }
      }),
    );
    this._offs.push(
      E.on('vehicle:despawn', (e) => {
        const v = e && e.vehicle;
        if (!v) return;
        if (v === this.padHeli) this.padHeli = null;
        for (const c of this.ga) if (c.vehicle === v) c.vehicle = null;
      }),
    );
    for (const ev of ['fire:start', 'fx:fire']) {
      this._offs.push(E.on(ev, (e) => e && e.pos && this._bigEvent(e.pos, 0.6)));
    }
  },

  setEnabled(on) {
    on = !!on;
    if (on === this.enabled) return;
    this.enabled = on;
    if (!on) {
      this.clear();
      this._pop = false;
      return;
    }
    if (!this._built) {
      this._built = true;
      this.airport = airportGeo();
    }
    this._populate();
  },

  _populate() {
    const A = this.airport;
    if (A) {
      for (let i = 0; i < 2; i++) {
        const c = this._newCraft('liner', 'liner');
        if (!c) continue;
        this.liners.push(c);
        if (i === 0) this._parkAt(c, A.stands[1], rnd(25, 60));
        else this._away(c, rnd(8, 25));
      }
      // general aviation: one flying circuit, parked aircraft on the spur aprons
      const g = this._newCraft('ga', 'prop_plane');
      if (g) {
        this.ga.push(g);
        this._away(g, rnd(60, 120));
      }
    }
    for (const id of ['news_heli', 'police_heli']) {
      const h = this._newCraft('heli', id);
      if (!h) continue;
      const C = this._cityCentre();
      h.x = C.x + rnd(-900, 900);
      h.z = C.z + rnd(-900, 900);
      h.y = this._ground(h.x, h.z) + 160;
      h.alt = id === 'news_heli' ? 150 : 135;
      h.vx = 0;
      h.vz = 0;
      h.wp = null;
      h.phase = 'cruise';
      this.helis.push(h);
    }
    const lp = this._newCraft('plane', 'prop_plane');
    if (lp) {
      lp.path = this._loopPath();
      lp.s = Math.random() * (lp.path ? lp.path.length : 1);
      lp.v = 52;
      lp.phase = 'cruise';
      lp.gear = 0;
      this.planes.push(lp);
    }
  },

  _cityCentre() {
    const W = G.world;
    const d = W && W.districts ? W.districts.find((x) => x.id === 'central') : null;
    return d && d.center ? d.center : { x: 0, z: 0 };
  },

  _ground(x, z) {
    const W = G.world;
    let y = W && W.heightAt ? W.heightAt(x, z) : 0;
    if (!Number.isFinite(y)) y = 0;
    return Math.max(0, y);
  },

  _loopPath() {
    const C = this._cityCentre();
    const pts = [];
    const n = 72;
    let hMax = 0;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const x = C.x + 700 + Math.cos(a) * 5200;
      const z = C.z - 900 + Math.sin(a) * 4700;
      pts.push({ x, y: 0, z });
      for (let k = -2; k <= 2; k++) hMax = Math.max(hMax, this._ground(x + k * 120, z + k * 120));
    }
    const h = Math.max(340, hMax + 200);
    for (const p of pts) p.y = h;
    return new Path3(resample(pts, 20, true), true);
  },

  _newCraft(kind, modelId) {
    const c = {
      kind,
      modelId,
      model: null,
      phase: 'away',
      legs: [],
      leg: null,
      s: 0,
      v: 0,
      t: 0,
      x: 0,
      y: -1e4,
      z: 0,
      yaw: 0,
      pitch: 0,
      roll: 0,
      gear: 1,
      thr: 0,
      stand: null,
      landing: false,
      burnt: false,
      nav: null,
      audio: null,
      body: null,
      ent: null,
      vehicle: null,
      shown: false,
      pos: new THREE.Vector3(),
      hp: HEALTH[kind] || 250,
      maxHp: HEALTH[kind] || 250,
      hit: null, // kinematic hit body while near the player
      hitEnt: null,
      smoke: null, // damage smoke emitter
      smokeLvl: 0,
      downedBy: null,
    };
    try {
      if (kind === 'liner') c.model = createAirliner(G);
      else c.model = vehicleModel(modelId, kind === 'heli' ? undefined : 0xf2f2f2);
    } catch (err) {
      reportError(err, 'transit', 'air model');
    }
    if (!c.model) return null;
    c.model.group.visible = false;
    if (G.scene) G.scene.add(c.model.group);
    return c;
  },

  _freeCraft(c) {
    navFree(c);
    this._bodyOff(c);
    this._hitOff(c);
    this._smoke(c, 0);
    if (c.audio) {
      c.audio.stop();
      c.audio = null;
    }
    if (c.stand) c.stand.busy = null;
    if (this.runway === c) this.runway = null;
    if (c.model) {
      try {
        c.model.dispose();
      } catch (err) {
        reportError(err, 'transit', 'air dispose');
      }
      if (c.model.group && c.model.group.parent) c.model.group.parent.remove(c.model.group);
      c.model = null;
    }
  },

  // ------------------------------------------------------------------------------------------
  // schedule
  // ------------------------------------------------------------------------------------------

  _away(c, t) {
    c.phase = 'away';
    c.t = t;
    c.legs.length = 0;
    c.leg = null;
    c.y = -1e4;
    if (c.stand) c.stand.busy = null;
    c.stand = null;
    if (this.runway === c) this.runway = null;
  },

  _parkAt(c, stand, t) {
    const A = this.airport;
    stand.busy = c;
    c.stand = stand;
    c.phase = 'park';
    c.t = t;
    c.leg = null;
    c.legs.length = 0;
    A.P(stand.u, stand.v, 0, _t);
    c.x = _t.x;
    c.y = _t.y;
    c.z = _t.z;
    c.yaw = Math.atan2(A.rx * A.side, A.rz * A.side); // nose towards the terminal
    c.pitch = 0;
    c.roll = 0;
    c.v = 0;
    c.gear = 1;
    c.thr = 0;
  },

  _freeStand(list) {
    const free = list.filter((s) => !s.busy && !s.vehicle);
    return free.length ? free[(Math.random() * free.length) | 0] : null;
  },

  /** approach + roll-out + taxi to a stand / GA spot */
  _planArrival(c) {
    const A = this.airport;
    const liner = c.kind === 'liner';
    const stand = this._freeStand(liner ? A.stands : A.gaSpots);
    if (!stand) return false;
    const L = A.half;
    const td = L - (liner ? 300 : 230);
    const far = liner ? 7200 : 4200;
    const h0 = liner ? 430 : 260;
    const vApp = liner ? 76 : 42;
    const vTd = liner ? 68 : 36;
    const minRoll = liner ? 850 : 300;
    // the first exit with enough roll-out behind the touchdown point (landing towards -u)
    let ex = null;
    for (let i = A.conns.length - 1; i >= 0; i--) {
      if (A.conns[i].uR < td - minRoll) {
        ex = A.conns[i];
        break;
      }
    }
    if (!ex) ex = A.conns[0];
    const tw = A.tw;
    stand.busy = c;
    c.stand = stand;
    const app = mkPath(A, [[td + far, 0, h0], [td + far * 0.55, 0, h0 * 0.55], [td, 0, 0]], 0, 20);
    const roll = mkPath(A, [[td, 0, 0], [ex.uR + 70, 0, 0]], 0, 6);
    const taxi = mkPath(A, [[ex.uR + 70, 0, 0], [ex.uR, 0, 0], [ex.uT, tw, 0], [stand.u, tw, 0], [stand.u, stand.v, 0]], liner ? 34 : 22, 3);
    c.legs = [
      leg('approach', app, vApp, vApp, vTd, 0.35, { ground: false, runway: true }),
      leg('rollout', roll, vTd, vTd, 9, liner ? 2.4 : 1.9, { runway: true }),
      leg('taxi', taxi, 9, liner ? 9 : 8, 0, 0.7),
    ];
    c.phase = 'arrive';
    c.landing = true;
    this.runway = c;
    this._next(c);
    return true;
  },

  /** pushback + taxi to the west hold */
  _planDeparture(c) {
    const A = this.airport;
    const st = c.stand;
    if (!st) return false;
    const tw = A.tw;
    const w = A.conns[0];
    const push = mkPath(A, [[st.u, st.v, 0], [st.u, tw, 0], [st.u + 45, tw, 0]], 22, 2);
    const holdV = tw * 0.42;
    const hu = w.uT + (w.uR - w.uT) * 0.58;
    const taxi = mkPath(A, [[st.u + 45, tw, 0], [w.uT, tw, 0], [hu, holdV, 0]], 28, 3);
    c.legs = [leg('push', push, 0, 1.6, 0, 0.3, { reverse: true }), leg('taxi', taxi, 0, c.kind === 'liner' ? 9 : 8, 0, 0.7)];
    c.phase = 'depart';
    st.busy = null;
    c.stand = null;
    this._next(c);
    return true;
  },

  /** line-up + take-off roll + climb-out to the east */
  _planTakeoff(c) {
    const A = this.airport;
    const w = A.conns[0];
    const liner = c.kind === 'liner';
    const tw = A.tw;
    const holdV = tw * 0.42;
    const hu = w.uT + (w.uR - w.uT) * 0.58;
    const u0 = w.uR + 46;
    const line = mkPath(A, [[hu, holdV, 0], [w.uR, 0, 0], [u0, 0, 0]], 30, 2);
    const vR = liner ? 74 : 36;
    const acc = liner ? 2.3 : 2.0;
    const rollLen = (vR * vR) / (2 * acc);
    const uRot = Math.min(A.half - 120, u0 + rollLen);
    const roll = mkPath(A, [[u0, 0, 0], [uRot, 0, 0]], 0, 6);
    const climb = mkPath(A, [[uRot, 0, 0], [uRot + 500, 0, 30], [uRot + 4500, 0, liner ? 420 : 240], [uRot + 9500, A.side * -2500, liner ? 900 : 380]], 900, 20);
    c.legs = [
      leg('lineup', line, 0, 5, 0, 0.5, { runway: true }),
      leg('takeoff', roll, 0, vR, vR, acc, { runway: true }),
      leg('climb', climb, vR, liner ? 95 : 50, liner ? 95 : 50, 0.6, { ground: false, gear: 0 }),
    ];
    c.phase = 'takeoff';
    c.landing = true;
    this.runway = c;
    this._next(c);
    return true;
  },

  _next(c) {
    c.leg = c.legs.length ? c.legs.shift() : null;
    c.s = 0;
    if (c.leg) c.v = c.leg.v0;
    return c.leg;
  },

  _legDone(c, L) {
    if (L.kind === 'approach') {
      G.events.emit('air:land', { craft: c });
      if (G.audio && c.shown && camDist2(c.x, c.z) < 600 * 600) G.audio.play('tire_screech', { pos: c.pos, volume: 0.5 });
    } else if (L.kind === 'rollout') {
      if (this.runway === c) this.runway = null;
      c.landing = false;
    } else if (L.kind === 'takeoff') {
      G.events.emit('air:takeoff', { craft: c });
      if (this.runway === c) this.runway = null;
    } else if (L.kind === 'climb') {
      c.landing = false;
    }
    if (this._next(c)) return;
    // sequence finished
    if (c.phase === 'arrive') {
      c.phase = 'park';
      c.t = c.kind === 'liner' ? rnd(70, 110) : rnd(80, 150);
      c.v = 0;
      if (c.kind === 'ga') this._toVehicle(c);
      G.events.emit('air:park', { craft: c, vehicle: c.vehicle });
    } else if (c.phase === 'depart') {
      c.phase = 'hold';
      c.v = 0;
    } else if (c.phase === 'takeoff') {
      this._away(c, c.kind === 'liner' ? rnd(45, 90) : rnd(90, 160));
    }
  },

  /** GA aircraft parked → real vehicle */
  _toVehicle(c) {
    const V = G.vehicles;
    if (!V || !V.spawn) return;
    let v = null;
    try {
      v = V.spawn(c.modelId, { pos: { x: c.x, z: c.z }, yaw: c.yaw, parked: true });
    } catch (err) {
      reportError(err, 'transit', 'ga spawn');
    }
    if (!v) return;
    c.vehicle = v;
    if (c.stand) c.stand.vehicle = v;
    c.vx0 = v.pos.x;
    c.vz0 = v.pos.z;
    c.model.group.visible = false;
    c.hidden = true;
  },

  /** parked GA vehicle → back to the schedule (only if untouched) */
  _fromVehicle(c) {
    const v = c.vehicle;
    if (!v) return true;
    const p = G.player;
    const moved = Math.hypot(v.pos.x - c.vx0, v.pos.z - c.vz0);
    const touched = v.driver || (v.passengers && v.passengers.some && v.passengers.some(Boolean)) || moved > 2.5 || v.wrecked || (v.health !== undefined && v.maxHealth && v.health < v.maxHealth * 0.9);
    const near = p && Math.hypot(p.pos.x - v.pos.x, p.pos.z - v.pos.z) < 90;
    if (near && !touched) return false; // wait: the player is looking at it
    if (c.stand) c.stand.vehicle = null;
    c.vehicle = null;
    c.hidden = false;
    if (touched) {
      // it belongs to the world now; this slot flies a new one in later
      if (c.stand) c.stand.busy = null;
      c.stand = null;
      this._away(c, rnd(120, 200));
      return false;
    }
    c.x = v.pos.x;
    c.z = v.pos.z;
    c.yaw = v.yaw !== undefined ? v.yaw : c.yaw;
    try {
      G.vehicles.despawn(v);
    } catch (err) {
      reportError(err, 'transit', 'ga despawn');
    }
    return true;
  },

  forceArrival(i) {
    const c = this.liners[i || 0];
    if (!c) return false;
    if (this.runway && this.runway !== c) this._away(this.runway, 30);
    if (c.phase === 'park' || c.phase === 'hold' || c.phase === 'depart') this._away(c, 0);
    else if (c.phase === 'away') c.t = 0;
    else return false;
    return this._planArrival(c);
  },

  forceDeparture(i) {
    const c = this.liners[i || 0];
    if (!c || c.phase !== 'park') return false;
    c.t = 0;
    return true;
  },

  newsTo(pos, sec) {
    const h = this.helis.find((x) => x.modelId === 'news_heli' && x.phase !== 'falling');
    if (!h || !pos) return false;
    h.phase = 'orbit';
    h.ox = pos.x;
    h.oz = pos.z;
    h.oa = Math.atan2(h.z - pos.z, h.x - pos.x);
    h.t = sec || 75;
    return true;
  },

  _bigEvent(pos, weight) {
    this._bigW = (this._bigW || 0) + weight;
    if (this._bigW >= 1) {
      this._bigW = 0;
      const h = this.helis.find((x) => x.modelId === 'news_heli');
      if (h && h.phase === 'cruise') this.newsTo(pos, 80);
    }
  },

  _boom(e) {
    if (!this.enabled || !e || !e.pos) return;
    const r = Math.max(6, e.radius || 6);
    this._bigEvent(e.pos, r > 5 ? 1 : 0.5);
    const p = e.pos;
    const hit = (c, rr) => c.model && !c.burnt && c.y > -1e3 && !c.vehicle && Math.hypot(c.x - p.x, c.y + 3 - (p.y || 0), c.z - p.z) < rr;
    for (const c of this.liners) if (hit(c, r + 22)) this._crash(c);
    for (const c of this.ga) if (hit(c, r + 8)) this._crash(c);
    for (const c of this.helis) if (hit(c, r + 9)) this._crash(c);
    for (const c of this.planes) if (hit(c, r + 8)) this._crash(c);
  },

  /**
   * damage(craft, amount, info) → damage taken. Bullets, blasts and rams through G.combat end
   * here (the hit entity's takeDamage); 0 health → crash.
   */
  damage(c, amount, info) {
    if (!c || c.burnt || !(amount > 0) || c.vehicle) return 0;
    const type = info && info.type;
    if (type === 'fall' || type === 'drown') return 0;
    const dmg = Math.min(c.hp, amount * (type === 'melee' ? 0.25 : 1));
    c.hp -= dmg;
    if (info && info.instigator) c.downedBy = info.instigator;
    if (c.hp <= 0) {
      c.hp = 0;
      this._crash(c);
    } else if (dmg > 0 && c.hp < c.maxHp * 0.3 && G.particles && Math.random() < 0.5) G.particles.emit('spark', c.pos, SPARKS);
    return dmg;
  },

  /** kinematic hit body + damageable entity for a craft near the player */
  _hitOn(c) {
    const P = G.physics;
    if (!P || !P.RAPIER || !P.addBody || c.hit) return;
    const hs = HIT_SIZE[c.kind] || HIT_SIZE.heli;
    const air = this;
    const ent = {
      type: 'structure',
      kind: 'aircraft',
      name: c.kind === 'liner' ? 'ムゲン航空 旅客機' : CRAFT_NAME[c.modelId] || '航空機',
      material: 'metal',
      pos: c.pos,
      radius: Math.max(hs[0], hs[2]),
      height: hs[1] * 2,
      alive: true,
      dynamic: true,
      craft: c,
      get health() {
        return c.hp;
      },
      maxHealth: c.maxHp,
      takeDamage(amount, info) {
        return air.damage(c, amount, info);
      },
    };
    try {
      quatYPR(_q, c.yaw, c.pitch, c.roll);
      const desc = P.RAPIER.ColliderDesc.cuboid(hs[0], hs[1], hs[2]).setTranslation(0, c.kind === 'liner' ? LINER.CY : hs[1] * 0.9, 0);
      c.hit = P.addBody({ type: 'kinematic', pos: { x: c.x, y: c.y, z: c.z }, rot: { x: _q.x, y: _q.y, z: _q.z, w: _q.w }, colliders: [desc], groups: 'STATIC', entity: ent });
    } catch (err) {
      c.hit = null;
      reportError(err, 'transit', 'air hit body');
    }
    if (!c.hit) return;
    ent.body = c.hit;
    c.hitEnt = ent;
    if (G.entities) G.entities.add(ent);
  },

  _hitOff(c) {
    if (c.hit && G.physics) {
      try {
        G.physics.remove(c.hit);
      } catch (_) {
        /* gone */
      }
    }
    c.hit = null;
    if (c.hitEnt) {
      c.hitEnt.alive = false;
      if (G.entities) G.entities.remove(c.hitEnt);
    }
    c.hitEnt = null;
  },

  /** hit bodies follow the craft near the player (fixed step) */
  _hitSync(c) {
    const pl = G.player && G.player.pos;
    const flying = c.y > -1e3 && !c.hidden && !c.vehicle && !c.body && !c.burnt && !!c.model;
    let near = false;
    if (flying && pl) {
      const dx = c.x - pl.x;
      const dz = c.z - pl.z;
      near = dx * dx + dz * dz < (c.hit ? (HIT_R + 40) * (HIT_R + 40) : HIT_R * HIT_R) && Math.abs(c.y - pl.y) < 420;
    }
    if (near && !c.hit) this._hitOn(c);
    else if (!near && c.hit) this._hitOff(c);
    if (c.hit) {
      _t.x = c.x;
      _t.y = c.y;
      _t.z = c.z;
      quatYPR(_q, c.yaw, c.pitch, c.roll);
      _r.x = _q.x;
      _r.y = _q.y;
      _r.z = _q.z;
      _r.w = _q.w;
      try {
        c.hit.setNextKinematicTranslation(_t);
        c.hit.setNextKinematicRotation(_r);
      } catch (_) {
        this._hitOff(c);
      }
    }
  },

  /** damage smoke: level 0 none, 1 grey (< 60 %), 2 black + thicker (< 30 % / going down) */
  _smoke(c, lvl) {
    if (lvl === c.smokeLvl && (lvl === 0 || (c.smoke && c.smoke.alive !== false))) return;
    if (c.smoke) {
      try {
        c.smoke.stop();
      } catch (_) {
        /* dead */
      }
      c.smoke = null;
    }
    c.smokeLvl = lvl;
    if (!lvl || !G.particles || !G.particles.emitter) return;
    const big = c.kind === 'liner' ? 2.2 : 1;
    try {
      c.smoke = G.particles.emitter(lvl >= 2 ? 'smoke_black' : 'smoke', { pos: new THREE.Vector3(c.x, c.y + 2, c.z), rate: lvl >= 2 ? 26 : 12, scale: (lvl >= 2 ? 1.7 : 1.15) * big, cull: 900 });
    } catch (_) {
      c.smoke = null;
    }
  },

  _crash(c) {
    c.burnt = true;
    c.hp = 0;
    this._hitOff(c);
    G.events.emit('air:crash', { craft: c, instigator: c.downedBy || null });
    if (c.downedBy && c.downedBy === G.player) {
      if (G.police && G.police.reportCrime) G.police.reportCrime('explosion', c.pos, { instigator: c.downedBy, severity: 2 });
      if (G.news && G.news.post) G.news.post((c.kind === 'liner' ? '旅客機' : CRAFT_NAME[c.modelId] || '航空機') + 'が撃墜されました', 'general');
    }
    if (G.fx && G.fx.explosion) G.fx.explosion(c.pos, c.kind === 'liner' ? 3 : 2);
    if (c.model && c.model.setBurnt) c.model.setBurnt(true);
    else if (c.model && c.model.setDamage) c.model.setDamage('all', 1);
    if (this.runway === c) this.runway = null;
    if (c.stand) c.stand.busy = null;
    c.stand = null;
    const airborne = c.leg ? !c.leg.ground : c.kind === 'heli' || c.kind === 'plane';
    c.legs.length = 0;
    c.leg = null;
    c.phase = airborne ? 'falling' : 'wreck';
    c.t = 120;
    c.vy = 0;
    c.spin = c.kind === 'heli' ? 2.2 : 0.4;
    if (c.stats !== undefined) c.stats++;
    if (G.stats && G.stats.inc) G.stats.inc('aircraftDowned', 1);
  },

  _reset(c) {
    c.burnt = false;
    c.hp = c.maxHp;
    c.downedBy = null;
    this._smoke(c, 0);
    if (c.model && c.model.setBurnt) c.model.setBurnt(false);
    else if (c.model && c.model.setDamage) c.model.setDamage('all', 0);
    if (c.kind === 'heli') {
      const C = this._cityCentre();
      c.x = C.x + rnd(-2500, 2500);
      c.z = C.z + rnd(-2500, 2500);
      c.y = this._ground(c.x, c.z) + 400;
      c.phase = 'cruise';
      c.vx = 0;
      c.vz = 0;
      c.wp = null;
    } else if (c.kind === 'plane') {
      c.phase = 'cruise';
      c.v = 52;
    } else this._away(c, rnd(60, 120));
  },

  // ------------------------------------------------------------------------------------------
  // simulation (fixed step)
  // ------------------------------------------------------------------------------------------

  fixedUpdate(dt0) {
    if (!this.enabled) return;
    const dt = dt0 * this.timeScale;
    for (const c of this.liners) this._simSched(c, dt);
    for (const c of this.ga) this._simSched(c, dt);
    for (const c of this.helis) this._simHeli(c, dt);
    for (const c of this.planes) this._simPlane(c, dt);
    for (const c of this.liners) this._hitSync(c);
    for (const c of this.ga) this._hitSync(c);
    for (const c of this.helis) this._hitSync(c);
    for (const c of this.planes) this._hitSync(c);
    // kinematic bodies follow the airliners on the ground
    for (const c of this.liners) {
      const near = c.y > -1e3 && (!c.leg || c.leg.ground) && camDist2(c.x, c.z) < BODY_R * BODY_R;
      if (near && !c.body) this._bodyOn(c);
      else if (!near && c.body) this._bodyOff(c);
      if (c.body) {
        _t.x = c.x;
        _t.y = c.y;
        _t.z = c.z;
        quatYPR(_q, c.yaw, c.pitch, c.roll);
        _r.x = _q.x;
        _r.y = _q.y;
        _r.z = _q.z;
        _r.w = _q.w;
        c.body.setNextKinematicTranslation(_t);
        c.body.setNextKinematicRotation(_r);
      }
    }
  },

  _simSched(c, dt) {
    const A = this.airport;
    if (!A) return;
    switch (c.phase) {
      case 'away':
        c.t -= dt;
        if (c.t <= 0 && !this.runway && !this._planArrival(c)) c.t = 20;
        return;
      case 'park':
        c.t -= dt;
        c.thr = 0;
        if (c.t <= 0) {
          if (c.vehicle && !this._fromVehicle(c)) {
            if (c.phase === 'park') c.t = 20;
            return;
          }
          if (!this._planDeparture(c)) c.t = 20;
        }
        return;
      case 'hold':
        c.thr = 0.15;
        if (!this.runway) this._planTakeoff(c);
        return;
      case 'wreck':
        c.t -= dt;
        if (c.t <= 0 && camDist2(c.x, c.z) > 500 * 500) this._reset(c);
        return;
      case 'falling':
        this._fall(c, dt);
        return;
      default:
        break;
    }
    const L = c.leg;
    if (!L) return;
    const s = c.s;
    const rem = Math.max(0, L.len - s);
    let vt = Math.min(L.vc, Math.sqrt(L.v0 * L.v0 + 2 * L.a * s), Math.sqrt(L.v1 * L.v1 + 2 * L.a * rem));
    if (vt < 0.7 && rem > 0.2) vt = 0.7;
    c.v = vt;
    c.thr = L.kind === 'takeoff' || L.kind === 'climb' ? 1 : L.kind === 'approach' ? 0.45 : L.kind === 'rollout' ? 0.6 : 0.25;
    c.s = s + vt * dt;
    this._pose(c, L);
    c.gear += clamp(L.gear - c.gear, -dt / 7, dt / 7);
    if (c.s >= L.len) {
      c.s = L.len;
      this._legDone(c, L);
    }
  },

  _pose(c, L) {
    const path = L.path;
    path.sample(c.s, _s);
    path.heading(c.s, L.ground ? 4 : 24, _h);
    c.x = _s.x;
    c.y = _s.y;
    c.z = _s.z;
    let yaw = _h.yaw;
    let pitch = _h.pitch;
    if (L.reverse) {
      yaw += Math.PI;
      pitch = -pitch;
    }
    const rem = L.len - c.s;
    let po = 0;
    if (L.kind === 'approach') po = 0.045 + (rem < 320 ? 0.065 * (1 - rem / 320) : 0);
    else if (L.kind === 'rollout') po = 0.11 * Math.max(0, 1 - c.s / 140);
    else if (L.kind === 'takeoff') po = rem < 170 ? 0.17 * (1 - rem / 170) : 0;
    else if (L.kind === 'climb') po = 0.1 * Math.max(0, 1 - c.s / 2500);
    let roll = 0;
    if (!L.ground) roll = clamp(Math.atan((c.v * c.v * path.curvature(c.s, 40)) / GRAV), -0.45, 0.45);
    c.yaw = yaw;
    c.pitch = L.ground ? po : pitch + po;
    c.roll += (roll - c.roll) * 0.05;
    if (L.ground && c.kind === 'liner') {
      // keep the main gear on the ground while the nose rotates
      c.y = _s.y + Math.max(0, Math.sin(po) * 2);
    }
  },

  _fall(c, dt) {
    c.vy = (c.vy || 0) - GRAV * dt;
    c.y += c.vy * dt;
    c.yaw += c.spin * dt;
    const fwd = c.kind === 'heli' ? 4 : Math.max(10, c.v * 0.7);
    c.x += Math.sin(c.yaw) * fwd * dt;
    c.z += Math.cos(c.yaw) * fwd * dt;
    c.pitch = Math.max(-0.7, c.pitch - dt * 0.2);
    const W = G.world;
    const gy = W.groundAt ? W.groundAt(c.x, c.z) : this._ground(c.x, c.z);
    const wl = W.waterLevelAt ? W.waterLevelAt(c.x, c.z) : -1e9;
    const floor = Math.max(Number.isFinite(gy) ? gy : 0, Number.isFinite(wl) ? wl : -1e9);
    if (c.y <= floor + 0.5) {
      c.y = floor;
      if (G.fx && G.fx.explosion) G.fx.explosion(c.pos.set(c.x, c.y + 1, c.z), 2.5);
      G.events.emit('explosion', { pos: { x: c.x, y: c.y + 1, z: c.z }, radius: 8, damage: 120, instigator: null, source: 'aircraft' });
      c.phase = 'wreck';
      c.t = 90;
      c.vy = 0;
    }
  },

  _simHeli(c, dt) {
    if (c.phase === 'falling') return this._fall(c, dt);
    if (c.phase === 'wreck') {
      c.t -= dt;
      if (c.t <= 0 && camDist2(c.x, c.z) > 600 * 600) this._reset(c);
      return;
    }
    const W = G.world;
    let tx;
    let tz;
    let vmax = 46;
    if (c.phase === 'orbit') {
      c.t -= dt;
      if (c.t <= 0) {
        c.phase = 'cruise';
        c.wp = null;
      }
      const r = 140;
      c.oa += (22 / r) * dt;
      tx = c.ox + Math.cos(c.oa) * r;
      tz = c.oz + Math.sin(c.oa) * r;
      vmax = Math.hypot(tx - c.x, tz - c.z) > 400 ? 50 : 24;
    } else {
      if (!c.wp || Math.hypot(c.wp.x - c.x, c.wp.z - c.z) < 80) c.wp = this._heliWaypoint(c);
      tx = c.wp.x;
      tz = c.wp.z;
      // police helicopter keeps clear while the police module chases the player
      if (c.modelId === 'police_heli' && G.player && ((G.police && G.police.level) || 0) >= 2) {
        tx = c.x + (c.x - G.player.pos.x);
        tz = c.z + (c.z - G.player.pos.z);
      }
    }
    const dx = tx - c.x;
    const dz = tz - c.z;
    const d = Math.hypot(dx, dz) || 1;
    const sp = Math.min(vmax, d * 0.35);
    const ax = clamp((dx / d) * sp - c.vx, -3 * dt, 3 * dt);
    const az = clamp((dz / d) * sp - c.vz, -3 * dt, 3 * dt);
    c.vx += ax;
    c.vz += az;
    c.x += c.vx * dt;
    c.z += c.vz * dt;
    const gy = Math.max(this._ground(c.x, c.z), this._ground(c.x + c.vx * 4, c.z + c.vz * 4));
    const ty = gy + (c.phase === 'orbit' ? 105 : c.alt);
    c.y += clamp((ty - c.y) * 0.4, -5, 6) * dt;
    const spd = Math.hypot(c.vx, c.vz);
    const fwdA = (ax * Math.sin(c.yaw) + az * Math.cos(c.yaw)) / Math.max(dt, 1e-3);
    let yr = 0;
    if (spd > 4 || c.phase === 'orbit') {
      const want = c.phase === 'orbit' && spd < 30 ? Math.atan2(c.ox - c.x, c.oz - c.z) : Math.atan2(c.vx, c.vz);
      const dy = wrap(want - c.yaw);
      yr = clamp(dy, -0.5 * dt, 0.5 * dt);
      c.yaw += yr;
    }
    c.pitch += (-clamp(spd * 0.0045 + fwdA * 0.03, -0.2, 0.28) - c.pitch) * Math.min(1, dt * 2);
    c.roll += (clamp((yr / Math.max(dt, 1e-3)) * spd * 0.03, -0.35, 0.35) - c.roll) * Math.min(1, dt * 2);
    c.v = spd;
    c.thr = 0.6;
    void W;
  },

  _heliWaypoint(c) {
    const W = G.world;
    const ds = W && W.districts ? W.districts.filter((d) => d.center && Math.hypot(d.center.x, d.center.z) < 3200) : [];
    const d = ds.length ? ds[(Math.random() * ds.length) | 0] : { center: this._cityCentre() };
    return { x: d.center.x + rnd(-500, 500), z: d.center.z + rnd(-500, 500) };
  },

  _simPlane(c, dt) {
    if (c.phase === 'falling') return this._fall(c, dt);
    if (c.phase === 'wreck') {
      c.t -= dt;
      if (c.t <= 0 && camDist2(c.x, c.z) > 600 * 600) this._reset(c);
      return;
    }
    const P = c.path;
    if (!P) return;
    c.s = P.norm(c.s + c.v * dt);
    P.sample(c.s, _s);
    P.heading(c.s, 30, _h);
    c.x = _s.x;
    c.y = _s.y;
    c.z = _s.z;
    c.yaw = _h.yaw;
    c.pitch = 0.04;
    const roll = clamp(Math.atan((c.v * c.v * P.curvature(c.s, 60)) / GRAV), -0.4, 0.4);
    c.roll += (roll - c.roll) * 0.03;
    c.thr = 0.7;
    c.gear = 0;
  },

  // ------------------------------------------------------------------------------------------
  // bodies (airliners on the ground near the player)
  // ------------------------------------------------------------------------------------------

  _bodyOn(c) {
    const P = G.physics;
    if (!P || !P.RAPIER || c.body) return;
    const R = P.RAPIER;
    const box = (x, y, z, hx, hy, hz) => R.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z);
    const L = LINER;
    const descs = [box(0, L.CY, 0, L.R * 0.92, L.R * 0.92, 17.2)];
    for (const side of [1, -1]) {
      descs.push(box(side * 5.2, L.WING_Y + 0.3, L.WING_Z - 1.0, 3.8, 0.28, 3.6));
      descs.push(box(side * 12.6, L.WING_Y + 0.85, L.WING_Z - 5.0, 4.2, 0.2, 1.8));
      descs.push(box(side * 5.6, L.WING_Y - 0.95, L.WING_Z + 2.0, 0.9, 0.9, 2.3));
      descs.push(box(side * 3.6, L.CY + 0.95, -16.4, 2.9, 0.12, 1.4));
    }
    descs.push(box(0, L.CY + 4.6, -16.6, 0.2, 3.6, 1.8));
    const air = this;
    const ent = {
      type: 'structure',
      kind: 'aircraft',
      name: 'ムゲン航空 旅客機',
      material: 'metal',
      pos: c.pos,
      radius: 20,
      alive: true,
      dynamic: true,
      craft: c,
      get health() {
        return c.hp;
      },
      maxHealth: c.maxHp,
      takeDamage(amount, info) {
        return air.damage(c, amount, info);
      },
    };
    this._hitOff(c);
    c.ent = ent;
    if (G.entities) G.entities.add(ent);
    quatYPR(_q, c.yaw, c.pitch, c.roll);
    c.body = P.addBody({ type: 'kinematic', pos: { x: c.x, y: c.y, z: c.z }, rot: { x: _q.x, y: _q.y, z: _q.z, w: _q.w }, colliders: descs, groups: 'STATIC', entity: ent });
    ent.body = c.body;
  },

  _bodyOff(c) {
    if (c.body && G.physics) G.physics.remove(c.body);
    c.body = null;
    if (c.ent && G.entities) G.entities.remove(c.ent);
    c.ent = null;
  },

  // ------------------------------------------------------------------------------------------
  // visuals (per frame)
  // ------------------------------------------------------------------------------------------

  update(dt) {
    if (!this.enabled) return;
    if (this._pop) {
      this._pop = false;
      this._populate();
    }
    for (const c of this.liners) this._show(c, dt);
    for (const c of this.ga) this._show(c, dt);
    for (const c of this.helis) this._show(c, dt);
    for (const c of this.planes) this._show(c, dt);
    this._padHeli();
  },

  _show(c, dt) {
    const m = c.model;
    if (!m) return;
    c.pos.set(c.x, c.y, c.z);
    const exists = c.y > -1e3 && !c.hidden;
    // damage smoke trails the craft; a wreck smoulders for a while
    const lvl = !exists || c.vehicle ? 0 : c.burnt ? (c.phase === 'falling' || c.t > 55 ? 2 : 0) : c.hp < c.maxHp * 0.3 ? 2 : c.hp < c.maxHp * 0.6 ? 1 : 0;
    if (lvl !== c.smokeLvl || (lvl && c.smoke && c.smoke.alive === false)) this._smoke(c, lvl);
    if (c.smoke && c.smoke.pos) {
      // from the engine: behind the rotor mast / at the tail
      const back = c.kind === 'heli' ? 1.2 : c.kind === 'liner' ? 6 : 1.5;
      c.smoke.pos.set(c.x - Math.sin(c.yaw) * back, c.y + (c.kind === 'liner' ? 3.5 : 2.1), c.z - Math.cos(c.yaw) * back);
    }
    const d2 = exists ? camDist2(c.x, c.z) : Infinity;
    const vis = exists && d2 < MODEL_R * MODEL_R;
    const g = m.group;
    g.visible = vis;
    if (vis) {
      g.position.set(c.x, c.y - (m._minY || 0), c.z);
      setYPR(g, c.yaw, c.pitch, c.roll);
      if (c.kind === 'liner') m.setGear(c.gear);
      else {
        if (m.setGear) m.setGear(c.gear);
        if (m.setSpin) {
          const rate = c.burnt ? 0 : c.kind === 'heli' ? 42 : c.phase === 'park' ? 0 : 30 + c.thr * 40;
          if (rate !== c._spin) {
            c._spin = rate;
            m.setSpin('all', rate || null);
          }
        }
        if (m.setLights) {
          const night = G.materials && G.materials.uniforms && G.materials.uniforms.uNight ? G.materials.uniforms.uNight.value > 0.4 : false;
          const code = (c.burnt ? 0 : 1) + (c.landing ? 2 : 0) + (night ? 4 : 0) + (c.phase === 'park' ? 8 : 0);
          if (code !== c._lc) {
            c._lc = code;
            const on = !c.burnt && c.phase !== 'park';
            m.setLights({ nav: on, beacon: on, strobe: on, head: on && (c.landing || (night && c.kind === 'heli')), tail: on });
          }
        }
      }
      g.updateMatrixWorld(true);
    }
    // navigation lights (far visibility)
    if (!exists || c.burnt || c.phase === 'park') {
      navHide(c);
    } else {
      const n = navSet(c);
      if (c.kind === 'liner') {
        const LL = LINER_LIGHTS;
        this._navAt(c, n.L, LL.wingL);
        this._navAt(c, n.R, LL.wingR);
        this._navAt(c, n.T, LL.tail);
        this._navAt(c, n.B, LL.beaconTop);
        this._navAt(c, n.S1, LL.wingL);
        this._navAt(c, n.S2, LL.wingR);
        if (c.landing) this._navAt(c, n.LL, LL.landing);
        else NavLights.set(n.LL, 0, -1e5, 0);
      } else {
        const sx = m._span || 5;
        const ty = (m._topY || 3) - (m._minY || 0);
        _NAV[0] = sx;
        _NAV[1] = ty * 0.45;
        _NAV[2] = 0;
        this._navAt(c, n.L, _NAV);
        _NAV[0] = -sx;
        this._navAt(c, n.R, _NAV);
        _NAV[0] = 0;
        _NAV[2] = m._tailZ || -4;
        this._navAt(c, n.T, _NAV);
        _NAV[1] = ty;
        _NAV[2] = 0;
        this._navAt(c, n.B, _NAV);
        if (n.S1 >= 0) {
          _NAV[0] = sx;
          _NAV[1] = ty * 0.45;
          this._navAt(c, n.S1, _NAV);
          _NAV[0] = -sx;
          this._navAt(c, n.S2, _NAV);
        }
        if (n.LL >= 0) {
          if (c.landing) {
            _NAV[0] = 0;
            _NAV[1] = ty * 0.3;
            _NAV[2] = 3;
            this._navAt(c, n.LL, _NAV);
          } else NavLights.set(n.LL, 0, -1e5, 0);
        }
      }
    }
    // engine sound
    const hear = exists && !c.burnt && d2 < AUDIO_R * AUDIO_R && c.phase !== 'park' && G.audio && G.audio.engine;
    if (hear) {
      if (!c.audio) c.audio = G.audio.engine(c.kind === 'liner' || c.modelId === 'jet' ? 'jet' : c.kind === 'heli' ? 'heli' : 'prop');
      if (c.audio) {
        if (c.audio.setPos) c.audio.setPos(c.pos);
        if (c.audio.update) c.audio.update({ rpm: 0.25 + c.thr * 0.75, rpmAbs: 1500 + c.thr * 5000, load: c.thr, speed: c.v, gear: 1, throttle: c.thr });
      }
    } else if (c.audio) {
      c.audio.stop();
      c.audio = null;
    }
    void dt;
  },

  _navAt(c, id, a) {
    if (id < 0) return;
    _v.set(a[0], a[1], a[2]);
    quatYPR(_q, c.yaw, c.pitch, c.roll);
    _v.applyQuaternion(_q);
    NavLights.set(id, c.x + _v.x, c.y + _v.y, c.z + _v.z);
  },

  /** a helicopter waiting on the airport heliport while the player is near */
  _padHeli() {
    const A = this.airport;
    if (!A || !A.pad || !G.vehicles || !G.vehicles.spawn) return;
    const pad = A.pad;
    const d2 = camDist2(pad.x, pad.z);
    if (this.padHeli) {
      if (d2 > 900 * 900) this.padHeli = null; // forget it; the vehicle pool evicts it
      return;
    }
    if (d2 > 360 * 360 || d2 < 90 * 90 || this._padCool > (G.time ? G.time.now : 0)) return;
    this._padCool = (G.time ? G.time.now : 0) + 30;
    const list = G.vehicles.list || [];
    if (list.some((v) => Math.hypot(v.pos.x - pad.x, v.pos.z - pad.z) < 14)) return;
    try {
      this.padHeli = G.vehicles.spawn('helicopter', { pos: { x: pad.x, z: pad.z }, yaw: pad.yaw || 0, parked: true });
    } catch (err) {
      reportError(err, 'transit', 'pad heli');
    }
  },

  clear() {
    for (const list of [this.liners, this.ga, this.helis, this.planes]) {
      for (const c of list) {
        if (c.vehicle && G.vehicles && G.vehicles.despawn && !c.vehicle.driver) {
          try {
            G.vehicles.despawn(c.vehicle);
          } catch (_) {
            /* already gone */
          }
        }
        c.vehicle = null;
        this._freeCraft(c);
      }
      list.length = 0;
    }
    if (this.airport) {
      for (const s of this.airport.stands) s.busy = null;
      for (const s of this.airport.gaSpots) {
        s.busy = null;
        s.vehicle = null;
      }
    }
    this.runway = null;
    this.padHeli = null;
    disposeAirlinerKit();
    this._pop = this.enabled; // repopulated on the next update while enabled
  },

  stats() {
    const st = (c) => c.phase + (c.leg ? ':' + c.leg.kind + ':' + Math.round(c.s) + '/' + Math.round(c.leg.len) : '');
    return {
      enabled: this.enabled,
      airport: !!this.airport,
      liners: this.liners.map(st),
      ga: this.ga.map(st),
      helis: this.helis.map((c) => c.modelId + ':' + c.phase),
      planes: this.planes.length,
      hitBodies: this.liners.concat(this.ga, this.helis, this.planes).reduce((n, c) => n + (c.hit ? 1 : 0), 0),
      runway: this.runway ? this.runway.kind : null,
    };
  },
};

const _NAV = [0, 0, 0];

export default Air;
