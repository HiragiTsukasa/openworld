// MUGEN CITY — activities: 100 招き猫 (module `missions`, stage 2).
//
// One lucky cat at each of the first 100 `collectible` POIs (by `data.index`). Cats near the player
// are shown from a small pool (procedural figurine with a waving paw, golden halo, sparkles);
// within 30 m a chime rings faster and higher the closer you get. Touching one (on foot or in a
// vehicle) collects it: counter splash, `G.inventory.give('collectible')` (stats / completion),
// rewards every 10 (money, gadgets, a vehicle, the golden finale). Map hints can be bought in the
// アクティビティ app (3 nearest cats, or the full cat map). Saved: found indices + revealed ones.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { safe, yen, sfx, toast, pay, spend, GOLD, CORAL, makeGlow, colored, merge, mat, particles } from './act_util.js';
import { splash } from './act_hud.js';
import { botMove } from './mis_util.js';

const TOTAL = 100;
const cats = []; // {i, x, y, z, poi}
const found = new Set();
const revealed = new Set();
const pool = []; // {group, paw, glow, cat}
const shownCats = new Map(); // cat index → pool entry
const HINT_FEE = 5000;
const MAP_FEE = 250000;
const REWARDS = {
  10: { money: 50000, text: '¥50,000' },
  20: { money: 100000, gadget: 'grapple', text: '¥100,000 + グラップル' },
  30: { money: 150000, text: '¥150,000' },
  40: { money: 200000, gadget: 'glider', text: '¥200,000 + ウイングスーツ' },
  50: { money: 300000, vehicle: { id: 'buggy', color: 0xffd23f }, text: '¥300,000 + 金のバギー' },
  60: { money: 400000, text: '¥400,000' },
  70: { money: 500000, gadget: 'hoverboard', text: '¥500,000 + ホバーボード' },
  80: { money: 600000, text: '¥600,000' },
  90: { money: 800000, text: '¥800,000' },
  100: { money: 2000000, vehicle: { id: 'supercar', color: 0xffc83a }, text: '¥2,000,000 + 黄金のスーパーカー' },
};

let geo = null;
let pawGeo = null;
let catMat = null;
let scanT = 0;
let chimeT = 0;

function buildGeo() {
  if (geo) return;
  const W = 0xf6f3ee;
  const parts = [];
  // pedestal (dark lacquer cushion)
  parts.push(colored(new THREE.CylinderGeometry(0.42, 0.46, 0.12, 20), 0xa8162c, mat(0, 0.06, 0)));
  parts.push(colored(new THREE.TorusGeometry(0.4, 0.035, 6, 24), 0xffc83a, mat(0, 0.12, 0, Math.PI / 2)));
  // body + head
  parts.push(colored(new THREE.SphereGeometry(0.3, 20, 14), W, mat(0, 0.42, 0, 0, 0, 0, 1, 1.12, 0.9)));
  parts.push(colored(new THREE.SphereGeometry(0.25, 20, 14), W, mat(0, 0.86, 0.02, 0, 0, 0, 1.08, 0.95, 0.95)));
  // ears
  for (const s of [-1, 1]) {
    parts.push(colored(new THREE.ConeGeometry(0.085, 0.16, 8), W, mat(s * 0.14, 1.07, 0.0, 0, 0, -s * 0.35)));
    parts.push(colored(new THREE.ConeGeometry(0.05, 0.1, 6), 0xf29bb0, mat(s * 0.135, 1.06, 0.035, 0, 0, -s * 0.35)));
  }
  // face: eyes, nose, whisker cheeks
  for (const s of [-1, 1]) {
    parts.push(colored(new THREE.SphereGeometry(0.03, 8, 6), 0x1a1410, mat(s * 0.085, 0.9, 0.225, 0, 0, 0, 1.2, 0.55, 0.6)));
    parts.push(colored(new THREE.SphereGeometry(0.045, 8, 6), 0xf7b8c4, mat(s * 0.13, 0.82, 0.2, 0, 0, 0, 1, 0.6, 0.5)));
  }
  parts.push(colored(new THREE.SphereGeometry(0.022, 8, 6), 0xe0607a, mat(0, 0.85, 0.245)));
  // collar + bell
  parts.push(colored(new THREE.TorusGeometry(0.2, 0.03, 6, 24), 0xd01c34, mat(0, 0.66, 0.01, Math.PI / 2 + 0.15)));
  parts.push(colored(new THREE.SphereGeometry(0.05, 10, 8), 0xffc83a, mat(0, 0.61, 0.2)));
  // koban coin held in the right paw + right paw
  parts.push(colored(new THREE.CylinderGeometry(0.11, 0.11, 0.025, 16), 0xffc83a, mat(0.12, 0.42, 0.26, Math.PI / 2, 0, 0, 1, 1, 1.45)));
  parts.push(colored(new THREE.SphereGeometry(0.07, 10, 8), W, mat(0.15, 0.5, 0.22)));
  // tail + feet
  parts.push(colored(new THREE.SphereGeometry(0.07, 8, 6), W, mat(0.0, 0.22, -0.28, 0, 0, 0, 1, 0.8, 1.4)));
  for (const s of [-1, 1]) parts.push(colored(new THREE.SphereGeometry(0.08, 10, 8), W, mat(s * 0.13, 0.17, 0.2, 0, 0, 0, 1, 0.7, 1.1)));
  // calico spots
  parts.push(colored(new THREE.SphereGeometry(0.11, 10, 8), 0xf0a640, mat(-0.12, 0.98, -0.04, 0, 0, 0, 1, 0.55, 0.9)));
  parts.push(colored(new THREE.SphereGeometry(0.09, 10, 8), 0x2a2420, mat(0.17, 0.48, -0.12, 0, 0, 0, 0.7, 1, 1)));
  geo = merge(parts);
  const pp = [];
  pp.push(colored(new THREE.CylinderGeometry(0.055, 0.065, 0.26, 10), W, mat(0, 0.13, 0)));
  pp.push(colored(new THREE.SphereGeometry(0.075, 10, 8), W, mat(0, 0.28, 0)));
  pp.push(colored(new THREE.SphereGeometry(0.03, 6, 5), 0xf29bb0, mat(0, 0.29, 0.06, 0, 0, 0, 1.3, 1, 0.5)));
  pawGeo = merge(pp);
  catMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.05, emissive: 0xffe2a0, emissiveIntensity: 0.12 });
}

function makeCat() {
  buildGeo();
  const group = new THREE.Group();
  const body = new THREE.Mesh(geo, catMat);
  body.castShadow = true;
  group.add(body);
  const paw = new THREE.Mesh(pawGeo, catMat);
  paw.position.set(-0.2, 0.62, 0.05);
  group.add(paw);
  const glow = makeGlow(0xffd23f, 2.6, 0.55);
  glow.position.y = 0.7;
  group.add(glow);
  group.scale.setScalar(1.15);
  return { group, paw, glow, cat: null, t: Math.random() * 6 };
}

function loadCats() {
  cats.length = 0;
  const W = G.world;
  if (!W || !W.pois) return;
  const list = W.pois.filter((p) => p.type === 'collectible');
  list.sort((a, b) => ((a.data && a.data.index) || 0) - ((b.data && b.data.index) || 0));
  for (let i = 0; i < Math.min(TOTAL, list.length); i++) {
    const p = list[i];
    const y = W.groundAt ? W.groundAt(p.x, p.z) : p.y;
    cats.push({ i, x: p.x, y: Number.isFinite(y) ? y : p.y, z: p.z, poi: p.id });
  }
}

function hideCat(i) {
  const e = shownCats.get(i);
  if (!e) return;
  shownCats.delete(i);
  e.cat = null;
  if (e.group.parent) e.group.parent.remove(e.group);
  pool.push(e);
}

function showCat(c) {
  const e = pool.pop() || makeCat();
  e.cat = c;
  e.group.position.set(c.x, c.y + 0.02, c.z);
  if (G.scene) G.scene.add(e.group);
  shownCats.set(c.i, e);
}

function reward(n) {
  const r = REWARDS[n];
  if (!r) return;
  if (r.money) pay(r.money, 'collectible');
  if (r.gadget && G.gadgets && G.gadgets.unlock) safe(() => G.gadgets.unlock(r.gadget), 'gadget');
  if (r.vehicle) {
    const P = G.economy && G.economy.properties;
    if (P && P.addVehicle) safe(() => P.addVehicle({ id: r.vehicle.id, color: r.vehicle.color }), 'addVehicle');
  }
  if (G.ui && G.ui.banner) G.ui.banner('招き猫 ' + n + '匹 達成!', 'ごほうび: ' + r.text, { style: 'pass', duration: 4 });
  if (n === TOTAL && G.stats && G.stats.unlock) safe(() => G.stats.unlock('maneki_all'), 'ach');
  if (n >= 50 && G.news && G.news.auto) safe(() => G.news.auto('maneki', { n }), 'news');
}

function collectCat(c) {
  if (found.has(c.i)) return false;
  found.add(c.i);
  hideCat(c.i);
  unhint(c.i);
  const n = found.size;
  const pos = { x: c.x, y: c.y + 0.8, z: c.z };
  sfx('pickup', { pos, volume: 0.9 });
  sfx('bell', { pos, volume: 0.8, pitch: 1.6 });
  particles('confetti', pos, { count: 40 });
  particles('money', pos, { count: 12 });
  splash('招き猫 ' + n + ' / ' + TOTAL, REWARDS[n] ? 'ごほうび ' + REWARDS[n].text : '金運アップ!', GOLD);
  if (G.inventory && G.inventory.give) safe(() => G.inventory.give('collectible', 1), 'give');
  reward(n);
  G.events.emit('activity:collect', { index: c.i, count: n, total: TOTAL });
  if (G.save && G.save.now && !(G.debug && G.debug.testMode)) safe(() => G.save.now(), 'saveNow');
  return true;
}

// ---- map hints --------------------------------------------------------------------------------------------
function hintBlip(i) {
  const c = cats[i];
  const M = G.ui && G.ui.minimap;
  if (!c || !M || !M.addBlip) return;
  safe(() => M.addBlip({ id: 'actcat_' + i, pos: { x: c.x, y: 0, z: c.z }, icon: 'cat', color: GOLD, label: '招き猫', mapOnly: false, scale: 0.75, edge: false }), 'blip');
}

function unhint(i) {
  revealed.delete(i);
  const M = G.ui && G.ui.minimap;
  if (M && M.removeBlip) safe(() => M.removeBlip('actcat_' + i), 'unblip');
}

function refreshHints() {
  for (const i of revealed) if (!found.has(i)) hintBlip(i);
}

function buyHint(all) {
  const left = cats.filter((c) => !found.has(c.i) && !revealed.has(c.i));
  if (!left.length) return toast('もうヒントはない', 'info', 'cat');
  const fee = all ? MAP_FEE : HINT_FEE;
  if (!spend(fee, 'collect_hint')) return toast('お金が足りない', 'bad', 'yen');
  const P = G.player;
  const p = P ? P.pos : { x: 0, z: 0 };
  left.sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
  const pick = all ? left : left.slice(0, 3);
  for (const c of pick) {
    revealed.add(c.i);
    hintBlip(c.i);
  }
  toast(all ? '招き猫マップを手に入れた(残り ' + pick.length + ' 匹)' : '近くの招き猫 ' + pick.length + ' 匹を地図に記した', 'good', 'cat');
  sfx('ui_buy', { volume: 0.7 });
}

// ---- part API ------------------------------------------------------------------------------------------------
export const collect = {
  name: 'collect',
  cats,
  found,
  revealed,
  rewards: REWARDS,
  total: () => cats.length || TOTAL,

  start() {
    loadCats();
    const I = G.inventory;
    if (I && I.registerItem) safe(() => I.registerItem({ id: 'collectible', name: '招き猫', icon: 'cat', stack: 999, price: 0, category: 'collect', desc: '島じゅうに隠された金運の招き猫。10 匹ごとにごほうび' }), 'item');
    if (G.news && G.news.addKind) G.news.addKind('maneki', 'gossip', ['島の招き猫を {n} 匹集めた人物が現れる。「金運? もう上がりっぱなし」', '招き猫ハンター、ついに {n} 匹。神社関係者も一目置く']);
    refreshHints();
  },

  tick(sys, dt, rdt) {
    const P = G.player;
    if (!P || !P.pos || !cats.length) return;
    scanT -= rdt;
    if (scanT <= 0) {
      scanT = 0.5;
      // show the nearest cats within 140 m (max 6)
      for (const [i, e] of shownCats) {
        const c = e.cat;
        if (!c || found.has(i) || Math.hypot(c.x - P.pos.x, c.z - P.pos.z) > 160) hideCat(i);
      }
      if (shownCats.size < 6) {
        for (const c of cats) {
          if (found.has(c.i) || shownCats.has(c.i)) continue;
          if (Math.abs(c.x - P.pos.x) > 140 || Math.abs(c.z - P.pos.z) > 140) continue;
          if (Math.hypot(c.x - P.pos.x, c.z - P.pos.z) > 140) continue;
          // the ground may have been unknown at load time (chunk not built): refresh
          const gy = G.world.groundAt ? G.world.groundAt(c.x, c.z) : c.y;
          if (Number.isFinite(gy)) c.y = gy;
          showCat(c);
          if (shownCats.size >= 6) break;
        }
      }
    }
    let nearest = 1e9;
    let nc = null;
    for (const [, e] of shownCats) {
      const c = e.cat;
      e.t += rdt;
      e.group.rotation.y = e.t * 0.6;
      e.group.position.y = c.y + 0.02 + Math.sin(e.t * 2.2) * 0.05;
      e.paw.rotation.x = -0.4 + Math.sin(e.t * 5) * 0.45;
      e.glow.material.opacity = 0.42 + Math.sin(e.t * 3) * 0.12;
      const d = Math.hypot(c.x - P.pos.x, c.z - P.pos.z);
      if (d < nearest) {
        nearest = d;
        nc = c;
      }
      const dy = Math.abs(P.pos.y - c.y);
      const r = P.vehicle ? 3.4 : 1.9;
      if (d < r && dy < 3.5) {
        collectCat(c);
        break;
      }
    }
    // chime: faster + higher when closer
    if (nc && nearest < 30) {
      chimeT -= rdt;
      if (chimeT <= 0) {
        const k = 1 - nearest / 30;
        chimeT = 2.4 - k * 1.8;
        sfx('bell', { pos: { x: nc.x, y: nc.y + 1, z: nc.z }, volume: 0.25 + k * 0.45, pitch: 1.4 + k * 0.8 });
        if (k > 0.5) particles('spark', { x: nc.x, y: nc.y + 0.9, z: nc.z }, { count: 4, color: 0xffd23f });
      }
    } else chimeT = 0;
  },

  /** collect(index) — debug / bots: collect a cat by index */
  collect(i) {
    const c = cats[i | 0];
    return c ? collectCat(c) : false;
  },

  /** botNext() — debug: teleport next to the nearest uncollected cat */
  botNext() {
    const P = G.player;
    let best = null;
    let bd = 1e18;
    for (const c of cats) {
      if (found.has(c.i)) continue;
      const d = (c.x - P.pos.x) ** 2 + (c.z - P.pos.z) ** 2;
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    if (best) botMove(best.x + 3, best.z);
    return best;
  },

  buyHint,
  shown: () => shownCats.size,

  appItems() {
    const n = found.size;
    let next = null;
    for (const k of Object.keys(REWARDS).map(Number)) if (k > n) {
      next = k;
      break;
    }
    const out = [
      { id: 'c_sum', icon: 'cat', iconColor: GOLD, label: '招き猫 ' + n + ' / ' + collect.total(), sub: next ? '次のごほうび(' + next + '匹): ' + REWARDS[next].text : 'コンプリート!', value: Math.round((n / collect.total()) * 100) + '%' },
      { id: 'c_hint', icon: 'route', iconColor: CORAL, label: 'ヒントを買う', sub: '近くの招き猫 3 匹を地図に表示', price: HINT_FEE, action: () => buyHint(false) },
      { id: 'c_map', icon: 'map', iconColor: GOLD, label: '招き猫マップ', sub: '残りすべての場所を地図に表示', price: MAP_FEE, action: () => buyHint(true) },
    ];
    for (const k of Object.keys(REWARDS).map(Number)) out.push({ id: 'c_r' + k, icon: n >= k ? 'check' : 'gift', iconColor: n >= k ? GOLD : '#8a90a2', label: k + '匹', sub: REWARDS[k].text, disabled: n < k });
    return out;
  },

  recordItems() {
    return [{ id: 'r_cat', icon: 'cat', iconColor: GOLD, label: '招き猫', value: found.size + ' / ' + collect.total() }];
  },

  save() {
    return { found: Array.from(found), rev: Array.from(revealed) };
  },
  load(d) {
    if (!d || typeof d !== 'object') return;
    if (Array.isArray(d.found)) for (const i of d.found) if (Number.isInteger(i) && i >= 0 && i < TOTAL) found.add(i);
    if (Array.isArray(d.rev)) for (const i of d.rev) if (Number.isInteger(i) && !found.has(i)) revealed.add(i);
    for (const i of Array.from(shownCats.keys())) if (found.has(i)) hideCat(i);
    refreshHints();
  },
  reset() {
    for (const i of Array.from(revealed)) unhint(i);
    found.clear();
    revealed.clear();
    for (const i of Array.from(shownCats.keys())) hideCat(i);
  },
};

void yen;
