// MUGEN CITY — economy world presence (helper of economy.js → G.economy.world).
//
// * Map blips: owned safehouses (green house), owned businesses (yellow, blinking when the till is
//   nearly full) and owned vehicles out in the world (cyan, by class) — `kind: 'base'` so the map
//   filter can group them with 拠点. Shops themselves are drawn by the map's POI layer.
// * Stand signs (スタンド看板 「営業中 / 準備中」) beside the doors of nearby shops with opening hours:
//   two instanced meshes (open / closed), lit at night.
// * Shop life: clerks greet on entry and thank on exit, react to a drawn gun, cower at gunfire;
//   a browsing customer sometimes walks to the counter and pays first (a short queue).
// * First-visit tutorial hints per service (`G.ui.hint`).
// * Owned vehicles: keyless lock (locks when the player walks away, unlocks on approach, alarm
//   armed), alarm warnings, and far-away owned vehicles are returned to their garage.

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';
import { yen, toast, sfx, entranceOf, groundY, poiById, ecoHint } from './eco_util.js';

// ------------------------------------------------------------------------------------------------
// tables
// ------------------------------------------------------------------------------------------------

const GREET = {
  convenience_store: ['いらっしゃいませー!', 'いらっしゃいませ、こんにちはー'],
  gun_shop: ['らっしゃい。何をお探しで?', 'いらっしゃい。物騒なのが要るのかい'],
  clothing_shop: ['いらっしゃいませ、ご自由にご覧ください', '新作入ってますよ!'],
  bank: ['いらっしゃいませ。ご用件をどうぞ'],
  casino: ['ようこそ、ムゲンカジノへ!'],
  hospital: ['どうされましたか?'],
  police_station: ['どうしました?'],
  gas_station: ['いらっしゃいませー!'],
  car_dealer: ['いらっしゃいませ!試乗もできますよ'],
  mod_garage: ['へい、らっしゃい!'],
  paint_shop: ['いらっしゃい!何色にする?'],
  restaurant: ['いらっしゃいませー!何名様ですか?'],
  bar: ['いらっしゃい。何にする?'],
  barber: ['いらっしゃいませ、どうぞこちらへ'],
  gym: ['ようこそ!今日も鍛えていこう!'],
  pawn_shop: ['いらっしゃい。何か売るのかい?'],
  arcade: ['いらっしゃいませー!'],
  hotel: ['いらっしゃいませ。チェックインですか?'],
  hangar: ['いらっしゃいませ。空の旅はいかが?'],
  marina: ['いらっしゃい!海はいいぞ'],
  farm: ['とれたてだよー!'],
};
const THANKS = ['ありがとうございましたー!', 'またお越しくださいませ!', 'ありがとうございましたー'];
const ARMED = ['お、お客様…武器はおしまいください…', 'ひっ…物騒なものはしまってください', 'ちょ、ちょっと…それ本物ですか?'];

const HINTS = {
  convenience_store: ['コンビニ', 'store', '食べ物や回復アイテム、日用品が買えます。野菜や果物の買取もしています。'],
  gun_shop: ['銃砲店', 'weapon', '武器・弾薬・防具を販売。射撃スキルやミッションの進行で品ぞろえが増えます。'],
  clothing_shop: ['ブティック', 'shirt', '服を試着して購入できます。買った服は家のクローゼットでいつでも着替えられます。'],
  bank: ['銀行', 'bank', '現金を預けておけば、ダウンや逮捕で失うことはありません。預金には毎日利息がつきます。'],
  casino: ['カジノ', 'dice', 'スロット・ブラックジャック・ルーレットで遊べます。1日の勝ち額には上限があります。'],
  hospital: ['病院', 'hospital', 'ケガの治療ができます。ダウンすると最寄りの病院に運ばれ、治療費がかかります。'],
  police_station: ['警察署', 'police', '軽い手配なら罰金で解決、自首もできます。落とし物もここで受け取れます。'],
  gas_station: ['ガソリンスタンド', 'fuel', '車でポンプに停まると給油・洗車・ニトロ補充。売店もあります。'],
  car_dealer: ['カーディーラー', 'car', '新車を購入するとガレージに登録され、スタッフが運転して届けてくれます。'],
  mod_garage: ['整備工場', 'wrench', '車でベイに入ると修理・性能アップ・ナンバー変更ができます。'],
  paint_shop: ['塗装工房', 'spray', '車でブースに入って塗り替え。手配中なら警察の目をくらませます。'],
  restaurant: ['食事処', 'bowl', '食事で体力回復と一時的な効果が得られます。'],
  bar: ['バー', 'glass', 'お酒を飲むと酔います。飲酒運転は危険です。'],
  barber: ['理容室', 'scissors', '髪型やひげを変えられます。'],
  gym: ['ジム', 'dumbbell', 'トレーニングで筋力やスタミナのスキルが上がります。'],
  pawn_shop: ['質屋', 'pawn', '持ち物を現金に換えられます。'],
  arcade: ['ゲームセンター', 'gamepad', 'ミニゲームで遊べます。'],
  hotel: ['ホテル', 'bed', '休憩や宿泊で時間を進め、体力を回復できます。'],
  hangar: ['航空機販売', 'plane', '飛行機やヘリはヘリポート付きの物件でのみ保管できます。'],
  marina: ['マリーナ', 'boat', 'ボートの購入と、魚や収穫物の高値買取。ボートは桟橋付きの物件で保管します。'],
  farm: ['直売所', 'barn', '収穫物を高く買い取ってくれます。'],
  safehouse: ['セーフハウス', 'home', '家に入るとセーブ・睡眠・着替え・保管庫が使えます。車は家の前で「ガレージに入れる」。'],
};

/** POI types that get a stand sign (opening hours matter there) */
const SIGN_TYPES = new Set(['restaurant', 'bar', 'barber', 'gym', 'arcade', 'pawn_shop', 'gun_shop', 'farm', 'clothing_shop', 'convenience_store', 'car_dealer', 'casino', 'hotel']);
const SIGN_R = 95;
const SIGN_MAX = 24;
const BLIP_COLORS = { home: '#3DDC97', biz: '#FFD23F', veh: '#2DE2E6' };
const RETURN_R = 700;
const LOCK_R = 16;
const UNLOCK_R = 4.5;

// ------------------------------------------------------------------------------------------------
// state
// ------------------------------------------------------------------------------------------------

const blips = new Map(); // id → signature string
const seenIds = new Set();
let scanT = 0;
let slowT = 0;
let visit = null; // {poi, clerk, armedT, bought}
const timers = []; // {t, fn}
const fx = { greetT: new Map() };
let lastGunfireT = -1e9;

function rnd(list) {
  return list[Math.floor(Math.random() * list.length) % list.length];
}

function bubble(npc, text, sec, opts) {
  if (npc && npc.alive !== false && G.ui && G.ui.speechBubble) {
    try {
      G.ui.speechBubble(npc, text, sec || 2.6, opts);
    } catch (_) {
      /* ignore */
    }
  }
}

function later(sec, fn) {
  timers.push({ t: sec, fn });
}

function hint(type) {
  const h = HINTS[type];
  if (h) ecoHint('eco_svc_' + type, h[2], { title: h[0], icon: h[1] });
}

function rangedDrawn() {
  const I = G.inventory;
  const id = I && I.current;
  if (!id || id === 'fist') return false;
  const d = G.weapons && G.weapons.defs ? G.weapons.defs[id] : null;
  if (!d) return false;
  return d.type === 'gun' || d.type === 'launcher';
}

function clerkFor(poi, interior) {
  if (interior && interior.clerkNpc) return interior.clerkNpc;
  const S = G.shops;
  return S && S.clerkOf ? S.clerkOf(poi) : null;
}

// ------------------------------------------------------------------------------------------------
// stand signs
// ------------------------------------------------------------------------------------------------

const signs = { built: false, meshes: null, tex: null, mat: null, geos: null, n: [0, 0], list: [], lastNight: -1, place: new Map() };
const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const _up = new THREE.Vector3(0, 1, 0);

function drawSignTexture(emissive) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d');
  const font = '"Hiragino Sans","Noto Sans JP","Yu Gothic",system-ui,sans-serif';
  const cell = (y0, main, sub, col, glow) => {
    // dark board with a thin bright frame
    const grd = g.createLinearGradient(0, y0, 0, y0 + 240);
    grd.addColorStop(0, emissive ? '#000' : '#1b1f2a');
    grd.addColorStop(1, emissive ? '#000' : '#0c0e14');
    g.fillStyle = grd;
    g.fillRect(0, y0, 256, 240);
    g.strokeStyle = col;
    g.lineWidth = 6;
    g.strokeRect(12, y0 + 12, 232, 216);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.shadowColor = glow;
    g.shadowBlur = 18;
    g.fillStyle = col;
    g.font = '900 64px ' + font;
    g.fillText(main, 128, y0 + 100);
    g.shadowBlur = 8;
    g.font = '800 30px ' + font;
    g.fillStyle = emissive ? '#8a8f99' : '#e9edf5';
    g.fillText(sub, 128, y0 + 172);
    g.shadowBlur = 0;
  };
  cell(0, '営業中', 'OPEN', '#2DE2E6', 'rgba(45,226,230,.9)');
  cell(256, '準備中', 'CLOSED', '#FF3D71', 'rgba(255,61,113,.9)');
  // frame / legs strip
  g.fillStyle = emissive ? '#000' : '#2a2d33';
  g.fillRect(0, 240, 256, 16);
  g.fillRect(0, 496, 256, 16);
  const t = new THREE.CanvasTexture(c);
  t.name = emissive ? 'eco:signs:emissive' : 'eco:signs';
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  // drawn once: the canvas is only needed for the upload
  if (G.textures && G.textures.manage) G.textures.manage(t);
  return t;
}

/** A-frame stand sign, feet at origin, facing +Z; uv cell 0 = open, 1 = closed */
function signGeometry(cellIdx) {
  const pos = [];
  const uv = [];
  const nrm = [];
  const idx = [];
  const v0 = cellIdx === 0 ? 1 : 0.5; // canvas top → uv v = 1
  const vTop = v0 - 0.004;
  const vBot = v0 - 240 / 512 + 0.004;
  const vFrame = cellIdx === 0 ? 1 - 248 / 512 : 1 - 504 / 512;
  const W = 0.56;
  const H = 0.95;
  const tilt = 0.2; // radians from vertical
  const quad = (a, b, c, d, n, uvs) => {
    const base = pos.length / 3;
    for (const p of [a, b, c, d]) pos.push(p[0], p[1], p[2]);
    for (let i = 0; i < 4; i++) nrm.push(n[0], n[1], n[2]);
    for (const u of uvs) uv.push(u[0], u[1]);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  const dz = Math.sin(tilt) * H;
  const hy = Math.cos(tilt) * H;
  const nf = [0, Math.sin(tilt), Math.cos(tilt)];
  const nb = [0, Math.sin(tilt), -Math.cos(tilt)];
  const inset = 0.035;
  // front board (tilted back), slightly proud of the frame
  quad([-W / 2 + inset, 0.06, dz + 0.012], [W / 2 - inset, 0.06, dz + 0.012], [W / 2 - inset, hy - 0.04, 0.012 + 0.04 * Math.tan(tilt)], [-W / 2 + inset, hy - 0.04, 0.012 + 0.04 * Math.tan(tilt)], nf, [[0.02, vBot], [0.98, vBot], [0.98, vTop], [0.02, vTop]]);
  // back board
  quad([W / 2 - inset, 0.06, -dz - 0.012], [-W / 2 + inset, 0.06, -dz - 0.012], [-W / 2 + inset, hy - 0.04, -0.012 - 0.04 * Math.tan(tilt)], [W / 2 - inset, hy - 0.04, -0.012 - 0.04 * Math.tan(tilt)], nb, [[0.02, vBot], [0.98, vBot], [0.98, vTop], [0.02, vTop]]);
  // frame: two A legs per side + top cap (thin boxes as quads facing out)
  const fu = [[0.1, vFrame], [0.9, vFrame], [0.9, vFrame], [0.1, vFrame]];
  for (const sx of [-1, 1]) {
    const x0 = sx * (W / 2);
    const x1 = sx * (W / 2 - inset);
    for (const sz of [-1, 1]) {
      const n = sz > 0 ? nf : nb;
      quad(sz > 0 ? [Math.min(x0, x1), 0, sz * dz] : [Math.max(x0, x1), 0, sz * dz], sz > 0 ? [Math.max(x0, x1), 0, sz * dz] : [Math.min(x0, x1), 0, sz * dz], sz > 0 ? [Math.max(x0, x1), hy, 0] : [Math.min(x0, x1), hy, 0], sz > 0 ? [Math.min(x0, x1), hy, 0] : [Math.max(x0, x1), hy, 0], n, fu);
      // outer side face of the leg
      quad([x0, 0, sz > 0 ? 0.0 : -dz], [x0, 0, sz > 0 ? dz : 0.0], [x0, hy, 0.01], [x0, hy, -0.01], [sx, 0, 0], fu);
    }
  }
  quad([-W / 2, hy, 0.03], [W / 2, hy, 0.03], [W / 2, hy + 0.03, 0], [-W / 2, hy + 0.03, 0], [0, 0.7, 0.7], fu);
  quad([W / 2, hy, -0.03], [-W / 2, hy, -0.03], [-W / 2, hy + 0.03, 0], [W / 2, hy + 0.03, 0], [0, 0.7, -0.7], fu);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

function buildSigns() {
  if (signs.built || !G.scene || typeof document === 'undefined') return;
  signs.built = true;
  try {
    signs.tex = drawSignTexture(false);
    signs.emi = drawSignTexture(true);
    signs.mat = new THREE.MeshStandardMaterial({ map: signs.tex, emissiveMap: signs.emi, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: 0.55, metalness: 0.1, side: THREE.DoubleSide });
    signs.geos = [signGeometry(0), signGeometry(1)];
    signs.meshes = signs.geos.map((geo) => {
      const m = new THREE.InstancedMesh(geo, signs.mat, SIGN_MAX);
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = true;
      m.receiveShadow = false;
      m.name = 'eco_signs';
      G.scene.add(m);
      return m;
    });
  } catch (err) {
    reportError(err, 'economy', 'signs.build');
  }
}

function disposeSigns() {
  if (!signs.built) return;
  if (signs.meshes) for (const m of signs.meshes) if (m.parent) m.parent.remove(m);
  if (signs.geos) for (const g of signs.geos) g.dispose();
  if (signs.mat) signs.mat.dispose();
  if (signs.tex) signs.tex.dispose();
  if (signs.emi) signs.emi.dispose();
  signs.built = false;
  signs.meshes = null;
  signs.list.length = 0;
}

function signPlace(poi) {
  // landmark shops: next to the door spot; others: beside the entrance on the street side
  const L = G.landmarks;
  let x;
  let z;
  let yaw;
  let door = null;
  try {
    const rec = L && L.get ? L.get(poi) : null;
    if (rec) {
      const sp = L.spots(poi);
      door = sp && sp.door && sp.door[0];
    }
  } catch (_) {
    door = null;
  }
  if (door) {
    yaw = door.yaw + Math.PI; // the door spot faces in
    const side = yaw + Math.PI / 2;
    x = door.x + Math.sin(side) * 1.9 + Math.sin(yaw) * 0.5;
    z = door.z + Math.cos(side) * 1.9 + Math.cos(yaw) * 0.5;
  } else {
    const e = entranceOf(poi, 2.0);
    yaw = e.yaw;
    const side = yaw - Math.PI / 2;
    x = e.x + Math.sin(side) * 1.8;
    z = e.z + Math.cos(side) * 1.8;
  }
  const W = G.world;
  const y = W && W.groundAt ? W.groundAt(x, z) : groundY(x, z);
  return { x, y: Number.isFinite(y) ? y : groundY(x, z), z, yaw: yaw + 0.25 };
}

function updateSigns() {
  const p = G.player;
  if (!p || !p.pos || !G.world || !G.world.poisNear) return;
  buildSigns();
  if (!signs.meshes) return;
  const near = G.world.poisNear(p.pos.x, p.pos.z, SIGN_R);
  const S = G.shops;
  signs.n[0] = signs.n[1] = 0;
  signs.list.length = 0;
  for (const poi of near) {
    if (!SIGN_TYPES.has(poi.type)) continue;
    if (signs.n[0] + signs.n[1] >= SIGN_MAX) break;
    let pl = signs.place.get(poi.id);
    if (!pl) {
      pl = signPlace(poi);
      signs.place.set(poi.id, pl);
    }
    const open = S && S.isOpen ? S.isOpen(poi) : true;
    const k = open ? 0 : 1;
    _p.set(pl.x, pl.y, pl.z);
    _q.setFromAxisAngle(_up, pl.yaw);
    _m4.compose(_p, _q, _s);
    signs.meshes[k].setMatrixAt(signs.n[k]++, _m4);
    signs.list.push({ poi: poi.id, open, x: pl.x, y: pl.y, z: pl.z, yaw: pl.yaw });
  }
  for (let k = 0; k < 2; k++) {
    signs.meshes[k].count = signs.n[k];
    signs.meshes[k].instanceMatrix.needsUpdate = true;
  }
  const night = G.sky && Number.isFinite(G.sky.nightFactor) ? G.sky.nightFactor : 0;
  if (Math.abs(night - signs.lastNight) > 0.02) {
    signs.lastNight = night;
    signs.mat.emissiveIntensity = 0.28 + 1.5 * night;
  }
}

// ------------------------------------------------------------------------------------------------
// landmark rides
// ------------------------------------------------------------------------------------------------

const RIDE_FEE = 500;
let rideOn = false;

function chargeRide(poi) {
  const E = G.economy;
  if (!E) return 0;
  const name = (poi && poi.name) || '観覧車';
  if (E.spend(RIDE_FEE, 'ride')) {
    if (E.receipt) E.receipt({ shop: name, poi: poi && typeof poi === 'object' ? poi : null, lines: [{ label: '乗車券', qty: 1, price: RIDE_FEE }], total: RIDE_FEE, icon: 'ferris' });
    G.events.emit('shop:purchase', { shop: 'ride', item: 'ride_ticket', price: RIDE_FEE, poi: poi || null });
    return RIDE_FEE;
  }
  toast('所持金が足りないので、今回は係員のサービスで無料', 'info', 'ferris');
  return 0;
}

// ------------------------------------------------------------------------------------------------
// blips
// ------------------------------------------------------------------------------------------------

function setBlip(id, spec, sig) {
  const M = G.ui && G.ui.minimap;
  if (!M || !M.addBlip) return;
  seenIds.add(id);
  if (blips.get(id) === sig) return;
  blips.set(id, sig);
  M.addBlip(spec);
}

function updateBlips() {
  const E = G.economy;
  const P = E && E.properties;
  if (!P || !P.list) return;
  seenIds.clear();
  for (const pr of P.list) {
    if (!pr.owned || !pr.poi) continue;
    if (pr.kind === 'safehouse') {
      const id = 'eco_prop_' + pr.id;
      setBlip(id, { id, pos: { x: pr.poi.x, y: pr.poi.y || 0, z: pr.poi.z }, icon: 'home', color: BLIP_COLORS.home, label: pr.name, kind: 'base', big: true }, 'h' + pr.name);
    } else {
      const id = 'eco_prop_' + pr.id;
      const full = pr.pending >= (P.hourly(pr.id) || 1) * 24;
      setBlip(id, { id, pos: { x: pr.poi.x, y: pr.poi.y || 0, z: pr.poi.z }, icon: (pr.biz && pr.biz.icon) || 'cash', color: BLIP_COLORS.biz, label: pr.name + (pr.pending >= 1 ? '(売上 ' + yen(Math.floor(pr.pending)) + ')' : ''), kind: 'base', big: true, blink: full }, 'b' + (full ? 1 : 0) + Math.floor(pr.pending / 10000));
    }
  }
  const pl = G.player;
  for (const r of P.garageList()) {
    const v = r.live;
    if (!v || v.alive === false || (pl && pl.vehicle === v)) continue;
    const id = 'eco_veh_' + r.uid;
    const def = v.def || {};
    const icon = { boat: 'boat', heli: 'heli', plane: 'plane', bike: 'scooter', bicycle: 'bike', truck: 'truck', bus: 'bus' }[def.class] || 'car';
    const alarm = !!v.alarmActive;
    setBlip(id, { id, entity: v, icon, color: BLIP_COLORS.veh, label: (def.name || '愛車') + ' ' + (r.plate || ''), kind: 'base', blink: alarm, edge: alarm }, 'v' + (alarm ? 1 : 0));
  }
  const M = G.ui && G.ui.minimap;
  for (const id of blips.keys()) {
    if (seenIds.has(id)) continue;
    blips.delete(id);
    if (M && M.removeBlip) M.removeBlip(id);
  }
}

function clearBlips() {
  const M = G.ui && G.ui.minimap;
  for (const id of blips.keys()) if (M && M.removeBlip) M.removeBlip(id);
  blips.clear();
}

// ------------------------------------------------------------------------------------------------
// owned vehicles: keyless lock, alarm, return to garage
// ------------------------------------------------------------------------------------------------

function updateOwnedVehicles() {
  const P = G.economy && G.economy.properties;
  const pl = G.player;
  if (!P || !pl || !pl.pos) return;
  for (const r of P.garageList()) {
    const v = r.live;
    if (!v || v.alive === false || v.wrecked) continue;
    const inside = pl.vehicle === v;
    if (inside) {
      r._alarmTold = false;
      continue;
    }
    const occupied = !!v.driver || (v.passengers && v.passengers.length > 0);
    const dx = v.pos.x - pl.pos.x;
    const dz = v.pos.z - pl.pos.z;
    const d2 = dx * dx + dz * dz;
    if (v.alarm !== true) v.alarm = true;
    if (v.locked && d2 < UNLOCK_R * UNLOCK_R && pl.state === 'foot') {
      v.locked = false;
      if (v.stopAlarm && v.alarmActive) v.stopAlarm();
      sfx('ui_tap', { pos: v.pos, volume: 0.5, pitch: 1.4 });
    } else if (!v.locked && !occupied && d2 > LOCK_R * LOCK_R && r.state === 'out') {
      v.locked = true;
      sfx('ui_tap', { pos: v.pos, volume: 0.45, pitch: 1.8 });
    }
    if (v.alarmActive && !r._alarmTold) {
      r._alarmTold = true;
      toast((v.def ? v.def.name : '愛車') + ' のアラームが鳴っている!', 'bad', 'siren', r.plate || '');
    } else if (!v.alarmActive) r._alarmTold = false;
    if (r.state === 'out' && !occupied && d2 > RETURN_R * RETURN_R) {
      try {
        G.vehicles.despawn(v); // vehicle:despawn → the record goes back to 'stored'
      } catch (err) {
        reportError(err, 'economy', 'owned.return');
      }
      r.live = null;
      r.state = 'stored';
      const home = P.get(r.home);
      toast((v.def ? v.def.name : '車') + ' をガレージに戻しました', 'info', 'parking', home ? home.name : '');
    }
  }
}

// ------------------------------------------------------------------------------------------------
// shop life: greetings, armed reactions, queue
// ------------------------------------------------------------------------------------------------

function startVisit(poi, interior) {
  if (!poi) return;
  const clerk = clerkFor(poi, interior);
  visit = { poi, interior: interior || null, clerk, armedT: 0, warned: false, bought: false, t: 0 };
  hint(poi.type);
  const now = G.time ? G.time.now : 0;
  const lastG = fx.greetT.get(poi.id) || -1e9;
  if (clerk && clerk.alive !== false && now - lastG > 20) {
    fx.greetT.set(poi.id, now);
    const lines = GREET[poi.type] || GREET.convenience_store;
    const S = G.shops;
    const open = !S || !S.isOpen || S.isOpen(poi);
    later(0.35, () => bubble(clerk, open ? rnd(lines) : '申し訳ありません、ただいま準備中です', 2.8));
  }
  maybeQueue(poi);
}

function endVisit(poi) {
  const v = visit;
  if (!v || (poi && v.poi && v.poi.id !== poi.id)) return;
  visit = null;
  if (v.bought && v.clerk && v.clerk.alive !== false) bubble(v.clerk, rnd(THANKS), 2.4);
  const S = G.shops;
  // walked out while a shop screen of this place is still open (pushed / teleported / streamed)
  if (S && S.current && S._openPoi === v.poi && G.ui && G.ui.panelOpen && G.ui.closePanel) {
    const pl = G.player;
    const far = !pl || !pl.pos || (pl.pos.x - v.poi.x) ** 2 + (pl.pos.z - v.poi.z) ** 2 > 30 * 30;
    if (far) G.ui.closePanel();
  }
}

function maybeQueue(poi) {
  const N = G.npcs;
  const I = G.interiors;
  if (!N || !N.list || !I || !I.counterSpot || Math.random() > 0.6) return;
  let spot = null;
  try {
    spot = I.counterSpot(poi);
  } catch (_) {
    spot = null;
  }
  if (!spot) return;
  let cust = null;
  for (const n of N.list) {
    if (n && n.isCustomer && n.alive !== false && n.shopAt && n.shopAt.id === poi.id && typeof n.goTo === 'function') {
      cust = n;
      break;
    }
  }
  if (!cust) return;
  const home = { x: cust.pos.x, y: cust.pos.y, z: cust.pos.z };
  const clerk = clerkFor(poi, null);
  try {
    cust.goTo({ x: spot.x, y: spot.y, z: spot.z }, {
      stopDist: 0.4,
      onArrive: (n) => {
        bubble(n, rnd(['これお願いします', 'これください', 'あと、からあげも']), 2.2);
        later(2.6, () => {
          if (clerk) bubble(clerk, rnd(['ありがとうございましたー!', 'レシートどうぞー', 'またどうぞー']), 2);
          later(1.2, () => {
            if (n.alive !== false && typeof n.goTo === 'function') {
              try {
                n.goTo(home, { stopDist: 0.3, onArrive: (m) => m.setBehavior && m.setBehavior('idle') });
              } catch (_) {
                /* ignore */
              }
            }
          });
        });
      },
    });
    cust._ecoQueue = true;
  } catch (err) {
    reportError(err, 'economy', 'queue');
  }
}

function updateVisit(dt) {
  const v = visit;
  if (!v) return;
  v.t += dt;
  const clerk = v.clerk && v.clerk.alive !== false ? v.clerk : null;
  if (!clerk || (G.shops && G.shops.robbery)) return;
  if (rangedDrawn() && v.poi.type !== 'gun_shop' && v.poi.type !== 'police_station') {
    v.armedT += dt;
    if (!v.warned && v.armedT > 0.8) {
      v.warned = true;
      bubble(clerk, rnd(ARMED), 3, { style: 'shout' });
    }
  } else v.armedT = 0;
}

/** non-landmark entrances: start / end a visit by distance to the door */
function updateEntranceVisits() {
  const S = G.shops;
  const pl = G.player;
  if (!S || !S.entranceIds || !pl || !pl.pos) return;
  if (visit && !visit.interior) {
    const e = S.entranceFor(visit.poi);
    if (!e || (e.pos.x - pl.pos.x) ** 2 + (e.pos.z - pl.pos.z) ** 2 > 9 * 9) endVisit(visit.poi);
    return;
  }
  if (visit) return;
  for (const id of S.entranceIds()) {
    const e = S.entranceFor(id);
    if (!e || !e.poi) continue;
    if ((e.pos.x - pl.pos.x) ** 2 + (e.pos.z - pl.pos.z) ** 2 < 4.5 * 4.5) {
      startVisit(e.poi, null);
      break;
    }
  }
}

// ------------------------------------------------------------------------------------------------
// API
// ------------------------------------------------------------------------------------------------

export const world = {
  /** first-visit service hints (off under ?test=1 so they never cover other scenarios' hint cards) */
  hints: true,
  /** stand signs currently placed: [{poi (id), open, x, y, z}] */
  get signs() {
    return signs.list;
  },
  /** blip ids we show */
  blipIds() {
    return Array.from(blips.keys());
  },
  /** the shop the player is visiting: {poi, clerk, warned, bought} | null */
  get visit() {
    return visit;
  },
  HINTS,
  GREET,

  /** refresh() — recompute blips / signs now (tests) */
  refresh() {
    updateBlips();
    updateSigns();
    updateOwnedVehicles();
  },

  /** visitShop(poi) / leaveShop(poi) — tests: as if the player walked in / out */
  visitShop(poi) {
    const p = typeof poi === 'object' ? poi : poiById(poi);
    if (p) startVisit(p, null);
    return visit;
  },
  leaveShop(poi) {
    endVisit(poi || (visit && visit.poi));
  },

  /** ticket price of a landmark ride (yen) */
  rideFee: RIDE_FEE,

  reset() {
    clearBlips();
    rideOn = false;
    visit = null;
    timers.length = 0;
    fx.greetT.clear();
  },

  init() {
    if (G.flags && G.flags.test) this.hints = false;
    const on = (n, f) => G.events.on(n, f);
    on('interior:enter', (e) => {
      if (e && e.poi) startVisit(e.poi, e.interior);
    });
    on('interior:exit', (e) => endVisit(e && e.poi));
    on('shop:purchase', (e) => {
      if (visit && e && (!e.poi || !visit.poi || e.poi.id === visit.poi.id)) visit.bought = true;
    });
    on('shop:open', (e) => {
      if (e && e.type) hint(e.poi && e.poi.type ? e.poi.type : e.type);
    });
    on('weapon:fire', (e) => {
      if (!e || e.shooter !== G.player || !visit) return;
      const now = G.time ? G.time.now : 0;
      if (now - lastGunfireT < 4) return;
      lastGunfireT = now;
      const c = visit.clerk;
      if (c && c.alive !== false && visit.poi.type !== 'gun_shop') {
        bubble(c, 'きゃあっ!', 2, { style: 'shout' });
        try {
          if (c.setBehavior) c.setBehavior('cower');
        } catch (_) {
          /* ignore */
        }
      }
    });
    on('fasttravel:done', () => visit && endVisit(visit.poi));
    // landmark rides (ferris wheel): ¥500 ticket, one receipt toast; short on cash = free ride
    on('landmark:ride', (e) => {
      if (!e) return;
      if (!e.on) {
        rideOn = false;
        return;
      }
      if (rideOn) return;
      rideOn = true;
      chargeRide(e.poi || null);
    });
  },

  start() {
    updateBlips();
  },

  update(dt) {
    for (let i = timers.length - 1; i >= 0; i--) {
      const t = timers[i];
      t.t -= dt;
      if (t.t <= 0) {
        timers.splice(i, 1);
        try {
          t.fn();
        } catch (err) {
          reportError(err, 'economy', 'world.timer');
        }
      }
    }
    updateVisit(dt);
    scanT += dt;
    if (scanT >= 0.5) {
      scanT = 0;
      try {
        updateEntranceVisits();
        updateOwnedVehicles();
      } catch (err) {
        reportError(err, 'economy', 'world.scan');
      }
    }
    slowT += dt;
    if (slowT >= 1) {
      slowT = 0;
      try {
        updateBlips();
        updateSigns();
      } catch (err) {
        reportError(err, 'economy', 'world.slow');
      }
    }
  },

  dispose() {
    clearBlips();
    disposeSigns();
  },
};
