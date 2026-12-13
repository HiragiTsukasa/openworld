// MUGEN CITY — landmarks (G.landmarks, system order 56, chunk provider `landmarks`).
//
// Stage 1: the service / shop / civic buildings on landmark POI lots (LANDMARK_POI_TYPES in
// bld_shared.js — the buildings module skips those lots): convenience stores, gun / clothing
// shops, banks, casinos, hospitals, police + fire stations, gas stations, car dealers, mod
// garages, paint shops, parking lots, helipads, taxi stands (bus stops are data only — props
// places the shelters). Every building is generated per chunk in the lot frame (lm_types.js /
// lm_kit.js / lm_geom.js), merged into one mesh per material (≤ ~12 draw calls per chunk at
// LOD0, ≤ 5 at LOD1), with static colliders inside the physics ring and REAL walk-in interiors
// (registered with G.interiors): sliding glass doors that open on approach, breakable glass
// panes (bullets / melee / vehicles), roller shutters that open for cars, gas pumps that
// explode when hit hard, display / service vehicles spawned through G.vehicles when near, and
// clerk NPCs at the counters (G.npcs) outside test mode.
//
// Public API: see docs/api/landmarks.md.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { RNG, hashString } from '../core/rng.js';
import { LANDMARK_POI_TYPES } from './bld_shared.js';
import { Builder } from './lm_geom.js';
import { SignAtlas } from './lm_kit.js';
import { TYPE_BUILDERS as STAGE1_BUILDERS, LOTLESS_SIZE as STAGE1_LOTLESS, SHELL_TYPES as STAGE1_SHELL } from './lm_types.js';
import { GREAT_BUILDERS, GREAT_LOTLESS, GREAT_SHELL, GREAT_FAR, virtualPois, ZONE_TYPES } from './lm_great.js';
import { bakeAnim, makeAnims, updateAnims, disposeAnims, makeUses, disposeUses, doUse, live, fixedLive, updateLive, endRide, endScenic, makeZone, updateFx, disposeFx } from './lm_live.js';

const TYPE_BUILDERS = Object.assign({}, STAGE1_BUILDERS, GREAT_BUILDERS);
const LOTLESS_SIZE = Object.assign({}, STAGE1_LOTLESS, GREAT_LOTLESS);
const SHELL_TYPES = new Set([...STAGE1_SHELL, ...GREAT_SHELL]);
/** records wider than this (half diagonal, m) manage their colliders by player distance */
const BIG_RADIUS = 90;

const CHUNK = CONFIG.CHUNK || 256;
const HALF = CONFIG.WORLD_HALF || 8192;
const PER_SIDE = CONFIG.CHUNKS_PER_SIDE || 64;
const GLOW_KEYS = new Set(['sign', 'int_glow', 'int_screen', 'int_shade', 'ext_pool']);
const NO_SHADOW = new Set(['lm_water', 'grass', 'glass', 'glass_far', 'sign', 'mark', 'int_print', 'int_screen', 'int_glow', 'int_floor', 'int_shade', 'ext_pool', 'asphalt', 'concrete_ground']);
const INTERIOR_KEYS = new Set(['int_floor', 'int_wall', 'int_furn', 'int_print', 'int_screen', 'int_glow', 'int_shade']);
const PANE_FILTER = ['CHARACTER', 'PLAYER', 'PROP', 'DEBRIS', 'RAGDOLL', 'PROJECTILE'];
const PUMP_IMPULSE = 2600;

// shared state --------------------------------------------------------------------------------
let indexed = false;
const byChunk = new Map(); // chunk key → [rec]
const byId = new Map(); // poi id → rec
const records = [];
let atlas = null;
let mats = null;
const U = {
  uIntFill: { value: 0.3 }, uIntAmb: { value: 0.3 }, uIntDir: { value: 0.3 }, uIntTint: { value: new THREE.Color(1, 0.97, 0.92) },
  uSignK: { value: 0.1 }, uGlowBase: { value: 0.85 }, uGlowNight: { value: 0 }, uPoolK: { value: 0 }, uBlink: { value: 1 },
};
const zones = [];
// broken glass / pumps: key → game time of the break (repaired when the chunk reloads later)
const brokenPanes = new Map();
const brokenPumps = new Map();
const REPAIR_AFTER = 300;
const stillBroken = (map, key) => {
  const t = map.get(key);
  if (t === undefined) return false;
  if (G.time && G.time.game - t > REPAIR_AFTER) {
    map.delete(key);
    return false;
  }
  return true;
};
const markBroken = (map, key) => map.set(key, G.time ? G.time.game : 0);
const active = []; // built items (LOD0 / LOD1) for the per-frame loops
const chunkDatas = []; // chunk.data.landmarks of every built chunk (interior distance culling)
const INT_HIDE = 125; // interior furniture / contact shadows are not drawn beyond this (metres)
let cullTimer = 0;
const stumpGeo = new THREE.BoxGeometry(0.9, 0.5, 1.0);
const unitBox = new THREE.BoxGeometry(1, 1, 1);
let stumpMat = null;
let leafMat = null;
let shutterMat = null;
/** interaction label of the counter `shop` entity per POI type (the economy module owns the catalogues) */
const SHOP_LABEL = {
  convenience_store: '買い物をする', gun_shop: '武器を見る', clothing_shop: '服を見る', bank: '窓口を利用する', casino: 'チップを買う',
  hospital: '治療を受ける', police_station: '受付で話す', gas_station: '買い物をする', car_dealer: '車を見る', mod_garage: 'カスタムする', paint_shop: '塗装する',
};
/**
 * The counter of the interior the player is in is a `shop` entity (interaction shows the label →
 * G.shops.open(poi)). Only one exists at a time: it is added on interior:enter and removed on
 * interior:exit / unload, so the entity registry carries nothing for interiors nobody is in.
 */
let shopEntity = null;
function openShop(def) {
  closeShop();
  if (!def || !def.counter || !def.landmark || SHOP_LABEL[def.type] === undefined || !G.entities || !G.entities.add) return;
  shopEntity = { type: 'shop', name: def.name, poi: def.poi, landmark: def.landmark, interior: def, pos: new THREE.Vector3(def.counter.x, def.counter.y + 0.9, def.counter.z), radius: 0.8, shopLabel: SHOP_LABEL[def.type], alive: true };
  try {
    G.entities.add(shopEntity);
  } catch (err) {
    shopEntity = null;
    reportError(err, 'landmarks', 'shop');
  }
}
function closeShop() {
  if (!shopEntity) return;
  shopEntity.alive = false;
  try {
    G.entities.remove(shopEntity);
  } catch (_err) {
    /* ignore */
  }
  shopEntity = null;
}

/**
 * Vehicle service points: garage / paint bays and fuel pumps. While the player's vehicle stands on
 * one, a `shop` entity sits there (interaction → `service:use` + G.shops.open(poi, {service, …}))
 * and `service:enter` / `service:exit` are emitted. One entity at most, like the counter.
 */
const SERVICE = {
  mod_garage: { kind: 'mod', spot: 'bay', r: 3.4, label: 'カスタムする' },
  paint_shop: { kind: 'paint', spot: 'bay', r: 3.4, label: '塗装する' },
  gas_station: { kind: 'fuel', spot: 'pump', r: 4.6, label: '給油する' },
};
let serviceEntity = null;
let serviceTimer = 0;
const serviceEvent = { poi: null, type: '', kind: '', spot: null, index: -1, vehicle: null };
const serviceHit = { item: null, kind: '', spot: null, index: -1 };

/** nearest service point of the built landmarks to (x, z) → serviceHit | null (allocation-free) */
function findService(x, y, z) {
  let best = null;
  let bd = Infinity;
  for (let i = 0; i < active.length; i++) {
    const item = active[i];
    if (item.lod !== 0) continue;
    const S = SERVICE[item.rec.type];
    if (!S) continue;
    const dx = item.pos.x - x;
    const dz = item.pos.z - z;
    const reach = item.radius + S.r;
    if (dx * dx + dz * dz > reach * reach) continue;
    const list = item.spots[S.spot];
    if (!list) continue;
    for (let k = 0; k < list.length; k++) {
      const sp = list[k];
      if (S.spot === 'pump' && item.out.pumps[k] && item.out.pumps[k].broken) continue;
      if (Math.abs(sp.y - y) > 3) continue;
      const d2 = (sp.x - x) ** 2 + (sp.z - z) ** 2;
      if (d2 < S.r * S.r && d2 < bd) {
        bd = d2;
        best = serviceHit;
        best.item = item;
        best.kind = S.kind;
        best.spot = sp;
        best.index = k;
      }
    }
  }
  return best;
}

function closeService() {
  if (!serviceEntity) return;
  const e = serviceEntity;
  serviceEntity = null;
  e.alive = false;
  try {
    G.entities.remove(e);
  } catch (_err) {
    /* ignore */
  }
  serviceEvent.poi = e.poi;
  serviceEvent.type = e.poi ? e.poi.type : '';
  serviceEvent.kind = e.service;
  serviceEvent.spot = e.spot;
  serviceEvent.index = e.index;
  serviceEvent.vehicle = e.vehicle;
  G.events.emit('service:exit', serviceEvent);
  serviceEvent.vehicle = null;
}

function useService(e) {
  const v = G.player && G.player.vehicle ? G.player.vehicle : e.vehicle;
  const payload = { poi: e.poi, type: e.poi ? e.poi.type : '', kind: e.service, service: e.service, spot: e.spot, index: e.index, vehicle: v };
  G.events.emit('service:use', payload);
  if (G.shops && typeof G.shops.open === 'function') G.shops.open(e.poi, payload);
}

function updateService() {
  const pl = G.player;
  const v = pl && pl.vehicle && pl.vehicle.pos ? pl.vehicle : null;
  const slow = v && Math.abs(v.speed || 0) < 7;
  const hit = slow ? findService(v.pos.x, v.pos.y, v.pos.z) : null;
  if (serviceEntity && (!hit || hit.item !== serviceEntity.landmark || hit.index !== serviceEntity.index)) closeService();
  if (!hit || serviceEntity || !G.entities || !G.entities.add) return;
  const S = SERVICE[hit.item.rec.type];
  const e = {
    type: 'shop', name: hit.item.rec.name, poi: hit.item.rec.poi, landmark: hit.item, service: hit.kind, spot: hit.spot, index: hit.index, vehicle: v,
    pos: new THREE.Vector3(hit.spot.x, hit.spot.y + 0.8, hit.spot.z), radius: S.r, shopLabel: S.label, alive: true, dynamic: false, list: null,
    getInteractions() {
      return this.list;
    },
  };
  e.list = [{ id: 'service_' + hit.kind, label: S.label, icon: 'shop', priority: 3, range: 6, action: () => useService(e) }];
  try {
    G.entities.add(e);
  } catch (err) {
    reportError(err, 'landmarks', 'service');
    return;
  }
  serviceEntity = e;
  serviceEvent.poi = e.poi;
  serviceEvent.type = e.poi ? e.poi.type : '';
  serviceEvent.kind = e.service;
  serviceEvent.spot = e.spot;
  serviceEvent.index = e.index;
  serviceEvent.vehicle = v;
  G.events.emit('service:enter', serviceEvent);
}

const _v = new THREE.Vector3();
const _q = [];
const _w = [0, 0, 0];
let vehTimer = 0;
let clerkTimer = 0;
const stats = { built0: 0, built1: 0, built2: 0, items: 0, meshes: 0, colliders: 0, panes: 0, broken: 0, pumpsBlown: 0, vehicles: 0, clerks: 0, doors: 0, shutters: 0, interiors: 0, buildMs: 0, worstMs: 0, worstSignMs: 0, customers: 0 };

const chunkKeyOf = (x, z) => Math.floor((x + HALF) / CHUNK) * PER_SIDE + Math.floor((z + HALF) / CHUNK);

// ------------------------------------------------------------------------------------------------
// index: landmark records per chunk
// ------------------------------------------------------------------------------------------------

function ensureIndex() {
  if (indexed) return;
  const W = G.world;
  if (!W || !Array.isArray(W.pois) || !W.pois.length) return;
  indexed = true;
  let extra = [];
  try {
    extra = virtualPois(W) || [];
  } catch (err) {
    reportError(err, 'landmarks', 'virtualPois');
  }
  for (const poi of W.pois.concat(extra)) {
    if (!TYPE_BUILDERS[poi.type]) continue;
    const lot = poi.lot || null;
    const rec = {
      poi, lot, type: poi.type, name: poi.name,
      cx: lot ? lot.cx : poi.x, cz: lot ? lot.cz : poi.z, y: lot ? lot.y : poi.y,
      yaw: lot ? lot.yaw : poi.yaw || 0,
      w: lot ? lot.w : (LOTLESS_SIZE[poi.type] || [8, 8])[0],
      d: lot ? lot.d : (LOTLESS_SIZE[poi.type] || [8, 8])[1],
      lotless: !lot,
      seed: (lot ? lot.seed : hashString(poi.id)) >>> 0,
      key: poi.id,
      item: null,
      spots: null,
    };
    if (!(rec.w > 2) || !(rec.d > 2) || !Number.isFinite(rec.cx) || !Number.isFinite(rec.cz)) continue;
    rec.big = Math.hypot(rec.w, rec.d) * 0.5 > BIG_RADIUS;
    rec.virtual = !!poi.virtual;
    records.push(rec);
    const zk = ZONE_TYPES[rec.type];
    if (zk) zones.push(makeZone(rec, zk.kind, zk.level, zk.margin));
    byId.set(poi.id, rec);
    const k = chunkKeyOf(rec.cx, rec.cz);
    let list = byChunk.get(k);
    if (!list) byChunk.set(k, (list = []));
    list.push(rec);
  }
}

// ------------------------------------------------------------------------------------------------
// materials
// ------------------------------------------------------------------------------------------------

function glowPatch(sh) {
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aGlow;\nvarying float vGlow;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;');
}

function interiorMaterial(texKey, map) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  if (map) m.map = map;
  if (texKey && G.textures && G.textures.getSet) {
    try {
      const s = G.textures.getSet(texKey);
      if (s) {
        if (s.map) m.map = s.map;
        if (s.normalMap) m.normalMap = s.normalMap;
        if (s.roughnessMap) {
          m.roughnessMap = s.roughnessMap;
          m.metalnessMap = s.roughnessMap;
          m.aoMap = s.roughnessMap;
          m.roughness = 1;
          m.metalness = 1;
        }
      }
    } catch (err) {
      reportError(err, 'landmarks', 'interiorMaterial');
    }
  }
  // interiors are lit by their own (baked) lamps: a normal-shaped emissive fill gives the boxes
  // form, the outdoor ambient / sun only leak in at a fraction (uIntAmb / uIntDir)
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uIntFill = U.uIntFill;
    sh.uniforms.uIntAmb = U.uIntAmb;
    sh.uniforms.uIntDir = U.uIntDir;
    sh.uniforms.uIntTint = U.uIntTint;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLmN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLmN = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uIntFill;\nuniform float uIntAmb;\nuniform float uIntDir;\nuniform vec3 uIntTint;\nvarying vec3 vLmN;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\nvec3 lmN = normalize(vLmN);\nfloat lmShade = 0.8 + 0.2 * lmN.y + 0.07 * lmN.x - 0.04 * lmN.z;\ntotalEmissiveRadiance += diffuseColor.rgb * uIntTint * (uIntFill * lmShade);'
      )
      .replace(
        '#include <aomap_fragment>',
        '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= uIntAmb;\nreflectedLight.indirectSpecular *= uIntAmb;\nreflectedLight.directDiffuse *= uIntDir;\nreflectedLight.directSpecular *= uIntDir;'
      );
  };
  m.customProgramCacheKey = () => 'lm-int-' + (texKey ? 'tex' : map ? 'print' : 'flat');
  m.name = 'landmarks:' + (texKey || (map ? 'print' : 'furniture'));
  return m;
}

function glowMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0, emissive: 0xffffff, emissiveIntensity: 1 });
  m.onBeforeCompile = (sh) => {
    glowPatch(sh);
    sh.uniforms.uGlowBase = U.uGlowBase;
    sh.uniforms.uGlowNight = U.uGlowNight;
    sh.uniforms.uBlink = U.uBlink;
    // aGlow encodings: [0, 9.5) always-on lamp (base + g · night), < 0 night-only lamp,
    // ≥ 10 blinking beacon (red obstruction lights)
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uGlowBase;\nuniform float uGlowNight;\nuniform float uBlink;\nvarying float vGlow;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\nfloat lg = vGlow; float lk = lg > 9.5 ? (lg - 10.0) * (0.4 + uGlowNight) * uBlink : lg < 0.0 ? -lg * uGlowNight * 0.75 : uGlowBase + lg * uGlowNight;\ntotalEmissiveRadiance = vColor.rgb * lk;\ndiffuseColor.rgb *= 0.35;'
      );
  };
  m.customProgramCacheKey = () => 'lm-glow2';
  m.name = 'landmarks:glow';
  return m;
}

/** glowing printed screens (slot machines, menu boards): atlas texel x vertex colour x the glow level */
function screenMaterial(tex) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.4, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    glowPatch(sh);
    sh.uniforms.uGlowBase = U.uGlowBase;
    sh.uniforms.uGlowNight = U.uGlowNight;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uGlowBase;\nuniform float uGlowNight;\nvarying float vGlow;')
      // same highlight handling as the signs: white reel windows held low, colours capped by hue,
      // so bloom does not turn a small slot face into a white blob
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n{ vec3 t = totalEmissiveRadiance; float mx = max(t.r, max(t.g, t.b)); float mn = min(t.r, min(t.g, t.b));\n' +
          'float sat = mx > 1e-4 ? (mx - mn) / mx : 0.0; float k = vGlow * (uGlowBase + uGlowNight * 0.5);\n' +
          'k = mix(min(k, 0.4), k, smoothstep(0.12, 0.45, sat)); vec3 e = t * vColor.rgb * k;\n' +
          'float em = max(e.r, max(e.g, e.b)); if (em > 0.7) e *= 0.7 / em; totalEmissiveRadiance = e; }\ndiffuseColor.rgb *= 0.3;'
      );
  };
  m.customProgramCacheKey = () => 'lm-screen';
  m.name = 'landmarks:screen';
  return m;
}

/** soft contact shadows / baked AO: black, alpha from the per-vertex aGlow attribute */
function shadeMaterial() {
  const m = new THREE.MeshBasicMaterial({ color: 0x05060a, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  m.onBeforeCompile = (sh) => {
    glowPatch(sh);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vGlow;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= min(1.0, vGlow * 2.1);');
  };
  m.customProgramCacheKey = () => 'lm-shade';
  m.name = 'landmarks:shade';
  return m;
}

/** night light pools on the ground: additive, colour from the vertices, strength from aGlow */
function poolMaterial() {
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  m.onBeforeCompile = (sh) => {
    glowPatch(sh);
    sh.uniforms.uPoolK = U.uPoolK;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uPoolK;\nvarying float vGlow;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vGlow * uPoolK;');
  };
  m.customProgramCacheKey = () => 'lm-pool';
  m.name = 'landmarks:pool';
  return m;
}

function signMaterial(tex) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.5, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    glowPatch(sh);
    sh.uniforms.uSignK = U.uSignK;
    sh.uniforms.uBlink = U.uBlink;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSignK;\nuniform float uBlink;\nvarying float vGlow;')
      .replace(
        '#include <emissivemap_fragment>',
        // near-white texels (light-box backgrounds, white letters) are held low and coloured ones get
        // a hue-preserving cap, so the night exposure / bloom do not bleach the lettering; neon cells
        // (vGlow > 1.25, see lm_kit litGlow) keep the full boost
        '#include <emissivemap_fragment>\n{ vec3 t = totalEmissiveRadiance; float mx = max(t.r, max(t.g, t.b)); float mn = min(t.r, min(t.g, t.b));\n' +
          'float sat = mx > 1e-4 ? (mx - mn) / mx : 0.0; float g = vGlow; if (g > 9.5) g = (g - 10.0) * uBlink; bool neon = g > 1.25; if (neon) g /= 1.5;\n' +
          'float k = g * uSignK; vec3 e;\n' +
          'if (neon) e = t * vColor.rgb * k; else { k = mix(min(k, 0.38), k, smoothstep(0.12, 0.45, sat));\n' +
          'e = t * vColor.rgb * k; float em = max(e.r, max(e.g, e.b)); if (em > 0.55) e *= 0.55 / em; }\n' +
          'totalEmissiveRadiance = e; }'
      );
  };
  m.customProgramCacheKey = () => 'lm-sign2';
  m.name = 'landmarks:sign';
  return m;
}

function ensureMaterials() {
  if (mats) return mats;
  const M = G.materials;
  const tex = (key, opts) => M.get(key, Object.assign({ vertexColors: true }, opts || {}));
  const q = G.quality ? G.quality.get('textureSize') || 1 : 1;
  atlas = new SignAtlas(q >= 1 ? 1 : 0.5);
  mats = {
    plaster: tex('plaster'), concrete: tex('concrete'), tiles: tex('tiles'), brick: tex('brick'), metal: tex('metal'),
    metal_painted: tex('metal_painted'), roof_flat: tex('roof_flat'), asphalt: tex('asphalt'), corrugated: tex('corrugated'),
    // stage 2: timber (shrines, piers), kawara roof tiles, turf (pitch, gardens), still water (onsen, pools)
    wood: tex('wood'), roof_tile: tex('roof_tile'), grass: tex('grass'),
    lm_water: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.06, metalness: 0.1, transparent: true, opacity: 0.82, depthWrite: false }),
    glass: M.glass(0x9fb2c0),
    glass_far: new THREE.MeshStandardMaterial({ color: 0x30363c, roughness: 0.25, metalness: 0.5, vertexColors: true }),
    mark: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
    sign: signMaterial(atlas.texture),
    int_floor: interiorMaterial('tiles'),
    int_wall: interiorMaterial(null),
    int_furn: interiorMaterial(null),
    int_print: interiorMaterial(null, atlas.texture),
    int_screen: screenMaterial(atlas.texture),
    int_glow: glowMaterial(),
    int_shade: shadeMaterial(),
    ext_pool: poolMaterial(),
  };
  mats.mark.name = 'landmarks:mark';
  mats.glass_far.name = 'landmarks:glass_far';
  mats.lm_water.name = 'landmarks:water';
  stumpMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 1, metalness: 0.2 });
  leafMat = M.glass(0x9fb2c0);
  shutterMat = M.get('metal_painted', { color: 0x5a6068 });
  return mats;
}

function materialFor(key) {
  const m = ensureMaterials();
  if (m[key]) return m[key];
  if (key.startsWith('fac:')) {
    const fk = key.slice(4);
    let f = null;
    try {
      f = G.materials.facade ? G.materials.facade(fk, { seed: 1 }) : G.materials.get(fk);
    } catch (_e) {
      f = G.materials.get('plaster');
    }
    m[key] = f;
    return f;
  }
  return m.plaster;
}

function facadeTile(key, asObj) {
  let meta = null;
  try {
    meta = G.textures && G.textures.meta ? G.textures.meta(key) : null;
  } catch (_e) {
    meta = null;
  }
  const tileW = meta && meta.tileW > 0 ? meta.tileW : 3.0;
  const tileH = meta && meta.tileH > 0 ? meta.tileH : 3.4;
  return asObj ? { tileW, tileH } : tileW;
}

// ------------------------------------------------------------------------------------------------
// frame helpers
// ------------------------------------------------------------------------------------------------

function toWorld(f, lx, ly, lz, out) {
  out[0] = f.cx + lx * f.c + lz * f.s;
  out[1] = f.y + ly;
  out[2] = f.cz - lx * f.s + lz * f.c;
  return out;
}
function spotToWorld(f, s) {
  toWorld(f, s.x, s.y || 0, s.z, _w);
  return { x: _w[0], y: _w[1], z: _w[2], yaw: f.yaw + (s.yaw || 0), kind: s.kind || null };
}
function localOf(f, x, z, out) {
  const dx = x - f.cx;
  const dz = z - f.cz;
  out.x = dx * f.c - dz * f.s;
  out.z = dx * f.s + dz * f.c;
  return out;
}
const _l = { x: 0, z: 0 };

// ------------------------------------------------------------------------------------------------
// building one landmark
// ------------------------------------------------------------------------------------------------

const _qr = { x: 0, y: 0, z: 0, w: 1 };
const DRY_UV = [0, 0, 1, 1];
DRY_UV.aspect = 4;
const byTypeStats = {};

/**
 * buildItem — generator: runs the type builder of one landmark into `buckets` (yielding between
 * sections so a big building never blocks a frame) and returns the item.
 * mode: 'full' (LOD0), 'far' (LOD1 shell, merged into the sign bucket), 'dry' (spots only).
 */
function* buildItem(rec, buckets, mode) {
  const dry = mode === 'dry';
  const farMode = mode === 'far' || mode === 'far2';
  const detail = !farMode;
  if (!dry) ensureMaterials();
  const frame = { cx: rec.cx, cz: rec.cz, y: rec.y, yaw: rec.yaw, c: Math.cos(rec.yaw), s: Math.sin(rec.yaw) };
  const far = farMode && atlas ? { uv: [(atlas.white[0] + atlas.white[2]) * 0.5, (atlas.white[1] + atlas.white[3]) * 0.5] } : null;
  const B = new Builder(buckets, frame, GLOW_KEYS, { dry, far });
  const out = { rooms: [], doors: [], shutters: [], panes: [], pumps: [], vehicles: [], lights: [], spots: {}, anims: [], uses: [], soaks: [], fx: [] };
  const cells = dry ? null : new Set();
  const ctx = {
    B, rec, rng: new RNG(rec.seed), detail, dry, out, lod: mode === 'far2' ? 2 : farMode ? 1 : 0, lit: 0,
    /** spot(kind, x, y, z, yaw) — a mission / gameplay spot in the current (sub-)frame */
    spot(kind, x, y, z, yaw) {
      const p = B.rootPoint(x, y, z);
      const l = out.spots[kind] || (out.spots[kind] = []);
      l.push({ x: p.x, y: p.y, z: p.z, yaw: (yaw || 0) + B.rel.yaw, kind });
    },
    /** vehicle(ids, x, y, z, yaw, kind) — a vehicle slot spawned through G.vehicles when near (y NaN → ground) */
    vehicle(ids, x, y, z, yaw, kind) {
      const p = B.rootPoint(x, Number.isFinite(y) ? y : 0, z);
      out.vehicles.push({ ids, x: p.x, y: Number.isFinite(y) ? p.y : undefined, z: p.z, yaw: (yaw || 0) + B.rel.yaw, kind: kind || 'parked' });
    },
    /** use(spec) — interaction point {kind, x, y, z, yaw, label, icon, range, to {x, y, z, yaw}} */
    use(u) {
      const p = B.rootPoint(u.x, u.y || 0, u.z);
      const o = Object.assign({}, u, { x: p.x, y: p.y, z: p.z, yaw: (u.yaw || 0) + B.rel.yaw });
      if (u.to) {
        const t = B.rootPoint(u.to.x, u.to.y || 0, u.to.z);
        o.to = { x: t.x, y: t.y, z: t.z, yaw: (u.to.yaw || 0) + B.rel.yaw };
      }
      out.uses.push(o);
    },
    /** fx(spec) — live particle emitter at LOD0 {preset, x, y, z, rate, scale, range (160), night (only at night), dir} */
    fx(spec) {
      if (dry || farMode) return;
      const p = B.rootPoint(spec.x, spec.y || 0, spec.z);
      out.fx.push(Object.assign({}, spec, { x: p.x, y: p.y, z: p.z }));
    },
    /** soak(x0, z0, x1, z1, y) — onsen pool volume (root lot frame, no sub-frame) */
    soak(x0, z0, x1, z1, y) {
      out.soaks.push({ x0, z0, x1, z1, y });
    },
    /** hazard(x0, z0, x1, z1, y) — lava volume: burns whoever stands in it (root lot frame) */
    hazard(x0, z0, x1, z1, y) {
      out.soaks.push({ x0, z0, x1, z1, y, lava: true });
    },
    /**
     * anim(spec) — a rotating part {kind, x, y, z, yaw, axis, speed, build(B, lod), gondola?}:
     * live meshes at LOD0, baked static into the shell at LOD1 / LOD2.
     */
    anim(spec) {
      if (dry) return;
      const p = B.rootPoint(spec.x, spec.y, spec.z);
      const s = Object.assign({}, spec, { x: p.x, y: p.y, z: p.z, yaw: (spec.yaw || 0) + B.rel.yaw });
      if (farMode) {
        B.push(spec.x, spec.y, spec.z, spec.yaw || 0);
        try {
          spec.build(B, ctx.lod);
          if (spec.gondola && ctx.lod === 1) {
            const g = spec.gondola;
            for (let i = 0; i < g.n; i++) {
              const t = (spec.phase || 0) + (i / g.n) * Math.PI * 2;
              B.push(Math.cos(t) * g.R, Math.sin(t) * g.R, 0, 0);
              g.build(B, 1);
              B.pop();
            }
          }
        } finally {
          B.pop();
        }
        // `farLive` parts (the lighthouse beam) keep turning at LOD1, with no geometry of their own
        if (spec.farLive && ctx.lod === 1) {
          s.build = () => {};
          s.gondola = null;
          bakeAnim(s, GLOW_KEYS);
          out.anims.push(s);
        }
        return;
      }
      bakeAnim(s, GLOW_KEYS);
      B.tris += s.tris || 0;
      out.anims.push(s);
    },
    /** terrainY(lx, lz) — real ground (or water surface with `water`) under a lot-frame point, lot-frame y */
    terrainY(lx, lz, water) {
      const W = G.world;
      const p = B.rootPoint(lx, 0, lz);
      const wx = frame.cx + p.x * frame.c + p.z * frame.s;
      const wz = frame.cz - p.x * frame.s + p.z * frame.c;
      let gy = W && W.groundAt ? W.groundAt(wx, wz) : rec.y;
      if (!Number.isFinite(gy)) gy = rec.y;
      if (water && W && W.waterLevelAt) {
        const wl = W.waterLevelAt(wx, wz);
        if (Number.isFinite(wl) && wl > gy) gy = wl;
      }
      return gy - rec.y - B.yOff;
    },
    // sign cells are reference counted per item so unused ones can be recycled (see SignAtlas)
    sign: dry
      ? () => DRY_UV
      : (t, s) => {
          const r = atlas.sign(t, s);
          if (r.key !== undefined && !cells.has(r)) {
            cells.add(r);
            atlas.retain(r);
          }
          return r;
        },
    goods: dry
      ? () => DRY_UV
      : (kind, v) => {
          const r = atlas.goods(kind, v);
          if (r.key !== undefined && !cells.has(r)) {
            cells.add(r);
            atlas.retain(r);
          }
          return r;
        },
    facade: (k) => {
      if (!dry) materialFor('fac:' + k);
      return 'fac:' + k;
    },
    facadeTile,
    // ground height (lot frame y) under a lot-frame point: the pad inside the lot, the real
    // ground (sidewalk / road) outside it — light pools follow it
    groundY: (lx, lz) => {
      if (Math.abs(lx) <= rec.w * 0.5 && Math.abs(lz) <= rec.d * 0.5) return 0.05;
      const W = G.world;
      const wx = frame.cx + lx * frame.c + lz * frame.s;
      const wz = frame.cz - lx * frame.s + lz * frame.c;
      const gy = W && W.groundAt ? W.groundAt(wx, wz) : rec.y;
      return (Number.isFinite(gy) ? gy - rec.y : 0) + 0.05;
    },
    // ground cover under a lot-frame point ('road', 'sidewalk', 'grass', …) | null
    surface: (lx, lz) => {
      const W = G.world;
      return W && W.surfaceAt ? W.surfaceAt(frame.cx + lx * frame.c + lz * frame.s, frame.cz - lx * frame.s + lz * frame.c) : null;
    },
  };
  let ms = 0;
  let worst = 0;
  let worstStep = 0;
  let stepNo = 0;
  try {
    const gen = TYPE_BUILDERS[rec.type](ctx);
    if (gen && typeof gen.next === 'function') {
      for (;;) {
        const d0 = atlas ? atlas.drawn : 0;
        const t0 = performance.now();
        const step = gen.next();
        const dt = performance.now() - t0;
        ms += dt;
        if (atlas && atlas.drawn !== d0) {
          // first use of a sign text (canvas text rendering, cached afterwards): tracked apart
          if (!dry && dt > stats.worstSignMs) stats.worstSignMs = dt;
        } else if (dt > worst) {
          worst = dt;
          worstStep = stepNo;
        }
        stepNo++;
        if (step.done) break;
        if (!dry) yield;
      }
    }
  } catch (err) {
    reportError(err, 'landmarks', 'build ' + rec.type);
  }
  if (!dry) {
    stats.buildMs += ms;
    if (worst > stats.worstMs) stats.worstMs = worst;
    const bt = byTypeStats[rec.type] || (byTypeStats[rec.type] = { n: 0, ms: 0, worst: 0 });
    bt.n++;
    bt.ms += ms;
    if (worst > bt.worst) {
      bt.worst = worst;
      bt.worstStep = worstStep;
    }
  }
  // world-space spots
  const spots = {};
  for (const k in out.spots) spots[k] = out.spots[k].map((s) => spotToWorld(frame, s));
  if (!spots.door && out.doors.length) spots.door = [];
  if (detail) rec.spots = spots;
  if (dry) return null;
  return {
    rec, frame, detail, out, spots, colliders: B.colliders, bodies: [], offs: [], byKey: null, dyn: [],
    entity: null, paneEntities: [], pumpEntities: [], vlive: [], clerks: [], customers: [], customersDone: false, interiorIds: [], tris: B.tris, signCells: cells, lit: ctx.lit, lod: ctx.lod,
    anims: null, animGeos: null, useEntities: null, fxs: null, soaks: out.soaks.length ? out.soaks : null, big: !!rec.big,
    pos: new THREE.Vector3(frame.cx, frame.y, frame.cz), radius: Math.hypot(rec.w, rec.d) * 0.5,
  };
}

/** spots of an unbuilt landmark: a dry run of its generator (no geometry, no atlas cells) */
function computeSpots(rec) {
  const gen = buildItem(rec, null, 'dry');
  for (;;) if (gen.next().done) break;
  if (!rec.spots) rec.spots = {};
  return rec.spots;
}

function structureEntity(item) {
  const rec = item.rec;
  return {
    type: 'structure', name: rec.name || '施設', poi: rec.poi, landmark: item, pos: item.pos, radius: item.radius,
    alive: true, dynamic: false, material: 'concrete',
    takeDamage(amount, info) {
      if (info && info.point) breakNearPoint(item, info.point, 1.4, info);
      return 0;
    },
    onBreak(info) {
      if (info && info.point) breakNearPoint(item, info.point, 1.6, info);
      return false;
    },
  };
}

function paneEntity(item, pane) {
  const e = {
    type: 'structure', name: 'ガラス', material: 'glass', poi: item.rec.poi, landmark: item, pane,
    pos: new THREE.Vector3(pane.wx, pane.wy, pane.wz), radius: Math.max(pane.w, pane.h) * 0.5, alive: true, dynamic: false,
    takeDamage(amount, info) {
      breakPane(item, pane, info);
      return 0;
    },
    onBreak(info) {
      breakPane(item, pane, info);
      return true;
    },
  };
  return e;
}

function pumpEntity(item, pump) {
  const e = {
    type: 'structure', name: '給油機', material: 'metal', poi: item.rec.poi, landmark: item, pump,
    pos: new THREE.Vector3(pump.wx, pump.wy, pump.wz), radius: 1.2, alive: true, dynamic: false,
    health: 40, maxHealth: 40, flammable: true, explosive: true, collider: null, registered: false,
    takeDamage(amount, info) {
      if (pump.broken) return 0;
      e.health -= amount || 0;
      if (e.health <= 0 || (info && (info.type === 'explosion' || info.type === 'fire'))) explodePump(item, pump, info);
      return amount || 0;
    },
    ignite() {
      explodePump(item, pump, { type: 'fire' });
    },
    onBreak(info) {
      explodePump(item, pump, info);
      return true;
    },
  };
  return e;
}

/** finalizeItem — world records for panes / doors / shutters / pumps / vehicles / rooms, dynamic meshes, interiors */
function finalizeItem(item, chunk) {
  const f = item.frame;
  const rec = item.rec;
  item.chunk = chunk;
  item.entity = structureEntity(item);
  for (const p of item.out.panes) {
    toWorld(f, p.x, p.y, p.z, _w);
    p.wx = _w[0];
    p.wy = _w[1];
    p.wz = _w[2];
    // outward normal in the world (lot-frame dir → world), for glass shards / decals
    const lx = p.dir === 'e' ? 1 : p.dir === 'w' ? -1 : 0;
    const lz = p.dir === 's' ? 1 : p.dir === 'n' ? -1 : 0;
    p.nx = lx * f.c + lz * f.s;
    p.nz = -lx * f.s + lz * f.c;
    p.key = rec.key + ':p' + p.id;
    p.cols = null;
    item.paneEntities.push(paneEntity(item, p));
    if (stillBroken(brokenPanes, p.key)) collapsePane(item, p);
  }
  for (const d of item.out.doors) {
    toWorld(f, d.x, d.y, d.z, _w);
    d.wx = _w[0];
    d.wy = _w[1];
    d.wz = _w[2];
    d.key = rec.key + ':d' + d.id;
    d.t = 0;
    d.want = false;
    d.cols = null;
    d.broken = stillBroken(brokenPanes, d.key);
    d.leaves = [];
    if (!d.broken && item.detail) {
      for (let i = 0; i < 2; i++) {
        const m = new THREE.Mesh(unitBox, leafMat);
        m.castShadow = false;
        m.receiveShadow = false;
        m.name = 'lm:door';
        m.scale.set(d.w * 0.5 - 0.03, d.h - 0.06, 0.05);
        m.rotation.y = f.yaw + (d.dir === 'e' || d.dir === 'w' ? Math.PI / 2 : 0);
        chunk.group.add(m);
        d.leaves.push(m);
        item.dyn.push(m);
      }
      placeDoor(item, d);
    }
  }
  for (const s of item.out.shutters) {
    toWorld(f, s.x, s.y, s.z, _w);
    s.wx = _w[0];
    s.wy = _w[1];
    s.wz = _w[2];
    s.t = s.open ? 1 : 0;
    s.want = false;
    s.col = null;
    if (!s.fixed && item.detail) {
      const m = new THREE.Mesh(unitBox, shutterMat);
      m.castShadow = true;
      m.receiveShadow = true;
      m.name = 'lm:shutter';
      m.rotation.y = f.yaw;
      chunk.group.add(m);
      s.mesh = m;
      item.dyn.push(m);
      placeShutter(item, s);
    }
  }
  for (const p of item.out.pumps) {
    toWorld(f, p.x, p.y, p.z, _w);
    p.wx = _w[0];
    p.wy = _w[1];
    p.wz = _w[2];
    p.key = rec.key + ':g' + p.id;
    const e = pumpEntity(item, p);
    item.pumpEntities.push(e);
    if (stillBroken(brokenPumps, p.key)) collapsePump(item, p, true);
  }
  for (const v of item.out.vehicles) {
    toWorld(f, v.x, v.y || 0, v.z, _w);
    item.vlive.push({ spot: v, x: _w[0], y: v.y !== undefined ? _w[1] : NaN, z: _w[2], yaw: f.yaw + (v.yaw || 0), v: null, taken: false });
  }
  // stage 2: rotating parts and interaction points (LOD0; `farLive` parts also at LOD1)
  if (item.detail || item.out.anims.length) {
    if (item.out.anims.length) {
      try {
        makeAnims(item, chunk, makeMesh);
      } catch (err) {
        reportError(err, 'landmarks', 'anims');
      }
    }
    if (item.out.uses.length) makeUses(item);
  }
  // interiors
  if (G.interiors && typeof G.interiors.register === 'function') {
    for (let i = 0; i < item.out.rooms.length; i++) {
      const r = item.out.rooms[i];
      const def = {
        id: rec.key + ':r' + i, poi: rec.poi, type: rec.type, name: r.name || rec.name, landmark: item, open: !!r.open,
        frame: f, bounds: { x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1, y0: (r.y0 || 0) - 0.5, y1: (r.y0 || 0) + r.h + 0.4 },
        light: { x: 0, y: 0, z: 0 }, door: null, clerk: null, counter: null, preset: r.preset || 'clerk',
      };
      toWorld(f, (r.x0 + r.x1) * 0.5, (r.y0 || 0) + r.h - 0.35, (r.z0 + r.z1) * 0.5, _w);
      def.light.x = _w[0];
      def.light.y = _w[1];
      def.light.z = _w[2];
      const pickIn = (list) => {
        if (!list) return null;
        for (const s of list) {
          localOf(f, s.x, s.z, _l);
          if (_l.x >= r.x0 - 2.5 && _l.x <= r.x1 + 2.5 && _l.z >= r.z0 - 2.5 && _l.z <= r.z1 + 2.5) return s;
        }
        return null;
      };
      def.door = pickIn(item.spots.door);
      def.clerk = pickIn(item.spots.clerk);
      def.counter = pickIn(item.spots.counter);
      try {
        G.interiors.register(def);
        item.interiorIds.push(def.id);
      } catch (err) {
        reportError(err, 'landmarks', 'interiors.register');
      }
    }
  }
  rec.item = item;
}

function placeDoor(item, d) {
  const f = item.frame;
  const open = d.t * (d.w * 0.5 - 0.05);
  for (let i = 0; i < d.leaves.length; i++) {
    const side = i === 0 ? -1 : 1;
    const off = side * (d.w * 0.25 + open);
    const lx = d.dir === 's' || d.dir === 'n' ? d.x + off : d.x;
    const lz = d.dir === 's' || d.dir === 'n' ? d.z : d.z + off;
    toWorld(f, lx, d.y, lz, _w);
    d.leaves[i].position.set(_w[0], _w[1], _w[2]);
    d.leaves[i].updateMatrix();
  }
}

function placeShutter(item, s) {
  const f = item.frame;
  const visible = Math.max(0.06, s.h * (1 - s.t));
  toWorld(f, s.x, (s.yOff || 0) + s.h - visible * 0.5, s.z, _w);
  s.mesh.scale.set(s.w, visible, 0.08);
  s.mesh.position.set(_w[0], _w[1], _w[2]);
  s.mesh.updateMatrix();
}

// ------------------------------------------------------------------------------------------------
// breaking things
// ------------------------------------------------------------------------------------------------

function collapseRange(mesh, first, count, x, y, z) {
  if (!mesh) return;
  const pos = mesh.geometry.getAttribute('position');
  if (!pos) return;
  for (let i = first; i < first + count && i < pos.count; i++) pos.setXYZ(i, x, y, z);
  pos.needsUpdate = true;
}

function collapsePane(item, p) {
  p.broken = true;
  const mesh = item.byKey ? item.byKey.get('glass') : null;
  collapseRange(mesh, p.first, 4, p.wx, p.wy, p.wz);
  collapseRange(mesh, p.first2, 4, p.wx, p.wy, p.wz);
  if (p.cols) {
    for (const c of p.cols) G.physics.remove(c);
    p.cols = null;
  }
}

const stim = { kind: 'vandalism', pos: null, radius: 22, intensity: 0.5, source: null };
const breakEv = { prop: null, kind: 'glass', pos: null, info: null };
// a shop-window pane as `G.destruction` expects it on `prop:break` (plain object, no `type`, no
// `material`): it adds shards, glints, a glass decal and the shop alarm
const glassEv = { x: 0, y: 0, z: 0, w: 1, h: 1, nx: 0, nz: 1, pos: null, poi: null, landmark: null, entity: null };

/** prop:break for a shattered pane / glass door; n = the pane's outward world normal */
function glassBreakEvent(item, x, y, z, w, h, nx, nz, pos, info, entity) {
  glassEv.x = x;
  glassEv.y = y;
  glassEv.z = z;
  glassEv.w = w;
  glassEv.h = h;
  // shards fall on the far side from the hit (inside when hit from the street)
  const d = info && info.dir;
  const s = d && Number.isFinite(d.x) && d.x * nx + d.z * nz > 0 ? 1 : -1;
  glassEv.nx = (nx || 0) * s;
  glassEv.nz = (Number.isFinite(nz) ? nz : 1) * s;
  glassEv.pos = pos;
  glassEv.poi = item.rec.poi;
  glassEv.landmark = item;
  glassEv.entity = entity || null;
  breakEv.prop = glassEv;
  breakEv.pos = pos;
  breakEv.info = info || null;
  G.events.emit('prop:break', breakEv);
}

function breakPane(item, p, info) {
  if (p.broken) return false;
  collapsePane(item, p);
  markBroken(brokenPanes, p.key);
  stats.broken++;
  const e = item.paneEntities[p.id] || null;
  const pos = e ? e.pos : _v.set(p.wx, p.wy, p.wz);
  try {
    if (G.particles) G.particles.emit('glass', pos, { count: Math.min(40, Math.round(8 + p.w * p.h * 4)), scale: Math.max(0.6, Math.min(2.5, p.w * 0.5)) });
    if (G.audio) G.audio.play('glass_break', { pos });
    stim.pos = pos;
    stim.source = info ? info.instigator || info.source || null : null;
    G.events.emit('stimulus', stim);
    glassBreakEvent(item, p.wx, p.wy, p.wz, p.w, p.h, p.nx, p.nz, pos, info, e);
  } catch (err) {
    reportError(err, 'landmarks', 'breakPane fx');
  }
  return true;
}

function breakDoor(item, d, info) {
  if (d.broken) return false;
  d.broken = true;
  markBroken(brokenPanes, d.key);
  stats.broken++;
  for (const m of d.leaves) m.visible = false;
  removeDoorColliders(d);
  try {
    _v.set(d.wx, d.wy, d.wz);
    if (G.particles) G.particles.emit('glass', _v, { count: 30, scale: 1.4 });
    if (G.audio) G.audio.play('glass_break', { pos: _v });
    stim.pos = _v;
    stim.source = info ? info.instigator || info.source || null : null;
    G.events.emit('stimulus', stim);
    const f = item.frame;
    const lx = d.dir === 'e' ? 1 : d.dir === 'w' ? -1 : 0;
    const lz = d.dir === 's' ? 1 : d.dir === 'n' ? -1 : 0;
    glassBreakEvent(item, d.wx, d.wy, d.wz, d.w, d.h, lx * f.c + lz * f.s, -lx * f.s + lz * f.c, _v, info, item.entity);
  } catch (err) {
    reportError(err, 'landmarks', 'breakDoor fx');
  }
  return true;
}

/** break the nearest intact pane / door within r of a world point */
function breakNearPoint(item, point, r, info) {
  let best = null;
  let bd = r * r;
  let kind = 0;
  for (const p of item.out.panes) {
    if (p.broken) continue;
    const d = (p.wx - point.x) ** 2 + (p.wy - point.y) ** 2 + (p.wz - point.z) ** 2;
    const reach = bd + (p.w * p.w + p.h * p.h) * 0.25;
    if (d < reach && (!best || d < bd)) {
      best = p;
      bd = d;
      kind = 1;
    }
  }
  for (const d of item.out.doors) {
    if (d.broken) continue;
    const dd = (d.wx - point.x) ** 2 + (d.wy - point.y) ** 2 + (d.wz - point.z) ** 2;
    if (dd < bd + d.w * d.w * 0.25) {
      best = d;
      bd = dd;
      kind = 2;
    }
  }
  if (kind === 1) return breakPane(item, best, info);
  if (kind === 2) return breakDoor(item, best, info);
  return false;
}

function collapsePump(item, p, silent) {
  p.broken = true;
  const m1 = item.byKey ? item.byKey.get('metal_painted') : null;
  collapseRange(m1, p.first, p.count, p.wx, p.wy - 0.9, p.wz);
  const m2 = item.byKey ? item.byKey.get('int_glow') : null;
  collapseRange(m2, p.glowFirst, p.glowCount, p.wx, p.wy - 0.9, p.wz);
  const e = item.pumpEntities[p.id];
  if (e) {
    if (e.collider) {
      // the pump collider also sits in item.bodies: take it out, or removeBodies() would remove a
      // stale handle later — Rapier reuses the slot, and that would unmap someone else's collider
      const bi = item.bodies.indexOf(e.collider);
      if (bi >= 0) item.bodies.splice(bi, 1);
      G.physics.remove(e.collider);
      e.collider = null;
    }
    if (e.registered) {
      e.registered = false;
      try {
        G.entities.remove(e);
      } catch (_err) {
        /* ignore */
      }
    }
    e.alive = false;
  }
  // burnt stump
  if (item.chunk) {
    const stump = new THREE.Mesh(stumpGeo, stumpMat);
    stump.position.set(p.wx, p.wy - 0.55, p.wz);
    stump.rotation.y = item.frame.yaw;
    stump.castShadow = true;
    stump.updateMatrix();
    stump.matrixAutoUpdate = false;
    item.chunk.group.add(stump);
    item.dyn.push(stump);
  }
  void silent;
}

function explodePump(item, p, info) {
  if (p.broken) return false;
  collapsePump(item, p, false);
  markBroken(brokenPumps, p.key);
  stats.pumpsBlown++;
  _v.set(p.wx, p.wy, p.wz);
  const instigator = info ? info.instigator || (info.source && info.source.driver) || null : null;
  try {
    if (G.combat && typeof G.combat.explode === 'function') G.combat.explode(_v, { radius: 7.5, damage: 70, force: 7000, fire: true, size: 1.4, instigator, source: item.entity });
    else {
      if (G.fx && G.fx.explosion) G.fx.explosion(_v, 1.4);
      if (G.physics && G.physics.applyExplosion) G.physics.applyExplosion(_v, 7.5, 7000);
      G.events.emit('explosion', { pos: _v, radius: 7.5, damage: 70, instigator });
    }
    if (G.fire && typeof G.fire.ignite === 'function') G.fire.ignite({ x: p.wx, y: p.wy - 0.6, z: p.wz }, { size: 1.6, instigator });
    if (G.decals && G.decals.add) G.decals.add('scorch', { x: p.wx, y: item.frame.y + 0.02, z: p.wz }, { x: 0, y: 1, z: 0 }, 4.5);
    stim.kind = 'explosion';
    stim.pos = _v;
    stim.source = instigator;
    G.events.emit('stimulus', stim);
    stim.kind = 'vandalism';
    breakEv.prop = item.pumpEntities[p.id] || item.entity;
    breakEv.kind = 'metal';
    breakEv.pos = _v;
    breakEv.info = info || null;
    G.events.emit('prop:break', breakEv);
    breakEv.kind = 'glass';
  } catch (err) {
    reportError(err, 'landmarks', 'explodePump');
  }
  return true;
}

// ------------------------------------------------------------------------------------------------
// physics
// ------------------------------------------------------------------------------------------------

function paneDesc(R, p, hz) {
  const vert = p.dir === 'e' || p.dir === 'w';
  return vert ? R.ColliderDesc.cuboid(hz, p.h * 0.5, p.w * 0.5) : R.ColliderDesc.cuboid(p.w * 0.5, p.h * 0.5, hz);
}

function paneGroups(P) {
  const Gr = P.GROUPS;
  const filter = PANE_FILTER.map((n) => Gr[n] || 0);
  return P.mask([Gr.STATIC], filter);
}

function createPaneColliders(item, p, entity, onVehicle) {
  const P = G.physics;
  const R = P.RAPIER;
  const pos = { x: p.wx, y: p.wy, z: p.wz };
  const rot = item.frame.yaw;
  const solid = P.addStatic(paneDesc(R, p, 0.03), { pos, rot, entity, groups: paneGroups(P) });
  const sensor = P.addStatic(paneDesc(R, p, 0.45).setSensor(true), { pos, rot, entity, groups: P.mask([P.GROUPS.SENSOR], [P.GROUPS.VEHICLE]) });
  const off = P.onTrigger(sensor, (other, info) => {
    if (!info || !info.entered || !other || other.type !== 'vehicle') return;
    const sp = Math.abs(other.speed || 0);
    if (sp < 2.2) return;
    onVehicle({ type: 'collision', source: other, instigator: other.driver || null, impulse: sp * 1000, point: pos });
  });
  item.offs.push(off);
  return [solid, sensor];
}

function removeDoorColliders(d) {
  if (!d.cols) return;
  for (const c of d.cols) G.physics.remove(c);
  d.cols = null;
}

function createBodies(item) {
  const P = G.physics;
  if (!P || !P.RAPIER || !P.addStatic) return;
  const R = P.RAPIER;
  const f = item.frame;
  for (const spec of item.colliders) {
    toWorld(f, spec.x, spec.y, spec.z, _w);
    const desc = R.ColliderDesc.cuboid(spec.hx, spec.hy, spec.hz);
    let entity = item.entity;
    const pump = spec.pump !== undefined ? item.out.pumps[spec.pump] : null;
    if (pump) {
      if (pump.broken) continue;
      entity = item.pumpEntities[spec.pump];
    }
    // `soft` colliders (konbini bollards, low kerbs) stop characters but let vehicles plough through
    let rot = f.yaw + (spec.yaw || 0);
    if (spec.q) {
      // oriented collider: world q = qY(frame yaw) * spec.q
      const sh = Math.sin(f.yaw * 0.5);
      const ch = Math.cos(f.yaw * 0.5);
      const [qx, qy, qz, qw] = spec.q;
      _qr.x = ch * qx + sh * qz;
      _qr.y = ch * qy + sh * qw;
      _qr.z = ch * qz - sh * qx;
      _qr.w = ch * qw - sh * qy;
      rot = _qr;
    } else if (spec.tiltZ) {
      // ramp: yaw about Y, then a tilt about the lot-frame z axis (q = qYaw * qTiltZ)
      const hy2 = rot * 0.5;
      const hz2 = spec.tiltZ * 0.5;
      _qr.x = Math.sin(hy2) * Math.sin(hz2);
      _qr.y = Math.cos(hz2) * Math.sin(hy2);
      _qr.z = Math.cos(hy2) * Math.sin(hz2);
      _qr.w = Math.cos(hy2) * Math.cos(hz2);
      rot = _qr;
    }
    const c = P.addStatic(desc, { pos: { x: _w[0], y: _w[1], z: _w[2] }, rot, entity, groups: spec.soft ? paneGroups(P) : undefined });
    item.bodies.push(c);
    stats.colliders++;
    if (pump) {
      entity.collider = c;
      entity.pos.set(_w[0], _w[1], _w[2]);
      item.offs.push(
        P.onContact(
          c,
          (other, info) => {
            if (pump.broken) return;
            const imp = info && info.impulse ? info.impulse : 0;
            const sp = other && other.type === 'vehicle' ? Math.abs(other.speed || 0) : 0;
            if (imp > PUMP_IMPULSE || sp > 9) explodePump(item, pump, { type: 'collision', source: other, instigator: other && other.driver ? other.driver : null, impulse: imp, point: info ? info.point : null });
          },
          { minImpulse: 400 }
        )
      );
      if (!entity.registered && G.entities && G.entities.add) {
        try {
          G.entities.add(entity);
          entity.registered = true;
        } catch (_err) {
          /* ignore */
        }
      }
    }
  }
  for (const p of item.out.panes) {
    if (p.broken) continue;
    const e = item.paneEntities[p.id];
    p.cols = createPaneColliders(item, p, e, (info) => breakPane(item, p, info));
    stats.colliders += 2;
  }
  for (const d of item.out.doors) {
    if (d.broken || d.t > 0.4) continue;
    d.cols = createPaneColliders(item, d, item.entity, (info) => breakDoor(item, d, info));
  }
  for (const s of item.out.shutters) {
    if (s.fixed || s.t > 0.3) continue;
    createShutterCollider(item, s);
  }
}

function createShutterCollider(item, s) {
  const P = G.physics;
  if (!P || !P.RAPIER || s.col) return;
  const desc = P.RAPIER.ColliderDesc.cuboid(s.w * 0.5, s.h * 0.5, 0.06);
  s.col = P.addStatic(desc, { pos: { x: s.wx, y: s.wy, z: s.wz }, rot: item.frame.yaw, entity: item.entity });
}

function removeBodies(item) {
  const P = G.physics;
  for (const off of item.offs) {
    try {
      off();
    } catch (_err) {
      /* ignore */
    }
  }
  item.offs.length = 0;
  if (P) {
    for (const c of item.bodies) P.remove(c);
    for (const p of item.out.panes) {
      if (p.cols) for (const c of p.cols) P.remove(c);
      p.cols = null;
    }
    for (const d of item.out.doors) removeDoorColliders(d);
    for (const s of item.out.shutters) {
      if (s.col) P.remove(s.col);
      s.col = null;
    }
  }
  item.bodies.length = 0;
  for (const e of item.pumpEntities) {
    e.collider = null;
    if (e.registered) {
      e.registered = false;
      try {
        G.entities.remove(e);
      } catch (_err) {
        /* ignore */
      }
    }
  }
}

// ------------------------------------------------------------------------------------------------
// vehicles / clerks near the player
// ------------------------------------------------------------------------------------------------

function updateVehicles(item, d2) {
  const V = G.vehicles;
  if (!V || typeof V.spawn !== 'function') return;
  const near = d2 < 130 * 130;
  const far = d2 > 210 * 210;
  const player = G.player;
  for (const slot of item.vlive) {
    if (slot.v) {
      const v = slot.v;
      const gone = !v.alive || v.wrecked || v.driver || (v.pos && (v.pos.x - slot.x) ** 2 + (v.pos.z - slot.z) ** 2 > 6);
      if (gone) {
        slot.taken = true; // someone took it (or it died): the slot stays empty for the session
        slot.v = null;
        continue;
      }
      if (far) {
        try {
          V.despawn(v);
        } catch (err) {
          reportError(err, 'landmarks', 'despawn');
        }
        slot.v = null;
      }
      continue;
    }
    if (!near || slot.taken || !item.physicsOn) continue;
    if (player && player.pos && (player.pos.x - slot.x) ** 2 + (player.pos.z - slot.z) ** 2 < 36) continue;
    const ids = slot.spot.ids;
    const id = ids[Math.floor(Math.random() * ids.length)];
    try {
      const o = { pos: { x: slot.x, z: slot.z }, yaw: slot.yaw, parked: true, locked: slot.spot.kind === 'display', seed: (item.rec.seed + slot.spot.x * 7) >>> 0, engineOn: false };
      if (Number.isFinite(slot.y)) o.pos.y = slot.y;
      const v = V.spawn(id, o);
      if (v) {
        slot.v = v;
        v.landmarkSpot = item.rec.key;
        stats.vehicles++;
      } else slot.taken = true;
    } catch (err) {
      reportError(err, 'landmarks', 'spawn ' + id);
      slot.taken = true;
    }
  }
}

function releaseVehicles(item) {
  const V = G.vehicles;
  for (const slot of item.vlive) {
    const v = slot.v;
    slot.v = null;
    if (!v || !V) continue;
    const moved = !v.alive || v.driver || (v.pos && (v.pos.x - slot.x) ** 2 + (v.pos.z - slot.z) ** 2 > 6);
    if (moved) continue;
    try {
      V.despawn(v);
    } catch (_err) {
      /* ignore */
    }
  }
}

function updateClerks(item, d2) {
  if (!landmarks.spawnClerks || !G.npcs || typeof G.npcs.spawn !== 'function' || !G.interiors) return;
  const near = d2 < 55 * 55 && item.physicsOn;
  const far = d2 > 90 * 90;
  for (const id of item.interiorIds) {
    const def = G.interiors.defs ? G.interiors.defs.get(id) : null;
    if (!def || !def.clerk) continue;
    if (def.clerkNpc) {
      // a killed / fled shopkeeper is not replaced while the player is around (the shop stays
      // unattended: `clerkNpc.alive === false`); everything is reset once the player has left
      if (far) {
        try {
          G.npcs.despawn(def.clerkNpc);
        } catch (_err) {
          /* ignore */
        }
        def.clerkNpc = null;
      }
      continue;
    }
    if (!near || def.clerkFailed) continue;
    try {
      const n = G.npcs.spawn({ pos: { x: def.clerk.x, y: def.clerk.y, z: def.clerk.z }, yaw: def.clerk.yaw, preset: def.preset || 'clerk', behavior: 'idle', persistent: true, seed: hashString(def.id) });
      if (n) {
        def.clerkNpc = n;
        n.isClerk = true;
        n.workplace = def.poi;
        stats.clerks++;
      } else def.clerkFailed = true;
    } catch (err) {
      def.clerkFailed = true;
      reportError(err, 'landmarks', 'clerk');
    }
  }
}

// customers browsing inside (per type, at the generator's `browse` spots)
const CUSTOMERS = { convenience_store: 2, clothing_shop: 2, bank: 2, casino: 3, hospital: 2, gun_shop: 1, car_dealer: 1, gas_station: 1 };

function updateCustomers(item, d2) {
  const list = item.customers;
  const far = d2 > 80 * 80;
  if (far) {
    for (let i = 0; i < list.length; i++) {
      try {
        G.npcs.despawn(list[i]);
      } catch (_err) {
        /* ignore */
      }
    }
    list.length = 0;
  }
  if (far) item.customersDone = false;
  if (!landmarks.spawnCustomers || item.customersDone || !G.npcs || typeof G.npcs.spawn !== 'function') return;
  if (!(d2 < 45 * 45 && item.physicsOn)) return;
  const spots = item.rec.spots && item.rec.spots.browse;
  const want = Math.min(CUSTOMERS[item.rec.type] || 0, spots ? spots.length : 0);
  item.customersDone = true;
  if (!want) return;
  // a different handful of spots / faces on every visit (gameplay randomness)
  const idx = [];
  for (let i = 0; i < spots.length; i++) idx.push(i);
  for (let i = 0; i < want; i++) {
    const j = i + Math.floor(Math.random() * (idx.length - i));
    const t = idx[i];
    idx[i] = idx[j];
    idx[j] = t;
    const sp = spots[idx[i]];
    try {
      const n = G.npcs.spawn({ pos: { x: sp.x, y: sp.y, z: sp.z }, yaw: sp.yaw, behavior: 'idle', persistent: true, seed: (Math.random() * 1e9) | 0 });
      if (!n) break;
      n.isCustomer = true;
      n.shopAt = item.rec.poi;
      list.push(n);
      stats.customers++;
    } catch (err) {
      reportError(err, 'landmarks', 'customer');
      break;
    }
  }
}

function releaseCustomers(item) {
  for (const n of item.customers) {
    try {
      if (G.npcs) G.npcs.despawn(n);
    } catch (_err) {
      /* ignore */
    }
  }
  item.customers.length = 0;
  item.customersDone = false;
}

function releaseClerks(item) {
  if (!G.interiors || !G.interiors.defs) return;
  for (const id of item.interiorIds) {
    const def = G.interiors.defs.get(id);
    if (def && def.clerkNpc) {
      try {
        if (G.npcs) G.npcs.despawn(def.clerkNpc);
      } catch (_err) {
        /* ignore */
      }
      def.clerkNpc = null;
    }
  }
}

// ------------------------------------------------------------------------------------------------
// doors / shutters
// ------------------------------------------------------------------------------------------------

const isOpener = (e) => e.type === 'player' || e.type === 'npc';

function updateDoors(item, dt) {
  const P = G.physics;
  for (const d of item.out.doors) {
    if (d.broken || !d.leaves.length) continue;
    _v.set(d.wx, d.wy, d.wz);
    let want = false;
    const pl = G.player;
    if (pl && pl.pos && pl.state !== 'vehicle' && (pl.pos.x - d.wx) ** 2 + (pl.pos.z - d.wz) ** 2 < 2.6 * 2.6) want = true;
    if (!want && G.entities && G.entities.query) {
      G.entities.query(_v, 2.4, isOpener, _q);
      want = _q.length > 0;
      _q.length = 0;
    }
    const prev = d.t;
    d.t = Math.max(0, Math.min(1, d.t + (want ? 1 : -1) * dt * 2.2));
    if (d.t !== prev) {
      placeDoor(item, d);
      if (d.t > 0.4 && d.cols) removeDoorColliders(d);
      else if (d.t <= 0.05 && !d.cols && item.physicsOn && P) d.cols = createPaneColliders(item, d, item.entity, (info) => breakDoor(item, d, info));
      if (prev === 0 && d.t > 0 && G.audio) G.audio.play('door_open', { pos: _v, volume: 0.5 });
    }
  }
}

function updateShutters(item, dt) {
  const V = G.vehicles;
  const f = item.frame;
  for (const s of item.out.shutters) {
    if (s.fixed || !s.mesh) continue;
    let want = false;
    // any vehicle (or the player on foot) in front of the bay, within 14 m
    if (V && V.list) {
      for (let i = 0; i < V.list.length && !want; i++) {
        const v = V.list[i];
        if (!v || !v.pos) continue;
        localOf(f, v.pos.x, v.pos.z, _l);
        if (Math.abs(_l.x - s.x) < 5.5 && _l.z > s.z - 6 && _l.z < s.z + 14) want = true;
      }
    }
    if (!want && G.player && G.player.pos) {
      localOf(f, G.player.pos.x, G.player.pos.z, _l);
      if (Math.abs(_l.x - s.x) < 3.5 && _l.z > s.z - 6 && _l.z < s.z + 5) want = true;
    }
    const prev = s.t;
    s.t = Math.max(0, Math.min(1, s.t + (want ? 1 : -1) * dt * 0.7));
    if (s.t !== prev) {
      placeShutter(item, s);
      if (s.t > 0.3 && s.col) {
        G.physics.remove(s.col);
        s.col = null;
      } else if (s.t <= 0.05 && !s.col && item.physicsOn) createShutterCollider(item, s);
      if (prev === 0 && s.t > 0 && G.audio) G.audio.play('door_open', { pos: _v.set(s.wx, s.wy, s.wz), volume: 0.6, pitch: 0.6 });
    }
  }
}

// ------------------------------------------------------------------------------------------------
// chunk lifecycle
// ------------------------------------------------------------------------------------------------

function makeMesh(key, bucket) {
  const geo = bucket.toGeometry();
  const mesh = new THREE.Mesh(geo, materialFor(key));
  mesh.name = 'lm:' + key;
  mesh.castShadow = !NO_SHADOW.has(key) && !INTERIOR_KEYS.has(key);
  mesh.receiveShadow = key !== 'glass' && key !== 'glass_far';
  mesh.matrixAutoUpdate = false;
  if (key === 'glass') mesh.renderOrder = 2;
  else if (key === 'int_shade' || key === 'ext_pool') mesh.renderOrder = 1;
  if (key === 'ext_pool') mesh.visible = U.uPoolK.value > 0.01;
  return mesh;
}

function disposeChunk(chunk) {
  const d = chunk.data ? chunk.data.landmarks : null;
  if (!d) return;
  for (const item of d.items) {
    removeBodies(item);
    releaseVehicles(item);
    releaseClerks(item);
    releaseCustomers(item);
    disposeUses(item);
    disposeAnims(item);
    disposeFx(item);
    if (item.signCells) {
      if (atlas) for (const r of item.signCells) atlas.release(r);
      item.signCells = null;
    }
    if (G.interiors && G.interiors.unregister) for (const id of item.interiorIds) G.interiors.unregister(id);
    if (shopEntity && shopEntity.landmark === item) closeShop();
    if (serviceEntity && serviceEntity.landmark === item) closeService();
    for (const m of item.dyn) {
      if (m.parent) m.parent.remove(m);
    }
    item.dyn.length = 0;
    if (item.rec.item === item) item.rec.item = null;
    const ai = active.indexOf(item);
    if (ai >= 0) active.splice(ai, 1);
  }
  for (const m of d.meshes) {
    if (m.parent) m.parent.remove(m);
    m.geometry.dispose();
  }
  const ci = chunkDatas.indexOf(d);
  if (ci >= 0) chunkDatas.splice(ci, 1);
  delete chunk.data.landmarks;
}

const CULL_WITH_FURN = ['int_shade', 'int_print', 'int_screen'];
/** hide interior furniture + contact shadows of chunks whose interiors are far from the camera */
function cullInteriors() {
  const cam = G.camera;
  if (!cam) return;
  const cp = cam.position;
  for (let i = 0; i < chunkDatas.length; i++) {
    const d = chunkDatas[i];
    const furn = d.byKey.get('int_furn');
    if (!furn) continue;
    const bs = furn.geometry.boundingSphere;
    const dist = Math.hypot(bs.center.x - cp.x, bs.center.y - cp.y, bs.center.z - cp.z) - bs.radius;
    const show = dist < (furn.visible ? INT_HIDE : INT_HIDE - 12);
    if (furn.visible !== show) {
      furn.visible = show;
      for (let k = 0; k < CULL_WITH_FURN.length; k++) {
        const m = d.byKey.get(CULL_WITH_FURN[k]);
        if (m) m.visible = show;
      }
    }
  }
}

export const landmarks = registerSystem({
  name: 'landmarks',
  order: 56,
  stub: false,

  /** spawn clerk NPCs at counters (default: off in test mode) */
  spawnClerks: true,
  /** spawn a few browsing customers inside shops (default: off in test mode) */
  spawnCustomers: true,
  /** spawn display / service vehicles near landmarks (default: off in test mode) */
  spawnVehicles: true,
  /** look tuning: interior emissive fill, sign back-light and glow strength by day / night */
  tune: { poolNight: 0.8,
    fillDay: 0.46, fillNight: 0.3, ambDay: 0.15, ambNight: 1, dirDay: 0.15, dirNight: 0.3, signDay: 0.08, signNight: 2.0, glowDay: 0.85, glowNight: 1.4 },

  provider: {
    name: 'landmarks',
    order: 56,
    /** chunks whose far LOD shows a great landmark: loading screens wait for them (G.chunks.setDeferFar) */
    farLandmark(chunk) {
      ensureIndex();
      const recs = byChunk.get(chunk.cx * PER_SIDE + chunk.cz);
      return !!recs && recs.some((r) => GREAT_FAR.has(r.type));
    },

    *setLOD(chunk, lod) {
      ensureIndex();
      disposeChunk(chunk);
      const recs = byChunk.get(chunk.cx * PER_SIDE + chunk.cz);
      if (lod < 0 || lod > 2 || !recs || !recs.length) return;
      if (lod === 2 && !recs.some((r) => GREAT_FAR.has(r.type))) return;
      const detail = lod === 0;
      const d = { lod, meshes: [], items: [], byKey: new Map() };
      chunk.data.landmarks = d;
      const buckets = new Map();
      for (const rec of recs) {
        if (lod === 1 && !SHELL_TYPES.has(rec.type)) continue;
        if (lod === 2 && !GREAT_FAR.has(rec.type)) continue;
        const item = yield* buildItem(rec, buckets, detail ? 'full' : lod === 1 ? 'far' : 'far2');
        if (item) d.items.push(item);
        yield;
      }
      for (const [key, bucket] of buckets) {
        if (bucket.empty) continue;
        const mesh = makeMesh(key, bucket);
        d.meshes.push(mesh);
        d.byKey.set(key, mesh);
        chunk.group.add(mesh);
        stats.meshes++;
        yield;
      }
      for (const item of d.items) {
        item.byKey = d.byKey;
        item.lod = lod;
        item.physicsOn = false;
        try {
          finalizeItem(item, chunk);
        } catch (err) {
          reportError(err, 'landmarks', 'finalize');
        }
        active.push(item);
      }
      chunkDatas.push(d);
      if (detail) stats.built0++;
      else if (lod === 1) stats.built1++;
      else stats.built2++;
      if (atlas) atlas.flush();
    },
    setPhysics(chunk, on) {
      const d = chunk.data ? chunk.data.landmarks : null;
      if (!d) return;
      for (const item of d.items) {
        // big landmarks (airport, port, base …) follow the player distance instead (update)
        if (item.big) continue;
        removeBodies(item);
        item.physicsOn = !!on;
        if (on) {
          try {
            createBodies(item);
          } catch (err) {
            reportError(err, 'landmarks', 'setPhysics');
          }
        }
      }
    },
  },

  /** every landmark record (poi, lot, type, w, d, yaw, ...) */
  get list() {
    ensureIndex();
    return records;
  },
  /** built items by POI id (compatibility with the stub's `built` map) */
  get built() {
    const m = new Map();
    for (const it of active) m.set(it.rec.key, it);
    return m;
  },
  LANDMARK_POI_TYPES,
  /** the sign atlas (SignAtlas | null until the first landmark is built): `sign`, `retain`, `release` */
  get atlas() {
    return atlas;
  },

  /**
   * get(poiOrId) → {poi, type, name, bounds {cx, cz, y, yaw, w, d}, spots, built, interiors} | null.
   * `spots` (world {x, y, z, yaw, kind} lists by kind: door, clerk, counter, bay, pump,
   * helipad, wait, deck) are computed on demand when the landmark is not built yet.
   */
  get(poiOrId) {
    ensureIndex();
    const rec = byId.get(typeof poiOrId === 'string' ? poiOrId : poiOrId && poiOrId.id);
    if (!rec) return null;
    if (!rec.spots) this.spots(rec.poi.id);
    return {
      poi: rec.poi, type: rec.type, name: rec.name, lot: rec.lot,
      bounds: { cx: rec.cx, cz: rec.cz, y: rec.y, yaw: rec.yaw, w: rec.w, d: rec.d },
      spots: rec.spots, built: !!rec.item, lod: rec.item ? rec.item.lod : -1, lit: rec.item ? rec.item.lit : 0,
      interiors: rec.item ? rec.item.interiorIds.slice() : [],
    };
  },

  /**
   * lighting → night lighting state (tests / debug): {night 0..1, glowBase, glowNight (lamp glow
   * levels), poolK (ground light pools), pools (visible pool meshes), lit (lamp emitters in the
   * built items), lit0 / lit1 (at LOD0 / in the LOD1-2 shells)}
   */
  get lighting() {
    let pools = 0;
    for (let i = 0; i < chunkDatas.length; i++) {
      const pm = chunkDatas[i].byKey.get('ext_pool');
      if (pm && pm.visible) pools++;
    }
    let lit0 = 0;
    let lit1 = 0;
    for (const it of active) {
      if (it.lod === 0) lit0 += it.lit || 0;
      else lit1 += it.lit || 0;
    }
    const night = G.sky && typeof G.sky.nightFactor === 'number' ? G.sky.nightFactor : 0;
    return { night, glowBase: U.uGlowBase.value, glowNight: U.uGlowNight.value, poolK: U.uPoolK.value, pools, lit: lit0 + lit1, lit0, lit1 };
  },

  /**
   * spots(poiOrIdOrType) → world spots of one POI ({door: [...], clerk: [...], ...}), or, for a
   * type name, [{poi, spots}] for every POI of that type. Computed by a dry run of the
   * generator when the chunk is not built (cached per POI).
   */
  spots(arg) {
    ensureIndex();
    if (typeof arg === 'string' && TYPE_BUILDERS[arg] && !byId.has(arg)) {
      const out = [];
      for (const rec of records) if (rec.type === arg) out.push({ poi: rec.poi, spots: this.spots(rec.poi.id) });
      return out;
    }
    const rec = byId.get(typeof arg === 'string' ? arg : arg && arg.id);
    if (!rec) return null;
    if (!rec.spots) {
      try {
        computeSpots(rec);
      } catch (err) {
        reportError(err, 'landmarks', 'spots');
      }
      if (!rec.spots) rec.spots = {};
    }
    return rec.spots;
  },

  /** at(x, z) → the landmark record whose lot contains the point, or null */
  at(x, z) {
    ensureIndex();
    const lot = G.world && G.world.lotAt ? G.world.lotAt(x, z) : null;
    if (lot && lot.poi && byId.has(lot.poi.id)) return byId.get(lot.poi.id);
    for (const item of active) {
      if (item.rec.lot) continue;
      localOf(item.frame, x, z, _l);
      if (Math.abs(_l.x) <= item.rec.w * 0.5 && Math.abs(_l.z) <= item.rec.d * 0.5) return item.rec;
    }
    return null;
  },

  /** nearest(x, z, type?, maxR = Infinity) → record | null */
  nearest(x, z, type, maxR) {
    ensureIndex();
    let best = null;
    let bd = (maxR || Infinity) ** 2;
    for (const rec of records) {
      if (type && rec.type !== type) continue;
      const d = (rec.cx - x) ** 2 + (rec.cz - z) ** 2;
      if (d < bd) {
        bd = d;
        best = rec;
      }
    }
    return best;
  },

  /** breakGlass(point, info?) → true when a pane / door of a built landmark within 1.6 m broke */
  breakGlass(point, info) {
    for (const item of active) {
      if ((item.pos.x - point.x) ** 2 + (item.pos.z - point.z) ** 2 > (item.radius + 3) ** 2) continue;
      if (breakNearPoint(item, point, 1.6, info)) return true;
    }
    return false;
  },

  /** explodePump(poiOrId, index = 0) → true (debug / missions) */
  explodePump(poiOrId, index) {
    const rec = byId.get(typeof poiOrId === 'string' ? poiOrId : poiOrId && poiOrId.id);
    const item = rec && rec.item;
    if (!item) return false;
    const p = item.out.pumps[index || 0];
    return p ? explodePump(item, p, { type: 'explosion' }) : false;
  },

  /** doorState(poiOrId) → [{open 0..1, broken, x, y, z}] of a built landmark's doors */
  doorState(poiOrId) {
    const rec = byId.get(typeof poiOrId === 'string' ? poiOrId : poiOrId && poiOrId.id);
    const item = rec && rec.item;
    if (!item) return [];
    return item.out.doors.map((d) => ({ open: d.t, broken: d.broken, x: d.wx, y: d.wy, z: d.wz, hasCollider: !!d.cols }));
  },
  /** shutterState(poiOrId) → [{open 0..1, x, y, z}] */
  shutterState(poiOrId) {
    const rec = byId.get(typeof poiOrId === 'string' ? poiOrId : poiOrId && poiOrId.id);
    const item = rec && rec.item;
    if (!item) return [];
    return item.out.shutters.filter((s) => !s.fixed).map((s) => ({ open: s.t, x: s.wx, y: s.wy, z: s.wz, hasCollider: !!s.col }));
  },
  /** panes(poiOrId) → [{x, y, z, w, h, broken}] */
  panes(poiOrId) {
    const rec = byId.get(typeof poiOrId === 'string' ? poiOrId : poiOrId && poiOrId.id);
    const item = rec && rec.item;
    if (!item) return [];
    return item.out.panes.map((p) => ({ x: p.wx, y: p.wy, z: p.wz, w: p.w, h: p.h, broken: p.broken }));
  },
  /** pumps(poiOrId) → [{x, y, z, broken}] */
  pumps(poiOrId) {
    const rec = byId.get(typeof poiOrId === 'string' ? poiOrId : poiOrId && poiOrId.id);
    const item = rec && rec.item;
    if (!item) return [];
    return item.out.pumps.map((p) => ({ x: p.wx, y: p.wy, z: p.wz, broken: p.broken }));
  },
  /** vehiclesOf(poiOrId) → live spawned vehicles of a landmark */
  vehiclesOf(poiOrId) {
    const rec = byId.get(typeof poiOrId === 'string' ? poiOrId : poiOrId && poiOrId.id);
    const item = rec && rec.item;
    if (!item) return [];
    return item.vlive.filter((s) => s.v).map((s) => s.v);
  },

  /**
   * serviceAt(pos | x, y?, z) → {poi, type, kind ('mod' | 'paint' | 'fuel'), spot {x, y, z, yaw}, index} | null:
   * the vehicle service point (garage / paint bay, working fuel pump) of a built landmark at a
   * world position. `service` is the one the player's vehicle stands on right now (or null).
   */
  serviceAt(pos, y, z) {
    const x = typeof pos === 'number' ? pos : pos.x;
    const yy = typeof pos === 'number' ? (z === undefined ? NaN : y) : pos.y;
    const zz = typeof pos === 'number' ? (z === undefined ? y : z) : pos.z;
    const gy = Number.isFinite(yy) ? yy : G.world && G.world.groundAt ? G.world.groundAt(x, zz) : 0;
    const hit = findService(x, gy, zz);
    return hit ? { poi: hit.item.rec.poi, type: hit.item.rec.type, kind: hit.kind, spot: hit.spot, index: hit.index } : null;
  },
  get service() {
    const e = serviceEntity;
    return e ? { poi: e.poi, type: e.poi.type, kind: e.service, spot: e.spot, index: e.index, vehicle: e.vehicle, entity: e } : null;
  },

  /**
   * restrictedZones — [{id, poi, type, kind ('military' | 'prison'), name, level (suggested wanted
   * level for trespassing), cx, cz, yaw, w, d, y0, y1, contains(x, z, y?), polygon()}] for every
   * restricted landmark (known from startup, built or not). The police module decides what
   * trespassing means; `inRestricted(x, z, y?)` → the first zone containing the point | null.
   */
  get restrictedZones() {
    ensureIndex();
    return zones;
  },
  inRestricted(x, z, y) {
    ensureIndex();
    for (let i = 0; i < zones.length; i++) if (zones[i].contains(x, z, y)) return zones[i];
    return null;
  },
  /**
   * uses(poiOrId) → interaction points of a built landmark [{kind, x, y, z, yaw, label}] (world);
   * use(poiOrId, kind, index = 0) runs one as if the player had pressed it (tests, missions).
   */
  uses(poiOrId) {
    const rec = byId.get(typeof poiOrId === 'string' ? poiOrId : poiOrId && poiOrId.id);
    const item = rec && rec.item;
    if (!item || !item.useEntities) return [];
    return item.out.uses.map((u) => ({ kind: u.kind, x: u.wx, y: u.wy, z: u.wz, yaw: u.wyaw, label: u.label || null }));
  },
  use(poiOrId, kind, index) {
    const rec = byId.get(typeof poiOrId === 'string' ? poiOrId : poiOrId && poiOrId.id);
    const item = rec && rec.item;
    if (!item || !item.useEntities) return false;
    const list = item.out.uses.filter((u) => u.kind === kind);
    const u = list[index || 0];
    return u ? !!doUse(item, u) : false;
  },
  /** riding → {poi, index, y} while the player sits in a ferris-wheel gondola | null; stopRide() */
  get riding() {
    const r = live.ride;
    return r ? { poi: r.item.rec.poi, index: r.index, y: G.player ? G.player.pos.y : 0, maxY: r.maxY, startY: r.startY, t: r.t } : null;
  },
  stopRide() {
    endRide(false);
  },
  /** scenic → {poi, kind} while the binocular / telescope view is up | null; stopScenic() */
  get scenic() {
    const sc = live.scenic;
    return sc ? { poi: sc.item.rec.poi, kind: sc.use.kind } : null;
  },
  stopScenic() {
    endScenic();
  },
  /** blessed → true while a shrine / temple blessing is active (game time) */
  get blessed() {
    return !!(G.time && live.blessUntil > G.time.game);
  },
  /** anims(poiOrId) → [{kind, angle}] of a built landmark's rotating parts */
  anims(poiOrId) {
    const rec = byId.get(typeof poiOrId === 'string' ? poiOrId : poiOrId && poiOrId.id);
    const item = rec && rec.item;
    if (!item || !item.anims) return [];
    return item.anims.map((a) => ({ kind: a.spec.kind, angle: a.angle }));
  },
  /** colliderSpecs(poiOrId) → lot-frame collider specs of a built landmark (tests / debugging) */
  colliderSpecs(poiOrId) {
    const rec = byId.get(typeof poiOrId === 'string' ? poiOrId : poiOrId && poiOrId.id);
    return rec && rec.item ? rec.item.colliders : [];
  },

  /** reset() — repair every broken pane / door / pump (rebuilds the loaded landmark chunks) */
  reset() {
    if (!brokenPanes.size && !brokenPumps.size) return false;
    brokenPanes.clear();
    brokenPumps.clear();
    if (G.chunks && typeof G.chunks.registerProvider === 'function') G.chunks.registerProvider(this.provider);
    return true;
  },

  /** stats() → counters (also G.debug.landmarks()) */
  stats() {
    let tris = 0;
    let dyn = 0;
    let interiors = 0;
    let doors = 0;
    let shutters = 0;
    let panes = 0;
    let vehicles = 0;
    let colliders = 0;
    for (const it of active) {
      tris += it.tris;
      dyn += it.dyn.length;
      interiors += it.interiorIds.length;
      doors += it.out.doors.length;
      shutters += it.out.shutters.length;
      panes += it.out.panes.length;
      for (const s of it.vlive) if (s.v) vehicles++;
      colliders += it.bodies.length;
      for (const p of it.out.panes) if (p.cols) colliders += p.cols.length;
      for (const d of it.out.doors) if (d.cols) colliders += d.cols.length;
      for (const sh of it.out.shutters) if (sh.col) colliders++;
    }
    // `colliders` is the live count; `collidersMade` the cumulative counter
    let anims = 0;
    let uses = 0;
    for (const it of active) {
      if (it.anims) anims += it.anims.length;
      if (it.useEntities) uses += it.useEntities.length;
    }
    return Object.assign({}, stats, { anims, uses, rides: live.rides, prays: live.prays, scenics: live.scenics, zones: zones.length, byType: byTypeStats, collidersMade: stats.colliders, colliders, active: active.length, tris, dyn, interiors, doors, shutters, panes, liveVehicles: vehicles, records: records.length, atlasCells: atlas ? atlas.cells.size : 0, atlasFree: atlas ? atlas.freeH.length + atlas.freeV.length : 0, atlasRecycled: atlas ? atlas.recycled : 0, atlasUploads: atlas ? Object.assign({}, atlas.uploads) : null, brokenPanes: brokenPanes.size });
  },

  init() {
    if (G.flags && G.flags.test) {
      // deterministic tests: no staff / service vehicles unless a scenario turns them on
      this.spawnClerks = false;
      this.spawnCustomers = false;
      this.spawnVehicles = false;
    }
    if (G.chunks && typeof G.chunks.registerProvider === 'function') G.chunks.registerProvider(this.provider);
    G.events.on('interior:enter', (ev) => openShop(ev && ev.interior));
    G.events.on('interior:exit', closeShop);
    G.events.on('world:heights', () => {
      if (G.chunks && typeof G.chunks.registerProvider === 'function') G.chunks.registerProvider(this.provider);
    });
    if (G.debug && G.debug.register) G.debug.register('landmarks', () => this.stats());
    G.events.on('player:respawn', () => {
      if (live.ride) endRide(true);
      if (live.scenic) endScenic();
    });
  },

  fixedUpdate(dt) {
    fixedLive(dt);
  },

  update(dt) {
    // night-driven uniforms
    const night = G.sky && typeof G.sky.nightFactor === 'number' ? G.sky.nightFactor : 0;
    const T = this.tune;
    U.uIntFill.value = T.fillDay + (T.fillNight - T.fillDay) * night;
    U.uIntAmb.value = T.ambDay + (T.ambNight - T.ambDay) * night;
    U.uIntDir.value = T.dirDay + (T.dirNight - T.dirDay) * night;
    U.uSignK.value = T.signDay + (T.signNight - T.signDay) * night;
    U.uGlowBase.value = T.glowDay;
    U.uGlowNight.value = T.glowNight * night;
    const pool = T.poolNight * Math.max(0, night - 0.15) / 0.85;
    if ((pool > 0.01) !== (U.uPoolK.value > 0.01)) {
      for (let i = 0; i < chunkDatas.length; i++) {
        const pm = chunkDatas[i].byKey.get('ext_pool');
        if (pm) pm.visible = pool > 0.01;
      }
    }
    U.uPoolK.value = pool;
    // obstruction-light pulse (glow ≥ 10): short bright flash ~ every 1.3 s
    const tb = (G.time ? G.time.now : 0) % 1.3;
    U.uBlink.value = tb < 0.35 ? Math.sin((tb / 0.35) * Math.PI) : 0;
    if (atlas) atlas.flush();
    updateLive(dt, active);
    cullTimer -= dt;
    if (cullTimer <= 0) {
      cullTimer = 0.3;
      cullInteriors();
    }
    serviceTimer -= dt;
    if (serviceTimer <= 0) {
      serviceTimer = 0.25;
      updateService();
    }
    const pl = G.player;
    const px = pl && pl.pos ? pl.pos.x : 0;
    const pz = pl && pl.pos ? pl.pos.z : 0;
    vehTimer -= dt;
    clerkTimer -= dt;
    const doVeh = vehTimer <= 0;
    const doClerk = clerkTimer <= 0;
    if (doVeh) vehTimer = 0.5;
    if (doClerk) clerkTimer = 0.7;
    const cam = G.camera ? G.camera.position : null;
    for (let i = 0; i < active.length; i++) {
      const item = active[i];
      if (item.lod !== 0) {
        // far shells only carry `farLive` parts (lighthouse beam)
        if (item.anims) updateAnims(item, dt, night, false);
        continue;
      }
      const d2 = (item.pos.x - px) ** 2 + (item.pos.z - pz) ** 2;
      if (item.anims || item.out.fx.length) {
        const cd2 = cam ? (item.pos.x - cam.x) ** 2 + (item.pos.z - cam.z) ** 2 : d2;
        if (item.anims) updateAnims(item, dt, night, cd2 < 260 * 260);
        if (item.out.fx.length && doClerk) updateFx(item, cam || item.pos, night);
      }
      if (item.big) {
        // self-managed physics: colliders while the player is within reach of the footprint
        // (checked every frame, so the collider set right after a teleport is deterministic)
        const want = d2 < (item.radius + (item.physicsOn ? 130 : 110)) ** 2;
        if (want !== item.physicsOn) {
          removeBodies(item);
          item.physicsOn = want;
          if (want) {
            try {
              createBodies(item);
            } catch (err) {
              reportError(err, 'landmarks', 'bigPhysics');
            }
          }
        }
      }
      if (d2 < 90 * 90) {
        if (item.out.doors.length) updateDoors(item, dt);
        if (item.out.shutters.length) updateShutters(item, dt);
      }
      if (doVeh && this.spawnVehicles && item.vlive.length) updateVehicles(item, d2);
      if (doClerk && item.interiorIds.length) {
        updateClerks(item, d2);
        updateCustomers(item, d2);
      }
    }
  },
});

export default landmarks;
