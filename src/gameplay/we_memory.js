// MUGEN CITY — world events: district memory (module `missions`, stage 2).
//
// Per district: `heat` 0..1 (rampages, the player's crimes and killings) and `hero` 0..1 (rescues,
// stopped criminals, heroic NPC scenes). Both decay slowly (~25 min of play from 1 to 0).
//   heat ≥ 0.35  boarded-up windows next to shop doors near the player, wary pedestrians
//                (G.npcs.reputationAdd), news / radio mentions
//   heat ≥ 0.5   a police post: a parked cruiser with two officers on watch near the player
//   hero ≥ 0.3   pedestrians cheer when the player walks by; shops may read discountAt(pos)
// Wrecks the player leaves behind are remembered (≤ 12) and come back as burnt-out shells with a
// scorch mark when the player returns to the spot (until two in-game days have passed).

import * as THREE from 'three';
import { G } from '../core/game.js';
import { safe, districtAt, groundY, colored, merge, mat, pick, news, actRoot } from './act_util.js';

const SHOPS = { convenience_store: 1, restaurant: 1, clothing_shop: 1, bar: 1, pawn_shop: 1, barber: 1, gun_shop: 1, bank: 1, arcade: 1, gym: 1, paint_shop: 1 };
const mem = {}; // id → {heat, hero}
let wrecks = []; // {x, z, yaw, day}
const R = { boardsFor: null, boardsAt: { x: 1e9, z: 1e9 }, planks: null, posts: [], postFor: null, shells: [], cheerT: 0, tick: 0, lastId: null };

function day() {
  return (G.time && G.time.day) || 1;
}

function rec(id) {
  if (!id) return null;
  return mem[id] || (mem[id] = { heat: 0, hero: 0 });
}

function idAt(pos) {
  if (!pos) return null;
  if (typeof pos === 'string') return pos;
  const d = districtAt(pos.x, pos.z);
  return d ? d.id : null;
}

// ---- boarded windows (one instanced mesh, ≤ 48 planks) ----------------------------------------------------------
const MAXP = 48;
const _o = new THREE.Object3D();
function planks() {
  if (R.planks) return R.planks;
  const geo = new THREE.BoxGeometry(1.7, 0.2, 0.05);
  const m = new THREE.MeshStandardMaterial({ color: 0x9c7a52, roughness: 0.95 });
  const im = new THREE.InstancedMesh(geo, m, MAXP);
  im.count = 0;
  im.frustumCulled = false;
  im.castShadow = false;
  actRoot().add(im);
  R.planks = im;
  return im;
}

function board(px, pz, dist) {
  const L = G.landmarks;
  const W = G.world;
  const im = planks();
  let n = 0;
  if (L && L.spots && W && W.pois) {
    for (const p of W.pois) {
      if (!SHOPS[p.type] || Math.hypot(p.x - px, p.z - pz) > 170) continue;
      const d = districtAt(p.x, p.z);
      if (!d || d.id !== dist) continue;
      const sp = safe(() => L.spots(p), 'spots');
      const door = sp && sp.door;
      if (!door) continue;
      const yaw = Number.isFinite(door.yaw) ? door.yaw : p.yaw || 0;
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const rx = Math.cos(yaw);
      const rz = -Math.sin(yaw);
      const y0 = Number.isFinite(door.y) ? door.y : groundY(door.x, door.z);
      for (const side of [-1.9, 1.9]) {
        for (const tilt of [0.5, -0.5]) {
          if (n >= MAXP) break;
          _o.position.set(door.x + rx * side - fx * 0.35, y0 + 1.45, door.z + rz * side - fz * 0.35);
          _o.rotation.set(0, yaw, tilt);
          _o.updateMatrix();
          im.setMatrixAt(n++, _o.matrix);
        }
      }
      if (n >= MAXP) break;
    }
  }
  im.count = n;
  im.instanceMatrix.needsUpdate = true;
  im.visible = n > 0;
  R.boardsFor = dist;
  R.boardsAt = { x: px, z: pz };
}

function unboard() {
  if (R.planks) {
    R.planks.count = 0;
    R.planks.visible = false;
  }
  R.boardsFor = null;
}

// ---- police post ----------------------------------------------------------------------------------------------
function post(px, pz, dist) {
  const Rd = G.roads;
  if (!Rd || !Rd.randomLaneNear || !G.vehicles || !G.vehicles.spawn) return;
  const q = safe(() => Rd.randomLaneNear(px, pz, 50, 110), 'lane');
  if (!q) return;
  const x = q.x;
  const z = q.z;
  const yaw = Number.isFinite(q.yaw) ? q.yaw : 0;
  const v = safe(() => G.vehicles.spawn('police', { pos: { x: x + Math.cos(yaw) * 3, y: groundY(x, z) + 0.5, z: z - Math.sin(yaw) * 3 }, yaw, persistent: true }), 'postCar');
  if (!v) return;
  if (v.setLights) safe(() => v.setLights('on'), 'lights');
  if (v.siren) safe(() => v.siren(false), 'siren');
  R.posts.push({ v });
  for (let i = 0; i < 2; i++) {
    const ox = x + Math.cos(yaw) * 5 + Math.sin(yaw) * (i ? 2 : -2);
    const oz = z - Math.sin(yaw) * 5 + Math.cos(yaw) * (i ? 2 : -2);
    const o = G.police && G.police.spawnOfficer ? safe(() => G.police.spawnOfficer('officer', { pos: { x: ox, y: NaN, z: oz }, yaw: yaw + Math.PI / 2, guard: true }), 'officer') : null;
    if (o) R.posts.push({ n: o });
  }
  R.postFor = dist;
}

function unpost() {
  for (const p of R.posts) {
    if (p.v && G.vehicles && G.vehicles.despawn && !(G.player && G.player.vehicle === p.v)) safe(() => G.vehicles.despawn(p.v), 'postV');
    else if (p.v) p.v.persistent = false;
    if (p.n && G.npcs && G.npcs.despawn) safe(() => G.npcs.despawn(p.n), 'postN');
  }
  R.posts.length = 0;
  R.postFor = null;
}

// ---- burnt-out shells --------------------------------------------------------------------------------------------
let shellGeo = null;
let shellMat = null;
function shellMesh() {
  if (!shellGeo) {
    const parts = [
      colored(new THREE.BoxGeometry(4.2, 0.8, 1.8), 0x1d1a18, mat(0, 0.75, 0)),
      colored(new THREE.BoxGeometry(2.2, 0.62, 1.62), 0x141210, mat(-0.2, 1.42, 0)),
      colored(new THREE.BoxGeometry(0.9, 0.06, 1.7), 0x3a2a20, mat(1.5, 1.17, 0, 0, 0, 0.15)),
    ];
    for (const [x, z] of [[1.35, 0.86], [1.35, -0.86], [-1.35, 0.86], [-1.35, -0.86]]) parts.push(colored(new THREE.CylinderGeometry(0.34, 0.34, 0.22, 10), 0x2a2622, mat(x, 0.34, z, Math.PI / 2, 0, 0)));
    shellGeo = merge(parts);
    shellMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0.1 });
  }
  const m = new THREE.Mesh(shellGeo, shellMat);
  m.castShadow = true;
  return m;
}

function shells(px, pz) {
  // remove far ones
  for (let i = R.shells.length - 1; i >= 0; i--) {
    const s = R.shells[i];
    if (Math.hypot(s.w.x - px, s.w.z - pz) > 260) {
      if (s.mesh.parent) s.mesh.parent.remove(s.mesh);
      R.shells.splice(i, 1);
    }
  }
  const today = day();
  wrecks = wrecks.filter((w) => today - w.day <= 2);
  for (const w of wrecks) {
    if (R.shells.length >= 4) break;
    if (R.shells.some((s) => s.w === w)) continue;
    const dd = Math.hypot(w.x - px, w.z - pz);
    if (dd > 150 || dd < 60) continue;
    // the real wreck may still be there (towing takes a while)
    let live = false;
    if (G.vehicles && G.vehicles.list) for (const v of G.vehicles.list) if (v.wrecked && Math.hypot(v.pos.x - w.x, v.pos.z - w.z) < 6) live = true;
    if (live) continue;
    const mesh = shellMesh();
    mesh.position.set(w.x, groundY(w.x, w.z), w.z);
    mesh.rotation.y = w.yaw;
    actRoot().add(mesh);
    if (G.decals && G.decals.add) safe(() => G.decals.add('scorch', { x: w.x, y: mesh.position.y, z: w.z }, { x: 0, y: 1, z: 0 }, 5.5, { life: 600 }), 'scorch');
    R.shells.push({ w, mesh });
  }
}

// ---- public -------------------------------------------------------------------------------------------------------
export const memory = {
  /** reactions on (off in test mode until a test sets it) */
  enabled: true,
  get(id) {
    return id ? mem[id] || { heat: 0, hero: 0 } : { heat: 0, hero: 0 };
  },
  at(pos) {
    return this.get(idAt(pos));
  },
  heat(pos) {
    return this.at(pos).heat;
  },
  hero(pos) {
    return this.at(pos).hero;
  },
  /** discountAt(pos) → 0..0.15: shops in a district that loves the player may knock this off */
  discountAt(pos) {
    return Math.round(this.at(pos).hero * 0.15 * 100) / 100;
  },
  addHeat(pos, v, reason) {
    const id = idAt(pos);
    const r = rec(id);
    if (!r) return 0;
    const before = r.heat;
    r.heat = Math.max(0, Math.min(1, r.heat + v));
    r.hero = Math.max(0, r.hero - v * 0.5);
    if (G.npcs && G.npcs.reputationAdd && v > 0) safe(() => G.npcs.reputationAdd(id, -v * 0.4, reason || 'chaos'), 'rep');
    if (before < 0.35 && r.heat >= 0.35) {
      const d = G.world.districts ? G.world.districts.find((x) => x.id === id) : null;
      news('district_fear', (d ? d.name : 'この地区') + 'で暴力事件が続発、商店は窓を板で覆い警察が警戒強化', 'crime');
    }
    G.events.emit('district:memory', { district: id, heat: r.heat, hero: r.hero, reason: reason || 'heat' });
    R.tick = 0;
    return r.heat;
  },
  addHero(pos, v, reason) {
    const id = idAt(pos);
    const r = rec(id);
    if (!r) return 0;
    const before = r.hero;
    r.hero = Math.max(0, Math.min(1, r.hero + v));
    r.heat = Math.max(0, r.heat - v * 0.4);
    if (G.npcs && G.npcs.reputationAdd && v > 0) safe(() => G.npcs.reputationAdd(id, v * 0.5, reason || 'hero'), 'rep');
    if (before < 0.3 && r.hero >= 0.3) {
      const d = G.world.districts ? G.world.districts.find((x) => x.id === id) : null;
      news('district_hero', (d ? d.name : '街') + 'に謎のヒーロー? 住民「お礼がしたい」商店街は割引で歓迎', 'general');
    }
    G.events.emit('district:memory', { district: id, heat: r.heat, hero: r.hero, reason: reason || 'hero' });
    return r.hero;
  },
  addWreck(x, z, yaw) {
    if (wrecks.some((w) => Math.hypot(w.x - x, w.z - z) < 8)) return;
    wrecks.push({ x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, yaw: Math.round((yaw || 0) * 100) / 100, day: day() });
    if (wrecks.length > 12) wrecks.shift();
  },
  get wrecks() {
    return wrecks;
  },
  get posts() {
    return R.posts.length;
  },
  get boarded() {
    return R.planks ? R.planks.count : 0;
  },
  get shells() {
    return R.shells.length;
  },

  init() {
    if (G.news && G.news.addKind) {
      G.news.addKind('district_fear', 'crime', ['暴力事件が続く地区で警察が警戒強化']);
      G.news.addKind('district_hero', 'general', ['街のヒーローに感謝の声']);
    }
    // test mode: off unless a test switches it on (other modules' scripted crimes / wrecks must not
    // spawn police posts, boards or burnt shells into their scene counts)
    if (G.flags && G.flags.test) this.enabled = false;
    G.events.on('activity:rampage', (e) => {
      if (!e || !this.enabled) return;
      this.addHeat(e.pos || e.district, 0.42 + Math.min(0.2, (e.kills || 0) * 0.01), 'rampage');
    });
    G.events.on('crime', (e) => {
      if (!this.enabled || !e || !e.pos || !G.player || e.instigator !== G.player) return;
      this.addHeat(e.pos, Math.min(0.08, 0.012 * (e.severity || 1)), e.type || 'crime');
    });
    G.events.on('npc:heroic', (e) => {
      if (this.enabled && e && e.pos) this.addHero(e.pos, 0.12, e.kind || 'heroic');
    });
    G.events.on('vehicle:destroyed', (e) => {
      const v = e && e.vehicle;
      const P = G.player;
      if (!this.enabled || !v || !v.pos || !P || !P.pos || Math.hypot(v.pos.x - P.pos.x, v.pos.z - P.pos.z) > 220) return;
      if (v.def && /boat|heli|plane|ufo/.test(v.def.class || '')) return;
      if (G.world && G.world.isWater && G.world.isWater(v.pos.x, v.pos.z)) return;
      this.addWreck(v.pos.x, v.pos.z, v.yaw);
    });
  },

  tick(dt) {
    if (!this.enabled) {
      if (R.boardsFor) unboard();
      if (R.postFor) unpost();
      return;
    }
    // decay
    for (const id in mem) {
      const r = mem[id];
      r.heat = Math.max(0, r.heat - dt / 1500);
      r.hero = Math.max(0, r.hero - dt / 2400);
    }
    R.tick -= dt;
    R.cheerT -= dt;
    if (R.tick > 0) return;
    R.tick = 2;
    const P = G.player;
    if (!P || !P.pos) return;
    const id = idAt(P.pos);
    const r = this.get(id);
    const busy = !!(G.missions && G.missions.active);
    if (r.heat >= 0.35 && id) {
      if (R.boardsFor !== id || Math.hypot(P.pos.x - R.boardsAt.x, P.pos.z - R.boardsAt.z) > 70) board(P.pos.x, P.pos.z, id);
    } else if (R.boardsFor) unboard();
    if (r.heat >= 0.5 && id && !busy) {
      if (R.postFor !== id) {
        unpost();
        post(P.pos.x, P.pos.z, id);
      } else if (R.posts.length && R.posts[0].v && Math.hypot(R.posts[0].v.pos.x - P.pos.x, R.posts[0].v.pos.z - P.pos.z) > 320) unpost();
    } else if (R.postFor) unpost();
    if (r.hero >= 0.3 && !P.vehicle && R.cheerT <= 0 && G.npcs && G.npcs.list) {
      for (const n of G.npcs.list) {
        if (!n.alive || n.persistent || n.vehicle || Math.hypot(n.pos.x - P.pos.x, n.pos.z - P.pos.z) > 9) continue;
        if (n.say) safe(() => n.say(pick(['あっ、ヒーローだ!', 'この前はありがとう!', 'いつも街を守ってくれて!']), { duration: 2.2 }), 'cheer');
        if (n.character && n.character.playOneShot) safe(() => n.character.playOneShot('cheer'), 'cheerAnim');
        R.cheerT = 22;
        break;
      }
    }
    shells(P.pos.x, P.pos.z);
  },

  stats() {
    let hot = 0;
    for (const id in mem) if (mem[id].heat >= 0.35) hot++;
    return { districts: Object.keys(mem).length, hot, wrecks: wrecks.length, posts: R.posts.length, boarded: this.boarded, shells: R.shells.length };
  },

  save() {
    const m = {};
    for (const id in mem) if (mem[id].heat > 0.01 || mem[id].hero > 0.01) m[id] = [Math.round(mem[id].heat * 100) / 100, Math.round(mem[id].hero * 100) / 100];
    return { m, w: wrecks.slice() };
  },
  load(d) {
    this.reset();
    if (!d || typeof d !== 'object') return;
    if (d.m) for (const id in d.m) if (Array.isArray(d.m[id])) mem[id] = { heat: +d.m[id][0] || 0, hero: +d.m[id][1] || 0 };
    if (Array.isArray(d.w)) wrecks = d.w.filter((w) => w && Number.isFinite(w.x) && Number.isFinite(w.z)).slice(-12);
  },
  reset() {
    for (const id in mem) delete mem[id];
    wrecks = [];
    unboard();
    unpost();
    for (const s of R.shells) if (s.mesh.parent) s.mesh.parent.remove(s.mesh);
    R.shells.length = 0;
    R.tick = 0;
  },
};
