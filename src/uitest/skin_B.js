// MUGEN CITY — UI test room, skin B「親指アーク」(concept B).
//
// Four fixed slots on the right thumb's arc — 主 (main, big), 上 (up), 横 (side), ＋ (plus) — whose
// CONTENT follows the situation while their PLACES never move, one pill above the arc for "what is
// here" (乗る / 買う / 降りる …), and the ≡ tool handle with a fan of six fixed positions. The left
// half is an invisible stick. Everything goes through ctx.input (the game's own G.input paths);
// every label / visibility comes from the state snapshot.
//
// Slot behaviour is handled here per finger (not with the framework's btn/hold keys) because the
// concept needs: the content under a finger frozen until it lifts, the up slot as a lever (tap =
// jump, slide down = crouch / dive / descend, with a 60 ms decision window), hold-to-aim on 横,
// axis buttons that add up (heli 上昇 + 下降), touch locks right after a content change.

import { registerSkin } from './skins.js';

// ---- geometry (design px of the 390 × 844 mock; centres) -----------------------------------------
const A = 'rb'; // the whole cluster keeps its distance to the right / bottom edges
const SLOT = {
  main: { x: 326, y: 752, size: 84 },
  up: { x: 306, y: 656, size: 62 },
  side: { x: 230, y: 734, size: 56 },
  plus: { x: 240, y: 664, size: 50 },
};
const TOOL = { x: 366, y: 688, size: 44 };
const PILL_R = 376;
const PILL_Y = 588;
const PILL_MAX = 176; // left edge ≥ 200: never over the player
const PILL_MIN = 96;
// the fan around ≡: six fixed positions (S1 top … S6 lower left), Φ48
const FAN = [
  { x: 342, y: 550 },
  { x: 288, y: 572 },
  { x: 247, y: 614 },
  { x: 227, y: 669 },
  { x: 231, y: 727 },
  { x: 259, y: 778 },
];
const MIN_GAP = 58; // css px between the up and ＋ centres (small phones)

// ---- timings ---------------------------------------------------------------------------------------
const LEVER_MS = 60; // up slot: still this long = a jump, a slide down before = the second action
const MIN_JUMP_MS = 150; // a jump is held at least this long (the game's variable height)
const AIM_TAP_MS = 180; // 横: lifted before = sticky-aim toggle, held still past it = aim while held
const AIM_MIN_MS = 260; // a held aim lasts at least this long (the game's 0.22 s tap rule)
const HOLD_MS = 500; // pill: long press = the target's options
const CHANGE_LOCK_MS = 150; // new touches on a slot are ignored this long after its content changed
const PILL_LOCK_MS = 250;
const PILL_STABLE_MS = 120;
const GREY_GRACE_MS = 300;
const ENTER_GUARD_MS = 600;
const SLOP = 12;
const SWIPE_MIN = 40;
const SWIPE_MS = 450;

const CSS = `
.ub-slot::before{content:'';position:absolute;inset:-4px;border-radius:50%}
.ut-tb.ub-pill::before{content:'';position:absolute;left:-8px;right:-6px;top:-10px;bottom:-6px;border-radius:999px}
.ut-tb.ub-faint{opacity:.5;background:rgba(10,14,24,.2);border-color:rgba(255,255,255,.22);box-shadow:none}
.ut-tb.ub-faint>svg{opacity:.8}
.ut-tb.ub-lit{border-color:#2DE2E6;box-shadow:0 0 0 3px rgba(45,226,230,.28),0 0 22px rgba(45,226,230,.55)}
.ut-tb.ub-pulse{animation:ub-pulse 1s ease-in-out infinite}
@keyframes ub-pulse{0%,100%{box-shadow:0 0 0 0 rgba(255,210,63,.0),0 0 10px rgba(255,210,63,.35)}50%{box-shadow:0 0 0 5px rgba(255,210,63,.28),0 0 24px rgba(255,210,63,.6)}}
.ut-tb.ub-tool{background:none;border:none;box-shadow:none;backdrop-filter:none;-webkit-backdrop-filter:none}
.ut-tb.ub-tool::after{content:'';position:absolute;inset:16%;border-radius:50%;z-index:-1;background:rgba(10,14,24,.42);border:1.5px solid rgba(255,255,255,.32);box-shadow:0 3px 10px rgba(0,0,0,.3)}
.ut-tb.ub-tool>svg{width:52%;height:52%}
.ut-tb.ub-tool.ub-open::after{border-color:#FFD23F}
.ut-tb.ub-empty{opacity:.3;background:rgba(10,14,24,.25);border-style:dashed;box-shadow:none}
.ut-tb.ub-fan .lb{font-size:8.5px;max-width:100%;letter-spacing:0}
.ut-tb.ub-long .lb{font-size:7.8px;max-width:100%;letter-spacing:-.04em}
.ut-tb.ub-pill.ub-f11 .lb{font-size:11px;letter-spacing:0}.ut-tb.ub-pill.ub-f10 .lb{font-size:10px;letter-spacing:0}
.ut-tb.ub-pill.ub-f95 .lb{font-size:9.5px;letter-spacing:-.02em}
.ub-back{position:absolute;inset:0;background:rgba(5,7,14,.38);pointer-events:auto;touch-action:none;display:none}
.ub-back.on{display:block}
.ub-tri{position:absolute;width:0;height:0;margin-left:-9px;border:9px solid transparent;border-top:13px solid #FF3D71;border-bottom:0;pointer-events:none;
  filter:drop-shadow(0 0 3px rgba(0,0,0,.8));display:none;animation:ub-bob .9s ease-in-out infinite}
@keyframes ub-bob{0%,100%{transform:translateY(-4px)}50%{transform:translateY(0)}}
.ub-brk{position:absolute;pointer-events:none;display:none;transform:translate(-50%,-50%);
  background:linear-gradient(#2DE2E6,#2DE2E6) 0 0/16px 3px no-repeat,linear-gradient(#2DE2E6,#2DE2E6) 0 0/3px 16px no-repeat,
  linear-gradient(#2DE2E6,#2DE2E6) 100% 0/16px 3px no-repeat,linear-gradient(#2DE2E6,#2DE2E6) 100% 0/3px 16px no-repeat,
  linear-gradient(#2DE2E6,#2DE2E6) 0 100%/16px 3px no-repeat,linear-gradient(#2DE2E6,#2DE2E6) 0 100%/3px 16px no-repeat,
  linear-gradient(#2DE2E6,#2DE2E6) 100% 100%/16px 3px no-repeat,linear-gradient(#2DE2E6,#2DE2E6) 100% 100%/3px 16px no-repeat;
  filter:drop-shadow(0 0 2px rgba(0,0,0,.7));opacity:.9}
.ub-brk.coral{filter:hue-rotate(140deg) saturate(2) drop-shadow(0 0 2px rgba(0,0,0,.7))}
.ub-trail{position:absolute;pointer-events:none;transition:opacity .2s}
.ub-trail.off{opacity:0}
.ub-trail .o{position:absolute;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;background:rgba(255,255,255,.35);border:1.5px solid rgba(255,255,255,.5)}
.ub-trail .l{position:absolute;height:3px;margin-top:-1.5px;transform-origin:0 50%;border-radius:2px;background:linear-gradient(90deg,rgba(255,255,255,.1),rgba(255,255,255,.4))}
.ub-trail .f{position:absolute;width:40px;height:40px;margin:-20px 0 0 -20px;border-radius:50%;background:radial-gradient(rgba(255,255,255,.4),rgba(255,255,255,0) 70%)}
.ub-trail.run .l{background:linear-gradient(90deg,rgba(255,61,113,.15),rgba(255,61,113,.75))}
.ub-trail.run .f{background:radial-gradient(rgba(255,61,113,.6),rgba(255,61,113,0) 70%)}
`;

// ---- small helpers ---------------------------------------------------------------------------------
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const CRIME = /カツアゲ|奪う|盗む|襲う|強盗/;
const RIDE_ICON = { boat: 'boat', bicycle: 'bike', bike: 'bike', heli: 'heli', plane: 'plane', car: 'car_enter', tank: 'car_enter' };
const GADGET_ICON = { jetpack: 'jetpack', flashlight: 'lights', scanner: 'eye', glider: 'glider', grapple: 'grapple', parachute: 'parachute', hoverboard: 'gadget', skates: 'gadget' };

function weaponIcon(w) {
  const id = String(w.id || '');
  if (w.kind === 'thrown') return 'w_grenade';
  if (w.kind === 'melee') return 'w_bat';
  if (w.kind === 'fists') return 'punch';
  if (/rifle|smg|ak|assault|sniper|shotgun|mg/.test(id)) return 'w_rifle';
  return 'w_pistol';
}

function label(s, name) {
  const l = s.labels ? s.labels[name] : null;
  return l && l.visible !== false && l.label ? l.label : '';
}

function labelIcon(s, name) {
  const l = s.labels ? s.labels[name] : null;
  return l && l.icon ? l.icon : '';
}

/** a round control's label would be cut at this scale (fixed font px, ~1 em per character) */
function tooLong(text, designSize, fontPx) {
  const n = String(text || '').length;
  return n >= 4 && D && D.ctx && n * fontPx > D.ctx.size(designSize || 56) * 0.9;
}

/** a label's width in em: full-width characters 1, ASCII / digits / spaces about 0.6 */
function labelEm(text) {
  let n = 0;
  for (const ch of String(text || '')) n += ch.charCodeAt(0) < 0x2000 ? 0.62 : 1;
  return n;
}

/** width of the pill for a label: about 12 px per character + icon and padding, 96..176 */
function pillW(text) {
  return clamp(Math.round(String(text || '').length * 12 + 60), PILL_MIN, PILL_MAX);
}

// ---- the skin ----------------------------------------------------------------------------------------

let D = null; // per-mount state (reset in mount)

function input() {
  return D.ctx.input;
}

/** axis contributions: several fingers (and the stick) add up per axis */
function setContrib(src, axis, v) {
  const m = D.contrib[axis] || (D.contrib[axis] = {});
  if (v) m[src] = v;
  else delete m[src];
}

function flushAxes() {
  for (const axis of ['throttle', 'brake', 'lift', 'yaw']) {
    const m = D.contrib[axis];
    let v = 0;
    if (m) for (const k in m) v += m[k];
    v = axis === 'throttle' || axis === 'brake' ? clamp(v, 0, 1) : clamp(v, -1, 1);
    if (v !== D.axisLast[axis]) {
      D.axisLast[axis] = v;
      input().axis(axis, v);
    }
  }
}

// ---- slot fingers ------------------------------------------------------------------------------------

/**
 * One slot = one framework button whose gestures are down / move / up only; the role (what the
 * slot means now) is captured at finger down and used until the finger lifts.
 */
function makeSlot(ctx, name, geo, extra) {
  const sl = { name, role: null, key: '', f: null, lockUntil: 0, shown: false, anim: null, geo };
  const spec = Object.assign(
    {
      id: name,
      x: geo.x,
      y: geo.y,
      anchor: A,
      hidden: true,
      ring: false,
      tapMs: 350,
      cls: 'ub-slot',
      down: (e) => slotDown(sl, e),
      move: (e) => slotMove(sl, e),
      up: (e) => slotUp(sl, e),
    },
    geo.w ? { w: geo.w, h: geo.h } : { size: geo.size },
    extra || {},
  );
  sl.c = ctx.button(spec);
  sl.c.node.setAttribute('data-slot', name);
  return sl;
}

function slotDown(sl, e) {
  const t = now();
  const r = sl.role;
  if (!r || D.fanOpen || D.inert || t < sl.lockUntil || sl.fading || (r.ignore && r.ignore())) {
    sl.f = { ignored: true, done: false };
    return;
  }
  const f = { role: r, t0: t, x0: e.x, y0: e.y, tx: 0, ty: 0, moved: 0, held: false, done: false, holds: [], timers: [] };
  sl.f = f;
  if (r.btn) fHold(f, r.btn);
  if (r.axis) setContrib(sl.name, r.axis[0], r.axis[1]);
  if (r.hold) {
    const ms = r.holdMs || 400;
    f.timers.push(
      setTimeout(() => {
        if (f.done || f.moved > SLOP) return;
        f.held = true;
        r.hold(f, e);
      }, ms),
    );
    ringLoop(sl, f, ms);
  }
  if (r.down) r.down(f, e, sl);
  input().vibrate(8);
}

function slotMove(sl, e) {
  const f = sl.f;
  if (!f || f.ignored || f.done) return;
  f.tx = e.tx;
  f.ty = e.ty;
  f.moved = Math.max(f.moved, Math.hypot(e.tx, e.ty));
  const r = f.role;
  if (r.dragAim && (f.moved > 10 || f.aimDrag)) {
    f.aimDrag = true;
    input().lookPx(e.dx * 0.9, e.dy * 0.9);
  }
  if (r.move) r.move(f, e, sl);
  if (f.optWheel && !f.optWheel.removed) f.optWheel.highlight(e.x, e.y);
}

function slotUp(sl, e) {
  const f = sl.f;
  sl.f = null;
  sl.c.ring(-1);
  if (!f || f.ignored) return;
  if (D.gone) {
    for (const b of f.holds) input().hold(b, false);
    f.holds.length = 0;
    return;
  }
  f.done = true;
  f.timers.forEach((id) => clearTimeout(id));
  const r = f.role;
  const cancelled = e.type === 'cancel';
  if (r.up) r.up(f, e, cancelled, sl);
  // release whatever this finger holds (a lever may hand a short jump to tapFor first)
  for (const b of f.holds) input().hold(b, false);
  f.holds.length = 0;
  if (r.axis) setContrib(sl.name, r.axis[0], 0);
  setContrib(sl.name + ':x', 'yaw', 0);
  if (r.extraAxis) setContrib(sl.name + ':e', r.extraAxis, 0);
  flushAxes();
  if (cancelled) return;
  if (f.held) {
    // the pill's options wheel: lifting over a choice picks it (else it stays open for a tap)
    if (f.optWheel && !f.optWheel.removed) {
      const i = f.optWheel.nearest(e.x, e.y);
      if (i >= 0) f.optWheel.choose(i);
    }
    if (r.release) r.release(f, e);
    return;
  }
  if (f.lever) return;
  const ms = now() - f.t0;
  const ax = Math.abs(e.tx);
  const ay = Math.abs(e.ty);
  if (ms <= SWIPE_MS && Math.max(ax, ay) >= SWIPE_MIN) {
    const dir = ay >= ax * 1.4 ? (e.ty < 0 ? 'swipeUp' : 'swipeDown') : ax >= ay * 1.4 ? (e.tx < 0 ? 'swipeLeft' : 'swipeRight') : null;
    if (dir && r[dir]) {
      r[dir](f, e);
      return;
    }
  }
  // a deliberate (slow) press still counts as a tap up to the role's own hold time
  if (ms <= (r.tapMax || 350) && f.moved <= SLOP && r.tap) r.tap(f, e);
  // a hold-only button (奪う, 飛び降りる, 切り離す …) tapped: say so instead of doing nothing
  else if (!r.tap && r.hold && !r.btn && !r.axis && f.moved <= SLOP) holdHint(r);
}

function holdHint(r) {
  const t = now();
  if (t - (D.hintAt || 0) < 1500 || !r.label) return;
  D.hintAt = t;
  D.ctx.toast('長押しで「' + r.label + '」', { ms: 1100 });
}

function fHold(f, b) {
  if (f.done || D.gone) return;
  input().hold(b, true);
  f.holds.push(b);
}

function fRelease(f, b) {
  const i = f.holds.indexOf(b);
  if (i < 0) return;
  f.holds.splice(i, 1);
  input().hold(b, false);
}

function ringLoop(sl, f, ms) {
  const step = () => {
    if (f.done || sl.f !== f) return;
    if (f.moved > SLOP || f.held) {
      sl.c.ring(f.held ? 1 : -1);
      return;
    }
    const el = now() - f.t0;
    if (el > 90) sl.c.ring(Math.min(1, (el - 90) / Math.max(1, ms - 90)));
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ---- reusable behaviours -------------------------------------------------------------------------------

/** the up slot as a lever: still for LEVER_MS = `btn` (jump); a slide down first = `slide` */
function lever(opts) {
  return {
    down(f) {
      f.timers.push(
        setTimeout(() => {
          if (f.done || f.slid) return;
          f.jumpAt = now();
          fHold(f, opts.btn);
        }, LEVER_MS),
      );
    },
    move(f, e) {
      if (!f.slid && e.ty > 14 && e.ty > Math.abs(e.tx)) {
        f.slid = true;
        f.lever = true;
        if (f.jumpAt) fRelease(f, opts.btn);
        if (opts.slideDown) opts.slideDown(f);
      } else if (f.slid && opts.slideBack && e.ty < 6) {
        f.slid = false;
        opts.slideBack(f);
      }
    },
    up(f, e, cancelled) {
      if (cancelled) return;
      if (f.slid || f.lever) {
        if (opts.slideEnd) opts.slideEnd(f, e);
        return;
      }
      // a quick tap or a short press: the jump is held at least MIN_JUMP_MS in all
      const heldFor = f.jumpAt ? now() - f.jumpAt : 0;
      if (!f.jumpAt) {
        if (f.moved <= SLOP) input().tapFor(opts.btn, MIN_JUMP_MS);
      } else if (heldFor < MIN_JUMP_MS) input().tapFor(opts.btn, MIN_JUMP_MS - heldFor);
    },
  };
}

/** 横 aim: a tap toggles the game's sticky aim, holding still aims while held, swipes switch / reload */
function aimRole(s, base) {
  return Object.assign(
    {
      down(f) {
        f.timers.push(
          setTimeout(() => {
            if (f.done || f.moved > SLOP) return;
            f.aimAt = now();
            fHold(f, 'aim');
          }, AIM_TAP_MS),
        );
      },
      up(f, e, cancelled) {
        if (cancelled || !f.aimAt) return;
        const heldFor = now() - f.aimAt;
        if (heldFor < AIM_MIN_MS) input().tapFor('aim', AIM_MIN_MS - heldFor);
      },
      tap(f) {
        if (!f.aimAt) input().tapFor('aim', 100);
      },
      swipeUp() {
        if (s.weapon.owned && s.weapon.owned.length > 1) input().press('weaponNext');
        else D.ctx.toast('ほかの武器がない', { ms: 1000 });
      },
    },
    base,
  );
}

function reloadSwipe() {
  const W = D.ctx.state.weapon;
  if (W.kind !== 'ranged') return;
  if (W.canReload) input().press('reload');
  else D.ctx.toast(W.needsReload ? '予備の弾がない' : '弾は満タン', { ms: 900 });
}

// ---- roles per situation -------------------------------------------------------------------------------

function computeRoles(s, ctx) {
  const P = s.player;
  const W = s.weapon;
  const N = s.near;
  const V = s.vehicle;
  const out = { main: null, up: null, side: null, plus: null, pill: null, cand2: null, scene: 'foot' };
  D.pillOffers = null;

  if (P.inVehicle && V) {
    vehicleRoles(s, out);
    return out;
  }
  if (P.state === 'jetpack') {
    out.scene = 'jetpack';
    out.main = { key: 'boost', ut: 'boost', icon: 'sprint', label: 'ブースト', tone: 'cyan', btn: 'sprint' };
    out.up = Object.assign(
      { key: 'jet_up', ut: 'jet_up', icon: D.jetDown ? 'arrow_down' : 'arrow_up', label: D.jetDown ? '下降' : '上昇' },
      lever({
        btn: 'jump',
        slideDown: (f) => {
          D.jetDown = true;
          fHold(f, 'crouch');
        },
        slideBack: (f) => {
          D.jetDown = false;
          fRelease(f, 'crouch');
          f.jumpAt = now();
          fHold(f, 'jump');
        },
        slideEnd: () => {
          D.jetDown = false;
        },
      }),
    );
    out.plus = gadgetRole(s, true);
    return out;
  }
  if (P.parachute || P.state === 'parachute') {
    out.scene = 'chute';
    out.up = {
      key: 'cut',
      ut: 'cut',
      icon: 'close',
      label: '切り離す',
      tone: 'ghost',
      holdMs: 500,
      hold: () => input().tapFor('crouch', 120),
    };
    return out;
  }
  if (P.swimming) {
    out.scene = 'swim';
    out.main = { key: 'dive', ut: 'dive', icon: 'arrow_down', label: '潜る', tone: 'cyan', btn: 'crouch' };
    out.up = Object.assign(
      { key: 'surface', ut: 'surface', icon: 'arrow_up', label: '浮上' },
      lever({ btn: 'jump', slideDown: () => input().tapFor('crouch', 120) }),
    );
    footPill(s, out);
    return out;
  }
  const chuteNow = label(s, 'jump') === 'パラシュート';
  if (chuteNow || D.airFall || (P.falling && !P.grounded && D.fallT > 0.9)) {
    out.scene = 'fall';
    if (chuteNow) out.up = { key: 'chute', ut: 'chute', icon: 'parachute', label: 'ひらく', tone: 'gold', on: true, pulse: true, btn: 'jump' };
    return out;
  }

  // ---- on foot ----
  out.scene = 'foot';
  if (P.carrying) {
    out.main = { key: 'throwc', ut: 'attack', icon: 'throw', label: '投げる', tone: 'coral', btn: 'attack', dragAim: true };
  } else if (W.kind === 'ranged') {
    const low = W.mag > 0 && W.clip !== null && W.clip <= Math.max(1, Math.floor(W.mag * 0.25)) && W.canReload;
    out.main = {
      key: 'shoot',
      ut: 'attack',
      icon: weaponIcon(W),
      label: '撃つ',
      tone: 'coral',
      btn: 'attack',
      dragAim: true,
      gauge: W.mag > 0 && W.clip !== null ? { v: W.clip / W.mag, color: low ? '#FFD23F' : '#FF3D71' } : null,
    };
    out.side = aimRole(s, {
      key: 'aim',
      ut: 'aim',
      icon: 'aim',
      label: P.aiming ? '解除' : '構える',
      tone: P.aiming ? 'cyan' : low ? 'gold' : undefined,
      lit: P.aiming,
      pulse: low && !P.aiming,
      badge: W.clip !== null && W.mag > 0 ? String(W.clip) : '',
      swipeDown: reloadSwipe,
    });
    out.reloadTag = low;
  } else if (W.kind === 'thrown') {
    out.main = { key: 'throw', ut: 'attack', icon: 'w_grenade', label: '投げる', tone: 'coral', btn: 'attack', dragAim: true, badge: W.total > 0 ? '×' + W.total : '' };
    out.side = aimRole(s, { key: 'aim', ut: 'aim', icon: 'target', label: P.aiming ? '解除' : 'ねらう', tone: P.aiming ? 'cyan' : undefined, lit: P.aiming });
  } else if (W.kind === 'melee') {
    out.main = { key: 'melee', ut: 'attack', icon: 'w_bat', label: String(W.short || '振る').slice(0, 5), tone: 'coral', btn: 'attack' };
    if (D.threatOn || P.aiming) out.side = aimRole(s, { key: 'fight', ut: 'fight', icon: 'target', label: P.aiming ? '解除' : 'ファイト', tone: P.aiming ? 'cyan' : undefined, lit: P.aiming });
  } else {
    const solid = D.punchSolid;
    out.main = {
      key: 'punch',
      ut: 'attack',
      icon: solid ? 'punch' : 'attack',
      label: solid ? 'パンチ' : '攻撃',
      tone: solid ? 'coral' : 'ghost',
      faint: !solid,
      btn: 'attack',
    };
    if (D.threatOn || P.aiming) out.side = aimRole(s, { key: 'fight', ut: 'fight', icon: 'target', label: P.aiming ? '解除' : 'ファイト', tone: P.aiming ? 'cyan' : undefined, lit: P.aiming });
  }
  const crouch = !!P.crouching;
  out.up = Object.assign(
    { key: 'jump', ut: 'jump', icon: crouch ? 'crouch' : 'jump', label: crouch ? 'しゃがみ中' : 'ジャンプ', on: crouch, tone: crouch ? 'gold' : undefined },
    lever({
      btn: crouch ? 'crouch' : 'jump',
      slideEnd: (f, e) => {
        if (e.ty > 24) input().tapFor('crouch', 100);
      },
    }),
  );
  if (crouch) {
    // しゃがみ中: a tap (or the slide again) stands up
    out.up.down = null;
    out.up.tap = () => input().tapFor('crouch', 100);
    out.up.up = (f, e, cancelled) => {
      if (!cancelled && f.slid && e.ty > 24) input().tapFor('crouch', 100);
    };
  }
  out.plus = gadgetRole(s, false);
  footPill(s, out);
  return out;
}

function gadgetRole(s, jet) {
  const g = s.gadget;
  if (!g || !g.id) return null;
  if (jet) {
    return {
      key: 'jet',
      ut: 'gadget',
      icon: 'jetpack',
      label: 'ジェット',
      tone: 'gold',
      on: true,
      btn: 'gadget',
      badge: Math.round(clamp(g.fuel, 0, 1) * 100) + '%',
      gauge: { v: clamp(g.fuel, 0, 1), color: g.fuel < 0.25 ? '#FF3D71' : '#FFD23F' },
    };
  }
  const lb = label(s, 'gadget') || g.short || 'ガジェット';
  return {
    key: 'gadget:' + g.id,
    ut: 'gadget',
    icon: GADGET_ICON[g.id] || 'gadget',
    // running (light on, magnet on …): the same tap turns it off (concept 4.12: 使用中は「OFF」の形)
    label: g.active ? 'OFF' : String(lb).slice(0, 5),
    tone: g.active ? 'gold' : undefined,
    on: !!g.active,
    lit: false,
    btn: 'gadget',
  };
}

/** the pill on foot / swimming: the game's offers (interact, ride) — the best one, the other on cand2 */
function footPill(s, out) {
  const N = s.near;
  const offers = [];
  const ride = N.rideOffer;
  if (ride) {
    const jack = /奪/.test(ride.label || '');
    const run = () => input().tapFor(ride.via, 120);
    offers.push({
      key: 'ride:' + ride.label,
      ut: 'ride',
      icon: RIDE_ICON[ride.kind] || 'car_enter',
      label: ride.label || '乗る',
      tone: jack ? 'coral' : 'cyan',
      target: ride.vehicle,
      run,
      tap: jack ? null : run,
      tapMax: jack ? 0 : HOLD_MS,
      holdMs: jack ? 400 : HOLD_MS,
      hold: jack ? run : (f) => pillOptions(f),
    });
  }
  const it = N.interact;
  // only what can be done now: a disabled offer (「…装備中」, closed) is not shown at all
  if (it.visible && it.enabled !== false && !(ride && (ride.via === 'interact' || N.target === ride.vehicle || it.label === ride.label))) {
    const holdS = N.interactHold;
    const o = {
      key: 'act:' + it.label,
      ut: 'act',
      icon: it.icon || 'interact',
      label: it.label,
      target: N.target,
      tone: N.kind === 'shop' ? 'gold' : undefined,
    };
    const crime = CRIME.test(it.label || '');
    if (crime) o.tone = 'coral';
    if (crime && !(holdS > 0)) {
      // a crime is never a tap: hold 0.4 s
      o.run = () => input().tapFor('interact', 120);
      o.holdMs = 400;
      o.hold = o.run;
    } else if (holdS > 0) {
      // the game's own hold: interact is held while the finger is down (its progress drawn as the ring)
      o.run = () => holdGame('interact', holdS + 0.15);
      o.btn = 'interact';
      o.holdProgress = true;
    } else {
      o.run = () => input().tapFor('interact', 120);
      o.tap = o.run;
      o.tapMax = HOLD_MS;
      o.holdMs = HOLD_MS;
      o.hold = (f) => pillOptions(f);
    }
    offers.push(o);
  }
  D.pillOffers = offers;
  if (!offers.length) return;
  const sig = offers.map((o) => o.key).join('|');
  if (sig !== D.offerSig) {
    D.offerSig = sig;
    D.swap = false;
  }
  const i = offers.length > 1 && D.swap ? 1 : 0;
  out.pill = offers[i];
  if (offers.length > 1) {
    const other = offers[1 - i];
    out.cand2 = { key: 'c2:' + other.key, ut: 'cand2', icon: other.icon, label: '', tap: () => (D.swap = !D.swap) };
  }
}

/**
 * a long press on the pill: everything that can be done here (8 at most) as a wheel — slide onto
 * one and lift, or lift and tap one. With a single choice there is nothing to choose: it runs.
 */
function pillOptions(f) {
  const list = (D.pillOffers || []).filter((o) => o && o.run);
  if (list.length < 2) {
    if (list[0]) list[0].run();
    return;
  }
  closeOptions();
  D.optWheel = D.ctx.wheel({
    title: 'できること',
    items: list.slice(0, 8).map((o) => ({ icon: o.icon, label: o.label, act: () => o.run() })),
    onClose: () => (D.optWheel = null),
  });
  if (f) f.optWheel = D.optWheel;
}

function closeOptions() {
  if (D.optWheel) {
    const w = D.optWheel;
    D.optWheel = null;
    w.close();
  }
}

/** 降りる / 飛び降りる take no touch while the get-in animation plays and 600 ms (game time) after it */
function exitGuard() {
  const s = D.ctx.state;
  return !!s && (s.player.entering || s.t - D.enterDoneT < ENTER_GUARD_MS / 1000);
}

function vehicleRoles(s, out) {
  const V = s.vehicle;
  const P = s.player;
  const W = s.weapon;
  const vc = V.ctx;
  const flags = (V.entity && V.entity.def && V.entity.def.flags) || {};
  // ＋ 撃つ (drive-by) only with a gun AND a threat; a calm drive keeps ＋ for nitro / boost or empty
  const gun = W.kind === 'ranged' && W.usable && (D.threatOn || !!s.combat.lock);
  const shoot = gun ? { key: 'driveby', ut: 'driveby', icon: weaponIcon(W), label: '撃つ', tone: 'coral', btn: 'attack', dragAim: true, badge: W.clip !== null && W.mag > 0 ? String(W.clip) : '' } : null;
  const air = vc === 'heli' || vc === 'plane';
  // pill: 降りる (tap) / 飛び降りる (hold; moving fast, or high up in an aircraft)
  const bail = V.canBail || (air && V.airborne && V.altitude > 4);
  out.pill = bail
    ? { key: 'bail', exitRole: true, ut: 'ride', icon: 'exit', label: '飛び降りる', tone: 'ghost', w: 132, h: 44, holdMs: air ? 600 : 400, hold: () => input().tapFor('enterExit', 120), ignore: exitGuard }
    : {
        key: 'exit',
        exitRole: true,
        ut: 'ride',
        icon: 'exit',
        label: '降りる',
        tone: 'ghost',
        w: 104,
        h: 44,
        ignore: exitGuard,
        tap: () => input().tapFor('enterExit', 120),
      };
  if (!P.driver) {
    out.scene = 'passenger';
    out.plus = shoot;
    return;
  }
  if (vc === 'heli') {
    out.scene = 'heli';
    out.main = {
      key: 'heli_up',
      ut: 'heli_up',
      icon: 'arrow_up',
      label: '上昇',
      tone: 'cyan',
      axis: ['lift', 1],
      move: (f, e) => {
        if (D.heliPro) setContrib('main:x', 'yaw', clamp(e.tx / 50, -1, 1));
      },
    };
    out.up = { key: 'heli_down', ut: 'heli_down', icon: 'arrow_down', label: '下降', axis: ['lift', -1] };
    const sp1 = label(s, 'special1');
    if (sp1) out.side = { key: 'sp1:' + sp1, ut: 'special1', icon: labelIcon(s, 'special1') || 'magic', label: sp1.slice(0, 5), btn: 'special1' };
    const atk = label(s, 'attack');
    const sp2 = label(s, 'special2');
    if (atk) out.plus = { key: 'heli_atk', ut: 'driveby', icon: labelIcon(s, 'attack') || 'attack', label: atk.slice(0, 4), tone: 'coral', btn: 'attack' };
    else if (sp2) out.plus = { key: 'sp2:' + sp2, ut: 'special', icon: labelIcon(s, 'special2') || 'magic', label: sp2.slice(0, 4), btn: 'special2' };
    return;
  }
  if (vc === 'plane') {
    out.scene = 'plane';
    out.main = { key: 'plane_thr', ut: 'throttle', icon: 'gas', label: 'スロットル', tone: 'cyan', axis: ['throttle', 1] };
    out.up = { key: 'slow', ut: 'brake', icon: 'brake', label: '減速', axis: ['brake', 1] };
    const atk = label(s, 'attack');
    const sp2 = label(s, 'special2');
    if (atk) out.plus = { key: 'pl_atk', ut: 'driveby', icon: 'attack', label: atk.slice(0, 4), tone: 'coral', btn: 'attack' };
    else if (sp2) out.plus = { key: 'sp2:' + sp2, ut: 'special', icon: 'nitro', label: sp2.slice(0, 4), btn: 'special2' };
    return;
  }
  if (vc === 'tank') {
    out.scene = 'tank';
    out.main = { key: 'cannon', ut: 'cannon', icon: 'attack', label: '砲撃', tone: 'coral', btn: 'attack', dragAim: true };
    const sp1 = label(s, 'special1');
    if (sp1) out.plus = { key: 'mg', ut: 'mg', icon: 'w_rifle', label: sp1.slice(0, 4), tone: 'coral', btn: 'special1' };
    return;
  }
  // ground vehicles and boats
  const bicycle = V.cls === 'bicycle';
  const boat = vc === 'boat';
  out.scene = bicycle ? 'bicycle' : boat ? 'boat' : vc === 'bike' ? 'bike' : 'car';
  const nitro = !!(flags.nitro || (V.entity && V.entity.nitro));
  out.main = {
    key: 'throttle',
    ut: 'throttle',
    icon: 'gas',
    label: bicycle ? 'こぐ' : 'アクセル',
    tone: 'cyan',
    axis: ['throttle', 1],
    move: (f, e) => {
      // slide up on アクセル = nitro (cars that have it)
      if (!nitro) return;
      if (!f.nitro && e.ty < -28) {
        f.nitro = true;
        fHold(f, 'sprint');
      } else if (f.nitro && e.ty > -18) {
        f.nitro = false;
        fRelease(f, 'sprint');
      }
    },
  };
  const back = boat || V.stopped || V.signed < -0.5;
  out.up = { key: 'brake', ut: 'brake', icon: back ? 'arrow_down' : 'brake', label: back ? 'バック' : 'ブレーキ', axis: ['brake', 1] };
  if (!boat && !bicycle && !flags.noHandbrake) {
    out.side = { key: 'drift', ut: 'drift', icon: 'handbrake', label: 'ドリフト', btn: 'handbrake', faint: D.driftFaint };
  }
  if (shoot) out.plus = shoot;
  else if (nitro) out.plus = { key: 'nitro', ut: 'nitro', icon: 'nitro', label: 'ニトロ', tone: 'coral', btn: 'sprint', badge: V.boost > 0 ? Math.round(V.boost * 100) + '%' : '' };
  else if (flags.boost) out.plus = { key: 'boost', ut: 'boost', icon: 'nitro', label: 'ブースト', tone: 'coral', btn: 'sprint' };
}

// ---- applying roles to the slots -----------------------------------------------------------------------

function applyRole(sl, role) {
  const c = sl.c;
  const t = now();
  const key = role ? role.key : '';
  // other content waits until the finger on the slot lifts (the same role still updates its label)
  if (sl.f && !sl.f.ignored && !sl.f.done && (!role || key !== sl.key)) return;
  if (!role) {
    sl.role = null;
    if (sl.key) {
      sl.key = '';
      fadeOut(sl);
    }
    return;
  }
  const changed = key !== sl.key;
  sl.role = role;
  const isPill = sl.name === 'pill';
  let cls = isPill ? 'ub-slot ub-pill' : 'ub-slot';
  if (role.faint) cls += ' ub-faint';
  if (role.lit) cls += ' ub-lit';
  if (role.pulse) cls += ' ub-pulse';
  if (!isPill && tooLong(role.label, c.spec.size, 9.5)) cls += ' ub-long';
  const patch = {
    icon: role.icon,
    label: role.label,
    tone: role.tone,
    on: !!role.on,
    off: !!role.off,
    badge: role.badge || '',
    cls,
  };
  if (isPill) {
    // the label font does not shrink with the scale: the pill widens to keep the label whole, but
    // its left edge stays right of the screen's middle (the player stands there); a label that
    // still does not fit gets a smaller font (11 / 10 / 9.5 px) rather than being cut
    const ctx = D.ctx;
    const S = ctx.S || 1;
    const em = labelEm(role.label);
    const maxCss = Math.max(PILL_MAX * S, ctx.pos(PILL_R, PILL_Y, A).x - (ctx.W / 2 + 4));
    const wCss = Math.max((role.w || pillW(role.label)) * S, Math.min(em * 12.4 + 58, maxCss));
    const w = Math.round((wCss / S) * 10) / 10;
    const space = wCss - 58; // padding, icon, gap, border
    let fs = 12;
    for (const f of [12, 11, 10, 9.5]) {
      fs = f;
      if (em * f * 1.03 <= space) break;
    }
    if (fs < 12) patch.cls += ' ub-f' + String(fs).replace('.', '');
    const h = role.h || 48;
    patch.w = w;
    patch.h = h;
    patch.x = PILL_R - w / 2;
  }
  if (changed) {
    sl.key = key;
    c.node.setAttribute('data-ut', role.ut);
    sl.lockUntil = t + (isPill ? PILL_LOCK_MS : CHANGE_LOCK_MS);
  }
  c.set(patch);
  if (!sl.shown || sl.fading) fadeIn(sl, isPill);
}

function greyed(role) {
  return Object.assign({}, role, { off: true, ignore: () => true });
}

function fadeIn(sl, slide) {
  const n = sl.c.node;
  if (sl.anim) {
    try {
      sl.anim.cancel();
    } catch (_) {
      /* ignore */
    }
    sl.anim = null;
  }
  sl.fading = false;
  n.style.pointerEvents = '';
  sl.c.show(true);
  sl.shown = true;
  if (n.animate) {
    sl.anim = n.animate(
      slide
        ? [
            { opacity: 0, transform: 'translateX(14px)' },
            { opacity: 1, transform: 'translateX(0)' },
          ]
        : [
            { opacity: 0, transform: 'scale(.86)' },
            { opacity: 1, transform: 'scale(1)' },
          ],
      { duration: slide ? 160 : 140, easing: 'ease-out' },
    );
    sl.anim.onfinish = () => (sl.anim = null);
  }
}

function fadeOut(sl) {
  const n = sl.c.node;
  if (!sl.shown) return;
  sl.shown = false;
  sl.fading = true;
  n.style.pointerEvents = 'none'; // hit-test off at once
  const done = () => {
    sl.anim = null;
    sl.fading = false;
    n.style.pointerEvents = '';
    if (!sl.shown) sl.c.show(false);
  };
  if (n.animate) {
    if (sl.anim) {
      try {
        sl.anim.cancel();
      } catch (_) {
        /* ignore */
      }
    }
    sl.anim = n.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-in' });
    sl.anim.onfinish = done;
    sl.anim.oncancel = () => {
      sl.fading = false;
      n.style.pointerEvents = '';
    };
  } else done();
}

// ---- the ≡ tool and its fan --------------------------------------------------------------------------------

function toolItems(s, scene) {
  const W = s.weapon;
  const V = s.vehicle;
  const inp = input();
  const many = W.owned && W.owned.length > 1;
  const view = { k: 'view', icon: 'camera', label: '視点', act: () => inp.press('camera') };
  const weapons = many ? { k: 'weapon', icon: 'weapon', label: '武器', act: () => inp.press('weaponWheel') } : null;
  const gadget = {
    k: 'gadget',
    icon: 'gadget',
    label: 'ガジェット',
    // no gadget: a tap opens the game's gadget wheel; with one: held past 0.4 s opens it
    act: () => (s.gadget && s.gadget.id ? holdGame('gadget', 0.5) : inp.tapFor('gadget', 120)),
  };
  const items = { k: 'items', icon: 'hand', label: 'アイテム', act: () => D.ctx.unsupported() };
  if (scene === 'foot') {
    return [
      view,
      weapons,
      gadget,
      items,
      { k: 'emote', icon: 'emote', label: 'エモート', act: () => inp.press('emote') },
      { k: 'crouch', icon: 'crouch', label: s.player.crouching ? '立つ' : 'しゃがむ', act: () => inp.tapFor('crouch', 100) },
    ];
  }
  if (scene === 'heli' || scene === 'plane') {
    return [view, null, { k: 'radio', icon: 'radio', label: 'ラジオ', act: () => inp.press('radio') }, null, null, { k: 'mode', icon: 'heli', label: D.heliPro ? 'プロ操縦' : 'かんたん', act: () => (D.heliPro = !D.heliPro) }];
  }
  if (scene === 'passenger') {
    return [view, weapons, { k: 'radio', icon: 'radio', label: 'ラジオ', act: () => D.ctx.unsupported() }, null, null, null];
  }
  if (V) {
    const flags = (V.entity && V.entity.def && V.entity.def.flags) || {};
    const bicycle = V.cls === 'bicycle';
    return [
      view,
      weapons,
      bicycle ? null : { k: 'radio', icon: 'radio', label: 'ラジオ', act: () => inp.press('radio') },
      { k: 'horn', icon: bicycle ? 'bell' : 'horn', label: bicycle ? 'ベル' : 'ホーン', act: () => inp.tapFor('horn', 250) },
      bicycle || flags.noLights
        ? null
        : {
            k: 'lights',
            icon: 'lights',
            label: V.lights ? 'ライト消す' : 'ライト',
            // the game toggles on ↔ off; from 'auto' (already lit at night) the first press only fixes 'on'
            act: () => {
              inp.press('lights');
              if (V.lights && V.lightsMode === 'auto') D.later.push({ frames: 3, fn: () => input().press('lights') });
            },
          },
      flags.siren ? { k: 'siren', icon: 'siren', label: 'サイレン', act: () => inp.tapFor('special1', 120) } : null,
    ];
  }
  if (scene === 'swim') return [view, null, null, items, null, null];
  if (scene === 'jetpack') return [view, gadget, null, items, null, { k: 'off', icon: 'close', label: 'やめる', act: () => inp.tapFor('gadget', 120) }];
  return [view, gadget, null, null, null, null];
}

/** hold a button for `sec` of GAME time (the game measures its own hold times in game time) */
function holdGame(name, sec) {
  input().hold(name, true);
  D.gHolds.push({ name, until: (D.ctx.state ? D.ctx.state.t : 0) + sec, frames: 0 });
}

function tickGameHolds(s) {
  if (!D.gHolds.length) return;
  D.gHolds = D.gHolds.filter((h) => {
    h.frames++;
    if (s.t >= h.until && h.frames > 2) {
      input().hold(h.name, false);
      return false;
    }
    return true;
  });
}

function openFan(open) {
  D.fanOpen = open;
  D.back.classList.toggle('on', open);
  D.tool.set({ cls: open ? 'ub-tool ub-open' : 'ub-tool' });
  for (const k of ['main', 'up', 'side', 'plus', 'pill', 'cand2']) D.slots[k].c.node.style.opacity = open ? '0.2' : D.inert ? '0.25' : '';
  if (open) {
    D.fanScene = D.scene;
    D.fanItems = toolItems(D.ctx.state, D.scene);
    D.fan.forEach((b, i) => {
      const it = D.fanItems[i];
      b.node.setAttribute('data-ut', it ? 'fan-' + it.k : 'fan-empty');
      b.set({ icon: it ? it.icon : 'dot', label: it ? it.label : '', cls: it ? 'ub-fan' + (tooLong(it.label, 48, 8.5) ? ' ub-long' : '') : 'ub-fan ub-empty' });
      b.show(true);
      if (b.node.animate) b.node.animate([{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 120 + i * 20, easing: 'ease-out' });
    });
  } else D.fan.forEach((b) => b.show(false));
}

function runFan(i) {
  const it = D.fanItems && D.fanItems[i];
  openFan(false);
  if (it && it.act) it.act();
}

/** a flick from ≡: the fan item whose direction is nearest (within ±14°) runs without opening */
function flickPick(e) {
  const ang = Math.atan2(e.ty, e.tx);
  let best = -1;
  let bestD = 1e9;
  FAN.forEach((p, i) => {
    const a = Math.atan2(p.y - TOOL.y, p.x - TOOL.x);
    let d = Math.abs(a - ang);
    if (d > Math.PI) d = 2 * Math.PI - d;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  if (best < 0 || bestD > (14 * Math.PI) / 180) return false;
  D.fanItems = toolItems(D.ctx.state, D.scene);
  const it = D.fanItems[best];
  if (!it) return false;
  it.act();
  return true;
}

// ---- world markers and the stick trail -----------------------------------------------------------------------

function div(cls, parent) {
  const n = document.createElement('div');
  n.className = cls;
  (parent || D.ctx.root).appendChild(n);
  return n;
}

function placeMarkers(s, roles) {
  const ctx = D.ctx;
  // ▼ over the person a punch would hit
  let tri = null;
  if (D.npcFront && roles.main && roles.main.key === 'punch' && s.near.npc) tri = ctx.project(s.near.npc, 2.05);
  if (tri) {
    D.tri.style.display = 'block';
    D.tri.style.left = tri.x + 'px';
    D.tri.style.top = tri.y - 13 + 'px';
  } else D.tri.style.display = 'none';
  // [ ] around what the pill acts on
  const pr = roles.pill;
  const tg = pr && pr.target && !s.player.inVehicle ? pr.target : null;
  const p = tg ? ctx.project(tg, 0.8) : null;
  if (p && tg.pos && s.player.pos) {
    const d = Math.max(1, Math.hypot(tg.pos.x - s.player.pos.x, tg.pos.z - s.player.pos.z));
    const big = tg.def && tg.def.class ? 2.6 : 1.3;
    const sz = clamp((ctx.H * 0.9 * big) / d / 2.2, 48, 240);
    D.brk.style.display = 'block';
    D.brk.style.left = p.x + 'px';
    D.brk.style.top = p.y + 'px';
    D.brk.style.width = sz + 'px';
    D.brk.style.height = sz * 0.75 + 'px';
    D.brk.classList.toggle('coral', pr.tone === 'coral');
  } else D.brk.style.display = 'none';
}

function trail(x, y, info) {
  if (!D || D.gone) return;
  const T = D.trail;
  if (!info.active) {
    T.root.classList.add('off');
    return;
  }
  T.root.classList.remove('off');
  T.root.classList.toggle('run', !!D.sprintOn);
  T.o.style.left = info.ox + 'px';
  T.o.style.top = info.oy + 'px';
  T.f.style.left = info.px + 'px';
  T.f.style.top = info.py + 'px';
  const dx = info.px - info.ox;
  const dy = info.py - info.oy;
  T.l.style.left = info.ox + 'px';
  T.l.style.top = info.oy + 'px';
  T.l.style.width = Math.hypot(dx, dy) + 'px';
  T.l.style.transform = 'rotate(' + Math.atan2(dy, dx) + 'rad)';
}

// ---- layout tweaks for small phones --------------------------------------------------------------------------

/** keep ≥ MIN_GAP css px between the up and ＋ centres (＋ moves away from 上 along their line), ≡ inside */
function relayoutPlus() {
  const ctx = D.ctx;
  const key = ctx.W + 'x' + ctx.H;
  if (key === D.layoutKey) return;
  D.layoutKey = key;
  const u = ctx.pos(SLOT.up.x, SLOT.up.y, A);
  const p = ctx.pos(SLOT.plus.x, SLOT.plus.y, A);
  const d = Math.hypot(p.x - u.x, p.y - u.y);
  let x = SLOT.plus.x;
  let y = SLOT.plus.y;
  if (d < MIN_GAP && d > 0) {
    const k = (MIN_GAP - d) / ctx.S / d;
    x += (p.x - u.x) * k;
    y += (p.y - u.y) * k;
  }
  D.slots.plus.c.set({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
  if (D.gPlus) D.gPlus.set({ x, y });
  // ≡ keeps its whole 44 px target on screen (its hit size does not shrink with the scale)
  const tx = Math.min(TOOL.x, 390 - (ctx.size(TOOL.size) / 2 + 1) / ctx.S);
  D.tool.set({ x: Math.round(tx * 10) / 10 });
}

// ---- per-frame situation filters -------------------------------------------------------------------------------

function senses(s, dt) {
  const P = s.player;
  const W = s.weapon;
  // falling time (free fall shows ひらく only when the game offers the parachute)
  D.fallT = P.falling && !P.grounded ? D.fallT + dt : 0;
  // threat: someone hurt us, or we attacked, within 8 s, or a target is locked — on after 0.3 s
  // (bare hands / melee: ファイト on 横; a gun in a vehicle: 撃つ on ＋)
  const C = s.combat;
  const sig = C.sinceHurt < 8 || C.sinceAttack < 8 || !!C.lock;
  D.threatT = sig ? D.threatT + dt : 0;
  if (sig && D.threatT >= 0.3) D.threatOn = true;
  else if (!sig) D.threatOn = false;
  // a person within 3 m in front (±55°)
  let front = false;
  const n = s.near.npc;
  if (n && s.near.npcDist < 3 && P.pos) {
    const fx = Math.sin(P.yaw);
    const fz = Math.cos(P.yaw);
    const dx = n.pos.x - P.pos.x;
    const dz = n.pos.z - P.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    front = (fx * dx + fz * dz) / d > Math.cos((55 * Math.PI) / 180);
  }
  D.npcFront = front;
  if (front || D.threatOn) D.solidUntil = D.clock + 2;
  D.punchSolid = D.clock < D.solidUntil;
  // auto reload: idle for 2 s with a gun, not aiming, magazine under half (at most every 3 s)
  if (W.kind === 'ranged' && W.canReload && W.mag > 0 && W.clip !== null && W.clip < W.mag * 0.5 && !P.aiming && !P.inVehicle && C.sinceAttack > 2 && D.clock - D.autoReloadT > 3) {
    D.autoReloadT = D.clock;
    input().press('reload');
  }
  // drift: faint below 15 km/h, solid above 20
  const V = s.vehicle;
  if (V) {
    if (V.kmh < 15) D.driftFaint = true;
    else if (V.kmh > 20) D.driftFaint = false;
  } else D.driftFaint = true;
  // vehicle entry time (no exit for a moment after getting in)
  if (P.inVehicle && (P.entering || !D.wasIn)) D.enterDoneT = s.t;
  // stepping out of an aircraft high up: free fall at once (no foot controls, no 乗る for the
  // aircraft overhead) until the game offers the parachute, the ground or the water
  if (P.inVehicle && V) D.airExit = (V.ctx === 'heli' || V.ctx === 'plane') && V.airborne && V.altitude > 4;
  else if (D.wasIn && D.airExit) D.airFall = true;
  if (D.airFall && (P.inVehicle || P.swimming || P.parachute || P.state !== 'foot' || (P.grounded && !P.falling && D.airFallT > 0.2))) D.airFall = false;
  D.airFallT = D.airFall ? D.airFallT + dt : 0;
  if (!P.inVehicle) D.airExit = false;
  D.wasIn = P.inVehicle;
  // sprint: past the stick's edge (raw > 1.0) for 120 ms, off below 0.7 (on foot / swimming)
  const st = D.ctx.stick;
  const can = (s.context === 'foot' && P.state !== 'jetpack') || P.swimming;
  if (can && st.active) {
    if (st.raw > 1.0) D.sprintT += dt;
    else D.sprintT = 0;
    if (!D.sprintOn && D.sprintT >= 0.12) {
      D.sprintOn = true;
      input().hold('sprint', true);
    } else if (D.sprintOn && st.raw < 0.7) {
      D.sprintOn = false;
      input().hold('sprint', false);
    }
  } else if (D.sprintOn && !D.dash) {
    D.sprintOn = false;
    D.sprintT = 0;
    input().hold('sprint', false);
  }
  if (D.sprintOn || D.dash || P.sprinting) D.lastRun = D.clock;
  // dash lock: keeps running forward until a left touch, a stop or a context change
  if (D.dash) {
    if (s.context !== 'foot' || P.state !== 'foot' || (D.clock - D.dashT > 0.8 && P.speed < 1.0)) endDash();
    else if (!st.active) input().move(0, 1);
  }
}

function startDash() {
  if (D.dash) return;
  D.dash = true;
  D.dashT = D.clock;
  input().hold('sprint', true);
  input().move(0, 1);
  D.dashTag.show(true);
}

function endDash() {
  if (!D.dash) return;
  D.dash = false;
  input().hold('sprint', false);
  if (!D.ctx.stick.active) input().move(0, 0);
  D.dashTag.show(false);
}

// ---- help (？) ---------------------------------------------------------------------------------------------------

function help(s) {
  const lines = [
    ['左半分をなぞる', '移動（外まで倒し続けると走る）'],
    ['走りながら左を上へはじく', 'ダッシュ固定 ≫（左に触れると解除）'],
    ['右半分をドラッグ', 'カメラ／人や的をタップ：ロックオン'],
    ['主（右下の大）', '攻撃・撃つ（ドラッグで狙いを動かす）／アクセル／上昇'],
    ['上', 'ジャンプ（下へなぞる：しゃがむ）／ブレーキ・バック／下降'],
    ['横', '構える（タップで切替・長押しの間だけ）、上へはじく：次の武器、下へ：リロード／ドリフト'],
    ['＋', 'ガジェット（長押し：ガジェット一覧）／ニトロ／車から撃つ（銃を持っていて交戦中）'],
    ['ピル', '乗る・買う・拾う（長押し：選択肢）、左の丸：候補の入れ替え／降りる・飛び降りる（長押し）'],
    ['≡', '視点・武器・ガジェット・アイテム・エモート・しゃがむ（はじくと直接）'],
  ];
  if (s && D && D.cur) {
    const r = D.cur;
    const nm = (x) => (x ? x.label || x.key : '—');
    lines.push('今：主＝' + nm(r.main) + '／上＝' + nm(r.up) + '／横＝' + nm(r.side) + '／＋＝' + nm(r.plus) + (r.pill ? '／ピル＝' + r.pill.label : ''));
  }
  return lines;
}

// ---- registration ------------------------------------------------------------------------------------------------

registerSkin({
  id: 'B',
  letter: 'B',
  name: '親指アーク',
  short: '親指',
  ghost: 'none',
  stick: { radius: 56, dead: 0.12, follow: 1.3, sprint: false, pedals: false, zone: { x0: 0, x1: 195, y0: 270, y1: 844 } },
  help,
  mount(ctx) {
    D = {
      ctx,
      contrib: {},
      axisLast: { throttle: 0, brake: 0, lift: 0, yaw: 0 },
      slots: {},
      fanOpen: false,
      fanItems: null,
      inert: false,
      clock: 0,
      fallT: 0,
      threatT: 0,
      threatOn: false,
      solidUntil: -1,
      punchSolid: false,
      npcFront: false,
      driftFaint: true,
      enterDoneT: -1e9,
      airExit: false,
      airFall: false,
      airFallT: 0,
      pillOffers: null,
      optWheel: null,
      wasIn: false,
      sprintT: 0,
      sprintOn: false,
      lastRun: -1e9,
      dash: false,
      dashT: 0,
      jetDown: false,
      heliPro: false,
      gHolds: [],
      autoReloadT: -1e9,
      later: [],
      swap: false,
      offerSig: '',
      pillCand: '',
      pillCandAt: 0,
      pillGoneAt: 0,
      layoutKey: '',
      scene: 'foot',
      cur: null,
    };
    const st = document.createElement('style');
    st.textContent = CSS;
    ctx.root.appendChild(st);
    // under everything: world markers and the stick trail
    D.tri = div('ub-tri');
    D.brk = div('ub-brk');
    const tr = div('ub-trail off');
    D.trail = { root: tr, l: div('l', tr), o: div('o', tr), f: div('f', tr) };
    // gauges behind the slots (clip, fuel)
    D.gMain = ctx.ring({ x: SLOT.main.x, y: SLOT.main.y, size: SLOT.main.size + 14, anchor: A, value: 1, hidden: true });
    D.gPlus = ctx.ring({ x: SLOT.plus.x, y: SLOT.plus.y, size: SLOT.plus.size + 12, anchor: A, value: 1, hidden: true });
    // the arc
    D.slots.side = makeSlot(ctx, 'side', SLOT.side);
    D.slots.plus = makeSlot(ctx, 'plus', SLOT.plus);
    D.slots.up = makeSlot(ctx, 'up', SLOT.up);
    D.slots.main = makeSlot(ctx, 'main', SLOT.main);
    D.slots.pill = makeSlot(ctx, 'pill', { x: PILL_R - 55, y: PILL_Y, w: 110, h: 48 }, { flashOnChange: false });
    D.slots.cand2 = makeSlot(ctx, 'cand2', { x: PILL_R - 110 - 30, y: PILL_Y, size: 44 });
    D.reloadTag = ctx.label({ x: 230, y: 784, anchor: A, text: '↓リロード', tone: 'gold', hidden: true });
    D.dashTag = ctx.label({ x: 60, y: 790, anchor: 'lb', text: '≫ 固定', tone: 'gold', hidden: true });
    // ≡ tool: tap = fan, flick = the item in that direction
    D.tool = ctx.button({
      id: 'tool',
      x: TOOL.x,
      y: TOOL.y,
      size: TOOL.size,
      anchor: A,
      icon: 'menu',
      cls: 'ub-tool',
      flashOnChange: false,
      ring: false,
      down: (e) => {
        D.toolF = { t0: now(), ignored: D.inert };
      },
      up: (e) => {
        const f = D.toolF;
        D.toolF = null;
        if (!f || f.ignored || e.type === 'cancel') return;
        const d = Math.hypot(e.tx, e.ty);
        if (d >= 40 && now() - f.t0 < 600) {
          if (!D.fanOpen) flickPick(e);
          return;
        }
        if (d <= SLOP) openFan(!D.fanOpen);
      },
    });
    // the fan: a backdrop that closes it, six fixed positions over it
    D.back = div('ub-back');
    D.back.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openFan(false);
    });
    D.fan = FAN.map((p, i) =>
      ctx.button({
        id: 'fan' + (i + 1),
        x: p.x,
        y: p.y,
        size: 48,
        anchor: A,
        icon: 'dot',
        hidden: true,
        flashOnChange: false,
        tap: () => runFan(i),
      }),
    );
    D.fan.forEach((b, i) => b.node.setAttribute('data-slot', 'fan' + (i + 1)));
    // the left half: the stick (trail drawn here), a flick up while running = dash lock
    ctx.setStick({ onChange: (x, y, info) => trail(x, y, info) });
    ctx.zone('left', {
      tapMs: 180,
      slop: 10,
      down: () => endDash(),
      swipeUp: (e) => {
        const s = ctx.state;
        if (!s || s.context !== 'foot' || s.player.state !== 'foot') return;
        const R = 56 * ctx.S;
        const ang = Math.abs(Math.atan2(e.tx, -e.ty));
        const running = D.clock - D.lastRun < 0.6 || s.player.speed > 3.5;
        if (-e.ty >= 2 * R && ang <= (25 * Math.PI) / 180 && e.ms <= 250 && running) startDash();
      },
    });
    ctx.edgeIgnore(12);
    ctx.controlsHeight((D.ctlH = 220));
  },
  update(s, dt, ctx) {
    D.clock += dt;
    tickGameHolds(s);
    if (D.later.length) {
      D.later = D.later.filter((l) => {
        if (--l.frames > 0) return true;
        l.fn();
        return false;
      });
    }
    relayoutPlus();
    senses(s, dt);
    const P = s.player;
    // inert while the body is not ours (ragdoll, climbing)
    const inert = !!(P.ragdoll || P.climbing);
    if (inert !== D.inert) {
      D.inert = inert;
      if (inert && D.fanOpen) openFan(false);
      for (const k of ['main', 'up', 'side', 'plus', 'pill', 'cand2']) D.slots[k].c.node.style.opacity = inert ? '0.25' : '';
    }
    const roles = computeRoles(s, ctx);
    D.cur = roles;
    D.scene = roles.scene;
    // the pill's options wheel goes when what it offered is no longer here
    if (D.optWheel && (D.optWheel.removed || !D.pillOffers || D.pillOffers.length < 2)) closeOptions();
    if (D.fanOpen && D.fanScene !== D.scene) openFan(false);
    applyRole(D.slots.main, roles.main);
    applyRole(D.slots.up, roles.up);
    applyRole(D.slots.side, roles.side);
    applyRole(D.slots.plus, roles.plus);
    // the pill: a new offer shows after 120 ms of standing still, a lost one stays grey for 300 ms
    const t = now();
    const pill = D.slots.pill;
    let pr = roles.pill;
    const pk = pr ? pr.key : '';
    if (pk !== D.pillCand) {
      D.pillCand = pk;
      D.pillCandAt = t;
    }
    const old = pill.key && pill.role && !pill.role.exitRole ? pill.role : null;
    if (P.inVehicle) D.pillGoneAt = 0;
    else if (!pr) {
      if (old && !D.pillGoneAt) D.pillGoneAt = t;
      pr = old && t - D.pillGoneAt < GREY_GRACE_MS ? greyed(old) : null;
    } else {
      D.pillGoneAt = 0;
      if (pk !== pill.key && t - D.pillCandAt < PILL_STABLE_MS) pr = old ? greyed(old) : null;
    }
    applyRole(pill, pr);
    const c2 = roles.cand2 && pr === roles.pill ? roles.cand2 : null;
    if (c2) D.slots.cand2.c.set({ x: PILL_R - (pill.c.spec.w || 110) - (ctx.size(44) / 2 + 10) / ctx.S });
    applyRole(D.slots.cand2, c2);
    // held interaction: the game's own progress on the pill's ring
    if (pill.f && !pill.f.ignored && pill.role && pill.role.holdProgress) pill.c.ring(s.near.holdProgress > 0 ? s.near.holdProgress : 0.02);
    // gauges
    const gm = roles.main && roles.main.gauge && !D.fanOpen ? roles.main.gauge : null;
    D.gMain.show(!!gm);
    if (gm) D.gMain.set({ value: Math.round(gm.v * 100) / 100, color: gm.color });
    const gp = roles.plus && roles.plus.gauge && !D.fanOpen ? roles.plus.gauge : null;
    D.gPlus.show(!!gp);
    if (gp) D.gPlus.set({ value: Math.round(gp.v * 100) / 100, color: gp.color });
    D.reloadTag.show(!!roles.reloadTag && !D.fanOpen);
    // the stick feeds yaw in a heli (easy mode: the stick's x also turns the nose)
    const V = s.vehicle;
    setContrib('stick', 'yaw', V && V.ctx === 'heli' && P.driver && !D.heliPro ? ctx.stick.x * 0.7 : 0);
    // tanks drive with the stick's pedals; everything else leaves the pedals to the arc
    const tank = !!(V && V.ctx === 'tank');
    if (tank !== !!D.tankPedals) {
      D.tankPedals = tank;
      ctx.setStick({ pedals: tank });
    }
    flushAxes();
    placeMarkers(s, roles);
    const ch = roles.pill ? 282 : 220;
    if (ch !== D.ctlH) ctx.controlsHeight((D.ctlH = ch));
  },
  unmount() {
    // the framework removes the components and releases every input right after this: fingers
    // still down end here, their timers must not press anything any more
    if (!D) return;
    D.gone = true;
    endDash();
    for (const k in D.slots) {
      const f = D.slots[k].f;
      if (f && !f.ignored) {
        f.done = true;
        f.timers.forEach((id) => clearTimeout(id));
      }
    }
  },
});
