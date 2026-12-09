// MUGEN CITY — police helpers: tables, shared state, sight tests (police module files only).
//
// Not a system. Imported by police.js (G.police), pol_crime.js (crime detection / witnesses),
// pol_units.js (responders), pol_officer.js (officer AI) and pol_roadblock.js (roadblocks).

import * as THREE from 'three';
import { G } from '../core/game.js';

// ---------------------------------------------------------------------------------------------
// tables
// ---------------------------------------------------------------------------------------------

/** heat added per crime type × severity once the police know about it (level n needs LEVEL_HEAT[n]) */
export const CRIME_HEAT = {
  assault: 0.7, murder: 1.7, copAssault: 1.6, copKill: 3.0, gunfire: 0.8, carjack: 1.0, vehicleTheft: 0.6, hitAndRun: 1.0,
  propertyDamage: 0.35, explosion: 1.9, robbery: 1.6, trespass: 0.6, recklessDriving: 0.5, arson: 1.3, aircraftViolation: 2.4,
  // light property crimes: grab-and-run shoplifting / theft (armed hold-ups stay 'robbery')
  shoplifting: 0.5, theft: 0.7,
};
/** minimum wanted level a known crime gives */
export const CRIME_FLOOR = { murder: 2, copAssault: 2, copKill: 3, explosion: 2, aircraftViolation: 4, robbery: 1, gunfire: 1, carjack: 1, arson: 1, hitAndRun: 1 };
export const LEVEL_HEAT = [0, 1, 2.2, 4, 6.5, 10, 15];
export const MAX_HEAT = LEVEL_HEAT[6] + 3;

export const CRIME_LABEL = {
  assault: '暴行', murder: '殺人', copAssault: '公務執行妨害', copKill: '警官殺害', gunfire: '発砲', carjack: '車両強奪',
  vehicleTheft: '車両盗難', hitAndRun: 'ひき逃げ', propertyDamage: '器物損壊', explosion: '爆破', robbery: '強盗', trespass: '不法侵入',
  recklessDriving: '危険運転', arson: '放火', aircraftViolation: '領空侵犯', shoplifting: '万引き', theft: '窃盗',
};
/** dedupe groups: the same victim harmed twice in a short time is one incident */
export const CRIME_GROUP = { assault: 'harm', hitAndRun: 'harm', copAssault: 'harm', murder: 'kill', copKill: 'kill', shoplifting: 'theft', theft: 'theft' };
/** rank inside a group (the worse type wins when incidents merge) */
export const CRIME_RANK = { assault: 1, hitAndRun: 2, copAssault: 3, murder: 1, copKill: 2, shoplifting: 1, theft: 2 };

/** seconds unseen (inside the search area) before the level clears, per level */
export const COOLDOWN = [0, 9, 14, 20, 27, 35, 44];

/** unit budget caps by quality: road vehicles (pursuit units), officers on foot, aircraft */
export const CAPS = {
  low: { veh: 3, foot: 6, air: 1, block: 1 },
  medium: { veh: 4, foot: 8, air: 1, block: 1 },
  high: { veh: 5, foot: 10, air: 2, block: 1 },
  ultra: { veh: 7, foot: 14, air: 2, block: 2 },
};

/** response per wanted level (desired counts before the caps) */
export const RESPONSE = [
  null,
  { cars: ['police'], foot: 2, footKind: 'officer', air: [], roadblock: false, aggression: 0.3, tactic: 'tail', gap: 3 },
  { cars: ['police', 'police'], foot: 2, footKind: 'officer', air: [], roadblock: false, aggression: 0.72, tactic: 'pit', gap: 2.4 },
  { cars: ['police', 'police_suv', 'police'], foot: 3, footKind: 'officer', air: ['police_heli'], roadblock: true, aggression: 0.8, tactic: 'pit', gap: 2.2 },
  { cars: ['swat_van', 'police_suv', 'police', 'swat_van'], foot: 4, footKind: 'swat', air: ['police_heli'], roadblock: true, aggression: 0.9, tactic: 'ram', gap: 2 },
  { cars: ['apc', 'police_suv', 'swat_van', 'apc'], foot: 4, footKind: 'soldier', air: ['attack', 'police_heli'], roadblock: true, aggression: 0.92, tactic: 'ram', gap: 1.8 },
  { cars: ['tank', 'apc', 'police_suv', 'apc', 'tank'], foot: 5, footKind: 'soldier', air: ['attack', 'attack'], roadblock: true, wall: true, aggression: 1, tactic: 'ram', gap: 1.6 },
];

/** crew per vehicle def (kind of officer, count); level >= 4 upgrades police_suv crews to SWAT */
export const CREW = {
  police: { kind: 'officer', n: 2 },
  police_suv: { kind: 'officer', n: 2 },
  swat_van: { kind: 'swat', n: 4 },
  apc: { kind: 'soldier', n: 4 },
  tank: { kind: 'soldier', n: 1 },
  police_heli: { kind: 'pilot', n: 1 },
  helicopter: { kind: 'pilot', n: 1 },
};

/** minimum level each vehicle kind belongs to (higher-level units stand down below it) */
export const UNIT_MIN_LEVEL = { police: 1, police_suv: 1, swat_van: 4, apc: 5, tank: 6, police_heli: 3, attack: 5, foot: 1, roadblock: 3 };

/** officer kinds */
export const OFFICER = {
  officer: { preset: 'police', faction: 'police', weapon: 'pistol', soft: 'taser', health: 140, armor: 0.3, skill: 0.55, name: '警察官', speaker: '警察官' },
  swat: { preset: 'swat', faction: 'police', weapon: 'rifle', soft: null, health: 210, armor: 0.62, skill: 0.68, name: '特殊部隊員', speaker: 'SAT隊員' },
  soldier: { preset: 'soldier', faction: 'army', weapon: 'rifle', soft: null, health: 230, armor: 0.58, skill: 0.72, name: '防衛隊員', speaker: '防衛隊員' },
  marksman: { preset: 'swat', faction: 'police', weapon: 'rifle', soft: null, health: 160, armor: 0.4, skill: 0.8, name: '狙撃手', speaker: '狙撃手' },
  pilot: { preset: 'pilot', faction: 'police', weapon: 'pistol', soft: null, health: 120, armor: 0.2, skill: 0.5, name: 'パイロット', speaker: '航空隊' },
};

/** officer trigger discipline per weapon: shots per burst, gap between, pause after, max range */
export const FIRE = {
  pistol: { burst: 2, gap: 0.42, pause: [0.7, 1.4], range: 46 },
  smg: { burst: 5, gap: 0.09, pause: [0.9, 1.7], range: 42 },
  rifle: { burst: 3, gap: 0.13, pause: [0.9, 1.7], range: 75 },
  shotgun: { burst: 1, gap: 0.9, pause: [0.7, 1.2], range: 20 },
  taser: { burst: 1, gap: 2.6, pause: [2.4, 3.4], range: 9.5 },
  sniper: { burst: 1, gap: 2.4, pause: [2.2, 3.4], range: 170 },
};

/** bribe fee per level (¥) */
export const BRIBE_FEE = [0, 3000, 9000, 25000, 60000, 150000, 400000];

/** radio chatter (subtitles), {area} = district name, {crime} = crime label */
export const RADIO = {
  call: ['本部より各車、{area}付近で{crime}の通報。至急現場へ向かえ', '本部より各移動、{area}で{crime}事案発生。付近の車両は急行せよ', '{area}で{crime}の110番通報あり。最寄りの車両は確認願う'],
  seen: ['こちら警ら12、{area}で{crime}を現認! 被疑者を追う', '現行犯だ! {area}、被疑者を確保に向かう', '本部、{crime}を現認。これより職務質問する'],
  pursuit: ['こちら機動3、被疑者を追跡中!', '被疑車両は{area}方面へ逃走中。各車、包囲せよ', '追跡中の各車へ、無理な追突は避けろ', '本部より各車、緊急配備を発令する'],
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
  trespass: ['{area}に侵入者! 警備部隊は直ちに排除せよ', '制限区域への侵入を確認。緊急事態を宣言する'],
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
export const MEGA_FOOT = ['こちらは警察だ。その場で両手を上げなさい', '上空から見えているぞ。無駄な抵抗はやめろ', '周辺の住民は屋内に避難してください', '武器を捨てて投降しなさい!', '繰り返す、その場を動くな!'];
export const MEGA_CAR = ['前の車、左に寄せて止まりなさい!', 'そこの車、止まりなさい!', '止まれ! 止まらないと強制停止させるぞ!'];

// ---------------------------------------------------------------------------------------------
// shared state (one object, owned by police.js; read by the helpers)
// ---------------------------------------------------------------------------------------------

function newStats() {
  return {
    spawned: { car: 0, foot: 0, officer: 0, swat: 0, soldier: 0, marksman: 0, pilot: 0, heli: 0, attack: 0, apc: 0, tank: 0, swat_van: 0, roadblock: 0, police: 0, police_suv: 0 },
    peak: { veh: 0, foot: 0, air: 0, block: 0 },
    escapes: 0, arrests: 0, crimes: 0, ignored: 0, unnoticed: 0, reports: 0, copSeen: 0, witnessReports: 0,
    firstResponse: [0, 0, 0, 0, 0, 0, 0], losRays: 0, maxLevel: 0, spikes: 0, npcResponses: 0, bribes: 0,
  };
}

export const S = {
  heat: 0,
  level: 0,
  state: 'none',
  locked: null, // number | null
  ignore: false,
  blind: false, // test hook: units never see the player
  seen: false, // a unit sees the player right now
  seenT: -99, // G.time.game of the last sighting
  unseen: 0, // cool-down progress (s) in the current search
  search: { x: 0, z: 0, r: 0, active: false, t: 0 },
  lastKnown: new THREE.Vector3(),
  lastVel: new THREE.Vector3(),
  seenVehicle: null, // vehicle the player was last seen in
  recog: 1, // recognition factor (changed / resprayed vehicle)
  vis: 1, // player visibility factor this tick
  hidden: '', // why the player is hard to see ('', 'indoors', 'bush', 'cloak', 'dive')
  units: [], // unit records (pol_units.js)
  officers: [], // officer records (pol_officer.js)
  roadblocks: [], // roadblock records (pol_roadblock.js)
  incidents: [], // pending / known crimes (pol_crime.js)
  spotter: null, // the eye that saw the player last
  t: 0,
  episode: 0, // increments with every new wanted episode
  episodeStart: 0,
  episodeMax: 0,
  levelT: [0, 0, 0, 0, 0, 0, 0], // G.time.game when each level was reached (first-response telemetry)
  responded: [true, true, true, true, true, true, true],
  copHitT: -99, // the player hurt a cop
  playerShotT: -99, // the player fired a weapon
  copsDown: 0,
  downLineT: -99,
  arrestT: 0,
  lineT: 0, // radio chatter cooldown
  megaT: 0,
  stats: newStats(),
};

export function resetStats() {
  S.stats = newStats();
}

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
  v4: new THREE.Vector3(),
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
export function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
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
  S.lineT = 6;
  try {
    G.ui.subtitle(fill(pick(lines), x, z, crime), { speaker: '警察無線', duration: 3.8 });
  } catch (_) {
    /* ui unavailable */
  }
  if (G.audio) G.audio.play('ui_notify', { volume: 0.22, pitch: 0.62 });
}

/** loudspeaker line (helicopter / patrol car), subtitled */
export function megaphone(speaker, lines) {
  if (!G.ui || typeof G.ui.subtitle !== 'function' || S.megaT > 0) return;
  S.megaT = 9;
  try {
    G.ui.subtitle('「' + pick(lines) + '」', { speaker, duration: 3.2 });
  } catch (_) {
    /* ui unavailable */
  }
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
  return !!(v && v.def && ((v.def.flags && v.def.flags.emergency === 'police') || v.def.id === 'police' || v.def.id === 'police_suv' || v.def.id === 'swat_van' || v.def.id === 'police_heli'));
}

/** flat speed of the player (or of the vehicle) */
export function playerSpeed() {
  const P = G.player;
  if (!P) return 0;
  const v = P.vehicle;
  if (v) return Math.abs(v.speed || 0);
  return P.velocity ? Math.hypot(P.velocity.x, P.velocity.z) : 0;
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
  if (dist > 480) return false;
  if (dist < 1 || !G.physics || !G.physics.raycast) return true;
  if (!occOpts) occOpts = { groups: G.physics.GROUPS.STATIC | G.physics.GROUPS.TERRAIN };
  T.dir.set(dx / dist, dy / dist, dz / dist);
  const hit = G.physics.raycast(cam.position, T.dir, dist, occOpts);
  return !(hit && hit.distance < dist - 3);
}

/** line of sight between two points (terrain + buildings), excluding a body */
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

/** remove a vehicle we spawned (traffic-spawned ones go through G.traffic.remove) */
export function removeVehicle(v) {
  if (!v || v._polGone) return;
  v._polGone = true;
  v._polUnit = null;
  const P = G.player;
  if (P && P.vehicle === v) return; // the player took it: leave it in the world
  try {
    if (v.siren) v.siren(false);
  } catch (_) {
    /* vehicle gone */
  }
  try {
    if (v._trf && G.traffic && G.traffic.remove) G.traffic.remove(v);
    else if (G.vehicles && G.vehicles.despawn && v.alive !== false) G.vehicles.despawn(v);
    else if (G.vehicles && G.vehicles.despawn) G.vehicles.despawn(v);
  } catch (_) {
    /* already gone */
  }
}
