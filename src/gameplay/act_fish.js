// MUGEN CITY — activities: fishing (module `missions`, stage 2).
//
// Fish from any pier / boat dock / marina (start markers), from the shore next to water, or from
// a stopped boat (アクティビティ app 「ここで釣りをする」). Loop: キャスト (hold for power, release)
// → wait for a bite (nibbles are fakes) → アワセ! within the reaction window → reel: hold to reel,
// keep the line tension out of the red while the fish makes runs → caught. Species depend on the
// water (sea / offshore / river / lake), the hour and the weather; each has a weight range, value
// and fight strength. Catches go to the inventory as `fish_<id>` items (pawn shop / fish market
// buy them), the biggest of each species is recorded, the first catch of a species pays a bonus.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { safe, yen, sfx, toast, pay, CORAL, CYAN, GOLD, particles, hour, weatherName } from './act_util.js';
import { hudRoot, splash } from './act_hud.js';
import { mgControls, mgPressed, mgDown, mgReleased } from './act_mg.js';
import { el, injectCSS, esc } from '../ui/theme.js';

// {id, name, hab, h: [from, to] hours (optional), rain (weight × in rain), w: [kg min, max], yen per kg, str 0..1, rare weight}
const SPECIES = [
  { id: 'aji', name: 'アジ', hab: ['sea', 'boat'], w: [0.1, 0.5], yen: 900, str: 0.25, wt: 10 },
  { id: 'saba', name: 'サバ', hab: ['sea', 'boat'], w: [0.3, 1.2], yen: 700, str: 0.4, wt: 8 },
  { id: 'iwashi', name: 'イワシ', hab: ['sea'], w: [0.05, 0.2], yen: 1200, str: 0.15, wt: 7 },
  { id: 'mebaru', name: 'メバル', hab: ['sea'], h: [18, 5], w: [0.1, 0.6], yen: 1800, str: 0.35, wt: 6 },
  { id: 'kasago', name: 'カサゴ', hab: ['sea'], w: [0.1, 0.8], yen: 1600, str: 0.35, wt: 5 },
  { id: 'kurodai', name: 'クロダイ', hab: ['sea'], w: [0.5, 2.5], yen: 1400, str: 0.55, wt: 4 },
  { id: 'suzuki', name: 'スズキ', hab: ['sea', 'river'], rain: 2, w: [1, 6], yen: 1100, str: 0.65, wt: 3 },
  { id: 'hirame', name: 'ヒラメ', hab: ['sea', 'boat'], w: [0.8, 5], yen: 2600, str: 0.6, wt: 2 },
  { id: 'madai', name: 'マダイ', hab: ['boat'], w: [0.8, 6], yen: 3000, str: 0.7, wt: 3 },
  { id: 'katsuo', name: 'カツオ', hab: ['boat'], w: [2, 8], yen: 1500, str: 0.8, wt: 3 },
  { id: 'buri', name: 'ブリ', hab: ['boat'], w: [4, 14], yen: 1300, str: 0.9, wt: 1.5 },
  { id: 'maguro', name: 'クロマグロ', hab: ['boat'], w: [30, 180], yen: 3500, str: 1, wt: 0.25 },
  { id: 'aori', name: 'アオリイカ', hab: ['sea', 'boat'], h: [17, 6], w: [0.4, 2.5], yen: 3200, str: 0.45, wt: 2 },
  { id: 'tako', name: 'マダコ', hab: ['sea'], h: [16, 7], w: [0.5, 3], yen: 2000, str: 0.5, wt: 2 },
  { id: 'fugu', name: 'トラフグ', hab: ['sea', 'boat'], w: [0.5, 3], yen: 4000, str: 0.4, wt: 1 },
  { id: 'ayu', name: 'アユ', hab: ['river'], h: [5, 19], w: [0.05, 0.25], yen: 3000, str: 0.3, wt: 8 },
  { id: 'yamame', name: 'ヤマメ', hab: ['river'], w: [0.1, 0.4], yen: 2500, str: 0.35, wt: 6 },
  { id: 'unagi', name: 'ウナギ', hab: ['river', 'lake'], h: [19, 4], rain: 3, w: [0.2, 1.2], yen: 6000, str: 0.5, wt: 2 },
  { id: 'nijimasu', name: 'ニジマス', hab: ['lake', 'river'], w: [0.3, 2.5], yen: 1300, str: 0.5, wt: 7 },
  { id: 'koi', name: 'ニシキゴイ', hab: ['lake'], w: [1, 10], yen: 2000, str: 0.6, wt: 3 },
  { id: 'namazu', name: 'ナマズ', hab: ['lake', 'river'], h: [18, 6], rain: 2, w: [1, 9], yen: 700, str: 0.7, wt: 3 },
  { id: 'nushi', name: '湖のヌシ', hab: ['lake'], h: [0, 4], rain: 2, w: [40, 90], yen: 4000, str: 1, wt: 0.12, legend: true },
  { id: 'boot', name: '片方の長靴', hab: ['sea', 'river', 'lake'], w: [0.6, 0.9], yen: 0, str: 0.12, wt: 1.2, junk: true },
  { id: 'wallet', name: '濡れた財布', hab: ['sea', 'river', 'lake'], w: [0.2, 0.3], yen: 0, str: 0.12, wt: 0.5, junk: true, cash: [2000, 30000] },
];
const byId = {};
for (const s of SPECIES) byId[s.id] = s;

const records = {}; // id → {n, best (kg), first day}
let total = 0;
let earnedFirst = 0;

const CSS = `
.fsh{position:absolute;left:50%;bottom:calc(var(--sab,0px) + 14px);width:min(232px,calc(100% - 190px));min-width:180px;transform:translate(-50%,8px);padding:7px 12px 8px;opacity:0;transition:opacity .2s,transform .2s;pointer-events:none;border-radius:14px}
.fsh.on{opacity:1;transform:translate(-50%,0)}
#ui:not(.mg-touch) .fsh{bottom:calc(var(--sab,0px) + var(--mg-keys-h,16px) + 10px)}
.fsh-bang{position:absolute;left:0;top:0;display:none;font:900 italic 46px/1 var(--mg-font);color:#FF3D71;will-change:transform;pointer-events:none;
  text-shadow:0 0 18px rgba(255,61,113,.85),0 3px 0 rgba(0,0,0,.45);-webkit-text-stroke:1.5px #fff;animation:fshBlink .35s steps(2) infinite}
.fsh-bang.on{display:block}
.fsh .st{display:flex;flex-wrap:wrap;align-items:center;gap:2px 8px;font:800 12.5px/1.2 var(--mg-font);letter-spacing:.04em;white-space:nowrap}
.fsh .st em{font-style:normal;color:rgba(255,255,255,.75)}
.fsh .st em:empty{display:none}
.fsh .st b{color:#2DE2E6}.fsh .st span{margin-left:auto;font:700 12px/1 var(--mg-num,monospace);color:rgba(255,255,255,.7)}
.fsh .meter{position:relative;height:10px;border-radius:5px;background:rgba(255,255,255,.1);margin-top:6px;overflow:hidden}
.fsh .meter i{position:absolute;left:0;top:0;bottom:0;width:100%;transform-origin:0 50%;transform:scaleX(0);border-radius:7px;background:linear-gradient(90deg,#2DE2E6,#FFD23F 70%,#FF3D71)}
.fsh .meter .red{position:absolute;right:0;top:0;bottom:0;width:16%;background:repeating-linear-gradient(135deg,rgba(255,61,113,.35) 0 6px,rgba(255,61,113,.15) 6px 12px)}
.fsh .meter .zone{position:absolute;top:0;bottom:0;border:2px solid #fff;border-radius:6px;box-shadow:0 0 10px rgba(255,255,255,.6)}
.fsh .lbl{display:flex;justify-content:space-between;gap:8px;margin-top:4px;font:700 10px/1.2 var(--mg-font);color:rgba(255,255,255,.6);white-space:nowrap}
.fsh .big{text-align:center;font:900 italic 30px/1.1 var(--mg-font);margin-top:4px;color:#FF3D71;text-shadow:0 0 16px rgba(255,61,113,.7);animation:fshBlink .35s steps(2) infinite}
@keyframes fshBlink{50%{opacity:.4}}
.fsh.snap{animation:actFail .5s}
`;

let ui = null;
function panel() {
  const r = hudRoot();
  if (!r) return null;
  if (!ui) {
    injectCSS('act-fish', CSS);
    const n = el('div', { class: 'fsh act-glass', parent: r });
    n.innerHTML = '<div class="st"><b>釣り</b><em></em><span></span></div><div class="meter"><i></i><div class="red"></div></div><div class="lbl"><span class="l"></span><span class="r"></span></div>';
    // the bite '!' floats above the bobber (screen-projected, kept above the panel)
    const big = el('div', { class: 'fsh-bang', parent: r, text: '!' });
    ui = { n, title: n.querySelector('.st b'), sub: n.querySelector('.st em'), right: n.querySelector('.st span'), big, bar: n.querySelector('.meter i'), red: n.querySelector('.red'), l: n.querySelector('.lbl .l'), r: n.querySelector('.lbl .r'), _: {}, bx: -1e4, by: -1e4, panelTop: 0, px: 0, pw: 0, pk: 0, pph: '' };
    // compact, at the very bottom between the thumbs (joystick left, cast button right), so the
    // character and the water stay visible; its hint card goes to the top stage
  }
  return ui;
}
function setUi(key, val, fn) {
  if (ui._[key] === val) return;
  ui._[key] = val;
  fn(val);
}

// ---- 3D: rod, line, bobber ------------------------------------------------------------------------------
let rodGeo = null;
let rodMat = null;
let bobGeo = null;
let bobMat = null;
function makeRig(s) {
  if (!rodGeo) {
    rodGeo = new THREE.CylinderGeometry(0.008, 0.02, 2.3, 6);
    rodGeo.translate(0, 1.15, 0);
    rodMat = new THREE.MeshStandardMaterial({ color: 0x1b1d24, roughness: 0.35, metalness: 0.5 });
    bobGeo = new THREE.SphereGeometry(0.07, 10, 8);
    bobMat = new THREE.MeshStandardMaterial({ color: 0xff3d4a, emissive: 0xff2030, emissiveIntensity: 0.6, roughness: 0.4 });
  }
  const rod = new THREE.Mesh(rodGeo, rodMat);
  rod.rotation.x = 0.9;
  const tip = new THREE.Object3D();
  tip.position.set(0, 2.3, 0);
  rod.add(tip);
  const P = G.player;
  const ch = P && P.character;
  let attached = false;
  if (ch && ch.attach) attached = !!safe(() => (ch.attach(rod, 'handR'), true), 'attachRod');
  if (!attached) s.add(rod);
  s.defer(() => {
    if (ch && ch.detach && attached) safe(() => ch.detach(rod), 'detachRod');
    if (rod.parent) rod.parent.remove(rod);
  });
  const bob = new THREE.Mesh(bobGeo, bobMat);
  bob.visible = false;
  s.add(bob);
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
  const line = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: 0xe8f4ff, transparent: true, opacity: 0.7 }));
  line.frustumCulled = false;
  line.visible = false;
  line.userData.dispose = () => {
    lg.dispose();
    line.material.dispose();
  };
  s.add(line);
  return { rod, tip, bob, line, attached };
}

// ---- water + species --------------------------------------------------------------------------------------
const _v = new THREE.Vector3();
function habitatAt(x, z, inBoat) {
  const W = G.world;
  const lvl = W.waterLevelAt ? W.waterLevelAt(x, z) : 0;
  if (inBoat && lvl === 0) return W.heightAt(x, z) < -18 ? 'boat' : 'sea';
  if (lvl === 0) return 'sea';
  const wb = W.waterBodies || [];
  let best = null;
  let bd = 1e18;
  for (const b of wb) {
    const d = (b.x - x) ** 2 + (b.z - z) ** 2;
    if (d < bd) {
      bd = d;
      best = b;
    }
  }
  if (best && best.type === 'river') return 'river';
  return 'lake';
}

function inHours(h, r) {
  if (!r) return true;
  return r[0] <= r[1] ? h >= r[0] && h < r[1] : h >= r[0] || h < r[1];
}

function rollSpecies(hab, opts) {
  const h = hour();
  const rain = /rain|storm/.test(weatherName());
  const cands = [];
  let sum = 0;
  for (const s of SPECIES) {
    if (s.hab.indexOf(hab) < 0) continue;
    if (!inHours(h, s.h)) continue;
    let w = s.wt * (rain && s.rain ? s.rain : 1);
    if (opts && opts.bait && !s.junk) w *= s.wt < 1.5 ? 2 : 1.2;
    cands.push([s, w]);
    sum += w;
  }
  let r = Math.random() * sum;
  for (const [s, w] of cands) {
    r -= w;
    if (r <= 0) return s;
  }
  return cands.length ? cands[0][0] : SPECIES[0];
}

function waterAhead(x, z, yaw, out) {
  const W = G.world;
  for (let d = 2; d <= 14; d += 1.5) {
    const px = x + Math.sin(yaw) * d;
    const pz = z + Math.cos(yaw) * d;
    if (W.isWater(px, pz)) {
      out.x = px;
      out.z = pz;
      out.d = d;
      return true;
    }
  }
  return false;
}

/** find a dry standing point next to water within r of (x, z) → {x, z, yaw} | null */
function shorePoint(x, z, r) {
  const W = G.world;
  const o = { x: 0, z: 0, d: 0 };
  if (!W.isWater(x, z)) {
    for (let a = 0; a < 16; a++) {
      const yaw = (a / 16) * Math.PI * 2;
      if (waterAhead(x, z, yaw, o)) return { x, z, yaw };
    }
  }
  for (let rad = 3; rad <= r; rad += 3) {
    for (let a = 0; a < 20; a++) {
      const ang = (a / 20) * Math.PI * 2;
      const px = x + Math.sin(ang) * rad;
      const pz = z + Math.cos(ang) * rad;
      if (W.isWater(px, pz)) continue;
      for (let b = 0; b < 12; b++) {
        const yaw = (b / 12) * Math.PI * 2;
        if (waterAhead(px, pz, yaw, o) && o.d < 6) return { x: px, z: pz, yaw };
      }
    }
  }
  return null;
}

// ---- the activity ----------------------------------------------------------------------------------------------
const fishing = {
  start(s, opts) {
    const P = G.player;
    if (!P || !P.pos) return false;
    const boat = P.vehicle && P.vehicle.def && P.vehicle.def.class === 'boat' ? P.vehicle : null;
    if (P.vehicle && !boat) {
      toast('乗り物を降りてから釣ろう', 'info', 'fish');
      return false;
    }
    const o = { x: 0, z: 0, d: 0 };
    let yaw = Number(P.yaw) || 0;
    if (!boat) {
      let spot = null;
      if (waterAhead(P.pos.x, P.pos.z, yaw, o)) spot = { x: P.pos.x, z: P.pos.z, yaw };
      else spot = shorePoint(P.pos.x, P.pos.z, 10) || (s.def.spot ? shorePoint(s.def.spot.x, s.def.spot.z, 40) : null);
      if (!spot) {
        toast('近くに釣りができる水辺がない', 'bad', 'fish');
        return false;
      }
      if (Math.hypot(spot.x - P.pos.x, spot.z - P.pos.z) > 0.5) {
        if (G.debug && G.debug.teleport) G.debug.teleport(spot.x, spot.z);
        else P.teleport(spot.x, NaN, spot.z, spot.yaw);
      }
      yaw = spot.yaw;
      // step up to the water's edge
      if (waterAhead(spot.x, spot.z, yaw, o) && o.d > 2.5) {
        const k = o.d - 1.8;
        const nx = spot.x + Math.sin(yaw) * k;
        const nz = spot.z + Math.cos(yaw) * k;
        if (!G.world.isWater(nx, nz)) {
          if (G.debug && G.debug.teleport) G.debug.teleport(nx, nz);
          else P.teleport(nx, NaN, nz, yaw);
        }
      }
      if (P.teleport) safe(() => P.teleport(P.pos.x, NaN, P.pos.z, yaw), 'face');
      P.yaw = yaw;
    } else {
      if (Math.abs(boat.speed || 0) > 1.5) {
        toast('ボートを止めてから釣ろう', 'info', 'fish');
        return false;
      }
      yaw = (Number(boat.yaw) || 0) + Math.PI / 2;
      if (boat.setControls) boat.setControls({ throttle: 0, brake: 0, steer: 0 });
    }
    const d = (s.data = {
      phase: 'ready', t: 0, power: 0, pdir: 1, holding: false, bob: { x: 0, y: 0, z: 0 }, castD: 0, biteT: 0, nib: 0, react: 0, fish: null, weight: 0,
      tension: 0, dist: 0, run: 0, runT: 0, slack: 0, over: 0, catches: 0, caughtT: 0, yaw, boat, hab: 'sea', bait: false, last: null,
      state: () => ({ phase: d.phase, power: d.power, tension: d.tension, dist: d.dist, fish: d.fish ? d.fish.id : null, catches: d.catches, hab: d.hab, last: d.last }),
    });
    d.rig = makeRig(s);
    d.cam = s.cam(0.7);
    d.ctl = mgControls({ primary: 'キャスト', primaryIcon: 'fish', quit: 'やめる', stick: false });
    s.defer(() => d.ctl.release());
    const p = panel();
    if (p) {
      p.n.classList.add('on');
      if (G.hud && G.hud.relayout) G.hud.relayout();
    }
    s.defer(() => {
      if (G.ui && G.ui.holdFeed) G.ui.holdFeed('act_fish', false);
      if (!ui) return;
      ui.n.classList.remove('on');
      ui.big.classList.remove('on');
      ui._.ph = '';
      if (G.hud && G.hud.relayout) G.hud.relayout();
    });
    // tutorial hint tied to this session: dropped (queued or visible) when fishing ends
    s.defer(() => G.ui && G.ui.clearHints && safe(() => G.ui.clearHints('act_fish'), 'clearHints'));
    const ch = P.character;
    if (ch && ch.setState) safe(() => ch.setState('idle'), 'idle');
    const sess = s;
    if (G.ui && G.ui.hint) safe(() => G.ui.hint('act_fish', '長押しでパワーをためて離すとキャスト。ウキが沈んだらすぐアワセ。巻くときは糸の張りに注意!', { context: 'act_fish', place: 'top', while: () => !!(G.activities && G.activities.session === sess) }), 'hint');
    return true;
  },

  update(s, dt) {
    const d = s.data;
    const P = G.player;
    d.t += dt;
    if (mgPressed('q')) return { quiet: false, catches: d.catches };
    if (P.state === 'dead' || (P.vehicle && P.vehicle !== d.boat)) return { quiet: true };
    if (d.boat && Math.abs(d.boat.speed || 0) > 3) return { quiet: false, catches: d.catches };
    const rig = d.rig;
    // rod tip world position
    rig.tip.getWorldPosition(_v);
    if (!rig.attached) {
      rig.rod.position.set(P.pos.x + Math.sin(d.yaw) * 0.4, P.pos.y + 1.1, P.pos.z + Math.cos(d.yaw) * 0.4);
      rig.rod.rotation.set(0.9, d.yaw, 0, 'YXZ');
    }
    switch (d.phase) {
      case 'ready':
        rig.bob.visible = false;
        rig.line.visible = false;
        if (mgDown('a')) {
          d.holding = true;
          d.power += d.pdir * dt * 1.25;
          if (d.power >= 1) {
            d.power = 1;
            d.pdir = -1;
          } else if (d.power <= 0) {
            d.power = 0;
            d.pdir = 1;
          }
        } else if (d.holding) {
          d.holding = false;
          cast(d);
        }
        break;
      case 'fly': {
        d.flyT += dt;
        const k = Math.min(1, d.flyT / 0.7);
        rig.bob.visible = true;
        rig.bob.position.set(_v.x + (d.bob.x - _v.x) * k, _v.y + (d.bob.y - _v.y) * k + Math.sin(k * Math.PI) * 3, _v.z + (d.bob.z - _v.z) * k);
        if (k >= 1) {
          d.phase = 'wait';
          sfx('splash', { pos: d.bob, volume: 0.35, pitch: 1.6 });
          particles('ripple', d.bob, { count: 2 });
          d.biteT = (3 + Math.random() * 9) * (d.bait ? 0.6 : 1) * (/rain/.test(weatherName()) ? 0.8 : 1);
          d.nib = 1 + Math.random() * 2;
        }
        break;
      }
      case 'wait':
        d.biteT -= dt;
        d.nib -= dt;
        rig.bob.position.set(d.bob.x, d.bob.y + Math.sin(d.t * 2.4) * 0.03, d.bob.z);
        if (d.nib <= 0) {
          d.nib = 1.5 + Math.random() * 2.5;
          rig.bob.position.y -= 0.06;
          particles('ripple', d.bob, { count: 1 });
        }
        if (mgPressed('a')) {
          // pulled too early: reel back in
          toast('早すぎた…', 'info', 'fish');
          d.phase = 'ready';
          d.power = 0;
          break;
        }
        if (d.biteT <= 0) {
          d.phase = 'bite';
          d.react = 0;
          d.fish = rollSpecies(d.hab, { bait: d.bait });
          sfx('splash', { pos: d.bob, volume: 0.6, pitch: 1.1 });
          sfx('ui_notify', { volume: 0.7, pitch: 1.4 });
          particles('splash', d.bob, { count: 10 });
          if (G.input && G.input.vibrate) safe(() => G.input.vibrate(80), 'vibrate');
        }
        break;
      case 'bite':
        d.react += dt;
        rig.bob.position.set(d.bob.x, d.bob.y - 0.18 + Math.sin(d.t * 30) * 0.04, d.bob.z);
        if (mgPressed('a')) hook(d);
        else if (d.react > 0.9) {
          d.phase = 'ready';
          d.power = 0;
          toast('逃げられた…', 'bad', 'fish');
          d.fish = null;
        }
        break;
      case 'reel': {
        const f = d.fish;
        d.runT -= dt;
        if (d.runT <= 0) {
          d.run = Math.random() < 0.35 + f.str * 0.3 ? 1 : 0;
          d.runT = d.run ? 0.8 + Math.random() * 1.4 : 0.6 + Math.random() * 1.6;
          if (d.run) particles('splash', d.bob, { count: 6 });
        }
        const pull = f.str * (d.run ? 1.25 : 0.4) + 0.08;
        const reeling = mgDown('a');
        if (reeling) {
          d.tension += dt * (0.25 + pull * 0.95);
          d.dist -= dt * (2.6 - pull * 1.4) * (d.run ? 0.35 : 1);
        } else {
          d.tension -= dt * (0.55 + (d.run ? 0 : 0.25));
          d.dist += dt * pull * (d.run ? 2.6 : 0.6);
        }
        d.tension = Math.max(0, d.tension);
        if (d.tension > 1) {
          d.over += dt;
          if (d.over > 0.22) {
            d.phase = 'ready';
            d.power = 0;
            sfx('whoosh', { volume: 0.6, pitch: 1.8 });
            toast('糸が切れた!', 'bad', 'fish');
            if (ui) {
              ui.n.classList.remove('snap');
              void ui.n.offsetWidth;
              ui.n.classList.add('snap');
            }
            d.fish = null;
            break;
          }
        } else d.over = 0;
        if (d.tension < 0.06) d.slack += dt;
        else d.slack = Math.max(0, d.slack - dt * 2);
        if (d.slack > 2.6 || d.dist > d.castD + 10) {
          d.phase = 'ready';
          d.power = 0;
          toast('バラしてしまった…', 'bad', 'fish');
          d.fish = null;
          break;
        }
        // bobber follows the line in
        const k = Math.max(0, d.dist) / Math.max(1, d.castD);
        const bx = _v.x + (d.bob0.x - _v.x) * k;
        const bz = _v.z + (d.bob0.z - _v.z) * k;
        rig.bob.position.set(bx + Math.sin(d.t * (d.run ? 9 : 3)) * 0.25 * k, d.bob0.y - 0.1, bz);
        d.bob.x = bx;
        d.bob.z = bz;
        if (d.dist <= 0.6) landFish(s, d);
        break;
      }
      case 'caught':
        d.caughtT -= dt;
        if (d.caughtT <= 0 || mgPressed('a')) {
          d.phase = 'ready';
          d.power = 0;
          d.fish = null;
        }
        break;
      default:
        break;
    }
    // line
    if (rig.bob.visible) {
      rig.line.visible = true;
      const a = rig.line.geometry.attributes.position;
      a.setXYZ(0, _v.x, _v.y, _v.z);
      a.setXYZ(1, rig.bob.position.x, rig.bob.position.y, rig.bob.position.z);
      a.needsUpdate = true;
    }
    fishCam(d, dt);
    drawUi(d);
    return undefined;
  },

  end(s, res) {
    const d = s.data;
    if (!d || !d.phase) return;
    if (res && !res.quiet && d.catches > 0) toast('釣果 ' + d.catches + ' 匹', 'good', 'fish');
  },

  bot(s) {
    const d = s.data;
    if (!d) return;
    if (d.phase === 'ready') {
      // aim along the shore until a cast reaches open water (decks / moored hulls in the way)
      const y0 = d.yaw;
      for (let k = 0; k < 9 && d.phase === 'ready'; k++) {
        d.yaw = y0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.35;
        d.power = 0.7;
        cast(d);
      }
      if (d.phase === 'ready') d.yaw = y0;
      else d.flyT = 0.69;
    } else if (d.phase === 'wait') d.biteT = 0;
    else if (d.phase === 'bite') hook(d);
    else if (d.phase === 'reel') {
      d.tension = 0.5;
      d.dist = 0.1;
    } else if (d.phase === 'caught') d.caughtT = 0;
  },
};

const _ro = { x: 0, y: 0, z: 0 };
const _rd = { x: 0, y: -1, z: 0 };
/** open water at (x, z): water and no deck / pontoon / hull above the surface */
function openWater(x, z) {
  const W = G.world;
  if (!W.isWater(x, z)) return false;
  const Ph = G.physics;
  if (!Ph || !Ph.raycast) return true;
  const lvl = W.waterLevelAt(x, z);
  const wl = Number.isFinite(lvl) ? lvl : 0;
  _ro.x = x;
  _ro.y = wl + 12;
  _ro.z = z;
  const hit = safe(() => Ph.raycast(_ro, _rd, 14), 'ray');
  return !(hit && hit.point && hit.point.y > wl + 0.25);
}

function cast(d) {
  const P = G.player;
  const W = G.world;
  const pw = Math.max(0.15, d.power);
  const want = 5 + pw * 20;
  const base = d.boat ? d.boat.pos : P.pos;
  // land on open water: the wanted distance, else the nearest open spot further out, else closer in
  let dist = -1;
  for (let i = 0; i < 24 && dist < 0; i++) {
    const t = i % 2 ? want + Math.ceil(i / 2) * 1.5 : want - (i / 2) * 1.2;
    if (t < 3 || t > 34) continue;
    if (openWater(base.x + Math.sin(d.yaw) * t, base.z + Math.cos(d.yaw) * t)) dist = t;
  }
  if (dist < 0) {
    toast('水面に届かない', 'info', 'fish');
    d.power = 0;
    return;
  }
  const x = base.x + Math.sin(d.yaw) * dist;
  const z = base.z + Math.cos(d.yaw) * dist;
  const lvl = W.waterLevelAt(x, z);
  d.bob.x = x;
  d.bob.y = (Number.isFinite(lvl) ? lvl : 0) + 0.02;
  d.bob.z = z;
  d.castD = dist;
  d.hab = habitatAt(x, z, !!d.boat);
  d.bait = !!(G.inventory && G.inventory.has && G.inventory.has('bait'));
  d.phase = 'fly';
  d.flyT = 0;
  sfx('whoosh', { volume: 0.5, pitch: 1.5 });
  const ch = P.character;
  if (ch && ch.playOneShot) safe(() => ch.playOneShot('throw'), 'throwAnim');
}

function hook(d) {
  const f = d.fish || rollSpecies(d.hab, {});
  d.fish = f;
  d.weight = Math.round((f.w[0] + Math.pow(Math.random(), 1.8) * (f.w[1] - f.w[0])) * 100) / 100;
  d.phase = 'reel';
  d.tension = 0.35;
  d.dist = d.castD;
  d.bob0 = { x: d.bob.x, y: d.bob.y, z: d.bob.z };
  d.run = 1;
  d.runT = 1;
  d.slack = 0;
  d.over = 0;
  if (d.react < 0.35) splash('ナイスアワセ!', null, CYAN);
  if (d.bait && G.inventory && G.inventory.remove) safe(() => G.inventory.remove('bait', 1), 'bait');
  sfx('ui_tap', { volume: 0.8, pitch: 0.7 });
}

// staged over-the-shoulder shot: behind / right of the angler, framing the water and the float
function fishCam(d, dt) {
  const c = d.cam;
  if (!c || !c.active) return;
  const P = G.player;
  const base = d.boat ? d.boat.pos : P.pos;
  const fx = Math.sin(d.yaw);
  const fz = Math.cos(d.yaw);
  const rx = -fz; // right of the facing direction
  const rz = fx;
  const far = d.phase === 'ready' || d.phase === 'caught' ? 7 : Math.min(16, Math.max(6, (d.castD || 10) * 0.55));
  const tx = base.x + fx * far;
  const tz = base.z + fz * far;
  const wl = Number.isFinite(d.bob.y) && d.phase !== 'ready' ? d.bob.y : base.y - 0.5;
  c.look(base.x - fx * 5.2 + rx * 0.8, base.y + 3.1, base.z - fz * 5.2 + rz * 0.8, tx + rx * 0.6, Math.min(base.y, wl + 0.4), tz + rz * 0.6, d.camInit ? 1 - Math.exp(-dt * 2.5) : 1, 62);
  d.camInit = true;
}

function landFish(s, d) {
  const f = d.fish;
  const w = d.weight;
  d.phase = 'caught';
  d.caughtT = 3;
  d.catches++;
  total++;
  const rec = records[f.id] || (records[f.id] = { n: 0, best: 0 });
  const first = rec.n === 0;
  rec.n++;
  const isRecord = !f.junk && w > rec.best;
  if (isRecord) rec.best = w;
  const value = f.junk ? 0 : Math.max(50, Math.round((f.yen * w) / 10) * 10);
  particles('splash', d.bob, { count: 14 });
  sfx(f.legend ? 'level_up' : 'pickup', { volume: 0.8 });
  let cash = 0;
  if (f.cash) cash = pay(Math.round((f.cash[0] + Math.random() * (f.cash[1] - f.cash[0])) / 100) * 100, 'fish_wallet');
  if (!f.junk && G.inventory && G.inventory.give) {
    safe(() => G.inventory.registerItem && G.inventory.registerItem({ id: 'fish_' + f.id, name: f.name, icon: 'fish', stack: 30, price: 0, sell: value, category: 'food', desc: f.name + '(' + w + 'kg)。質屋や魚市場で売れる。', use: (p) => (p && p.heal ? (p.heal(12), true) : true) }), 'reg');
    safe(() => G.inventory.give('fish_' + f.id, 1), 'giveFish');
    if (G.stats && G.stats.inc) safe(() => G.stats.inc('fishCaught', 1), 'stat');
  }
  let bonus = 0;
  if (first && !f.junk) {
    bonus = pay(Math.round(value * 0.5 / 100) * 100 + 1000, 'fish_first');
    earnedFirst += bonus;
  }
  d.last = { id: f.id, name: f.name, weight: w, value, record: isRecord, first, cash };
  const sub = f.junk ? (cash ? '中に ' + yen(cash) + '!' : 'ゴミだった…') : w + ' kg ・ ' + yen(value) + (isRecord && !first ? ' ・ 自己記録!' : '') + (first ? ' ・ 新種 +' + yen(bonus) : '');
  splash(f.name + '!', sub, f.legend ? GOLD : f.junk ? '#8a90a2' : CORAL);
  if (f.legend && G.news && G.news.trigger) safe(() => G.news.trigger('fish_legend', { w: Math.round(w) }), 'news');
  G.events.emit('activity:fish', { species: f.id, name: f.name, weight: w, value, first, record: isRecord });
}

/**
 * touch: fits the panel between the thumb controls at the bottom (joystick left, buttons right):
 * centred when it fits, else shifted / narrowed into the widest free gap. Re-checked twice a second
 * (the buttons animate in and relabel per phase).
 */
function placePanel(p) {
  const host = p.n.parentNode;
  const root = typeof document !== 'undefined' ? document.getElementById('ui') : null;
  if (!host || !root || !root.classList.contains('mg-touch')) {
    if (p.px !== -1) {
      p.px = -1;
      p.n.style.left = '';
      p.n.style.width = '';
    }
    return;
  }
  const hr = host.getBoundingClientRect();
  const r = p.n.getBoundingClientRect();
  const W = hr.width || 390;
  const cx = W / 2;
  let lo = 10;
  let hi = W - 10;
  const layer = G.ui && G.ui.layer ? G.ui.layer('controls') : null;
  const nodes = layer ? layer.querySelectorAll('.mg-tb, .mg-sld, .mg-joy') : [];
  for (let i = 0; i < nodes.length; i++) {
    const b = nodes[i].getBoundingClientRect();
    if (b.width < 2 || b.bottom < r.top - 6 || b.top > r.bottom + 6) continue;
    const l = b.left - hr.left;
    const rr = b.right - hr.left;
    if ((l + rr) / 2 < cx) lo = Math.max(lo, rr + 8);
    else hi = Math.min(hi, l - 8);
  }
  const width = Math.round(Math.max(168, Math.min(232, W - 158, hi - lo)));
  const left = Math.max(8, Math.min(Math.max(lo, hi - width), cx - width / 2));
  const x = Math.round(left + width / 2);
  if (x === p.px && width === p.pw) return;
  p.px = x;
  p.pw = width;
  p.n.style.left = x + 'px';
  p.n.style.width = width + 'px';
}

function drawUi(d) {
  const p = panel();
  if (!p) return;
  const ph = d.phase;
  if ((p.pk = (p.pk || 0) + 1) % 30 === 1 || p.pph !== ph) {
    p.pph = ph;
    placePanel(p);
  }
  const labels = { ready: 'キャスト', fly: '…', wait: 'まつ', bite: 'アワセ!', reel: '巻く', caught: 'OK' };
  setUi('ph', ph, () => {
    d.ctl.label('attack', labels[ph] || '決定', ph === 'reel' ? 'reload' : 'fish');
    p.big.classList.toggle('on', ph === 'bite');
    // the bite is short: the toast feed steps aside so nothing covers the '!'
    if (G.ui && G.ui.holdFeed) G.ui.holdFeed('act_fish', ph === 'bite');
    p.red.style.display = ph === 'reel' ? '' : 'none';
    if (ph === 'bite') {
      // one layout read per bite: the '!' must stay above the panel
      const r = p.n.getBoundingClientRect();
      const host = p.n.parentNode ? p.n.parentNode.getBoundingClientRect() : null;
      p.panelTop = host && r.height > 0 ? r.top - host.top : 0;
    }
  });
  if (ph === 'bite') bang(d, p);
  const hab = { sea: '海', boat: '沖', river: '川', lake: '湖' }[d.hab] || '';
  if (ph === 'ready' || ph === 'fly') {
    setUi('t', 'cast', () => (p.title.textContent = 'キャスト'));
    setUi('sub', '長押しでパワー', (v) => (p.sub.textContent = v));
    setUi('rt', '釣果 ' + d.catches, (v) => (p.right.textContent = v));
    setUi('bar', Math.round(d.power * 100), (v) => (p.bar.style.transform = 'scaleX(' + v / 100 + ')'));
    setUi('l', 'パワー', (v) => (p.l.textContent = v));
    setUi('r', Math.round(5 + d.power * 20) + ' m', (v) => (p.r.textContent = v));
  } else if (ph === 'wait' || ph === 'bite') {
    setUi('t', 'wait', () => (p.title.textContent = ph === 'bite' ? 'アタリ!' : 'アタリをまつ'));
    setUi('sub', hab, (v) => (p.sub.textContent = v ? ' ・ ' + v : ''));
    setUi('bar', 0, () => (p.bar.style.transform = 'scaleX(0)'));
    setUi('l', 'ウキが沈んだらアワセ', (v) => (p.l.textContent = v));
    setUi('r', '', (v) => (p.r.textContent = v));
  } else if (ph === 'reel') {
    setUi('t', 'reel', () => (p.title.textContent = 'ファイト!'));
    setUi('sub', d.run ? '走った!' : '', (v) => (p.sub.textContent = v ? ' ・ ' + v : ''));
    setUi('rt', Math.max(0, d.dist).toFixed(1) + ' m', (v) => (p.right.textContent = v));
    setUi('bar', Math.round(Math.min(1, d.tension / 1.18) * 100), (v) => (p.bar.style.transform = 'scaleX(' + v / 100 + ')'));
    setUi('l', '糸の張り', (v) => (p.l.textContent = v));
    setUi('r', d.tension > 0.86 ? '危ない!' : d.tension < 0.1 ? 'ゆるい' : '', (v) => (p.r.textContent = v));
  } else if (ph === 'caught' && d.last) {
    setUi('t', 'caught', () => (p.title.textContent = d.last.name));
    setUi('sub', d.last.weight + 'kg', (v) => (p.sub.textContent = ' ・ ' + v));
    setUi('rt', yen(d.last.value), (v) => (p.right.textContent = v));
    setUi('bar', 100, () => (p.bar.style.transform = 'scaleX(1)'));
    setUi('l', d.last.record ? '自己記録!' : '', (v) => (p.l.textContent = v));
    setUi('r', '', (v) => (p.r.textContent = v));
  }
}

const _bv = new THREE.Vector3();
/** places the bite '!' above the bobber on screen, clamped above the panel and inside the frame */
function bang(d, p) {
  const cam = G.camera;
  const R = G.renderer;
  const bob = d.rig && d.rig.bob;
  if (!cam || !bob) return;
  const w = (R && R.width) || 390;
  const h = (R && R.height) || 844;
  bob.getWorldPosition(_bv);
  _bv.y += 0.5;
  _bv.project(cam);
  let x = (_bv.x * 0.5 + 0.5) * w;
  let y = (-_bv.y * 0.5 + 0.5) * h;
  if (!(_bv.z < 1) || !Number.isFinite(x) || !Number.isFinite(y)) {
    x = w / 2;
    y = h * 0.42;
  }
  const top = p.panelTop > 60 ? p.panelTop - 56 : h * 0.6;
  x = Math.max(24, Math.min(w - 24, x));
  y = Math.max(h * 0.22, Math.min(top, y - 46));
  if (Math.abs(x - p.bx) < 0.5 && Math.abs(y - p.by) < 0.5) return;
  p.bx = x;
  p.by = y;
  p.big.style.transform = 'translate3d(' + (x - 10).toFixed(1) + 'px,' + y.toFixed(1) + 'px,0)';
}

// ---- part API ---------------------------------------------------------------------------------------------------------
export const fish = {
  name: 'fish',
  species: SPECIES,
  records,
  shorePoint,

  start(sys) {
    if (G.news && G.news.addKind) G.news.addKind('fish_legend', 'gossip', ['湖の「ヌシ」がついに釣り上げられる。推定 {w}kg、釣り人は名乗らず', '伝説の巨大魚 {w}kg、目撃者「竿が悲鳴をあげていた」']);
    const W = G.world;
    const spots = W && W.pois ? W.pois.filter((p) => p.type === 'pier' || p.type === 'boat_dock' || p.type === 'marina') : [];
    let n = 0;
    for (const p of spots) {
      n++;
      sys.register(Object.assign({ id: 'fish_' + p.id, name: (p.name || '釣り場') + ' 釣り場', cat: 'mini', icon: 'fish', color: CYAN, appHidden: true, typeLabel: '釣り', desc: '竿を出してのんびり釣り。魚は質屋や魚市場で売れる。', spot: { x: p.x, y: p.y, z: p.z, yaw: p.yaw || 0, radius: 5, label: '釣りをする', show: 90, vehicleOk: false } }, fishing));
    }
    // free fishing anywhere (app button / bots): no start marker
    sys.register(Object.assign({ id: 'fishing', name: '釣り', cat: 'mini', icon: 'fish', color: CYAN, appHidden: true, typeLabel: '釣り', desc: '水辺や停めたボートから釣りをする。' }, fishing));
    this.spotCount = n;
  },

  appItems(sys) {
    let kinds = 0;
    for (const s of SPECIES) if (records[s.id] && !s.junk) kinds++;
    const out = [{
      id: 'f_go', icon: 'fish', iconColor: CYAN, label: 'ここで釣りをする', sub: '水辺に立つか、停めたボートで ・ 図鑑 ' + kinds + '/' + SPECIES.filter((s) => !s.junk).length, action: () => {
        if (G.phone) G.phone.close();
        setTimeout(() => sys.start('fishing'), 250);
      },
    }];
    for (const s of SPECIES) {
      if (s.junk) continue;
      const r = records[s.id];
      out.push({ id: 'f_' + s.id, icon: 'fish', iconColor: r ? (s.legend ? GOLD : CYAN) : '#5c6478', label: r ? s.name : '???', sub: r ? '最大 ' + r.best + ' kg ・ ' + r.n + ' 匹' : { sea: '海', boat: '沖', river: '川', lake: '湖' }[s.hab[0]] + 'で釣れるらしい' + (s.h ? '(夜)' : ''), disabled: !r });
    }
    return out;
  },

  recordItems() {
    let kinds = 0;
    let big = null;
    for (const s of SPECIES) {
      const r = records[s.id];
      if (!r || s.junk) continue;
      kinds++;
      if (!big || r.best > big.w) big = { w: r.best, name: s.name };
    }
    return [
      { id: 'r_fish', icon: 'fish', iconColor: CYAN, label: '釣った魚', value: total + ' 匹 ・ ' + kinds + ' 種' },
      { id: 'r_fishbig', icon: 'fish', iconColor: GOLD, label: '最大の魚', value: big ? big.name + ' ' + big.w + ' kg' : '—' },
    ];
  },

  save() {
    return { rec: JSON.parse(JSON.stringify(records)), total, first: earnedFirst };
  },
  load(d) {
    if (!d || typeof d !== 'object') return;
    if (d.rec && typeof d.rec === 'object') for (const k in d.rec) if (byId[k] && d.rec[k]) records[k] = { n: d.rec[k].n | 0, best: Number(d.rec[k].best) || 0 };
    total = d.total | 0;
    earnedFirst = Number(d.first) || 0;
  },
  reset() {
    for (const k in records) delete records[k];
    total = 0;
    earnedFirst = 0;
  },
};
