// MUGEN CITY — points of interest of 無限島 (deterministic, generated once at startup).
//
// Every urban district / town gets its basic services on suitable lots near its centre
// (convenience store + ATM, restaurant, bar, clothing, gas station on a main road, parking,
// bus stops ...), plus the unique places of the catalogue (ARCHITECTURE §8.2): safehouses,
// hospital / police / fire stations, bank, casino, airport, port, landmarks at the named sites,
// viewpoints, stunt jumps at dead ends with a drop ahead, race starts on the great roads and
// collectibles all over the island. Names are Japanese and fictional.

import { CONFIG } from '../core/config.js';
import { RNG } from '../core/rng.js';
import * as HF from './heightfield.js';
import * as I from './island.js';
import { corridorAt, pointAtStation, CURB_H } from './roadnet.js';
import { LOT_SETBACK } from './lots.js';
import { due } from './slice.js';

const BASIC_CITY = [
  ['convenience_store', 'コンビニ ミナト24 {d}店', ['commercial'], 150],
  ['restaurant', '{r}', ['commercial'], 120],
  ['bar', '{b}', ['commercial'], 120],
  ['clothing_shop', '{c}', ['commercial'], 120],
  ['gas_station', 'ムゲン石油 {d}', ['commercial', 'house', 'residential', 'industrial', 'office'], 500, 'main'],
];

const RESTAURANTS = ['ラーメン 無限軒', '定食 さくら', 'カフェ こもれび', '寿司 波千鳥', '洋食 つばめ亭', 'そば処 霧の庵', '焼肉 炎丸', 'カレー 星の子', 'うどん 白波', 'お好み焼き 鉄平', '海鮮食堂 はまかぜ', '農家レストラン いなほ', 'ピザ ソーレ', '中華 龍宮', '喫茶 ゆうなぎ', 'とんかつ 金の豚', '天ぷら 若竹', '居酒屋 よっちゃん', 'ベーカリー こむぎ'];
const BARS = ['バー 月あかり', 'スナック 夜桜', 'ビアホール 黄金', 'バー ネコの手', 'サルーン 砂嵐', '立ち飲み 一番星', 'ジャズバー 蒼', 'バー 灯台守', '酒場 港の灯', 'バー 湯けむり'];
const CLOTHES = ['ブティック ハナミ', '古着屋 ミドリ', 'サーフショップ ウネリ', 'ファッション ソラ', '洋品店 まるい', 'ストリート KAZE', '作業着の店 ガテン', '呉服 京屋', '衣料 ふじや'];

/**
 * District programme: [type, name, zones, minArea, flags] — flags: 'main' (fronting an
 * arterial / rural road), 'big' (prefer the biggest lot).
 */
const PROGRAMME = {
  central: [
    ['police_station', 'ムゲン中央警察署', ['office', 'commercial', 'special'], 1200, 'big'],
    ['fire_station', 'ムゲン中央消防署', ['office', 'commercial', 'special'], 1000, 'big'],
    ['bank', 'ムゲン銀行 本店', ['office', 'commercial'], 900],
    ['hotel', 'ホテル グランムゲン', ['office', 'commercial'], 1500, 'big'],
    ['gym', 'ムゲンフィットネス', ['commercial', 'office'], 500],
    ['car_dealer', 'ムゲンモータース', ['commercial', 'office'], 1200, 'main'],
    ['safehouse', 'セーフハウス セントラル', ['residential', 'office', 'commercial'], 400],
  ],
  neon: [
    ['casino', 'カジノ 七福', ['commercial', 'office'], 400, 'big'],
    ['arcade', 'ゲームセンター ピコピコ', ['commercial'], 200],
    ['gun_shop', 'ガンショップ 鉄心', ['commercial'], 150],
    ['hotel', 'ホテル ネオンパレス', ['commercial', 'office'], 400, 'big'],
    ['pawn_shop', '質屋 まるふく', ['commercial'], 120],
    ['bar', 'クラブ ミラージュ', ['commercial'], 150],
    ['safehouse', 'セーフハウス 裏通り', ['commercial', 'office'], 150],
  ],
  oldtown: [
    ['shrine', '無限神社', ['special', 'park', 'house', 'commercial'], 300, 'big'],
    ['temple', '旧市街 慈光寺', ['special', 'park', 'house', 'commercial'], 300, 'big'],
    ['barber', 'ヘアサロン カミカゼ', ['commercial', 'house'], 100],
    ['pawn_shop', 'リサイクル 宝島', ['commercial', 'house'], 100],
    ['safehouse', 'セーフハウス 旧市街', ['house'], 120],
  ],
  hills: [
    ['safehouse', 'セーフハウス ヒルズ', ['house'], 500],
    ['gym', 'ヒルズ テニスクラブ', ['house', 'residential'], 600],
  ],
  res_south: [
    ['safehouse', 'セーフハウス 南町', ['house'], 250],
    ['barber', '理容 すずらん', ['commercial', 'house'], 120],
    ['fire_station', 'ムゲン南消防署', ['residential', 'commercial', 'special', 'house'], 600, 'main'],
  ],
  res_west: [
    ['safehouse', 'セーフハウス 西町', ['house'], 250],
    ['police_station', 'ムゲン西警察署', ['residential', 'commercial', 'special', 'house'], 700, 'main'],
    ['gym', '西町スポーツジム', ['commercial', 'residential'], 400],
  ],
  res_north: [
    ['safehouse', 'セーフハウス 北町', ['house'], 250],
    ['barber', '床屋 あおぞら', ['commercial', 'house'], 100],
  ],
  res_east: [
    ['safehouse', 'セーフハウス 東町', ['house'], 250],
    ['paint_shop', 'ペイント工房 イロドリ', ['commercial', 'residential', 'house'], 400, 'main'],
    ['pawn_shop', '質屋 はなまる', ['commercial', 'house'], 100],
  ],
  university: [
    ['hospital', 'ムゲン大学病院', ['special', 'office'], 1500, 'big'],
  ],
  stadium: [
    ['car_dealer', 'ムゲン オートギャラリー', ['commercial', 'office', 'special'], 1500, 'main'],
  ],
  industrial: [
    ['mod_garage', 'チューニング工房 ハヤテ', ['industrial'], 800, 'main'],
    ['paint_shop', '塗装工房 アオイ', ['industrial'], 600],
    ['gun_shop', 'ガンショップ 鉄工所', ['industrial', 'office'], 300],
  ],
  port: [
    ['police_station', 'ムゲン港警察署', ['office', 'industrial'], 600],
    ['fire_station', 'ムゲン港消防署', ['industrial', 'office'], 800],
    ['safehouse', 'セーフハウス 港の倉庫', ['industrial'], 800],
  ],
  beach: [
    ['hotel', 'ビーチホテル マリンブルー', ['commercial', 'residential'], 700, 'big'],
    ['safehouse', 'セーフハウス 浜辺', ['house', 'residential'], 250],
    ['gym', 'ビーチ ヨガスタジオ', ['commercial'], 200],
  ],
  airport: [
    ['hangar', 'ムゲン空港 格納庫', ['industrial'], 1500, 'big'],
    ['hangar', 'ムゲン空港 東格納庫', ['industrial'], 1500, 'big'],
    ['car_dealer', 'レンタカー ソラ', ['parking', 'office', 'industrial'], 800],
  ],
  fishing_town: [
    ['safehouse', 'セーフハウス 港町', ['house'], 150],
    ['lumber_mill', '北港製材所', ['industrial', 'house', 'commercial'], 250, 'big'],
    ['police_station', '北港町 駐在所', ['house', 'commercial'], 150],
  ],
  onsen_town: [
    ['onsen', '湯けむり温泉 天の湯', ['commercial', 'park', 'house'], 300, 'big'],
    ['hotel', '旅館 山ざくら', ['commercial'], 250],
    ['safehouse', 'セーフハウス 湯の里', ['house'], 200],
  ],
  desert_town: [
    ['safehouse', 'セーフハウス 砂の家', ['house'], 200],
    ['mod_garage', 'オフロード工房 サソリ', ['industrial', 'commercial'], 300],
    ['gun_shop', 'ガンショップ ガラガラ', ['commercial'], 150],
    ['police_station', '砂漠町 保安官事務所', ['commercial', 'house'], 200],
  ],
  farm_village: [
    ['farm', 'ムゲン農場', ['farm'], 600, 'big'],
    ['safehouse', 'セーフハウス 農村', ['house'], 300],
  ],
  military_base: [
    ['helipad', '鉄島ヘリポート', ['parking', 'industrial', 'office'], 900],
  ],
};

/** order in which districts get their programme (the first safehouse = the new-game home) */
const ORDER = ['res_south', 'central', 'neon', 'oldtown', 'hills', 'res_west', 'res_north', 'res_east', 'university', 'stadium', 'industrial', 'port', 'beach', 'airport', 'fishing_town', 'onsen_town', 'desert_town', 'farm_village', 'military_base'];

/** POIs at named sites: [type, name, x, z, yaw, data] */
function sitePois() {
  const S = I.SITES;
  return [
    ['observatory', '無限岳天文台', S.observatory.x, S.observatory.z, 0, null],
    ['radio_tower', '無限岳電波塔', S.radio_tower.x, S.radio_tower.z, 0, null],
    ['viewpoint', '無限岳山頂展望台', S.peak.x - 20, S.peak.z + 60, 0, null],
    ['dam', 'ムゲンダム', S.dam.x, S.dam.z, S.dam.yaw, { lake: I.LAKE.id, crest: I.DAM.crest, width: I.DAM.width }],
    ['viewpoint', 'ムゲン湖展望台', -2900, -2650, 0.8, null],
    ['lighthouse', '白灯島灯台', S.lighthouse.x, S.lighthouse.z, 0, null],
    ['helipad', 'ムゲン空港 ヘリポート', 4550, 1180, 0, null],
    ['shrine', '弁天島神社', S.shrine_benten.x, S.shrine_benten.z, 0, null],
    ['temple', '山寺 雲海院', -1800, -3000, 0.4, null],
    ['viewpoint', '赤岩峡谷展望台', S.canyon_view.x, S.canyon_view.z, 0, null],
    ['viewpoint', '焔島火口展望', S.crater.x, S.crater.z + 330, Math.PI, null],
    ['viewpoint', 'ムゲンヒルズ展望公園', -330, -1560, 2.6, null],
    ['viewpoint', '北海岸 夕陽の丘', -300, -5900, Math.PI, null],
    ['viewpoint', '温泉峠 展望所', 1150, -2350, 0.5, null],
    ['viewpoint', 'ベイブリッジ ビューポイント', 4150, -1950, 2.2, null],
  ];
}

// ------------------------------------------------------------------------------------------------
// new-game home
// ------------------------------------------------------------------------------------------------

/** stunt jumps: the most a landing zone may lie below the ramp base (m) */
export const JUMP_DROP = 7;

/** the new-game home: a home in 南住宅街 near this point (north edge, by the city centre), on a straight two-way street */
const HOME_HINT = { district: 'res_south', x: 1122, z: 1036 };
/**
 * the established home (the spawn street (1228,1187)–(1193,1296) every opening scene, test spot and
 * tutorial was made on): a quiet, fault-free home lot within 22 m of it is taken first, so road
 * plan changes elsewhere (which can re-seed lots nearby) keep the spawn on that street
 */
const HOME_PIN = { x: 1216, z: 1276, r: 22 };
const _hp = { x: 0, z: 0 };

/**
 * Faults of the street in front of `lot` for a first drive: the near lane (left-hand traffic:
 * the lot on its left) must run straight for 110 m and pass no junction with a road off to the
 * left. Returns the number of faults (early exit above `limit`); Infinity without a usable
 * two-way street.
 */
function streetFaults(net, lot, lotWorld, tmpC, limit) {
  const S = lot.street >= 0 ? net.segments[lot.street] : null;
  if (!S || S.oneWay || S.bridge || !(S.lanes >= 1) || S.traffic === false) return Infinity;
  const F = lotWorld(lot, 0, lot.d * 0.5 + LOT_SETBACK + 1.25, _hp);
  const pts = S.points;
  let best = Infinity;
  let qx = 0;
  let qz = 0;
  let tx = 0;
  let tz = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const l2 = ex * ex + ez * ez;
    if (l2 < 1e-6) continue;
    const t = Math.max(0, Math.min(1, ((F.x - a.x) * ex + (F.z - a.z) * ez) / l2));
    const px = a.x + ex * t;
    const pz = a.z + ez * t;
    const d2 = (F.x - px) * (F.x - px) + (F.z - pz) * (F.z - pz);
    if (d2 < best) {
      best = d2;
      qx = px;
      qz = pz;
      const l = Math.sqrt(l2);
      tx = ex / l;
      tz = ez / l;
    }
  }
  if (best > 30 * 30) return Infinity;
  // the near lane drives with the lot on its left (right of a→b = (-tz, tx))
  const side = (F.x - qx) * -tz + (F.z - qz) * tx;
  const dx = side > 0 ? -tx : tx;
  const dz = side > 0 ? -tz : tz;
  const off = (S.median || 0) * 0.5 + (S.lanes - 0.5) * S.laneWidth;
  let bad = 0;
  let seen = null;
  for (let t = 0; t <= 110; t += 5) {
    // a point 1.1 m right of the lane line (towards the centre line)
    const x = qx + dz * (off - 1.1) + dx * t;
    const z = qz - dx * (off - 1.1) + dz * t;
    const kind = corridorAt(net, x, z, tmpC).kind;
    const n = tmpC.node;
    if (kind !== 1 || (!n && Math.abs(Math.abs(tmpC.lateral) + 1.1 - off) > 0.6)) {
      if (++bad > limit) return bad;
      continue;
    }
    if (!n || n === seen) continue;
    seen = n;
    for (const a of n.arms) {
      if (a.segment.traffic === false || a.dx * dz - a.dz * dx < 0.3) continue;
      if (++bad > limit) return bad;
      break;
    }
  }
  return bad;
}

/** the home lot: a house / apartment lot of the hint district with a good street, nearest the hint */
function pickHome(net, lots, lotWorld, lotAt, tmpC, groundAt) {
  const H = HOME_HINT;
  const cands = lots.filter((l) => l.district === H.district && !l.poi && !l.site && (l.zone === 'house' || l.zone === 'residential') && l.w * l.d >= 200);
  cands.sort((a, b) => Math.hypot(a.cx - H.x, a.cz - H.z) - Math.hypot(b.cx - H.x, b.cz - H.z));
  // parking lots near the door would take the starter car off the street
  const parking = lots.filter((l) => l.zone === 'parking');
  const nearParking = (l) => {
    const F = lotWorld(l, 0, l.d * 0.5 + LOT_SETBACK + 1.25, _hp);
    return parking.some((q) => Math.hypot(q.cx - F.x, q.cz - F.z) < 30 + Math.max(q.w, q.d) * 0.5);
  };
  // the front door looks out over open ground (a park, a field, a wide road): no building plot
  // 10–19 m ahead of the spawn across the street, so the opening scenes have room
  const q = { x: 0, z: 0 };
  const blockedAhead = (l) => {
    const S = lotWorld(l, 0, l.d * 0.5 + LOT_SETBACK + 1.25, _hp);
    const sx = S.x;
    const sz = S.z;
    const fx = Math.sin(l.yaw);
    const fz = Math.cos(l.yaw);
    let n = 0;
    for (let a = 10; a <= 19; a += 3) {
      for (let b = -7; b <= 7; b += 3.5) {
        q.x = sx + fx * a + fz * b;
        q.z = sz + fz * a - fx * b;
        const o = lotAt(q.x, q.z);
        if (o && (q.x - o.cx) * Math.sin(o.yaw) + (q.z - o.cz) * Math.cos(o.yaw) < o.d * 0.5 - 2) n++;
      }
    }
    return n;
  };
  // a quiet residential street first (two-way, one lane each way, sidewalks); any street after
  const quiet = (l) => {
    const S = l.street >= 0 ? net.segments[l.street] : null;
    return !!S && S.type === 'street' && S.lanes === 1 && !S.oneWay && !!S.sidewalk && !S.ramp;
  };
  // the opening shot: built-up lots (houses, apartments, shops) across the street and level
  // ground (no embankment / hillside filling the view) → lower is better
  const BUILT = { house: 1, residential: 1, commercial: 1, office: 1 };
  const scene = (l) => {
    if (!lotAt || !groundAt) return 0;
    const S = lotWorld(l, 0, l.d * 0.5 + LOT_SETBACK + 1.25, _hp);
    const sx = S.x;
    const sz = S.z;
    const fx = Math.sin(l.yaw);
    const fz = Math.cos(l.yaw);
    const h0 = groundAt(sx, sz);
    let empty = 0;
    let relief = 0;
    for (let a = 12; a <= 36; a += 6) {
      for (let b = -12; b <= 12; b += 6) {
        q.x = sx + fx * a + fz * b;
        q.z = sz + fz * a - fx * b;
        const o = lotAt(q.x, q.z);
        if (!o || !BUILT[o.zone] || o.poi) empty++;
        const dh = Math.abs(groundAt(q.x, q.z) - h0);
        if (dh > relief) relief = dh;
      }
    }
    return empty * 1.5 + Math.max(0, relief - 1) * 4;
  };
  // the established home first
  {
    let best = null;
    let bd = HOME_PIN.r;
    for (const l of cands) {
      const d = Math.hypot(l.cx - HOME_PIN.x, l.cz - HOME_PIN.z);
      if (d >= bd || !quiet(l) || nearParking(l) || streetFaults(net, l, lotWorld, tmpC, 0) > 0) continue;
      bd = d;
      best = l;
    }
    if (best) return best;
  }
  // pass 0: the best opening scene among the nearest quiet streets without faults
  {
    let best = null;
    let bestScore = Infinity;
    let seen = 0;
    for (const l of cands) {
      if (!quiet(l) || nearParking(l)) continue;
      if (++seen > 400) break;
      if (streetFaults(net, l, lotWorld, tmpC, 0) > 0) continue;
      const score = scene(l) + Math.hypot(l.cx - H.x, l.cz - H.z) / 120;
      if (score < bestScore) {
        bestScore = score;
        best = l;
      }
    }
    if (best) return best;
  }
  for (const pass of [0, 1]) {
    let best = null;
    let bestBad = Infinity;
    for (const l of cands) {
      if (pass === 0 && !quiet(l)) continue;
      const bad = streetFaults(net, l, lotWorld, tmpC, Math.min(bestBad - 1, 1500) / 25) * 25;
      if (bad >= bestBad || nearParking(l)) continue;
      const score = bad + (lotAt ? blockedAhead(l) : 0);
      if (score < bestBad) {
        bestBad = score;
        best = l;
        if (score === 0) break;
      }
    }
    if (best && (pass === 1 || bestBad < 25)) return best;
  }
  return null;
}

/**
 * buildPois(ctx) — ctx: {net, lots, districts, addPoi(type, name, x, y, z, yaw, lot, data),
 * lotWorld(lot, lx, lz, out), groundAt(x, z), lotAt(x, z), water(x, z, out), parkingBays(lot),
 * seed}. Generator (time-sliced loading: drain it); adds every POI through ctx.addPoi.
 */
export function* buildPois(ctx) {
  const { net, lots } = ctx;
  const seed = (ctx.seed || CONFIG.WORLD_SEED) >>> 0;
  const rng = new RNG((seed ^ 0x9015eed) >>> 0);
  const p = { x: 0, z: 0 };
  const P = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
  const tmpC = { kind: 0, segment: null, node: null, lateral: 0, y: 0, bridge: false };
  const wq = { level: 0, dist: 0, kind: 0, width: 0 };
  const byDistrict = new Map();
  for (const l of lots) {
    let list = byDistrict.get(l.district);
    if (!list) byDistrict.set(l.district, (list = []));
    list.push(l);
  }
  const dists = new Map(ctx.districts.map((d) => [d.id, d]));
  const front = (lot, inside, along) => ctx.lotWorld(lot, along, lot.d * 0.5 - inside, p);
  const roadOf = (lot) => (lot.street >= 0 ? net.segments[lot.street] : null);
  const onLot = (type, name, lot, data, zone) => {
    if (zone) lot.zone = zone;
    front(lot, 1.5, 0);
    const poi = ctx.addPoi(type, name, p.x, lot.y, p.z, lot.frontYaw, lot, data || null);
    if (lot.zone === 'parking') ctx.parkingBays(lot);
    return poi;
  };
  const lotless = (type, name, x, z, yaw, data) => ctx.addPoi(type, name, x, Math.max(ctx.groundAt(x, z), 0), z, yaw, null, data || null);
  const ZONE_FOR = { hospital: 'special', police_station: 'special', fire_station: 'special', gas_station: 'special', shrine: 'special', temple: 'special', onsen: 'special', hangar: 'industrial', helipad: 'special', farm: 'farm', lumber_mill: 'industrial', car_dealer: 'commercial', safehouse: null };

  /** best free lot of a district for a programme entry */
  const pick = (did, zones, minArea, flags) => {
    const list = byDistrict.get(did);
    if (!list) return null;
    const D = dists.get(did);
    const cx = D ? D.center.x : 0;
    const cz = D ? D.center.z : 0;
    let best = null;
    let bs = Infinity;
    for (const l of list) {
      if (l.poi || l.site || !zones.includes(l.zone)) continue;
      const area = l.w * l.d;
      if (area < minArea) continue;
      const road = roadOf(l);
      if (flags === 'main' && (!road || (road.type !== 'arterial' && road.type !== 'rural'))) continue;
      let sc = Math.hypot(l.cx - cx, l.cz - cz) + rng.range(0, 120);
      if (flags === 'big') sc -= area * 0.15;
      else if (flags === 'sunny') {
        // safehouses: a south-east facing house (東南向き, +X east / +Z south), the yard and the
        // car on the sunny street side of the door
        const sun = (Math.sin(l.yaw) + Math.cos(l.yaw)) * Math.SQRT1_2;
        sc += sun > 0.5 ? (1 - sun) * 120 : 400;
      }
      if (sc < bs) {
        bs = sc;
        best = l;
      }
    }
    if (!best && flags === 'main') return pick(did, zones, minArea, null);
    return best;
  };

  yield;
  // ---- reserved sites ------------------------------------------------------------------------
  const SITE_POI = { stadium: ['stadium', 'ムゲンスタジアム'], station: ['train_station', 'ムゲン中央駅'], prison: ['prison', 'ムゲン刑務所'], ferris: ['ferris_wheel', '大観覧車 ムゲンアイ'], hospital: ['hospital', 'ムゲン総合病院'], terminal: ['airport_terminal', 'ムゲン空港 ターミナル'], base: ['military_base', '鉄島基地'] };
  const siteLots = {};
  for (const l of lots) {
    if (!l.site || !SITE_POI[l.site]) continue;
    siteLots[l.site] = l;
    const [type, name] = SITE_POI[l.site];
    onLot(type, name, l, type === 'airport_terminal' ? { runway: I.SITES.runway } : null);
  }

  yield;
  // ---- the new-game home: a house on a straight street (see HOME_HINT) ------------------------
  // (its district's programme goes first, so its safehouse is the first one = the spawn)
  const home = pickHome(net, lots, ctx.lotWorld, ctx.lotAt, tmpC, ctx.groundAt);
  const order = home ? [home.district, ...ORDER.filter((d) => d !== home.district)] : ORDER;

  yield;
  // ---- district programmes + basic services ----------------------------------------------------
  let ri = 0;
  let bi = 0;
  let ci = 0;
  for (const did of order) {
    if (due()) yield;
    const D = dists.get(did);
    if (!D) continue;
    let homeUsed = false;
    for (const [type, name, zones, minArea, flags] of PROGRAMME[did] || []) {
      let lot;
      if (home && type === 'safehouse' && did === home.district && !homeUsed) {
        lot = home;
        homeUsed = true;
      } else lot = pick(did, zones, minArea, type === 'safehouse' && !flags ? 'sunny' : flags);
      if (!lot) continue;
      const poi = onLot(type, name, lot, null, ZONE_FOR[type] || null);
      if (type === 'bank') {
        front(lot, 0.9, lot.w * 0.5 - 2.5);
        ctx.addPoi('atm', 'ムゲン銀行 ATM', p.x, lot.y, p.z, lot.frontYaw, null, { host: poi.id });
      }
    }
    if (did === 'military_base' || did === 'airport') continue;
    for (const [type, tmpl, zones, minArea, flags] of BASIC_CITY) {
      if (D.kind === 'town' && type === 'clothing_shop' && did !== 'onsen_town') continue;
      const lot = pick(did, zones, minArea, flags);
      if (!lot) continue;
      let name = tmpl.replace('{d}', D.name);
      if (tmpl === '{r}') name = RESTAURANTS[ri++ % RESTAURANTS.length];
      else if (tmpl === '{b}') name = BARS[bi++ % BARS.length];
      else if (tmpl === '{c}') name = CLOTHES[ci++ % CLOTHES.length];
      const poi = onLot(type, name, lot, null, type === 'gas_station' ? 'special' : null);
      if (type === 'convenience_store') {
        front(lot, 0.9, lot.w * 0.5 - 2.5);
        ctx.addPoi('atm', 'ムゲン銀行 ATM', p.x, lot.y, p.z, lot.frontYaw, null, { host: poi.id });
      }
    }
  }
  // farms in the plains, a lumber yard by the north forest road
  {
    let n = 0;
    for (const l of lots) {
      if (l.poi || l.zone !== 'farm' || l.district === 'farm_village') continue;
      if (n >= 4) break;
      if (n > 0 && rng.chance(0.6)) continue;
      onLot('farm', ['東の平野 牧場', '川辺の農園', 'みどり農場', 'ひまわり農園'][n], l, null);
      n++;
    }
  }
  // every remaining parking lot is a car park
  {
    let n = 0;
    for (const l of lots) {
      if (l.poi || l.zone !== 'parking') continue;
      const D = dists.get(l.district);
      onLot('parking', (D ? D.name : '') + ' パーキング' + (++n % 7 === 0 ? ' 第' + Math.ceil(n / 7) : ''), l, null);
    }
  }

  yield;
  // ---- harbours / piers / marinas ------------------------------------------------------------------
  const coastPoint = (x, z, dx, dz) => {
    // walk from (x, z) along (dx, dz) until the shore
    let sx = x;
    let sz = z;
    for (let i = 0; i < 200 && HF.coastAt(sx, sz) > 2; i++) {
      sx += dx * 4;
      sz += dz * 4;
    }
    return { x: sx, z: sz };
  };
  {
    const S = I.SITES;
    const harbor = S.fishing_harbor || { x: -1480, z: -5900 };
    const fh = coastPoint(harbor.x, harbor.z + 120, 0, -1);
    lotless('marina', '北港 漁港', fh.x, fh.z, Math.PI, null);
    lotless('boat_dock', '北港 ボート乗り場', fh.x + 90, fh.z, Math.PI, null);
    const port = S.port || { x: 2900, z: -300 };
    const pp = coastPoint(port.x - 200, port.z, 1, 0);
    lotless('marina', 'ムゲン港マリーナ', pp.x, pp.z + 120, Math.PI / 2, null);
    lotless('boat_dock', 'ムゲン港 ボート乗り場', pp.x, pp.z - 60, Math.PI / 2, null);
    lotless('pier', 'ムゲン港 桟橋', pp.x, pp.z + 30, Math.PI / 2, null);
    const bp = coastPoint(100, 2600, 0, 1);
    lotless('pier', 'ムゲン浜 桟橋', bp.x, bp.z, 0, null);
    const bd = coastPoint(-900, 2600, 0, 1);
    lotless('boat_dock', 'ムゲン浜 マリンスポーツ', bd.x, bd.z, 0, null);
    const fp = coastPoint(harbor.x - 150, harbor.z + 120, 0, -1);
    lotless('pier', '北港 突堤', fp.x, fp.z, Math.PI, null);
  }

  yield;
  // ---- site POIs ------------------------------------------------------------------------------
  for (const [type, name, x, z, yaw, data] of sitePois()) lotless(type, name, x, z, yaw, data);

  yield;
  // ---- bus stops / taxi stands ------------------------------------------------------------------
  {
    const count = new Map();
    let acc = 0;
    let n = 0;
    for (const seg of net.segments) {
      if (seg.bridge || !seg.sidewalk || (seg.type !== 'arterial' && seg.type !== 'street')) continue;
      const L = seg.length - seg.cutA - seg.cutB;
      if (L < 70) continue;
      const D = HF.districtIndex(seg.points[seg.points.length >> 1].x, seg.points[seg.points.length >> 1].z);
      const def = I.DISTRICT_DEFS[D];
      if (!def || (def.kind !== 'city' && def.kind !== 'town')) continue;
      const have = count.get(def.id) || 0;
      acc += seg.type === 'arterial' ? L : L * 0.12;
      if (acc < 420 && have >= 2) continue;
      if (have >= 2 && seg.type !== 'arterial') continue;
      acc = 0;
      count.set(def.id, have + 1);
      const side = n++ % 2 ? 1 : -1;
      pointAtStation(seg, seg.cutA + L * 0.5, P);
      const nx = -P.dz * side;
      const nz = P.dx * side;
      const off = seg.half + seg.sidewalkWidth * 0.55;
      const name = 'バス停 ' + (seg.name || def.name) + (have ? ' ' + (have + 1) : '');
      ctx.addPoi('bus_stop', name, P.x + nx * off, P.y + CURB_H, P.z + nz * off, Math.atan2(-nx, -nz), null, { segment: seg.id, side });
    }
    // rural towns along rural roads
    for (const did of ['fishing_town', 'onsen_town', 'desert_town', 'farm_village']) {
      if ((count.get(did) || 0) > 0) continue;
      const lot = (byDistrict.get(did) || []).find((l) => roadOf(l));
      if (!lot) continue;
      front(lot, -(LOT_SETBACK + 1.2), 0);
      lotless('bus_stop', 'バス停 ' + dists.get(did).name, p.x, p.z, lot.frontYaw + Math.PI, null);
    }
    const taxi = (lot, name) => {
      if (!lot) return;
      front(lot, -(LOT_SETBACK + 1.2), lot.w * 0.3);
      lotless('taxi_stand', name, p.x, p.z, lot.frontYaw, null);
    };
    taxi(siteLots.station, 'タクシー乗り場 中央駅');
    taxi(siteLots.terminal, 'タクシー乗り場 空港');
    const hotels = (ctx.poisOf('hotel') || []).filter((h) => h.lot);
    for (const h of hotels.slice(0, 3)) taxi(h.lot, 'タクシー乗り場 ' + h.name);
    const casino = (ctx.poisOf('casino') || [])[0];
    if (casino && casino.lot) taxi(casino.lot, 'タクシー乗り場 ネオン街');
  }

  yield;
  // ---- mission givers ---------------------------------------------------------------------------
  {
    const givers = [['safehouse', 0, '情報屋のケン', 'contact'], ['casino', 0, 'ネオン街の顔役 リュウ', 'boss'], ['safehouse', 3, '旧市街の古老 ハル', 'elder'], ['hangar', 0, '密輸屋 ジン', 'smuggler'], ['mod_garage', 0, 'メカニック ミサキ', 'racer'], ['police_station', 0, '刑事 サエキ', 'detective']];
    for (const [host, idx, name, role] of givers) {
      const h = (ctx.poisOf(host) || [])[idx];
      if (!h || !h.lot) continue;
      front(h.lot, 2.5, -h.lot.w * 0.3);
      ctx.addPoi('mission_giver', name, p.x, h.lot.y, p.z, h.lot.frontYaw, null, { npc: role, host: h.id });
    }
  }

  yield;
  // ---- race starts on the great roads --------------------------------------------------------------
  {
    const ROUTES = ['無限環状線', '中央道', '北道', '無限岳スカイライン', '温泉街道', '砂漠街道', '峡谷線', '北海岸線', '浜通り', '無限大通り', '焔島スカイライン', '湖畔線', '西浜トレイル', '港通り'];
    for (const route of ROUTES) {
      let best = null;
      for (const s of net.segments) if (s.name === route && !s.bridge && !s.ramp && (!best || s.length > best.length)) best = s;
      if (!best || best.length < 120) continue;
      pointAtStation(best, best.cutA + (best.length - best.cutA - best.cutB) * 0.3, P);
      // left-hand traffic: the forward carriageway is left of the centre line
      const lane = best.laneWidth * 0.5 + (best.median || 0) * 0.5;
      const x = P.x + P.dz * lane;
      const z = P.z - P.dx * lane;
      ctx.addPoi('race_start', route + ' レース スタート', x, P.y, z, Math.atan2(P.dx, P.dz), null, { route, segment: best.id });
    }
  }

  yield;
  // ---- stunt jumps: beyond dead ends, landing on even ground at most JUMP_DROP below the road ------
  {
    /** landing window ahead of a ramp base (x, z) at height h0 → {drop, rough} | null */
    const landingOf = (x, z, dx, dz, h0, from) => {
      let lo = Infinity;
      let hi = -Infinity;
      for (let t = from; t <= from + 44; t += 4) {
        const h = HF.gridHeight(x + dx * t, z + dz * t);
        if (h < lo) lo = h;
        if (h > hi) hi = h;
        if (ctx.water) {
          ctx.water(x + dx * t, z + dz * t, wq);
          if (wq.kind && wq.dist < 4) return null;
        }
      }
      const drop = h0 - lo;
      if (drop > JUMP_DROP || hi - h0 > 1.5) return null;
      return { drop, rough: hi - lo };
    };
    const cands = [];
    for (const n of net.nodes) {
      if (n.arms.length !== 1) continue;
      const seg = n.arms[0].segment;
      if (seg.gradeSep || seg.exclusive || seg.bridge || seg.type === 'alley') continue;
      const dx = -n.arms[0].dx;
      const dz = -n.arms[0].dz;
      let ok = true;
      for (let t = 10; t <= 70 && ok; t += 10) {
        const x = n.x + dx * t;
        const z = n.z + dz * t;
        corridorAt(net, x, z, tmpC);
        if (tmpC.kind) ok = false;
        // a car may veer: no lot (building) within 8 m either side of the flight line
        else if (ctx.lotAt(x, z) || ctx.lotAt(x + dz * 8, z - dx * 8) || ctx.lotAt(x - dz * 8, z + dx * 8)) ok = false;
        else if (HF.coastAt(x, z) < 6) ok = false;
        else if (ctx.water) {
          ctx.water(x, z, wq);
          if (wq.kind && wq.dist < 4) ok = false;
        }
      }
      if (!ok) continue;
      const h0 = n.y;
      const rise = HF.gridHeight(n.x + dx * 12, n.z + dz * 12) - h0;
      if (rise > 2) continue;
      // the landing zone (node + 18..62 m, past the ramp lip at + 11.5 m): a capped drop and
      // even ground, so a jump never launches a car into a long fall or into a slope ahead
      const L = landingOf(n.x, n.z, dx, dz, h0, 18);
      if (!L) continue;
      cands.push({ n, dx, dz, score: 8 - Math.abs(L.drop - 2.5) - L.rough * 1.5 + rng.range(0, 3) + (seg.type === 'dirt' || seg.type === 'rural' ? 4 : 0) });
    }
    cands.sort((a, b) => b.score - a.score);
    const placed = [];
    for (const c of cands) {
      if (placed.length >= 36) break;
      if (placed.some((q) => Math.hypot(q.x - c.n.x, q.z - c.n.z) < 320)) continue;
      const x = c.n.x + c.dx * 7;
      const z = c.n.z + c.dz * 7;
      placed.push({ x, z });
      const D = HF.districtIndex(x, z);
      const def = I.DISTRICT_DEFS[D];
      ctx.addPoi('stunt_jump', (def ? def.name : '無限島') + ' ジャンプ台 ' + placed.length, x, c.n.y, z, Math.atan2(c.dx, c.dz), null, { length: 9, height: 2.6, speed: 22 });
    }
    // desert dunes / canyon floor jumps beside dirt tracks
    for (const s of net.segments) {
      if (placed.length >= 40) break;
      if (s.type !== 'dirt' || s.length < 200) continue;
      pointAtStation(s, s.length * 0.5, P);
      const off = s.half + 9;
      const x = P.x - P.dz * off;
      const z = P.z + P.dx * off;
      if (placed.some((q) => Math.hypot(q.x - x, q.z - z) < 320)) continue;
      corridorAt(net, x, z, tmpC);
      if (tmpC.kind || HF.coastAt(x, z) < 8) continue;
      // the ramp runs along the track: its landing zone must be clear and even too
      let clear = true;
      for (let t = 10; t <= 66 && clear; t += 8) {
        corridorAt(net, x + P.dx * t, z + P.dz * t, tmpC);
        const qx = x + P.dx * t;
        const qz = z + P.dz * t;
        if (tmpC.kind || ctx.lotAt(qx, qz) || ctx.lotAt(qx + P.dz * 8, qz - P.dx * 8) || ctx.lotAt(qx - P.dz * 8, qz + P.dx * 8) || HF.coastAt(x + P.dx * t, z + P.dz * t) < 6) clear = false;
      }
      if (!clear || !landingOf(x - P.dx * 7, z - P.dz * 7, P.dx, P.dz, ctx.groundAt(x, z), 18)) continue;
      placed.push({ x, z });
      ctx.addPoi('stunt_jump', (s.name || 'ダート') + ' ジャンプ台', x, ctx.groundAt(x, z), z, Math.atan2(P.dx, P.dz), null, { length: 9, height: 2.6, speed: 20 });
    }
  }

  yield;
  // ---- collectibles ---------------------------------------------------------------------------------
  {
    const box = { x0: -6200, z0: -6700, x1: 5400, z1: 2950 };
    const got = [];
    const crng = new RNG((seed ^ 0xc011ec7) >>> 0);
    const tryAt = (x, z, minGap) => {
      if (HF.coastAt(x, z) < 12) return false;
      if (got.some((q) => Math.abs(q.x - x) < minGap && Math.abs(q.z - z) < minGap)) return false;
      corridorAt(net, x, z, tmpC);
      if (tmpC.kind === 1) return false;
      const lot = ctx.lotAt(x, z);
      if (lot && lot.zone !== 'park' && lot.zone !== 'plaza') return false;
      if (ctx.water) {
        ctx.water(x, z, wq);
        if (wq.kind && wq.dist < 8) return false;
      }
      got.push({ x, z });
      ctx.addPoi('collectible', '招き猫', x, ctx.groundAt(x, z), z, 0, null, { index: got.length });
      return true;
    };
    // city parks and plazas first
    for (const l of lots) {
      if (got.length >= 30) break;
      if ((l.zone === 'park' || l.zone === 'plaza') && !l.poi && crng.chance(0.25)) tryAt(l.cx, l.cz, 150);
    }
    // the rest scattered over the whole island (and the islets)
    for (let i = 0; i < 20000 && got.length < 110; i++) {
      if ((i & 15) === 0 && due()) yield;
      const x = box.x0 + crng.next() * (box.x1 - box.x0);
      const z = box.z0 + crng.next() * (box.z1 - box.z0);
      tryAt(x, z, 260);
    }
    for (const [x, z] of [[1500, 5700], [1200, 6300], [6650, -2750], [5550, -760], [2520, 3480]]) tryAt(x, z, 60);
  }
}
