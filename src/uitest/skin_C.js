// MUGEN CITY — UI test room, skin C「指ことば」(concept C).
//
// No control buttons on the screen. The left half is an invisible stick (a dot and a thin line
// show where the thumb is; pushed past its rim = dash, double tap and drag = dash at once). The
// right half is one gesture surface whose "finger words" keep the same core meaning everywhere:
//   ↑ flick = up (jump, rise, open the parachute)   ↓ flick = down (crouch, dive, cut away)
//   tap = do (punch, shoot, horn)                   hold = keep doing (charge, auto fire)
//   double tap = switch (dash lock, view)           drag = look (and aim)
// In cars, bikes and boats the lower right is an invisible pedal (press = throttle, slide up =
// nitro on nitro cars, slide down = brake / reverse, sideways = look); in the heli and the
// jetpack it is an invisible right stick (up / down = height, sideways = turn).
// Buttons appear only where the world offers something: chips in a lane under the right thumb,
// tied to their thing by a thin line (乗る, 買う, 拾う …), 降りる when the vehicle stands, the
// weapon chip (2+ weapons) and the gadget chip (one equipped). Tapping yourself (or the health
// bar) opens the self ring; tapping your vehicle (or the speedometer) opens the car ring.
//
// From the review (critique.md): crime offers need a 0.3 s hold, a gun's first tap in calm only
// raises it (safety), the parachute opens by ↑ or by its chip, touches from the side edges and
// the home bar are ignored, flicks must be fast and early (a slow drag is always a look; a look
// that turned the camera is wound back when it turns out to be a flick), a lock switch flick only
// exists while a target is locked, the caption sits under the HUD and not under the thumbs, and
// every position scales with the screen (360 × 640 included).
//
// Design: concept_C.md (+ the touchable mock cfg_C.mjs). Everything goes through ctx.input
// (G.input) and is read from the state snapshot.

import { registerSkin } from './skins.js';

// ---- geometry (mock design px, 390 × 844) ------------------------------------------------------
const STICK_ZONE = { x0: 0, x1: 195, y0: 300, y1: 812 };
const STICK_R = 56;
const LOWER_Y = 430; // below: the pedal / the right stick in vehicles and the jetpack
const HOMEBAR_Y = 812; // touches starting below are ignored
const EDGE_PX = 10; // … and those starting this close to a side edge
const LANE = { x0: 215, x1: 376, tips: [660, 600, 540] }; // chip lane on foot (arrow tips)
const VCHIP = { x: 318, tips: [500, 440] }; // chip place in vehicles
const WEAPON_P = { x: 352, y: 452 };
const GADGET_P = { x: 352, y: 396 };
const EXIT_P = { x: 340, y: 560 };
const CAP_Y = 320;

// ---- timing (ms unless noted; "whichever first" of real time and 60 fps frames) -------------------
const SLOP = 12;
const TAP_MS = 320;
const HOLD_MS = 180;
const FIRE_HOLD_MS = 230; // a still finger in 構え becomes auto fire after this
const EARLY_MS = 160; // a flick must start within this …
const FLICK_SPEED = 0.45; // … at this speed (px / ms) …
const FLICK_PX = 26; // … and travel this far (× S)
const DOUBLE_MS = 260;
const DOUBLE_PX = 40;
const PEDAL_MS = 120;
const PEDAL_SIDE = 14;
const NITRO_PX = 36;
const BRAKE_PX = 28;
const RSTICK_R = 60;
const CHUTE_CUT_S = 0.6;
const CRIME_MS = 300;
const CHIP_HOLD_MS = 400;
const LABEL_SETTLE_MS = 300;
const CHIP_NEAR_PX = 60;
const CHIP_WAIT_MS = 250;
const COMBAT_S = 6;
const STANCE_S = 6;
const SEMI_S = 0.26;
const VEH_IGNORE_S = 0.25;
const DASH_RAW = 1.15;
const DASH_S = 0.2;
const CAP_FADE_S = 6;

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const frames = (ms) => Math.ceil(ms / 16.7);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

const CRIME = /奪う|カツアゲ|あさる|物色/;
const WNAME = { fist: '素手', pistol: '拳銃', rifle: 'ライフル', bat: 'バット', knife: 'ナイフ', katana: '日本刀', smg: 'SMG', shotgun: '散弾銃', sniper: '狙撃銃', minigun: 'ミニガン', rpg: 'ロケット', grenade: '手榴弾', molotov: '火炎瓶', taser: 'テーザー' };
// a weapon this table does not know: the name the game gave it in hand (remembered once seen)
const wSeen = {};
const WICON = new Set(['fist', 'bat', 'knife', 'katana', 'pistol', 'smg', 'shotgun', 'rifle', 'sniper', 'minigun', 'rpg', 'grenade', 'molotov', 'flamethrower', 'taser', 'gravity_gun', 'paint_gun', 'water_gun', 'fire_extinguisher']);
const wIcon = (id) => (WICON.has(id) ? 'w_' + id : 'weapon');
const wName = (id, s) => WNAME[id] || (s && s.weapon.id === id && s.weapon.short) || wSeen[id] || id;
// a still press released before a control's hold fires is always its tap (no dead gap between the
// gesture's 350 ms tap limit and a 400 ms hold, and none when a busy frame delays the hold timer)
const TAP_ANY_MS = 5000;
const PRECISE = { sniper: 1, rpg: 1 };

const CSS = `
.ut-skin-C .c-svg{position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;overflow:visible}
.ut-skin-C .c-svg line{stroke-linecap:round}
.ut-skin-C .c-rip{position:absolute;width:56px;height:56px;margin:-28px 0 0 -28px;border-radius:50%;border:2px solid #F4F6FB;pointer-events:none;opacity:0}
.ut-skin-C .c-rip.on{animation:c-rip .45s ease-out forwards}
@keyframes c-rip{0%{opacity:.9;transform:scale(.45)}100%{opacity:0;transform:scale(1.2)}}
.ut-skin-C .c-rip.red{border-color:#FF3D71;background:rgba(255,61,113,.16)}
.ut-skin-C .c-rip.cyan{border-color:#2DE2E6;background:rgba(45,226,230,.16)}
.ut-skin-C .c-rip.gold{border-color:#FFD23F;background:rgba(255,210,63,.16)}
.ut-skin-C .c-rip.white{border-color:rgba(244,246,251,.8);background:rgba(244,246,251,.08)}
.ut-skin-C .c-pedal{position:absolute;width:12px;height:120px;margin:-60px 0 0 -6px;border-radius:6px;pointer-events:none;display:none;opacity:.42;
  background:linear-gradient(180deg,var(--n,rgba(244,246,251,.35)) 0 20%,#2DE2E6 20% 73.3%,#F4F6FB 73.3% 100%);box-shadow:0 0 0 1px rgba(0,0,0,.35)}
.ut-skin-C .c-pedal i{position:absolute;left:-7px;width:26px;height:26px;margin-top:-13px;border-radius:50%;background:rgba(255,255,255,.9);box-shadow:0 0 8px rgba(0,0,0,.4)}
.ut-skin-C .c-pedal.nitro i{background:#FF3D71}.ut-skin-C .c-pedal.brake i{background:#F4F6FB}.ut-skin-C .c-pedal.gas i{background:#2DE2E6}
.ut-skin-C .c-cap{position:absolute;left:0;transform:translate(-50%,-50%);display:flex;gap:6px;pointer-events:none;transition:opacity .4s;white-space:nowrap}
.ut-skin-C .c-cap span{padding:4px 8px;border-radius:10px;background:rgba(10,12,22,.62);border:1px solid rgba(255,255,255,.18);color:#F4F6FB;
  font-family:var(--mg-font);font-size:11px;font-weight:800;text-shadow:0 1px 2px rgba(0,0,0,.8)}
.ut-skin-C .c-cap span b{color:#FFD23F;font-weight:900;margin-right:4px}
.ut-skin-C .c-cap.fade{opacity:.3}
.ut-skin-C .c-hit{position:absolute;pointer-events:auto;touch-action:none;border-radius:14px;display:none}
.ut-skin-C .c-prog{position:absolute;width:64px;height:64px;margin:-32px 0 0 -32px;border-radius:50%;pointer-events:none;display:none;
  background:conic-gradient(#FF3D71 calc(var(--p,0) * 360deg),rgba(255,255,255,.16) 0);
  -webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 5px),#000 calc(100% - 4px));mask:radial-gradient(farthest-side,transparent calc(100% - 5px),#000 calc(100% - 4px))}
.ut-skin-C .ut-chip{max-width:170px}
.ut-skin-C .ut-chip span:last-child{overflow:hidden;text-overflow:ellipsis;min-width:0}
.ut-skin-C .ut-chip span.c-fit1{font-size:11.5px}
.ut-skin-C .ut-chip span.c-fit2{font-size:11px;line-height:1.08}
.ut-skin-C .ut-chip.c-hm{padding-right:30px;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Ccircle cx='8' cy='8' r='6.3' fill='none' stroke='%232DE2E6' stroke-width='2'/%3E%3Cpath d='M8 4.4V8l2.6 1.7' fill='none' stroke='%232DE2E6' stroke-width='2' stroke-linecap='round'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 10px center;background-size:14px 14px}
.ut-skin-C .ut-chip.c-hm.coral{background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Ccircle cx='8' cy='8' r='6.3' fill='none' stroke='%23FF3D71' stroke-width='2'/%3E%3Cpath d='M8 4.4V8l2.6 1.7' fill='none' stroke='%23FF3D71' stroke-width='2' stroke-linecap='round'/%3E%3C/svg%3E")}
.ut-skin-C .ut-chip.c-shake{animation:c-shake .3s}
@keyframes c-shake{25%{margin-left:-5px}60%{margin-left:5px}}
.ut-skin-C .ut-chip.c-in{animation:c-in .16s ease-out}
@keyframes c-in{from{opacity:0;margin-top:8px}to{opacity:1;margin-top:0}}
.ut-skin-C .ut-tb[data-ut="weapon"] .bd,.ut-skin-C .ut-tb[data-ut="gadget"] .bd{font-size:8.5px}
`;

// ------------------------------------------------------------------------------------------------
// small helpers
// ------------------------------------------------------------------------------------------------

function el(tag, cls, parent) {
  const n = document.createElement(tag);
  if (cls) n.setAttribute('class', cls);
  if (parent) parent.appendChild(n);
  return n;
}
function svgEl(tag, attrs, parent) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(n);
  return n;
}

/** the mode a frame is in (what the right hand means) */
function modeOf(s) {
  const P = s.player;
  const V = s.vehicle;
  if (s.menu) return 'menu';
  if (V && P.inVehicle) {
    if (!P.driver) return 'pass';
    if (V.ctx === 'heli') return 'heli';
    if (V.ctx === 'plane') return 'plane';
    return 'veh';
  }
  if (P.inVehicle) return 'pass';
  if (P.state === 'jetpack') return 'jet';
  if (P.parachute) return 'chute';
  if (P.swimming) return 'swim';
  return 'foot';
}

/** held buttons with a minimum hold (frames + game s) so a quick gesture is never lost */
function hold(ctx, D, name) {
  const h = D.held[name];
  if (h) {
    h.rel = false;
    return;
  }
  D.held[name] = { f: D.frame, t: ctx.state ? ctx.state.t : 0, rel: false, minS: 0 };
  ctx.input.hold(name, true);
}
function unhold(ctx, D, name, minS) {
  const h = D.held[name];
  if (!h) return;
  h.rel = true;
  h.minS = Math.max(h.minS, minS || 0);
  releaseDue(ctx, D, name);
}
function releaseDue(ctx, D, name) {
  const h = D.held[name];
  if (!h || !h.rel) return;
  const t = ctx.state ? ctx.state.t : 0;
  if (D.frame - h.f < 2 || t - h.t < h.minS) return;
  delete D.held[name];
  ctx.input.hold(name, false);
}
function isHeld(D, name) {
  return !!D.held[name] && !D.held[name].rel;
}
function releaseAllHeld(ctx, D) {
  for (const k of Object.keys(D.held)) {
    delete D.held[k];
    ctx.input.hold(k, false);
  }
}

// ---- aim (構え): held ≥ 0.3 s so a short hold never turns into the game's sticky aim ---------------
function aimOn(ctx, D, sec) {
  if (!isHeld(D, 'aim')) {
    hold(ctx, D, 'aim');
    D.aimUntil = 0;
  }
  D.aimUntil = sec === Infinity || D.aimUntil === Infinity ? Infinity : Math.max(D.aimUntil, ctx.state.t + sec);
}
function aimOff(ctx, D) {
  D.aimUntil = 0;
  unhold(ctx, D, 'aim', 0.3);
}

/** css px → mock design px for a right / bottom anchored point */
function toDesignRB(ctx, x, y) {
  const g = ctx._geo;
  return { x: 390 - (g.W - g.sar - x) / ctx.S, y: 844 - (g.H - g.sab - y) / ctx.S };
}

function liftOf(e) {
  if (!e) return 0.8;
  if (e.type === 'npc' || e.type === 'animal') return 1.0;
  if (e.type === 'vehicle') return 0.7;
  return 0.6;
}

/** a screen box around a world entity (css px) or null */
function entityBox(ctx, e, lift, r) {
  if (!e || !e.pos) return null;
  const c = ctx.project(e, lift);
  if (!c) return null;
  const rr = r > 0 ? r : e.radius > 0 ? e.radius : 0.5;
  const up = ctx.project(e, lift + rr);
  const pr = up ? Math.abs(c.y - up.y) : 30;
  return { x: c.x, y: c.y, r: Math.max(26, pr) };
}

function selfBox(ctx, s) {
  const P = s.player;
  if (!P.pos) return null;
  const f = ctx.project(P.pos, 0.05);
  const h = ctx.project(P.pos, 1.85);
  if (!f || !h) return null;
  const hh = Math.max(40, f.y - h.y);
  return { x0: f.x - hh * 0.17 - 8, x1: f.x + hh * 0.17 + 8, y0: h.y - 12, y1: f.y + 10 };
}
function onSelf(ctx, s, x, y) {
  const b = selfBox(ctx, s);
  return !!b && x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
}
function onOwnVehicle(ctx, s, x, y) {
  const V = s.vehicle;
  if (!V || !V.entity) return false;
  const b = entityBox(ctx, V.entity, 0.6, V.entity.radius > 0 ? V.entity.radius * 0.8 : 2);
  if (!b) return false;
  return Math.abs(x - b.x) <= b.r * 1.3 && Math.abs(y - b.y) <= b.r * 0.8;
}

/** the person / thing (within 7 m) under a screen point: what a tap there selects */
function thingAt(ctx, s, x, y) {
  const N = s.near;
  let best = null;
  let bd = Infinity;
  const P = s.player;
  const consider = (e) => {
    if (!e || !e.pos || e.alive === false || !P.pos) return;
    const d = Math.hypot(e.pos.x - P.pos.x, e.pos.z - P.pos.z);
    if (d > 7) return;
    let sd = Infinity;
    if (e.type === 'npc' || e.type === 'animal') {
      // a person: the body's box (feet to head, a third as wide), a little padding
      const f = ctx.project(e, 0.05);
      const h = ctx.project(e, e.type === 'npc' ? 1.8 : 1.0);
      if (!f || !h) return;
      const hh = Math.max(30, f.y - h.y);
      const hw = Math.max(22, hh * 0.18);
      const cx = f.x;
      if (Math.abs(x - cx) > hw + 8 || y < h.y - 10 || y > f.y + 8) return;
      sd = Math.abs(x - cx);
    } else {
      const b = entityBox(ctx, e, liftOf(e), 0);
      if (!b) return;
      sd = Math.hypot(x - b.x, y - b.y);
      const reach = Math.max(36, b.r * (e.type === 'vehicle' ? 1.4 : 1.0));
      if (sd >= reach) return;
    }
    if (sd < bd) {
      bd = sd;
      best = e;
    }
  };
  for (const o of N.offers || []) consider(o.entity);
  if (N.rideOffer) consider(N.rideOffer.vehicle);
  if (N.target) consider(N.target);
  for (const n of N.people || []) consider(n);
  return best;
}

/** tap a world entity through the game's own tap (select / prefer / run / its list or lock) */
function tapEntity(ctx, e) {
  const p = ctx.project(e, liftOf(e));
  if (!p) return false;
  ctx.input.tap(p.x, p.y);
  return true;
}

/** a person / thing under the finger, or yourself: when both are hit (someone standing in front of
 *  you), the one whose body is nearer the finger wins */
function selfOrThing(ctx, s, x, y, allowSelf) {
  const self = allowSelf && onSelf(ctx, s, x, y);
  const e = thingAt(ctx, s, x, y);
  if (!self || !e) return { self, e };
  const b = selfBox(ctx, s);
  const p = ctx.project(e, e.type === 'npc' || e.type === 'animal' ? 0.9 : liftOf(e));
  if (!b || !p) return { self, e: null };
  return Math.abs(x - p.x) < Math.abs(x - (b.x0 + b.x1) / 2) ? { self: false, e } : { self, e: null };
}

/** a tap on a person / thing in calm = select it (its chip comes first for 3 s; nothing runs). A thing
 *  with no offer here goes to the game's own tap (its onTap, the game's 3 s preference) */
function selectThing(ctx, D, e) {
  const s = ctx.state;
  if (!s) return;
  const has = offersFor(s).some((o) => o.entity === e);
  if (!has) {
    tapEntity(ctx, e);
    return;
  }
  D.pref = { e, until: s.t + 3 };
  for (let k = 0; k < 2; k++) {
    const c = D.chips[k];
    if (c.visible && D.slot[k] && D.slot[k].entity === e) {
      c.node.classList.remove('c-in');
      void c.node.offsetWidth;
      c.node.classList.add('c-in');
    }
  }
}

function shake(node) {
  if (node && node.animate) node.animate([{ translate: '0 0' }, { translate: '-5px 0' }, { translate: '5px 0' }, { translate: '0 0' }], { duration: 300 });
}

/** a round button's label that does not fit (「飛び降りる」 in a 47 px button at 360×640): a little
 *  smaller, never cut off with … */
function fitBtn(c) {
  const lb = c && c.visible && c.node.querySelector('.lb');
  if (!lb || lb._fit || !lb.clientWidth) return;
  lb._fit = true;
  if (lb.scrollWidth <= lb.clientWidth) return;
  lb.style.letterSpacing = '0';
  lb.style.fontSize = '8.5px';
  if (lb.scrollWidth <= lb.clientWidth) return;
  lb.style.fontSize = '8px';
  lb.style.maxWidth = '100%';
}

/** a chip label that does not fit: a little smaller, then two lines broken after a particle near the
 *  middle (never cut off with …). Runs once per new label, while the chip is shown. */
const FIT_BREAK = 'をのにでとへがは、・ ';
function fitChip(c) {
  const sp = c && c.visible && c.node.lastElementChild;
  if (!sp || sp._fit || !sp.clientWidth) return;
  sp._fit = true;
  if (sp.scrollWidth <= sp.clientWidth) return;
  sp.classList.add('c-fit1');
  if (sp.scrollWidth <= sp.clientWidth) return;
  const t = sp.textContent;
  let cut = Math.ceil(t.length / 2);
  let bd = Infinity;
  for (let i = 2; i <= t.length - 2; i++) {
    if (!FIT_BREAK.includes(t[i - 1])) continue;
    const d = Math.abs(i - t.length / 2);
    if (d < bd) {
      bd = d;
      cut = i;
    }
  }
  sp.classList.add('c-fit2');
  sp.textContent = '';
  sp.append(t.slice(0, cut).trim(), document.createElement('br'), t.slice(cut).trim());
}

// ------------------------------------------------------------------------------------------------
// engagement: 平常 / 交戦 / 構え
// ------------------------------------------------------------------------------------------------

function engagementTick(ctx, D, s) {
  const C = s.combat;
  const W = s.weapon;
  if (C.sinceHurt < 2) D.combatUntil = Math.max(D.combatUntil, s.t + COMBAT_S);
  if (C.sinceAttack < 0.05 && s.near.npc && s.near.npcDist < 4) D.combatUntil = Math.max(D.combatUntil, s.t + 8);
  if (C.lock && C.sinceAttack < 1) D.combatUntil = Math.max(D.combatUntil, s.t + COMBAT_S);
  D.engaged = s.t < D.combatUntil;
  // fists / melee: the fighting pose (aim held) while someone stands close in a fight
  const melee = W.kind === 'fists' || W.kind === 'melee';
  if (W.id && W.short) wSeen[W.id] = W.short;
  if (W.id !== D.lastWid) {
    // switched from a raised gun to fists / a bat: the gun's 構え (aim held up to 6 s) ends now
    if (D.lastWid !== undefined && W.kind !== 'ranged' && isHeld(D, 'aim') && D.aimUntil !== Infinity) aimOff(ctx, D);
    D.lastWid = W.id;
  }
  const guard = D.mode === 'foot' && D.engaged && melee && s.near.npc && s.near.npcDist < 6;
  if (guard) {
    aimOn(ctx, D, 0.6);
    D.guard = true;
  } else if (D.guard) D.guard = false;
  // 構え ends 6 s after the last shot / touch (aim kept by aimUntil)
  D.stance = W.kind === 'ranged' && D.mode === 'foot' && (isHeld(D, 'aim') || s.player.aiming) && s.t < D.stanceUntil;
  if (isHeld(D, 'aim') && D.aimUntil !== Infinity && s.t >= D.aimUntil) aimOff(ctx, D);
  if (D.mode !== 'foot' && isHeld(D, 'aim')) aimOff(ctx, D);
}

function raiseGun(ctx, D, s) {
  D.stanceUntil = s.t + STANCE_S;
  aimOn(ctx, D, STANCE_S);
  D.stance = true;
}

// ------------------------------------------------------------------------------------------------
// what a tap / hold / flick does (by mode)
// ------------------------------------------------------------------------------------------------

/** the ripple colour: what a tap here would do now */
function tapTone(ctx, D, s, x, y) {
  const m = D.mode;
  if (m === 'foot') {
    if (!D.engaged && onSelf(ctx, s, x, y)) return 'cyan';
    if (!D.stance && !D.engaged && thingAt(ctx, s, x, y)) return 'cyan';
    const W = s.weapon;
    if (!W.usable) return 'white';
    if (W.kind === 'ranged') return D.stance || D.engaged ? 'red' : 'gold';
    return 'red';
  }
  if (m === 'swim' || m === 'chute' || m === 'jet') return thingAt(ctx, s, x, y) ? 'cyan' : 'white';
  if (m === 'veh' || m === 'heli' || m === 'pass' || m === 'plane') return onOwnVehicle(ctx, s, x, y) ? 'cyan' : 'white';
  return 'white';
}

function ripple(ctx, D, x, y, tone) {
  const r = D.rip[D.ripI++ % D.rip.length];
  r.setAttribute('class', 'c-rip ' + tone);
  r.style.left = x + 'px';
  r.style.top = y + 'px';
  void r.offsetWidth;
  r.setAttribute('class', 'c-rip on ' + tone);
}

function footTap(ctx, D, F) {
  const s = ctx.state;
  if (!s) return;
  const W = s.weapon;
  const hit = selfOrThing(ctx, s, F.x, F.y, !D.engaged);
  if (hit.self) {
    if (F.atk) unhold(ctx, D, 'attack');
    openSelfRing(ctx, D);
    return;
  }
  if (D.mode === 'swim' || D.mode === 'chute' || D.mode === 'jet') {
    if (hit.e) selectThing(ctx, D, hit.e);
    return;
  }
  // a person / thing under the finger: in calm = select it (its chip first, 3 s; no attack, no
  // menu); in 構え a tap on another person moves the lock there (the game's tap)
  const e = hit.e;
  if (e && !D.engaged && !D.stance) {
    if (F.atk) unhold(ctx, D, 'attack');
    selectThing(ctx, D, e);
    return;
  }
  if (e && D.stance && (e.type === 'npc' || e.type === 'animal') && e !== s.combat.lock) {
    tapEntity(ctx, e);
    D.stanceUntil = s.t + STANCE_S;
    aimOn(ctx, D, STANCE_S);
    return;
  }
  if (!W.usable) return;
  if (W.kind === 'ranged') {
    if (!D.stance && !D.engaged) {
      raiseGun(ctx, D, s); // safety: the first tap in calm only raises the gun
      return;
    }
    raiseGun(ctx, D, s);
    ctx.input.tapFor('attack', W.auto ? 90 : 60);
    return;
  }
  if (F.atk) {
    unhold(ctx, D, 'attack');
    return;
  }
  ctx.input.tapFor('attack', 80);
}

function footHoldStart(ctx, D, F) {
  const s = ctx.state;
  const W = s.weapon;
  F.mode = 'hold';
  if (F.dbl) runPendingSingle(D, F);
  if (D.mode !== 'foot' || !W.usable) return;
  if (!D.engaged && onSelf(ctx, s, F.x, F.y)) return;
  if (W.kind === 'ranged') {
    if (PRECISE[W.id] || W.kind === 'thrown') {
      raiseGun(ctx, D, s);
      F.precise = true;
      return;
    }
    if (!D.stance && !D.engaged) {
      // calm: holding raises the gun and keeps it up (no shot)
      raiseGun(ctx, D, s);
      aimOn(ctx, D, Infinity);
      F.aimOnly = true;
      return;
    }
    raiseGun(ctx, D, s);
    aimOn(ctx, D, Infinity);
    F.fire = true;
    if (W.auto) hold(ctx, D, 'attack');
    else {
      ctx.input.tapFor('attack', 60);
      D.semiNext = s.t + SEMI_S;
    }
    return;
  }
  if (W.kind === 'thrown') {
    F.precise = true;
    return;
  }
  // fists / melee: hold = charge (the press is the jab, the release after 0.45 s the heavy blow)
  if (!F.atk) {
    hold(ctx, D, 'attack');
    F.atk = true;
  }
}

function footHoldEnd(ctx, D, F) {
  const s = ctx.state;
  if (F.atk) {
    unhold(ctx, D, 'attack');
    F.atk = false;
  }
  if (F.fire) {
    unhold(ctx, D, 'attack');
    F.fire = false;
  }
  if (F.precise) {
    // release = throw / fire, unless the finger was dragged to the bottom edge (cancel)
    const g = ctx._geo;
    if (F.y < g.H - g.sab - 28 * ctx.S) ctx.input.tapFor('attack', 80);
    F.precise = false;
  }
  if (isHeld(D, 'aim') && s) {
    D.stanceUntil = s.t + STANCE_S;
    D.aimUntil = s.t + STANCE_S;
  }
}

function flick(ctx, D, F, dir) {
  const s = ctx.state;
  F.mode = 'swipe';
  F.dir = dir;
  if (F.atk) {
    unhold(ctx, D, 'attack');
    F.atk = false;
  }
  if (F.lookedX || F.lookedY) {
    ctx.input.lookPx(-F.lookedX, -F.lookedY);
    F.lookedX = F.lookedY = 0;
  }
  F.bx = F.by = 0;
  const m = D.mode;
  if (F.dbl) runPendingSingle(D, F);
  if (m === 'chute') {
    if (dir === 'down') {
      F.cut = true;
      F.cutT = s.t;
    }
    return;
  }
  if (dir === 'up') hold(ctx, D, 'jump');
  else hold(ctx, D, 'crouch');
  F.btn = dir === 'up' ? 'jump' : 'crouch';
}

function flickEnd(ctx, D, F) {
  if (F.btn) unhold(ctx, D, F.btn);
  F.btn = null;
  if (F.cut) {
    F.cut = false;
    D.prog.style.display = 'none';
  }
}

/** 構え: a quick sideways flick moves the lock to the next person on screen that way */
function lockFlick(ctx, D, F) {
  const s = ctx.state;
  const lock = s.combat.lock;
  const from = lock ? ctx.project(lock, 1) : { x: ctx.W / 2, y: ctx.H / 2 };
  if (!from) return false;
  const dir = F.x > F.x0 ? 1 : -1;
  let best = null;
  let bd = Infinity;
  for (const n of s.near.people || []) {
    if (n === lock) continue;
    const p = ctx.project(n, 1);
    if (!p) continue;
    const dx = (p.x - from.x) * dir;
    if (dx < 10) continue;
    const d = dx + Math.abs(p.y - from.y) * 0.5;
    if (d < bd) {
      bd = d;
      best = { n, p };
    }
  }
  if (!best) return false;
  if (F.lookedX || F.lookedY) {
    ctx.input.lookPx(-F.lookedX, -F.lookedY);
    F.lookedX = F.lookedY = 0;
  }
  ctx.input.tap(best.p.x, best.p.y);
  D.stanceUntil = s.t + STANCE_S;
  aimOn(ctx, D, STANCE_S);
  return true;
}

// ---- vehicles -----------------------------------------------------------------------------------

function vehTap(ctx, D, F) {
  const s = ctx.state;
  if (!s || !s.vehicle) return;
  if (onOwnVehicle(ctx, s, F.x, F.y)) {
    openCarRing(ctx, D);
    return;
  }
  const W = s.weapon;
  if (D.mode === 'pass') return;
  if ((D.driveBy || D.mode === 'heli') && W.kind === 'ranged') {
    ctx.input.tapFor('attack', W.auto ? 90 : 60);
    return;
  }
  if (D.mode === 'veh') ctx.input.tapFor('horn', 160);
}

function pedalApply(ctx, D, F, s) {
  const S = ctx.S;
  const dy = F.y - F.y0;
  const V = s.vehicle;
  let band = 'gas';
  if (dy <= -NITRO_PX * S) band = V && V.nitro ? 'nitro' : 'gas';
  else if (dy >= BRAKE_PX * S) band = 'brake';
  const steer = ctx.stick.x;
  const drift = band === 'brake' && V && V.kmh > 40 && Math.abs(steer) > 0.6 && V.cls !== 'bicycle' && V.ctx !== 'boat';
  F.band = drift ? 'drift' : band;
  const thr = band === 'gas' || band === 'nitro' || drift ? 1 : 0;
  const brk = band === 'brake' && !drift ? 1 : 0;
  if (ctx.input.getAxis('throttle') !== thr) ctx.input.axis('throttle', thr);
  if (ctx.input.getAxis('brake') !== brk) ctx.input.axis('brake', brk);
  if (band === 'nitro') hold(ctx, D, 'sprint');
  else unhold(ctx, D, 'sprint');
  if (drift) hold(ctx, D, 'handbrake');
  else unhold(ctx, D, 'handbrake');
  // the pedal shadow: bands under the finger, the knob where it presses
  const P = D.pedal;
  P.style.display = 'block';
  P.style.left = F.x0 + 'px';
  P.style.top = F.y0 + 'px';
  P.style.setProperty('--n', V && V.nitro ? '#FF3D71' : 'rgba(244,246,251,.25)');
  P.firstChild.style.top = clamp(60 + dy, 0, 120) + 'px';
  P.setAttribute('class', 'c-pedal ' + (F.band === 'drift' ? 'brake' : F.band));
}

function pedalEnd(ctx, D) {
  if (ctx.input.getAxis('throttle')) ctx.input.axis('throttle', 0);
  if (ctx.input.getAxis('brake')) ctx.input.axis('brake', 0);
  unhold(ctx, D, 'sprint');
  unhold(ctx, D, 'handbrake');
  D.pedal.style.display = 'none';
  D.pedalUpT = ctx.state ? ctx.state.t : 0;
}

/** heli / plane / jetpack: the invisible right stick */
function rstickApply(ctx, D, F, s) {
  const S = ctx.S;
  const R = RSTICK_R * S;
  const dx = F.x - F.x0;
  const dy = F.y - F.y0;
  const dead = 8 * S;
  const ax = Math.abs(dx) < dead ? 0 : clamp((dx - Math.sign(dx) * dead) / (R - dead), -1, 1);
  const ay = Math.abs(dy) < dead ? 0 : clamp(-(dy - Math.sign(dy) * dead) / (R - dead), -1, 1);
  F.ax = ax;
  F.ay = ay;
  const m = D.mode;
  if (m === 'heli') {
    if (ctx.input.getAxis('lift') !== ay) ctx.input.axis('lift', ay);
    if (ctx.input.getAxis('yaw') !== ax) ctx.input.axis('yaw', ax);
  } else if (m === 'plane') {
    const thr = ay > 0.2 ? ay : 0;
    const brk = ay < -0.2 ? -ay : 0;
    if (ctx.input.getAxis('throttle') !== thr) ctx.input.axis('throttle', thr);
    if (ctx.input.getAxis('brake') !== brk) ctx.input.axis('brake', brk);
    if (ctx.input.getAxis('yaw') !== ax) ctx.input.axis('yaw', ax);
  } else if (m === 'jet') {
    if (ay > 0.3) hold(ctx, D, 'jump');
    else unhold(ctx, D, 'jump');
    if (ay < -0.3) hold(ctx, D, 'crouch');
    else unhold(ctx, D, 'crouch');
    D.jetTurn = ax;
  }
  D.rsF = F;
}

function rstickEnd(ctx, D) {
  for (const a of ['lift', 'yaw', 'throttle', 'brake']) if (ctx.input.getAxis(a)) ctx.input.axis(a, 0);
  unhold(ctx, D, 'jump');
  unhold(ctx, D, 'crouch');
  D.jetTurn = 0;
  D.rsF = null;
}

// ------------------------------------------------------------------------------------------------
// the right hand: one recogniser per finger (zone down / move / up + the look hook)
// ------------------------------------------------------------------------------------------------

function fingerDown(ctx, D, e, side) {
  const s = ctx.state;
  if (!s || D.wheel) return;
  const g = ctx._geo;
  const S = ctx.S;
  const lowerY = ctx.pos(0, LOWER_Y, 'lb').y;
  const homeY = g.H - g.sab - (844 - HOMEBAR_Y) * S;
  const t = now();
  const F = { id: e.id, side, x0: e.x, y0: e.y, x: e.x, y: e.y, t0: t, f0: D.frame, mode: 'pending', kind: 'gest', bx: 0, by: 0, lookedX: 0, lookedY: 0, moved: 0 };
  D.F.set(e.id, F);
  // two fingers on the look side = pinch: neither does anything else
  let looks = 0;
  for (const f of D.F.values()) if (f.kind !== 'stick') looks++;
  if (looks >= 2) {
    // a pedal / right stick keeps working (the surface feeds its moves to the zone); anything
    // else stops, and the new finger does nothing but the pinch
    for (const f of D.F.values()) if (f.kind !== 'stick' && f !== F && f.mode !== 'pedal' && f.mode !== 'rstick' && f.kind !== 'pedal') cancelFinger(ctx, D, f);
    F.kind = 'pinch';
    F.mode = 'pinch';
    return;
  }
  if (side === 'left') {
    F.kind = 'leftlook';
    F.mode = 'look';
    return;
  }
  const m = D.mode;
  if (e.y >= homeY || m === 'menu') {
    F.kind = 'ignore';
    F.mode = 'ignore';
    return;
  }
  F.edge = e.x > g.W - EDGE_PX - 6;
  // a double tap in waiting
  const L = D.lastTap;
  if (L && t - L.t < DOUBLE_MS && Math.hypot(e.x - L.x, e.y - L.y) < DOUBLE_PX * S) {
    clearTimeout(L.timer);
    F.dbl = L;
    D.lastTap = null;
  }
  if (m === 'veh') {
    if (s.t < D.vehIgnoreUntil) {
      F.kind = 'ignore';
      F.mode = 'ignore';
      return;
    }
    F.kind = e.y >= lowerY ? 'pedal' : 'vlook';
    if (F.kind === 'pedal') D.pedalFinger = F;
  } else if (m === 'heli' || m === 'plane') {
    if (s.t < D.vehIgnoreUntil) {
      F.kind = 'ignore';
      F.mode = 'ignore';
      return;
    }
    F.kind = e.y >= lowerY ? 'rstick' : 'vlook';
  } else if (m === 'pass') F.kind = 'vlook';
  else if (m === 'jet') F.kind = e.y >= lowerY ? 'rstick' : 'gest';
  else F.kind = 'gest';
  if (F.kind === 'rstick') {
    F.mode = 'rstick';
    rstickApply(ctx, D, F, s);
  }
  if (F.kind === 'gest' || F.kind === 'vlook') ripple(ctx, D, e.x, e.y, tapTone(ctx, D, s, e.x, e.y));
  // in a fight a fist / melee strike starts at once (the hold charges it)
  if (F.kind === 'gest' && m === 'foot' && D.engaged && (s.weapon.kind === 'fists' || s.weapon.kind === 'melee') && s.weapon.usable && !onSelf(ctx, s, e.x, e.y)) {
    hold(ctx, D, 'attack');
    F.atk = true;
  }
}

function track(F, e) {
  if (e.x === F.x && e.y === F.y) return false;
  F.x = e.x;
  F.y = e.y;
  F.moved = Math.max(F.moved, Math.hypot(F.x - F.x0, F.y - F.y0));
  return true;
}

/** decide what a pending finger is (called on every move and every frame) */
function classify(ctx, D, F) {
  const s = ctx.state;
  if (!s || F.mode !== 'pending') return;
  const S = ctx.S;
  const el = now() - F.t0;
  const fr = D.frame - F.f0;
  const tx = F.x - F.x0;
  const ty = F.y - F.y0;
  const slop = SLOP;
  if (F.kind === 'gest') {
    const early = el <= EARLY_MS && fr <= frames(EARLY_MS);
    const strict = D.stance; // aiming: only clear flicks jump / crouch
    const minPx = (strict ? 40 : FLICK_PX) * S;
    const speed = strict ? 0.9 : FLICK_SPEED;
    if (early && !F.edge && Math.abs(ty) >= minPx && Math.abs(ty) >= 2.2 * Math.abs(tx) && Math.abs(ty) / Math.max(16, el) >= speed) {
      flick(ctx, D, F, ty < 0 ? 'up' : 'down');
      return;
    }
    if (F.moved > slop) {
      if (Math.abs(tx) >= Math.abs(ty) || !early) becomeLook(ctx, D, F);
      return;
    }
    const holdMs = D.stance || (D.engaged && s.weapon.kind === 'ranged') ? FIRE_HOLD_MS : HOLD_MS;
    if (el >= holdMs || fr >= frames(holdMs)) footHoldStart(ctx, D, F);
    return;
  }
  if (F.kind === 'pedal') {
    if (Math.abs(tx) >= PEDAL_SIDE && el < PEDAL_MS) {
      F.kind = 'vlook';
      becomeLook(ctx, D, F);
      if (D.pedalFinger === F) D.pedalFinger = null;
      return;
    }
    if (el >= PEDAL_MS || fr >= frames(PEDAL_MS)) {
      F.mode = 'pedal';
      pedalApply(ctx, D, F, s);
    }
    return;
  }
  if (F.kind === 'vlook') {
    if (F.moved > slop) becomeLook(ctx, D, F);
  }
}

function becomeLook(ctx, D, F) {
  F.mode = 'look';
  if (F.dbl) runPendingSingle(D, F);
  if (F.atk) {
    unhold(ctx, D, 'attack');
    F.atk = false;
  }
  if (F.bx || F.by) {
    ctx.input.lookPx(F.bx, F.by);
    F.lookedX += F.bx;
    F.lookedY += F.by;
  }
  F.bx = F.by = 0;
}

function runPendingSingle(D, F) {
  const L = F.dbl;
  F.dbl = null;
  if (L && typeof L.single === 'function' && !D.dead) L.single();
}

/** the look hook: true = this skin handled the move (the camera does not turn by itself) */
function onLook(ctx, D, dx, dy, e) {
  const F = D.F.get(e.id);
  if (!F) return false;
  track(F, e);
  if (F.kind === 'ignore' || F.kind === 'pinch' || F.kind === 'stick') return true;
  if (F.kind === 'leftlook') return false;
  if (F.mode === 'pending') {
    F.bx += dx;
    F.by += dy;
    classify(ctx, D, F);
    return true; // flushed by becomeLook, or dropped by a flick
  }
  if (F.mode === 'look') {
    F.lookedX += dx;
    F.lookedY += dy;
    return false;
  }
  if (F.mode === 'pedal') {
    // the pedal finger looks sideways only
    if (dx) ctx.input.lookPx(dx, 0);
    return true;
  }
  if (F.mode === 'hold') {
    // a held finger may steer the aim (auto fire / charge) — the camera follows
    if (F.moved > SLOP) {
      ctx.input.lookPx(dx, dy);
      return true;
    }
    return true;
  }
  return true;
}

function fingerMove(ctx, D, e) {
  const F = D.F.get(e.id);
  if (!F) return;
  track(F, e);
  const s = ctx.state;
  if (!s) return;
  if (F.mode === 'pending') classify(ctx, D, F);
  if (F.mode === 'pedal') pedalApply(ctx, D, F, s);
  else if (F.mode === 'rstick') rstickApply(ctx, D, F, s);
}

function fingerUp(ctx, D, e, cancelled) {
  const F = D.F.get(e.id);
  if (!F) return;
  if (e && Number.isFinite(e.x)) track(F, e);
  D.F.delete(F.id);
  finish(ctx, D, F, cancelled);
}

function cancelFinger(ctx, D, F) {
  finish(ctx, D, F, true);
  F.kind = 'pinch';
  F.mode = 'pinch';
}

function endDbl(D, F) {
  if (F.dbl) runPendingSingle(D, F);
}

function finish(ctx, D, F, cancelled) {
  const s = ctx.state;
  const el = now() - F.t0;
  const fr = D.frame - F.f0;
  const still = F.moved <= SLOP;
  const mode = F.mode;
  F.mode = 'done';
  D.lastUp = { mode, kind: F.kind, el: Math.round(el), fr, tx: Math.round(F.x - F.x0), ty: Math.round(F.y - F.y0), cancelled: !!cancelled };
  if (D.pedalFinger === F) D.pedalFinger = null;
  const atkUp = () => {
    if (F.atk) {
      unhold(ctx, D, 'attack');
      F.atk = false;
    }
  };
  if (mode === 'pedal') {
    pedalEnd(ctx, D);
    return endDbl(D, F);
  }
  if (mode === 'rstick') {
    rstickEnd(ctx, D);
    if (!cancelled && still && (el <= TAP_MS || fr <= frames(TAP_MS)) && D.mode !== 'jet') tapOrDouble(ctx, D, F, () => vehTap(ctx, D, F), () => ctx.input.press('camera'));
    return endDbl(D, F);
  }
  if (mode === 'swipe') {
    flickEnd(ctx, D, F);
    return endDbl(D, F);
  }
  if (mode === 'hold') {
    footHoldEnd(ctx, D, F);
    return endDbl(D, F);
  }
  if (mode === 'look') {
    if (!cancelled && s && F.kind === 'gest' && D.stance && s.combat.lock) {
      const tx = F.x - F.x0;
      const ty = F.y - F.y0;
      if (el <= 200 && Math.abs(tx) >= 40 * ctx.S && Math.abs(tx) >= 2 * Math.abs(ty) && Math.abs(tx) / Math.max(16, el) >= 1.0) lockFlick(ctx, D, F);
    }
    atkUp();
    return endDbl(D, F);
  }
  if (cancelled || mode !== 'pending' || !s) {
    atkUp();
    return endDbl(D, F);
  }
  // still pending at the lift
  if (F.kind === 'gest') {
    const tx = F.x - F.x0;
    const ty = F.y - F.y0;
    if (!F.edge && Math.abs(ty) >= 40 * ctx.S && Math.abs(ty) >= 1.4 * Math.abs(tx) && el <= 450 && !D.stance) {
      // a late flick: a one-shot jump / crouch (the parachute cut needs its hold)
      atkUp();
      endDbl(D, F);
      if (D.mode !== 'chute') ctx.input.tapFor(ty < 0 ? 'jump' : 'crouch', 120);
      return;
    }
    if (!still) {
      if (F.bx || F.by) ctx.input.lookPx(F.bx, F.by);
      atkUp();
      return endDbl(D, F);
    }
    const holdMs = D.stance || (D.engaged && s.weapon.kind === 'ranged') ? FIRE_HOLD_MS : HOLD_MS;
    if (el >= holdMs || fr >= frames(holdMs)) {
      // held long enough without a frame in between (stepped tests): a hold, then the lift
      footHoldStart(ctx, D, F);
      footHoldEnd(ctx, D, F);
      return endDbl(D, F);
    }
    const moving = D.mode === 'foot' && ctx.stick.active && Math.hypot(ctx.stick.x, ctx.stick.y) > 0.3 && !D.engaged && !D.stance;
    if (F.dbl || moving) tapOrDouble(ctx, D, F, () => footTap(ctx, D, F), () => ctx.input.tapFor('sprint', 90));
    else footTap(ctx, D, F);
    atkUp();
    return;
  }
  if (F.kind === 'pedal' || F.kind === 'vlook') {
    if (still && (el <= TAP_MS || fr <= frames(TAP_MS))) {
      const waitDouble = F.dbl || !(D.driveBy && s.weapon.kind === 'ranged');
      if (waitDouble) tapOrDouble(ctx, D, F, () => vehTap(ctx, D, F), () => ctx.input.press('camera'));
      else vehTap(ctx, D, F);
      return;
    }
    if (F.bx || F.by) ctx.input.lookPx(F.bx, F.by);
  }
  endDbl(D, F);
}

/** a tap that may still become a double tap: the single runs after DOUBLE_MS unless a second
 *  finger lands near it (then the second lift decides) */
function tapOrDouble(ctx, D, F, single, dbl) {
  if (F.dbl) {
    F.dbl = null;
    dbl();
    return;
  }
  const rec = { t: now(), x: F.x, y: F.y, single, timer: 0 };
  rec.timer = setTimeout(() => {
    if (D.lastTap === rec) {
      D.lastTap = null;
      if (!D.dead) single();
    }
  }, DOUBLE_MS);
  D.lastTap = rec;
}

// ------------------------------------------------------------------------------------------------
// rings (self, car, weapon) — the skin's own radial pop-ups
// ------------------------------------------------------------------------------------------------

/**
 * A ring / sheet closes on pointerup and leaves the screen at once, so the browser's click that
 * follows a touch would land on what is under it (the minimap opens the map). Every touch on a
 * ring or sheet arms a one-shot swallow of that click.
 */
function guardGhostClick(node) {
  node.addEventListener(
    'pointerdown',
    () => {
      const swallow = (e) => {
        e.stopPropagation();
        e.preventDefault();
        off();
      };
      const off = () => {
        document.removeEventListener('click', swallow, true);
        clearTimeout(tid);
      };
      const tid = setTimeout(off, 700);
      document.addEventListener('click', swallow, true);
    },
    true
  );
}

function openWheel(ctx, D, spec) {
  closeWheel(ctx, D);
  for (const f of Array.from(D.F.values())) {
    if (f.kind !== 'stick') {
      D.F.delete(f.id);
      finish(ctx, D, f, true);
    }
  }
  D.wheel = ctx.wheel(
    Object.assign({ x: 195, y: 470 }, spec, {
      onClose: () => {
        D.wheel = null;
      },
    })
  );
  D.wheel.node.setAttribute('data-ut', spec.id || 'ring');
  guardGhostClick(D.wheel.node);
  return D.wheel;
}
function closeWheel(ctx, D) {
  if (D.wheel) {
    const w = D.wheel;
    D.wheel = null;
    w.close();
  }
}

function openSelfRing(ctx, D) {
  const s = ctx.state;
  const items = [{ icon: 'emote', label: 'エモート', act: () => ctx.input.tapFor('emote', 90) }];
  if (s.gadget.owned && s.gadget.owned.length) items.push({ icon: 'gadget', label: 'ガジェット', act: () => ctx.input.tapFor('gadget', 520) });
  if (s.weapon.owned.length >= 2) items.push({ icon: 'weapon', label: '武器', act: () => openWeaponRing(ctx, D) });
  items.push({ icon: 'hand', label: 'アイテム', act: () => ctx.unsupported() });
  items.push({ icon: 'eye', label: '視点', act: () => ctx.input.press('camera') });
  items.push({ icon: 'camera', label: '写真', act: () => ctx.unsupported() });
  openWheel(ctx, D, { id: 'selfring', title: '自分', items });
}

function openCarRing(ctx, D) {
  const s = ctx.state;
  const V = s.vehicle;
  if (!V) return;
  const items = [{ icon: 'radio', label: 'ラジオ', act: () => ctx.input.press('radio') }];
  const driver = s.player.driver;
  if (driver && V.cls !== 'bicycle' && V.ctx !== 'heli' && V.ctx !== 'plane') items.push({ icon: 'lights', label: V.lights ? 'ライト消す' : 'ライト', act: () => ctx.input.press('lights') });
  if (driver && V.ctx !== 'heli' && s.weapon.kind === 'ranged') items.push({ icon: wIcon(s.weapon.id), label: D.driveBy ? '武器しまう' : '武器', act: () => toggleDriveBy(ctx, D) });
  items.push({ icon: 'eye', label: '視点', act: () => ctx.input.press('camera') });
  const bail = V.canBail || (V.airborne && V.altitude > 3);
  items.push({ icon: bail ? 'parachute' : 'exit', label: bail ? '飛び降りる' : '降りる', act: () => ctx.input.tapFor('enterExit', 140) });
  openWheel(ctx, D, { id: 'carring', title: V.ctx === 'heli' ? 'ヘリ' : V.cls === 'bicycle' ? '自転車' : V.ctx === 'boat' ? 'ボート' : '車', items });
}

function toggleDriveBy(ctx, D) {
  D.driveBy = !D.driveBy;
}

function openWeaponRing(ctx, D) {
  const s = ctx.state;
  const items = [];
  for (const id of s.weapon.owned.slice(0, 7)) {
    items.push({ icon: wIcon(id), label: (id === s.weapon.id ? '● ' : '') + wName(id, s), act: () => selectWeapon(ctx, D, id) });
  }
  if (s.weapon.needsReload && s.weapon.canReload) items.push({ icon: 'reload', label: 'リロード', act: () => ctx.input.tapFor('reload', 90) });
  openWheel(ctx, D, { id: 'weaponring', title: '武器', items });
}

/** switch to a weapon by stepping through the owned list (weaponNext / weaponPrev presses) */
function selectWeapon(ctx, D, id) {
  const s = ctx.state;
  const L = s.weapon.owned;
  const a = L.indexOf(s.weapon.id);
  const b = L.indexOf(id);
  if (a < 0 || b < 0 || a === b) return;
  const n = L.length;
  const fwd = (b - a + n) % n;
  const back = (a - b + n) % n;
  const name = fwd <= back ? 'weaponNext' : 'weaponPrev';
  const k = Math.min(fwd, back);
  D.queue.length = 0;
  for (let i = 0; i < k; i++) D.queue.push(name);
  D.queueF = D.frame;
}

// ------------------------------------------------------------------------------------------------
// chips: the world's offers in the lane, tied to their things
// ------------------------------------------------------------------------------------------------

function offersFor(s, D) {
  const out = [];
  const N = s.near;
  const R = N.rideOffer;
  let first = null;
  if (R && R.vehicle) first = { key: 'ride:' + (R.label || '') + ':' + R.via, kind: 'ride', label: R.label || '乗る', icon: R.icon || 'car_enter', btn: R.via, entity: R.vehicle, hold: 0, crime: CRIME.test(R.label || '') };
  else if (N.interact.visible && N.interact.label && N.interact.enabled !== false) first = { key: 'act:' + N.interact.label, kind: 'act', label: N.interact.label, icon: N.interact.icon || 'interact', btn: 'interact', entity: N.target, hold: N.interactHold || 0, crime: CRIME.test(N.interact.label) };
  if (first) out.push(first);
  for (const o of N.offers || []) {
    if (!o.entity || !o.enabled) continue;
    if (first && o.entity === first.entity) continue;
    out.push({ key: 'tap:' + (o.entity.id || o.kind || '') + ':' + o.label, kind: 'tap', label: o.label, icon: o.icon || 'interact', entity: o.entity, hold: o.hold, crime: CRIME.test(o.label) });
  }
  // a person / thing tapped in the last 3 s comes first (一番手)
  const P = D && D.pref;
  if (P && s.t < P.until && P.e.alive !== false) {
    const i = out.findIndex((o) => o.entity === P.e);
    if (i > 0) out.unshift(out.splice(i, 1)[0]);
    if (i >= 0) out[0].pref = true;
  } else if (P) D.pref = null;
  return out;
}

/** the game's own words; a hold offer (crime 0.3 s, the game's hold ones) gets the clock mark (c-hm) */
function chipLabel(o) {
  return o.label || '';
}

function chipCls(o) {
  return o.crime || o.hold > 0 ? 'c-hm' : '';
}

function chipAct(ctx, D, o) {
  if (!o) return;
  if (o.kind === 'ride') ctx.input.tapFor(o.btn, 120);
  else if (o.kind === 'act') ctx.input.tapFor('interact', 120);
  else if (o.kind === 'tap') {
    if (!tapEntity(ctx, o.entity) && ctx.state && o.entity === ctx.state.near.target) ctx.input.tapFor('interact', 120);
  } else if (o.kind === 'chute') ctx.input.tapFor('jump', 140);
  else if (o.kind === 'more') openMoreSheet(ctx, D);
}

function openMoreSheet(ctx, D) {
  const s = ctx.state;
  const L = offersFor(s);
  const items = L.map((o) => ({ icon: o.icon, label: o.label, act: () => (o.kind === 'tap' ? tapEntity(ctx, o.entity) : chipAct(ctx, D, o)) }));
  closeWheel(ctx, D);
  D.wheel = ctx.sheet({ title: 'ここでできること', items, onClose: () => (D.wheel = null) });
  D.wheel.node.setAttribute('data-ut', 'moresheet');
  guardGhostClick(D.wheel.node);
}

function makeChip(ctx, D, k) {
  const c = ctx.chip({
    id: 'offer' + k,
    x: 300,
    y: LANE.tips[k],
    anchor: 'rb',
    label: '',
    icon: 'interact',
    hidden: true,
    ring: false,
    holdMs: CHIP_HOLD_MS,
    tapMs: TAP_ANY_MS,
    flashOnChange: false,
    down: () => {
      const o = D.slot[k];
      D.chipTouch[k] = true;
      if (o && o.hold > 0 && !o.crime && o.kind === 'act') {
        hold(ctx, D, 'interact');
        D.chipBtn[k] = 'interact';
      }
    },
    up: () => {
      D.chipTouch[k] = false;
      D.chipFreeze[k] = now() + 300;
      if (D.chipBtn[k]) {
        unhold(ctx, D, D.chipBtn[k]);
        D.chipBtn[k] = null;
      }
      c.node.classList.remove('ring');
    },
    tap: () => {
      const o = D.slot[k];
      if (!o) return;
      if (o.crime) {
        c.node.classList.remove('c-shake');
        void c.node.offsetWidth;
        c.node.classList.add('c-shake');
        return;
      }
      if (o.hold > 0 && o.kind === 'act') return; // a hold offer: the hold did it (or not)
      chipAct(ctx, D, o);
    },
    hold: () => {
      const o = D.slot[k];
      if (!o) return;
      if (o.crime) chipAct(ctx, D, o);
      else if (o.hold > 0 && o.kind === 'act') return;
      else if (o.entity && o.kind !== 'chute' && o.kind !== 'more') tapEntity(ctx, o.entity); // the thing's own list
    },
  });
  return c;
}

function updateChips(ctx, D, s, dt) {
  const m = D.mode;
  let list = [];
  // falling through the air (a bail, a jump off a roof): no 乗る / 話しかける from what you left
  const air = s.player.falling || (m === 'foot' && !s.player.grounded && s.t - (D.outT || -9) < 1.5);
  if ((m === 'foot' || m === 'swim') && !air) list = offersFor(s, D);
  if ((m === 'foot' || m === 'chute') && s.player.falling && !s.player.parachute) {
    const j = s.labels && s.labels.jump;
    if (j && j.label === 'パラシュート') list = [{ key: 'chute', kind: 'chute', label: 'パラシュート', icon: 'parachute', entity: null, hold: 0, crime: false, tone: 'gold' }];
  }
  if (D.wheel) list = [];
  // keep a thing in the slot it already has
  const want = [null, null];
  const rest = [];
  if (list.length && list[0].pref) want[0] = list.shift(); // the tapped thing goes to the first slot
  for (const o of list) {
    let placed = false;
    for (let k = 0; k < 2; k++) {
      const cur = D.slot[k];
      if (cur && !want[k] && ((o.entity && cur.entity === o.entity) || cur.key === o.key) && !(want[0] && cur.entity && cur.entity === want[0].entity)) {
        want[k] = o;
        placed = true;
        break;
      }
    }
    if (!placed) rest.push(o);
  }
  for (let k = 0; k < 2; k++) if (!want[k] && rest.length) want[k] = rest.shift();
  const more = rest.length > 0;
  const t = now();
  for (let k = 0; k < 2; k++) {
    const c = D.chips[k];
    const o = want[k];
    if (D.chipTouch[k]) {
      if (o && D.slot[k] && o.key === D.slot[k].key) D.slot[k] = o;
      placeChip(ctx, D, k, s, dt);
      continue;
    }
    if (!o) {
      if (D.slot[k]) {
        D.gone[k] = D.gone[k] || s.t;
        // the parachute chip goes at once when the canopy is open (no stale gold chip under it)
        if (s.t - D.gone[k] > 0.25 || D.slot[k].kind === 'chute' || air) {
          D.slot[k] = null;
          D.shownKey[k] = '';
          c.show(false);
        }
      }
      continue;
    }
    D.gone[k] = 0;
    if (!c.visible) {
      // appearing: never right under a finger that is down
      const p = ctx.pos(D.cx[k] || 300, LANE.tips[k] - 20, 'rb');
      let near = false;
      for (const f of D.F.values()) if (f.side === 'right' && Math.hypot(f.x - p.x, f.y - p.y) < CHIP_NEAR_PX) near = true;
      if (near) D.chipWait[k] = t + CHIP_WAIT_MS;
      if (t < (D.chipWait[k] || 0)) continue;
      D.slot[k] = o;
      D.shownKey[k] = o.key;
      D.pend[k] = null;
      c.set({ label: chipLabel(o), cls: chipCls(o), icon: o.icon, tone: o.tone || (o.crime ? 'coral' : undefined), holdMs: o.crime ? CRIME_MS : CHIP_HOLD_MS });
      c.node.setAttribute('data-ut', o.kind === 'ride' ? 'ride' : o.kind === 'chute' ? 'chute' : 'offer' + k);
      D.cx[k] = 0;
      placeChip(ctx, D, k, s, 1);
      c.show(true);
      fitChip(c);
      c.node.classList.remove('c-in');
      void c.node.offsetWidth;
      c.node.classList.add('c-in');
      continue;
    }
    if (o.key !== D.shownKey[k]) {
      // a different offer: change the label only once it has been stable for a moment
      if (!D.pend[k] || D.pend[k].key !== o.key) D.pend[k] = { key: o.key, t, f: D.frame };
      if (t - D.pend[k].t >= LABEL_SETTLE_MS || D.frame - D.pend[k].f >= frames(LABEL_SETTLE_MS)) {
        D.slot[k] = o;
        D.shownKey[k] = o.key;
        D.pend[k] = null;
        c.set({ label: chipLabel(o), cls: chipCls(o), icon: o.icon, tone: o.tone || (o.crime ? 'coral' : undefined), holdMs: o.crime ? CRIME_MS : CHIP_HOLD_MS });
        c.node.setAttribute('data-ut', o.kind === 'ride' ? 'ride' : o.kind === 'chute' ? 'chute' : 'offer' + k);
      }
    } else D.slot[k] = o;
    placeChip(ctx, D, k, s, dt);
  }
  // 「…ほか」: more things than two chips
  const mc = D.moreChip;
  if (more && !D.wheel) {
    if (!mc.visible) mc.show(true);
  } else if (mc.visible) mc.show(false);
  // hold offers: the game's progress on the chip
  for (let k = 0; k < 2; k++) {
    if (D.chipBtn[k]) {
      D.chips[k].node.classList.add('ring');
      D.chips[k].node.style.setProperty('--p', (s.near.holdProgress || 0).toFixed(3));
    }
  }
  drawTethers(ctx, D, s);
}

function placeChip(ctx, D, k, s, dt) {
  const c = D.chips[k];
  const o = D.slot[k];
  const S = ctx.S;
  const hw = (c.node.offsetWidth || 120) / 2 / S;
  const lo = LANE.x0 + hw;
  const hi = LANE.x1 - hw;
  let tx = (lo + hi) / 2;
  if (o && o.entity) {
    const p = ctx.project(o.entity, liftOf(o.entity));
    if (p) tx = toDesignRB(ctx, p.x, p.y).x;
  }
  tx = clamp(tx, lo, Math.max(lo, hi));
  const frozen = D.chipTouch[k] || now() < (D.chipFreeze[k] || 0);
  if (!D.cx[k]) D.cx[k] = tx;
  else if (!frozen) D.cx[k] += (tx - D.cx[k]) * Math.min(1, dt * 8);
  const x = Math.round(D.cx[k] * 2) / 2;
  if (c.spec.x !== x || c.spec.y !== LANE.tips[k]) c.set({ x, y: LANE.tips[k] });
  fitChip(c);
}

function drawTethers(ctx, D, s) {
  for (let k = 0; k < 2; k++) {
    const T = D.teth[k];
    const c = D.chips[k];
    const o = D.slot[k];
    let on = false;
    if (c.visible && o && o.entity) {
      const p = ctx.project(o.entity, liftOf(o.entity));
      const a = ctx.pos(c.spec.x, c.spec.y, 'rb');
      if (p && Math.hypot(p.x - a.x, p.y - a.y) > 24) {
        on = true;
        T.line.setAttribute('x1', a.x.toFixed(1));
        T.line.setAttribute('y1', (a.y + 2).toFixed(1));
        T.line.setAttribute('x2', p.x.toFixed(1));
        T.line.setAttribute('y2', p.y.toFixed(1));
        T.dot.setAttribute('cx', p.x.toFixed(1));
        T.dot.setAttribute('cy', p.y.toFixed(1));
        const col = o.crime ? '#FF3D71' : '#2DE2E6';
        T.line.setAttribute('stroke', col);
        T.dot.setAttribute('fill', col);
      }
    }
    T.line.style.display = on ? '' : 'none';
    T.dot.style.display = on ? '' : 'none';
  }
}

// ------------------------------------------------------------------------------------------------
// the operation caption (操作字幕): what the right hand does now, one row under the HUD
// ------------------------------------------------------------------------------------------------

function captionFor(ctx, D, s) {
  const m = D.mode;
  const W = s.weapon;
  const V = s.vehicle;
  const P = s.player;
  if (m === 'veh' && V) {
    const bike = V.cls === 'bicycle';
    const L = [['右を押す', bike ? 'こぐ' : 'アクセル'], ['下にずらす', 'ブレーキ']];
    if (V.nitro) L.push(['上', 'ニトロ']);
    else if (D.driveBy) L.push(['タップ', '撃つ']);
    return L;
  }
  if (m === 'heli') return [['右手 上下', '高さ'], ['左右', '旋回']];
  if (m === 'plane') return [['右手 上下', 'スロットル'], ['左右', 'ラダー']];
  if (m === 'pass') return [];
  if (m === 'jet') return [['右手 上', '上昇'], ['下', '下降'], ['左を端まで', 'ブースト']];
  if (m === 'chute') return [['↓ 長押し', '切り離す']];
  if (m === 'swim') return P.diving ? [['↑', '浮く'], ['↓', 'もっと潜る']] : [['↓', '潜る'], ['↑', '跳ねる']];
  if (m !== 'foot') return [];
  if (P.falling) {
    const j = s.labels && s.labels.jump;
    if (j && j.label === 'パラシュート') return [['↑', 'パラシュート']];
    return [];
  }
  if (W.kind === 'ranged') {
    if (D.stance || D.engaged) {
      const L = [['タップ', '撃つ'], ['長押し', W.auto ? '連射' : '撃ち続ける']];
      if (s.combat.lock && (s.near.people || []).length > 1) L.push(['はじく', '相手']);
      else L.push(['なぞる', 'ねらう']);
      return L;
    }
    return [['タップ', '構える'], ['↑', 'ジャンプ'], ['↓', 'しゃがむ']];
  }
  const verb = W.kind === 'fists' ? (D.engaged ? 'パンチ' : '殴る') : '振る';
  if (D.engaged) return [['タップ', verb], ['長押し', 'ため'], ['↑', 'ジャンプ']];
  return [['↑', 'ジャンプ'], ['タップ', verb], ['↓', 'しゃがむ']];
}

function updateCaption(ctx, D, s) {
  const L = D.wheel ? [] : captionFor(ctx, D, s);
  const key = L.map((p) => p.join(' ')).join('|');
  const t = now();
  if (key !== D.capKey) {
    if (D.capWant !== key) {
      D.capWant = key;
      D.capWantT = t;
      D.capWantF = D.frame;
    }
    if (t - D.capWantT >= 300 || D.frame - D.capWantF >= frames(300) || !D.capKey) {
      D.capKey = key;
      D.capSince = s.t;
      D.cap.innerHTML = '';
      for (const [a, b] of L) {
        const sp = el('span', '', D.cap);
        const bb = el('b', '', sp);
        bb.textContent = a;
        sp.appendChild(document.createTextNode(b));
      }
      D.cap.style.display = L.length ? 'flex' : 'none';
      D.cap.classList.remove('fade');
      D.capW = L.length ? D.cap.offsetWidth : 0;
    }
  } else D.capWant = key;
  if (D.capKey && s.t - D.capSince > CAP_FADE_S) D.cap.classList.add('fade');
  // under the HUD's left column (vitals / speedometer), never under the thumbs
  let y = ctx.pos(195, CAP_Y, 'ct').y;
  const hudB = D.hudBottom || 0;
  if (hudB + 22 > y) y = hudB + 22;
  D.cap.style.left = capX(ctx, D, y) + 'px';
  D.cap.style.top = y + 'px';
}

/** the caption's centre x: in the middle, slid left when an equipment chip (or the heli's マグネット
 *  chip) sits at its height (short screens) */
function capX(ctx, D, y) {
  const w = D.capW || 0;
  let cx = ctx.W / 2;
  if (!w) return cx;
  const o = ctx.root.getBoundingClientRect();
  for (const b of [D.weaponC, D.gadgetC, D.exitC, D.magnetC]) {
    if (!b || !b.visible) continue;
    const r = b.node.getBoundingClientRect();
    if (!r.width || r.bottom - o.top < y - 16 || r.top - o.top > y + 16) continue;
    const left = r.left - o.left;
    if (cx + w / 2 > left - 6) cx = Math.max(8 + w / 2, left - 6 - w / 2);
  }
  return cx;
}

/** the HUD rectangles the skin works around / opens rings from (refreshed twice a second) */
function readHud(ctx, D) {
  const t = now();
  if (t - (D.hudT || 0) < 500) return;
  D.hudT = t;
  const root = document.getElementById('ui');
  if (!root) return;
  const vit = root.querySelector('.mg-vitals');
  const veh = root.querySelector('.mg-veh');
  const box = (n) => {
    if (!n) return null;
    const r = n.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    if (n.checkVisibility && !n.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return null;
    const o = ctx.root.getBoundingClientRect();
    return { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height };
  };
  D.vitBox = box(vit);
  D.vehBox = box(veh);
  let b = 0;
  if (D.vitBox) b = Math.max(b, D.vitBox.y + D.vitBox.h);
  if (D.vehBox) b = Math.max(b, D.vehBox.y + D.vehBox.h);
  D.hudBottom = b;
  const place = (n, bx, padY) => {
    if (!bx) {
      n.style.display = 'none';
      return;
    }
    const h = Math.max(44, bx.h + padY * 2);
    n.style.display = 'block';
    n.style.left = bx.x + 'px';
    n.style.top = bx.y + bx.h / 2 - h / 2 + 'px';
    n.style.width = Math.max(44, bx.w) + 'px';
    n.style.height = h + 'px';
  };
  place(D.hitSelf, D.mode === 'foot' || D.mode === 'swim' ? D.vitBox : null, 8);
  place(D.hitCar, D.mode === 'veh' || D.mode === 'heli' || D.mode === 'pass' || D.mode === 'plane' ? D.vehBox : null, 0);
}

// ------------------------------------------------------------------------------------------------
// per frame
// ------------------------------------------------------------------------------------------------

function onModeChange(ctx, D, s, from, to) {
  // nothing held carries over into the new mode (a finger that was down stays inert)
  for (const f of D.F.values()) {
    if (f.kind === 'stick') continue;
    if (f.mode === 'pedal') pedalEnd(ctx, D);
    if (f.mode === 'rstick') rstickEnd(ctx, D);
    if (f.mode === 'swipe') flickEnd(ctx, D, f);
    if (f.mode === 'hold') footHoldEnd(ctx, D, f);
    if (f.atk) unhold(ctx, D, 'attack');
    f.atk = false;
    f.kind = 'ignore';
    f.mode = 'ignore';
  }
  for (const k of ['attack', 'jump', 'crouch', 'sprint', 'handbrake', 'interact']) unhold(ctx, D, k);
  if (to !== 'foot') aimOff(ctx, D);
  for (const a of ['throttle', 'brake', 'lift', 'yaw']) if (ctx.input.getAxis(a)) ctx.input.axis(a, 0);
  D.pedal.style.display = 'none';
  D.prog.style.display = 'none';
  D.dash = false;
  D.dashT = 0;
  D.driveBy = false;
  D.stance = false;
  D.stanceUntil = 0;
  if ((to === 'veh' || to === 'heli' || to === 'plane') && from !== 'veh' && from !== 'heli' && from !== 'plane') D.vehIgnoreUntil = s.t + VEH_IGNORE_S;
  if (to === 'veh' || to === 'heli' || to === 'plane' || to === 'pass') D.pedalUpT = s.t - 1;
  if (to === 'foot' && (from === 'veh' || from === 'heli' || from === 'plane' || from === 'pass')) D.outT = s.t; // just got out (a bail: still in the air)
  // the tank drives with the stick's pedals; everything else with the right hand
  ctx.setStick({ pedals: !!(s.vehicle && s.vehicle.ctx === 'tank') });
  closeWheel(ctx, D);
  D.hudT = 0;
}

function dashTick(ctx, D, s, dt) {
  const st = ctx.stick;
  const can = (D.mode === 'foot' || D.mode === 'swim' || D.mode === 'jet') && st.active;
  if (!can) {
    if (D.dash) {
      D.dash = false;
      unhold(ctx, D, 'sprint', 0.3);
    }
    D.dashT = 0;
    return;
  }
  if (D.dragDash) {
    if (!D.dash) {
      D.dash = true;
      hold(ctx, D, 'sprint');
    }
    return;
  }
  if (st.raw > DASH_RAW) {
    D.dashT += dt;
    if (D.dashT >= DASH_S && !D.dash) {
      D.dash = true;
      hold(ctx, D, 'sprint');
    }
  } else {
    D.dashT = 0;
    if (D.dash && st.raw < 0.6) {
      D.dash = false;
      unhold(ctx, D, 'sprint', 0.3);
    }
  }
}

function drawStick(ctx, D) {
  const k = ctx._stick;
  const on = k.id !== -1 && D.mode !== 'menu' && !D.wheel;
  const G = D.stickG;
  if (!on) {
    G.style.display = 'none';
    return;
  }
  G.style.display = '';
  const col = D.dash ? '#FFD23F' : 'rgba(255,255,255,.75)';
  D.sLine.setAttribute('x1', k.ox.toFixed(1));
  D.sLine.setAttribute('y1', k.oy.toFixed(1));
  D.sLine.setAttribute('x2', k.fx.toFixed(1));
  D.sLine.setAttribute('y2', k.fy.toFixed(1));
  D.sLine.setAttribute('stroke', col);
  D.sOrg.setAttribute('cx', k.ox.toFixed(1));
  D.sOrg.setAttribute('cy', k.oy.toFixed(1));
  D.sDot.setAttribute('cx', k.fx.toFixed(1));
  D.sDot.setAttribute('cy', k.fy.toFixed(1));
  D.sDot.setAttribute('fill', col);
  // the right stick (heli / jetpack) the same way
  const R = D.rsF;
  if (R && D.F.has(R.id)) {
    D.rLine.style.display = '';
    D.rDot.style.display = '';
    D.rOrg.style.display = '';
    D.rLine.setAttribute('x1', R.x0.toFixed(1));
    D.rLine.setAttribute('y1', R.y0.toFixed(1));
    D.rLine.setAttribute('x2', R.x.toFixed(1));
    D.rLine.setAttribute('y2', R.y.toFixed(1));
    D.rOrg.setAttribute('cx', R.x0.toFixed(1));
    D.rOrg.setAttribute('cy', R.y0.toFixed(1));
    D.rDot.setAttribute('cx', R.x.toFixed(1));
    D.rDot.setAttribute('cy', R.y.toFixed(1));
  } else {
    D.rLine.style.display = 'none';
    D.rDot.style.display = 'none';
    D.rOrg.style.display = 'none';
  }
}

function drawRStickOnly(D) {
  const R = D.rsF;
  const on = R && D.F.has(R.id);
  D.rLine.style.display = on ? '' : 'none';
  D.rDot.style.display = on ? '' : 'none';
  D.rOrg.style.display = on ? '' : 'none';
  if (!on) return;
  D.rLine.setAttribute('x1', R.x0.toFixed(1));
  D.rLine.setAttribute('y1', R.y0.toFixed(1));
  D.rLine.setAttribute('x2', R.x.toFixed(1));
  D.rLine.setAttribute('y2', R.y.toFixed(1));
  D.rOrg.setAttribute('cx', R.x0.toFixed(1));
  D.rOrg.setAttribute('cy', R.y0.toFixed(1));
  D.rDot.setAttribute('cx', R.x.toFixed(1));
  D.rDot.setAttribute('cy', R.y.toFixed(1));
}

function updateEquip(ctx, D, s) {
  const W = s.weapon;
  const m = D.mode;
  // weapon chip: only with 2+ weapons, on foot
  const wOn = m === 'foot' && W.owned.length >= 2 && !D.wheel && !s.player.falling;
  const wc = D.weaponC;
  if (wOn) {
    const badge = W.kind === 'ranged' && W.clip !== null && W.clip !== undefined ? String(W.clip) : '';
    wc.set({ icon: wIcon(W.id), badge, tone: W.reloading ? 'gold' : undefined });
    wc.node.setAttribute('aria-label', W.name || W.short || '武器');
    wc.show(true);
    const rimOn = W.kind === 'ranged' && W.mag > 0;
    D.wRim.set({ value: rimOn ? (W.reloading ? W.reloadProgress : (W.clip || 0) / W.mag) : 0, color: W.reloading ? '#FFD23F' : W.needsReload ? '#FFB547' : '#2DE2E6' });
    D.wRim.show(rimOn);
  } else {
    wc.show(false);
    D.wRim.show(false);
  }
  // gadget chip: one equipped, on foot / in its flight
  const g = s.gadget;
  const gOn = !!g.id && (m === 'foot' || m === 'jet' || m === 'chute') && !D.wheel;
  const gc = D.gadgetC;
  if (gOn) {
    gc.set({ icon: g.id === 'jetpack' ? 'jetpack' : g.id === 'grapple' ? 'grapple' : g.id === 'glider' ? 'glider' : 'gadget', label: g.id === 'jetpack' ? 'ジェット' : (g.short || '').slice(0, 4), on: !!g.active });
    gc.show(true);
    D.gRim.set({ value: g.fuel, color: g.fuel < 0.2 ? '#FF3D71' : '#FFD23F' });
    D.gRim.show(!!g.active || g.fuel < 0.99);
  } else {
    gc.show(false);
    D.gRim.show(false);
  }
  // 降りる / 飛び降りる: when the pedal finger is off (≥ 0.4 s) or the vehicle is (almost) still
  const V = s.vehicle;
  const ec = D.exitC;
  let exitOn = false;
  if (V && !D.wheel) {
    if (m === 'veh') exitOn = !D.pedalFinger && (s.t - D.pedalUpT >= 0.4 || V.kmh < 8);
    else if (m === 'heli' || m === 'plane') exitOn = !V.airborne && V.stopped;
    else if (m === 'pass') exitOn = V.kmh < 8;
  }
  if (exitOn) {
    const bail = V.canBail;
    ec.set({ label: bail ? '飛び降りる' : '降りる', icon: bail ? 'parachute' : 'exit', tone: bail ? 'coral' : 'cyan' });
    ec.node.setAttribute('aria-label', bail ? '飛び降りる' : '降りる');
  }
  ec.show(exitOn);
  // heli magnet (the game's special1 label: マグネット / 切り離す)
  const mg = D.magnetC;
  const L = s.labels && s.labels.special1;
  const magOn = m === 'heli' && V && L && L.label && L.visible !== false && (L.label === '切り離す' || (V.airborne && V.altitude < 16)) && !D.wheel;
  if (magOn) mg.set({ label: L.label, tone: L.label === '切り離す' ? 'gold' : undefined });
  mg.show(!!magOn);
}

function weaponTick(ctx, D, s) {
  // queued weapon steps: one press every 3 frames
  if (D.queue.length && D.frame - D.queueF >= 3) {
    ctx.input.press(D.queue.shift());
    D.queueF = D.frame;
  }
  const W = s.weapon;
  // semi-auto held trigger: press again every SEMI_S
  let firing = null;
  for (const f of D.F.values()) if (f.fire) firing = f;
  if (firing && !W.auto && s.t >= D.semiNext) {
    ctx.input.tapFor('attack', 60);
    D.semiNext = s.t + SEMI_S;
  }
  if (firing) D.stanceUntil = s.t + STANCE_S;
  // reload by itself: half empty and quiet for a moment
  if (W.kind === 'ranged' && W.mag > 0 && W.clip !== null && W.clip < W.mag / 2 && W.canReload && !W.reloading && s.combat.sinceAttack > 1.5 && !firing && s.t - D.reloadAt > 2 && D.mode === 'foot') {
    ctx.input.tapFor('reload', 90);
    D.reloadAt = s.t;
  }
}

function chuteTick(ctx, D, s) {
  let cut = null;
  for (const f of D.F.values()) if (f.cut) cut = f;
  if (!cut) {
    D.prog.style.display = 'none';
    return;
  }
  const p = clamp((s.t - cut.cutT) / CHUTE_CUT_S, 0, 1);
  D.prog.style.display = 'block';
  D.prog.style.left = cut.x + 'px';
  D.prog.style.top = cut.y + 'px';
  D.prog.style.setProperty('--p', p.toFixed(3));
  if (p >= 1) {
    ctx.input.tapFor('crouch', 120);
    cut.cut = false;
    D.prog.style.display = 'none';
  }
}

// ------------------------------------------------------------------------------------------------
// help (the ？ panel)
// ------------------------------------------------------------------------------------------------

function help(s) {
  const L = [];
  const V = s && s.vehicle;
  const P = s && s.player;
  L.push(['画面', '操作ボタンは置かない。左＝見えないスティック、右＝ジェスチャー面。物のそばにだけチップが出る']);
  if (V && V.ctx === 'heli') {
    L.push(['右下を押して上下', '高さ（離すとその高さで止まる）。左右＝旋回']);
    L.push(['左', '前後左右に傾ける']);
    L.push(['着地して止まると', '「降りる」。空中ではヘリをタップ→リングの「飛び降りる」']);
    L.push(['チップ', '地面の近くで「マグネット」']);
  } else if (V) {
    L.push(['右下を押す', V.cls === 'bicycle' ? 'こぐ（下にずらす＝ブレーキ）' : 'アクセル（下にずらす＝ブレーキ→バック、上にずらす＝ニトロ車だけニトロ）']);
    L.push(['押したまま左右', '見回す']);
    L.push(['右をタップ／2回タップ', 'ホーン／視点']);
    L.push(['自分の車をタップ（速度計も）', '車リング：ラジオ・ライト・武器・視点・降りる']);
    L.push(['止まると', '「降りる」。走りながらは「飛び降りる」を長押し']);
  } else if (P && P.state === 'jetpack') {
    L.push(['右下を押して上下', '上昇／下降（離す＝その場で浮く）。左右＝向き']);
    L.push(['左を端まで', 'ブースト']);
    L.push(['ジェットのチップ', '止める']);
  } else if (P && P.swimming) {
    L.push(['↓はらう', '潜る（押したまま＝もっと深く）']);
    L.push(['↑はらう', '水面で跳ねる／水中で浮く']);
    L.push(['ボートのそば', '「乗る」チップ']);
  } else {
    L.push(['↑はらう／↓はらう', 'ジャンプ・パラシュート／しゃがむ']);
    L.push(['タップ', '素手・バット＝攻撃、銃＝平常は構えるだけ、構えたら撃つ']);
    L.push(['長押し', 'ため攻撃／連射（銃は平常なら構えたまま）']);
    L.push(['なぞる', '見回す・ねらう。構え中に左右にはじく＝相手を替える']);
    L.push(['2回タップ（歩きながら）', 'ダッシュ固定']);
    L.push(['自分をタップ（体力バーも）', '自分リング：エモート・ガジェット・武器・視点']);
    L.push(['チップ', 'タップ＝する、長押し＝その物の一覧。時計の印は長押しでする（赤い縁は犯罪：0.3秒）']);
  }
  return L;
}

// ------------------------------------------------------------------------------------------------
// the skin
// ------------------------------------------------------------------------------------------------

registerSkin({
  id: 'C',
  letter: 'C',
  name: '指ことば',
  short: '指ことば',
  ghost: 'none',
  // tests (tools/uitest/check_room.mjs): jump = a quick flick ↑ on the right half, attack = two taps
  // there (with a gun in hand the first tap only raises it: the safety), 乗る / 降りる = the chips;
  // the pedal is a press on the bare lower right
  probe: { jump: '@300,520^', attack: '@300,520*2', ride: 'ride', exit: 'exit', throttle: '@300,700', brake: '@300,640v' },
  stick: { zone: STICK_ZONE, radius: STICK_R, dead: 0.12, follow: 1.6, sprint: false, pedals: false, ghost: 'none' },
  help,

  mount(ctx) {
    const D = ctx.data;
    Object.assign(D, {
      dead: false,
      frame: 0,
      mode: '',
      F: new Map(),
      held: {},
      lastTap: null,
      leftTap: null,
      leftTimer: 0,
      dragDash: false,
      dash: false,
      dashT: 0,
      combatUntil: -Infinity,
      engaged: false,
      guard: false,
      stance: false,
      stanceUntil: 0,
      aimUntil: 0,
      semiNext: 0,
      reloadAt: -Infinity,
      queue: [],
      queueF: 0,
      wheel: null,
      driveBy: false,
      vehIgnoreUntil: 0,
      pedalFinger: null,
      pedalUpT: -Infinity,
      rsF: null,
      jetTurn: 0,
      slot: [null, null],
      shownKey: ['', ''],
      pend: [null, null],
      gone: [0, 0],
      cx: [0, 0],
      chipTouch: [false, false],
      chipFreeze: [0, 0],
      chipWait: [0, 0],
      chipBtn: [null, null],
      capKey: '',
      capWant: '',
      capWantT: 0,
      capWantF: 0,
      capSince: 0,
      hudT: 0,
      hudBottom: 0,
      pinchRef: 1,
    });
    const style = document.createElement('style');
    style.textContent = CSS;
    ctx.root.appendChild(style);

    // drawings: the stick's dot and line, tethers, ripples, the pedal shadow, the cut-away ring
    const svg = svgEl('svg', { class: 'c-svg' }, ctx.root);
    D.teth = [0, 1].map(() => ({
      line: svgEl('line', { 'stroke-width': 2, 'stroke-dasharray': '4 4', opacity: 0.85, style: 'display:none' }, svg),
      dot: svgEl('circle', { r: 4, opacity: 0.95, style: 'display:none' }, svg),
    }));
    D.stickG = svgEl('g', { style: 'display:none' }, svg);
    D.sLine = svgEl('line', { 'stroke-width': 2.5, opacity: 0.6 }, D.stickG);
    D.sOrg = svgEl('circle', { r: 6, fill: 'none', stroke: 'rgba(255,255,255,.6)', 'stroke-width': 2 }, D.stickG);
    D.sDot = svgEl('circle', { r: 11, opacity: 0.75 }, D.stickG);
    D.rLine = svgEl('line', { 'stroke-width': 2.5, opacity: 0.6, stroke: 'rgba(45,226,230,.9)', style: 'display:none' }, svg);
    D.rOrg = svgEl('circle', { r: 6, fill: 'none', stroke: 'rgba(45,226,230,.8)', 'stroke-width': 2, style: 'display:none' }, svg);
    D.rDot = svgEl('circle', { r: 11, fill: 'rgba(45,226,230,.8)', style: 'display:none' }, svg);
    D.rip = [0, 1, 2].map(() => el('div', 'c-rip', ctx.root));
    D.ripI = 0;
    D.pedal = el('div', 'c-pedal', ctx.root);
    el('i', '', D.pedal);
    D.prog = el('div', 'c-prog', ctx.root);
    D.cap = el('div', 'c-cap', ctx.root);
    D.cap.setAttribute('data-ut', 'caption');
    D.cap.style.display = 'none';

    // the HUD as entrances: health bar → self ring, speedometer → car ring
    const hit = (id, fn) => {
      const n = el('div', 'c-hit', ctx.root);
      n.setAttribute('data-ut', id);
      let t0 = 0;
      let x0 = 0;
      let y0 = 0;
      n.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        t0 = now();
        x0 = e.clientX;
        y0 = e.clientY;
      });
      n.addEventListener('pointerup', (e) => {
        e.stopPropagation();
        if (now() - t0 < 500 && Math.hypot(e.clientX - x0, e.clientY - y0) < 16) fn();
      });
      return n;
    };
    D.hitSelf = hit('hit-self', () => ctx.state && !D.engaged && openSelfRing(ctx, D));
    D.hitCar = hit('hit-car', () => ctx.state && ctx.state.vehicle && openCarRing(ctx, D));

    // chips: two offer slots, 「…ほか」, the weapon / gadget chips, 降りる, the heli magnet
    D.chips = [makeChip(ctx, D, 0), makeChip(ctx, D, 1)];
    D.moreChip = ctx.chip({ id: 'more', x: 340, y: LANE.tips[2], anchor: 'rb', label: '…ほか', icon: 'more', hidden: true, tapMs: 1000, tap: () => openMoreSheet(ctx, D) });
    D.moreChip.show(false);
    D.wRim = ctx.ring({ id: 'wrim', x: WEAPON_P.x, y: WEAPON_P.y, anchor: 'rb', size: 56, value: 0, hidden: true });
    D.wRim.show(false);
    D.weaponC = ctx.button({
      id: 'weapon',
      x: WEAPON_P.x,
      y: WEAPON_P.y,
      anchor: 'rb',
      size: 44,
      icon: 'weapon',
      hidden: true,
      holdMs: 400,
      tapMs: TAP_ANY_MS,
      tap: () => {
        ctx.input.press('weaponNext');
        if (ctx.state) D.stanceUntil = Math.min(D.stanceUntil, ctx.state.t + 1);
      },
      hold: () => openWeaponRing(ctx, D),
    });
    D.weaponC.show(false);
    D.gRim = ctx.ring({ id: 'grim', x: GADGET_P.x, y: GADGET_P.y, anchor: 'rb', size: 56, value: 1, hidden: true });
    D.gRim.show(false);
    D.gadgetC = ctx.button({ id: 'gadget', x: GADGET_P.x, y: GADGET_P.y, anchor: 'rb', size: 44, icon: 'gadget', label: '', btn: 'gadget', hidden: true, ring: false });
    D.gadgetC.show(false);
    D.exitC = ctx.button({
      id: 'exit',
      x: EXIT_P.x,
      y: EXIT_P.y,
      anchor: 'rb',
      size: 56,
      icon: 'exit',
      label: '降りる',
      tone: 'cyan',
      hidden: true,
      holdMs: 350,
      tapMs: TAP_ANY_MS,
      tap: () => {
        const s = ctx.state;
        if (s && s.vehicle && !s.vehicle.canBail) ctx.input.tapFor('enterExit', 140);
        else if (s && s.vehicle) {
          // 飛び降りる needs the hold (no bail by a brush): say so
          shake(D.exitC.node);
          ctx.toast('長押しで飛び降りる');
        }
      },
      hold: () => ctx.input.tapFor('enterExit', 140),
    });
    D.exitC.show(false);
    D.magnetC = ctx.chip({ id: 'magnet', x: VCHIP.x, y: VCHIP.tips[0], anchor: 'rb', label: 'マグネット', icon: 'gadget', hidden: true, tapMs: 1000, tap: () => ctx.input.press('special1') });
    D.magnetC.show(false);

    // the surface: left = stick (+ taps on yourself), right = the finger words
    ctx.edgeIgnore(EDGE_PX);
    ctx.controlsHeight(32);
    ctx.setLook({
      delay: 0,
      onMove: (dx, dy, e) => onLook(ctx, D, dx, dy, e),
    });
    ctx.zone('left', {
      down: (e) => {
        const isStick = ctx._stick.id === e.id;
        if (!isStick) {
          fingerDown(ctx, D, e, 'left');
          return;
        }
        D.F.set(e.id, { id: e.id, side: 'left', kind: 'stick', mode: 'stick', x0: e.x, y0: e.y, x: e.x, y: e.y, t0: now(), f0: D.frame, moved: 0 });
        // a second tap right after a tap, then drag = dash from the start
        const L = D.leftTap;
        if (L && now() - L.t < 300 && Math.hypot(e.x - L.x, e.y - L.y) < 40 * ctx.S) {
          clearTimeout(D.leftTimer);
          D.leftTap = null;
          D.dragDash = true;
        }
      },
      move: (e) => {
        const F = D.F.get(e.id);
        if (F) track(F, e);
      },
      up: (e) => {
        const F = D.F.get(e.id);
        if (F && F.kind === 'stick') {
          D.F.delete(e.id);
          D.dragDash = false;
        } else if (F) fingerUp(ctx, D, e, e.type === 'cancel');
      },
      tap: (e) => {
        const s = ctx.state;
        if (!s || D.wheel) return;
        D.leftTap = { t: now(), x: e.x, y: e.y };
        // yourself / your vehicle → its ring (after the double-tap window: tap, then drag = dash)
        const onFoot = (D.mode === 'foot' || D.mode === 'swim') && !D.engaged;
        const hit = onFoot ? selfOrThing(ctx, s, e.x, e.y, true) : { self: false, e: null };
        const self = hit.self;
        const car = (D.mode === 'veh' || D.mode === 'heli' || D.mode === 'pass' || D.mode === 'plane') && onOwnVehicle(ctx, s, e.x, e.y);
        clearTimeout(D.leftTimer);
        if (hit.e && !self) selectThing(ctx, D, hit.e); // someone in front of you: them, not your ring
        if (self || car) {
          D.leftTimer = setTimeout(() => {
            if (D.dead || !D.leftTap) return;
            if (self) openSelfRing(ctx, D);
            else openCarRing(ctx, D);
          }, DOUBLE_MS);
        }
      },
    });
    ctx.zone('right', {
      down: (e) => fingerDown(ctx, D, e, 'right'),
      move: (e) => fingerMove(ctx, D, e),
      up: (e) => fingerUp(ctx, D, e, e.type === 'cancel'),
      tap: () => {}, // every tap is this skin's (no default world tap)
    });
    ctx.zone('pinch', (e) => {
      // two fingers apart / together: the view nearer / farther (the game's camera steps)
      if (D.mode === 'veh' || D.mode === 'heli' || D.mode === 'plane') return;
      const sc = e.scale;
      if (sc > D.pinchRef * 1.3 || sc < D.pinchRef * 0.77) {
        D.pinchRef = sc;
        ctx.input.press('camera');
      }
    });
  },

  unmount(ctx) {
    const D = ctx.data;
    D.dead = true;
    clearTimeout(D.leftTimer);
    if (D.lastTap) clearTimeout(D.lastTap.timer);
  },

  update(s, dt, ctx) {
    const D = ctx.data;
    D.frame++;
    const mode = modeOf(s);
    if (mode !== D.mode) {
      const from = D.mode;
      D.mode = mode;
      if (from) onModeChange(ctx, D, s, from, mode);
      else ctx.setStick({ pedals: !!(s.vehicle && s.vehicle.ctx === 'tank') });
    }
    // fingers the surface dropped without an up (a pinch, a cancel) end here
    const live = new Set(ctx._surface.fingers.map((f) => f.id));
    for (const F of Array.from(D.F.values())) {
      if (!live.has(F.id)) {
        D.F.delete(F.id);
        if (F.kind === 'stick') D.dragDash = false;
        else finish(ctx, D, F, true);
      }
    }
    if (!ctx.stick.active) D.dragDash = false;
    if (D.F.size === 0) D.pinchRef = 1;
    engagementTick(ctx, D, s);
    // pending fingers decide by time as well; pedals / sticks keep feeding
    for (const F of D.F.values()) {
      if (F.mode === 'pending') classify(ctx, D, F);
      if (F.mode === 'pedal') pedalApply(ctx, D, F, s);
      else if (F.mode === 'rstick') rstickApply(ctx, D, F, s);
    }
    if (D.mode === 'jet' && D.jetTurn) ctx.input.lookPx(D.jetTurn * dt * 420, 0);
    chuteTick(ctx, D, s);
    for (const k of Object.keys(D.held)) releaseDue(ctx, D, k);
    dashTick(ctx, D, s, dt);
    weaponTick(ctx, D, s);
    readHud(ctx, D);
    updateChips(ctx, D, s, dt);
    updateEquip(ctx, D, s);
    for (const b of [D.exitC, D.weaponC, D.gadgetC]) fitBtn(b);
    updateCaption(ctx, D, s);
    drawStick(ctx, D);
    if (ctx._stick.id === -1) drawRStickOnly(D);
  },
});
