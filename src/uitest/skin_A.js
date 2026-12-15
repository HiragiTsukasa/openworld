// MUGEN CITY — UI test room, skin A「おまかせボタン」(concept A).
//
// One big smart button under the right thumb (SB, always at the same place) does the verb that
// fits the moment: ジャンプ / 乗る / 買う / 撃つ / アクセル / 高度 / パラシュート … Two small sub buttons
// appear only when they mean something: S1 (left of SB) = the other choice (降りる, 殴る, 乗る …),
// S2 (above SB) = state / tool / cancel (リロード, ガジェット, 止める, 撃つ from a car …).
// Everything else lives in gestures on SB (↑ jump / more, ↓ crouch / down / stop, ← switch), the
// action ring (long press on the bare right half, or tap yourself), pinch (view) and the HUD.
// The stick is invisible (left half, starts where the thumb lands).
//
// Design: concept_A.md (+ the touchable mock cfg_A.mjs). From the review (critique.md) this
// build also takes: a weapon in hand keeps SB on the weapon (offers go to S1), crime verbs need a
// 0.3 s hold, low-priority offers (話す, 座る …) take SB only while standing still, flicks are
// decided in the first 80 ms (later moves aim / steer), the radio flick only starts a press,
// the swim button is a lever like the jetpack / heli one, the action ring opens after 0.6 s and
// not in a fight.
//
// Everything goes through ctx.input (G.input) and is read from the state snapshot.

import { registerSkin } from './skins.js';

// ---- geometry (mock design px, 390 × 844; centres) ----------------------------------------------
const SBP = { x: 316, y: 738, size: 88, anchor: 'rb' };
const S1P = { x: 222, y: 768, size: 56, anchor: 'rb' };
const S2P = { x: 292, y: 640, size: 56, anchor: 'rb' };
const TAGP = { x: 376, y: 588, anchor: 'rb' };
// toasts: right-aligned under the HUD's top-right block (clock / money / weapon chip) and above the
// vehicle panel's level on the left, so they never cover the HUD (also at 360 × 640)
const TOAST_Y = 250;
const RIM = 106;

// ---- timing (ms unless noted) ---------------------------------------------------------------------
const WIN_MS = 80; // a press waits this long to tell a flick from a press
const FLICK_MS = 200; // a flick: within this time …
const FLICK_PX = 28; // … this far (× S)
const LEVER_PX = 24; // lever slide (× S)
const GUARD_MS = 180; // right after the verb changed, the old verb still answers
const SUB_SAFE_MS = 120; // a sub button that just appeared cannot be pressed yet
const SUB_FADE_MS = 180;
const UNLOCK_MS = 80; // the SB verb may change this long after the finger left
const TAKE_S = 0.2; // an offer takes SB after being there this long (game s)
const KEEP_S = 0.4; // … and keeps it this long after it went away
const COMBAT_S = 8; // fight mode ends after this long without a reason
const AIM_AFTER_S = 0.9; // a gun stays raised this long after the finger left
const RING_MS = 600; // long press on the bare right half → action ring
const RING_R = 92;
const BAIL_HOLD_MS = 400;
const CRIME_HOLD_MS = 300;
const SEMI_S = 0.26; // a held trigger on a single-shot gun fires again after this (game s)

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
/** the short windows count in real time or in frames, whichever ends first (60 fps) — so a
 *  stepped test sees the same behaviour as a phone */
const frames = (ms) => Math.ceil(ms / 16.7);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// ---- verbs: interaction label → short SB text ----------------------------------------------------
const SHORT = [
  [/^話しかける/, '話す'],
  [/^(店|飲み|質屋)に入る/, '入る'],
  [/^家に入る/, '入る'],
  [/^助手席に乗る/, '助手席'],
  [/^こじ開ける/, '開ける'],
  [/^ひっくり返す/, '起こす'],
  [/^ココナッツを拾う/, '拾う'],
  [/^買う/, '買う'],
  [/^あさる/, '探る'],
  [/^引き出す/, '引出す'],
  [/^電話する/, '電話'],
  [/^投函する/, '投函'],
  [/^新聞を読む/, '読む'],
  [/^(水を)?飲む/, '飲む'],
  [/^えさをあげる/, 'えさ'],
  [/^牛を倒す/, '倒す'],
  [/^お金を渡す/, '渡す'],
  [/^(タクシー|バス)に乗る/, '乗る'],
  [/^タクシーを呼ぶ/, '呼ぶ'],
  [/^(ホームに|フェリーを)降りる/, '降りる'],
  [/^到着までスキップ/, 'スキップ'],
  [/^話を聞く/, '聞く'],
  [/^セーブする/, 'セーブ'],
  [/^仕事/, '仕事'],
  [/に挑戦$/, '挑戦'],
  [/^宝箱を引き上げる/, '引上げ'],
  [/^応急手当/, '手当'],
  [/^ヤシの木を揺らす/, '揺らす'],
  [/^柿を収穫/, '収穫'],
  [/^大砲に入る/, '入る'],
  [/^点火する/, '点火'],
  [/^ボールを戻す/, '戻す'],
  [/を装備/, '装備'],
];
const CRIME = /奪う|カツアゲ|あさる|物色/;
function shortVerb(label) {
  if (!label) return '';
  for (const [re, s] of SHORT) if (re.test(label)) return s;
  return label.length <= 5 ? label : label.slice(0, 4) + '…';
}
/** priority of an offer (concept §5: 乗る 6, 拾う / 店 5–6, 話す 2 …) */
function offerPrio(label, kind) {
  if (/^(話を聞く|セーブ)/.test(label)) return 9;
  if (/^応急手当/.test(label)) return 8;
  if (kind === 'car' || kind === 'bike' || kind === 'bicycle' || kind === 'boat' || kind === 'heli' || kind === 'plane' || kind === 'tank') return 6;
  if (kind === 'pickup' || /^拾う/.test(label)) return 6;
  if (kind === 'shop' || /^(買う|.*に入る)/.test(label) || /を装備/.test(label)) return 5;
  if (/^(話しかける|なでる|座る|踊る)/.test(label)) return 2;
  return 4;
}

// ---- weapons ----------------------------------------------------------------------------------------
const WNAME = { fist: '素手', pistol: '拳銃', rifle: 'ライフル', bat: 'バット', knife: 'ナイフ', katana: '日本刀', smg: 'SMG', shotgun: '散弾銃', sniper: '狙撃銃', minigun: 'ミニガン', rpg: 'ロケット', grenade: '手榴弾', molotov: '火炎瓶', taser: 'テーザー', flamethrower: '火炎放射', gravity_gun: 'グラビティ', paint_gun: 'ペンキ', water_gun: '水鉄砲', fire_extinguisher: '消火器' };
const WICON = new Set(['fist', 'bat', 'knife', 'katana', 'pistol', 'smg', 'shotgun', 'rifle', 'sniper', 'minigun', 'rpg', 'grenade', 'molotov', 'flamethrower', 'taser', 'gravity_gun', 'paint_gun', 'water_gun', 'fire_extinguisher']);
const wIcon = (id) => (WICON.has(id) ? 'w_' + id : 'weapon');
const PRECISE = { sniper: 1, rpg: 1 };
const SPRAY = { flamethrower: 1, water_gun: 1, fire_extinguisher: 1 };
/** the attack verb of the weapon in hand (concept §5.2 9a) */
function attackVerb(W) {
  const id = W.id;
  if (W.kind === 'fists') return { label: '殴る', icon: 'punch' };
  if (W.kind === 'melee') return { label: id === 'katana' ? '斬る' : id === 'knife' ? '刺す' : '振る', icon: wIcon(id) };
  if (W.kind === 'thrown') return { label: '投げる', icon: wIcon(id), precise: true };
  if (PRECISE[id]) return { label: '狙う', icon: wIcon(id), precise: true };
  if (SPRAY[id]) return { label: '噴射', icon: wIcon(id) };
  if (id === 'gravity_gun') return { label: 'つかむ', icon: wIcon(id) };
  return { label: '撃つ', icon: wIcon(id) };
}
const GROUND = { car: 1, bike: 1, boat: 1, tank: 1 };
const GADGET_STATES = { jetpack: 1, glide: 1, skate: 1, hoverboard: 1, grapple: 1, drone: 1 };

const CSS = `
.ut-skin-A .a-sb::before,.ut-skin-A .a-sub::before{content:'';position:absolute;inset:-10px;border-radius:50%}
.ut-skin-A .a-yel{border-color:#FFD23F;background:radial-gradient(120% 120% at 30% 18%,rgba(255,236,150,.5),rgba(120,90,0,.55) 58%,rgba(50,36,0,.68)),rgba(30,22,0,.4)}
.ut-skin-A .a-blink{animation:a-blink .8s ease-in-out infinite}
@keyframes a-blink{50%{box-shadow:0 0 0 5px rgba(255,210,63,.55),0 0 30px rgba(255,210,63,.75)}}
.ut-skin-A .a-holdrim::after{content:'';position:absolute;inset:-4px;border-radius:50%;border:2px dashed rgba(255,210,63,.9);pointer-events:none}
.ut-skin-A .a-pop{animation:a-pop .14s ease-out}
@keyframes a-pop{from{transform:scale(.7);opacity:0}to{transform:scale(1);opacity:1}}
.ut-skin-A .a-out{opacity:0!important;transition:opacity .18s;pointer-events:none}
.ut-skin-A .a-shake{animation:a-shake .32s}
@keyframes a-shake{20%{transform:translateX(-6px)}45%{transform:translateX(6px)}70%{transform:translateX(-3px)}}
.ut-skin-A .a-mark{position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;display:none}
.ut-skin-A .a-mark i{position:absolute;left:-10px;top:-14px;width:0;height:0;border-left:10px solid transparent;border-right:10px solid transparent;border-top:13px solid #2DE2E6;
  filter:drop-shadow(0 0 4px rgba(45,226,230,.9)) drop-shadow(0 1px 1px rgba(0,0,0,.6));animation:a-bob 1s ease-in-out infinite}
.ut-skin-A .a-mark.w i{border-top-color:#F4F6FB;filter:drop-shadow(0 0 3px rgba(255,255,255,.7)) drop-shadow(0 1px 1px rgba(0,0,0,.6))}
@keyframes a-bob{50%{transform:translateY(-6px)}}
.ut-skin-A .a-dash{position:absolute;inset:0;pointer-events:none;opacity:0;transition:opacity .15s;
  background:repeating-conic-gradient(from 0deg at 50% 50%,rgba(255,255,255,.0) 0deg 5deg,rgba(255,255,255,.24) 5deg 6deg);
  -webkit-mask:radial-gradient(ellipse at center,transparent 62%,#000 92%);mask:radial-gradient(ellipse at center,transparent 62%,#000 92%)}
.ut-skin-A .a-dash.on{opacity:1}
.ut-skin-A .a-ring-bd{position:absolute;inset:0;background:rgba(5,7,14,.42);pointer-events:auto;touch-action:none}
.ut-skin-A .a-ring-t{position:absolute;transform:translate(-50%,-50%);padding:6px 11px;border-radius:12px;background:rgba(13,16,28,.92);border:1.5px solid rgba(255,255,255,.25);
  color:#fff;font-family:var(--mg-font);font-weight:900;font-size:12px;pointer-events:none;white-space:nowrap}
.ut-skin-A .a-ring-o{position:absolute;width:10px;height:10px;margin:-5px 0 0 -5px;border-radius:50%;background:rgba(255,255,255,.55);pointer-events:none}
.ut-skin-A .ut-tag[data-ut="tag"]{max-width:250px;overflow:hidden;text-overflow:ellipsis;height:30px;box-sizing:border-box;display:flex;align-items:center;font-size:12px}
.ut-skin-A .ut-tag[data-ut^="tick"]{background:rgba(5,7,14,.42);border:none;padding:1px 7px;border-radius:9px;font-size:10px;color:rgba(244,246,251,.92);text-shadow:0 0 3px rgba(0,0,0,.9)}
/* ring labels are up to 5 kana (マグネット, ラダー手動): at 360 px they must not be cut to "マグネ…" */
.ut-skin-A .a-ringbtn .lb{max-width:none;overflow:visible;letter-spacing:-.04em}
.ut-skin-A .ut-toast{top:var(--a-toast-y,160px)!important;left:auto;right:12px;transform:none;max-width:calc(100% - 140px);overflow:hidden;text-overflow:ellipsis}
`;

// ------------------------------------------------------------------------------------------------
// helpers on the skin context
// ------------------------------------------------------------------------------------------------

/** css px → mock design px with a middle anchor (inverse of ctx.pos(x, y, 'c')) */
function toDesign(ctx, x, y) {
  return { x: 195 + (x - ctx.W / 2) / ctx.S, y: 422 + (y - ctx.H / 2) / ctx.S };
}

function el(cls, parent) {
  const n = document.createElement('div');
  n.className = cls;
  parent.appendChild(n);
  return n;
}

/** a hold on a button for a stretch of game time (released in update) */
function timedHold(ctx, D, name, sec) {
  ctx.input.hold(name, true);
  D.timed.push({ name, until: (ctx.state ? ctx.state.t : 0) + sec });
}

/** raise the gun / fists stance: aim held by the skin (at least 0.3 s, so it never toggles) */
function aimOn(ctx, D) {
  if (!D.aimOwned) {
    ctx.input.hold('aim', true);
    D.aimOwned = true;
    D.aimSince = ctx.state ? ctx.state.t : 0;
  }
  D.aimUntil = Infinity;
}
function aimLater(ctx, D, sec) {
  if (D.aimOwned) D.aimUntil = Math.min(D.aimUntil, (ctx.state ? ctx.state.t : 0) + sec);
}
function aimTick(ctx, D, s) {
  if (!D.aimOwned) return;
  if (s.t >= D.aimUntil && s.t - D.aimSince >= 0.3) {
    ctx.input.hold('aim', false);
    D.aimOwned = false;
  }
}

function enterCombat(D, s) {
  D.combatUntil = Math.max(D.combatUntil, s.t + COMBAT_S);
}

/** the world offer next to the player: a vehicle to get in, or the interaction (game labels).
 *  Right after bailing out of an aircraft in the air, that aircraft is not offered (D.bail). */
function worldOffer(s, D) {
  const N = s.near;
  const away = D && D.bail ? D.bail.veh : null;
  const R = N.rideOffer && !(away && N.rideOffer.vehicle === away) ? N.rideOffer : null;
  if (R) {
    const crime = CRIME.test(R.label || '');
    const name = R.vehicle && R.vehicle.def ? R.vehicle.def.name || R.vehicle.def.id : '';
    return { key: 'ride:' + (R.label || '') + ':' + R.via, label: shortVerb(R.label) || '乗る', full: R.label || '乗る', icon: R.icon || 'car_enter', btn: R.via, prio: 6, target: R.vehicle, hold: 0, crime, name, ride: true };
  }
  const I = N.interact;
  if (I.visible && I.label && I.enabled !== false && !(away && N.target === away)) {
    const t = N.target;
    const name = t ? t.name || (t.def && (t.def.name || t.def.id)) || '' : '';
    const kind = N.kind;
    return { key: 'act:' + I.label, label: shortVerb(I.label), full: I.label, icon: I.icon || 'interact', btn: 'interact', prio: offerPrio(I.label, kind), target: t, hold: N.interactHold || 0, crime: CRIME.test(I.label), name, ride: false };
  }
  return null;
}

/** the tag above SB: what the cyan button does, with the full text / target / price / hold / ★ */
function tagFor(o) {
  if (!o) return null;
  let t = o.full;
  if (o.name && t.indexOf(o.name) < 0) t += '：' + o.name;
  if (o.hold > 0) t = '長押し：' + t;
  if (o.crime) t += ' ★';
  return t.length > 22 ? t.slice(0, 21) + '…' : t;
}

// ------------------------------------------------------------------------------------------------
// choosing what the three buttons do (concept §5, every frame; hysteresis in applySB)
// ------------------------------------------------------------------------------------------------

function npcInFront(s) {
  const n = s.near.npc;
  const P = s.player;
  if (!n || !P.pos || s.near.npcDist > 1.6) return false;
  const a = Math.atan2(n.pos.x - P.pos.x, n.pos.z - P.pos.z);
  let d = a - P.yaw;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return Math.abs(d) < Math.PI / 4;
}

function chooseSB(ctx, D, s) {
  const P = s.player;
  const V = s.vehicle;
  if (P.climbing || P.ragdoll) return { key: 'blocked:' + P.state, label: P.climbing ? '登り中' : '転倒中', icon: P.climbing ? 'climb' : 'person', off: true, type: 'none' };
  const lj = s.labels && s.labels.jump;
  const chute = s.context === 'foot' && lj && lj.label === 'パラシュート' && lj.visible !== false && P.state !== 'parachute';
  if (chute || (D.bail && !D.bail.onTop && s.context === 'foot' && P.state === 'foot')) {
    // falling with a parachute (the game's own jump label). Right after bailing out of an aircraft
    // the game offers it only once clear of the machine (14 m of air below): SB already shows it,
    // and a press made before then is kept until the game takes it (D.chuteQ, update)
    return { key: 'chute', label: 'パラシュート', icon: 'parachute', yellow: true, blink: !!chute, type: 'now', btn: 'jump', ready: !!chute };
  }
  if (V) return chooseVehicleSB(ctx, D, s, V);
  if (P.state === 'parachute') return { key: 'flare', label: 'フレア', icon: 'brake', type: 'flare' };
  if (P.state === 'jetpack') return { key: 'jet', label: '上昇', icon: 'jetpack', type: 'lever', lever: 'jet', rim: { value: s.gadget.fuel, color: '#FF9F1C' }, up: null, dn: '下降' };
  if (GADGET_STATES[P.state]) {
    const l = s.labels.jump;
    return { key: 'gst:' + P.state + ':' + (l && l.label), label: l && l.visible !== false && l.label ? shortVerb(l.label) : 'ジャンプ', icon: (l && l.icon) || 'jump', type: 'btn', btn: 'jump', instant: true };
  }
  if (P.swimming) {
    const o = worldOffer(s, D);
    if (o) return offerVerb(o);
    // under water: press = go down, slide ↑ = come up, let go = float up slowly (the game's buoyancy)
    if (P.diving) return { key: 'swimDown', label: '潜る', icon: 'arrow_down', type: 'lever', lever: 'swim', rim: { value: P.oxygen, color: P.oxygen < 0.3 ? '#FF3D71' : '#4FC3F7' }, up: '浮上', dn: null };
    // at the surface: tap = dive, hold = keep going down, flick ↑ = hop
    return { key: 'dive', label: '潜る', icon: 'swim', type: 'btn', btn: 'crouch', flicks: 'swim' };
  }
  if (P.carrying) return { key: 'throw', label: '投げる', icon: 'throw', tone: 'coral', type: 'btn', btn: 'attack', flicks: 'foot' };
  const li = s.labels.interact;
  if (li && li.visible !== false && li.label === '立つ') return { key: 'stand', label: '立つ', icon: 'sit', tone: 'cyan', type: 'btn', btn: 'interact' };
  if (s.context !== 'foot') return { key: 'idle', label: '', icon: 'dot', off: true, type: 'none' };
  const W = s.weapon;
  if (D.combat || W.kind !== 'fists') return weaponVerb(s, W);
  const o = worldOffer(s, D);
  if (o && (o.prio >= 5 || D.still)) return offerVerb(o);
  return { key: 'jump', label: 'ジャンプ', icon: 'jump', dim: true, type: 'btn', btn: 'jump', flicks: 'foot', idle: true };
}

function offerVerb(o) {
  return { key: o.key, label: o.label, icon: o.icon, tone: 'cyan', type: 'btn', btn: o.btn, flicks: 'foot', holdMs: o.crime ? CRIME_HOLD_MS : 0, holdRim: o.hold > 0 || o.crime, badge: o.crime ? '★' : '', offer: o, tag: tagFor(o), tagTone: o.crime ? 'coral' : o.hold > 0 ? 'gold' : null, target: o.target };
}

function weaponVerb(s, W) {
  const a = attackVerb(W);
  const v = { key: 'atk:' + W.id, label: a.label, icon: a.icon, tone: 'coral', type: 'attack', ranged: W.kind === 'ranged' || W.kind === 'thrown', precise: !!a.precise, auto: W.auto, flicks: 'foot' };
  if (W.kind === 'ranged' && W.mag > 0 && W.clip !== null) {
    v.badge = W.clip + '/' + (W.reserve < 0 ? '∞' : W.reserve);
    v.rim = { value: W.clip / W.mag, color: '#FF3D71' };
  }
  return v;
}

function chooseVehicleSB(ctx, D, s, V) {
  const c = V.ctx;
  if (s.context === 'passenger' || !s.player.driver) {
    return { key: 'pass:' + (V.speed > 3 ? 'hold' : 'tap'), label: '降りる', icon: 'exit', tone: 'cyan', type: 'btn', btn: 'enterExit', instant: true, holdMs: V.speed > 3 ? BAIL_HOLD_MS : 0, holdRim: V.speed > 3 };
  }
  if (c === 'heli') return { key: 'heli', label: '高度', icon: 'arrow_up', type: 'lever', lever: 'heli', up: '上昇', dn: '下降' };
  if (c === 'plane') return { key: 'plane', label: 'スロットル', icon: 'gas', type: 'lever', lever: 'plane', rim: { value: D.planeThr, color: '#2DE2E6' }, up: '最大', dn: 'アイドル' };
  if (c === 'tank') return { key: 'tank', label: '砲撃', icon: 'target', tone: 'coral', type: 'btn', btn: 'attack', instant: true };
  const bicycle = V.cls === 'bicycle';
  // ↑ = nitro only where sprint really boosts this vehicle (s.vehicle.nitro: a nitro car or the
  // garage upgrade); boats have no boost in the game, so no ↑ there either
  const nitro = !bicycle && c !== 'boat' && !!V.nitro;
  const v = { key: 'gas:' + c + (bicycle ? ':bicycle' : ''), label: bicycle ? 'こぐ' : 'アクセル', icon: bicycle ? 'bike' : 'gas', type: 'lever', lever: bicycle ? 'bicycle' : c, nitro };
  if (bicycle) v.dn = 'ブレーキ';
  else if (c === 'bike') {
    v.up = 'ウィリー';
    v.dn = 'ドリフト';
  } else if (c === 'boat') v.up = nitro ? 'ブースト' : null;
  else {
    v.up = nitro ? 'ニトロ' : null;
    v.dn = 'ドリフト';
  }
  if (nitro && V.boost > 0 && V.boost < 1) v.rim = { value: V.boost, color: '#FF3D71' };
  return v;
}

/** S1: the other choice (concept §5.2 S1, §6) */
function chooseS1(ctx, D, s, sb) {
  const P = s.player;
  const V = s.vehicle;
  if (P.climbing || P.ragdoll) return null;
  if (V) {
    const c = V.ctx;
    if (s.context === 'passenger' || !P.driver) return null;
    if (c === 'heli' || c === 'plane') {
      if (D.manualRudder && c === 'heli') return { key: 'yawL', label: '左旋回', icon: 'yaw_left', axis: ['yaw', -1] };
      if (!V.airborne && V.speed < 3) return exitVerb(V);
      const l = s.labels.special1;
      if (c === 'heli' && l && l.visible !== false && l.label) return { key: 'sp1:' + l.label, label: shortVerb(l.label), icon: l.icon || 'bolt', tap: 'special1' };
      return null;
    }
    if (c === 'tank') return { key: 'mg', label: '機銃', icon: 'w_minigun', tone: 'coral', btn: 'special1' };
    return D.exitOn ? exitVerb(V) : null;
  }
  if (P.state === 'parachute') return { key: 'cut', label: '切り離す', icon: 'close', holdTap: 'crouch', holdMs: 400, tapToast: '長押しで切り離す' };
  if (P.state === 'jetpack') return { key: 'boost', label: 'ブースト', icon: 'nitro', tone: 'coral', btn: 'sprint' };
  if (GADGET_STATES[P.state]) {
    const l = s.labels.crouch;
    return l && l.visible !== false && l.label ? { key: 'gcr:' + l.label, label: shortVerb(l.label), icon: l.icon || 'close', tap: 'crouch' } : null;
  }
  if (P.swimming) return null;
  if (P.carrying) return { key: 'drop', label: '置く', icon: 'drop', tone: 'cyan', tap: 'interact' };
  if (s.context !== 'foot') return null;
  let o = worldOffer(s, D);
  // standing on the roof of the machine just bailed from: getting back in is the other choice
  if (!o && D.bail && D.bail.onTop) o = worldOffer(s);
  const sbIsOffer = !!(sb && sb.offer);
  if (D.combat) {
    if (o && o.prio >= 6 && !sbIsOffer) return subOffer(o);
    return null;
  }
  if (s.weapon.kind !== 'fists') return o && !sbIsOffer ? subOffer(o) : null;
  if (npcInFront(s)) return { key: 'punch', label: '殴る', icon: 'punch', tone: 'coral', btn: 'attack', punch: true };
  if (o && !sbIsOffer) return subOffer(o);
  return null;
}

function subOffer(o) {
  return { key: 'off:' + o.key, label: o.label, icon: o.icon, tone: 'cyan', btn: o.btn, offer: o, holdMs: o.crime ? CRIME_HOLD_MS : 0, badge: o.crime ? '★' : '', target: o.target };
}

function exitVerb(V) {
  const bad = V.health < 0.25;
  return { key: 'exit' + (bad ? ':bad' : ''), label: '降りる', icon: 'exit', tone: bad ? null : 'cyan', yellow: bad, blink: bad, btn: 'enterExit' };
}

/** S2: state / tool / cancel (concept §5.2 S2) */
function chooseS2(ctx, D, s, sb) {
  const P = s.player;
  const V = s.vehicle;
  if (P.climbing || P.ragdoll) return null;
  if (V) {
    if (V.ctx === 'heli' && D.manualRudder && P.driver) return { key: 'yawR', label: '右旋回', icon: 'yaw_right', axis: ['yaw', 1] };
    if (V.ctx === 'tank' && P.driver) return V.speed < 2 ? exitVerb(V) : null;
    const la = s.labels.attack;
    if (s.weapon.kind === 'ranged' && la && la.visible !== false && la.label) return { key: 'driveby', label: '撃つ', icon: 'aim', tone: 'coral', btn: 'attack', combat: true };
    const l2 = s.labels.special2;
    if (l2 && l2.visible !== false && l2.label) return { key: 'sp2:' + l2.label, label: shortVerb(l2.label), icon: l2.icon || 'bolt', tone: 'coral', btn: 'special2' };
    return null;
  }
  if (P.state === 'jetpack' || GADGET_STATES[P.state]) return { key: 'stop', label: '止める', icon: 'close', tap: 'gadget' };
  if (s.context !== 'foot' || P.swimming || P.state === 'parachute') return null;
  if (D.F && D.F.precise) return { key: 'cancel', label: 'やめる', icon: 'close', cancel: true };
  const W = s.weapon;
  if (W.kind === 'ranged' && W.mag > 0 && W.clip !== null) {
    const f = W.clip / W.mag;
    if (D.combat && W.canReload && !D.reloading && (f <= 0.3 || (D.reloadShown && f <= 0.5))) {
      D.reloadShown = true;
      return { key: 'reload', label: 'リロード', icon: 'reload', tap: 'reload', reload: true };
    }
    D.reloadShown = false;
  }
  const g = s.gadget;
  if (g.id && !GADGET_STATES[g.id] && g.id !== 'parachute') {
    return { key: 'gd:' + g.id, label: g.short || g.name, icon: g.id === 'flashlight' ? 'lights' : g.id === 'scanner' ? 'eye' : 'gadget', on: !!g.active, gadget: true };
  }
  if (g.id === 'jetpack') return { key: 'gd:jetpack', label: g.short || 'ジェット', icon: 'jetpack', gadget: true };
  return null;
}

// ------------------------------------------------------------------------------------------------
// the big button: press / flick / lever state machine
// ------------------------------------------------------------------------------------------------

function fHold(ctx, F, name) {
  ctx.input.hold(name, true);
  F.held.push(name);
}
function fUnhold(ctx, F, name) {
  const i = F.held.indexOf(name);
  if (i >= 0) {
    F.held.splice(i, 1);
    ctx.input.hold(name, false);
  }
}
function fReleaseAll(ctx, F) {
  for (const n of F.held) ctx.input.hold(n, false);
  F.held.length = 0;
}

function prevStillValid(v, s, D) {
  if (!v) return false;
  if (v.key === 'jump') return s.context === 'foot' && !s.player.swimming && !s.vehicle;
  const cur = chooseKeyLight(s, D);
  return v.key === cur;
}
/** a light check used by the guard: is the previous offer / weapon verb still on offer now */
function chooseKeyLight(s, D) {
  const o = worldOffer(s, D);
  return o ? o.key : 'atk:' + s.weapon.id;
}

function sbDown(ctx, D, e) {
  const s = ctx.state;
  // the freshest verb (a change waiting for the next frame is applied now)
  if (s && !D.F) applySB(ctx, D, s, chooseSB(ctx, D, s), true);
  const F = { id: e.id, x0: e.x, y0: e.y, x: e.x, y: e.y, t0: now(), verb: null, state: 'pending', held: [], timer: 0, zone: 0 };
  D.F = F;
  let v = D.sb;
  if (!v || !s || v.off || v.type === 'none') {
    F.state = 'ignored';
    return;
  }
  if (now() - D.sbChangedAt < GUARD_MS && D.frame - D.sbChangedFrame < frames(GUARD_MS) && D.sbPrev && D.sbPrev.key !== v.key) {
    // the verb changed under a moving thumb: the old one still answers, or nothing happens
    if (prevStillValid(D.sbPrev, s, D)) v = D.sbPrev;
    else {
      F.state = 'ignored';
      D.sbC.flash();
      return;
    }
  }
  F.verb = v;
  F.ctx = s.context;
  if (v.type === 'now') {
    if (v.ready === false) D.chuteQ = s.t;
    else ctx.input.tapFor(v.btn, 150);
    F.state = 'done';
    return;
  }
  if (v.type === 'flare') {
    D.flare = true;
    F.state = 'flare';
    return;
  }
  if (v.type === 'lever') {
    leverDown(ctx, D, F, v);
    return;
  }
  if (v.instant) {
    commit(ctx, D, F);
    return;
  }
  F.timer = setTimeout(() => commit(ctx, D, F), WIN_MS);
}

function commit(ctx, D, F) {
  if (D.F !== F || F.state !== 'pending') return;
  const S = ctx.S;
  const el = now() - F.t0;
  const moved = Math.hypot(F.x - F.x0, F.y - F.y0);
  if (moved > 10 * S && el < FLICK_MS && F.verb.flicks) {
    // the thumb is still travelling: wait to see whether it becomes a flick
    F.timer = setTimeout(() => commit(ctx, D, F), FLICK_MS - el + 5);
    return;
  }
  const v = F.verb;
  F.state = 'held';
  F.tc = now();
  if (v.type === 'attack') {
    attackStart(ctx, D, F, v);
    return;
  }
  if (v.holdMs) {
    // crime / bail: only a deliberate hold does it
    F.holdStart = now();
    F.timer = setTimeout(() => {
      if (D.F === F && F.state === 'held') {
        fHold(ctx, F, v.btn);
        F.holdDone = true;
      }
    }, Math.max(0, v.holdMs - (v.instant ? 0 : WIN_MS)));
    return;
  }
  fHold(ctx, F, v.btn);
}

function flick(ctx, D, F, dir, e) {
  clearTimeout(F.timer);
  const v = F.verb;
  F.state = 'flick';
  if (v.flicks === 'foot') {
    if (dir === 'up') {
      ctx.input.tapFor('jump', 120);
    } else if (dir === 'down') {
      ctx.input.tapFor('crouch', 120);
      ctx.toast(ctx.state && ctx.state.player.crouching ? '立ち上がる' : 'しゃがむ', { ms: 900 });
    } else if (dir === 'left') {
      if (openWeaponRing(ctx, D, { x: e.x, y: e.y }, F.id)) F.state = 'ring';
    } else F.state = 'flick';
  } else if (v.flicks === 'swim') {
    if (dir === 'up') ctx.input.tapFor('jump', 120);
    else if (dir === 'down') ctx.input.tapFor('crouch', 120);
  }
}

function sbMove(ctx, D, e) {
  const F = D.F;
  if (!F || F.id !== e.id) return;
  F.x = e.x;
  F.y = e.y;
  const S = ctx.S;
  const tx = e.x - F.x0;
  const ty = e.y - F.y0;
  if (F.state === 'pending' && F.verb && F.verb.flicks) {
    const el = now() - F.t0;
    const ax = Math.abs(tx);
    const ay = Math.abs(ty);
    if (el <= FLICK_MS && Math.max(ax, ay) >= FLICK_PX * S) {
      if (ay > ax * 1.3) flick(ctx, D, F, ty < 0 ? 'up' : 'down', e);
      else if (ax > ay * 1.3 && tx < 0) flick(ctx, D, F, 'left', e);
    }
    return;
  }
  if (F.state === 'held' && F.verb.type === 'attack' && F.verb.ranged) {
    // slide on the button = correct the aim while firing (0.6 ×, 0.45 × through a scope)
    const k = F.verb.precise ? 0.45 : 0.6;
    ctx.input.lookPx(e.dx * k, e.dy * k);
    return;
  }
  if (F.state === 'lever') {
    leverMove(ctx, D, F, e, tx, ty);
    return;
  }
  if (F.state === 'ring' && D.ring) D.ring.track(e.x, e.y);
}

function sbUp(ctx, D, e) {
  const F = D.F;
  if (!F || F.id !== e.id) return;
  clearTimeout(F.timer);
  const cancel = e.type === 'cancel';
  const v = F.verb;
  switch (F.state) {
    case 'pending':
      if (cancel || !v) break;
      // a quick tap (shorter than the flick window)
      if (v.type === 'attack') attackTap(ctx, D, v);
      else if (v.holdMs) ctx.toast('長押しで「' + v.label + '」', { ms: 1100 });
      else ctx.input.tapFor(v.btn, 120);
      break;
    case 'held':
      if (v.type === 'attack') attackEnd(ctx, D, F, v, e, cancel);
      else if (v.holdMs && !F.holdDone && !cancel) ctx.toast('長押しで「' + v.label + '」', { ms: 1100 });
      break;
    case 'lever':
      leverUp(ctx, D, F);
      break;
    case 'flare':
      D.flare = false;
      break;
    case 'ring':
      if (D.ring && D.ring.finger === F.id) D.ring.release(e.x, e.y, cancel);
      break;
    default:
      break;
  }
  fReleaseAll(ctx, F);
  D.sbC.ring(-1);
  D.F = null;
  D.sbUnlockAt = now() + UNLOCK_MS;
  D.sbUnlockFrame = D.frame + frames(UNLOCK_MS);
}

// ---- attack (coral verbs): press = raise + fire, slide = aim, release = stop (gun stays up 0.9 s)

function attackStart(ctx, D, F, v) {
  const s = ctx.state;
  D.lastAttackT = s.t;
  enterCombat(D, s);
  if (v.ranged) {
    aimOn(ctx, D);
    if (v.precise) {
      F.precise = true;
      return;
    }
    if (v.auto) fHold(ctx, F, 'attack');
    else {
      // single-shot guns: one shot now, then again every 0.26 s while held (update, game time)
      ctx.input.tapFor('attack', 60);
      F.semi = true;
      F.nextShot = s.t + SEMI_S;
    }
    return;
  }
  // fists / melee: jab now; keep holding after the jab = charged blow
  fHold(ctx, F, 'attack');
  F.charge = true;
}

function attackEnd(ctx, D, F, v, e, cancel) {
  fReleaseAll(ctx, F);
  if (v.ranged) {
    if (F.precise) {
      const onCancel = D.s2 && D.s2.cancel && D.s2C.visible && hitBox(D.s2C.node, e);
      if (!cancel && !onCancel) ctx.input.tapFor('attack', 90);
      else if (onCancel) ctx.toast('やめた', { ms: 900 });
      F.precise = false;
    }
    aimLater(ctx, D, AIM_AFTER_S);
  }
  D.lastAttackT = ctx.state.t;
}

function attackTap(ctx, D, v) {
  const s = ctx.state;
  D.lastAttackT = s.t;
  enterCombat(D, s);
  if (v.ranged) {
    aimOn(ctx, D);
    ctx.input.tapFor('attack', 90);
    aimLater(ctx, D, AIM_AFTER_S);
  } else ctx.input.tapFor('attack', 90);
}

function hitBox(node, e) {
  const r = node.getBoundingClientRect();
  const fr = node.offsetParent ? node.offsetParent.getBoundingClientRect() : { left: 0, top: 0 };
  const x = e.x + fr.left;
  const y = e.y + fr.top;
  return x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 8 && y <= r.bottom + 8;
}

// ---- levers (vehicles, heli, jetpack, swimming under water) ------------------------------------

function leverDown(ctx, D, F, v) {
  F.state = 'lever';
  F.zone = 0;
  F.lever = v.lever;
  switch (v.lever) {
    case 'heli':
      D.lift = 1;
      break;
    case 'jet':
      fHold(ctx, F, 'jump');
      break;
    case 'swim':
      // crouch while diving close to the surface ends the dive in the game: update presses it
      // once more then (a new dive), so the press always goes down
      fHold(ctx, F, 'crouch');
      F.redive = true;
      break;
    case 'plane':
      F.thr0 = D.planeThr;
      break;
    default:
      D.gas = true; // car / bike / bicycle / boat: throttle while held (mixed with the stick)
  }
}

function leverMove(ctx, D, F, e, tx, ty) {
  const S = ctx.S;
  const v = F.verb;
  const el = now() - F.t0;
  if (GROUND[v.lever] || v.lever === 'bicycle') {
    // a quick ← flick right at the start of a press = radio (never while holding the throttle)
    if (!F.flicked && el <= FLICK_MS && tx <= -FLICK_PX * S && Math.abs(tx) > Math.abs(ty) * 1.4 && v.lever !== 'bicycle') {
      F.flicked = true;
      D.gas = false;
      leverZone(ctx, D, F, 0);
      F.state = 'flick';
      ctx.input.press('radio');
      ctx.toast('ラジオ：次の局', { ms: 1000 });
      return;
    }
  }
  if (v.lever === 'plane') {
    const thr = clamp(F.thr0 - ty / (140 * S), 0, 1);
    D.planeThr = thr;
    const over = F.thr0 - ty / (140 * S);
    leverZone(ctx, D, F, over > 1.15 ? -1 : over < -0.15 ? 1 : 0);
    return;
  }
  const z = ty > LEVER_PX * S ? 1 : ty < -LEVER_PX * S ? -1 : 0;
  if (z !== F.zone) leverZone(ctx, D, F, z);
}

/** zone: -1 = slid up, 0 = centre, 1 = slid down */
function leverZone(ctx, D, F, z) {
  const v = F.verb;
  F.zone = z;
  switch (v.lever) {
    case 'car':
    case 'bike':
    case 'boat':
    case 'tank':
      if (z === 1 && v.lever !== 'boat') fHold(ctx, F, 'handbrake');
      else fUnhold(ctx, F, 'handbrake');
      if (z === -1 && v.lever === 'bike') D.wheelie = true;
      else D.wheelie = false;
      if (z === -1 && v.nitro) fHold(ctx, F, 'sprint');
      else fUnhold(ctx, F, 'sprint');
      if (z === -1 && !v.nitro && v.lever === 'car') ctx.toast('この車はニトロ無し', { ms: 900 });
      break;
    case 'bicycle':
      D.sbBrake = z === 1;
      D.gas = z !== 1;
      break;
    case 'heli':
      D.lift = z === 1 ? -1 : 1;
      break;
    case 'jet':
      if (z === 1) {
        fUnhold(ctx, F, 'jump');
        fHold(ctx, F, 'crouch');
      } else {
        fUnhold(ctx, F, 'crouch');
        if (F.held.indexOf('jump') < 0) fHold(ctx, F, 'jump');
      }
      break;
    case 'swim':
      if (z === -1) {
        fUnhold(ctx, F, 'crouch');
        if (F.held.indexOf('jump') < 0) fHold(ctx, F, 'jump');
      } else {
        fUnhold(ctx, F, 'jump');
        if (F.held.indexOf('crouch') < 0) fHold(ctx, F, 'crouch');
      }
      break;
    case 'plane':
      if (z === -1) fHold(ctx, F, 'special2');
      else fUnhold(ctx, F, 'special2');
      D.planeAirbrake = z === 1;
      break;
    default:
      break;
  }
}

function leverUp(ctx, D, F) {
  D.gas = false;
  D.sbBrake = false;
  D.wheelie = false;
  D.lift = 0;
  D.planeAirbrake = false;
  if (F.lever === 'plane' && now() - F.t0 < 250 && Math.abs(F.y - F.y0) < 10 * ctx.S) {
    // a tap on the throttle lever: idle ↔ full
    D.planeThr = D.planeThr > 0.5 ? 0 : 1;
  }
}

// ------------------------------------------------------------------------------------------------
// rings: the action ring (long press / tap yourself) and the weapon ring (SB ← flick)
// ------------------------------------------------------------------------------------------------

function ringOf(ctx, D, s) {
  const V = s.vehicle;
  const P = s.player;
  const I = ctx.input;
  const cam = { icon: 'eye', label: '視点', act: () => (I.press('camera'), ctx.toast('視点を切り替え', { ms: 900 })) };
  const phone = { icon: 'phone', label: '電話', act: () => I.press('phone') };
  const gadget = { icon: 'gadget', label: 'ガジェット', act: () => openGadgetWheel(ctx, D) };
  if (V) {
    if (s.context === 'passenger' || !P.driver) return { title: '同乗', items: [null, null, null, cam, exitItem(ctx, V), null, { icon: 'weapon', label: '武器', act: () => I.press('weaponWheel') }, phone] };
    if (V.ctx === 'heli' || V.ctx === 'plane') {
      const l1 = s.labels.special1;
      const sp = l1 && l1.visible !== false && l1.label ? { icon: l1.icon || 'bolt', label: shortVerb(l1.label), act: () => I.tapFor('special1', 120) } : null;
      const rud = V.ctx === 'heli' ? { icon: D.manualRudder ? 'yaw_right' : 'yaw_left', label: D.manualRudder ? 'ラダー自動' : 'ラダー手動', act: () => ((D.manualRudder = !D.manualRudder), ctx.toast(D.manualRudder ? 'ラダー手動：左右の丸で旋回' : 'ラダー自動：機首はカメラへ', { ms: 1400 })) } : null;
      return { title: '航空機', items: [{ icon: 'radio', label: 'ラジオ', act: () => (I.press('radio'), ctx.toast('ラジオ：次の局', { ms: 1000 })) }, sp, rud, cam, exitItem(ctx, V, true), null, { icon: 'weapon', label: '武器', act: () => I.press('weaponWheel') }, phone] };
    }
    const bicycle = V.cls === 'bicycle';
    const l1 = s.labels.special1;
    const sp = l1 && l1.visible !== false && l1.label ? { icon: l1.icon || 'siren', label: shortVerb(l1.label), act: () => I.tapFor('special1', 120) } : null;
    return {
      title: '運転',
      items: [
        bicycle ? null : { icon: 'radio', label: 'ラジオ', act: () => (I.press('radio'), ctx.toast('ラジオ：次の局', { ms: 1000 })) },
        { icon: bicycle ? 'bell' : 'horn', label: bicycle ? 'ベル' : 'ホーン', act: () => I.tapFor('horn', 300) },
        bicycle ? null : { icon: 'lights', label: 'ライト', act: () => (I.press('lights'), ctx.toast('ライトを切り替え', { ms: 1000 })) },
        cam,
        exitItem(ctx, V),
        sp,
        { icon: 'weapon', label: '武器', act: () => I.press('weaponWheel') },
        phone,
      ],
    };
  }
  if (P.swimming || P.state === 'jetpack' || P.state === 'parachute' || GADGET_STATES[P.state]) return { title: 'リング', items: [cam, null, gadget, null, null, null, phone, null] };
  return {
    title: 'アクション',
    items: [
      { icon: 'emote', label: 'エモート', act: () => I.press('emote') },
      gadget,
      { icon: 'more', label: 'アイテム', act: () => ctx.unsupported() },
      cam,
      { icon: 'crouch', label: 'しゃがむ', act: () => I.tapFor('crouch', 120) },
      { icon: 'camera', label: 'フォト', act: () => ctx.unsupported() },
      { icon: 'weapon', label: '武器', ring: true, act: (r) => openWeaponRing(ctx, D, r ? r.at : null, null, r ? r.center : null) },
      phone,
    ],
  };
}

function exitItem(ctx, V, air) {
  const moving = air ? V.airborne : V.canBail;
  if (!moving) return { icon: 'exit', label: '降りる', act: () => ctx.input.tapFor('enterExit', 120) };
  return { icon: air ? 'parachute' : 'exit', label: air ? '脱出' : '飛び降りる', hold: true, tone: 'gold', act: () => ctx.input.tapFor('enterExit', 120) };
}

/** the game's gadget wheel: tap the gadget button when none is equipped, else hold it 0.5 s */
function openGadgetWheel(ctx, D) {
  const s = ctx.state;
  if (s && s.gadget.id) timedHold(ctx, D, 'gadget', 0.55);
  else ctx.input.tapFor('gadget', 120);
}

/**
 * openRing(spec, at {x, y} css px (the finger), fingerId | null, centre?) — a radial menu of up to
 * 8 fixed slots (clockwise from the top). With a finger still down it is a marking menu: slide
 * 36 px or more towards an item and lift; lifted without sliding it stays open for a tap.
 */
function openRing(ctx, D, spec, at, fingerId, centre) {
  closeRing(ctx, D);
  const S = ctx.S;
  const d = centre || toDesign(ctx, at.x, at.y);
  // centred on the finger where it fits; never over SB / S1 / S2 (the ring stays above them)
  const cx = clamp(d.x, 130, 230);
  const cy = clamp(d.y, 330, 570);
  const bd = el('a-ring-bd', ctx.root);
  const title = el('a-ring-t', ctx.root);
  title.textContent = spec.title || '';
  const c = ctx.pos(cx, cy, 'c');
  title.style.left = c.x + 'px';
  title.style.top = c.y + 'px';
  const dot = el('a-ring-o', ctx.root);
  dot.style.left = at.x + 'px';
  dot.style.top = at.y + 'px';
  dot.style.display = fingerId !== null && fingerId !== undefined ? '' : 'none';
  const btns = [];
  const R = {
    kind: spec.title,
    at: { x: at.x, y: at.y },
    center: { x: cx, y: cy },
    finger: fingerId,
    items: spec.items,
    sel: -1,
    selT: 0,
    ctx0: ctx.state ? ctx.state.context : '',
    btns,
    pts: [],
    choose(i) {
      const it = R.items[i];
      closeRing(ctx, D);
      if (it && typeof it.act === 'function') it.act(R);
    },
    track(x, y) {
      const dx = x - R.at.x;
      const dy = y - R.at.y;
      let sel = -1;
      // the finger on an item: that one; else the direction it went (36 px or more)
      R.pts.forEach((p, i) => {
        if (p && sel < 0 && Math.hypot(x - p.x, y - p.y) < 34 * S) sel = i;
      });
      if (sel < 0 && Math.hypot(dx, dy) >= 36 * S) {
        const a = Math.atan2(dy, dx);
        let best = Infinity;
        R.items.forEach((it, i) => {
          if (!it) return;
          const ai = -Math.PI / 2 + (i * Math.PI) / 4;
          let df = Math.abs(a - ai) % (2 * Math.PI);
          if (df > Math.PI) df = 2 * Math.PI - df;
          if (df < best) {
            best = df;
            sel = i;
          }
        });
      }
      if (sel !== R.sel) {
        R.sel = sel;
        R.selT = now();
        btns.forEach((b, i) => b && b.set({ on: i === sel }));
      }
    },
    tick() {
      const it = R.sel >= 0 ? R.items[R.sel] : null;
      btns.forEach((b, i) => {
        if (!b) return;
        if (it && it.hold && i === R.sel && R.finger !== null) b.ring(Math.min(1, (now() - R.selT) / BAIL_HOLD_MS));
        else if (i !== R.held) b.ring(-1);
      });
    },
    release(x, y, cancel) {
      R.finger = null;
      dot.style.display = 'none';
      if (cancel) return;
      R.track(x, y);
      if (R.sel < 0) return; // lifted without sliding: stays open for a tap
      const it = R.items[R.sel];
      if (it.hold && now() - R.selT < BAIL_HOLD_MS) {
        ctx.toast('長押しで「' + it.label + '」', { ms: 1200 });
        btns.forEach((b) => b && b.set({ on: false }));
        R.sel = -1;
        return;
      }
      R.choose(R.sel);
    },
    nodes: [bd, title, dot],
  };
  spec.items.forEach((it, i) => {
    if (!it) {
      btns.push(null);
      R.pts.push(null);
      return;
    }
    const a = -Math.PI / 2 + (i * Math.PI) / 4;
    R.pts.push(ctx.pos(cx + Math.cos(a) * RING_R, cy + Math.sin(a) * RING_R, 'c'));
    const b = ctx.button({
      id: 'ring-' + i,
      x: cx + Math.cos(a) * RING_R,
      y: cy + Math.sin(a) * RING_R,
      size: 56,
      anchor: 'c',
      icon: it.icon,
      label: it.label,
      tone: it.tone || null,
      cls: 'a-ringbtn a-pop',
      ring: !!it.hold,
      holdMs: BAIL_HOLD_MS,
      tap: it.hold ? () => ctx.toast('長押しで「' + it.label + '」', { ms: 1200 }) : () => R.choose(i),
      hold: it.hold ? () => R.choose(i) : undefined,
    });
    btns.push(b);
  });
  bd.addEventListener('pointerup', (ev) => {
    if (ev.target === bd && R.finger === null) closeRing(ctx, D);
  });
  bd.addEventListener('pointerdown', (ev) => ev.preventDefault());
  D.ring = R;
  ctx.input.vibrate(8);
  return R;
}

function closeRing(ctx, D) {
  const R = D.ring;
  if (!R) return;
  D.ring = null;
  R.btns.forEach((b) => b && b.remove());
  R.nodes.forEach((n) => n.remove());
}

/** SB ← (or the action ring's 武器): the weapons owned, chosen like the action ring */
function openWeaponRing(ctx, D, at, fingerId, centre) {
  const s = ctx.state;
  if (!s) return false;
  if (s.context !== 'foot' || s.player.swimming) {
    if (s.vehicle) ctx.input.press('weaponWheel');
    return false;
  }
  const owned = (s.weapon.owned || []).slice(0, 8);
  if (owned.length < 2) {
    ctx.toast('武器なし', { ms: 1000 });
    D.sbC.node.classList.remove('a-shake');
    void D.sbC.node.offsetWidth;
    D.sbC.node.classList.add('a-shake');
    return false;
  }
  const items = owned.map((id) => ({
    icon: wIcon(id),
    label: WNAME[id] || id,
    on: id === s.weapon.id,
    act: () => pickWeapon(ctx, D, id),
  }));
  // spread up to 4 items over every other slot so they stay far apart
  const slots = new Array(8).fill(null);
  if (items.length <= 4) items.forEach((it, i) => (slots[i * 2] = it));
  else items.forEach((it, i) => (slots[i] = it));
  const p = at || ctx.pos(centre ? centre.x : 195, centre ? centre.y : 470, 'c');
  const R = openRing(ctx, D, { title: '武器', items: slots }, p, fingerId, centre);
  R.btns.forEach((b, i) => b && slots[i] && slots[i].on && b.set({ tone: 'coral' }));
  return true;
}

/** equip a weapon with the real next / prev buttons, one press per frame until it is in hand */
function pickWeapon(ctx, D, id) {
  const s = ctx.state;
  const owned = s.weapon.owned || [];
  const i = owned.indexOf(s.weapon.id);
  const j = owned.indexOf(id);
  if (i < 0 || j < 0 || i === j) return;
  const n = owned.length;
  const fwd = (j - i + n) % n;
  const back = (i - j + n) % n;
  D.wantW = { id, dir: fwd <= back ? 'weaponNext' : 'weaponPrev', n: Math.min(fwd, back) + 1, wait: 0 };
  ctx.toast((WNAME[id] || id) + 'を持った', { ms: 1000 });
}

// ------------------------------------------------------------------------------------------------
// applying the choice to the buttons (hysteresis, locks, fades)
// ------------------------------------------------------------------------------------------------

function sbCategory(v) {
  if (!v) return '';
  if (v.tone === 'coral') return 'atk';
  if (v.tone === 'cyan') return 'world';
  if (v.yellow) return 'urgent';
  return 'move';
}

function renderSB(ctx, D, v) {
  D.sbC.set({
    icon: v.icon,
    label: v.label,
    tone: v.tone || null,
    dim: !!v.dim,
    off: !!v.off,
    badge: v.badge || '',
    cls: 'a-sb' + (v.yellow ? ' a-yel' : '') + (v.blink ? ' a-blink' : '') + (v.holdRim ? ' a-holdrim' : ''),
  });
}

/** applySB(…, atDown): at a press, a change still waiting for its frame is applied unguarded */
function applySB(ctx, D, s, raw, atDown) {
  const cur = D.sb;
  if (cur && raw.key === cur.key) {
    // same verb: refresh what changes inside it (ammo, rim, tag …)
    if (!D.F || D.F.verb === cur) D.sb = raw;
    renderSB(ctx, D, D.F && D.F.verb ? Object.assign({}, D.F.verb, { badge: raw.badge }) : raw);
    D.pendKey = null;
    return;
  }
  if (D.F || (now() < D.sbUnlockAt && D.frame < D.sbUnlockFrame)) return; // locked under the finger (and 80 ms after)
  if (D.pendKey !== raw.key) {
    D.pendKey = raw.key;
    D.pendT = s.t;
  }
  let need = 0;
  const rawOffer = !!raw.offer;
  const curOffer = !!(cur && cur.offer);
  if (rawOffer && !curOffer && cur && cur.idle) need = TAKE_S;
  else if (curOffer && raw.idle) need = KEEP_S;
  if (s.t - D.pendT < need) return;
  D.sbPrev = cur;
  D.sb = raw;
  if (!atDown) {
    D.sbChangedAt = now();
    D.sbChangedFrame = D.frame;
  }
  D.pendKey = null;
  renderSB(ctx, D, raw);
  if (cur && sbCategory(cur) !== sbCategory(raw)) ctx.input.vibrate(8);
}

function applySub(ctx, D, slot, v) {
  const c = D[slot + 'C'];
  const cur = D[slot];
  if (D[slot + 'F']) {
    // a finger is on it: it keeps its verb until lifted
    if (v && cur && v.key === cur.key) {
      D[slot] = v;
      c.set({ on: !!v.on, badge: v.badge || '' });
    }
    return;
  }
  if (!v) {
    if (cur) {
      D[slot] = null;
      c.node.classList.add('a-out');
      clearTimeout(D[slot + 'Out']);
      D[slot + 'Out'] = setTimeout(() => {
        if (!D[slot]) c.show(false);
        c.node.classList.remove('a-out');
      }, SUB_FADE_MS);
    }
    return;
  }
  if (cur && cur.key === v.key) {
    D[slot] = v;
    c.set({ on: !!v.on, badge: v.badge || '' });
    return;
  }
  D[slot] = v;
  clearTimeout(D[slot + 'Out']);
  c.node.classList.remove('a-out');
  c.set({
    icon: v.icon,
    label: v.label,
    tone: v.tone || null,
    on: !!v.on,
    badge: v.badge || '',
    cls: 'a-sub' + (v.yellow ? ' a-yel' : '') + (v.blink ? ' a-blink' : '') + (v.holdMs ? ' a-holdrim' : ''),
    ring: !!(v.holdTap || v.gadget),
    holdMs: v.holdMs || 400,
  });
  if (!c.visible || !cur) {
    c.show(true);
    D[slot + 'At'] = now();
    D[slot + 'AtF'] = D.frame;
    c.node.classList.remove('a-pop');
    void c.node.offsetWidth;
    c.node.classList.add('a-pop');
  }
}

/** sub button gestures, dispatched to the verb it shows now */
function subHandlers(ctx, D, slot) {
  const st = { ign: false, timer: 0, done: false, held: [] };
  const F = { held: st.held };
  return {
    down(e) {
      const v = D[slot];
      st.ign = !v || (now() - (D[slot + 'At'] || 0) < SUB_SAFE_MS && D.frame - (D[slot + 'AtF'] || 0) < frames(SUB_SAFE_MS));
      st.done = false;
      if (st.ign) return;
      D[slot + 'F'] = v;
      const s = ctx.state;
      if (v.punch || v.combat) {
        D.lastAttackT = s.t;
        enterCombat(D, s);
      }
      if (v.axis) {
        ctx.input.axis(v.axis[0], v.axis[1]);
        return;
      }
      if (v.btn) {
        if (v.holdMs) {
          st.timer = setTimeout(() => {
            if (D[slot + 'F'] === v) {
              fHold(ctx, F, v.btn);
              st.done = true;
            }
          }, v.holdMs);
        } else fHold(ctx, F, v.btn);
        return;
      }
      if (v.tap && !v.gadget) {
        ctx.input.tapFor(v.tap, 120);
        if (v.reload) {
          D.reloading = true;
          D.reloadAt = s.t;
        }
      }
    },
    up(e) {
      clearTimeout(st.timer);
      const v = D[slot + 'F'];
      D[slot + 'F'] = null;
      if (st.ign || !v) return;
      if (v.axis) ctx.input.axis(v.axis[0], 0);
      if (v.btn && v.holdMs && !st.done && e.type !== 'cancel') ctx.toast('長押しで「' + v.label + '」', { ms: 1100 });
      fReleaseAll(ctx, F);
    },
    tap() {
      const v = D[slot];
      if (st.ign || !v) return;
      if (v.gadget) ctx.input.tapFor('gadget', 120);
      else if (v.holdTap) ctx.toast(v.tapToast || '長押しで「' + v.label + '」', { ms: 1100 });
    },
    hold() {
      const v = D[slot];
      if (st.ign || !v) return;
      if (v.holdTap) ctx.input.tapFor(v.holdTap, 120);
      else if (v.gadget) openGadgetWheel(ctx, D);
    },
  };
}

// ------------------------------------------------------------------------------------------------
// ？ help: the controls for the situation now
// ------------------------------------------------------------------------------------------------

function help(s) {
  const L = [];
  const V = s && s.vehicle;
  const P = s && s.player;
  L.push(['右下の大きな丸', 'おまかせボタン：いま一番やりたい動作（中身が場面で変わる）']);
  if (V && V.ctx === 'heli') {
    L.push(['丸を押す', '上昇（押したまま↓へずらす＝下降、離す＝ホバリング）']);
    L.push(['左半分をなぞる', '前後左右に傾けて進む']);
    L.push(['右半分をドラッグ', 'カメラ。機首は自動でカメラの向きへ']);
    L.push(['着地すると', '左に「降りる」']);
    L.push(['何もない所を長押し', 'リング：脱出（長押し）・ラダー手動・視点・ラジオ']);
  } else if (V) {
    const bicycle = V.cls === 'bicycle';
    const gas = bicycle ? 'こぐ（押したまま↓＝ブレーキ）' : V.ctx === 'boat' ? 'アクセル（押している間）' : V.ctx === 'bike' ? 'アクセル（押したまま↓＝ドリフト、↑＝ウィリー）' : 'アクセル（押したまま↓＝ドリフト' + (V.nitro ? '、↑＝ニトロ' : '') + '）';
    L.push(['丸を押す', gas]);
    L.push(['左半分をなぞる', 'ハンドル。上＝' + (bicycle ? 'こぐ' : 'アクセル') + '、下＝ブレーキ→バック']);
    L.push(['止まりかけると', '左に「降りる」']);
    L.push(['走りながら降りる', '何もない所を長押し→リングの「飛び降りる」を長押し']);
    if (!bicycle) L.push(['丸を←にはらう', 'ラジオ（次の局）']);
    L.push([bicycle ? '自転車をタップ' : '自分の車をタップ', bicycle ? 'ベル' : 'ホーン']);
  } else if (P && P.swimming) {
    L.push(['丸', '水面：タップ＝潜る（押し続けると深く）。水中：押す＝潜る、押したまま↑＝浮上、離す＝ゆっくり浮く']);
    L.push(['左半分をなぞる', '泳ぐ（大きく動かし続けると速く泳ぐ）']);
    L.push(['ボートの近く', '丸が「乗る」']);
  } else if (P && P.state === 'jetpack') {
    L.push(['丸', '押す＝上昇、押したまま↓＝下降、離す＝待機。縁＝燃料']);
    L.push(['左の小さい丸', 'ブースト（押している間）']);
    L.push(['上の小さい丸', '止める']);
  } else if (P && P.state === 'parachute') {
    L.push(['丸', 'フレア（押している間、減速）']);
    L.push(['左の小さい丸', '長押しで切り離す']);
  } else {
    L.push(['左半分をなぞる', '移動（大きく動かし続けるとダッシュ）']);
    L.push(['右半分をドラッグ', 'カメラ（2本指でつまむ＝視点の切り替え）']);
    L.push(['丸を↑↓←にはらう', '↑ジャンプ ↓しゃがむ ←武器リング']);
    L.push(['銃・バットを持つと', '丸＝撃つ／振る（押すと自動で構える）。乗る・拾うは左の小さい丸']);
    L.push(['人の前（素手）', '左の小さい丸＝殴る。殴ると戦闘モード（自動で構える）']);
    L.push(['何もない所を長押し', 'アクションリング（自分をタップでも）']);
  }
  L.push('小さい丸は使える時だけ出ます（左＝もうひとつの動作、上＝リロード・ガジェット・やめる）');
  return L;
}

// ------------------------------------------------------------------------------------------------
// the skin
// ------------------------------------------------------------------------------------------------

registerSkin({
  id: 'A',
  letter: 'A',
  name: 'おまかせボタン',
  short: 'おまかせ',
  ghost: 'none',
  // tests: which element is what in the room's foundation check (tools/uitest/check_room.mjs):
  // jump = a flick ↑ on SB (with or without a weapon), 乗る / 降りる on SB or S1, whichever shows it
  probe: { jump: 'sb^', attack: null, ride: '.ut-skin-A [aria-label="乗る"]', exit: '.ut-skin-A [aria-label="降りる"]' },
  help,

  mount(ctx) {
    const D = ctx.data;
    Object.assign(D, {
      F: null,
      sb: null,
      sbPrev: null,
      sbChangedAt: 0,
      sbChangedFrame: 0,
      sbUnlockAt: 0,
      sbUnlockFrame: 0,
      frame: 0,
      pendKey: null,
      pendT: 0,
      s1: null,
      s2: null,
      s1F: null,
      s2F: null,
      combatUntil: -Infinity,
      combat: false,
      lastAttackT: -Infinity,
      aimOwned: false,
      aimSince: 0,
      aimUntil: 0,
      timed: [],
      queue: [],
      wantW: null,
      ring: null,
      gas: false,
      sbBrake: false,
      wheelie: false,
      lift: 0,
      flare: false,
      planeThr: 0,
      planeAirbrake: false,
      manualRudder: false,
      exitOn: false,
      slowT: 0,
      stillT: 0,
      still: false,
      sprint: false,
      dragT: 0,
      fullT: 0,
      walking: false,
      reloadAt: -Infinity,
      reloading: false,
      reloadShown: false,
      lookT: 0,
      pinchT: 0,
      pinchRef: 1,
      lastCtx: '',
      noWeaponToast: false,
      airVeh: null,
      bail: null,
      chuteQ: 0,
      toastY: null,
    });
    const style = document.createElement('style');
    style.textContent = CSS;
    ctx.root.appendChild(style);
    D.dash = el('a-dash', ctx.root);
    D.mark = el('a-mark', ctx.root);
    D.mark.appendChild(document.createElement('i'));
    D.mark2 = el('a-mark w', ctx.root);
    D.mark2.appendChild(document.createElement('i'));

    D.rim = ctx.ring({ id: 'rim', x: SBP.x, y: SBP.y, anchor: 'rb', size: RIM, value: 0, hidden: true });
    D.rim.show(false);
    D.tickUp = ctx.label({ id: 'tick-up', x: SBP.x, y: 676, anchor: 'rb', text: '', align: 'center', hidden: true });
    D.tickDn = ctx.label({ id: 'tick-dn', x: SBP.x, y: 800, anchor: 'rb', text: '', align: 'center', hidden: true });
    D.tickUp.show(false);
    D.tickDn.show(false);
    D.tag = ctx.label({ id: 'tag', x: TAGP.x, y: TAGP.y, anchor: TAGP.anchor, text: '', align: 'right', hidden: true });
    D.tag.show(false);

    D.sbC = ctx.button(
      Object.assign({}, SBP, {
        id: 'sb',
        icon: 'jump',
        label: 'ジャンプ',
        dim: true,
        cls: 'a-sb',
        flashOnChange: true,
        down: (e) => sbDown(ctx, D, e),
        move: (e) => sbMove(ctx, D, e),
        up: (e) => sbUp(ctx, D, e),
      })
    );
    for (const slot of ['s1', 's2']) {
      const h = subHandlers(ctx, D, slot);
      D[slot + 'C'] = ctx.button(Object.assign({}, slot === 's1' ? S1P : S2P, { id: slot, icon: 'dot', label: '', cls: 'a-sub', hidden: true, holdMs: 400, ring: false, down: h.down, up: h.up, tap: h.tap, hold: h.hold }));
      D[slot + 'C'].show(false);
    }

    // the invisible stick: starts where the thumb lands (left half below the radar), full at
    // 56 px, the origin follows past 1.2 × that; dash and pedals are this skin's own
    ctx.setStick({
      radius: 56,
      dead: 0.14,
      follow: 1.2,
      sprint: false,
      pedals: false,
      ghost: 'none',
      onChange(nx) {
        // parachute flare (SB held) = the stick pulled back, whatever the thumb does
        if (D.flare && ctx.state && ctx.state.player.state === 'parachute') ctx.input.move(nx, -1);
      },
    });
    ctx.edgeIgnore(14);
    ctx.setLook({
      onMove(dx, dy, e) {
        if (D.ring && D.ring.finger === e.id) {
          D.ring.track(e.x, e.y);
          return true; // a finger choosing in the ring does not turn the camera
        }
        D.lookT = now();
        return false;
      },
    });
    const worldTap = (e) => {
      const s = ctx.state;
      if (D.ring) return;
      // tap yourself (on foot) = action ring
      if (s && s.context === 'foot' && !s.vehicle && s.player.pos && !D.combat) {
        const p = ctx.project(s.player.pos, 1.0);
        if (p && Math.hypot(p.x - e.x, p.y - e.y) < 46 * ctx.S) {
          openRing(ctx, D, ringOf(ctx, D, s), { x: e.x, y: e.y }, null);
          return;
        }
      }
      // in a fight a tap on someone locks on (the game locks taps while aiming)
      if (D.combat && s && s.context === 'foot' && !D.aimOwned) {
        aimOn(ctx, D);
        aimLater(ctx, D, AIM_AFTER_S);
        D.queue.push({ frames: 2, fn: () => ctx.input.tap(e.x, e.y) });
        return;
      }
      ctx.input.tap(e.x, e.y);
    };
    D.zoneRingSpec = {
      tap: worldTap,
      holdMs: RING_MS,
      hold: (e) => {
        const s = ctx.state;
        if (!s || D.combat || D.ring) return;
        openRing(ctx, D, ringOf(ctx, D, s), { x: e.x, y: e.y }, e.id);
      },
      up: (e) => {
        if (e.type === 'cancel' && D.ring && D.ring.finger === e.id) D.ring.release(e.x, e.y, true);
      },
      release: (e) => {
        if (D.ring && D.ring.finger === e.id) D.ring.release(e.x, e.y, false);
      },
    };
    D.zoneFightSpec = { tap: worldTap };
    D.zoneMode = 'ring';
    ctx.zone('right', D.zoneRingSpec);
    ctx.zone('left', { tap: worldTap });
    ctx.zone('pinch', ({ scale }) => {
      const t = now();
      if (t - D.pinchT > 350) D.pinchRef = scale;
      D.pinchT = t;
      if (Math.abs(Math.log(scale / D.pinchRef)) > 0.22) {
        D.pinchRef = scale;
        ctx.input.press('camera');
        ctx.toast('視点を切り替え', { ms: 800 });
      }
    });
    // the HUD stack (prompt, subtitles, radio pop-up) stays above the tag over SB (y 588 ± 15)
    ctx.controlsHeight(282);
    renderSB(ctx, D, { icon: 'jump', label: 'ジャンプ', dim: true });
  },

  update(s, dt, ctx) {
    const D = ctx.data;
    const P = s.player;
    const V = s.vehicle;
    const I = ctx.input;
    const t = now();
    D.frame++;

    // ---- context changes: nothing carries over (a press that got you in does not drive) ----
    if (s.context !== D.lastCtx) {
      if (D.lastCtx) {
        if (D.F && D.F.ctx && D.F.ctx !== s.context) {
          clearTimeout(D.F.timer);
          fReleaseAll(ctx, D.F);
          D.F.state = 'ignored';
        }
        D.gas = D.sbBrake = D.wheelie = D.flare = false;
        D.lift = 0;
        D.exitOn = false;
        D.slowT = 0;
        if (D.ring) closeRing(ctx, D);
        // out of an aircraft high in the air: falling, not "next to a heli" (no 乗る back in)
        if (s.context === 'foot' && D.airVeh) D.bail = { veh: D.airVeh, t: s.t, gt: 0, onTop: false };
      }
      D.lastCtx = s.context;
    }
    D.airVeh = V && (V.ctx === 'heli' || V.ctx === 'plane') && V.altitude > 4 ? V.entity : null;
    if (D.bail) {
      const B = D.bail;
      const hv = B.veh;
      if (s.context !== 'foot' || P.state !== 'foot' || P.swimming || s.t - B.t > 30 || !hv || !hv.pos || !P.pos) D.bail = null;
      else {
        // the game may put the player on the machine's roof first: standing there is not landing
        // (SB = ジャンプ to step off, the machine's 乗る on S1); landing anywhere else ends it
        const onIt = Math.hypot(P.pos.x - hv.pos.x, P.pos.z - hv.pos.z) < 5 && P.pos.y > hv.pos.y - 1;
        B.gt = P.grounded ? B.gt + dt : 0;
        B.onTop = B.gt > 0.25 && onIt;
        if (B.gt > 0.4 && !onIt) D.bail = null;
      }
    }
    // a パラシュート press made before the game offered it: given as soon as the game does
    if (D.chuteQ) {
      const lj = s.labels.jump;
      if (lj && lj.label === 'パラシュート' && lj.visible !== false && P.state === 'foot') {
        I.tapFor('jump', 150);
        D.chuteQ = 0;
      } else if (!D.bail || s.t - D.chuteQ > 5) D.chuteQ = 0;
    }
    if (D.ring && D.ring.ctx0 !== s.context) closeRing(ctx, D);

    // ---- fight mode: own attack, getting hurt (enter at once, leave after 8 s) ----
    if (s.combat.sinceHurt < 0.3) enterCombat(D, s);
    if (!P.onFoot && !V) D.combatUntil = Math.min(D.combatUntil, s.t + 1);
    // … sooner when nobody is around for 3 s, at once after a jump across the map (a reset / 場所)
    if (s.t < D.combatUntil && !s.near.npc && s.t - D.lastAttackT > 3 && s.combat.sinceHurt > 3) D.combatUntil = s.t;
    if (P.pos) {
      if (D.lastPos && Math.hypot(P.pos.x - D.lastPos.x, P.pos.z - D.lastPos.z) > 15) D.combatUntil = -Infinity;
      D.lastPos = { x: P.pos.x, z: P.pos.z };
    }
    D.combat = s.t < D.combatUntil && s.context === 'foot';
    const zm = D.combat ? 'fight' : 'ring';
    if (zm !== D.zoneMode) {
      D.zoneMode = zm;
      ctx.zone('right', zm === 'fight' ? D.zoneFightSpec : D.zoneRingSpec);
    }

    // ---- standing still (low-priority offers take SB only then) ----
    const st = ctx.stick;
    const moving = P.speed > 0.8 || (st.active && Math.hypot(st.x, st.y) > 0.2);
    D.stillT = moving ? 0 : D.stillT + dt;
    D.still = D.stillT > 0.25;

    // ---- dash: push and keep pushing (0.3 s dragging the origin, or 0.6 s full in any direction) ----
    const footish = s.context === 'foot' && (P.state === 'foot' || P.swimming);
    const mag = Math.hypot(st.x, st.y);
    if (st.active && footish) {
      if (!D.walking && mag > 0.15) {
        D.walking = true;
        I.vibrate(6);
      }
      D.dragT = st.raw > 1.08 ? D.dragT + dt : 0;
      D.fullT = mag > 0.9 ? D.fullT + dt : 0;
      if (!D.sprint && (D.dragT > 0.3 || D.fullT > 0.6)) {
        D.sprint = true;
        I.hold('sprint', true);
        I.vibrate(12);
      } else if (D.sprint && mag < 0.5) {
        D.sprint = false;
        I.hold('sprint', false);
      }
    } else {
      D.walking = false;
      D.dragT = D.fullT = 0;
      if (D.sprint) {
        D.sprint = false;
        I.hold('sprint', false);
      }
    }
    D.dash.classList.toggle('on', D.sprint && P.sprinting !== false);

    // ---- vehicles: pedals from the stick (dead ±0.30, full at 0.80) mixed with SB ----
    const outAxis = (name, v) => {
      if (I.getAxis(name) !== v) I.axis(name, v);
    };
    const ground = V && GROUND[s.context] && P.driver;
    if (ground) {
      const sy = st.active ? st.y : 0;
      const tStick = sy > 0.3 ? Math.min(1, (sy - 0.3) / 0.5) : 0;
      const bStick = sy < -0.3 ? Math.min(1, (-sy - 0.3) / 0.5) : 0;
      outAxis('throttle', Math.max(tStick, D.gas ? 1 : 0));
      outAxis('brake', Math.max(bStick, D.sbBrake ? 1 : 0));
      // two-wheelers: the stick does not lean the rider on the ground (only in the air)
      let pitch = 0;
      if (s.context === 'bike') {
        const ay = Math.abs(sy);
        const lean = ay > 0.25 ? (Math.sign(sy) * (ay - 0.25)) / 0.75 : 0;
        const air = V.altitude > 1.4;
        pitch = (air ? 0 : lean) + (D.wheelie ? 1 : 0);
      }
      outAxis('pitch', pitch);
    } else if (V && s.context === 'plane' && P.driver) {
      outAxis('throttle', D.planeThr);
      outAxis('brake', D.planeAirbrake ? 1 : 0);
      outAxis('pitch', 0);
    } else {
      outAxis('throttle', 0);
      outAxis('brake', 0);
      outAxis('pitch', 0);
    }
    // heli: the lever (lift) and the automatic rudder (nose turns to where the camera looks)
    if (V && s.context === 'heli' && P.driver) {
      outAxis('lift', D.lift);
      let yaw = 0;
      if (!D.manualRudder && V.airborne && t - D.lookT > 150 && V.entity) {
        // where is the nose on screen? left of the middle → turn right (yaw +1), and the other way;
        // nose behind the camera: turn the shorter way round (judged from the tail)
        const e = V.entity;
        const fy = Number.isFinite(e.yaw) ? e.yaw : 0;
        const fx = Math.sin(fy) * 40;
        const fz = Math.cos(fy) * 40;
        const pn = ctx.project({ x: e.pos.x + fx, y: e.pos.y, z: e.pos.z + fz }, 0);
        if (pn) {
          yaw = clamp((ctx.W / 2 - pn.x) / (ctx.W * 0.25), -1, 1);
          if (Math.abs(yaw) < 0.05) yaw = 0;
        } else {
          const pt = ctx.project({ x: e.pos.x - fx, y: e.pos.y, z: e.pos.z - fz }, 0);
          yaw = pt && pt.x < ctx.W / 2 ? -1 : 1;
        }
      }
      if (!D.manualRudder) outAxis('yaw', yaw);
    } else {
      outAxis('lift', 0);
      if (!D.s1F && !D.s2F) outAxis('yaw', 0);
    }
    // parachute flare
    if (P.state === 'parachute' && D.flare) I.move(st.active ? st.x : 0, -1);
    else if (D.flareWas) I.move(st.active ? st.x : 0, st.active ? st.y : 0);
    D.flareWas = P.state === 'parachute' && D.flare;

    // ---- 降りる appears when slow (< 4 m/s for 0.4 s; boats < 3) and goes above 6 m/s ----
    if (ground) {
      const slow = V.speed < (s.context === 'boat' ? 3 : 4);
      D.slowT = slow ? D.slowT + dt : 0;
      if (V.health < 0.25) D.exitOn = true;
      else if (D.slowT >= 0.4) D.exitOn = true;
      else if (V.speed > 6) D.exitOn = false;
    }

    // ---- the gun / fists stance (aim held by the skin) ----
    const W = s.weapon;
    const fighting = D.F && D.F.state === 'held' && D.F.verb && D.F.verb.type === 'attack';
    if (D.combat && (W.kind === 'fists' || W.kind === 'melee') && s.near.npc && P.state === 'foot') aimOn(ctx, D);
    else if (D.aimOwned && !fighting && D.aimUntil === Infinity) aimLater(ctx, D, 0.3);
    aimTick(ctx, D, s);

    // ---- quiet reload: 1.5 s without firing, magazine under half, rounds to spare ----
    if (D.reloading && (!W.needsReload || s.t - D.reloadAt > 3)) D.reloading = false;
    if (s.context === 'foot' && P.state === 'foot' && W.kind === 'ranged' && W.needsReload && W.canReload && W.mag > 0 && W.clip / W.mag < 0.5 && s.t - D.lastAttackT > 1.5 && !fighting && !D.reloading) {
      I.tapFor('reload', 120);
      D.reloading = true;
      D.reloadAt = s.t;
    }

    // ---- weapon ring choice: real next / prev presses until the weapon is in hand ----
    if (D.wantW) {
      const w = D.wantW;
      if (W.id === w.id || w.n <= 0 || s.context !== 'foot') D.wantW = null;
      else if (w.wait-- <= 0) {
        I.press(w.dir);
        w.n--;
        w.wait = 1;
      }
    }

    // ---- swimming: a press that ended the dive near the surface dives again ----
    const SF = D.F;
    if (SF && SF.redive && SF.state === 'lever' && SF.lever === 'swim') {
      if (P.swimming && !P.diving && SF.held.indexOf('crouch') >= 0) {
        SF.redive = false;
        fUnhold(ctx, SF, 'crouch');
        D.queue.push({ frames: 2, fn: () => D.F === SF && SF.zone !== -1 && fHold(ctx, SF, 'crouch') });
      } else if (P.diving && s.t - (SF.tg || (SF.tg = s.t)) > 0.3) SF.redive = false;
    }

    // ---- a held trigger on a single-shot gun: press again (the game needs the button up between) ----
    if (D.F && D.F.semi && D.F.state === 'held' && s.t >= D.F.nextShot && !I.isHeld('attack')) {
      I.tapFor('attack', 60);
      D.F.nextShot = s.t + SEMI_S;
    }

    // ---- timed holds and frame-delayed actions ----
    if (D.timed.length) {
      D.timed = D.timed.filter((h) => {
        if (s.t >= h.until) {
          I.hold(h.name, false);
          return false;
        }
        return true;
      });
    }
    if (D.queue.length) {
      D.queue = D.queue.filter((q) => {
        if (--q.frames > 0) return true;
        q.fn();
        return false;
      });
    }

    // toasts sit under the HUD's top-right block (see TOAST_Y); kept in a CSS variable so the
    // framework's own toasts (このテストでは未対応) land there too
    const ty = Math.round(ctx.pos(195, TOAST_Y, 'c').y - 16);
    if (ty !== D.toastY) {
      D.toastY = ty;
      ctx.root.style.setProperty('--a-toast-y', ty + 'px');
    }

    // ---- the three buttons ----
    const sbRaw = chooseSB(ctx, D, s);
    applySB(ctx, D, s, sbRaw);
    const sb = D.sb || sbRaw;
    applySub(ctx, D, 's1', chooseS1(ctx, D, s, sb));
    applySub(ctx, D, 's2', chooseS2(ctx, D, s, sb));

    // SB rim (magazine, fuel, oxygen, nitro, throttle) and the press ring (hold offers, charge)
    const rim = sb.rim;
    if (rim) {
      D.rim.set({ value: rim.value, color: rim.color });
      D.rim.show(true);
    } else D.rim.show(false);
    const F = D.F;
    if (F && F.state === 'held' && F.verb && F.verb.holdMs && !F.holdDone) D.sbC.ring(Math.min(1, (t - (F.holdStart || t)) / (F.verb.holdMs - (F.verb.instant ? 0 : WIN_MS))));
    else if (F && F.state === 'held' && F.charge) D.sbC.ring(Math.min(1, (t - F.tc) / 450));
    else if (sb.offer && sb.offer.hold > 0 && s.near.holdProgress > 0) D.sbC.ring(s.near.holdProgress);
    else if (!F) D.sbC.ring(-1);

    // ↑ / ↓ slide hints for levers (hidden when S2 sits there)
    const showUp = !!(sb.type === 'lever' && sb.up && !D.s2);
    const showDn = !!(sb.type === 'lever' && sb.dn);
    D.tickUp.set({ text: showUp ? '↑ ' + sb.up : '' });
    D.tickUp.show(showUp);
    D.tickDn.set({ text: showDn ? '↓ ' + sb.dn : '' });
    D.tickDn.show(showDn);

    // the tag: what the cyan button does (not in a fight)
    let tag = null;
    let tagTone = null;
    let target = null;
    let target2 = null;
    if (!D.combat && s.context === 'foot') {
      if (sb.offer) {
        tag = sb.tag;
        tagTone = sb.tagTone;
        target = sb.target;
      } else if (D.s1 && D.s1.offer) {
        tag = tagFor(D.s1.offer);
        tagTone = D.s1.offer.crime ? 'coral' : D.s1.offer.hold > 0 ? 'gold' : null;
        target2 = D.s1.target;
      }
    }
    D.tag.set({ text: tag || '', tone: tagTone || null });
    D.tag.show(!!tag);
    // world markers: cyan chevron over SB's target, white over S1's
    placeMark(ctx, D.mark, target);
    placeMark(ctx, D.mark2, target2);

    if (D.ring) D.ring.tick();
  },

  unmount(ctx) {
    const D = ctx.data;
    if (D.F) {
      clearTimeout(D.F.timer);
    }
    clearTimeout(D.s1Out);
    clearTimeout(D.s2Out);
    closeRing(ctx, D);
  },
});

function placeMark(ctx, node, target) {
  if (!target || !target.pos) {
    node.style.display = 'none';
    return;
  }
  // people stand on their feet, vehicles sit on their middle, pickups / props around knee to waist
  const lift = target.type === 'npc' ? 2.15 : target.type === 'vehicle' || (target.def && target.def.class) ? 1.9 : target.type === 'pickup' ? 0.8 : 1.1;
  const p = ctx.project(target.pos, lift);
  if (!p) {
    node.style.display = 'none';
    return;
  }
  node.style.display = 'block';
  node.style.left = p.x.toFixed(1) + 'px';
  node.style.top = p.y.toFixed(1) + 'px';
}
