// MUGEN CITY — activities: small side activities (module `missions`, stage 2).
//
//   rampage   暴れ放題 — timed chaos challenges (defeat gang waves / wreck cars with a loaned
//             weapon; the police look away; the district remembers: `activity:rampage`)
//   basejump  ベースジャンプ — from the radio tower, the lighthouse and cliff viewpoints onto a
//             bullseye landing target (distance → medal)
//   dive      トレジャーダイビング — sunken chests at offshore sites (dive or hook them from a boat)
//   bounty    賞金首 — a named outlaw hides somewhere in the map with guards: capture (bonus) or down
//   hitch     ヒッチハイカー — ambient: someone thumbs a ride on country roads; drive them somewhere
//   safari    フォトサファリ — passive album: photograph each animal species with the camera
//             (`photo:shot` subjects), rewards for new species and the full set
//
// Part API (activities.js): start(sys), tick(sys, dt), appItems, collectItems, recordItems,
// save/load/reset, state(). Debug: `G.activities.parts.minis`.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { safe, groundY, yen, toast, sfx, pay, reward, medalOf, CORAL, CYAN, GOLD, pick, districtAt, makeGlow, particles, news, fmtMs, fmtDist } from './act_util.js';
import { panel, resultCard, splash, countdown } from './act_hud.js';
import { mgControls, mgPressed } from './act_mg.js';

const S = { safari: {}, chests: 0, bounties: 0, hitch: 0, rampages: 0, outlaws: {} };

const SAFARI = [
  ['dog', '犬', '住宅街や公園'], ['cat', '猫', '路地裏や神社'], ['fox', 'キツネ', '森や高原'], ['tanuki', 'タヌキ', '里山の夜'],
  ['deer', 'シカ', '山の森'], ['boar', 'イノシシ', '山すそ'], ['rabbit', 'ウサギ', '草原'], ['monkey', 'サル', '温泉町の山'],
  ['cow', '牛', '牧場'], ['horse', '馬', '牧場'], ['sheep', '羊', '牧場'], ['chicken', 'ニワトリ', '農村'],
];
const OUTLAWS = ['「赤鬼」の鉄', '片目のジロー', '狂犬マサ', '銀狐のユキ', '爆弾魔ゴウ', '夜叉丸', '詐欺師カネダ', '鎌鼬のリュウ'];
const HITCH_LINES = ['助かった! ちょっと乗せてくれない?', 'ありがとう、駅まで行きたいんだ', '乗せてくれるの? 優しいね!', 'いやあ、もう歩けなくて…'];
const WEIRD_LINES = ['…そういえば、沖に沈んだ宝の噂を聞いたよ', '空に光るものを見たんだ。砂漠の夜に…', '港町の漁師が、海の底で金色の箱を見たってさ'];

// ---- shared ------------------------------------------------------------------------------------------------------
function finishCard(kicker, title, medal, stats, money) {
  resultCard({ kicker, title, medal, stats, money, duration: 5 });
  if (medal >= 3) sfx('ui_success', { volume: 0.9 });
  else sfx('ui_notify', { volume: 0.7 });
}

function dryFlat(x, z) {
  const W = G.world;
  if (!W || W.isWater(x, z)) return false;
  const h = groundY(x, z);
  return Math.abs(groundY(x + 4, z) - h) < 1.6 && Math.abs(groundY(x, z + 4) - h) < 1.6 && Math.abs(groundY(x - 4, z) - h) < 1.6 && Math.abs(groundY(x, z - 4) - h) < 1.6;
}

function farFromAll(list, x, z, r) {
  for (const p of list) if (Math.hypot(p.x - x, p.z - z) < r) return false;
  return true;
}

function bullseye(s, x, y, z) {
  const g = new THREE.Group();
  const rings = [[16, 18.5, 0xf4f4f6], [8, 10, CORAL], [3, 4.4, 0xffd23f]];
  const mats = [];
  for (const [r0, r1, c] of rings) {
    const m = new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, fog: false });
    mats.push(m);
    const mesh = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 48), m);
    mesh.rotation.x = -Math.PI / 2;
    g.add(mesh);
  }
  const dm = new THREE.MeshBasicMaterial({ color: CORAL, transparent: true, opacity: 0.9, depthWrite: false, fog: false });
  mats.push(dm);
  const dot = new THREE.Mesh(new THREE.CircleGeometry(1.4, 24), dm);
  dot.rotation.x = -Math.PI / 2;
  g.add(dot);
  g.position.set(x, y + 0.12, z);
  g.renderOrder = 3;
  g.userData.dispose = () => {
    g.traverse((o) => o.geometry && o.geometry.dispose());
    for (const m of mats) m.dispose();
  };
  return s.add(g);
}

// ---- rampage -----------------------------------------------------------------------------------------------------
const RAMPAGE_KINDS = {
  gang: { name: 'ギャング掃討', weapon: 'smg', ammo: 240, goal: 12, time: 100, desc: '制限時間内に襲ってくるギャングを倒せ' },
  wreck: { name: '解体ショー', weapon: 'rpg', ammo: 14, goal: 8, time: 90, desc: 'ロケットランチャーで車を壊しまくれ' },
  blade: { name: '刀の嵐', weapon: 'katana', ammo: 0, goal: 10, time: 90, desc: '刀一本でギャングを蹴散らせ' },
};
const CARS = ['sedan', 'compact', 'wagon', 'kei_car', 'van', 'suv', 'pickup', 'taxi', 'minivan'];

function aroundPoint(cx, cz, r0, r1, tries) {
  for (let i = 0; i < (tries || 14); i++) {
    const a = Math.random() * Math.PI * 2;
    const r = r0 + Math.random() * (r1 - r0);
    const x = cx + Math.sin(a) * r;
    const z = cz + Math.cos(a) * r;
    if (!G.world.isWater(x, z)) return { x, z, a };
  }
  return null;
}

const rampage = {
  canStart() {
    if (G.police && G.police.level > 0) return '手配中は挑戦できない';
    return null;
  },
  start(s, opts) {
    const P = G.player;
    if (!P || P.vehicle) {
      toast('徒歩で挑戦しよう', 'info', 'skull');
      return false;
    }
    const K = RAMPAGE_KINDS[s.def.kind] || RAMPAGE_KINDS.gang;
    const inv = G.inventory;
    const snap = inv && inv.snapshot ? safe(() => inv.snapshot(), 'snapshot') : null;
    s.defer(() => {
      if (snap && inv.restore) safe(() => inv.restore(snap), 'restore');
    });
    if (inv && inv.give) {
      safe(() => inv.give(K.weapon, 1), 'give');
      if (K.ammo && inv.addAmmo) safe(() => inv.addAmmo(K.weapon, K.ammo), 'ammo');
      if (inv.equip) safe(() => inv.equip(K.weapon), 'equip');
    }
    if (G.police && G.police.setIgnorePlayer) {
      safe(() => G.police.setIgnorePlayer(true), 'ignore');
      s.defer(() => safe(() => G.police.setIgnorePlayer(false), 'unignore'));
    }
    const d = (s.data = {
      K, kind: s.def.kind, kills: 0, t: K.time, go: 3.2, spawnT: 0, mine: new Set(), cars: [], pos: { x: P.pos.x, z: P.pos.z },
      state: () => ({ kind: d.kind, kills: d.kills, goal: K.goal, t: d.t, alive: d.mine.size }),
    });
    countdown('3', K.name);
    sfx('ui_notify', { volume: 0.8 });
    s.on('death', (e) => {
      const ent = e && e.entity;
      if (ent && d.mine.has(ent)) {
        d.mine.delete(ent);
        if (d.go <= 0 && d.t > 0) d.kills++;
        particles('money', ent.pos, { count: 6 });
      }
    });
    s.on('vehicle:destroyed', (e) => {
      const v = e && e.vehicle;
      if (!v || d.kind !== 'wreck' || d.go > 0 || d.t <= 0) return;
      if (v.pos && Math.hypot(v.pos.x - d.pos.x, v.pos.z - d.pos.z) < 160) {
        d.kills++;
        shakeSmall();
      }
    });
    if (d.kind === 'wreck') {
      for (let i = 0; i < 10; i++) {
        const p = aroundPoint(P.pos.x, P.pos.z, 18, 46);
        if (!p) continue;
        const v = s.vehicle(pick(CARS), { pos: { x: p.x, y: groundY(p.x, p.z) + 0.6, z: p.z }, yaw: Math.random() * 6.28, color: [0xd8d8d8, 0x2a2a30, 0xb8323b, 0x3a6ea5, 0xe0c15a][i % 5] });
        if (v) d.cars.push(v);
      }
    }
    return true;
  },
  update(s, dt) {
    const d = s.data;
    const P = G.player;
    const K = d.K;
    if (d.go > 0) {
      const before = Math.ceil(d.go);
      d.go -= dt;
      const now = Math.ceil(d.go);
      if (now !== before && now > 0) countdown(String(now), K.name);
      if (d.go <= 0) {
        countdown('GO!', K.desc, true);
        sfx('ui_success', { volume: 0.6 });
      }
    } else d.t -= dt;
    // gang waves: keep up to 5 attackers around the player
    if (d.kind !== 'wreck' && d.go < 1.5 && d.t > 0) {
      d.spawnT -= dt;
      if (d.spawnT <= 0 && d.mine.size < 5) {
        d.spawnT = 1.1;
        const p = aroundPoint(P.pos.x, P.pos.z, 20, 36);
        if (p) {
          const n = s.npc({ pos: { x: p.x, y: NaN, z: p.z }, archetype: 'gang', faction: 'gang_b', behavior: 'attack', target: P, weapon: Math.random() < (d.kind === 'blade' ? 0.15 : 0.4) ? 'pistol' : 'bat', health: 55 });
          if (n) {
            d.mine.add(n);
            if (n.attack) safe(() => n.attack(P), 'attack');
          }
        }
      }
    }
    panel.set({ title: K.name, icon: 'skull', rows: [['残り', Math.max(0, d.t).toFixed(1) + 's', d.t < 15 ? 'warn' : ''], ['撃破', d.kills + ' / ' + K.goal]], bar: Math.min(1, d.kills / K.goal) });
    if (d.kills >= K.goal) return { ok: true, kills: d.kills, used: K.time - d.t };
    if (d.t <= 0) return { ok: false, kills: d.kills, reason: '時間切れ' };
    return undefined;
  },
  end(s, res) {
    const d = s.data;
    panel.hide();
    if (!d || !d.K || !res) return;
    const K = d.K;
    const pos = d.pos;
    const district = districtAt(pos.x, pos.z);
    S.rampages++;
    G.events.emit('activity:rampage', { district: district ? district.id : null, pos, kills: d.kills, ok: !!res.ok });
    if (res.failed) return;
    if (!res.ok) {
      finishCard('RAMPAGE', K.name + ' 失敗', 0, [['撃破', d.kills + ' / ' + K.goal]], 0);
      return;
    }
    const frac = res.used / K.time;
    const medal = frac <= 0.55 ? 3 : frac <= 0.78 ? 2 : 1;
    const money = pay(reward(2.5, 0.6) * (0.6 + medal * 0.3), 'rampage');
    G.activities.setRecord(s.def.id, Math.round(res.used * 10) / 10, medal, { lower: true });
    finishCard('RAMPAGE', K.name + ' クリア', medal, [['タイム', fmtMs(res.used)], ['撃破', String(d.kills)]], money);
    news('rampage', (district ? district.name : '街') + 'で大暴れ、目撃者「まるで嵐のようだった」', 'crime');
  },
  bot(s) {
    const d = s.data;
    if (!d) return;
    d.go = Math.min(d.go, 0.01);
    if (d.kind === 'wreck') {
      for (const v of d.cars) if (v && !v.wrecked && v.explode) safe(() => v.explode({ instigator: G.player }), 'explode');
      if (d.kills < d.K.goal) d.kills = d.K.goal;
    } else {
      for (const n of Array.from(d.mine)) if (n && n.kill) safe(() => n.kill({ instigator: G.player, type: 'bullet' }), 'kill');
      if (d.kills < d.K.goal) d.kills = d.K.goal;
    }
  },
};

function shakeSmall() {
  if (G.cameraRig && G.cameraRig.shake) safe(() => G.cameraRig.shake(0.25, 0.3), 'shake');
}

// ---- base jump ---------------------------------------------------------------------------------------------------
// ready (frozen on the edge, staged camera, やめる) → launch() exactly once → fall (free fall / chute, やめる still
// offered) → ends on landing. A retry only happens while the player is really still standing up top (never in the
// air, under the canopy or swimming): at most BJ_RETRIES, and the whole run is capped at BJ_LIMIT seconds.
const BJ_LIMIT = 120;
const BJ_RETRIES = 3;

function bjLabelQuit(on) {
  const I = G.input;
  if (I && I.setActionLabel) safe(() => I.setActionLabel('enterExit', on ? { label: 'やめる', icon: 'close', visible: true, enabled: true } : null), 'quitLabel');
}

/** staged countdown shot: from above the open side of the edge, looking along the jump towards the target */
function bjReadyCam(s, d) {
  const P = G.player;
  const J = d.J;
  if (!d.cam || !d.cam.active) d.cam = s.cam(0);
  const fx = Math.sin(d.yaw);
  const fz = Math.cos(d.yaw);
  const sx = Math.cos(d.yaw) * d.side;
  const sz = -Math.sin(d.yaw) * d.side;
  const px = P ? P.pos.x : J.x;
  const py = P ? P.pos.y : J.y;
  const pz = P ? P.pos.z : J.z;
  // the jumper in the upper half of the portrait frame (the hint card and the touch cluster take the lower half)
  const cx = px - fx * 4.4 + sx * 0.9;
  const cz = pz - fz * 4.4 + sz * 0.9;
  const cy = Math.max(py + 3, groundY(cx, cz) + 1.4);
  d.cam.look(cx, cy, cz, px + fx * 9 - sx * 0.4, py - 8.6, pz + fz * 9 - sz * 0.4, 1, 70);
}

function bjReady(s, d, go) {
  d.phase = 'ready';
  d.go = go;
  d.air = 0;
  if (!d.ctl) {
    d.ctl = mgControls({ primary: '', quit: 'やめる' });
    d.ctl.label('attack', '', 'check', false);
  }
  bjReadyCam(s, d);
}

const basejump = {
  start(s, opts) {
    const P = G.player;
    if (!P) return false;
    if (P.vehicle && P.exitVehicle) safe(() => P.exitVehicle({ instant: true }), 'exit');
    const J = s.def.jump;
    const inv = G.inventory;
    if (inv && inv.has && !inv.has('parachute') && inv.give) safe(() => inv.give('parachute', 1), 'chute');
    if (G.chunks && G.chunks.ensureLoadedAround) safe(() => G.chunks.ensureLoadedAround(J.tx, J.tz), 'ensure');
    const ty = groundY(J.tx, J.tz);
    bullseye(s, J.tx, ty, J.tz);
    s.marker({ id: 'act_bj', pos: { x: J.tx, y: ty + 1, z: J.tz }, icon: 'target', color: CORAL, label: '着地点', beam: true, distance: true });
    s.emitter('smoke', { pos: { x: J.tx + 20, y: ty + 0.5, z: J.tz }, rate: 6, color: 0xff3d71, scale: 1.4 });
    const yaw = Number.isFinite(J.out) ? J.out : Math.atan2(J.tx - J.x, J.tz - J.z);
    P.teleport(J.x, J.y + 0.3, J.z, yaw);
    P.yaw = yaw;
    s.data = {
      phase: 'ready', go: 2.6, air: 0, ty, yaw, dist: null, chute: false, J, launches: 0, retries: 0, side: J.side ? Math.sign(J.side) : 1, jumpWas: true, cam: null, ctl: null,
      state: () => ({ phase: s.data.phase, air: s.data.air, dist: s.data.dist, chute: s.data.chute, launches: s.data.launches, retries: s.data.retries, t: s.t }),
    };
    const d = s.data;
    bjReady(s, d, 2.6);
    s.defer(() => {
      if (d.ctl) d.ctl.release();
      d.ctl = null;
      bjLabelQuit(false);
    });
    countdown('3', s.def.name);
    // tutorial hint tied to this jump: dropped (queued or visible) when it ends
    if (G.ui && G.ui.hint) safe(() => G.ui.hint('act_bj', '飛び出したら「パラシュート」(ジャンプ)で開傘。スティックで方向を合わせて、的の中心に着地しよう!', { context: 'act_bj', while: () => !!(G.activities && G.activities.session === s) }), 'hint');
    s.defer(() => G.ui && G.ui.clearHints && safe(() => G.ui.clearHints('act_bj'), 'clearHints'));
    return true;
  },
  update(s, dt) {
    const d = s.data;
    const P = G.player;
    const J = d.J;
    if (P.state === 'dead') return { ok: false, reason: 'ダウン' };
    if (mgPressed('q')) return { failed: true, quiet: true, quit: true, reason: 'やめた' };
    if (s.t > BJ_LIMIT) return { ok: false, reason: '時間切れ' };
    if (d.phase === 'ready') {
      const b = Math.ceil(d.go);
      d.go -= dt;
      if (Math.ceil(d.go) !== b && d.go > 0) countdown(String(Math.ceil(d.go)), s.def.name);
      if (d.cam && d.cam.active) bjReadyCam(s, d);
      if (d.go <= 0) {
        countdown('JUMP!', '', true);
        // hand the camera and the controls back (behind the jumper, looking down the drop)
        if (d.ctl) d.ctl.release();
        d.ctl = null;
        const R = G.cameraRig;
        if (R) {
          R.yaw = d.yaw;
          R.pitch = 0.42;
        }
        if (d.cam) d.cam.release();
        d.cam = null;
        bjLabelQuit(true);
        d.jumpWas = true;
        // only ever launched from the ground; already airborne (walked off, knocked off) = just fall
        if (P.state === 'foot' && P.grounded) launch(d);
        else d.phase = 'fall';
      }
    } else if (d.phase === 'fall') {
      d.air += dt;
      if (P.state === 'parachute') d.chute = true;
      const h = P.pos.y - d.ty;
      const dist = Math.hypot(P.pos.x - J.tx, P.pos.z - J.tz);
      panel.set({ title: 'ベースジャンプ', icon: 'skydive', rows: [['高度', Math.max(0, h).toFixed(0) + 'm'], ['的まで', fmtDist(dist)]], bar: null });
      // parachute on the jump button as soon as the jumper is clear of the edge (the player's own
      // check waits for a fast descent; a press right after the launch must not be lost)
      const I = G.input;
      const jb = I && I.btn ? I.btn('jump') : null;
      const jd = !!(jb && jb.down);
      const inv = G.inventory;
      if (jd && !d.jumpWas && P.state === 'foot' && !P.grounded && P.controlEnabled !== false && d.air > 0.25 && P.pos.y - groundY(P.pos.x, P.pos.z) > 14 && (!inv || !inv.has || inv.has('parachute')) && P.setState) {
        safe(() => P.setState('parachute'), 'chute');
        if (P.state === 'parachute') d.chute = true;
      }
      d.jumpWas = jd;
      const foot = P.state === 'foot' && P.grounded;
      // still up top (did not clear the edge): try again from the edge — never while airborne
      if (foot && d.air > 1.5 && P.pos.y > J.y - 3) {
        d.retries++;
        if (d.retries > BJ_RETRIES) return { ok: false, reason: '飛び出せなかった' };
        bjLabelQuit(false);
        P.teleport(J.x, J.y + 0.3, J.z, d.yaw);
        P.yaw = d.yaw;
        bjReady(s, d, 1.6);
        countdown('もう一度', '端から飛び出そう');
        return undefined;
      }
      // landed: on the ground below the edge, in the water, or a settled tumble
      if (P.state === 'ragdoll') {
        const agl = P.pos.y - groundY(P.pos.x, P.pos.z);
        const vy = P.velocity ? Math.abs(P.velocity.y) : 0;
        d.rag = agl < 1.6 || (vy < 0.8 && P.pos.y < J.y - 3) ? (d.rag || 0) + dt : 0;
      } else d.rag = 0;
      const landed = d.air > 1.2 && P.pos.y < J.y - 3 && (foot || P.state === 'swim' || d.rag > 0.4);
      if (landed) {
        d.dist = Math.round(dist * 10) / 10;
        return { ok: P.state !== 'swim', dist: d.dist, hard: P.state === 'ragdoll', water: P.state === 'swim' };
      }
      // gliding on far below the target (down the mountain / out to sea): it cannot be reached any
      // more — score it now instead of running into the time limit (the canopy flies on)
      if (d.air > 3 && P.pos.y < d.ty - 40) return { ok: false, reason: '的から大きく外れた' };
    }
    return undefined;
  },
  end(s, res) {
    panel.hide();
    countdown('');
    if (res && res.quit) toast('ベースジャンプをやめた', 'info', 'skydive');
    if (!res || res.failed) return;
    if (!res.ok) {
      finishCard('BASE JUMP', res.water ? '着水…' : 'ジャンプ失敗', 0, [['理由', res.water ? '水に落ちた' : res.reason || '']], 0);
      return;
    }
    let medal = medalOf(res.dist, [3, 8, 18], true);
    if (res.hard && medal > 0) medal--;
    const money = medal ? pay(reward(1.2, 0.3) * (0.5 + medal * 0.35), 'basejump') : 0;
    G.activities.setRecord(s.def.id, res.dist, medal, { lower: true });
    finishCard('BASE JUMP', medal === 3 ? 'ど真ん中!' : medal ? 'ナイスランディング' : '的を外した', medal, [['中心から', res.dist.toFixed(1) + 'm'], ['着地', res.hard ? 'ハード' : 'きれい']], money);
    if (G.stats && G.stats.inc) safe(() => G.stats.inc('baseJumps', 1), 'stat');
  },
  bot(s) {
    const d = s.data;
    if (!d) return;
    if (d.phase === 'ready') d.go = 0.01;
    else if (d.phase === 'fall') {
      const P = G.player;
      if (P.teleport) P.teleport(d.J.tx + 1.2, NaN, d.J.tz + 0.8, d.yaw);
      d.air = Math.max(d.air, 2);
    }
  },
};

/** the one push off the edge (only ever called from the ready phase with the jumper on their feet) */
function launch(d) {
  const P = G.player;
  d.phase = 'fall';
  d.air = 0;
  d.launches++;
  const sx = Math.sin(d.yaw);
  const sz = Math.cos(d.yaw);
  const k = d.J.clear || 3.5;
  P.teleport(d.J.x + sx * k, d.J.y + 0.6, d.J.z + sz * k, d.yaw);
  if (P.velocity) P.velocity.set(sx * 6, 3, sz * 6);
  const m = P.motion;
  if (m) {
    m.vx = sx * 6;
    m.vz = sz * 6;
    m.vy = 3;
  }
  if (G.cameraRig && G.cameraRig.snap && G.cameraRig.mode !== 'free') {
    const R = G.cameraRig;
    safe(() => {
      R.snap();
      R.yaw = d.yaw;
      R.pitch = 0.42;
    }, 'snap');
  }
  sfx('whoosh', { volume: 0.9 });
}

/** jump sites: radio tower / lighthouse tops (landmark 'jump' points) + cliff edges at viewpoints */
function findJumps() {
  const W = G.world;
  const out = [];
  if (!W || !W.pois) return out;
  const addTarget = (j, minR, maxR) => {
    let best = null;
    for (let a = 0; a < 16; a++) {
      const ang = (a / 16) * Math.PI * 2;
      for (let r = minR; r <= maxR; r += 15) {
        const x = j.x + Math.sin(ang) * r;
        const z = j.z + Math.cos(ang) * r;
        if (!dryFlat(x, z)) continue;
        const drop = j.y - groundY(x, z);
        if (drop < 55) continue;
        const sc = drop - Math.abs(r - (minR + maxR) / 2) * 0.3 - (G.roads && G.roads.isOnRoad && G.roads.isOnRoad(x, z) ? 25 : 0);
        if (!best || sc > best.sc) best = { x, z, sc };
      }
    }
    if (!best) return false;
    j.tx = best.x;
    j.tz = best.z;
    return true;
  };
  for (const p of W.pois) {
    if (p.type === 'radio_tower') {
      const yaw = Math.PI + (p.yaw || 0);
      // on the open corner of the top deck (clear of the mast and the equipment cabinet at the edge)
      const j = { poi: p, kind: 'tower', name: (p.name || '電波塔') + ' ベースジャンプ', x: p.x + Math.sin(yaw) * 2.45 + Math.cos(yaw) * 1.25, z: p.z + Math.cos(yaw) * 2.45 - Math.sin(yaw) * 1.25, y: groundY(p.x, p.z) + 120.3, out: yaw, clear: 4.2, side: 1 };
      if (addTarget(j, 70, 150)) out.push(j);
    }
  }
  for (const p of W.pois) {
    if (p.type !== 'viewpoint' && p.type !== 'observatory' && p.type !== 'lighthouse') continue;
    const h0 = groundY(p.x, p.z);
    let edge = null;
    for (let a = 0; a < 16 && !edge; a++) {
      const ang = (a / 16) * Math.PI * 2;
      const sx = Math.sin(ang);
      const sz = Math.cos(ang);
      for (let r = 6; r <= 70; r += 3) {
        const x = p.x + sx * r;
        const z = p.z + sz * r;
        if (W.isWater(x, z)) break;
        const h = groundY(x, z);
        const h2 = groundY(x + sx * 10, z + sz * 10);
        if (h - h2 > 9 && h > h0 - 12) {
          edge = { x: x - sx * 1.5, z: z - sz * 1.5, y: h, ang };
          break;
        }
      }
    }
    if (!edge) continue;
    const j = { poi: p, kind: 'cliff', name: (p.name || '展望台') + ' 崖ジャンプ', x: edge.x, z: edge.z, y: groundY(edge.x, edge.z), out: edge.ang, clear: 3.5 };
    if (addTarget(j, 80, 220) && farFromAll(out, j.x, j.z, 300)) out.push(j);
  }
  return out.slice(0, 7);
}

// ---- treasure diving --------------------------------------------------------------------------------------------
let chestGeo = null;
function chestMesh() {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x6b3f22, roughness: 0.85 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xffc23f, roughness: 0.35, metalness: 0.8, emissive: 0x3a2400 });
  if (!chestGeo) chestGeo = { box: new THREE.BoxGeometry(1.1, 0.6, 0.7), lid: new THREE.CylinderGeometry(0.35, 0.35, 1.1, 10, 1, false, 0, Math.PI), band: new THREE.BoxGeometry(0.08, 0.68, 0.74) };
  const box = new THREE.Mesh(chestGeo.box, wood);
  box.position.y = 0.3;
  const lid = new THREE.Mesh(chestGeo.lid, wood);
  lid.rotation.z = Math.PI / 2;
  lid.position.y = 0.6;
  const b1 = new THREE.Mesh(chestGeo.band, gold);
  b1.position.set(-0.35, 0.32, 0);
  const b2 = b1.clone();
  b2.position.x = 0.35;
  g.add(box, lid, b1, b2);
  const glow = makeGlow(GOLD, 3.2, 0.55);
  glow.position.y = 0.8;
  g.add(glow);
  g.userData.dispose = () => {
    wood.dispose();
    gold.dispose();
    if (glow.userData.dispose) glow.userData.dispose();
  };
  return g;
}

function findDiveSites() {
  const W = G.world;
  const out = [];
  if (!W || !W.pois) return out;
  const coastal = W.pois.filter((p) => p.type === 'pier' || p.type === 'marina' || p.type === 'boat_dock' || p.type === 'lighthouse');
  for (const p of coastal) {
    for (let a = 0; a < 12; a++) {
      const ang = (a / 12) * Math.PI * 2 + 0.3;
      let site = null;
      for (let r = 80; r <= 260; r += 30) {
        const x = p.x + Math.sin(ang) * r;
        const z = p.z + Math.cos(ang) * r;
        const lvl = W.waterLevelAt(x, z);
        if (!W.isWater(x, z) || !Number.isFinite(lvl)) continue;
        const depth = lvl - W.heightAt(x, z);
        if (depth >= 5 && depth <= 22) {
          site = { x, z, lvl, depth, poi: p };
          break;
        }
      }
      if (site && farFromAll(out, site.x, site.z, 450)) {
        out.push(site);
        break;
      }
    }
    if (out.length >= 5) break;
  }
  return out;
}

const dive = {
  start(s) {
    const site = s.def.site;
    const W = G.world;
    const chests = [];
    for (let i = 0; i < 3; i++) {
      let p = null;
      for (let k = 0; k < 12 && !p; k++) {
        const a = Math.random() * Math.PI * 2;
        const r = 8 + Math.random() * 22;
        const x = site.x + Math.sin(a) * r;
        const z = site.z + Math.cos(a) * r;
        if (W.isWater(x, z) && W.waterLevelAt(x, z) - W.heightAt(x, z) > 2.5) p = { x, z };
      }
      if (!p) p = { x: site.x + i * 6, z: site.z };
      const lvl = W.waterLevelAt(p.x, p.z);
      const fy = W.heightAt(p.x, p.z);
      const g = s.add(chestMesh());
      g.position.set(p.x, fy, p.z);
      g.rotation.y = Math.random() * 6.28;
      const c = { i, x: p.x, z: p.z, y: fy, lvl: Number.isFinite(lvl) ? lvl : 0, g, got: false, value: Math.round((reward(0.7, 0.2) * (0.6 + Math.random()) * (site.bonus ? 2 : 1)) / 100) * 100, rare: Math.random() < 0.15 };
      c.em = s.emitter('bubbles', { pos: { x: p.x, y: fy + 0.8, z: p.z }, rate: 5, scale: 1.2 });
      const ent = {
        type: 'marker', name: '沈没した宝箱', pos: new THREE.Vector3(p.x, c.lvl - 0.6, p.z), radius: 2.5, alive: true, dynamic: false,
        getInteractions: () => (c.got ? [] : [{ id: 'act_chest', label: '宝箱を引き上げる', icon: 'chest', priority: 7, range: 4.5, action: () => grab(s, c) }]),
      };
      c.ent = s.entity(ent);
      c.mid = s.marker({ id: 'act_chest_' + i, pos: { x: p.x, y: c.lvl + 0.6, z: p.z }, icon: 'chest', color: GOLD, label: '', beam: false, distance: true });
      chests.push(c);
    }
    s.data = {
      chests, got: 0, t: 0, limit: 240, money: 0, rare: 0,
      state: () => ({ got: s.data.got, total: chests.length, t: s.data.t }),
    };
    splash('トレジャーダイビング', site.bonus ? '噂の沈没船! 宝箱の価値は倍' : '沈んだ宝箱を 3 つ引き上げろ', GOLD);
    site.bonus = false;
    return true;
  },
  update(s, dt) {
    const d = s.data;
    const P = G.player;
    d.t += dt;
    // from a boat: slow down over a chest to hook it
    const v = P.vehicle;
    if (v && v.def && v.def.class === 'boat' && Math.abs(v.speed || 0) < 4) {
      for (const c of d.chests) if (!c.got && Math.hypot(v.pos.x - c.x, v.pos.z - c.z) < 5.5) grab(s, c);
    }
    for (const c of d.chests) {
      if (c.got) continue;
      c.g.children[4].material.opacity = 0.4 + Math.sin(d.t * 3 + c.i) * 0.2;
    }
    panel.set({ title: 'トレジャーダイビング', icon: 'chest', rows: [['宝箱', d.got + ' / ' + d.chests.length], ['残り', fmtMs(Math.max(0, d.limit - d.t))]], bar: d.got / d.chests.length });
    if (d.got >= d.chests.length) return { ok: true, t: d.t };
    if (d.t > d.limit) return { ok: false, reason: '時間切れ' };
    return undefined;
  },
  end(s, res) {
    panel.hide();
    const d = s.data;
    if (!res || res.failed || !d || !d.chests) return;
    const medal = res.ok ? medalOf(res.t, [70, 120, 240], true) : 0;
    if (res.ok) G.activities.setRecord(s.def.id, Math.round(res.t), medal, { lower: true });
    finishCard('TREASURE', res.ok ? 'お宝回収!' : '時間切れ', medal, [['宝箱', d.got + ' / ' + d.chests.length], ['合計', yen(d.money)]], 0);
  },
  bot(s) {
    const d = s.data;
    if (!d || !d.chests) return;
    const c = d.chests.find((x) => !x.got);
    if (c) grab(s, c);
  },
};

function grab(s, c) {
  const d = s.data;
  if (c.got) return;
  c.got = true;
  d.got++;
  S.chests++;
  c.g.visible = false;
  if (c.em && c.em.stop) safe(() => c.em.stop(), 'em');
  s.unmark(c.mid);
  const money = pay(c.value, 'treasure');
  d.money += money;
  particles('splash', { x: c.x, y: c.lvl, z: c.z }, { count: 14 });
  sfx('cash', { volume: 0.8 });
  if (c.rare && G.inventory && G.inventory.give) {
    safe(() => G.inventory.give('old_coin', 1), 'coin');
    toast('古銭を見つけた! 質屋で高く売れる', 'good', 'chest');
  } else toast('宝箱 +' + yen(money), 'money', 'chest');
  if (G.stats && G.stats.inc) safe(() => G.stats.inc('treasureChests', 1), 'stat');
}

// ---- bounty hunting --------------------------------------------------------------------------------------------
const bounty = {
  canStart() {
    if (G.police && G.police.level > 1) return '手配中は受けられない';
    return null;
  },
  start(s, opts) {
    const P = G.player;
    const W = G.world;
    const cand = W.pois.filter((p) => (p.type === 'parking' || p.type === 'gas_station' || p.type === 'bar' || p.type === 'farm' || p.type === 'pawn_shop') && !W.isWater(p.x, p.z));
    let poi = null;
    const want = opts && opts.near ? [60, 160] : [350, 900];
    for (let i = 0; i < 40 && !poi; i++) {
      const p = pick(cand);
      const dd = Math.hypot(p.x - P.pos.x, p.z - P.pos.z);
      if (dd >= want[0] && dd <= want[1]) poi = p;
    }
    if (!poi) poi = cand.reduce((b, p) => (!b || Math.abs(Math.hypot(p.x - P.pos.x, p.z - P.pos.z) - 500) < Math.abs(Math.hypot(b.x - P.pos.x, b.z - P.pos.z) - 500) ? p : b), null);
    if (!poi) return false;
    const name = pick(OUTLAWS);
    const tier = 1 + Math.floor(Math.random() * 3);
    const off = aroundPoint(poi.x, poi.z, 20, 40) || { x: poi.x, z: poi.z };
    s.data = {
      name, tier, poi, x: off.x, z: off.z, phase: 'search', t: 0, target: null, guards: [], prize: Math.round(reward(4, 0.5 + tier * 0.2) * (0.8 + tier * 0.35) / 100) * 100,
      state: () => ({ phase: s.data.phase, name, d: Math.round(Math.hypot(P.pos.x - s.data.x, P.pos.z - s.data.z)), hp: s.data.target ? s.data.target.health : null }),
    };
    const fuzz = aroundPoint(off.x, off.z, 10, 45) || off;
    s.dest({ x: fuzz.x, y: groundY(fuzz.x, fuzz.z), z: fuzz.z }, { label: '潜伏先', color: CORAL });
    s.data.blip = s.blip({ id: 'act_bounty', pos: { x: fuzz.x, y: 0, z: fuzz.z }, icon: 'skull', color: CORAL, label: '賞金首 ' + name, radius: 70 });
    if (G.ui && G.ui.objective) safe(() => G.ui.objective('賞金首 ' + name + ' を捕まえろ(生け捕りでボーナス)'), 'obj');
    s.defer(() => G.ui && G.ui.objective && safe(() => G.ui.objective(null), 'objClear'));
    splash('賞金首', name + ' ・ 懸賞金 ' + yen(s.data.prize), CORAL);
    return true;
  },
  update(s, dt) {
    const d = s.data;
    const P = G.player;
    d.t += dt;
    const dist = Math.hypot(P.pos.x - d.x, P.pos.z - d.z);
    if (d.phase === 'search' && dist < 170) spawnOutlaw(s, d);
    const T = d.target;
    if (T) {
      d.x = T.pos.x;
      d.z = T.pos.z;
      const td = Math.hypot(P.pos.x - T.pos.x, P.pos.z - T.pos.z);
      if (d.phase === 'hide' && (td < 32 || T.health < T.maxHealth)) {
        d.phase = 'fight';
        if (d.blip) s.unblip(d.blip);
        s.dest(null);
        if (T.say) safe(() => T.say('見つかったか!', { force: true }), 'say');
        if (Math.random() < 0.5 && T.flee) safe(() => T.flee(P, 40), 'flee');
        else if (T.attack) safe(() => T.attack(P), 'attack');
        for (const g of d.guards) if (g.alive !== false && g.attack) safe(() => g.attack(P), 'gattack');
        s.marker({ id: 'act_outlaw', follow: T, pos: T.pos, icon: 'skull', color: CORAL, label: d.name, beam: false, distance: true, offsetY: 2.3 });
      }
      if (T.alive === false || T.state === 'dead') return { ok: true, alive: false };
      if (d.phase === 'fight' && T.health <= T.maxHealth * 0.35) {
        d.phase = 'down';
        if (T.setBehavior) safe(() => T.setBehavior('cower'), 'cower');
        if (T.cower) safe(() => T.cower(999), 'cower2');
        toast('近づいて確保しろ!', 'info', 'skull');
      }
      if (d.phase === 'down' && td < 3.2 && !P.vehicle) return { ok: true, alive: true };
      if (td > 450) return { ok: false, reason: '逃げられた' };
    }
    panel.set({ title: '賞金首 ' + d.name, icon: 'skull', rows: [['懸賞金', yen(d.prize)], [d.phase === 'search' ? '潜伏先まで' : '距離', fmtDist(T ? Math.hypot(P.pos.x - T.pos.x, P.pos.z - T.pos.z) : dist)]], bar: T ? Math.max(0, T.health / T.maxHealth) : null });
    if (d.t > 420) return { ok: false, reason: '時間切れ' };
    return undefined;
  },
  end(s, res) {
    panel.hide();
    const d = s.data;
    if (!res || res.failed || !d || !d.name) return;
    if (!res.ok) {
      finishCard('BOUNTY', d.name + ' 取り逃がし', 0, [['理由', res.reason || '']], 0);
      return;
    }
    const money = pay(d.prize * (res.alive ? 1 : 0.6), 'bounty');
    S.bounties++;
    S.outlaws[d.name] = res.alive ? 2 : 1;
    if (res.alive && d.target && G.npcs) safe(() => G.npcs.despawn(d.target), 'despawnT');
    finishCard('BOUNTY', res.alive ? d.name + ' を確保!' : d.name + ' 死亡確認', res.alive ? 3 : 1, [['状態', res.alive ? '生け捕り' : '死亡'], ['懸賞金', yen(d.prize)]], money);
    G.activities.setRecord('bounty', S.bounties, 0, {});
    news('bounty', '手配中の「' + d.name + '」が' + (res.alive ? '身柄を確保された' : '倒された') + '。賞金稼ぎの仕業か', 'crime');
  },
  bot(s) {
    const d = s.data;
    if (!d) return;
    const P = G.player;
    if (!d.target) {
      if (G.debug && G.debug.teleport) G.debug.teleport(d.x + 12, d.z + 12);
      spawnOutlaw(s, d);
      return;
    }
    const T = d.target;
    if (d.phase === 'hide') T.health = T.maxHealth - 1;
    else if (d.phase === 'fight') T.health = Math.min(T.health, T.maxHealth * 0.3);
    else if (d.phase === 'down' && P.teleport) P.teleport(T.pos.x + 1.5, NaN, T.pos.z, 0);
  },
};

function spawnOutlaw(s, d) {
  if (d.target) return;
  const T = s.npc({ pos: { x: d.x, y: NaN, z: d.z }, archetype: 'gang', faction: 'gang_a', behavior: 'idle', weapon: 'pistol', health: 120 + d.tier * 40, name: d.name });
  if (!T) return;
  T.displayName = d.name;
  d.target = T;
  d.phase = 'hide';
  for (let i = 0; i < 1 + d.tier; i++) {
    const p = aroundPoint(d.x, d.z, 3, 7) || { x: d.x + 3, z: d.z };
    const g = s.npc({ pos: { x: p.x, y: NaN, z: p.z }, archetype: 'gang', faction: 'gang_a', behavior: 'idle', weapon: i % 2 ? 'pistol' : 'bat', health: 70 });
    if (g) d.guards.push(g);
  }
}

// ---- hitchhikers (ambient offer → activity) ------------------------------------------------------------------------
const RURAL = { fishing: 1, onsen: 1, desert: 1, village: 1, mountain: 1, forest: 1, lake: 1, canyon: 1, farmland: 1, wetland: 1, coast: 1, rural: 1, resort: 1 };
const H = { cool: 90, check: 0, npc: null, v: null, t: 0, marker: null };

function hitchAmbient(sys, dt) {
  const P = G.player;
  if (H.npc) {
    H.t += dt;
    const n = H.npc;
    const v = P.vehicle;
    const dd = Math.hypot(P.pos.x - n.pos.x, P.pos.z - n.pos.z);
    if (n.alive === false || dd > 260 || H.t > 120 || sys.active) {
      dropHitch(true);
      return;
    }
    if (v && dd < 9 && Math.abs(v.speed || 0) < 2.5 && seatFree(v) >= 0) {
      const nn = n;
      dropHitch(false);
      sys.start('hitch', { npc: nn, vehicle: v });
    }
    return;
  }
  H.cool -= dt;
  H.check -= dt;
  if (H.cool > 0 || H.check > 0) return;
  H.check = 15;
  if (sys.active || (G.missions && G.missions.active) || (G.police && G.police.level > 0)) return;
  const v = P.vehicle;
  if (!v || !v.def || (v.def.class !== 'car' && v.def.class !== 'truck') || seatFree(v) < 0 || Math.abs(v.speed || 0) < 8) return;
  const dist = districtAt(P.pos.x, P.pos.z);
  if (!dist || !RURAL[dist.type]) return;
  if (Math.random() > 0.45) return;
  spawnHitch(v);
}

function seatFree(v) {
  const seats = v.seats || [];
  for (let i = 1; i < seats.length; i++) if (!seats[i].occupant) return i;
  return -1;
}

function spawnHitch(v) {
  const R = G.roads;
  const yaw = Math.atan2(v.velocity ? v.velocity.x : Math.sin(v.yaw), v.velocity ? v.velocity.z : Math.cos(v.yaw));
  const ax = v.pos.x + Math.sin(yaw) * 140;
  const az = v.pos.z + Math.cos(yaw) * 140;
  const q = R && R.nearestLane ? safe(() => R.nearestLane(ax, az, 40), 'lane') : null;
  if (!q) return false;
  const lx = Math.cos(yaw);
  const lz = -Math.sin(yaw);
  const x = q.x + lx * 3.6;
  const z = q.z + lz * 3.6;
  if (G.world.isWater(x, z)) return false;
  const n = G.npcs && G.npcs.spawn ? safe(() => G.npcs.spawn({ pos: { x, y: NaN, z }, yaw: yaw + Math.PI, archetype: Math.random() < 0.5 ? 'hiker' : 'student', behavior: 'scripted', persistent: true }), 'spawnHitch') : null;
  if (!n) return false;
  H.npc = n;
  H.t = 0;
  H.cool = 240;
  if (n.character && n.character.setUpper) safe(() => n.character.setUpper('wave'), 'wave');
  H.marker = G.ui && G.ui.marker ? safe(() => G.ui.marker.add({ id: 'act_hitch', follow: n, pos: n.pos, icon: 'thumb', color: CYAN, label: 'ヒッチハイカー', beam: false, distance: true, offsetY: 2.2 }), 'hm') : null;
  toast('道ばたでヒッチハイカーが手を振っている', 'info', 'thumb', '近くで止まると乗せられる');
  return true;
}

function dropHitch(despawn) {
  if (H.marker && G.ui && G.ui.marker) safe(() => G.ui.marker.remove(H.marker), 'hmr');
  H.marker = null;
  const n = H.npc;
  H.npc = null;
  if (n && n.character && n.character.setUpper) safe(() => n.character.setUpper(null), 'unwave');
  if (n && despawn && G.npcs) safe(() => G.npcs.despawn(n), 'despawnHitch');
}

const hitch = {
  start(s, opts) {
    const P = G.player;
    const v = (opts && opts.vehicle) || P.vehicle;
    let n = opts && opts.npc;
    if (!v) return false;
    const seat = seatFree(v);
    if (seat < 0) return false;
    if (!n) {
      const q = { x: v.pos.x + 3, z: v.pos.z + 3 };
      n = G.npcs && G.npcs.spawn ? safe(() => G.npcs.spawn({ pos: { x: q.x, y: NaN, z: q.z }, archetype: 'hiker', behavior: 'scripted', persistent: true }), 'spawn') : null;
      if (!n) return false;
    }
    s.adoptNpc(n);
    if (n.enterVehicle) safe(() => n.enterVehicle(v, seat, { walk: true }), 'enter');
    if (n.say) safe(() => n.say(pick(HITCH_LINES), { force: true, duration: 3 }), 'say');
    const W = G.world;
    const cand = W.pois.filter((p) => p.type === 'bus_stop' || p.type === 'train_station' || p.type === 'hotel' || p.type === 'onsen' || p.type === 'convenience_store' || p.type === 'shrine');
    let dest = null;
    for (let i = 0; i < 50 && !dest; i++) {
      const p = pick(cand);
      const dd = Math.hypot(p.x - v.pos.x, p.z - v.pos.z);
      if (dd > 500 && dd < 1800) dest = p;
    }
    if (!dest) dest = cand[0];
    const len = Math.hypot(dest.x - v.pos.x, dest.z - v.pos.z);
    s.dest({ x: dest.x, y: groundY(dest.x, dest.z), z: dest.z }, { label: dest.name || '目的地', color: CYAN });
    s.data = {
      n, v, dest, len, t: 0, weird: Math.random() < 0.2, fare: Math.round(reward(Math.max(1, len / 600), 0.05) / 100) * 100, arrived: false,
      state: () => ({ dist: Math.round(Math.hypot(G.player.pos.x - dest.x, G.player.pos.z - dest.z)), t: s.data.t }),
    };
    if (G.ui && G.ui.objective) safe(() => G.ui.objective('ヒッチハイカーを「' + (dest.name || '目的地') + '」まで送る'), 'obj');
    s.defer(() => G.ui && G.ui.objective && safe(() => G.ui.objective(null), 'objClear'));
    return true;
  },
  update(s, dt) {
    const d = s.data;
    const P = G.player;
    d.t += dt;
    if (d.n.alive === false) return { ok: false, reason: '乗客が…' };
    if (P.vehicle !== d.v) {
      if (d.t > 4) return { ok: false, reason: '車を降りた' };
      return undefined;
    }
    if (d.v.wrecked) return { ok: false, reason: '車が壊れた' };
    const dist = Math.hypot(P.pos.x - d.dest.x, P.pos.z - d.dest.z);
    panel.set({ title: 'ヒッチハイカー', icon: 'thumb', rows: [['目的地まで', fmtDist(dist)], ['運賃', yen(d.fare)]], bar: null });
    if (d.t > 25 && d.t % 30 < dt && d.n.say) safe(() => d.n.say(pick(['いい車だね', 'この辺は景色がきれいだ', 'ラジオ変えてもいい?', '運転うまいね!']), { duration: 3 }), 'chat');
    if (dist < 16 && Math.abs(d.v.speed || 0) < 3) return { ok: true, t: d.t };
    if (d.t > Math.max(240, d.len / 6)) return { ok: false, reason: '遅すぎて降りてしまった' };
    return undefined;
  },
  end(s, res) {
    panel.hide();
    const d = s.data;
    if (!d || !d.n) return;
    s.releaseNpc(d.n);
    const n = d.n;
    if (n.alive !== false && n.vehicle && n.exitVehicle) safe(() => n.exitVehicle({}), 'exit');
    n.persistent = false;
    if (n.setBehavior) safe(() => n.setBehavior('wander'), 'wander');
    if (!res || res.failed) return;
    if (!res.ok) {
      toast('ヒッチハイク失敗: ' + (res.reason || ''), 'bad', 'thumb');
      return;
    }
    const fast = res.t < d.len / 14;
    const tip = fast ? Math.round(d.fare * 0.3 / 100) * 100 : 0;
    pay(d.fare + tip, 'hitch');
    S.hitch++;
    toast('ありがとう! ' + yen(d.fare) + (tip ? '(チップ ' + yen(tip) + ')' : ''), 'money', 'thumb');
    if (d.weird) {
      const line = pick(WEIRD_LINES);
      if (n.say) safe(() => n.say(line, { force: true, duration: 5 }), 'say');
      const ev = line.indexOf('宝') >= 0 || line.indexOf('箱') >= 0 ? 'treasure_rumour' : line.indexOf('光') >= 0 ? 'ufo' : null;
      if (ev && G.worldEvents && G.worldEvents.rumour) safe(() => G.worldEvents.rumour(ev), 'rumour');
    }
  },
  bot(s) {
    const d = s.data;
    if (!d || !d.v) return;
    if (d.v.setTransform) safe(() => d.v.setTransform(d.dest.x + 4, groundY(d.dest.x + 4, d.dest.z) + 0.6, d.dest.z, d.v.yaw || 0), 'tp');
    if (d.v.velocity) d.v.velocity.set(0, 0, 0);
  },
};

// ---- photo safari (passive) ----------------------------------------------------------------------------------------
function onPhoto(e) {
  const subs = (e && e.subjects) || [];
  let added = 0;
  for (const sb of subs) {
    const ent = sb.entity;
    const kind = sb.kind || (ent && ent.kind);
    if (!kind || (sb.type !== 'animal' && !(ent && ent.type === 'animal'))) continue;
    const row = SAFARI.find((r) => r[0] === kind);
    if (!row || S.safari[kind]) continue;
    if (Number.isFinite(sb.coverage) && sb.coverage < 0.004) continue;
    S.safari[kind] = (G.time && G.time.day) || 1;
    added++;
    const n = Object.keys(S.safari).length;
    const money = pay(reward(0.4, 0), 'safari');
    toast('フォトサファリ: ' + row[1] + ' を撮影 (' + n + '/' + SAFARI.length + ')', 'good', 'camera', '+' + yen(money));
    if (n === SAFARI.length) {
      const big = pay(reward(8, 0.2), 'safari_complete');
      if (G.ui && G.ui.banner) safe(() => G.ui.banner('コンプリート!', '全ての動物を撮影した +' + yen(big), { style: 'pass', kicker: 'フォトサファリ', duration: 4 }), 'banner');
      news('safari', '無限の動物を撮り尽くした写真家が話題に。「次は空を撮りたい」', 'gossip');
    }
  }
  if (added) G.events.emit('activity:safari', { count: Object.keys(S.safari).length, total: SAFARI.length });
}

// ---- part ----------------------------------------------------------------------------------------------------------
const sites = { jumps: [], dives: [], rampage: [] };

export const minis = {
  name: 'minis',
  S,
  sites,
  safariList: SAFARI,

  start(sys) {
    const W = G.world;
    if (!W || !W.pois) return;
    if (G.inventory && G.inventory.registerItem) safe(() => G.inventory.registerItem({ id: 'old_coin', name: '古銭', icon: 'chest', stack: 20, price: 0, sell: 12000, category: 'collect', desc: '海の底で見つけた古い金貨。質屋で高く売れる。' }), 'item');
    if (G.news && G.news.addKind) {
      G.news.addKind('rampage', 'crime', ['{district}で大暴れ、目撃者「まるで嵐のようだった」']);
      G.news.addKind('bounty', 'crime', ['手配犯が賞金稼ぎに捕まる']);
      G.news.addKind('safari', 'gossip', ['動物写真がSNSで話題に']);
    }
    // rampage sites: spread over rough districts
    const rough = { industrial: 1, port: 1, entertainment: 1, desert: 1, canyon: 1, oldtown: 1, downtown: 1 };
    const kinds = ['gang', 'wreck', 'blade'];
    const rs = [];
    for (const p of W.pois) {
      if (p.type !== 'parking' && p.type !== 'gas_station' && p.type !== 'pawn_shop') continue;
      const dd = districtAt(p.x, p.z);
      if (!dd || !rough[dd.type] || W.isWater(p.x, p.z) || !farFromAll(rs, p.x, p.z, 700)) continue;
      rs.push({ x: p.x, z: p.z, y: groundY(p.x, p.z), d: dd });
      if (rs.length >= 6) break;
    }
    rs.forEach((r, i) => {
      const kind = kinds[i % 3];
      const K = RAMPAGE_KINDS[kind];
      sites.rampage.push(r);
      sys.register(Object.assign({ id: 'rmp_' + (i + 1), kind, name: '暴れ放題「' + K.name + '」', cat: 'mini', icon: 'skull', color: CORAL, typeLabel: '暴れ放題', desc: K.desc + '(' + K.time + '秒 ・ 目標 ' + K.goal + ')', spot: { x: r.x, y: r.y, z: r.z, yaw: 0, radius: 2.5, label: '暴れ放題を始める', show: 70, vehicleOk: false } }, rampage));
    });
    // base jumps
    const js = findJumps();
    js.forEach((j, i) => {
      sites.jumps.push(j);
      const yaw = Math.atan2(j.tx - j.x, j.tz - j.z);
      sys.register(Object.assign({ id: 'bj_' + (i + 1), jump: j, name: j.name, cat: 'mini', icon: 'skydive', color: CYAN, typeLabel: 'ベースジャンプ', desc: '高さ ' + Math.round(j.y - groundY(j.tx, j.tz)) + 'm から的を狙って着地', spot: { x: j.x, y: j.y, z: j.z, yaw, radius: 2.5, label: 'ベースジャンプ', show: 60, vehicleOk: false } }, basejump));
    });
    // treasure diving
    const ds = findDiveSites();
    ds.forEach((d, i) => {
      sites.dives.push(d);
      sys.register(Object.assign({ id: 'dive_' + (i + 1), site: d, name: 'トレジャーダイビング ' + (i + 1), cat: 'mini', icon: 'dive', color: GOLD, typeLabel: 'ダイビング', desc: '沖の海底に沈んだ宝箱を引き上げる(ボートからも可)', spot: { x: d.x, y: d.lvl, z: d.z, yaw: 0, radius: 6, label: '宝探しを始める', show: 120, vehicleOk: true } }, dive));
    });
    sys.register(Object.assign({ id: 'bounty', name: '賞金首ハント', cat: 'mini', icon: 'skull', color: CORAL, typeLabel: '賞金首', desc: '手配犯を探し出して捕まえる。生け捕りなら満額' }, bounty));
    sys.register(Object.assign({ id: 'hitch', name: 'ヒッチハイカー', cat: 'mini', icon: 'thumb', color: CYAN, appHidden: true, typeLabel: '送迎', desc: '田舎道で手を振る人を目的地まで送る' }, hitch));
    G.events.on('photo:shot', (e) => safe(() => onPhoto(e), 'safari'));
  },

  tick(sys, dt) {
    hitchAmbient(sys, dt);
  },

  spawnHitchhiker() {
    const v = G.player && G.player.vehicle;
    if (!v) return false;
    H.cool = 0;
    return spawnHitch(v);
  },
  hitchState() {
    return { npc: !!H.npc, cool: H.cool };
  },

  appItems() {
    const n = Object.keys(S.safari).length;
    return [{ id: 'm_safari', icon: 'camera', iconColor: CYAN, label: 'フォトサファリ', sub: 'カメラで動物を撮影 ・ ' + n + '/' + SAFARI.length, value: n === SAFARI.length ? '完了' : '' }];
  },

  collectItems() {
    const n = Object.keys(S.safari).length;
    const miss = SAFARI.filter((r) => !S.safari[r[0]]).slice(0, 3).map((r) => r[1] + '(' + r[2] + ')').join('、');
    return [
      { id: 'c_safari', icon: 'camera', iconColor: CYAN, label: 'フォトサファリ図鑑', sub: n === SAFARI.length ? 'コンプリート!' : '未撮影: ' + miss, value: n + '/' + SAFARI.length },
      { id: 'c_chest', icon: 'chest', iconColor: GOLD, label: '引き上げた宝箱', sub: '沖のダイビングスポットで', value: S.chests + ' 個' },
    ];
  },

  recordItems() {
    return [
      { id: 'r_bounty', icon: 'skull', iconColor: CORAL, label: '捕まえた賞金首', value: S.bounties + ' 人' },
      { id: 'r_hitch', icon: 'thumb', iconColor: CYAN, label: '送ったヒッチハイカー', value: S.hitch + ' 人' },
      { id: 'r_rmp', icon: 'skull', iconColor: CORAL, label: '暴れ放題', value: S.rampages + ' 回' },
    ];
  },

  state() {
    return { safari: Object.keys(S.safari).length, chests: S.chests, bounties: S.bounties, hitch: S.hitch, rampages: S.rampages, jumps: sites.jumps.length, dives: sites.dives.length, rampageSites: sites.rampage.length, hitchhiker: !!H.npc };
  },

  save() {
    return { safari: Object.assign({}, S.safari), chests: S.chests, bounties: S.bounties, hitch: S.hitch, rampages: S.rampages, outlaws: Object.assign({}, S.outlaws) };
  },
  load(d) {
    if (!d || typeof d !== 'object') return;
    S.safari = d.safari && typeof d.safari === 'object' ? Object.assign({}, d.safari) : {};
    S.chests = d.chests | 0;
    S.bounties = d.bounties | 0;
    S.hitch = d.hitch | 0;
    S.rampages = d.rampages | 0;
    S.outlaws = d.outlaws && typeof d.outlaws === 'object' ? Object.assign({}, d.outlaws) : {};
  },
  reset() {
    S.safari = {};
    S.chests = S.bounties = S.hitch = S.rampages = 0;
    S.outlaws = {};
    dropHitch(true);
    H.cool = 90;
  },
};
