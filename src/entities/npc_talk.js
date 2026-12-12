// MUGEN CITY — pedestrian interactions (§12): 話しかける (small talk dialog: compliment / provoke /
// ask directions → waypoint / bye), 雇う (hire a bodyguard), 押す, カツアゲ (rob at gunpoint),
// お金を渡す, 通報をやめさせる (stop a witness call), follower orders (待て / ついて来い / 解雇).

import { G, reportError } from '../core/game.js';
import { C, S, T, rnd, chance, playerWeaponType } from './npc_shared.js';
import { setAct, resume, startFight, hireFollower, dismissFollower, spawnCash, cancelCall, queueStimulus } from './npc_brain.js';
import { pickLine } from './npc_lines.js';
import { greetCategory, reputation, orderTarget } from './npc_social.js';

const HIRE_PRICE = { gang: 3000, guard: 2500, worker: 1500, office: 1200, nightlife: 900, drunk: 300, student: 600, elderly: 400, tourist: 900, hiker: 900, jogger: 800, beach: 700, farmer: 700, rich: 8000, civilian: 900 };
const GIFT = 1000;

const DESTINATIONS = [
  { type: 'convenience_store', label: 'コンビニ', icon: 'store' },
  { type: 'hospital', label: '病院', icon: 'hospital' },
  { type: 'police_station', label: '警察署', icon: 'police' },
  { type: 'gun_shop', label: 'ガンショップ', icon: 'w_pistol' },
  { type: 'clothing_shop', label: '服屋', icon: 'shirt' },
  { type: 'gas_station', label: 'ガソリンスタンド', icon: 'fuel' },
  { type: 'train_station', label: '駅', icon: 'train' },
  { type: 'safehouse', label: '隠れ家', icon: 'safehouse' },
];

function fmtYen(n) {
  return '¥' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** hire price of an NPC (¥) */
export function hirePrice(n) {
  const base = HIRE_PRICE[n.archetype] || HIRE_PRICE.civilian;
  // heroes get a discount, the feared pay extra
  const r = n && n.pos ? reputation(n.pos) : 0;
  return Math.round((base * (1 - 0.35 * r)) / 100) * 100;
}

function faceEachOther(n) {
  const P = G.player;
  if (!P || !P.pos) return;
  n.lookAt(P, 4);
  n.yaw = Math.atan2(P.pos.x - n.pos.x, P.pos.z - n.pos.z);
}

function busyStop(n, seconds) {
  if (n.prio >= 4) return;
  const p = setAct(n, 'stand', 2, seconds);
  p.kind = 'chat';
  p.target = G.player;
}

// ---- actions ---------------------------------------------------------------------------------------

async function talk(n) {
  faceEachOther(n);
  busyStop(n, 30);
  const greetCat = greetCategory(n);
  const text = pickLine(greetCat, n) || pickLine('greet', n) || 'こんにちは';
  if (!G.ui || typeof G.ui.dialog !== 'function') {
    n.say(text, { force: true });
    resume(n);
    return;
  }
  const mood = greetCat === 'scared' || greetCat === 'angry' ? greetCat : greetCat === 'greet:wary' ? 'scared' : greetCat === 'greet:hero' ? 'cheer' : 'hey';
  if (G.audio) G.audio.play('voice_' + n.gender + '_' + mood, { pos: n.pos, volume: 0.7, pitch: n.voicePitch });
  let idx = -1;
  try {
    idx = await G.ui.dialog({
      title: n.name,
      speaker: n.name,
      text,
      portrait: n.name.slice(0, 1),
      color: n.faction === 'police' ? '#2DE2E6' : n.archetype === 'gang' ? '#FF3D71' : '#FFD23F',
      choices: [
        { label: '褒める', icon: 'heart' },
        { label: '挑発する', icon: 'bolt' },
        { label: '道を聞く', icon: 'route' },
        { label: 'じゃあね', icon: 'close' },
      ],
    });
  } catch (err) {
    reportError(err, 'npcs', 'dialog');
  }
  if (!n.alive) return;
  switch (idx) {
    case 0:
      compliment(n);
      break;
    case 1:
      provoke(n);
      break;
    case 2:
      await directions(n);
      break;
    default:
      n.say('bye', { force: true });
      if (n.act === 'stand' && n.actP.kind === 'chat') resume(n);
  }
}

function compliment(n) {
  n.mem.like = Math.min(1, n.mem.like + 0.35);
  n.mem.anger = Math.max(0, n.mem.anger - 0.3);
  n.mood = 'happy';
  n.say('compliment', { force: true });
  n.character.playOneShot(chance(0.5) ? 'wave' : 'cheer');
  if (n.character.setExpression) n.character.setExpression('smile', 3);
  // the rich are generous now and then
  if ((n.archetype === 'rich' && chance(0.5)) || chance(0.06)) {
    const amt = n.archetype === 'rich' ? 2000 : 300;
    setTimeoutGame(n, 1.2, () => {
      spawnCash(G.player ? G.player.pos : n.pos, amt);
      n.say('お小遣いあげる', { force: true });
    });
  }
  const p = setAct(n, 'stand', 2, 2.5);
  p.kind = 'chat';
  p.target = G.player;
}

function provoke(n) {
  const t = n.traits;
  n.mem.anger = Math.min(1, n.mem.anger + 0.5);
  if (n.archetype === 'gang' || n.faction === 'gang_a' || n.faction === 'gang_b' || t.aggr > 0.55) {
    startFight(n, G.player, 'provoke');
    if (n.group) for (const o of n.group) if (o !== n && o.alive && o.archetype === 'gang') startFight(o, G.player, false);
    return;
  }
  if (t.brave < 0.3) {
    n.say('provoke', { force: true });
    const p = setAct(n, 'flee', 5, rnd(4, 6));
    p.target = G.player;
    if (G.player) p.from.copy(G.player.pos);
    return;
  }
  n.say('provoke', { force: true });
  n.character.playOneShot('point');
  resume(n);
}

async function directions(n) {
  const P = G.player;
  const W = G.world;
  if (!P || !W || typeof W.nearestPoi !== 'function' || !G.ui || typeof G.ui.dialog !== 'function') {
    n.say('directions:unknown', { force: true });
    resume(n);
    return;
  }
  const opts = [];
  const pois = [];
  for (const d of DESTINATIONS) {
    let poi = null;
    try {
      poi = W.nearestPoi(P.pos.x, P.pos.z, d.type);
    } catch (_) {
      poi = null;
    }
    if (!poi) continue;
    const dist = Math.hypot(poi.x - P.pos.x, poi.z - P.pos.z);
    opts.push({ label: d.label, sub: poi.name ? poi.name + ' ・ ' + (dist > 1000 ? (dist / 1000).toFixed(1) + 'km' : Math.round(dist) + 'm') : undefined, icon: d.icon });
    pois.push(poi);
    if (opts.length >= 6) break;
  }
  opts.push({ label: 'やっぱりいい', icon: 'close' });
  let idx = -1;
  try {
    idx = await G.ui.dialog({ title: n.name, speaker: n.name, text: 'どこに行きたいの?', portrait: n.name.slice(0, 1), color: '#2DE2E6', choices: opts });
  } catch (err) {
    reportError(err, 'npcs', 'dialog');
  }
  if (!n.alive) return;
  const poi = pois[idx];
  if (!poi) {
    n.say('bye', { force: true });
    resume(n);
    return;
  }
  const knows = n.archetype !== 'tourist' || chance(0.4);
  if (!knows) {
    n.say('directions:unknown', { force: true });
    resume(n);
    return;
  }
  if (G.ui.minimap && G.ui.minimap.setWaypoint) G.ui.minimap.setWaypoint(poi.x, poi.z);
  n.say('directions', { force: true });
  T.v1.set(poi.x - n.pos.x, 0, poi.z - n.pos.z);
  if (T.v1.lengthSq() > 1e-4) {
    T.v1.normalize();
    n.yaw = Math.atan2(T.v1.x, T.v1.z);
  }
  n.character.playOneShot('point', { dir: T.v1 });
  if (G.ui.notify) G.ui.notify(poi.name ? poi.name + 'に目的地を設定しました' : '目的地を設定しました', { icon: 'route', type: 'info' });
  const p = setAct(n, 'stand', 2, 2.5);
  p.kind = 'look';
  p.a = n.yaw;
}

function hire(n) {
  if (n.faction === 'police') {
    n.say('勤務中なので…', { force: true });
    return;
  }
  if (S.followers.length >= C.MAX_FOLLOWERS) {
    n.say('hireFull', { force: true });
    return;
  }
  if (n.mem.fear > 0.6 || n.mem.anger > 0.6) {
    n.say(n.mem.fear > 0.6 ? 'scared' : 'angry', { force: true });
    return;
  }
  if (reputation(n.pos) < -0.6 && n.archetype !== 'gang') {
    n.say('あなたとは関わりたくない…', { force: true });
    return;
  }
  const price = hirePrice(n);
  const E = G.economy;
  if (!E || !E.spend || !E.spend(price, 'hire')) {
    n.say('hireBroke', { force: true });
    if (G.ui && G.ui.notify) G.ui.notify('お金が足りません(' + fmtYen(price) + ')', { icon: 'wallet', type: 'bad' });
    return;
  }
  if (!hireFollower(n)) return;
  n.say('hired', { force: true });
  n.character.playOneShot('wave');
  if (G.ui && G.ui.notify) G.ui.notify(n.name + 'を雇った', { icon: 'users', type: 'good', sub: fmtYen(price) });
  if (G.stats && G.stats.inc) G.stats.inc('npcsHired', 1);
}

function push(n) {
  const P = G.player;
  if (!P) return;
  const ch = P.character;
  if (ch && ch.playOneShot) ch.playOneShot('push');
  const dx = n.pos.x - P.pos.x;
  const dz = n.pos.z - P.pos.z;
  const d = Math.hypot(dx, dz) || 1;
  n.velocity.set((dx / d) * 3.2, 0, (dz / d) * 3.2);
  n.character.playOneShot('stagger', { dir: T.v1.set(dx / d, 0, dz / d) });
  if (G.audio) G.audio.play('hit_body', { pos: n.pos, volume: 0.4 });
  n.mem.anger = Math.min(1, n.mem.anger + 0.35);
  n.lastAttacker = P;
  n.lastHurtT = G.time.game;
  queueStimulus('bump', n.pos, 8, 0.4, P);
  const t = n.traits;
  if (n.hired) {
    n.say('ちょっと、ボス!?', { force: true });
    return;
  }
  if (t.aggr > 0.5 || n.archetype === 'gang' || (n.mem.anger > 0.8 && t.brave > 0.5)) {
    startFight(n, P, 'shoved');
    return;
  }
  n.say('shoved', { force: true });
  const p = setAct(n, 'look', 1, 1.6);
  p.target = P;
}

function rob(n) {
  const P = G.player;
  if (!P) return;
  const gun = playerWeaponType() === 'gun';
  faceEachOther(n);
  if (!gun) {
    n.say('robNoGun', { force: true });
    if (n.traits.aggr > 0.45 || n.archetype === 'gang') startFight(n, P, false);
    return;
  }
  if (n.archetype === 'gang' && n.traits.aggr > 0.8 && chance(0.35)) {
    n.say('aimed:gang', { force: true });
    startFight(n, P, false);
    return;
  }
  n.robbed = true;
  n.mem.fear = 1;
  n.mem.aggrT = G.time.game;
  const p = setAct(n, 'handsUp', 6, 3.2);
  p.kind = 'robbed';
  p.target = P;
  p.from.copy(P.pos);
  p.line = 'robbed';
  const base = n.archetype === 'rich' ? 3000 : n.archetype === 'office' ? 1400 : n.archetype === 'gang' ? 1800 : n.archetype === 'tourist' ? 1600 : n.archetype === 'elderly' ? 900 : 600;
  const amount = Math.round((base * rnd(0.5, 1.6)) / 10) * 10;
  setTimeoutGame(n, 1.0, () => {
    if (!n.alive) return;
    n.character.playOneShot('throw');
    T.v2.set((P.pos.x + n.pos.x) * 0.5, n.pos.y, (P.pos.z + n.pos.z) * 0.5);
    spawnCash(T.v2, amount);
  });
  if (G.stats && G.stats.inc) G.stats.inc('robberies', 1);
}

function give(n) {
  const E = G.economy;
  if (!E || !E.spend || !E.spend(GIFT, 'gift')) {
    if (G.ui && G.ui.notify) G.ui.notify('お金が足りません', { icon: 'wallet', type: 'bad' });
    return;
  }
  n.mem.like = Math.min(1, n.mem.like + 0.6);
  n.mem.anger = 0;
  n.mem.fear = Math.max(0, n.mem.fear - 0.5);
  n.mood = 'happy';
  faceEachOther(n);
  if (n.act === 'fight' && n.actP.target === G.player) resume(n);
  n.say('gift', { force: true });
  if (n.character.setExpression) n.character.setExpression('smile', 4);
  const p = setAct(n, 'cheer', 2, 2.2);
  p.kind = 'cheer';
  p.target = G.player;
  if (G.player) p.from.copy(G.player.pos);
  if (G.ui && G.ui.floatText) G.ui.floatText(n.pos, '-' + fmtYen(GIFT), { kind: 'money', color: '#FFD23F' });
}

function stopCall(n) {
  if (!n.call) return;
  cancelCall(n, true);
  n.mem.fear = Math.min(1, n.mem.fear + 0.4);
  const p = setAct(n, 'cower', 6, rnd(2, 3.5));
  p.target = G.player;
  if (G.player) p.from.copy(G.player.pos);
}

function stay(n) {
  n.base = 'idle';
  n.say('stay', { force: true });
  resume(n);
}

function come(n) {
  n.base = 'follow';
  n.baseP.target = G.player;
  n.say('comeOn', { force: true });
  resume(n);
}

/** order(cmd 'follow' | 'wait' | 'attack', target?) — every follower at once → count obeying */
export function orderFollowers(cmd, target) {
  let k = 0;
  const t = cmd === 'attack' ? target || orderTarget() : null;
  if (cmd === 'attack' && !t) return 0;
  for (const f of S.followers) {
    if (!f.alive || f.vehicle) continue;
    if (cmd === 'attack') {
      startFight(f, t, k === 0 ? 'attackOrder' : false);
      if (f.actP) f.actP.retaliate = 0;
    } else if (cmd === 'wait') {
      f.base = 'idle';
      if (k === 0) f.say('stay', { force: true });
      resume(f);
    } else {
      f.base = 'follow';
      f.baseP.target = G.player;
      if (k === 0) f.say('comeOn', { force: true });
      resume(f);
    }
    k++;
  }
  return k;
}

function attackOrder() {
  if (!orderFollowers('attack') && G.ui && G.ui.notify) G.ui.notify('攻撃する相手がいません(構えて狙うか、襲ってきた相手)', { icon: 'warning', type: 'info' });
}

/** small timer bound to the NPC's lifetime (game time) */
const timers = [];
export function setTimeoutGame(n, seconds, fn) {
  timers.push({ n, t: G.time.game + seconds, fn });
}
export function tickTimers() {
  if (timers.length === 0) return;
  const now = G.time.game;
  for (let i = timers.length - 1; i >= 0; i--) {
    const tm = timers[i];
    if (now < tm.t) continue;
    timers.splice(i, 1);
    if (!S.list.includes(tm.n)) continue;
    try {
      tm.fn();
    } catch (err) {
      reportError(err, 'npcs', 'timer');
    }
  }
}

// ---- interaction list --------------------------------------------------------------------------

function makeDefs(n) {
  const run = (fn) => () => {
    try {
      const r = fn(n);
      if (r && typeof r.catch === 'function') r.catch((err) => reportError(err, 'npcs', 'interaction'));
    } catch (err) {
      reportError(err, 'npcs', 'interaction');
    }
  };
  return {
    talk: { id: 'talk', label: '話しかける', icon: 'chat', priority: 2, action: run(talk) },
    hire: { id: 'hire', label: '雇う ' + fmtYen(hirePrice(n)), icon: 'users', priority: 0, action: run(hire) },
    push: { id: 'push', label: '押す', icon: 'push', priority: 0, action: run(push) },
    rob: { id: 'rob', label: 'カツアゲ', icon: 'w_pistol', priority: 3, action: run(rob) },
    give: { id: 'give', label: 'お金を渡す ' + fmtYen(GIFT), icon: 'yen', priority: 0, action: run(give) },
    stopCall: { id: 'stopCall', label: '通報をやめさせる', icon: 'phone', priority: 5, action: run(stopCall) },
    stay: { id: 'stay', label: '待て', icon: 'hand', priority: 1, action: run(stay) },
    come: { id: 'come', label: 'ついて来い', icon: 'users', priority: 1, action: run(come) },
    dismiss: { id: 'dismiss', label: '解雇する', icon: 'close', priority: 0, action: run(dismissFollower) },
    attack: { id: 'attack', label: '攻撃', icon: 'bolt', priority: 2, action: run(attackOrder) },
  };
}

/** buildInteractions(npc, player) → reused array of interactions (no allocation per call) */
export function buildInteractions(n, player) {
  const out = n._items;
  out.length = 0;
  if (!n.alive || n.vehicle || n.rag) return out;
  if (!n._itemDefs) n._itemDefs = makeDefs(n);
  const D = n._itemDefs;
  if (!n.hired) {
    // someone fighting the player (bat swing, 「かかってこい!」) offers nothing to say or buy; a
    // fleeing / panicking one cannot be chatted up or hired
    const tgt = n.act === 'fight' ? (n.actP && n.actP.target) || n.target : null;
    const me = player || G.player;
    if (tgt && me && (tgt === me || (me.vehicle && tgt === me.vehicle))) return out;
    if (n.act === 'flee' || n.act === 'panic' || n.act === 'fight') {
      if (n.call && n.call.started) out.push(D.stopCall);
      if (!n.robbed && player && (player.aiming || playerWeaponType() === 'gun') && n.faction !== 'police') out.push(D.rob);
      out.push(D.push);
      return out;
    }
  }
  out.push(D.talk);
  if (n.call && n.call.started) out.push(D.stopCall);
  if (n.hired) {
    out.push(n.base === 'idle' ? D.come : D.stay);
    if (orderTarget()) out.push(D.attack);
    out.push(D.dismiss);
    return out;
  }
  // ambient scene extras (tip the busker, help the victim, show the way…)
  if (n.scene && n.scene.active && n.scene.items) n.scene.items(n, out, player);
  if (n.faction !== 'police' && S.followers.length < C.MAX_FOLLOWERS) out.push(D.hire);
  if (!n.robbed && player && (player.aiming || playerWeaponType() === 'gun') && n.faction !== 'police') out.push(D.rob);
  out.push(D.give);
  out.push(D.push);
  return out;
}
