// MUGEN CITY — police helpers: tables, shared state, sight tests (police module files only).
//
// Not a system. Imported by police.js (G.police), pol_units.js (responders), pol_officer.js
// (officer AI) and pol_roadblock.js (roadblocks + spike strips).

import * as THREE from 'three';
import { G } from '../core/game.js';

// ---------------------------------------------------------------------------------------------
// tables
// ---------------------------------------------------------------------------------------------

/** heat added per crime type × severity (level n needs LEVEL_HEAT[n]) */
export const CRIME_HEAT = {
  assault: 0.7, murder: 1.7, copAssault: 1.6, copKill: 3.0, gunfire: 0.8, carjack: 1.0, vehicleTheft: 0.6, hitAndRun: 1.0,
  propertyDamage: 0.35, explosion: 1.9, robbery: 1.6, trespass: 0.6, recklessDriving: 0.5, arson: 1.3, aircraftViolation: 2.4,
};
/** minimum wanted level a crime gives once the police know about it */
export const CRIME_FLOOR = { murder: 2, copAssault: 2, copKill: 3, explosion: 2, aircraftViolation: 3, robbery: 1, gunfire: 1, carjack: 1, arson: 1 };
export const LEVEL_HEAT = [0, 1, 2.2, 4, 6.5, 10, 15];
export const MAX_HEAT = LEVEL_HEAT[6] + 3;

/** crimes the police try to arrest for (lethal force only from level 3 or when threatened) */
export const CRIME_LABEL = {
  assault: '暴行', murder: '殺人', copAssault: '公務執行妨害', copKill: '警官殺害', gunfire: '発砲', carjack: '車両強奪',
  vehicleTheft: '車両盗難', hitAndRun: 'ひき逃げ', propertyDamage: '器物損壊', explosion: '爆破', robbery: '強盗', trespass: '不法侵入',
  recklessDriving: '危険運転', arson: '放火', aircraftViolation: '領空侵犯',
};
/** dedupe groups: the same victim harmed twice in a second is one crime */
export const CRIME_GROUP = { assault: 'harm', hitAndRun: 'harm', copAssault: 'harm', murder: 'kill', copKill: 'kill' };

/** unit budget caps by quality: road vehicles, officers on foot, aircraft */
export const CAPS = {
  low: { veh: 4, foot: 6, air: 1 },
  medium: { veh: 5, foot: 8, air: 1 },
  high: { veh: 6, foot: 10, air: 2 },
  ultra: { veh: 8, foot: 14, air: 2 },
};

/** response per wanted level (desired counts before the caps) */
export const RESPONSE = [
  null,
  { cars: ['police'], foot: 2, footKind: 'officer', air: [], roadblock: 0, aggression: 0.25, tactic: 'tail', spawnGap: 2.5 },
  { cars: ['police', 'police'], foot: 2, footKind: 'officer', air: [], roadblock: 0, aggression: 0.72, tactic: 'pit', spawnGap: 2.2 },
  { cars: ['police', 'police_suv', 'police'], foot: 3, footKind: 'officer', air: ['police_heli'], roadblock: 1, aggression: 0.78, tactic: 'pit', spawnGap: 2 },
  { cars: ['swat_van', 'police_suv', 'swat_van', 'police'], foot: 4, footKind: 'swat', air: ['police_heli'], roadblock: 1, aggression: 0.9, tactic: 'ram', spawnGap: 1.8 },
  { cars: ['apc', 'police_suv', 'swat_van', 'apc'], foot: 5, footKind: 'soldier', air: ['attack'], roadblock: 1, aggression: 0.92, tactic: 'ram', spawnGap: 1.6 },
  { cars: ['tank', 'apc', 'police_suv', 'apc'], foot: 6, footKind: 'soldier', air: ['attack', 'attack'], roadblock: 1, wall: true, aggression: 1, tactic: 'ram', spawnGap: 1.5 },
];

/** officer kinds */
export const OFFICER = {
  officer: { preset: 'police', faction: 'police', weapon: 'pistol', soft: 'taser', health: 140, armor: 0.3, skill: 0.55, name: '警察官' },
  swat: { preset: 'swat', faction: 'police', weapon: 'rifle', soft: 'taser', health: 210, armor: 0.62, skill: 0.68, name: '特殊部隊員' },
  soldier: { preset: 'soldier', faction: 'army', weapon: 'rifle', soft: null, health: 230, armor: 0.58, skill: 0.72, name: '防衛隊員' },
  marksman: { preset: 'swat', faction: 'police', weapon: 'rifle', soft: null, health: 160, armor: 0.4, skill: 0.8, name: '狙撃手' },
};

/** officer trigger discipline per weapon: shots per burst, gap between, pause after, max range */
export const FIRE = {
  pistol: { burst: 2, gap: 0.42, pause: [0.6, 1.3], range: 48 },
  smg: { burst: 5, gap: 0.09, pause: [0.9, 1.7], range: 42 },
  rifle: { burst: 3, gap: 0.12, pause: [0.8, 1.6], range: 75 },
  shotgun: { burst: 1, gap: 0.9, pause: [0.7, 1.2], range: 20 },
  taser: { burst: 1, gap: 2.6, pause: [2.4, 3.4], range: 9.5 },
  sniper: { burst: 1, gap: 2.4, pause: [2.2, 3.4], range: 170 },
};

export const BRIBE_FEE = [0, 3000, 9000, 25000, 60000, 150000, 400000];

/** radio chatter (subtitles), {area} = district name, {crime} = crime label */
export const RADIO = {
  call: ['本部より各車、{area}付近で{crime}の通報。至急現場へ向かえ', '本部より各移動、{area}で{crime}事案発生。付近の車両は急行せよ', '{area}で{crime}の110番通報あり。最寄りの車両は確認願う'],
  seen: ['こちら警ら12、{area}で{crime}を現認! 被疑者を追う', '現行犯だ! {area}、被疑者を確保に向かう'],
  pursuit: ['こちら機動3、被疑者を追跡中!', '被疑車両は{area}方面へ逃走中。各車、包囲せよ', '追跡中の各車へ、無理な追突は避けろ'],
  heli: ['こちら航空隊「ハヤブサ」、上空より被疑者を視認', '航空隊、現着。サーチライトで追尾する'],
  roadblock: ['{area}方面に検問を設置。スパイクストリップ展開済み', '前方に封鎖線を張った。そのまま追い込め'],
  swat: ['特殊部隊、出動。重武装の被疑者に注意せよ', 'SAT現着。これより制圧に入る'],
  army: ['防衛隊に出動要請。市街地での展開を許可する', '装甲車両が展開中。民間人は退避させろ'],
  tank: ['戦車部隊、出動。繰り返す、戦車部隊が出動', '主力戦車が市街に進入。全車両は道を空けろ'],
  lost: ['被疑者を見失った! 付近を捜索せよ', 'ロスト! 最終目撃地点から捜索範囲を広げる', '目標を見失った。各車、周辺を捜索しろ'],
  spotted: ['被疑者発見! 追跡を再開する', 'いたぞ! 目標を再確認!', '発見! {area}だ、急げ!'],
  officerDown: ['警官負傷! 至急応援を!', '一人やられた! 応援求む!', '隊員が撃たれた! 医療班を回せ!'],
  clear: ['捜索打ち切り。各車、通常警らに戻れ', '被疑者の行方は不明。緊急配備を解除する'],
  arrest: ['被疑者確保! 繰り返す、被疑者を確保した', 'こちら現場、被疑者の身柄を確保'],
  npc: ['{area}で乱闘の通報。付近の車両は対応せよ', '{area}でけんか事案。警ら中の各員、向かえ'],
};
export const SHOUT = {
  stop: ['動くな!', '止まれ! 警察だ!', 'その場で止まりなさい!', '手を上げろ!'],
  drop: ['武器を捨てろ!', '銃を下ろせ!', '撃つぞ! 武器を捨てろ!'],
  out: ['車から降りろ!', '降りて手を見せろ!', 'エンジンを切って降りなさい!'],
  arrest: ['確保!', '手を後ろに回せ!', 'おとなしくしろ!'],
  chase: ['待て!', '逃がすな!', '回り込め!'],
  fire: ['撃て!', '応戦しろ!', '制圧射撃!'],
  lost: ['どこへ行った…', 'この辺りにいるはずだ', '探せ!'],
  down: ['くそっ、撃たれた!', 'う、腕が…!'],
  civ: ['やめなさい!', '警察だ! そこまでだ!'],
};
export const MEGA = ['そこの車、直ちに停車しなさい!', 'こちらは警察だ。抵抗をやめて投降しなさい', '上空から見えているぞ。無駄な抵抗はやめろ', '周辺の住民は屋内に避難してください', '繰り返す、ただちに停止しなさい!'];

// ---------------------------------------------------------------------------------------------
// shared state (one object, owned by police.js; read by the helpers)
// ---------------------------------------------------------------------------------------------

export const S = {
  heat: 0,
  level: 0,
  locked: null, // number | null
  ignore: false,
  blind: false, // test hook: units never see the player
  seen: false, // a unit sees the player right now
  seenT: -99, // G.time.game of the last sighting
  unseen: 0, // seconds unseen in the current wanted episode
  search: { x: 0, z: 0, r: 0, active: false, t: 0 },
  lastKnown: new THREE.Vector3(),
  lastVel: new THREE.Vector3(),
  seenVehicle: null,
  seenColor: -1,
  units: [], // unit records (pol_units.js)
  officers: [], // officer records (pol_officer.js)
  eyes: [], // reused: things that can see the player this tick
  spotter: null, // the eye that saw the player last
  vis: 1, // player visibility factor this tick
  recog: 1, // recognition factor (changed vehicle)
  t: 0,
  episode: 0, // increments with every new wanted episode
  episodeStart: 0,
  episodeMax: 0,
  firstResponse: false,
  stats: { spawned: { car: 0, foot: 0, heli: 0, attack: 0, apc: 0, tank: 0, swat: 0, roadblock: 0, soldier: 0 }, peak: { veh: 0, foot: 0, air: 0 }, escapes: 0, arrests: 0, crimes: 0, ignored: 0, reports: 0, firstResponse: [0, 0, 0, 0, 0, 0, 0], losRays: 0 },
  lineT: 0, // radio chatter cooldown
  megaT: 0,
  quality: 'high',
};

/** current caps by quality */
export function caps() {
  const q = (G.quality && G.quality.level) || 'high';
  return CAPS[q] || CAPS.high;
}

// ---------------------------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------------------------

export const T = {
  v1: new THREE.Vector3(),
  v2: new THREE.Vector3(),
  v3: new THREE.Vector3(),
  dir: new THREE.Vector3(),
};

export function rnd(a, b) {
  return a + Math.random() * (b - a);
}
export function pick(arr) {
  return arr[(Math.random() * arr.length) | 0];
}
export function d2(ax, az, bx, bz) {
  const dx = ax - bx;
  const dz = az - bz;
  return dx * dx + dz * dz;
}
export function wrapPi(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function levelForHeat(h) {
  let level = 0;
  for (let i = 1; i < LEVEL_HEAT.length; i++) if (h >= LEVEL_HEAT[i] - 1e-6) level = i;
  return level;
}

/** area name for radio lines */
export function areaName(x, z) {
  try {
    const d = G.world && G.world.districtAt ? G.world.districtAt(x, z) : null;
    if (d && d.name) return d.name;
  } catch (_) {
    /* world unavailable */
  }
  return '現場';
}

export function fill(text, x, z, crime) {
  return text.replace('{area}', areaName(x, z)).replace('{crime}', CRIME_LABEL[crime] || '事件');
}

/** radio chatter subtitle (rate limited unless forced) */
export function radio(kind, x, z, crime, force) {
  const lines = RADIO[kind];
  if (!lines || !G.ui || typeof G.ui.subtitle !== 'function') return;
  if (!force && S.lineT > 0) return;
  S.lineT = 5.5;
  try {
    G.ui.subtitle(fill(pick(lines), x, z, crime), { speaker: '警察無線', duration: 3.8 });
  } catch (_) {
    /* ui unavailable */
  }
  if (G.audio) G.audio.play('ui_notify', { volume: 0.25, pitch: 0.7 });
}

/** a character says a line (speech bubble) */
export function shout(npc, kind) {
  const lines = SHOUT[kind];
  if (!npc || !lines || typeof npc.say !== 'function') return;
  try {
    npc.say(pick(lines), { force: true, duration: 2.2 });
  } catch (_) {
    /* npc gone */
  }
}

export function playerPos() {
  const p = G.player;
  return p && p.pos ? p.pos : null;
}

/** the entity the police chase: the player's vehicle when driving, else the player */
export function playerBody() {
  const p = G.player;
  if (!p) return null;
  return p.vehicle && p.vehicle.alive !== false ? p.vehicle : p;
}

export function isPoliceVehicle(v) {
  return !!(v && v.def && v.def.flags && v.def.flags.emergency === 'police');
}

// ---------------------------------------------------------------------------------------------
// camera visibility (spawning out of sight)
// ---------------------------------------------------------------------------------------------

const _frustum = new THREE.Frustum();
const _projM = new THREE.Matrix4();
const _sphere = new THREE.Sphere();
let _frustumFrame = -1;
let occOpts = null;
let losOpts = null;

function frustum() {
  const cam = G.camera;
  if (!cam) return null;
  if (_frustumFrame !== G.time.frame) {
    _frustumFrame = G.time.frame;
    cam.updateMatrixWorld();
    _projM.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_projM);
  }
  return _frustum;
}

/** visible to the camera: inside the (slightly widened) frustum, near enough and not occluded */
export function cameraSees(x, y, z, radius) {
  const cam = G.camera;
  const f = frustum();
  if (!cam || !f) return false;
  _sphere.center.set(x, y + 1.2, z);
  _sphere.radius = (radius || 3) + 2;
  if (!f.intersectsSphere(_sphere)) return false;
  const dx = x - cam.position.x;
  const dy = y + 1.2 - cam.position.y;
  const dz = z - cam.position.z;
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (dist > 420) return false;
  if (!G.physics || !G.physics.raycast) return true;
  if (!occOpts) occOpts = { groups: G.physics.GROUPS.STATIC | G.physics.GROUPS.TERRAIN };
  T.dir.set(dx / dist, dy / dist, dz / dist);
  const hit = G.physics.raycast(cam.position, T.dir, dist, occOpts);
  return !(hit && hit.distance < dist - 3);
}

/** line of sight between two points (terrain + buildings + big props), excluding a body */
export function lineOfSight(ax, ay, az, bx, by, bz, excludeBody) {
  if (!G.physics || !G.physics.raycast) return true;
  if (!losOpts) losOpts = { groups: G.physics.GROUPS.STATIC | G.physics.GROUPS.TERRAIN, excludeBody: null };
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (len < 0.5) return true;
  T.dir.set(dx / len, dy / len, dz / len);
  T.v3.set(ax, ay, az);
  losOpts.excludeBody = excludeBody || null;
  S.stats.losRays++;
  const hit = G.physics.raycast(T.v3, T.dir, len - 0.6, losOpts);
  return !hit;
}

/** is it night (sight ranges shrink on foot) */
export function isNight() {
  const h = G.time ? G.time.hour : 12;
  return h < 5.3 || h > 19.2;
}
