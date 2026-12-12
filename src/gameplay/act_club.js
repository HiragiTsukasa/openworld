// MUGEN CITY — activities: bar / club mini-games (module `missions`, stage 2).
//
//   dance_<bar>  ダンスバトル (19–4 h): a rhythm game on a glowing floor in front of the bar —
//                4 lanes of falling notes, tap the pads (touch) or ← ↑ ↓ → / D F J K (keys);
//                PERFECT / GOOD / MISS, combo multiplier, a rival dancer with a skill score and
//                a cheering crowd. Beat the rival's score to win (stake + prize).
//   arm_<bar>    腕相撲 (17–5 h): mash the primary button against a rival's pushes and bursts.
//
// Both use a staged free camera (Session.cam), freeze the player (mgControls) and clean up the
// rival, the crowd, the floor and the overlay through the session.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { safe, groundY, yen, toast, sfx, pay, spend, reward, CORAL, CYAN, GOLD, hour, pick } from './act_util.js';
import { hudRoot, resultCard, countdown } from './act_hud.js';
import { mgControls, mgPressed } from './act_mg.js';
import { el, injectCSS } from '../ui/theme.js';

const S = { danceWins: 0, armWins: 0, bestDance: 0 };
const RIVALS = ['ステップのケン', 'ミラーボール・マイ', 'ヒップのタク', 'ネオン・リナ', '鉄腕ゴロー', '怪力のハナ', '腕っぷしのサブ', '居酒屋の主'];

// ---- shared staging --------------------------------------------------------------------------------------------
/** stage spot in front of a bar's door → {x, y, z, yaw (facing away from the door)} */
function stageOf(poi) {
  const L = G.landmarks;
  let door = null;
  if (L && L.spots) {
    const sp = safe(() => L.spots(poi), 'spots');
    if (sp && sp.door) door = sp.door;
  }
  const yaw = door && Number.isFinite(door.yaw) ? door.yaw : poi.yaw || 0;
  const bx = door ? door.x : poi.x;
  const bz = door ? door.z : poi.z;
  const x = bx + Math.sin(yaw) * 7;
  const z = bz + Math.cos(yaw) * 7;
  return { x, z, y: groundY(x, z), yaw };
}

function spawnCrowd(s, st, n, r) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = st.yaw + Math.PI * 0.35 + (i / Math.max(1, n - 1)) * Math.PI * 1.3;
    const x = st.x + Math.sin(a) * r;
    const z = st.z + Math.cos(a) * r;
    const c = s.npc({ pos: { x, y: NaN, z }, yaw: Math.atan2(st.x - x, st.z - z), archetype: 'nightlife', behavior: 'scripted' });
    if (!c) continue;
    if (c.character && c.character.setUpper) safe(() => c.character.setUpper(i % 2 ? 'wave' : null), 'crowd');
    out.push(c);
  }
  return out;
}

function cheer(crowd, t) {
  for (let i = 0; i < crowd.length; i++) {
    const c = crowd[i];
    if (!c || c.alive === false || !c.character) continue;
    const ch = c.character;
    if (ch.playOneShot && Math.random() < 0.5) safe(() => ch.playOneShot(pick(['cheer', 'wave', 'dance1'])), 'cheer');
    if (t && c.say && Math.random() < 0.3) safe(() => c.say(t, { duration: 1.6 }), 'say');
  }
}

let floorGeo = null;
function danceFloor(s, st) {
  const g = new THREE.Group();
  if (!floorGeo) floorGeo = new THREE.PlaneGeometry(1.55, 1.55);
  const mats = [];
  const cols = [0xff3d71, 0x2de2e6, 0xffd23f, 0x9b5cff];
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j < 5; j++) {
      const m = new THREE.MeshBasicMaterial({ color: cols[(i + j * 2) % 4], transparent: true, opacity: 0.55, depthWrite: false, fog: false });
      mats.push(m);
      const t = new THREE.Mesh(floorGeo, m);
      t.rotation.x = -Math.PI / 2;
      t.position.set((i - 2) * 1.6, 0, (j - 2) * 1.6);
      g.add(t);
    }
  }
  g.position.set(st.x, st.y + 0.06, st.z);
  g.rotation.y = st.yaw;
  const light = new THREE.PointLight(0xff3d71, 30, 14, 1.6);
  light.position.set(0, 4, 0);
  g.add(light);
  g.userData.mats = mats;
  g.userData.light = light;
  g.userData.dispose = () => {
    for (const m of mats) m.dispose();
  };
  return s.add(g);
}

// ---- dance battle ----------------------------------------------------------------------------------------------
const LANES = 4;
const LANE_KEYS = [['ArrowLeft', 'KeyD'], ['ArrowUp', 'KeyF'], ['ArrowDown', 'KeyJ'], ['ArrowRight', 'KeyK']];
const LANE_ICON = ['◀', '▲', '▼', '▶'];
const LANE_COL = ['#FF3D71', '#2DE2E6', '#FFD23F', '#9B5CFF'];
const FALL = 1.6; // seconds a note is visible before the hit line
const NOTE_POOL = 40;

const DCSS = `
.dnc{position:absolute;left:50%;bottom:calc(var(--sab,0px) + 120px);width:300px;margin-left:-150px;opacity:0;transition:opacity .2s;pointer-events:none}
.dnc.on{opacity:1}
.dnc .hd{display:flex;justify-content:space-between;align-items:flex-end;padding:0 4px 6px;font:800 12px/1.2 var(--mg-font)}
.dnc .hd b{font:900 22px/1 var(--mg-num,monospace);color:#fff}.dnc .hd .riv b{color:#FF3D71}.dnc .hd .me b{color:#2DE2E6}
.dnc .track{position:relative;height:210px;border-radius:14px;overflow:hidden;background:linear-gradient(180deg,rgba(14,16,28,.1),rgba(14,16,28,.72));border:1px solid rgba(255,255,255,.12)}
.dnc .ln{position:absolute;top:0;bottom:0;width:25%;border-left:1px solid rgba(255,255,255,.06)}
.dnc .hit{position:absolute;left:6px;right:6px;bottom:38px;height:4px;border-radius:2px;background:rgba(255,255,255,.8);box-shadow:0 0 12px #fff}
.dnc .nt{position:absolute;top:0;width:25%;height:30px;display:flex;align-items:center;justify-content:center;will-change:transform;visibility:hidden}
.dnc .nt i{width:56px;height:24px;border-radius:12px;font:900 15px/24px sans-serif;text-align:center;color:#0E0F1A;font-style:normal;box-shadow:0 0 12px currentColor}
.dnc .judge{position:absolute;left:0;right:0;top:40%;text-align:center;font:900 italic 26px/1 var(--mg-font);text-shadow:0 0 14px currentColor;opacity:0;transition:opacity .25s}
.dnc .judge.on{opacity:1;transition:none}
.dnc .combo{position:absolute;left:0;right:0;top:56%;text-align:center;font:800 13px/1 var(--mg-num,monospace);color:#FFD23F}
.dnc .bar{height:6px;border-radius:3px;margin-top:8px;background:rgba(255,255,255,.12);overflow:hidden}.dnc .bar i{display:block;height:100%;width:100%;transform-origin:0 50%;background:linear-gradient(90deg,#2DE2E6,#FF3D71)}
.dncpads{position:absolute;left:50%;bottom:calc(var(--sab,0px) + 46px);width:300px;margin-left:-150px;display:flex;gap:8px;pointer-events:auto;opacity:0;transition:opacity .2s;touch-action:none}
.dncpads.on{opacity:1}.dncpads:not(.on){pointer-events:none}
.dncpads button{flex:1;height:64px;border-radius:16px;border:2px solid var(--c);background:rgba(14,16,28,.7);color:var(--c);font:900 22px/1 sans-serif;box-shadow:0 0 14px rgba(0,0,0,.4),inset 0 0 12px var(--c);-webkit-tap-highlight-color:transparent}
.dncpads button.p{background:var(--c);color:#0E0F1A}
#ui.mg-touch .dnc,#ui.mg-touch .dncpads{left:calc(var(--sal,0px) + 12px);margin-left:0;width:min(300px,calc(100% - 104px))}
`;

let dui = null;
const padQ = []; // lanes tapped since the last frame
let keyHandler = null;
function danceUi() {
  const r = hudRoot();
  if (!r) return null;
  if (!dui) {
    injectCSS('act-dance', DCSS);
    const n = el('div', { class: 'dnc', parent: r });
    n.innerHTML = '<div class="hd"><div class="me">YOU<br><b>0</b></div><div class="riv" style="text-align:right"><span></span><br><b>0</b></div></div><div class="track"><div class="hit"></div><div class="judge"></div><div class="combo"></div></div><div class="bar"><i></i></div>';
    const track = n.querySelector('.track');
    for (let i = 0; i < LANES; i++) {
      const l = el('div', { class: 'ln', parent: track });
      l.style.left = i * 25 + '%';
    }
    const notes = [];
    for (let i = 0; i < NOTE_POOL; i++) {
      const nt = el('div', { class: 'nt', parent: track });
      nt.innerHTML = '<i></i>';
      notes.push({ n: nt, i: nt.firstChild, lane: -1, vis: false });
    }
    const layer = G.ui.layer('actpads', 46);
    const pads = el('div', { class: 'dncpads', parent: layer });
    for (let i = 0; i < LANES; i++) {
      const b = el('button', { parent: pads });
      b.textContent = LANE_ICON[i];
      b.style.setProperty('--c', LANE_COL[i]);
      const lane = i;
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        padQ.push(lane);
        b.classList.add('p');
      });
      const up = () => b.classList.remove('p');
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('pointerleave', up);
    }
    dui = { n, pads, track, notes, me: n.querySelector('.me b'), riv: n.querySelector('.riv b'), rivName: n.querySelector('.riv span'), judge: n.querySelector('.judge'), combo: n.querySelector('.combo'), bar: n.querySelector('.bar i'), _: {} };
  }
  return dui;
}

function setTxt(key, node, val) {
  if (dui._[key] === val) return;
  dui._[key] = val;
  node.textContent = val;
}

function chart(bpm, bars, level) {
  const beat = 60 / bpm;
  const out = [];
  let t = 2.4;
  let last = -1;
  for (let b = 0; b < bars; b++) {
    for (let k = 0; k < 8; k++) {
      const dens = 0.35 + level * 0.12 + (b > bars * 0.6 ? 0.12 : 0);
      const on = k % 2 === 0 ? Math.random() < dens + 0.35 : Math.random() < dens * 0.5;
      if (on) {
        let lane = Math.floor(Math.random() * LANES);
        if (lane === last && Math.random() < 0.6) lane = (lane + 1 + Math.floor(Math.random() * 3)) % LANES;
        last = lane;
        out.push({ t, lane, hit: 0 });
      }
      t += beat / 2;
    }
  }
  return out;
}

const dance = {
  canStart() {
    const h = hour();
    if (h >= 5 && h < 19) return 'ダンスバトルは夜(19時〜)だけ';
    return null;
  },
  start(s, opts) {
    const P = G.player;
    if (!P || P.vehicle) return false;
    const st = stageOf(s.def.poi);
    const level = Math.max(1, Math.min(3, (opts && opts.level) || 1 + Math.floor(Math.random() * 3)));
    const stake = level * 1000;
    if (!spend(stake, 'dance_stake')) {
      toast('参加費 ' + yen(stake) + ' が足りない', 'bad', 'music');
      return false;
    }
    const ui = danceUi();
    if (!ui) return false;
    // player + rival on the floor, facing each other across it
    const px = st.x - Math.cos(st.yaw) * 2;
    const pz = st.z + Math.sin(st.yaw) * 2;
    const rx = st.x + Math.cos(st.yaw) * 2;
    const rz = st.z - Math.sin(st.yaw) * 2;
    const toR = Math.atan2(rx - px, rz - pz);
    P.teleport(px, NaN, pz, toR);
    P.yaw = toR;
    const name = pick(RIVALS.slice(0, 4));
    const rival = s.npc({ pos: { x: rx, y: NaN, z: rz }, yaw: toR + Math.PI, archetype: 'nightlife', behavior: 'scripted', name });
    const floor = danceFloor(s, st);
    const crowd = spawnCrowd(s, st, 6, 6.5);
    const notes = chart(118 + level * 8, 14 + level * 2, level);
    const d = (s.data = {
      st, level, stake, name, rival, floor, crowd, notes, t: -1.2, next: 0, score: 0, combo: 0, maxCombo: 0, perfect: 0, good: 0, miss: 0,
      riv: 0, rivSkill: 0.62 + level * 0.1, judgeT: 0, beatT: 0, cam: s.cam(0.8), dur: notes.length ? notes[notes.length - 1].t + 1.6 : 10, danceT: 0,
      state: () => ({ t: d.t, score: d.score, riv: Math.round(d.riv), combo: d.combo, perfect: d.perfect, good: d.good, miss: d.miss, notes: notes.length, next: d.next }),
    });
    d.ctl = mgControls({ primary: '', quit: 'やめる', stick: false });
    d.ctl.label('attack', '', 'music', false);
    s.defer(() => d.ctl.release());
    ui.rivName.textContent = name;
    ui.n.classList.add('on');
    ui.pads.classList.add('on');
    padQ.length = 0;
    s.defer(() => {
      ui.n.classList.remove('on');
      ui.pads.classList.remove('on');
      for (const nt of ui.notes) {
        nt.vis = false;
        nt.n.style.visibility = 'hidden';
      }
    });
    keyHandler = (e) => {
      for (let i = 0; i < LANES; i++) {
        if (LANE_KEYS[i].indexOf(e.code) >= 0 && !e.repeat) {
          padQ.push(i);
          e.preventDefault();
        }
      }
    };
    window.addEventListener('keydown', keyHandler);
    s.defer(() => {
      window.removeEventListener('keydown', keyHandler);
      keyHandler = null;
    });
    countdown('READY', 'ダンスバトル vs ' + name);
    if (G.audio && G.audio.duck) safe(() => G.audio.duck(0.45, d.dur + 3), 'duck');
    // tutorial hint tied to this battle (dropped when it ends); keys only on a keyboard device
    if (G.ui && G.ui.hint) {
      const touch = !!(G.input && G.input.isTouch);
      const text = touch ? '落ちてくるノートが白いラインに重なった瞬間にパッドをタップ!' : '落ちてくるノートが白いラインに重なった瞬間にパッドをタップ!(キーボード: ← ↑ ↓ → / D F J K)';
      safe(() => G.ui.hint('act_dance', text, { context: 'act_dance', while: () => !!(G.activities && G.activities.session === s) }), 'hint');
      s.defer(() => G.ui && G.ui.clearHints && safe(() => G.ui.clearHints('act_dance'), 'clearHints'));
    }
    return true;
  },
  update(s, dt) {
    const d = s.data;
    const P = G.player;
    const ui = dui;
    if (mgPressed('q')) return { ok: false, quit: true };
    const prevT = d.t;
    d.t += dt;
    if (prevT < 0 && d.t >= 0) countdown('DANCE!', '', true);
    // judge taps
    while (padQ.length) {
      const lane = padQ.shift();
      let best = null;
      let bestErr = 0.2;
      for (let i = d.next; i < d.notes.length; i++) {
        const nt = d.notes[i];
        if (nt.t - d.t > 0.25) break;
        if (nt.hit || nt.lane !== lane) continue;
        const err = Math.abs(nt.t - d.t);
        if (err < bestErr) {
          bestErr = err;
          best = nt;
        }
      }
      if (best) judge(d, best, bestErr <= 0.075 ? 2 : bestErr <= 0.15 ? 1 : 0, lane);
      else sfx('ui_tap', { volume: 0.25, pitch: 0.6 });
    }
    // misses
    while (d.next < d.notes.length && (d.notes[d.next].hit || d.notes[d.next].t < d.t - 0.2)) {
      const nt = d.notes[d.next];
      if (!nt.hit) judge(d, nt, 0, nt.lane);
      d.next++;
    }
    // rival dances along: expected score at its skill
    const passed = d.next;
    d.riv = passed * 100 * d.rivSkill * (1 + Math.min(1, passed / 40) * 0.6);
    // visuals
    d.beatT += dt;
    const beat = 60 / (118 + d.level * 8);
    if (d.beatT >= beat) {
      d.beatT -= beat;
      if (d.floor) {
        const mats = d.floor.userData.mats;
        for (let i = 0; i < mats.length; i++) mats[i].opacity = Math.random() < 0.5 ? 0.85 : 0.3;
        d.floor.userData.light.color.setHex([0xff3d71, 0x2de2e6, 0xffd23f, 0x9b5cff][Math.floor(Math.random() * 4)]);
      }
      if (Math.random() < 0.25) cheer(d.crowd, null);
    }
    d.danceT -= dt;
    if (d.danceT <= 0 && d.t > 0) {
      d.danceT = 2.2;
      const moves = ['dance1', 'dance2', 'dance3'];
      if (P.character && P.character.playOneShot) safe(() => P.character.playOneShot(pick(moves)), 'pdance');
      if (d.rival && d.rival.character && d.rival.character.playOneShot) safe(() => d.rival.character.playOneShot(pick(moves)), 'rdance');
    }
    drawNotes(d, ui);
    setTxt('me', ui.me, String(d.score));
    setTxt('rv', ui.riv, String(Math.round(d.riv)));
    setTxt('cb', ui.combo, d.combo >= 5 ? d.combo + ' COMBO' : '');
    const prog = Math.max(0, Math.min(1, d.t / d.dur));
    const pk = Math.round(prog * 100);
    if (ui._.bar !== pk) {
      ui._.bar = pk;
      ui.bar.style.transform = 'scaleX(' + prog + ')';
    }
    if (d.judgeT > 0) {
      d.judgeT -= dt;
      if (d.judgeT <= 0) ui.judge.classList.remove('on');
    }
    // camera: side-on two-shot of the dancers, slowly orbiting
    const st = d.st;
    const a = st.yaw + Math.sin(d.t * 0.25) * 0.55;
    d.cam.look(st.x + Math.sin(a) * 10.5, st.y + 3.4, st.z + Math.cos(a) * 10.5, st.x, st.y - 1.6, st.z, 1 - Math.exp(-dt * 2), 62);
    if (d.t >= d.dur) return { ok: true, win: d.score > d.riv };
    return undefined;
  },
  end(s, res) {
    const d = s.data;
    if (!d || !d.notes) return;
    if (!res || res.failed || res.quit) return;
    const total = d.notes.length || 1;
    const acc = (d.perfect + d.good * 0.5) / total;
    const medal = acc >= 0.92 ? 3 : acc >= 0.78 ? 2 : acc >= 0.6 ? 1 : 0;
    let money = 0;
    if (res.win) {
      S.danceWins++;
      money = pay(d.stake * 2 + reward(1, 0.05) * d.level * 0.5, 'dance');
      cheer(d.crowd, pick(['すげえ!', 'ブラボー!', 'キレッキレ!']));
    }
    S.bestDance = Math.max(S.bestDance, d.score);
    G.activities.setRecord(s.def.id, d.score, medal, {});
    resultCard({ kicker: 'DANCE BATTLE', title: res.win ? 'WIN! vs ' + d.name : 'LOSE… vs ' + d.name, medal, stats: [['スコア', String(d.score)], ['精度', Math.round(acc * 100) + '%'], ['最大コンボ', String(d.maxCombo)]], money, duration: 5 });
    sfx(res.win ? 'ui_success' : 'ui_error', { volume: 0.8 });
  },
  bot(s) {
    const d = s.data;
    if (!d || !d.notes) return;
    // hit the next due note perfectly
    for (let i = d.next; i < d.notes.length; i++) {
      const nt = d.notes[i];
      if (nt.hit) continue;
      d.t = nt.t;
      padQ.push(nt.lane);
      break;
    }
  },
};

function judge(d, nt, q, lane) {
  nt.hit = q > 0 ? q : -1;
  const ui = dui;
  if (q > 0) {
    d.combo++;
    d.maxCombo = Math.max(d.maxCombo, d.combo);
    const mult = 1 + Math.min(1, d.combo / 30);
    d.score += Math.round((q === 2 ? 100 : 50) * mult);
    if (q === 2) d.perfect++;
    else d.good++;
    sfx('ui_tap', { volume: 0.5, pitch: 0.9 + lane * 0.15 });
  } else {
    d.combo = 0;
    d.miss++;
  }
  if (ui) {
    ui.judge.textContent = q === 2 ? 'PERFECT' : q === 1 ? 'GOOD' : 'MISS';
    ui.judge.style.color = q === 2 ? GOLD : q === 1 ? CYAN : CORAL;
    ui.judge.classList.add('on');
  }
  d.judgeT = 0.35;
}

function drawNotes(d, ui) {
  const H = 210 - 38 - 15; // px from top to the hit line centre
  let k = 0;
  for (let i = d.next; i < d.notes.length && k < NOTE_POOL; i++) {
    const nt = d.notes[i];
    const dtn = nt.t - d.t;
    if (dtn > FALL) break;
    if (nt.hit) continue;
    const slot = ui.notes[k++];
    const y = Math.round(H * (1 - dtn / FALL));
    if (slot.lane !== nt.lane) {
      slot.lane = nt.lane;
      slot.n.style.left = nt.lane * 25 + '%';
      slot.i.style.background = LANE_COL[nt.lane];
      slot.i.style.color = LANE_COL[nt.lane];
      slot.i.textContent = LANE_ICON[nt.lane];
    }
    slot.n.style.transform = 'translateY(' + y + 'px)';
    if (!slot.vis) {
      slot.vis = true;
      slot.n.style.visibility = 'visible';
    }
  }
  for (; k < NOTE_POOL; k++) {
    const slot = ui.notes[k];
    if (slot.vis) {
      slot.vis = false;
      slot.n.style.visibility = 'hidden';
    }
  }
}

// ---- arm wrestling ------------------------------------------------------------------------------------------------
const ACSS = `
.arm{position:absolute;left:50%;bottom:calc(var(--sab,0px) + 230px);width:290px;margin-left:-145px;padding:10px 14px 12px;opacity:0;transition:opacity .2s;pointer-events:none}
.arm.on{opacity:1}
.arm .hd{display:flex;justify-content:space-between;font:800 12px/1.2 var(--mg-font)}
.arm .hd b{color:#2DE2E6}.arm .hd em{color:#FF3D71;font-style:normal}
.arm .m{position:relative;height:18px;margin-top:8px;border-radius:9px;background:linear-gradient(90deg,#FF3D71 0 50%,#2DE2E6 50%);opacity:.9}
.arm .m i{position:absolute;top:-5px;width:6px;height:28px;margin-left:-3px;left:50%;border-radius:3px;background:#fff;box-shadow:0 0 10px #fff;will-change:transform}
.arm .tip{text-align:center;margin-top:7px;font:900 italic 18px/1 var(--mg-font);color:#FFD23F}
`;
let aui = null;
function armUi() {
  const r = hudRoot();
  if (!r) return null;
  if (!aui) {
    injectCSS('act-arm', ACSS);
    const n = el('div', { class: 'arm act-glass', parent: r });
    n.innerHTML = '<div class="hd"><b>YOU</b><em></em></div><div class="m"><i></i></div><div class="tip">連打!</div>';
    aui = { n, rival: n.querySelector('.hd em'), knob: n.querySelector('.m i'), tip: n.querySelector('.tip'), _: {} };
  }
  return aui;
}

let tableGeo = null;
function armTable(s, x, y, z) {
  if (!tableGeo) tableGeo = { top: new THREE.CylinderGeometry(0.55, 0.55, 0.06, 18), leg: new THREE.CylinderGeometry(0.07, 0.1, 0.95, 8) };
  const m = new THREE.MeshStandardMaterial({ color: 0x5a3a24, roughness: 0.7 });
  const g = new THREE.Group();
  const top = new THREE.Mesh(tableGeo.top, m);
  top.position.y = 0.98;
  const leg = new THREE.Mesh(tableGeo.leg, m);
  leg.position.y = 0.48;
  g.add(top, leg);
  g.position.set(x, y, z);
  g.userData.dispose = () => m.dispose();
  return s.add(g);
}

const arm = {
  canStart() {
    const h = hour();
    if (h >= 5 && h < 17) return '腕相撲は夕方(17時〜)から';
    return null;
  },
  start(s, opts) {
    const P = G.player;
    if (!P || P.vehicle) return false;
    const st = stageOf(s.def.poi);
    const tier = Math.max(1, Math.min(3, (opts && opts.tier) || 1 + Math.floor(Math.random() * 3)));
    const stake = tier * 1500;
    if (!spend(stake, 'arm_stake')) {
      toast('賭け金 ' + yen(stake) + ' が足りない', 'bad', 'arm');
      return false;
    }
    const ui = armUi();
    if (!ui) return false;
    const fx = Math.sin(st.yaw);
    const fz = Math.cos(st.yaw);
    const lx = Math.cos(st.yaw);
    const lz = -Math.sin(st.yaw);
    armTable(s, st.x, st.y, st.z);
    const px = st.x - lx * 0.75;
    const pz = st.z - lz * 0.75;
    const rx = st.x + lx * 0.75;
    const rz = st.z + lz * 0.75;
    const toR = Math.atan2(rx - px, rz - pz);
    P.teleport(px, NaN, pz, toR);
    P.yaw = toR;
    const name = pick(RIVALS.slice(4));
    const rival = s.npc({ pos: { x: rx, y: NaN, z: rz }, yaw: toR + Math.PI, archetype: 'worker', behavior: 'scripted', name });
    const crowd = spawnCrowd(s, { x: st.x, y: st.y, z: st.z, yaw: st.yaw }, 4, 3.2);
    const d = (s.data = {
      tier, stake, name, rival, crowd, x: 0, go: 2.4, t: 0, burstT: 1.5 + Math.random() * 2, burst: 0, taps: 0, fx, fz, st, cam: s.cam(0.7),
      str: 1.6 + tier * 0.55,
      state: () => ({ x: d.x, t: d.t, taps: d.taps, go: d.go }),
    });
    d.ctl = mgControls({ primary: '押す!', primaryIcon: 'arm', quit: 'やめる', stick: false });
    s.defer(() => d.ctl.release());
    ui.rival.textContent = name + ' (強さ ' + '★'.repeat(tier) + ')';
    ui.n.classList.add('on');
    s.defer(() => ui.n.classList.remove('on'));
    if (P.character && P.character.setUpper) safe(() => P.character.setUpper('point'), 'pose');
    s.defer(() => P.character && P.character.setUpper && safe(() => P.character.setUpper(null), 'unpose'));
    if (rival && rival.character && rival.character.setUpper) safe(() => rival.character.setUpper('point'), 'rpose');
    countdown('READY', '腕相撲 vs ' + name);
    return true;
  },
  update(s, dt) {
    const d = s.data;
    const ui = aui;
    if (mgPressed('q')) return { ok: false, quit: true };
    if (d.go > 0) {
      d.go -= dt;
      if (d.go <= 0) countdown('GO!', '', true);
    } else {
      d.t += dt;
      // player: each tap pushes; rival: steady push + bursts, tiring over time
      if (mgPressed('a')) {
        d.taps++;
        d.x += 0.045;
        if (G.input && G.input.vibrate && d.taps % 4 === 0) safe(() => G.input.vibrate(15), 'vib');
      }
      d.burstT -= dt;
      if (d.burstT <= 0) {
        d.burst = 0.7;
        d.burstT = 2.2 + Math.random() * 2.5;
        if (d.rival && d.rival.say) safe(() => d.rival.say(pick(['ふんっ!', 'まだまだ!', 'おらぁ!']), { duration: 1 }), 'say');
      }
      const tire = Math.max(0.55, 1 - d.t / 40);
      const push = (0.11 + d.str * 0.055) * tire * (d.burst > 0 ? 2.3 : 1);
      d.burst -= dt;
      d.x -= push * dt;
      d.x = Math.max(-1, Math.min(1, d.x));
      if (Math.random() < dt * 0.8) cheer(d.crowd, null);
    }
    const k = Math.round(d.x * 120);
    if (ui._.k !== k) {
      ui._.k = k;
      ui.knob.style.transform = 'translateX(' + (d.x * 136).toFixed(1) + 'px)';
    }
    const tip = d.burst > 0 ? '踏ん張れ!' : d.x < -0.6 ? 'ピンチ! 連打!' : d.x > 0.6 ? 'あと少し!' : '連打!';
    if (ui._.tip !== tip) {
      ui._.tip = tip;
      ui.tip.textContent = tip;
    }
    // close two-shot across the table
    const st = d.st;
    d.cam.look(st.x + d.fx * 4.4 + Math.cos(st.yaw) * 0.8, st.y + 2.1, st.z + d.fz * 4.4 - Math.sin(st.yaw) * 0.8, st.x, st.y + 1.15, st.z, 1 - Math.exp(-dt * 3), 56);
    if (d.x >= 1) return { ok: true, win: true };
    if (d.x <= -1) return { ok: true, win: false };
    if (d.t > 60) return { ok: true, win: d.x > 0 };
    return undefined;
  },
  end(s, res) {
    const d = s.data;
    if (!d || !d.stake || !res || res.failed || res.quit) return;
    let money = 0;
    if (res.win) {
      S.armWins++;
      money = pay(d.stake * 2 + reward(0.5, 0.05) * d.tier * 0.4, 'arm');
      cheer(d.crowd, pick(['強え!', 'やるじゃねえか!', 'うおおお!']));
    }
    G.activities.setRecord(s.def.id, S.armWins, res.win ? d.tier : 0, {});
    resultCard({ kicker: 'ARM WRESTLING', title: res.win ? 'WIN! vs ' + d.name : 'LOSE… vs ' + d.name, medal: res.win ? d.tier : 0, stats: [['連打', d.taps + ' 回'], ['時間', d.t.toFixed(1) + 's']], money, duration: 4.5 });
    sfx(res.win ? 'ui_success' : 'ui_error', { volume: 0.8 });
  },
  bot(s) {
    const d = s.data;
    if (!d) return;
    d.go = 0;
    d.x += 0.6;
  },
};

// ---- part ----------------------------------------------------------------------------------------------------------
export const club = {
  name: 'club',
  S,
  start(sys) {
    const W = G.world;
    if (!W || !W.pois) return;
    const bars = W.pois.filter((p) => p.type === 'bar');
    // dance battles at nightlife bars, arm wrestling at the others
    let nd = 0;
    let na = 0;
    for (const p of bars) {
      const dist = G.world.districtAt ? safe(() => G.world.districtAt(p.x, p.z), 'district') : null;
      const night = dist && (dist.type === 'entertainment' || dist.type === 'downtown' || dist.type === 'resort');
      const st = { x: p.x, y: groundY(p.x, p.z), z: p.z };
      if (night && nd < 4) {
        nd++;
        sys.register(Object.assign({ id: 'dance_' + p.id, poi: p, name: (p.name || 'クラブ') + ' ダンスバトル', cat: 'mini', icon: 'music', color: '#9B5CFF', typeLabel: 'ダンス', desc: 'リズムに合わせてパッドをタップ。ライバルより高得点で勝ち(夜のみ)', spot: { x: st.x, y: st.y, z: st.z, yaw: p.yaw || 0, radius: 3, label: 'ダンスバトル', show: 50, vehicleOk: false } }, dance));
      } else if (na < 5) {
        na++;
        sys.register(Object.assign({ id: 'arm_' + p.id, poi: p, name: (p.name || '酒場') + ' 腕相撲', cat: 'mini', icon: 'arm', color: CORAL, typeLabel: '腕相撲', desc: '連打で押し切れ。賭け金は倍になって返ってくる(夕方から)', spot: { x: st.x, y: st.y, z: st.z, yaw: p.yaw || 0, radius: 3, label: '腕相撲', show: 50, vehicleOk: false } }, arm));
      }
    }
  },
  appItems() {
    return [];
  },
  recordItems() {
    return [
      { id: 'r_dance', icon: 'music', iconColor: '#9B5CFF', label: 'ダンスバトル勝利', value: S.danceWins + ' 回 ・ 最高 ' + S.bestDance },
      { id: 'r_arm', icon: 'arm', iconColor: CORAL, label: '腕相撲勝利', value: S.armWins + ' 回' },
    ];
  },
  state() {
    return Object.assign({}, S);
  },
  save() {
    return Object.assign({}, S);
  },
  load(d) {
    if (!d || typeof d !== 'object') return;
    S.danceWins = d.danceWins | 0;
    S.armWins = d.armWins | 0;
    S.bestDance = d.bestDance | 0;
  },
  reset() {
    S.danceWins = S.armWins = S.bestDance = 0;
  },
};
