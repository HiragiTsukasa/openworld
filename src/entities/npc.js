// MUGEN CITY — pedestrians (G.npcs, ARCHITECTURE §13 / §15).
//
// Files: npc.js (system: population, API, events, update loops), npc_agent.js (the Npc entity:
// body, locomotion on the sidewalk graph, crossings, ragdoll, vehicles), npc_brain.js
// (activities, stimulus reactions, witnesses, fights, followers, loot), npc_talk.js
// (interactions / dialogs), npc_lines.js (line bank), npc_props.js (hand props),
// npc_shared.js (constants / state). API notes: docs/api/npc.md.
//
// Population: ambient pedestrians spawn out of view on sidewalks (or open ground for beach /
// hiking / farm archetypes) in a ring around the player biased ahead of travel, sized by
// quality (npcCap) × setDensity × district density × time of day × weather × recent violence,
// and despawn when far / hidden. Archetypes by district type, wealth, hour, biome and nearby
// landmarks. Near NPCs tick at 60 Hz with staggered 4 Hz decisions; far ones every 4th tick.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { C, S, T, d2, rnd, chance, clamp, groundY, weighted, culprit } from './npc_shared.js';
import { Npc } from './npc_agent.js';
import * as B from './npc_brain.js';
import { LINES, pickLine } from './npc_lines.js';
import { tickTimers, hirePrice, orderFollowers } from './npc_talk.js';
import { reputation, reputationAdd, repLabel, reputationTable, attackerOfPlayer, socialInit, socialTick, queueStats } from './npc_social.js';
import { startScene, scenesTick, scenesClear, scenesList, scenesStats, sceneState, SCENE_DEFS } from './npc_scenes.js';

const list = S.list;

// ---------------------------------------------------------------------------------------------
// archetypes
// ---------------------------------------------------------------------------------------------

/**
 * ARCHETYPES[id] = {name (JP), presets, walk [min,max] m/s, run, group (chance of a group),
 * traits {brave, aggr, curious, lawful, drunk}, weapon, faction, free (open-ground walker),
 * wealth, health, armor, outfit}
 */
export const ARCHETYPES = {
  civilian: { name: '通行人', presets: null, walk: [1.2, 1.5], group: 0.22, wealth: 0.4 },
  office: { name: '会社員', presets: ['business_m', 'business_f', 'business_m'], walk: [1.45, 1.7], group: 0.2, wealth: 0.65, traits: { lawful: 0.8, curious: 0.35 } },
  nightlife: { name: '若者', presets: ['night', 'night', 'civilian_f', 'civilian_m', 'festival'], walk: [1.05, 1.3], group: 0.6, wealth: 0.45, traits: { curious: 0.75, lawful: 0.4 } },
  drunk: { name: '酔っぱらい', presets: ['business_m', 'business_m', 'civilian_m'], walk: [0.8, 1.05], run: 3.2, group: 0.35, wealth: 0.5, traits: { drunk: 1, brave: 0.75, aggr: 0.5, lawful: 0.3 } },
  student: { name: '学生', presets: ['student_m', 'student_f'], walk: [1.3, 1.6], group: 0.5, wealth: 0.2, traits: { curious: 0.85, lawful: 0.5 } },
  elderly: { name: 'お年寄り', presets: ['civilian_old'], walk: [0.75, 1.0], run: 2.6, group: 0.2, wealth: 0.5, traits: { brave: 0.3, lawful: 0.85, curious: 0.6 } },
  jogger: { name: 'ランナー', presets: ['jogger'], walk: [2.6, 3.2], run: 5, group: 0.08, wealth: 0.4 },
  tourist: { name: '観光客', presets: ['tourist'], walk: [1.0, 1.3], group: 0.55, wealth: 0.6, traits: { curious: 0.9, lawful: 0.6 } },
  hiker: { name: 'ハイカー', presets: ['tourist'], outfit: { bag: { type: 'backpack' }, hat: { type: 'bucket' }, shoes: { type: 'boots' } }, walk: [1.1, 1.35], group: 0.4, free: true, wealth: 0.5 },
  beach: { name: '海水浴客', presets: ['beachgoer'], walk: [0.9, 1.2], group: 0.5, free: true, wealth: 0.45, traits: { curious: 0.6 } },
  worker: { name: '作業員', presets: ['worker'], walk: [1.2, 1.45], group: 0.3, wealth: 0.35, traits: { brave: 0.65 } },
  farmer: { name: '農家', presets: ['farmer'], walk: [0.9, 1.15], group: 0.1, free: true, wealth: 0.3, traits: { lawful: 0.7 } },
  gang: { name: 'チンピラ', presets: ['gang_a'], walk: [1.0, 1.3], group: 0.75, wealth: 0.5, weapon: { pistol: 0.35, bat: 0.3, none: 0.35 }, traits: { aggr: 0.85, brave: 0.85, lawful: 0.05, curious: 0.5 }, health: 120 },
  guard: {
    name: '警備員', presets: ['worker'], walk: [1.0, 1.2], group: 0, wealth: 0.4, weapon: 'bat', traits: { brave: 0.8, lawful: 0.95, aggr: 0.35 }, health: 130, armor: 0.2,
    outfit: { top: { type: 'police', color: 0x39435a }, hat: { type: 'police_cap', color: 0x2a3142 }, bottom: { type: 'slacks', color: 0x2a3142 } },
  },
  police: { name: '警察官', presets: ['police'], faction: 'police', walk: [1.1, 1.3], group: 0.5, wealth: 0.4, weapon: 'pistol', traits: { brave: 0.9, lawful: 1, aggr: 0.4 }, health: 140, armor: 0.3 },
  rich: { name: 'セレブ', presets: ['civilian_rich'], walk: [1.1, 1.3], group: 0.3, wealth: 1, traits: { brave: 0.3, lawful: 0.7 } },
};

function archetypeOfPreset(p) {
  if (!p) return 'civilian';
  if (/^business/.test(p)) return 'office';
  if (p === 'night' || p === 'festival') return 'nightlife';
  if (/^student/.test(p)) return 'student';
  if (p === 'civilian_old') return 'elderly';
  if (p === 'jogger') return 'jogger';
  if (p === 'tourist') return 'tourist';
  if (p === 'beachgoer') return 'beach';
  if (p === 'worker') return 'worker';
  if (p === 'farmer') return 'farmer';
  if (/^gang_/.test(p)) return 'gang';
  if (p === 'police' || p === 'swat' || p === 'soldier') return 'police';
  if (p === 'civilian_rich') return 'rich';
  return 'civilian';
}

function factionOfPreset(p) {
  if (/^(police|swat)/.test(p)) return 'police';
  if (p === 'soldier') return 'army';
  if (p === 'medic') return 'medic';
  if (p === 'firefighter') return 'fire';
  if (/^gang_/.test(p)) return p;
  return 'civilian';
}

/** seeded 0..1 */
function srand(seed, k) {
  let x = (seed ^ Math.imul(k + 1, 0x9e3779b1)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

function makeTraits(seed, base, over) {
  const t = {
    brave: srand(seed, 1),
    aggr: srand(seed, 2) * 0.75,
    curious: srand(seed, 3),
    lawful: 0.3 + srand(seed, 4) * 0.7,
    drunk: 0,
  };
  if (base) for (const k in base) t[k] = clamp(base[k] + (srand(seed, 10 + k.length) - 0.5) * 0.3, 0, 1);
  if (base && base.drunk) t.drunk = base.drunk;
  if (over) for (const k in over) if (Number.isFinite(over[k])) t[k] = clamp(over[k], 0, 1);
  return t;
}

function makeLook(o) {
  const seed = o.seed !== undefined ? o.seed >>> 0 : (S.nextSeed = (Math.imul(S.nextSeed, 1664525) + 1013904223) >>> 0);
  o.seed = seed;
  let arch = o.archetype && ARCHETYPES[o.archetype] ? o.archetype : null;
  if (!arch) arch = o.preset ? archetypeOfPreset(o.preset) : 'civilian';
  const A = ARCHETYPES[arch];
  let preset = o.preset;
  if (!preset) {
    if (A.presets) preset = A.presets[seed % A.presets.length];
    else {
      const P = G.player;
      const ch = G.characters;
      const x = o.pos ? o.pos.x : P ? P.pos.x : 0;
      const z = o.pos ? o.pos.z : P ? P.pos.z : 0;
      try {
        const W = G.world;
        const district = W && W.districtAt ? W.districtAt(x, z) : null;
        preset = ch && ch.presetFor ? ch.presetFor({ district, wealth: district ? district.wealth : 0.5, hour: G.time.hour, biome: W && W.biomeAt ? W.biomeAt(x, z) : '' }, seed) : 'civilian';
      } catch (_) {
        preset = 'civilian';
      }
    }
  }
  if (arch === 'gang' && o.faction === 'gang_b' && !o.preset) preset = 'gang_b';
  const faction = o.faction || A.faction || factionOfPreset(preset);
  let weapon = null;
  if (A.weapon) {
    if (typeof A.weapon === 'string') weapon = A.weapon;
    else {
      const r = srand(seed, 31);
      let acc = 0;
      for (const k in A.weapon) {
        acc += A.weapon[k];
        if (r <= acc) {
          weapon = k === 'none' ? null : k;
          break;
        }
      }
    }
  }
  if (faction === 'police' && !weapon) weapon = 'pistol';
  const char = { preset, seed };
  if (o.appearance) Object.assign(char, o.appearance);
  if (A.outfit || o.outfit) char.outfit = Object.assign({}, A.outfit || null, o.outfit || null);
  const w = A.walk || [1.2, 1.5];
  return {
    preset,
    archetype: arch,
    faction,
    traits: makeTraits(seed, A.traits, o.traits),
    char,
    walk: o.walkSpeed > 0 ? o.walkSpeed : w[0] + (w[1] - w[0]) * srand(seed, 21),
    run: A.run || C.RUN + srand(seed, 22) * 0.8,
    name: A.name,
    weapon,
    health: A.health,
    armor: A.armor,
    wealth: A.wealth,
  };
}

// ---------------------------------------------------------------------------------------------
// population model
// ---------------------------------------------------------------------------------------------

const LANDMARK_TYPES = ['shrine', 'temple', 'ferris_wheel', 'viewpoint', 'observatory', 'lighthouse', 'stadium', 'pier'];
const ctxCache = { t: -99, x: 0, z: 0, district: null, biome: '', landmark: false, density: 0 };

function areaContext(x, z) {
  const c = ctxCache;
  const now = G.time.game;
  if (now - c.t < 2 && d2(x, z, c.x, c.z) < 40 * 40) return c;
  c.t = now;
  c.x = x;
  c.z = z;
  const W = G.world;
  c.district = W && W.districtAt ? W.districtAt(x, z) : null;
  c.biome = W && W.biomeAt ? W.biomeAt(x, z) : '';
  c.landmark = false;
  if (W && W.poisNear) {
    try {
      const near = W.poisNear(x, z, 240);
      if (near) for (let i = 0; i < near.length; i++) if (LANDMARK_TYPES.indexOf(near[i].type) >= 0) c.landmark = true;
    } catch (_) {
      c.landmark = false;
    }
  }
  c.density = areaDensity(c.district, c.biome);
  return c;
}

function timeFactor(type) {
  const h = G.time.hour;
  const ent = /entertain|neon/.test(type);
  if (h < 5) return ent ? 0.9 : /down/.test(type) ? 0.35 : 0.2;
  if (h < 7) return 0.45;
  if (h < 10) return 1;
  if (h < 17) return 0.85;
  if (h < 20) return 1;
  return ent ? 1.1 : /down/.test(type) ? 0.75 : 0.55;
}

function areaDensity(d, biome) {
  let base;
  if (!d) base = 0.06;
  else if (d.kind === 'city') base = 0.3 + 0.9 * (Number.isFinite(d.density) ? d.density : 0.5);
  else if (d.kind === 'town') base = 0.55;
  else base = biome === 'beach' ? 0.35 : 0.1;
  const type = d ? String(d.type || '') : '';
  if (/resort/.test(type) || biome === 'beach') base = Math.max(base, 0.6);
  let f = base * timeFactor(type);
  const W = G.weather;
  if (W) f *= (1 - 0.45 * (W.rainIntensity || 0)) * (1 - 0.3 * (W.snowIntensity || 0));
  return f;
}

/** pickArchetype(x, z) → archetype id for an ambient spawn at (x, z) */
export function pickArchetype(x, z) {
  const c = areaContext(x, z);
  const type = c.district ? String(c.district.type || '') : '';
  const h = G.time.hour;
  const night = h < 5 || h >= 20;
  const day = h >= 7 && h < 19;
  const jogTime = (h >= 5 && h < 9) || (h >= 17 && h < 20);
  const w = { civilian: 6 };
  const add = (k, v) => (w[k] = (w[k] || 0) + v);
  if (/down/.test(type)) {
    add('office', day ? 10 : 2.5);
    add('nightlife', night ? 4 : 0.6);
    add('drunk', night ? 2.5 : 0);
    add('guard', 0.7);
    add('tourist', 1);
    add('police', 0.5);
    add('rich', 0.7);
  }
  if (/entertain|neon/.test(type)) {
    add('nightlife', night ? 11 : 3);
    add('drunk', night ? 4 : 0.3);
    add('gang', night ? 2.5 : 0.8);
    add('tourist', 1.5);
    add('police', 0.6);
  }
  if (/resid/.test(type)) {
    add('elderly', 3);
    add('student', day ? 3 : 0.5);
    add('jogger', jogTime ? 2.5 : 0.5);
  }
  if (/hill/.test(type)) {
    add('rich', 5);
    add('jogger', 1.2);
  }
  if (/old/.test(type)) {
    add('elderly', 4);
    add('tourist', 4);
  }
  if (/campus/.test(type)) {
    add('student', 9);
    add('jogger', 1.5);
  }
  if (/indus|port/.test(type)) {
    add('worker', 8);
    add('gang', night ? 2 : 0.6);
    add('guard', 0.8);
    w.civilian = 2;
  }
  if (/resort/.test(type) || c.biome === 'beach') {
    add('beach', day ? 10 : 2);
    add('tourist', 3);
    add('jogger', 1);
  }
  if (/fishing|onsen|village|rural|farm/.test(type) || c.biome === 'farmland') {
    add('elderly', 3);
    add('farmer', 4);
    add('worker', 1);
    if (/onsen/.test(type)) add('tourist', 4);
  }
  if (/mountain|forest|lake|canyon|wetland|coast|volcano/.test(type) || c.biome === 'forest' || c.biome === 'mountain') {
    add('hiker', 6);
    w.civilian = 1;
  }
  if (c.landmark) add('tourist', 6);
  if (night) {
    if (w.student) w.student *= 0.2;
    if (w.elderly) w.elderly *= 0.3;
    if (w.office && h >= 21) w.office *= 0.3;
    if (w.beach) w.beach *= 0.3;
  }
  return weighted(w) || 'civilian';
}

// ---------------------------------------------------------------------------------------------
// spawn helpers
// ---------------------------------------------------------------------------------------------

const _frustum = new THREE.Frustum();
const _pm = new THREE.Matrix4();
const _sphere = new THREE.Sphere();
let frustumFrame = -1;
let occOpts = null;

function updateFrustum() {
  const cam = G.camera;
  if (!cam || frustumFrame === G.time.frame) return;
  frustumFrame = G.time.frame;
  cam.updateMatrixWorld();
  _pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  _frustum.setFromProjectionMatrix(_pm);
}

function inView(x, y, z) {
  if (!G.camera) return false;
  updateFrustum();
  _sphere.center.set(x, y + 1, z);
  _sphere.radius = 1.3;
  return _frustum.intersectsSphere(_sphere);
}

/** visible to the camera: in the frustum and not hidden behind buildings / terrain */
function visible(x, y, z) {
  if (!inView(x, y, z)) return false;
  const cam = G.camera;
  if (!G.physics || !G.physics.raycast) return true;
  if (!occOpts) {
    const g = G.physics.GROUPS;
    occOpts = { groups: g.STATIC | g.TERRAIN };
  }
  T.v1.copy(cam.position);
  T.v2.set(x - T.v1.x, y + 1.4 - T.v1.y, z - T.v1.z);
  const dist = T.v2.length();
  if (dist < 1) return true;
  T.v2.multiplyScalar(1 / dist);
  const hit = G.physics.raycast(T.v1, T.v2, dist, occOpts);
  return !(hit && hit.distance < dist - 2);
}

function populationCenter(out) {
  const P = G.player;
  const p = P && P.pos ? P.pos : G.camera ? G.camera.position : T.v4.set(0, 0, 0);
  const v = P && P.vehicle ? P.vehicle.velocity : P ? P.velocity : null;
  out.set(p.x, p.y, p.z);
  if (v) {
    const k = 3;
    let ax = v.x * k;
    let az = v.z * k;
    const l = Math.hypot(ax, az);
    if (l > 32) {
      ax *= 32 / l;
      az *= 32 / l;
    }
    out.x += ax;
    out.z += az;
  }
  return out;
}

const _center = new THREE.Vector3();

// "Fill" window: right after the player arrives somewhere (teleport, respawn, fast travel, game
// start) or ambient spawning is switched on, the street in front of the camera is populated
// directly - nothing was on screen there before, so spawning in view is no pop-in. Sidewalks in
// the camera's view direction come first; afterwards spawns are hidden again.
const fill = { until: -99, x: NaN, z: NaN, amb: false };
const FILL_TIME = 4;

function fillActive() {
  return G.time.game < fill.until;
}

/** per fixed tick: detects jumps of the player (> 60 m in one tick) and ambient switching on */
function fillWatch() {
  const P = G.player;
  if (!P || !P.pos) return;
  const x = P.pos.x;
  const z = P.pos.z;
  if (!Number.isFinite(fill.x) || d2(x, z, fill.x, fill.z) > 60 * 60) fill.until = G.time.game + FILL_TIME;
  fill.x = x;
  fill.z = z;
  if (S.ambient && !fill.amb) fill.until = G.time.game + FILL_TIME;
  fill.amb = S.ambient;
}

/** fill-window spawn centre: ahead of the player along the camera's view direction */
function fillCenter(out) {
  const P = G.player;
  out.set(P.pos.x, P.pos.y, P.pos.z);
  const cam = G.camera;
  if (cam) {
    cam.getWorldDirection(T.v3);
    const l = Math.hypot(T.v3.x, T.v3.z);
    if (l > 1e-3) {
      out.x += (T.v3.x / l) * 26;
      out.z += (T.v3.z / l) * 26;
    }
  }
  return out;
}

function findSpawnPoint(arch) {
  const A = ARCHETYPES[arch] || ARCHETYPES.civilian;
  const P = G.player;
  if (!P) return null;
  const filling = fillActive();
  if (filling) fillCenter(_center);
  else populationCenter(_center);
  const minR = filling ? 4 : C.SPAWN_MIN;
  const maxR = G.quality && G.quality.level === 'low' ? C.SPAWN_MAX * 0.85 : C.SPAWN_MAX;
  const R = G.roads;
  const W = G.world;
  for (let attempt = 0; attempt < 4; attempt++) {
    let x;
    let z;
    let edge = null;
    let s = 0;
    // most spawns in the near band (hidden round corners / behind the camera), the rest further out
    const near = chance(filling ? 0.85 : 0.7);
    const lo = near ? minR : C.SPAWN_NEAR;
    const hi = near ? (filling ? 38 : C.SPAWN_NEAR) : maxR;
    if (!A.free && R && R.randomSidewalkNear) {
      const r = R.randomSidewalkNear(_center.x, _center.z, lo, hi);
      if (!r) continue;
      x = r.x;
      z = r.z;
      edge = r.edge;
      s = r.s;
    } else {
      const a = Math.random() * Math.PI * 2;
      const rr = rnd(lo, hi);
      x = _center.x + Math.cos(a) * rr;
      z = _center.z + Math.sin(a) * rr;
      if (W && W.isWater && W.isWater(x, z)) continue;
      if (arch === 'beach' && W && W.surfaceAt && W.surfaceAt(x, z) !== 'sand') continue;
      if (R && R.isOnRoad && R.isOnRoad(x, z)) continue;
    }
    const dp = d2(x, z, P.pos.x, P.pos.z);
    const minP = filling ? 12 : minR * 0.8;
    if (dp < minP * minP) continue;
    const y = groundY(x, z, P.pos.y + 20);
    if (Math.abs(y - P.pos.y) > 60) continue;
    if (!filling && dp < 95 * 95 && visible(x, y, z)) continue;
    return { x, y, z, edge, s };
  }
  return null;
}

function targetCount() {
  if (!S.ambient || !G.player) return 0;
  const cap = (G.quality && G.quality.get && G.quality.get('npcCap')) || C.MAX_RAGDOLLS * 3;
  const P = G.player;
  const c = areaContext(P.pos.x, P.pos.z);
  const heat = 1 - 0.6 * S.heat;
  return Math.max(0, Math.min(cap, Math.round(cap * S.density * Math.min(1.2, c.density) * heat)));
}

let spawnCd = 0;
let checkCd = 0;
let dangerCd = 0;
let tickNo = 0;

function ambientCount() {
  let k = 0;
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    if (n.ambient && n.alive && !n.vehicle) k++;
  }
  return k;
}

function spawnAmbient() {
  const P = G.player;
  if (!P) return false;
  populationCenter(_center);
  const arch = pickArchetype(_center.x, _center.z);
  const sp = findSpawnPoint(arch);
  if (!sp) return false;
  const A = ARCHETYPES[arch];
  const c = areaContext(sp.x, sp.z);
  const faction = arch === 'gang' ? (c.district && /indus|resid|old/.test(String(c.district.type)) ? 'gang_b' : 'gang_a') : undefined;
  const leader = npcs.spawn({ pos: { x: sp.x, y: sp.y, z: sp.z }, archetype: arch, faction, ambient: true, yaw: Math.random() * Math.PI * 2 });
  if (!leader) return false;
  if (sp.edge) {
    leader.nav.mode = 'graph';
    leader.nav.edge = sp.edge;
    leader.nav.s = sp.s;
    leader.nav.dir = chance(0.5) ? 1 : -1;
    leader._pickLat();
    G.roads.sidewalkPoint(sp.edge, sp.s, T.p);
    leader.yaw = leader.prevYaw = Math.atan2(T.p.dx * leader.nav.dir, T.p.dz * leader.nav.dir);
  }
  // groups of friends / colleagues / gangs
  const groupChance = (A.group || 0) * (S.density > 0.3 ? 1 : 0.5);
  const room = targetCount() - ambientCount();
  if (room > 1 && chance(groupChance)) {
    const k = Math.min(room - 1, chance(0.35) ? 2 : 1);
    const group = [leader];
    leader.group = group;
    const fx = Math.sin(leader.yaw);
    const fz = Math.cos(leader.yaw);
    for (let i = 0; i < k; i++) {
      const side = i === 0 ? 1 : -1;
      const m = npcs.spawn({
        pos: { x: sp.x + fz * 0.8 * side - fx * 0.3, y: NaN, z: sp.z - fx * 0.8 * side - fz * 0.3 },
        archetype: arch,
        faction: leader.faction,
        ambient: true,
        yaw: leader.yaw,
      });
      if (!m) break;
      m.leader = leader;
      m.group = group;
      m.seed = (m.seed & ~1) | (i & 1);
      group.push(m);
    }
  }
  // some start mid-activity
  if (!leader.group && chance(0.25)) {
    const p = B.setAct(leader, 'stand', 0, rnd(5, 14));
    p.kind = arch === 'worker' || arch === 'gang' ? 'smoke' : 'phone';
  } else if (leader.group && chance(0.4)) {
    const p = B.setAct(leader, 'stand', 0, rnd(6, 14));
    p.kind = 'chat';
  }
  // rain gear
  const Wt = G.weather;
  if (Wt && (Wt.rainIntensity || 0) > 0.25 && arch !== 'beach' && arch !== 'jogger' && arch !== 'gang' && chance(0.6)) {
    for (const m of leader.group || [leader]) if (chance(0.85)) m.setUmbrella(true);
  }
  return true;
}

function despawnCheck() {
  const P = G.player;
  if (!P) return;
  let corpses = 0;
  let oldest = null;
  for (let i = list.length - 1; i >= 0; i--) {
    const n = list[i];
    if (n._despawnNow) {
      npcs.despawn(n);
      continue;
    }
    if (n.persistent || n.hired) continue;
    const dd = d2(n.pos.x, n.pos.z, P.pos.x, P.pos.z);
    if (!n.alive) {
      corpses++;
      if (!oldest || n.corpseT > oldest.corpseT) oldest = n;
      if ((n.corpseT > C.CORPSE_TIME && (dd > 40 * 40 || !inView(n.pos.x, n.pos.y, n.pos.z))) || n.corpseT > 160 || dd > C.DESPAWN * C.DESPAWN) npcs.despawn(n);
      continue;
    }
    if (n.vehicle) continue; // occupants belong to their vehicle's owner
    if (n.vanish) {
      // a dispersed event crowd: gone as soon as the camera does not see them
      if (dd > C.DESPAWN * C.DESPAWN || !visible(n.pos.x, n.pos.y, n.pos.z)) npcs.despawn(n);
      continue;
    }
    if (!n.ambient) {
      // script-spawned, non-persistent: garbage-collected far away once they have had a minute
      // (a caller staging a scene far from the player keeps its NPC meanwhile)
      if (dd > 400 * 400 && G.time.game - n.spawnTime > 60) npcs.despawn(n);
      continue;
    }
    if (dd > C.DESPAWN * C.DESPAWN || (dd > C.DESPAWN_HIDDEN * C.DESPAWN_HIDDEN && !visible(n.pos.x, n.pos.y, n.pos.z))) npcs.despawn(n);
  }
  if (corpses > C.MAX_CORPSES && oldest && !inView(oldest.pos.x, oldest.pos.y, oldest.pos.z)) npcs.despawn(oldest);
  // over target (density lowered, entered a quiet area): drop the farthest hidden one
  const target = targetCount();
  const amb = ambientCount();
  if (amb > target + 3) {
    let far = null;
    let fd = 0;
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (!n.ambient || n.persistent || n.hired || !n.alive || n.vehicle || n.prio >= 3) continue;
      const dd = d2(n.pos.x, n.pos.z, P.pos.x, P.pos.z);
      if (dd > fd && dd > 45 * 45 && !visible(n.pos.x, n.pos.y, n.pos.z)) {
        fd = dd;
        far = n;
      }
    }
    if (far) npcs.despawn(far);
  }
}

// ---------------------------------------------------------------------------------------------
// per-tick helpers
// ---------------------------------------------------------------------------------------------

const nearFoot = [];

/** pairwise separation + player avoidance (near NPCs on foot) */
function separation() {
  nearFoot.length = 0;
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    n.sepX = 0;
    n.sepZ = 0;
    if (!n.alive || n.vehicle || n.rag || n.far || n.act === 'sit' || n.act === 'injured') continue;
    nearFoot.push(n);
  }
  const m = nearFoot.length;
  const R = 0.78;
  for (let i = 0; i < m; i++) {
    const a = nearFoot[i];
    for (let j = i + 1; j < m; j++) {
      const b = nearFoot[j];
      const dx = b.pos.x - a.pos.x;
      const dz = b.pos.z - a.pos.z;
      if (dx > R || dx < -R || dz > R || dz < -R) continue;
      const dd = dx * dx + dz * dz;
      if (dd >= R * R || Math.abs(a.pos.y - b.pos.y) > 1.2) continue;
      const d = Math.sqrt(dd) || 0.01;
      const k = ((R - d) / R) * 1.5;
      const nx = d > 0.011 ? dx / d : 1;
      const nz = d > 0.011 ? dz / d : 0;
      // the one standing still gives way less
      const wa = a.wantSpeed > 0.05 ? 1 : 0.4;
      const wb = b.wantSpeed > 0.05 ? 1 : 0.4;
      a.sepX -= nx * k * wa;
      a.sepZ -= nz * k * wa;
      b.sepX += nx * k * wb;
      b.sepZ += nz * k * wb;
      // hard overlap: resolve positions directly
      if (d < 0.42) {
        const push = (0.42 - d) * 0.5;
        a.pos.x -= nx * push * wa;
        a.pos.z -= nz * push * wa;
        b.pos.x += nx * push * wb;
        b.pos.z += nz * push * wb;
      }
    }
  }
  const P = G.player;
  if (!P || !P.pos || P.vehicle || P.state === 'dead') return;
  const pvx = P.velocity ? P.velocity.x : 0;
  const pvz = P.velocity ? P.velocity.z : 0;
  const psp = Math.hypot(pvx, pvz);
  for (let i = 0; i < m; i++) {
    const n = nearFoot[i];
    if (n.act === 'fight' || n.act === 'handsUp' || n.act === 'cower') continue;
    const dx = n.pos.x - P.pos.x;
    const dz = n.pos.z - P.pos.z;
    const dd = dx * dx + dz * dz;
    if (dd > 16 || Math.abs(n.pos.y - P.pos.y) > 1.5) continue;
    const d = Math.sqrt(dd) || 0.01;
    if (d < 0.95) {
      const k = ((0.95 - d) / 0.95) * 2;
      n.sepX += (dx / d) * k;
      n.sepZ += (dz / d) * k;
    }
    // step aside for a player walking towards us
    if (psp > 0.8 && n.wantSpeed < 3) {
      const towards = (pvx * dx + pvz * dz) / (psp * d);
      if (towards > 0.75) {
        const side = pvx * dz - pvz * dx > 0 ? 1 : -1;
        const k = 0.9 * (1 - d / 4);
        n.sepX += (pvz / psp) * side * k;
        n.sepZ += (-pvx / psp) * side * k;
      }
    }
  }
}

/** pedestrians jump out of the way of fast vehicles coming at them */
function dangerCheck() {
  const V = G.vehicles;
  const vl = V && V.list;
  if (!vl || vl.length === 0) return;
  for (let k = 0; k < vl.length; k++) {
    const v = vl[k];
    if (!v || v.alive === false || !v.velocity || !v.pos) continue;
    const ux = v.velocity.x;
    const uz = v.velocity.z;
    const uu = ux * ux + uz * uz;
    if (uu < 6 * 6) continue;
    const halfW = v.def && v.def.dims ? v.def.dims.width * 0.5 : 1;
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (!n.alive || n.vehicle || n.rag || n.far || n.prio >= 8 || n.act === 'sit') continue;
      const rx = n.pos.x - v.pos.x;
      const rz = n.pos.z - v.pos.z;
      if (rx * rx + rz * rz > 32 * 32 || Math.abs(n.pos.y - v.pos.y) > 2.5) continue;
      const rux = ux - n.velocity.x;
      const ruz = uz - n.velocity.z;
      const ru = rux * rux + ruz * ruz;
      const tt = (rx * rux + rz * ruz) / ru;
      if (tt < 0.15 || tt > 1.15) continue;
      const cx = rx - rux * tt;
      const cz = rz - ruz * tt;
      const cd = Math.hypot(cx, cz);
      if (cd > halfW + 1.1) continue;
      // awareness: they dodge a car they can see (within ~110° of where they face) or hear
      // (horn / siren); a quiet car from behind catches them unaware
      if (!v.hornOn && !v.sirenOn) {
        const dd = Math.sqrt(rx * rx + rz * rz) || 1;
        if ((-rx * Math.sin(n.yaw) - rz * Math.cos(n.yaw)) / dd < -0.34) continue;
      }
      if (n.traits.drunk > 0.5 && chance(0.5)) continue; // too slow to react
      const ul = Math.sqrt(uu);
      let px = -uz / ul;
      let pz = ux / ul;
      if (px * cx + pz * cz < 0) {
        px = -px;
        pz = -pz;
      }
      B.dive(n, v, px, pz);
    }
  }
}

const corpseStim = { kind: 'corpse', pos: null, radius: 22, intensity: 0.6, source: null };

function corpseStimuli(dt) {
  const P = G.player;
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    if (n.alive || n.corpseT > 90) continue;
    n.stimCorpseT -= dt;
    if (n.stimCorpseT > 0) continue;
    n.stimCorpseT = 3;
    if (P && d2(n.pos.x, n.pos.z, P.pos.x, P.pos.z) > 90 * 90) continue;
    corpseStim.pos = n.pos;
    corpseStim.source = n;
    G.events.emit('stimulus', corpseStim);
  }
}

// ---------------------------------------------------------------------------------------------
// stimulus dispatch
// ---------------------------------------------------------------------------------------------

function dispatch(s) {
  if (!s || !s.pos || !s.kind || list.length === 0) return;
  const r = Math.min(s.radius > 0 ? s.radius : 30, 90);
  const r2 = r * r;
  const px = s.pos.x;
  const pz = s.pos.z;
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    if (!n.alive) continue;
    const dd = d2(n.pos.x, n.pos.z, px, pz);
    if (dd > r2) continue;
    try {
      B.perceive(n, s, Math.sqrt(dd));
    } catch (err) {
      reportError(err, 'npcs', 'perceive');
    }
  }
}

function onCrime(c) {
  if (!c || S.reporting || list.length === 0) return;
  const pos = c.pos;
  if (!pos) return;
  if (c.instigator === G.player || !c.instigator) {
    S.heat = Math.min(1, S.heat + (c.type === 'murder' || c.type === 'explosion' || c.type === 'gunfire' ? 0.35 : 0.15));
    S.heatX = pos.x;
    S.heatZ = pos.z;
  }
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    if (!n.alive) continue;
    const dd = d2(n.pos.x, n.pos.z, pos.x, pos.z);
    if (dd > 45 * 45) continue;
    try {
      B.witness(n, c, Math.sqrt(dd));
    } catch (err) {
      reportError(err, 'npcs', 'witness');
    }
  }
}

function freePassengerSeats(v, out) {
  out.length = 0;
  const seats = v.seats || [];
  for (let i = 1; i < seats.length; i++) if (!seats[i].occupant) out.push(i);
  return out;
}
const _seats = [];

// ---------------------------------------------------------------------------------------------
// system
// ---------------------------------------------------------------------------------------------

const spawnEvent = { npc: null };
let perfAcc = 0;

export const npcs = registerSystem({
  name: 'npcs',
  order: 68,

  /** every spawned NPC (do not mutate) */
  list,
  Npc,
  /** archetype table (read / extend) */
  archetypes: ARCHETYPES,
  /** line bank: lines[category] = [...] (add categories / lines freely) */
  lines: LINES,
  /** hired followers */
  followers: S.followers,

  /** requested ambient density 0..1 (setDensity) */
  get density() {
    return S.density;
  },
  /** riot flag */
  get rioting() {
    return S.rioting;
  },
  /** ambient population on / off (tests, cut-scenes) */
  get ambient() {
    return S.ambient;
  },
  set ambient(v) {
    S.ambient = !!v;
  },

  /**
   * spawn({pos, yaw, preset, archetype, seed, behavior, faction, health, name, weapon, traits,
   * outfit, appearance, persistent, ambient, inVehicle, seat, target, ...behaviour params}) → Npc.
   * `pos.y` NaN / missing → ground. `inVehicle` seats a cheap occupant (driver = seat 0) that
   * becomes a full pedestrian when it exits or is pulled out. `persistent` NPCs are never
   * auto-despawned (missions).
   */
  spawn(opts) {
    const o = Object.assign({}, opts || null);
    let npc = null;
    try {
      const look = makeLook(o);
      npc = new Npc(o, look);
    } catch (err) {
      reportError(err, 'npcs', 'spawn');
      return null;
    }
    const ref = G.player && G.player.pos ? G.player.pos : null;
    const g = npc.character.group;
    const v = o.inVehicle || null;
    G.entities.add(npc);
    list.push(npc);
    S.stats.spawned++;
    if (v && typeof v.enter === 'function') {
      npc.pos.copy(v.pos);
      npc.prev.copy(npc.pos);
      if (G.scene) G.scene.add(g);
      const seat = Number.isFinite(o.seat) ? o.seat : 0;
      if (!npc._seat(v, seat, true)) {
        // no free seat: stand next to it
        const p = typeof v.exitPoint === 'function' ? v.exitPoint(seat, T.v1) : v.pos;
        npc.pos.set(p.x, groundY(p.x, p.z, v.pos.y + 1, true), p.z);
        npc._makeBody();
        B.resume(npc);
      } else npc.occupant = true;
    } else {
      const p = o.pos || ref || T.v1.set(0, 0, 0);
      const x = Number.isFinite(p.x) ? p.x : 0;
      const z = Number.isFinite(p.z) ? p.z : 0;
      const y = Number.isFinite(p.y) && o.pos ? groundY(x, z, p.y + 0.6, true) : groundY(x, z, ref ? ref.y + 30 : 30);
      npc.pos.set(x, y, z);
      npc.prev.copy(npc.pos);
      npc._makeBody();
      npc._syncBody(true);
      g.position.copy(npc.pos);
      g.rotation.y = npc.yaw;
      if (G.scene) G.scene.add(g);
      if (o.behavior) npc.setBehavior(o.behavior, o);
      else B.resume(npc);
      if (S.rioting && !o.behavior && npc.base !== 'scripted') B.setBehavior(npc, 'riot', null);
    }
    spawnEvent.npc = npc;
    G.events.emit('npc:spawn', spawnEvent);
    return npc;
  },

  /** despawn(npc) — removes an NPC (idempotent). */
  despawn(npc) {
    const i = list.indexOf(npc);
    if (i < 0) return;
    if (npc.vehicle) {
      try {
        if (npc.vehicle.seatOf(npc) >= 0) npc.vehicle.exit(npc, { instant: true });
      } catch (_) {
        /* vehicle gone */
      }
      npc.vehicle = null;
    }
    if (npc.act === 'sit' && npc.actP.target) S.seats.delete(npc.actP.target);
    if (npc.scene) {
      const sc = npc.scene;
      sc.detachAll(npc);
      const si = sc.members.indexOf(npc);
      if (si >= 0) sc.members.splice(si, 1);
      npc.scene = null;
    }
    const fi = S.followers.indexOf(npc);
    if (fi >= 0) B.dismissFollower(npc, true);
    list.splice(i, 1);
    if (!npc.alive) S.corpses = Math.max(0, S.corpses - 1);
    npc.alive = false;
    npc._dispose();
    G.entities.remove(npc);
    if (npc.group) {
      const gi = npc.group.indexOf(npc);
      if (gi >= 0) npc.group.splice(gi, 1);
      for (const m of npc.group) if (m.leader === npc) m.leader = null;
    }
    S.stats.despawned++;
    spawnEvent.npc = npc;
    G.events.emit('npc:despawn', spawnEvent);
  },

  /** clear() — despawns every NPC and pickup. */
  clear() {
    scenesClear();
    for (let i = list.length - 1; i >= 0; i--) this.despawn(list[i]);
    B.clearPickups();
    S.seats.clear();
    S.callers = 0;
    S.ragdolls = 0;
    S.corpses = 0;
    S.queue.length = 0;
  },

  /** setDensity(0..1) — ambient pedestrian density multiplier. */
  setDensity(d) {
    S.density = clamp(Number(d) || 0, 0, 1);
  },

  /** riot(on) — everybody fights everybody (police excepted); off → they calm down. */
  riot(on) {
    S.rioting = !!on;
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (!n.alive || n.vehicle || n.base === 'scripted' || n.hired || n.faction === 'police') continue;
      if (S.rioting) {
        if (n.prio < 9) B.setBehavior(n, 'riot', null);
      } else if (n.act === 'riot') {
        n.say('calmDown');
        B.resume(n);
      }
    }
    G.events.emit('npc:riot', { on: S.rioting });
  },

  /**
   * waitingAt(busStopPoi | {x, z}, r = 12) → NPCs waiting for a bus at that stop (ambient act
   * 'busWait'; array reused — copy what you keep). Transit may board them: n.enterVehicle(bus,
   * seat, {walk: true}) and despawn them at their destination.
   */
  waitingAt(poi, r) {
    return B.waitingAt(poi, r);
  },
  /** nearest(pos, radius, filter?) → Npc | null (filter(npc) → bool; alive ones only by default) */
  nearest(pos, radius, filter) {
    if (!pos) return null;
    const r2 = (radius > 0 ? radius : 50) ** 2;
    let best = null;
    let bd = r2;
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (filter ? !filter(n) : !n.alive) continue;
      const dd = n.pos.distanceToSquared(pos);
      if (dd <= bd) {
        bd = dd;
        best = n;
      }
    }
    return best;
  },

  /** query(pos, radius, out?, filter?) → NPCs within radius */
  query(pos, radius, out, filter) {
    const res = out || [];
    res.length = 0;
    const r2 = radius * radius;
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (filter ? !filter(n) : !n.alive) continue;
      if (n.pos.distanceToSquared(pos) <= r2) res.push(n);
    }
    return res;
  },

  /** hire(npc) → true when it became a follower (no payment; the 雇う interaction charges) */
  hire(npc) {
    return !!npc && B.hireFollower(npc);
  },

  /** dismiss(npc) — the follower goes back to its life */
  dismiss(npc) {
    if (npc) B.dismissFollower(npc, false);
  },

  /** hirePrice(npc) → ¥ (reputation discount / surcharge) */
  hirePrice,

  /**
   * orderFollowers(cmd 'follow' | 'wait' | 'attack', target?) — orders every follower (ついて来い / 待て /
   * 攻撃). 'attack' without a target uses the player's aim / lock-on target, else whoever attacked
   * the player. Returns the number of followers that obey.
   */
  orderFollowers(cmd, target) {
    return orderFollowers(cmd, target);
  },

  /** attackerOfPlayer() → the NPC that hurt the player in the last 12 s (or null) */
  attackerOfPlayer,

  /**
   * reputation(districtId | {x, z} | null = player's district) → -1..1. Crimes lower it, heroics
   * raise it; it fades back towards 0 and is saved. Shapes greetings, remarks, wariness, prices.
   */
  reputation,
  /** reputationAdd(districtId | {x, z}, delta, reason) → new value (emits npc:reputation) */
  reputationAdd,
  /** reputationLabel(value) → 英雄 / 好意的 / 普通 / 警戒 / 恐怖 */
  reputationLabel: repLabel,
  /** reputations() → {districtId: value} */
  reputations: reputationTable,

  /** ambient scenes: start(kind, {x, z, yaw, forced, near}) / list / kinds / clear / enabled */
  scenes: {
    start(kind, o) {
      return startScene(kind, o);
    },
    get list() {
      return scenesList();
    },
    get kinds() {
      return Object.keys(SCENE_DEFS);
    },
    defs: SCENE_DEFS,
    clear() {
      scenesClear();
    },
    get enabled() {
      return sceneState.enabled;
    },
    set enabled(v) {
      sceneState.enabled = !!v;
    },
    get max() {
      return sceneState.max;
    },
    set max(v) {
      sceneState.max = Math.max(0, Math.min(4, v | 0));
    },
    stats() {
      return scenesStats();
    },
  },

  /** pickLine(category, npc?) → line (see npc_lines.js) */
  pickLine,

  /** pickArchetype(x, z) → archetype id for an ambient spawn there */
  pickArchetype,

  /** emit(kind, pos, radius, intensity, source) — convenience stimulus emitter */
  emit(kind, pos, radius, intensity, source) {
    G.events.emit('stimulus', { kind, pos, radius: radius || 20, intensity: intensity === undefined ? 0.5 : intensity, source: source || null });
  },

  /** stats() → population / performance counters */
  stats() {
    let alive = 0;
    let amb = 0;
    let far = 0;
    let seated = 0;
    let dead = 0;
    for (const n of list) {
      if (!n.alive) dead++;
      else alive++;
      if (n.ambient && n.alive && !n.vehicle) amb++;
      if (n.far) far++;
      if (n.vehicle) seated++;
    }
    const qs = queueStats();
    const ss = scenesStats();
    return { scenes: ss.active, queued: qs.queued, total: list.length, alive, ambient: amb, far, seated, dead, target: targetCount(), ragdolls: S.ragdolls, followers: S.followers.length, callers: S.callers, heat: Math.round(S.heat * 100) / 100, ms: Math.round(S.stats.msAvg * 1000) / 1000, spawned: S.stats.spawned, despawned: S.stats.despawned, reactions: S.stats.reactions, calls: S.stats.calls, dives: S.stats.dives, pickups: B.pickupList.length };
  },

  init() {
    // ambient population: on in play, off under ?test=1 (deterministic tests); ?npcs=1|0 overrides
    S.ambient = !(G.flags && G.flags.test);
    try {
      const q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('npcs') : null;
      if (q === '1' || q === '0') S.ambient = q === '1';
    } catch (_) {
      /* no location */
    }
    G.events.on('stimulus', (s) => {
      if (s && s.internal) return;
      dispatch(s);
    });
    G.events.on('crime', onCrime);
    socialInit();
    G.events.on('damage', (e) => {
      if (e && e.info) B.noteCombat(e.target, e.info);
    });
    G.events.on('vehicle:stolen', (e) => {
      if (!e) return;
      const from = e.from;
      if (from && from.type === 'npc' && list.includes(from)) {
        from.carjacked = true;
        from.lastAttacker = G.player;
        from.lastHurtT = G.time.game;
        from.afterGetUp = G.player;
      }
      const v = e.vehicle;
      if (!v || !v.seats) return;
      for (let i = 1; i < v.seats.length; i++) {
        const occ = v.seats[i].occupant;
        if (occ && occ.type === 'npc' && list.includes(occ) && !occ.hired) {
          occ.exitVehicle({ keepAct: true });
          B.react(occ, 'flee', v.pos, 9);
          occ.say('carjackPassenger', { force: true });
        }
      }
    });
    G.events.on('player:enterVehicle', (e) => {
      const v = e && e.vehicle;
      if (!v || !v.seats) return;
      freePassengerSeats(v, _seats);
      let k = 0;
      for (const f of S.followers) {
        if (!f.alive || f.vehicle || f.base !== 'follow' || f.pos.distanceToSquared(v.pos) > 45 * 45) continue;
        if (k >= _seats.length) break;
        f.enterVehicle(v, _seats[k++], { walk: true, run: true });
      }
    });
    G.events.on('player:exitVehicle', (e) => {
      const v = e && e.vehicle;
      for (const f of S.followers) {
        if (f.vehicle && f.vehicle === v) f.exitVehicle();
        else if (f.act === 'enterVehicle') B.resume(f);
      }
    });
    G.events.on('weather:change', (e) => {
      const W = G.weather;
      const rain = e && (e.weather === 'rain' || e.weather === 'storm');
      for (const n of list) {
        if (!n.alive || n.vehicle) continue;
        if (rain) {
          if (!n.umbrella && n.archetype !== 'beach' && n.archetype !== 'jogger' && chance(0.45)) n.setUmbrella(true);
          else B.perceive(n, { kind: 'weatherShelter', pos: n.pos, radius: 1, intensity: 0.5, source: null }, 0);
        } else if (n.umbrella && !(W && W.rainIntensity > 0.2)) n.setUmbrella(false);
      }
    });
    G.events.on('game:new', () => this.clear());
    if (G.debug && G.debug.register) {
      G.debug.register('npcStats', () => this.stats());
      G.debug.register('npcInfo', (n) => {
        const x = n || list[0];
        if (!x) return null;
        return { id: x.id, name: x.name, archetype: x.archetype, preset: x.preset, faction: x.faction, act: x.act, prio: x.prio, behavior: x.behavior, state: x.state, mood: x.mood, nav: { mode: x.nav.mode, cross: x.nav.cross, edge: x.nav.edge ? x.nav.edge.id : -1, type: x.nav.edge ? x.nav.edge.type : null }, pos: [x.pos.x, x.pos.y, x.pos.z], health: x.health, traits: x.traits, reacted: x.reacted || null, call: !!x.call, vehicle: !!x.vehicle };
      });
      G.debug.register('npcCrowd', (o) => {
        const opt = o || {};
        const P = G.player;
        const cx = opt.x !== undefined ? opt.x : P.pos.x;
        const cz = opt.z !== undefined ? opt.z : P.pos.z;
        const n = opt.count || 10;
        const out = [];
        for (let i = 0; i < n; i++) {
          let x = cx + rnd(-opt.radius || -12, opt.radius || 12);
          let z = cz + rnd(-opt.radius || -12, opt.radius || 12);
          if (G.roads && G.roads.nearestSidewalk && opt.sidewalk !== false) {
            const r = G.roads.nearestSidewalk(x, z, 40);
            if (r) {
              x = r.x;
              z = r.z;
            }
          }
          const npc = this.spawn({ pos: { x, y: NaN, z }, archetype: opt.archetype, preset: opt.preset, ambient: opt.ambient !== false, yaw: Math.random() * 6.28 });
          if (npc) out.push(npc);
        }
        return out;
      });
    }
  },

  fixedUpdate(dt) {
    const t0 = performance.now();
    tickNo++;
    // internal stimuli (panic relays) dispatched one tick later
    if (S.queue.length) {
      const q = S.queue.splice(0, S.queue.length);
      for (let i = 0; i < q.length; i++) {
        dispatch(q[i]);
        if (q[i].kind === 'bump' || q[i].kind === 'scream') {
          // other modules (animals, police) may care too
          q[i].internal = true;
          G.events.emit('stimulus', q[i]);
        }
      }
    }
    if (S.screamCd > 0) S.screamCd -= dt;
    S.heat = Math.max(0, S.heat - dt / 90);
    separation();
    for (let i = list.length - 1; i >= 0; i--) {
      const n = list[i];
      if (i >= list.length) continue;
      try {
        if (n.far && !n.rag && !n.vehicle && n.alive) {
          n.tickAcc += dt;
          if ((tickNo + n.tickPhase) % C.FAR_DIV !== 0) continue;
          const d = Math.min(0.25, n.tickAcc);
          n.tickAcc = 0;
          n._tick(d);
        } else {
          n.tickAcc = 0;
          n._tick(dt);
        }
      } catch (err) {
        reportError(err, 'npcs', 'tick');
      }
    }
    dangerCd -= dt;
    if (dangerCd <= 0) {
      dangerCd = 0.1;
      try {
        dangerCheck();
      } catch (err) {
        reportError(err, 'npcs', 'danger');
      }
    }
    corpseStimuli(dt);
    // population
    checkCd -= dt;
    if (checkCd <= 0) {
      checkCd = 0.5;
      despawnCheck();
    }
    fillWatch();
    spawnCd -= dt;
    if (spawnCd <= 0) {
      const filling = fillActive();
      spawnCd = filling ? 0.06 : 0.12;
      if (S.ambient && ambientCount() < targetCount()) {
        try {
          if (!spawnAmbient()) spawnCd = filling ? 0.12 : 0.35;
        } catch (err) {
          reportError(err, 'npcs', 'spawnAmbient');
          spawnCd = 1;
        }
      }
    }
    tickTimers();
    try {
      scenesTick(dt);
      socialTick(dt);
    } catch (err) {
      reportError(err, 'npcs', 'scenes');
    }
    perfAcc += performance.now() - t0;
  },

  update(dt) {
    const t0 = performance.now();
    const cam = G.camera;
    const alpha = Math.max(0, Math.min(1, G.time.alpha || 0));
    S.sayTokens = Math.min(4, S.sayTokens + dt * 2.2);
    const far2 = C.FAR_DIST * C.FAR_DIST;
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      n.camDist2 = cam ? cam.position.distanceToSquared(n.pos) : 0;
      n.far = n.camDist2 > far2 && !n.hired && !n.persistent;
      try {
        n._visual(dt, alpha, n.far);
      } catch (err) {
        reportError(err, 'npcs', 'visual');
      }
    }
    B.tickPickups(dt);
    const ms = perfAcc + (performance.now() - t0);
    perfAcc = 0;
    S.stats.ms = ms;
    S.stats.msAvg += (ms - S.stats.msAvg) * 0.05;
  },
});

void culprit;
export default npcs;
