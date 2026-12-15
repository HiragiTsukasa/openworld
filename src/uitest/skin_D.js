// MUGEN CITY — UI test room, skin D「すっきりクラシック」(concept D).
//
// Today's right-hand layout kept as FIXED SLOTS — P (main, big), A (left), B (diagonal), C (up),
// the outer ring D E F, and ⋯ — whose places never move. A slot shows only what can be used right
// now; an empty slot stays empty (nothing shifts into it). One pill above the cluster carries
// 乗る / 買う / 拾う / 降りる …; a vehicle swaps the whole set (P becomes アクセル); the heli
// keeps a short altitude lever on the right edge. Rarely used actions live in ⋯ (tap = a fan,
// press-and-slide = pick, hold an item 0.6 s = pin it to E). The left side is an invisible stick
// (pushed far = run). Everything goes through ctx.input; every label and visibility comes from
// the state snapshot.
//
// Slot behaviour is handled per finger: the content under a finger is frozen until it lifts,
// a slot that just appeared ignores touches for 180 ms (they fall through to the camera), the
// pill for 200 ms after its content changed, 降りる for 0.6 s after getting in, and getting in /
// out kills whatever a finger was holding (pressing again is needed).

import { registerSkin } from './skins.js';
import { weaponIcon } from '../ui/icons.js';

// ---- geometry (design px of the 390 × 844 mock; centres; right-handed) ---------------------------
const AN = 'rb'; // the cluster keeps its distance to the right / bottom edges
const SLOT = {
  P: { x: 330, y: 736, size: 80 }, // 主
  A: { x: 234, y: 729, size: 62 }, // 左（跳ぶ・止まる）
  B: { x: 266, y: 665, size: 52 }, // 斜め（構え・技）
  C: { x: 330, y: 640, size: 52 }, // 上（補給・加速）
  D: { x: 200, y: 668, size: 46 }, // 外・下（持ち替え・合図）
  E: { x: 236, y: 604, size: 46 }, // 外・中（ピン留め・乗り物の特殊）
  F: { x: 296, y: 586, size: 46 }, // 外・上（ガジェット・車から撃つ）
};
const MORE = { x: 354, y: 574, size: 44 }; // ⋯（常時・薄い）
const PILL = { r: 376, y: 516, h: 46, min: 96, max: 176 }; // right-aligned; left edge ≥ 200 (never over the player)
const AIRSET = {
  lever: { x: 345, y: 708, w: 58, h: 184 },
  yawL: { x: 204, y: 770, size: 52 },
  yawR: { x: 270, y: 770, size: 52 },
  hatk: { x: 237, y: 700, size: 62 },
  hsp1: { x: 270, y: 632, size: 46 },
  hsp2: { x: 206, y: 630, size: 46 },
};
const MOVABLE = ['D', 'E', 'F', 'M']; // the outer ring gives way on small phones (P A B C never move)
const GAP = 10; // css px between two round controls, at least
const FAN_IN = { r: 110, a: [182, 212, 242, 272] }; // ⋯ fan: first four items (degrees, screen y down)
const FAN_OUT = { r: 175, a0: 190, a1: 268 }; // the rest spread on an outer arc
const FAN_ITEM = 52;

// ---- timings -----------------------------------------------------------------------------------------
const SLOP = 12;
const TAP_MS = 350;
const NEW_GUARD_MS = 180; // a control that just appeared: touches go to the camera
const SWAP_GUARD_MS = 120; // a slot whose content just changed
const PILL_GUARD_MS = 200; // the pill whose content just changed
const ENTER_GUARD_S = 0.6; // 降りる right after getting in (game time)
const EXIT_GUARD_S = 0.6; // the pill (乗る …) right after getting out: a double tap on 降りる does not get back in
const FRAME_MAX = 190; // the red frame's height cap (css px): a target right at the camera is not a wall of red
const PILL_SHOW_S = 0.1;
const PILL_HIDE_S = 0.4;
const LOCK_ON_S = 0.3; // 戦闘中 → ロック shows after this …
const LOCK_OFF_S = 4; // … and goes this long after the fight signals ended
const RELOAD_OFF_S = 0.6;
const DRAG_LOOK_PX = 16; // P with a gun: slide this far = shoot and look at once
const RUN_ON = 0.85; // stick pushed past 0.85 R = run (at once)
const RUN_OFF = 0.72;
const RUN_MIN_HOLD = 0.32; // the game toggles a sprint lock on a sprint tap < 0.25 s: never that short
const AUTORUN_S = 1.0;
const LONG_DOWN_S = 1.2; // a fall longer than this hides the controls (shorter: dimmed only)
const MORE_SLIDE_PX = 22;
const PIN_MS = 600;
const STORE_KEY = 'mugen.uitest.D';

const CSS = `
.ut-tb.ud-slot::before{content:'';position:absolute;inset:-4px;border-radius:50%}
.ut-tb.ud-pill::before{content:'';position:absolute;left:-6px;right:-6px;top:-6px;bottom:-6px;border-radius:999px}
.ut-tb.ud-quiet{opacity:.6;border-color:rgba(170,176,192,.55);background:rgba(10,14,24,.3);box-shadow:none}
.ut-tb.ud-quiet>svg{opacity:.85}
.ut-tb.ud-more{opacity:.55;background:rgba(10,14,24,.28);border-color:rgba(255,255,255,.26);box-shadow:none}
.ut-tb.ud-more.ud-open{opacity:1;border-color:#FFD23F}
.ut-tb.ud-lit{background:radial-gradient(120% 120% at 30% 18%,rgba(170,252,255,.55),rgba(20,150,165,.72) 58%,rgba(6,60,72,.82));border-color:#2DE2E6;box-shadow:0 0 0 3px rgba(45,226,230,.25),0 0 20px rgba(45,226,230,.5)}
.ut-tb.ud-blink{animation:ud-blink .8s ease-in-out infinite}
@keyframes ud-blink{0%,100%{box-shadow:0 0 0 0 rgba(255,210,63,0),0 0 10px rgba(255,210,63,.4)}50%{box-shadow:0 0 0 6px rgba(255,210,63,.3),0 0 28px rgba(255,210,63,.75)}}
.ut-tb.ud-inert{opacity:.35!important}
.ut-tb.ud-off{opacity:.38}
.ut-tb.ud-slot:not(.pl):not(.xl){container-type:inline-size}
.ut-tb.ud-slot:not(.pl):not(.xl) .lb{font-size:clamp(7.5px,18.5cqi,10px);letter-spacing:-.04em;max-width:100%}
.ut-tb.ud-pill.ud-long .lb{font-size:10.5px;letter-spacing:-.03em}
.ut-tb.ud-tab{border-radius:14px}
.ut-tb.ud-slot.ud-tab:not(.pl):not(.xl) .lb{font-size:13px;letter-spacing:0}
.ut-tb.ud-fan{container-type:inline-size}
.ut-tb.ud-fan .lb{font-size:clamp(7px,18cqi,8.6px);max-width:100%;letter-spacing:-.04em}
.ut-tb.ud-fan.ud-pinned{border-color:#FFD23F}
.ut-tb.ud-sel{border-color:#FFD23F;box-shadow:0 0 0 3px rgba(255,210,63,.3),0 0 20px rgba(255,210,63,.5)}
.ut-tb.ud-lever{border-radius:29px;background:rgba(10,14,24,.38)}
.ut-tb.ud-red{border-color:rgba(255,61,113,.9)}
.ud-back{position:absolute;inset:0;background:rgba(5,7,14,.4);pointer-events:auto;touch-action:none;display:none}
.ud-back.on{display:block}
.ud-lv{position:absolute;pointer-events:none;display:none;font-family:var(--mg-font);font-weight:900;color:#fff;text-shadow:0 0 2px rgba(0,0,0,.9)}
.ud-lv .t,.ud-lv .b{position:absolute;left:0;right:0;text-align:center;font-size:10px;opacity:.85}
.ud-lv .t{top:8px}.ud-lv .b{bottom:8px}
.ud-lv .k{position:absolute;left:6px;right:6px;height:30px;margin-top:-15px;border-radius:15px;background:rgba(45,226,230,.35);border:2px solid #2DE2E6;box-shadow:0 0 12px rgba(45,226,230,.45)}
.ud-lv .p{position:absolute;left:0;right:0;top:50%;margin-top:-6px;text-align:center;font-size:11px}
.ud-frame{position:absolute;pointer-events:none;display:none;border:1.5px solid rgba(255,61,113,.85);border-radius:6px;transform:translate(-50%,-50%);box-shadow:0 0 6px rgba(255,61,113,.45)}
.ud-frame.on{border-width:2.5px;border-color:#FF3D71}
.ud-dot{position:absolute;width:10px;height:10px;margin:-5px 0 0 -5px;border-radius:50%;background:rgba(255,255,255,.25);pointer-events:none;transition:opacity .15s}
.ud-line{position:absolute;height:2px;margin-top:-1px;transform-origin:0 50%;border-radius:1px;background:rgba(255,255,255,.28);pointer-events:none;transition:opacity .15s}
.ud-run{position:absolute;transform:translate(-50%,-50%);font:900 18px/1 var(--mg-font);color:rgba(255,210,63,.5);pointer-events:none;transition:opacity .15s}
.ud-ghost.off .ud-dot,.ud-ghost.off .ud-line,.ud-ghost.off .ud-run{opacity:0}
`;

// ---- small helpers -----------------------------------------------------------------------------------
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const CRIME = /カツアゲ|奪う|盗む|襲う|強盗|物色/;
const RIDE_ICON = { boat: 'boat', bicycle: 'bike', bike: 'bike', heli: 'heli', plane: 'plane', car: 'car_enter', tank: 'tank' };
const GADGET_ICON = { jetpack: 'jetpack', flashlight: 'lights', scanner: 'eye', glider: 'glider', grapple: 'grapple', parachute: 'parachute' };
const MELEE_VERB = { bat: '振る', katana: '斬る', knife: '刺す' };

function lab(s, name) {
  const l = s.labels ? s.labels[name] : null;
  return l && l.visible !== false && l.label ? l.label : '';
}

function labIcon(s, name) {
  const l = s.labels ? s.labels[name] : null;
  return l && l.icon ? l.icon : '';
}

function short(text, n) {
  const t = String(text || '');
  return t.length > n ? t.slice(0, n) : t;
}

/** the pill's width for a label (design px): about 12.5 px per character + icon and padding */
function pillW(text, badge) {
  const n = String(text || '').length;
  return clamp(Math.round(n * (n > 8 ? 10.6 : 12.5) + 62 + (badge ? 22 : 0)), PILL.min, PILL.max);
}

/** a vehicle's own name for the pill: 「はやぶさ」 → はやぶさ, ミヤビ ルミエ → ルミエ (≤ 5 characters) */
function vehName(v) {
  const n = v && v.def ? String(v.def.name || '') : '';
  if (!n) return '';
  const q = /「([^」]+)」/.exec(n);
  const w = q ? q[1] : n.trim().split(/\s+/).pop();
  return short(w, 5);
}

function vflags(V) {
  return (V && V.entity && V.entity.def && V.entity.def.flags) || {};
}

function loadPrefs() {
  // pinFoot 'auto' (never chosen): E starts as しゃがむ while a gun or a thrown weapon is in hand; null = unpinned on purpose
  const d = { pinFoot: 'auto', pinVeh: null, autorun: false };
  try {
    const raw = window.localStorage ? window.localStorage.getItem(STORE_KEY) : null;
    if (raw) Object.assign(d, JSON.parse(raw));
  } catch (_) {
    /* storage blocked: defaults */
  }
  return d;
}

function savePrefs() {
  try {
    if (window.localStorage) window.localStorage.setItem(STORE_KEY, JSON.stringify(D.prefs));
  } catch (_) {
    /* storage blocked: the choice lasts this visit */
  }
}

// ---- the skin state (reset in mount) -------------------------------------------------------------------

let D = null;

function input() {
  return D.ctx.input;
}

/** axis contributions: several fingers add up per axis (heli 左旋回 + 右旋回 …) */
function contrib(src, axis, v) {
  const m = D.contrib[axis] || (D.contrib[axis] = {});
  if (v) m[src] = v;
  else delete m[src];
}

function flushAxes() {
  for (const axis of ['throttle', 'brake', 'lift', 'yaw']) {
    // tanks drive with the stick's pedals: the slots leave throttle / brake alone there
    if (D.stickPedals && (axis === 'throttle' || axis === 'brake')) continue;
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

// ---- slots: one framework button each, the role frozen per finger ----------------------------------------

function makeSlot(ctx, name, geo, extra) {
  const sl = { name, geo, role: null, key: '', f: null, shown: false, fading: false, anim: null, guardUntil: 0, isPill: !!geo.w && name !== 'lever', baseCls: (extra && extra.cls) || 'ud-slot' };
  const spec = Object.assign(
    {
      id: name,
      x: geo.x,
      y: geo.y,
      anchor: AN,
      hidden: true,
      ring: false,
      flashOnChange: false,
      cls: 'ud-slot',
      down: (e) => slotDown(sl, e),
      move: (e) => slotMove(sl, e),
      up: (e) => slotUp(sl, e),
    },
    geo.w ? { w: geo.w, h: geo.h } : { size: geo.size },
    extra || {},
  );
  sl.c = ctx.button(spec);
  sl.c.node.setAttribute('data-slot', name);
  D.slots[name] = sl;
  return sl;
}

function slotDown(sl, e) {
  const r = sl.role;
  const t = now();
  if (!r || D.gone || D.inert || D.fanOpen || t < sl.guardUntil || sl.fading || (r.ignore && r.ignore())) {
    sl.f = { dead: true };
    return;
  }
  const f = { role: r, t0: t, x0: e.x, y0: e.y, moved: 0, held: false, dead: false, done: false, look: false, holds: [], timers: [] };
  sl.f = f;
  if (r.stopsAutorun) endAutorun();
  if (r.btn) fHold(f, r.btn);
  if (r.axis) contrib(sl.name, r.axis[0], r.axis[1]);
  if (r.hold) {
    const ms = r.holdMs || 400;
    f.timers.push(
      setTimeout(() => {
        if (f.done || f.dead || f.moved > SLOP || !D || D.gone) return;
        f.held = true;
        sl.c.ring(1);
        r.hold(f, e, sl);
      }, ms),
    );
    ringLoop(sl, f, ms);
  }
  if (r.down) r.down(f, e, sl);
  flushAxes();
}

function slotMove(sl, e) {
  const f = sl.f;
  if (!f || f.dead || f.done) return;
  f.moved = Math.max(f.moved, Math.hypot(e.tx, e.ty));
  const r = f.role;
  // a gun on P: sliding the finger turns the camera while the trigger stays held
  if (r.dragLook && (f.look || f.moved > DRAG_LOOK_PX)) {
    f.look = true;
    input().lookPx(e.dx, e.dy);
  }
  if (r.move) r.move(f, e, sl);
}

function slotUp(sl, e) {
  const f = sl.f;
  sl.f = null;
  sl.c.ring(-1);
  if (!f || f.dead) return;
  f.done = true;
  f.timers.forEach((id) => clearTimeout(id));
  const r = f.role;
  const cancelled = e.type === 'cancel';
  if (r.up) r.up(f, e, cancelled, sl);
  for (const b of f.holds) input().hold(b, false);
  f.holds.length = 0;
  if (r.axis) contrib(sl.name, r.axis[0], 0);
  flushAxes();
  if (cancelled || D.gone) return;
  if (f.held) {
    if (r.release) r.release(f, e);
    return;
  }
  const ms = now() - f.t0;
  if (ms <= TAP_MS && f.moved <= SLOP && r.tap) r.tap(f, e);
}

function fHold(f, b) {
  if (f.done || f.dead || D.gone) return;
  input().hold(b, true);
  f.holds.push(b);
}

function ringLoop(sl, f, ms) {
  const step = () => {
    if (f.done || f.dead || sl.f !== f) return;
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

/** getting in / out (or a long fall): every finger on a slot lets go and must press again */
function killFingers() {
  for (const k in D.slots) {
    const sl = D.slots[k];
    const f = sl.f;
    if (!f || f.dead) continue;
    f.dead = true;
    f.timers.forEach((id) => clearTimeout(id));
    for (const b of f.holds) input().hold(b, false);
    f.holds.length = 0;
    sl.c.ring(-1);
    if (f.role && f.role.up) f.role.up(f, { type: 'cancel', tx: 0, ty: 0 }, true, sl);
  }
  D.contrib = {};
  flushAxes();
}

// ---- showing roles on slots ----------------------------------------------------------------------------------

function applyRole(sl, role) {
  const c = sl.c;
  const key = role ? role.key : '';
  // the content under a finger stays as it was until the finger lifts (a vanishing one stays inert)
  if (sl.f && !sl.f.dead && (!role || key !== sl.key)) return;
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
  let cls = sl.baseCls + (sl.isPill ? ' ud-pill' : '');
  if (role.quiet) cls += ' ud-quiet';
  if (role.lit) cls += ' ud-lit';
  if (role.blink) cls += ' ud-blink';
  if (role.red) cls += ' ud-red';
  if (role.cls) cls += ' ' + role.cls;
  if (role.off) cls += ' ud-off';
  if (sl.isPill && String(role.label || '').length > 8) cls += ' ud-long';
  if (D.inert) cls += ' ud-inert';
  const patch = { icon: role.icon, label: role.label, tone: role.tone, on: !!role.on, off: false, badge: role.badge || '', cls };
  if (sl.isPill) {
    // the label font does not shrink with the scale: on small phones the pill widens to keep it
    // whole, up to the same css width as on a 390 px phone (left edge never over the player)
    const S = D.ctx.S || 1;
    const n = String(role.label || '').length;
    const need = (n * (n > 8 ? 10.6 : 12.5) + 62 + (role.badge ? 22 : 0)) / S;
    const w = Math.round(Math.max(pillW(role.label, role.badge), Math.min(need, PILL.max / S)));
    patch.w = w;
    patch.h = PILL.h;
    patch.x = PILL.r - w / 2;
    patch.y = role.y !== undefined ? role.y : D.pillY;
  }
  if (changed) {
    sl.key = key;
    c.node.setAttribute('data-ut', role.ut);
    if (sl.shown && !sl.fading) {
      guard(sl, sl.isPill ? PILL_GUARD_MS : SWAP_GUARD_MS);
      if (c.node.animate) c.node.animate([{ opacity: 0.25 }, { opacity: 1 }], { duration: 120, easing: 'ease-out' });
    }
  } else if (c.node.getAttribute('data-ut') !== role.ut) c.node.setAttribute('data-ut', role.ut); // same slot role, another state (開く: waiting → ready)
  c.set(patch);
  if (!sl.shown || sl.fading) fadeIn(sl);
}

/** the control ignores touches for `ms` (they fall through to the camera), then takes them again */
function guard(sl, ms) {
  const n = sl.c.node;
  sl.guardUntil = now() + ms;
  n.style.pointerEvents = 'none';
  if (sl.guardTimer) clearTimeout(sl.guardTimer);
  sl.guardTimer = setTimeout(() => {
    sl.guardTimer = 0;
    if (!D || D.gone) return;
    if (sl.shown && !sl.fading && now() >= sl.guardUntil - 1) {
      sl.guardUntil = 0;
      n.style.pointerEvents = '';
    }
  }, ms + 5);
}

function fadeIn(sl) {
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
  sl.c.show(true);
  sl.shown = true;
  // a control that just appeared does not take touches for a moment: they turn the camera
  // (not on the skin's first frame: switching to this UI is no surprise appearance)
  if (D.frames > 1) guard(sl, NEW_GUARD_MS);
  else n.style.pointerEvents = '';
  if (n.animate) {
    sl.anim = n.animate(
      [
        { opacity: 0, transform: 'scale(.85)' },
        { opacity: 1, transform: 'scale(1)' },
      ],
      { duration: 120, easing: 'ease-out' },
    );
    sl.anim.onfinish = () => (sl.anim = null);
  }
}

function fadeOut(sl) {
  const n = sl.c.node;
  if (!sl.shown) return;
  sl.shown = false;
  sl.fading = true;
  n.style.pointerEvents = 'none';
  const done = () => {
    sl.anim = null;
    sl.fading = false;
    if (!sl.shown) {
      sl.c.show(false);
      n.style.pointerEvents = '';
    }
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
    };
  } else done();
}

/** guards end: touches work again */
function tickGuards() {
  const t = now();
  for (const k in D.slots) {
    const sl = D.slots[k];
    if (sl.shown && !sl.fading && sl.guardUntil && t >= sl.guardUntil) {
      sl.guardUntil = 0;
      sl.c.node.style.pointerEvents = '';
    }
  }
}

// ---- roles per situation (5.1: the first rule that matches wins) ----------------------------------------------

function computeRoles(s) {
  const R = { scene: 'foot', P: null, A: null, B: null, C: null, D: null, E: null, F: null, more: true, pill: null, offers: [], lever: null, yawL: null, yawR: null, hatk: null, hsp1: null, hsp2: null, frame: null };
  const P = s.player;
  const V = s.vehicle;
  if (P.inVehicle && V) {
    vehicleRoles(s, R);
    return R;
  }
  const st = P.state;
  const chuteNow = lab(s, 'jump') === 'パラシュート';
  // 4.10 falling / parachute: everything else goes away
  if (st === 'parachute' || st === 'glide') {
    R.scene = 'chute';
    R.more = false;
    if (st === 'glide' && chuteNow) R.P = openRole();
    R.B = {
      key: 'cut',
      ut: 'cut',
      icon: 'close',
      label: st === 'glide' ? 'やめる' : '切り離す',
      tone: 'coral',
      badge: '長押し',
      holdMs: 400,
      hold: () => input().tapFor('crouch', 120),
      tap: () => D.ctx.toast('長押しで' + (st === 'glide' ? 'やめる' : '切り離す'), { ms: 900 }),
    };
    return R;
  }
  // jumped out high up / cut the canopy away: falling — the foot set (and a 乗る for the heli
  // overhead) would be wrong; P is 開く, faint until the game can open it (14 m up and falling),
  // and a touch on the faint one opens it the moment the game can
  if ((chuteNow || D.airFall) && !P.grounded && !P.swimming) {
    R.scene = 'fall';
    R.more = false;
    if (chuteNow) R.P = openRole();
    else if ((s.gadget.owned || []).includes('parachute')) R.P = openWaitRole();
    return R;
  }
  // 4.11 swimming: 潜る / 浮上 only (and the pill: a boat, a pickup …)
  if (P.swimming) {
    R.scene = 'swim';
    R.P = {
      key: 'dive',
      ut: 'dive',
      icon: 'swim',
      label: '潜る',
      tone: 'cyan',
      btn: 'crouch',
      gauge: P.diving ? { v: clamp(P.oxygen, 0, 1), color: P.oxygen < 0.25 ? '#FF3D71' : P.oxygen < 0.5 ? '#FFD23F' : '#2DE2E6' } : null,
    };
    R.A = { key: 'surface', ut: 'surface', icon: 'arrow_up', label: '浮上', btn: 'jump' };
    footOffers(s, R);
    return R;
  }
  // 4.13 the jetpack: 上昇 = P, 下降 = A, ブースト = C, ジェット = F (fuel on its rim)
  if (st === 'jetpack') {
    R.scene = 'jetpack';
    R.P = { key: 'jet_up', ut: 'jet_up', icon: 'arrow_up', label: '上昇', tone: 'cyan', btn: 'jump' };
    R.A = { key: 'jet_down', ut: 'jet_down', icon: 'arrow_down', label: '下降', btn: 'crouch' };
    R.C = { key: 'boost', ut: 'boost', icon: 'nitro', label: 'ブースト', tone: 'coral', btn: 'sprint' };
    R.F = gadgetRole(s, true);
    R.E = pinRole(s, 'foot');
    return R;
  }
  // sandbox flying states whose buttons the game names (drone, fly mode): 上昇 / 下降 on P / A
  if (st === 'drone' || st === 'fly') {
    R.scene = 'fly';
    R.P = { key: 'fly_up', ut: 'jet_up', icon: labIcon(s, 'jump') || 'arrow_up', label: short(lab(s, 'jump') || '上昇', 4), tone: 'cyan', btn: 'jump' };
    R.A = { key: 'fly_down', ut: 'jet_down', icon: labIcon(s, 'crouch') || 'arrow_down', label: short(lab(s, 'crouch') || '下降', 4), btn: 'crouch' };
    if (lab(s, 'attack')) R.B = { key: 'fly_b:' + lab(s, 'attack'), ut: 'grab', icon: labIcon(s, 'attack') || 'hand', label: short(lab(s, 'attack'), 4), btn: 'attack' };
    R.F = { key: 'fly_f', ut: 'gadget', icon: labIcon(s, 'gadget') || 'back', label: short(lab(s, 'gadget') || 'やめる', 4), btn: 'gadget' };
    return R;
  }
  // 4.9 sitting: only the pill (立つ) and ⋯
  if (st === 'sit') {
    R.scene = 'sit';
    footOffers(s, R);
    return R;
  }
  // grappling: A 離す, F フック
  if (st === 'grapple') {
    R.scene = 'grapple';
    R.A = { key: 'release', ut: 'jump', icon: 'close', label: short(lab(s, 'jump') || '離す', 4), btn: 'jump' };
    R.F = gadgetRole(s, false);
    return R;
  }

  // ---- on foot (4.1 – 4.8) ----
  R.scene = 'foot';
  R.A = { key: 'jump', ut: 'jump', icon: 'jump', label: 'ジャンプ', btn: 'jump', stopsAutorun: true };
  if (P.carrying) {
    R.P = { key: 'carry', ut: 'attack', icon: 'throw', label: '投げる', tone: 'coral', btn: 'attack', stopsAutorun: true };
    footOffers(s, R);
    return R;
  }
  weaponRoles(s, R);
  R.E = pinRole(s, 'foot', true);
  R.F = gadgetRole(s, false);
  footOffers(s, R);
  return R;
}

function openRole() {
  return { key: 'open', ut: 'open', icon: 'parachute', label: '開く', tone: 'gold', blink: true, btn: 'jump' };
}

/** 開く before the game can open it: faint; a touch queues it (opened as soon as the game can) */
function openWaitRole() {
  return { key: 'open', ut: 'open_wait', icon: 'parachute', label: '開く', tone: 'gold', off: true, down: () => (D.openQ = D.clock) };
}

/** P (the weapon's verb), B (構える / ロック), C (リロード), D (武器) on foot */
function weaponRoles(s, R) {
  const W = s.weapon;
  const P = s.player;
  const C = s.combat;
  if (W.kind === 'ranged') {
    const low = W.mag > 0 && W.clip !== null && W.clip <= W.mag * 0.25;
    const res = W.reserve === -1 || W.total === -1 ? '∞' : String(Math.max(0, W.reserve));
    R.P = {
      key: 'shoot:' + W.id,
      ut: 'attack',
      icon: weaponIcon(W.id, 'w_pistol'),
      label: '撃つ',
      tone: 'coral',
      btn: 'attack',
      dragLook: true,
      stopsAutorun: true,
      badge: W.clip !== null && W.mag > 0 ? W.clip + '｜' + res : '',
      gauge: W.reloading ? { v: clamp(W.reloadProgress, 0, 1), color: '#FFD23F' } : null,
    };
    R.B = { key: 'aim', ut: 'aim', icon: 'aim', label: P.aiming ? '構え中' : '構える', lit: P.aiming, btn: 'aim' };
    if (D.reloadShown) R.C = { key: 'reload', ut: 'reload', icon: 'reload', label: 'リロード', tone: low ? 'gold' : undefined, btn: 'reload' };
  } else if (W.kind === 'thrown') {
    R.P = { key: 'throw:' + W.id, ut: 'attack', icon: weaponIcon(W.id, 'w_grenade'), label: '投げる', tone: 'coral', btn: 'attack', stopsAutorun: true, badge: W.total > 0 ? '×' + W.total : '' };
    R.B = { key: 'aim', ut: 'aim', icon: 'aim', label: P.aiming ? '構え中' : '構える', lit: P.aiming, btn: 'aim' };
  } else if (W.kind === 'melee') {
    R.P = { key: 'melee:' + W.id, ut: 'attack', icon: weaponIcon(W.id, 'w_bat'), label: MELEE_VERB[W.id] || '振る', tone: 'coral', btn: 'attack', stopsAutorun: true };
    if (D.combat || P.aiming) R.B = lockRole(P, C);
  } else {
    // bare hands: quiet unless someone is close or a fight is on (then red again)
    const active = D.combat || (s.near.npc && s.near.npcDist < 2.4);
    R.P = { key: 'fist', ut: 'attack', icon: 'punch', label: '攻撃', tone: active ? 'coral' : undefined, quiet: !active, btn: 'attack', stopsAutorun: true };
    if (D.combat || P.aiming) R.B = lockRole(P, C);
  }
  // the thin red frame: who ロック would lock on (before pressing), the locked one (while aiming)
  if (R.B && R.B.key === 'lock') R.frame = C.lock || (s.near.people.length ? s.near.people[0] : null);
  // D 武器: only with a weapon besides the fists
  const owned = (W.owned || []).filter((id) => id && id !== 'fist');
  if (owned.length) {
    R.D = {
      key: 'weapon',
      ut: 'weapon',
      icon: weaponIcon(W.id === 'fist' ? 'fist' : W.id, 'weapon'),
      label: '武器',
      holdMs: 320,
      tap: () => input().press('weaponNext'),
      hold: () => input().press('weaponWheel'),
    };
  }
}

function lockRole(P, C) {
  // ロック中 only with someone locked; a stance with nobody locked reads 構え中 (a tap lets it go)
  return { key: 'lock', ut: 'lock', icon: 'target', label: C.lock ? 'ロック中' : P.aiming ? '構え中' : 'ロック', lit: P.aiming, btn: 'aim' };
}

/** F: the equipped gadget (tap = use, hold 0.4 s = the gadget wheel — the game decides), fuel on the rim */
function gadgetRole(s, flying) {
  const g = s.gadget;
  if (!g || !g.id) return null;
  if (flying) {
    return { key: 'jet', ut: 'gadget', icon: 'jetpack', label: 'ジェット', on: true, btn: 'gadget', gauge: { v: clamp(g.fuel, 0, 1), color: g.fuel < 0.25 ? '#FF3D71' : '#FFD23F' } };
  }
  const name = lab(s, 'gadget') || g.short || 'ガジェット';
  return {
    key: 'gadget:' + g.id,
    ut: 'gadget',
    icon: labIcon(s, 'gadget') || GADGET_ICON[g.id] || 'gadget',
    label: short(name, 5),
    on: !!g.active,
    btn: 'gadget',
    // fuel / battery on the rim: quiet white while it is off, red when low
    gauge: g.id === 'jetpack' || g.fuel < 0.999 ? { v: clamp(g.fuel, 0, 1), color: g.fuel < 0.25 ? '#FF3D71' : g.active ? '#FFD23F' : 'rgba(255,255,255,.55)' } : null,
  };
}

/** E: the one thing pinned from ⋯ (one for on foot, one for vehicles) */
function pinRole(s, set, armedAuto) {
  let k = set === 'veh' ? D.prefs.pinVeh : D.prefs.pinFoot;
  if (k === 'auto') {
    if (!armedAuto) return null;
    const wk = s.weapon && s.weapon.kind;
    k = wk === 'ranged' || wk === 'thrown' ? 'crouch' : null;
  }
  if (!k) return null;
  const it = fanList(s, set === 'veh' ? vehScene(s) : 'foot').find((x) => x && x.k === k);
  if (!it) return null;
  const on = k === 'crouch' && s.player.crouching;
  return {
    key: 'pin:' + k,
    ut: 'pin',
    icon: it.icon,
    label: on ? 'しゃがみ中' : it.label,
    on,
    tap: () => it.act(),
    holdMs: PIN_MS,
    hold: () => {
      if (set === 'veh') D.prefs.pinVeh = null;
      else D.prefs.pinFoot = null;
      savePrefs();
      D.ctx.toast('E のピン留めを外した', { ms: 1200 });
    },
  };
}

// ---- the pill on foot: the game's offers (乗る / 買う / 拾う / 話しかける …) --------------------------------------

function footOffers(s, R) {
  const N = s.near;
  const P = s.player;
  const offers = [];
  const dist = (e) => (e && e.pos && P.pos ? Math.hypot(e.pos.x - P.pos.x, e.pos.z - P.pos.z) : 99);
  const ride = N.rideOffer;
  if (ride) {
    const nm = vehName(ride.vehicle);
    const text = (ride.label || '乗る') + (nm ? '｜' + nm : '');
    const btn = ride.via;
    offers.push(
      offerRole({ key: 'ride:' + ride.label + ':' + (ride.vehicle ? ride.vehicle.id : ''), ut: 'ride', icon: RIDE_ICON[ride.kind] || 'car_enter', label: text, tone: 'cyan', crime: CRIME.test(ride.label || ''), btn, exec: () => input().tapFor(btn, 120), entity: ride.vehicle, d: dist(ride.vehicle) }),
    );
  }
  const it = N.interact;
  if (it.visible && !(ride && (ride.via === 'interact' || N.target === ride.vehicle))) {
    offers.push(
      offerRole({
        key: 'act:' + it.label + ':' + (N.target ? N.target.id : ''),
        ut: 'act',
        icon: it.icon || 'interact',
        label: it.label + whom(N.target, it.label),
        tone: N.kind === 'shop' || /¥/.test(it.label || '') ? 'gold' : 'cyan',
        crime: CRIME.test(it.label || ''),
        btn: 'interact',
        exec: () => input().tapFor('interact', 120),
        holdS: N.interactHold,
        disabled: it.enabled === false,
        entity: N.target,
        d: dist(N.target),
      }),
    );
  }
  offers.sort((a, b) => a.d - b.d);
  // the other things in reach (each entity's best offer): picked from the ▾ list by a tap on them
  for (const o of N.offers || []) {
    if (offers.length >= 4) break;
    if (!o || !o.entity || offers.some((x) => x.entity === o.entity)) continue;
    const ent = o.entity;
    const label = o.label + whom(ent, o.label);
    // three cans from the machine are one choice (the nearest), not three identical rows
    if (offers.some((x) => x.label === label)) continue;
    offers.push(
      offerRole({
        key: 'w:' + o.id + ':' + (ent.id || ''),
        ut: 'act',
        icon: o.icon || 'interact',
        label,
        tone: o.kind === 'shop' || /¥/.test(o.label || '') ? 'gold' : 'cyan',
        crime: CRIME.test(o.label || ''),
        exec: () => tapEntity(ent, o.label),
        disabled: o.enabled === false,
        entity: ent,
        d: o.dist,
      }),
    );
  }
  if (!offers.length) return;
  R.offers = offers;
  R.pill = offers[0];
}

/** 「｜相手」 for a pill label when the thing has a short name of its own (a pickup: ハンドガン …;
 *  a prop behind a short verb: 飲む｜缶ジュース, 座る｜ベンチ) */
function whom(e, verb) {
  if (!e || !e.name) return '';
  const n = String(e.name).replace(/\s*[×x]\s*\d+$/, '');
  // whole names up to 8 characters (アサルトライフル); longer ones end in …
  if (e.type === 'pickup') return '｜' + (n.length > 8 ? n.slice(0, 7) + '…' : n);
  if (e.type === 'prop' && String(verb || '').length <= 3) return '｜' + (n.length > 6 ? n.slice(0, 5) + '…' : n);
  return '';
}

/** the player's own body on screen (css px): a world tap there hits the player and does nothing */
function selfBox() {
  const P = D.ctx.state && D.ctx.state.player;
  if (!P || !P.pos) return null;
  const f = D.ctx.project(P.pos, 0.05);
  const h = D.ctx.project(P.pos, 1.85);
  if (!f || !h) return null;
  const hh = Math.max(40, f.y - h.y);
  return { x0: f.x - hh * 0.3 - 6, x1: f.x + hh * 0.3 + 6, y0: h.y - 8, y1: f.y + 6 };
}

/** pick a thing from the ▾ list: a world tap on it, at a point of it the player's body does not cover */
function tapEntity(ent, label) {
  const ctx = D.ctx;
  // a prop with a body is centred on its pos; others stand on it
  const lift = ent.type === 'pickup' ? 0.2 : ent.type === 'npc' || ent.type === 'animal' ? 1.0 : ent.type === 'prop' && ent.body ? 0 : 0.6;
  const c = ctx.project(ent, lift);
  if (!c) {
    ctx.toast(label + '：画面の外', { ms: 1000 });
    return;
  }
  const r = clamp(ent.radius > 0 ? ent.radius : 0.4, 0.1, 1.2);
  const up = ctx.project(ent, lift + r);
  const pr = up ? Math.max(3, Math.abs(c.y - up.y)) : 10;
  const box = selfBox();
  const tries = [[0, 0], [0, -0.6], [-0.6, 0], [0.6, 0], [0, 0.6], [-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]];
  for (const [ax, ay] of tries) {
    const x = c.x + ax * pr;
    const y = c.y + ay * pr;
    if (box && x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1) continue;
    input().tap(x, y);
    return;
  }
  ctx.toast(label + '：体のかげ — カメラを回して', { ms: 1400 });
}

/** a pill role for one offer: a tap; a crime is a 0.4 s hold (★); the game's own holds keep the button down */
function offerRole(o) {
  const r = { key: o.key, ut: o.ut, icon: o.icon, label: o.label, tone: o.tone, d: o.d, entity: o.entity, ignore: () => D.clock - D.exitedAt < EXIT_GUARD_S };
  if (o.disabled) {
    r.off = true;
    r.tap = () => D.ctx.toast(o.label + '：今はできない', { warn: true, ms: 1200 });
  } else if (o.crime && !(o.holdS > 0)) {
    r.tone = 'coral';
    r.badge = '長押し';
    r.holdMs = 400;
    r.hold = () => o.exec();
    r.tap = () => D.ctx.toast('長押しで ' + o.label + '（★）', { ms: 1000 });
  } else if (o.holdS > 0 && o.btn) {
    // the game measures the hold itself: the button stays down while the finger does
    r.btn = o.btn;
    r.badge = '長押し';
    r.holdProgress = true;
  } else {
    r.tap = () => o.exec();
  }
  // run from the ▾ list (one tap there: a hold offer is held for the game for its time)
  r.run = () => {
    if (r.off) r.tap();
    else if (r.btn) holdGame(r.btn, (o.holdS || 0.5) + 0.15);
    else o.exec();
  };
  r.crime = !!o.crime && !r.off;
  return r;
}

// ---- vehicles (4.15 – 4.22) ---------------------------------------------------------------------------------------

function vehScene(s) {
  const V = s.vehicle;
  if (!V) return 'car';
  if (!s.player.driver) return 'passenger';
  if (V.ctx === 'heli' || V.ctx === 'plane' || V.ctx === 'tank' || V.ctx === 'boat') return V.ctx;
  if (V.cls === 'bicycle') return 'bicycle';
  return V.ctx === 'bike' ? 'bike' : 'car';
}

function vehicleRoles(s, R) {
  const V = s.vehicle;
  const W = s.weapon;
  const flags = vflags(V);
  const air = V.ctx === 'heli' || V.ctx === 'plane';
  R.scene = vehScene(s);
  // the pill: 降りる (tap) / 飛び降りる (red, a 0.4 s hold) moving fast or high up
  const bail = V.canBail || (air && V.airborne && V.altitude > 4);
  R.pill = bail
    ? {
        key: 'bail',
        ut: 'exit',
        icon: air ? 'parachute' : 'exit',
        label: '飛び降りる',
        tone: 'coral',
        badge: '長押し',
        holdMs: 400,
        hold: () => input().tapFor('enterExit', 120),
        tap: () => D.ctx.toast('長押しで飛び降りる', { ms: 900 }),
      }
    : {
        key: 'exit',
        ut: 'exit',
        icon: 'exit',
        label: '降りる',
        tap: () => input().tapFor('enterExit', 120),
        ignore: () => D.clock - D.enteredAt < ENTER_GUARD_S,
      };
  const gun = W.kind === 'ranged' && W.usable;
  const shoot = (slot) => ({
    key: 'driveby',
    ut: 'driveby',
    icon: weaponIcon(W.id, 'w_pistol'),
    label: '撃つ',
    tone: 'coral',
    btn: 'attack',
    dragLook: true,
    badge: W.clip !== null && W.mag > 0 ? String(W.clip) : '',
    slot,
  });
  if (R.scene === 'passenger') {
    if (gun) R.P = shoot('P');
    R.B = labelRole(s, 'special1', 'gold');
    R.C = labelRole(s, 'special2');
    return;
  }
  if (V.ctx === 'heli' || V.ctx === 'plane') {
    const plane = V.ctx === 'plane';
    R.lever = { key: plane ? 'thr' : 'lift', ut: plane ? 'throttle' : 'lift', label: '', lever: plane ? 'throttle' : 'lift' };
    R.yawL = { key: 'yawL', ut: 'yawL', icon: 'yaw_left', label: '左旋回', axis: ['yaw', -1] };
    R.yawR = { key: 'yawR', ut: 'yawR', icon: 'yaw_right', label: '右旋回', axis: ['yaw', 1] };
    R.hatk = labelRole(s, 'attack', 'coral');
    R.hsp1 = labelRole(s, 'special1');
    if (!plane) R.hsp2 = labelRole(s, 'special2');
    return;
  }
  if (V.ctx === 'tank') {
    R.P = { key: 'cannon', ut: 'attack', icon: labIcon(s, 'attack') || 'aim', label: short(lab(s, 'attack') || '砲撃', 4), tone: 'coral', btn: 'attack', dragLook: true };
    R.B = labelRole(s, 'special1', 'coral');
    return;
  }
  // ground vehicles and boats
  const bicycle = V.cls === 'bicycle';
  const boat = V.ctx === 'boat';
  R.P = { key: 'gas', ut: 'throttle', icon: bicycle ? 'bike' : 'gas', label: bicycle ? 'こぐ' : 'アクセル', tone: 'cyan', axis: ['throttle', 1] };
  R.A = { key: 'brake', ut: 'brake', icon: 'brake', label: boat ? '後退' : 'ブレーキ', axis: ['brake', 1] };
  if (!boat && !bicycle && !flags.noHandbrake) R.B = { key: 'drift', ut: 'drift', icon: 'handbrake', label: 'ドリフト', btn: 'handbrake' };
  // C ニトロ: only cars that have it; empty = faint (not removed: no flicker)
  const nitro = !!(flags.nitro || (V.entity && V.entity.nitro));
  if (nitro && !boat && !bicycle) {
    const empty = !(V.boost > 0.02);
    R.C = { key: 'nitro', ut: 'nitro', icon: 'nitro', label: 'ニトロ', tone: 'coral', btn: 'sprint', off: empty, ignore: () => empty, gauge: { v: clamp(V.boost, 0, 1), color: '#FF3D71' } };
  }
  R.D = hornRole(s, V, bicycle);
  // E: the vehicle's own special the controller names (hover car jump …), else the vehicle pin
  const sp = lab(s, 'special1') && !flags.siren ? 'special1' : lab(s, 'special2') ? 'special2' : '';
  R.E = sp ? labelRole(s, sp) : pinRole(s, 'veh');
  // F 撃つ (from the car): only with a gun in hand
  if (gun && (lab(s, 'attack') || !bicycle)) R.F = shoot('F');
}

function hornRole(s, V, bicycle) {
  const flags = vflags(V);
  if (bicycle) return { key: 'bell', ut: 'horn', icon: 'bell', label: 'ベル', btn: 'horn' };
  const siren = !!flags.siren;
  const ownsS1 = !!(V.entity && V.entity.controller && V.entity.controller.ownsSpecial1);
  if (siren && ownsS1) {
    // the game turns this vehicle's horn press into the siren switch
    return { key: 'siren', ut: 'horn', icon: 'siren', label: 'サイレン', btn: 'horn' };
  }
  return {
    key: 'horn',
    ut: 'horn',
    icon: 'horn',
    label: 'ホーン',
    btn: 'horn',
    badge: siren ? '◉' : '',
    holdMs: siren ? 500 : 0,
    hold: siren ? () => input().tapFor('special1', 120) : null,
  };
}

/** a control for a button the game names now (special1 / special2 / attack in aircraft …) */
function labelRole(s, name, tone) {
  const l = lab(s, name);
  if (!l) return null;
  return { key: name + ':' + l, ut: name, icon: labIcon(s, name) || (name === 'attack' ? 'attack' : 'magic'), label: short(l, 5), tone, btn: name };
}

// ---- the heli / plane lever ---------------------------------------------------------------------------------------

function leverBox() {
  const n = D.slots.lever.c.node;
  return { x: parseFloat(n.style.left) || 0, y: parseFloat(n.style.top) || 0, w: parseFloat(n.style.width) || 58, h: parseFloat(n.style.height) || 184 };
}

function leverRole(kind) {
  const set = (f, e) => {
    const b = leverBox();
    const cy = b.y + b.h / 2;
    const y = clamp(e.y, b.y, b.y + b.h);
    if (kind === 'lift') {
      // a spring lever: up = rise, down = descend, the middle (and letting go) = hover
      const off = cy - y;
      const dead = 10;
      const span = Math.max(20, b.h / 2 - 18);
      const v = Math.sign(off) * clamp((Math.abs(off) - dead) / span, 0, 1);
      contrib('lever', 'lift', Math.round(v * 100) / 100);
      D.knobY = y;
    } else {
      // the throttle stays where it is put; the top step = afterburner, the bottom step = airbrake
      const edge = 24 * (D.ctx.S || 1);
      const ab = y < b.y + edge;
      const air = y > b.y + b.h - edge;
      D.planeThr = ab ? 1 : air ? 0 : clamp((b.y + b.h - edge - y) / Math.max(1, b.h - 2 * edge), 0, 1);
      contrib('lever', 'throttle', D.planeThr);
      contrib('lever', 'brake', air ? 1 : 0);
      if (ab && !f.ab && lab(D.ctx.state, 'special2')) {
        f.ab = true;
        fHold(f, 'special2');
      } else if (!ab && f.ab) {
        f.ab = false;
        const i = f.holds.indexOf('special2');
        if (i >= 0) {
          f.holds.splice(i, 1);
          input().hold('special2', false);
        }
      }
      D.knobY = y;
    }
    flushAxes();
  };
  return {
    down: set,
    move: set,
    up: (f) => {
      if (kind === 'lift') {
        contrib('lever', 'lift', 0);
        D.knobY = null;
      } else {
        contrib('lever', 'brake', 0);
        if (D.planeThr === 0 || D.planeThr === 1) contrib('lever', 'throttle', D.planeThr);
      }
      flushAxes();
    },
  };
}

function drawLever(roles) {
  const lv = D.lever;
  const sl = D.slots.lever;
  const on = !!roles.lever && sl.shown;
  lv.root.style.display = on ? 'block' : 'none';
  if (!on) return;
  const b = leverBox();
  lv.root.style.left = b.x + 'px';
  lv.root.style.top = b.y + 'px';
  lv.root.style.width = b.w + 'px';
  lv.root.style.height = b.h + 'px';
  const plane = roles.lever.lever === 'throttle';
  lv.t.textContent = plane ? 'AB' : '上昇';
  lv.b.textContent = plane ? 'ブレーキ' : '下降';
  let ky;
  if (plane) {
    const edge = 24 * (D.ctx.S || 1);
    ky = D.knobY !== null && sl.f && !sl.f.dead ? D.knobY - b.y : b.h - edge - D.planeThr * (b.h - 2 * edge);
    lv.p.textContent = Math.round(D.planeThr * 100) + '%';
  } else {
    ky = D.knobY !== null && sl.f && !sl.f.dead ? D.knobY - b.y : b.h / 2;
    lv.p.textContent = '';
  }
  lv.k.style.top = clamp(ky, 16, b.h - 16) + 'px';
}

// ---- ⋯ : the fan of rarely used actions (6.1) and pins (6.3) -------------------------------------------------------

function fanList(s, scene) {
  const inp = input();
  const P = s.player;
  const V = s.vehicle;
  const W = s.weapon;
  const owned = (W.owned || []).filter((id) => id && id !== 'fist');
  const it = {
    view: { k: 'view', icon: 'camera', label: '視点', act: () => inp.press('camera') },
    crouch: { k: 'crouch', icon: 'crouch', label: P.crouching ? '立つ' : 'しゃがむ', act: () => inp.tapFor('crouch', 100) },
    emote: { k: 'emote', icon: 'emote', label: 'エモート', act: () => inp.press('emote') },
    gadget: {
      k: 'gadget',
      icon: 'gadget',
      label: 'ガジェット',
      // no gadget: a tap opens the game's gadget wheel; with one equipped: held past 0.4 s opens it
      act: () => (D.ctx.state && D.ctx.state.gadget.id ? holdGame('gadget', 0.5) : inp.tapFor('gadget', 120)),
    },
    items: { k: 'items', icon: 'medkit', label: 'アイテム', act: () => D.ctx.unsupported() },
    photo: { k: 'photo', icon: 'photo', label: 'フォト', act: () => D.ctx.unsupported() },
    map: { k: 'map', icon: 'map', label: '地図', act: () => inp.press('map') },
    phone: { k: 'phone', icon: 'phone', label: 'スマホ', act: () => inp.press('phone') },
    autorun: {
      k: 'autorun',
      icon: 'run',
      label: D.prefs.autorun ? 'オート入' : 'オート切',
      noPin: true,
      act: () => {
        D.prefs.autorun = !D.prefs.autorun;
        savePrefs();
        D.ctx.toast(D.prefs.autorun ? 'オートラン：入（前に倒して1秒→離す）' : 'オートラン：切', { ms: 1600 });
      },
    },
    radio: { k: 'radio', icon: 'radio', label: 'ラジオ', act: () => (P.driver ? inp.press('radio') : D.ctx.unsupported()) },
    weapon: { k: 'weapon', icon: weaponIcon(W.id === 'fist' ? 'fist' : W.id, 'weapon'), label: '武器', act: () => inp.press('weaponWheel') },
    horn: { k: 'horn', icon: 'horn', label: 'ホーン', act: () => inp.tapFor('horn', 250) },
  };
  if (V) {
    const mode = V.lightsMode === 'on' ? 'オン' : V.lightsMode === 'off' ? 'オフ' : '自動';
    it.lights = { k: 'lights', icon: 'lights', label: 'ライト' + mode, act: () => inp.press('lights') };
    it.siren = { k: 'siren', icon: 'siren', label: 'サイレン', act: () => inp.tapFor('special1', 120) };
    it.gear = { k: 'gear', icon: 'gear', label: 'ギア', act: () => (lab(s, 'special1') ? inp.tapFor('special1', 120) : D.ctx.unsupported()) };
  }
  const flags = vflags(V);
  switch (scene) {
    case 'foot':
    case 'sit':
    case 'grapple':
      return [it.view, it.crouch, it.emote, it.gadget, it.items, it.photo, it.map, it.phone, it.autorun];
    case 'swim':
    case 'jetpack':
    case 'fly':
      return [it.view, it.gadget, it.map, it.phone];
    case 'car':
    case 'bike':
    case 'boat':
      return [it.view, it.radio, scene === 'boat' || flags.noLights ? null : it.lights, owned.length ? it.weapon : null, flags.siren ? it.siren : null, it.photo, it.map, it.phone].filter(Boolean);
    case 'bicycle':
      return [it.view, it.photo, it.map, it.phone];
    case 'tank':
      return [it.view, it.horn, it.radio, it.map, it.phone];
    case 'heli':
      return [it.view, it.radio, it.map, it.phone];
    case 'plane':
      return [it.view, it.radio, it.gear, it.map, it.phone];
    case 'passenger':
      return [it.view, it.radio, owned.length ? it.weapon : null, it.map, it.phone].filter(Boolean);
    default:
      return [it.view, it.map, it.phone];
  }
}

/** design px of the fan's item i of n around ⋯ (inner arc first, the rest on the outer arc) */
function fanPos(i, n) {
  const m = D.geo.M;
  // small phones: the items keep their 44 px, so the arcs widen until neighbours do not touch
  const S = D.ctx.S || 1;
  const sz = D.ctx.size(FAN_ITEM) + 4;
  const rIn = Math.max(FAN_IN.r, sz / (2 * Math.sin((15 * Math.PI) / 180)) / S);
  const rOut = Math.max(FAN_OUT.r, rIn + sz / S);
  let r;
  let a;
  if (i < FAN_IN.a.length) {
    r = rIn;
    a = FAN_IN.a[i];
  } else {
    const k = n - FAN_IN.a.length;
    const j = i - FAN_IN.a.length;
    r = rOut;
    a = k > 1 ? FAN_OUT.a0 + (j * (FAN_OUT.a1 - FAN_OUT.a0)) / (k - 1) : 230;
  }
  const rad = (a * Math.PI) / 180;
  return { x: Math.round((m.x + Math.cos(rad) * r) * 10) / 10, y: Math.round((m.y + Math.sin(rad) * r) * 10) / 10 };
}

function pinSet(scene) {
  return scene === 'foot' || scene === 'sit' || scene === 'grapple' || scene === 'jetpack' || scene === 'swim' || scene === 'fly' ? 'foot' : 'veh';
}

function openFan(open, bySlide) {
  if (open === D.fanOpen) return;
  D.fanOpen = open;
  D.fanSlide = !!(open && bySlide);
  D.back.classList.toggle('on', open);
  D.more.set({ cls: 'ud-more' + (open ? ' ud-open' : '') });
  for (const k in D.slots) D.slots[k].c.node.style.opacity = open ? '0.2' : '';
  if (open) {
    if (D.slots.P.f || D.slots.A.f) killFingers();
    const s = D.ctx.state;
    D.fanScene = D.scene;
    D.fanItems = fanList(s, D.scene);
    const set = pinSet(D.scene);
    const pinned = set === 'veh' ? D.prefs.pinVeh : D.prefs.pinFoot;
    const n = D.fanItems.length;
    D.fan.forEach((b, i) => {
      const it = D.fanItems[i];
      if (!it) {
        b.show(false);
        return;
      }
      const p = fanPos(i, n);
      b.node.setAttribute('data-ut', 'fan-' + it.k);
      b.set({ x: p.x, y: p.y, icon: it.icon, label: it.label, cls: 'ud-fan' + (pinned === it.k ? ' ud-pinned' : ''), badge: pinned === it.k ? 'E' : '' });
      b.show(true);
      if (b.node.animate) b.node.animate([{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 110 + i * 15, easing: 'ease-out' });
    });
  } else {
    D.fan.forEach((b) => {
      b.show(false);
      b.node.classList.remove('ud-sel');
    });
  }
}

function runFan(i) {
  const it = D.fanItems && D.fanItems[i];
  openFan(false);
  if (it && it.act) it.act();
}

function pinFan(i) {
  const it = D.fanItems && D.fanItems[i];
  if (!it) return;
  openFan(false);
  if (it.noPin) {
    D.ctx.toast('これはピン留めできない', { ms: 1000 });
    return;
  }
  const set = pinSet(D.fanScene);
  const key = set === 'veh' ? 'pinVeh' : 'pinFoot';
  if (D.prefs[key] === it.k) {
    D.prefs[key] = null;
    D.ctx.toast('E のピン留めを外した', { ms: 1200 });
  } else {
    D.prefs[key] = it.k;
    D.ctx.toast(it.label + ' を E にピン留め', { ms: 1200 });
  }
  savePrefs();
}

/** the fan item nearest to a frame point (within its reach), or -1 */
function fanNearest(x, y) {
  let best = -1;
  let bd = Infinity;
  D.fan.forEach((b, i) => {
    if (!b.visible) return;
    const cx = parseFloat(b.node.style.left) + parseFloat(b.node.style.width) / 2;
    const cy = parseFloat(b.node.style.top) + parseFloat(b.node.style.height) / 2;
    const d = Math.hypot(cx - x, cy - y);
    if (d < bd) {
      bd = d;
      best = i;
    }
  });
  return bd < 40 * (D.ctx.S || 1) + 8 ? best : -1;
}

// ---- the invisible stick: ghost, run, autorun (3.1) -------------------------------------------------------------

function onStick(x, y, info) {
  if (!D || D.gone) return;
  const g = D.ghost;
  if (!info.active) {
    g.root.classList.add('off');
    // a touch on the left that never moved (a tap) ends an autorun; the arming finger lifting starts one
    if (!D.stickWas) endAutorun();
    else if (D.autorunArmed && D.prefs.autorun) startAutorun();
    D.autorunArmed = false;
    D.arT = 0;
    D.stickWas = false;
    return;
  }
  if (!D.stickWas) endAutorun(); // touching the left side again stops an autorun
  D.stickWas = true;
  D.stickRaw = info.raw;
  g.root.classList.remove('off');
  g.dot.style.left = info.ox + 'px';
  g.dot.style.top = info.oy + 'px';
  const dx = info.px - info.ox;
  const dy = info.py - info.oy;
  const d = Math.hypot(dx, dy);
  const R = 52 * (D.ctx.S || 1);
  const len = Math.min(d, R * 0.75);
  const running = D.runOn;
  g.line.style.display = running || len < 3 ? 'none' : '';
  g.line.style.left = info.ox + 'px';
  g.line.style.top = info.oy + 'px';
  g.line.style.width = len + 'px';
  g.line.style.transform = 'rotate(' + Math.atan2(dy, dx) + 'rad)';
  g.run.style.display = running || D.autorunArmed ? '' : 'none';
  const ang = Math.atan2(dy, dx);
  g.run.style.left = (D.autorunArmed ? info.px : info.ox + Math.cos(ang) * R * 0.55) + 'px';
  g.run.style.top = (D.autorunArmed ? info.py - 34 : info.oy + Math.sin(ang) * R * 0.55) + 'px';
  g.run.style.transform = 'translate(-50%,-50%)' + (D.autorunArmed ? ' rotate(-90deg)' : ' rotate(' + ang + 'rad)');
  g.run.style.color = D.autorunArmed ? 'rgba(255,210,63,.95)' : 'rgba(255,210,63,.5)';
}

function senseStick(s, dt) {
  const st = D.ctx.stick;
  const P = s.player;
  const canRun = (s.context === 'foot' && P.state === 'foot') || P.swimming;
  // run: the stick pushed past 0.85 R (at once; off again below 0.72 R)
  let want = D.runOn;
  if (!canRun || !st.active) want = false;
  else if (st.raw >= RUN_ON) want = true;
  else if (st.raw < RUN_OFF) want = false;
  if (want && !D.runOn) {
    D.runOn = true;
    input().vibrate(10);
  } else if (!want && D.runOn) D.runOn = false;
  // the sprint button follows (never released sooner than RUN_MIN_HOLD: no accidental sprint lock)
  const hold = D.runOn || D.autorun;
  if (hold && !D.sprintHeld) {
    D.sprintHeld = true;
    D.sprintT = 0;
    input().hold('sprint', true);
  } else if (D.sprintHeld) {
    D.sprintT += dt;
    if (!hold && D.sprintT >= RUN_MIN_HOLD) {
      D.sprintHeld = false;
      input().hold('sprint', false);
    }
  }
  // autorun (setting): fully forward (±25°) for 1 s → » and a buzz; lifting then keeps running
  if (D.prefs.autorun && st.active && s.context === 'foot' && P.state === 'foot') {
    const ang = Math.abs(Math.atan2(st.x, st.y));
    if (st.raw >= RUN_ON && st.y > 0 && ang <= (25 * Math.PI) / 180) D.arT += dt;
    else D.arT = 0;
    if (D.arT >= AUTORUN_S && !D.autorunArmed) {
      D.autorunArmed = true;
      input().vibrate(10);
    }
  }
  if (D.autorun) {
    const stop = s.context !== 'foot' || P.state !== 'foot' || (D.clock - D.autorunT > 0.8 && P.speed < 0.6);
    if (stop) endAutorun();
    else if (!st.active) input().move(0, 1);
  }
}

function startAutorun() {
  if (D.autorun) return;
  D.autorun = true;
  D.autorunT = D.clock;
  input().move(0, 1);
  D.autoTag.show(true);
  input().vibrate(10);
}

function endAutorun() {
  if (!D || !D.autorun) return;
  D.autorun = false;
  if (!D.ctx.stick.active) input().move(0, 0);
  D.autoTag.show(false);
}

// ---- senses: fight, reload timing, entering, short falls -------------------------------------------------------

function senses(s, dt) {
  const P = s.player;
  const W = s.weapon;
  const C = s.combat;
  // 5.2 戦闘中: hurt within 6 s, hit at someone close within 3 s, a lock (on after 0.3 s, off 4 s later)
  const near = s.near.npc && s.near.npcDist < 6;
  const sig = C.sinceHurt < 6 || (C.sinceAttack < 3 && near) || !!C.lock || (P.aiming && (W.kind === 'fists' || W.kind === 'melee'));
  if (sig) {
    D.fightT += dt;
    D.calmT = 0;
    if (D.fightT >= LOCK_ON_S) D.combat = true;
  } else {
    D.fightT = 0;
    D.calmT += dt;
    if (D.calmT >= LOCK_OFF_S) D.combat = false;
  }
  if (C.lock && !D.lockWas) input().vibrate(10);
  D.lockWas = !!C.lock;
  // 5.5 リロード: a gun, spare ammo, not reloading, and (≤ 50 % left, or not full and 1.5 s without a shot)
  let want = false;
  if (W.kind === 'ranged' && W.mag > 0 && W.clip !== null && W.canReload && !W.reloading) {
    want = W.clip <= W.mag * 0.5 || (W.clip < W.mag && C.sinceAttack >= 1.5);
  }
  if (W.kind !== 'ranged' || W.reloading || !W.needsReload) {
    D.reloadShown = false;
    D.reloadOffT = 0;
  } else if (want) {
    D.reloadShown = true;
    D.reloadOffT = 0;
  } else if (D.reloadShown) {
    D.reloadOffT += dt;
    if (D.reloadOffT >= RELOAD_OFF_S) D.reloadShown = false;
  }
  // getting in: no 降りる for a moment; getting out: no 乗る for a moment (a double tap)
  if (P.inVehicle && !D.wasIn) D.enteredAt = D.clock;
  if (!P.inVehicle && D.wasIn) {
    D.exitedAt = D.clock;
    // out of a heli / plane in the air: falling (4.10)
    if (D.airVeh) startAirFall();
  }
  D.wasIn = P.inVehicle;
  const V = s.vehicle;
  if (P.inVehicle) D.airVeh = !!(V && (V.ctx === 'heli' || V.ctx === 'plane') && V.airborne && V.altitude > 4);
  // the canopy cut away in the air: falling again
  const chute = P.state === 'parachute' || P.state === 'glide';
  if (D.chuteWas && !chute && !P.grounded && !P.swimming && !P.inVehicle) startAirFall();
  D.chuteWas = chute;
  if (D.airFall && (P.inVehicle || P.swimming || chute || P.state === 'jetpack' || (P.grounded && D.clock - D.airFallT > 0.3) || D.clock - D.airFallT > 40)) D.airFall = false;
  // a stance the gun left behind: the game keeps a tapped 構える across a weapon change, so the
  // fists / bat would stand in a fighting stance (B lit) with nobody to fight — let it go once
  const bare = W.kind === 'fists' || W.kind === 'melee';
  if (W.id !== D.wIdWas) {
    if (bare && (D.wKindWas === 'ranged' || D.wKindWas === 'thrown')) D.dropStanceT = D.clock;
    D.wIdWas = W.id;
    D.wKindWas = W.kind;
  }
  if (D.dropStanceT > -1 && s.context === 'foot') {
    const fingerOnB = !!(D.slots.B.f && !D.slots.B.f.dead);
    if (bare && P.aiming && !C.lock && C.sinceHurt >= 6 && !fingerOnB) input().tapFor('aim', 90);
    D.dropStanceT = -1;
  } else if (D.dropStanceT > -1 && D.clock - D.dropStanceT > 5) D.dropStanceT = -1;
  // a fall / tumble: short = dimmed and inert, long = hidden
  const down = P.ragdoll || P.climbing;
  D.downT = down ? D.downT + dt : 0;
}

function startAirFall() {
  D.airFall = true;
  D.airFallT = D.clock;
}

/** 開く touched before the game could open it: open it now if it can (once), give up on landing */
function tickOpenQueue(s) {
  if (D.openQ < 0) return;
  const P = s.player;
  if (P.state === 'parachute' || P.grounded || P.swimming || P.inVehicle || D.clock - D.openQ > 6) D.openQ = -1;
  else if (lab(s, 'jump') === 'パラシュート') {
    input().tapFor('jump', 120);
    D.openQ = -1;
  }
}

// ---- small phones: the outer ring gives way (≥ GAP between round controls), the pill stays above it ---------------

function relayout() {
  const ctx = D.ctx;
  const ins = ctx.insets;
  const key = ctx.W + 'x' + ctx.H + ':' + ins.top + ':' + ins.bottom + ':' + ins.right;
  if (key === D.layoutKey) return;
  D.layoutKey = key;
  const S = ctx.S;
  const all = Object.assign({}, SLOT, { M: MORE });
  const pos = {};
  const rad = {};
  for (const k in all) {
    pos[k] = ctx.pos(all[k].x, all[k].y, AN);
    rad[k] = ctx.size(all[k].size) / 2;
  }
  const keys = Object.keys(all);
  for (let it = 0; it < 40; it++) {
    let moved = false;
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        const a = keys[i];
        const b = keys[j];
        const ma = MOVABLE.includes(a);
        const mb = MOVABLE.includes(b);
        if (!ma && !mb) continue;
        const dx = pos[b].x - pos[a].x;
        const dy = pos[b].y - pos[a].y;
        const d = Math.hypot(dx, dy) || 0.01;
        const need = rad[a] + rad[b] + GAP;
        if (d >= need) continue;
        const push = need - d + 0.5;
        const ux = dx / d;
        const uy = dy / d;
        const wa = ma && mb ? 0.5 : ma ? 1 : 0;
        const wb = ma && mb ? 0.5 : mb ? 1 : 0;
        pos[a].x -= ux * push * wa;
        pos[a].y -= uy * push * wa;
        pos[b].x += ux * push * wb;
        pos[b].y += uy * push * wb;
        moved = true;
      }
    }
    // stay inside the screen, out of the stick's side
    for (const k of MOVABLE) {
      const r = rad[k];
      pos[k].x = clamp(pos[k].x, (ctx.W * 175) / 390 + r + 2, ctx.W - ins.right - r - 3);
      pos[k].y = clamp(pos[k].y, ins.top + 160 * S, ctx.H - ins.bottom - r - 3);
    }
    if (!moved) break;
  }
  const toDesign = (p) => ({ x: Math.round((390 - (ctx.W - ins.right - p.x) / S) * 10) / 10, y: Math.round((844 - (ctx.H - ins.bottom - p.y) / S) * 10) / 10 });
  D.geo = {};
  for (const k of keys) D.geo[k] = MOVABLE.includes(k) ? toDesign(pos[k]) : { x: all[k].x, y: all[k].y };
  for (const k of ['D', 'E', 'F']) {
    D.slots[k].c.set({ x: D.geo[k].x, y: D.geo[k].y });
    D.gauges[k] && D.gauges[k].set({ x: D.geo[k].x, y: D.geo[k].y });
  }
  D.more.set({ x: D.geo.M.x, y: D.geo.M.y });
  // the pill: its bottom ≥ GAP above the outer ring's tops (E, F, ⋯)
  const ph = ctx.size(PILL.h);
  let top = Infinity;
  for (const k of ['E', 'F', 'M']) top = Math.min(top, pos[k].y - rad[k]);
  const pyCss = Math.min(ctx.pos(PILL.r, PILL.y, AN).y, top - GAP - ph / 2);
  D.pillY = toDesign({ x: 0, y: pyCss }).y;
  D.slots.pill.c.set({ y: D.pillY });
}

// ---- the red frame on who ロック would take ---------------------------------------------------------------------

function placeFrame(target, locked) {
  const fr = D.frame;
  // sized from the target's own feet and head on screen (not from its distance to the player:
  // someone 1.5 m ahead of the player is far from the camera and small)
  const ok = target && target.pos;
  const ft = ok ? D.ctx.project(target, 0.02) : null;
  const hd = ok ? D.ctx.project(target, 1.85) : null;
  if (!ft || !hd) {
    fr.style.display = 'none';
    return;
  }
  const h = clamp(ft.y - hd.y + 14, 40, FRAME_MAX);
  fr.style.display = 'block';
  fr.style.left = Math.round((ft.x + hd.x) / 2) + 'px';
  fr.style.top = Math.round((ft.y + hd.y) / 2) + 'px';
  fr.style.width = Math.round(h * 0.5) + 'px';
  fr.style.height = Math.round(h) + 'px';
  fr.classList.toggle('on', !!locked);
}

// ---- help (？) ----------------------------------------------------------------------------------------------------

function help(s) {
  const lines = [
    ['左側をなぞる', '移動（大きく倒すと走る）'],
    ['右側をドラッグ', 'カメラ／何もない所をタップ：調べる・ロック先の切り替え'],
  ];
  const sc = D ? D.scene : 'foot';
  if (sc === 'heli' || sc === 'plane') {
    lines.push(sc === 'heli' ? ['右のレバー', '上へずらす＝上昇、下へ＝下降、離す＝ホバリング'] : ['右のレバー', '出力（その位置に残る）。一番上＝アフターバーナー、一番下＝エアブレーキ']);
    lines.push(['左旋回・右旋回', '押している間'], ['左側', '機体を傾ける'], ['攻撃・特殊', '武装機・磁石などの時だけ']);
    lines.push(['ピル', '降りる（高い所では 飛び降りる：長押し）']);
  } else if (sc === 'car' || sc === 'bike' || sc === 'boat' || sc === 'bicycle') {
    lines.push(['P（大）', sc === 'bicycle' ? 'こぐ（押している間）' : 'アクセル（押している間）'], ['A', sc === 'boat' ? '後退（押している間）' : 'ブレーキ（止まったらバック）']);
    if (sc === 'car' || sc === 'bike') lines.push(['B', 'ドリフト（押している間）'], ['C', 'ニトロ（ニトロ付きの車だけ）']);
    lines.push(['D', sc === 'bicycle' ? 'ベル' : 'ホーン（緊急車両は長押しでサイレン）'], ['E', 'その車の特殊／⋯ からピン留めした1つ'], ['F', '撃つ（銃を持っている時だけ）']);
    lines.push(['左側を左右', 'ハンドル（上下は使わない）'], ['ピル', '降りる（速い時は 飛び降りる：長押し）']);
  } else if (sc === 'swim') {
    lines.push(['P', '潜る（長押しで下へ。縁＝酸素）'], ['A', '浮上（長押しで上へ）'], ['ピル', '乗る（ボート）など']);
  } else if (sc === 'jetpack') {
    lines.push(['P', '上昇（押している間）'], ['A', '下降（押している間）'], ['C', 'ブースト'], ['F', 'ジェット：タップ＝しまう（縁＝燃料）']);
  } else if (sc === 'fall' || sc === 'chute') {
    lines.push(['P', '開く（パラシュート）'], ['B', '切り離す（長押し）'], ['左側', '向き・減速']);
  } else {
    lines.push(['P（右下の大）', '攻撃・撃つ・振る（撃つを押したままずらす＝撃ちながら視点）'], ['A', 'ジャンプ']);
    lines.push(['B', '構える（銃）／ロック（素手・バットで戦闘中だけ）'], ['C', 'リロード（弾が減った時だけ）']);
    lines.push(['D', '武器（タップ＝次、長押し＝武器リング）'], ['E', '⋯ からピン留めした1つ'], ['F', 'ガジェット（タップ＝使う、長押し＝リング）']);
    lines.push(['ピル', '乗る・買う・拾う…（▾＝ほかの候補）']);
  }
  lines.push(['⋯', '視点・しゃがむ・エモート・ガジェット・地図など（押したままずらして選ぶ／項目を長押し＝E にピン留め）']);
  if (D && D.cur) {
    const r = D.cur;
    const nm = (x) => (x ? x.label || x.key : '');
    const parts = [];
    for (const k of ['P', 'A', 'B', 'C', 'D', 'E', 'F']) if (r[k]) parts.push(k + '＝' + nm(r[k]));
    if (r.lever) parts.push('レバー');
    if (r.pill) parts.push('ピル＝' + r.pill.label);
    lines.push('今：' + (parts.join('／') || '（⋯だけ）'));
  }
  return lines;
}

// ---- registration -------------------------------------------------------------------------------------------------

registerSkin({
  id: 'D',
  letter: 'D',
  name: 'すっきりクラシック',
  short: 'すっきり',
  ghost: 'none',
  // the stick starts in the left 45 % below the top 36 %; R 52, dead zone 8 px; run / pedals are ours
  stick: { radius: 52, dead: 0.15, follow: 1, sprint: false, pedals: false, zone: { x0: 0, x1: 175, y0: 304, y1: 844 } },
  probe: { jump: 'jump', attack: 'attack', ride: 'ride', exit: 'exit', throttle: 'throttle', brake: 'brake' },
  help,
  mount(ctx) {
    D = {
      ctx,
      gone: false,
      prefs: loadPrefs(),
      contrib: {},
      axisLast: { throttle: 0, brake: 0, lift: 0, yaw: 0 },
      slots: {},
      gauges: {},
      geo: { M: { x: MORE.x, y: MORE.y } },
      pillY: PILL.y,
      layoutKey: '',
      clock: 0,
      frames: 0,
      scene: 'foot',
      setKind: 'foot',
      cur: null,
      inert: false,
      hideAll: false,
      fanOpen: false,
      fanSlide: false,
      fanItems: null,
      fanScene: 'foot',
      combat: false,
      fightT: 0,
      calmT: 99,
      lockWas: false,
      reloadShown: false,
      reloadOffT: 0,
      enteredAt: -1e9,
      exitedAt: -1e9,
      wasIn: false,
      airVeh: false,
      airFall: false,
      airFallT: 0,
      chuteWas: false,
      openQ: -1,
      wIdWas: null,
      wKindWas: null,
      dropStanceT: -1,
      downT: 0,
      runOn: false,
      sprintHeld: false,
      sprintT: 0,
      stickWas: false,
      stickRaw: 0,
      arT: 0,
      autorunArmed: false,
      autorun: false,
      autorunT: 0,
      gHolds: [],
      planeThr: 0,
      knobY: null,
      stickPedals: false,
      pillCand: '',
      pillCandT: 0,
      pillGoneT: -1,
      pillShownKey: '',
      candUntil: 0,
      ctlH: 0,
    };
    const st = document.createElement('style');
    st.textContent = CSS;
    ctx.root.appendChild(st);
    const div = (cls, parent) => {
      const n = document.createElement('div');
      n.className = cls;
      (parent || ctx.root).appendChild(n);
      return n;
    };
    // under everything: the red frame and the stick ghost
    D.frame = div('ud-frame');
    const g = div('ud-ghost off');
    D.ghost = { root: g, line: div('ud-line', g), dot: div('ud-dot', g), run: div('ud-run', g) };
    D.ghost.run.textContent = '»';
    // gauges behind their slots (clip reload / oxygen on P, nitro on C, fuel on F)
    D.gauges.P = ctx.ring({ x: SLOT.P.x, y: SLOT.P.y, size: SLOT.P.size + 14, anchor: AN, value: 1, hidden: true });
    D.gauges.C = ctx.ring({ x: SLOT.C.x, y: SLOT.C.y, size: SLOT.C.size + 12, anchor: AN, value: 1, hidden: true });
    D.gauges.F = ctx.ring({ x: SLOT.F.x, y: SLOT.F.y, size: SLOT.F.size + 12, anchor: AN, value: 1, hidden: true });
    // the fixed slots (P A B C never move; D E F give way on small phones)
    for (const k of ['D', 'E', 'F', 'C', 'B', 'A', 'P']) makeSlot(ctx, k, SLOT[k]);
    // the air set (heli / plane)
    makeSlot(ctx, 'lever', AIRSET.lever, { cls: 'ud-slot ud-lever' });
    for (const k of ['yawL', 'yawR', 'hatk', 'hsp1', 'hsp2']) makeSlot(ctx, k, AIRSET[k]);
    const lv = div('ud-lv');
    D.lever = { root: lv, t: div('t', lv), b: div('b', lv), k: div('k', lv), p: div('p', lv) };
    // the pill, its ▾ tab and the candidate list (stacked above it)
    makeSlot(ctx, 'pill', { x: PILL.r - 60, y: PILL.y, w: 120, h: PILL.h });
    D.tab = makeSlot(ctx, 'tab', { x: PILL.r - 140, y: PILL.y, size: 44 }, { cls: 'ud-slot ud-tab' });
    D.cands = [1, 2, 3].map((i) => makeSlot(ctx, 'cand' + i, { x: PILL.r - 60, y: PILL.y - 54 * i, w: 120, h: PILL.h }));
    D.cands.forEach((sl) => (sl.isPill = true));
    // ⋯ : the backdrop that closes the fan, the fan items, then ⋯ itself on top
    D.back = div('ud-back');
    D.back.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openFan(false);
    });
    D.fan = [];
    for (let i = 0; i < 9; i++) {
      const b = ctx.button({
        id: 'fan' + (i + 1),
        x: MORE.x,
        y: MORE.y,
        size: FAN_ITEM,
        anchor: AN,
        icon: 'dot',
        hidden: true,
        flashOnChange: false,
        holdMs: PIN_MS,
        tap: () => runFan(i),
        hold: () => pinFan(i),
      });
      b.node.setAttribute('data-slot', 'fan');
      b.node.style.zIndex = '6';
      D.fan.push(b);
    }
    D.more = ctx.button({
      id: 'more',
      x: MORE.x,
      y: MORE.y,
      size: MORE.size,
      anchor: AN,
      icon: 'more',
      cls: 'ud-more',
      flashOnChange: false,
      ring: false,
      down: (e) => {
        D.moreF = { t0: now(), x0: e.x, y0: e.y, wasOpen: D.fanOpen, slid: false, ignored: D.inert || !D.cur || !D.cur.more };
      },
      move: (e) => {
        const f = D.moreF;
        if (!f || f.ignored) return;
        // press ⋯ and slide: the fan opens under the finger, lift on an item = pick it
        if (!f.slid && Math.hypot(e.tx, e.ty) > MORE_SLIDE_PX) {
          f.slid = true;
          openFan(true, true);
        }
        if (f.slid) {
          const i = fanNearest(e.x, e.y);
          D.fan.forEach((b, k) => b.node.classList.toggle('ud-sel', k === i));
        }
      },
      up: (e) => {
        const f = D.moreF;
        D.moreF = null;
        if (!f || f.ignored || e.type === 'cancel') return;
        if (f.slid) {
          const i = fanNearest(e.x, e.y);
          if (i >= 0) runFan(i);
          else openFan(false);
          return;
        }
        if (Math.hypot(e.tx, e.ty) <= SLOP) openFan(!f.wasOpen);
      },
    });
    D.more.node.style.zIndex = '7';
    D.more.node.setAttribute('data-slot', 'M');
    D.autoTag = ctx.label({ x: 22, y: 800, anchor: 'lb', text: '» オートラン', tone: 'gold', align: 'left', hidden: true });
    // the left side: the stick (our own ghost, run, autorun); touching it stops an autorun
    ctx.setStick({ onChange: (x, y, info) => onStick(x, y, info) });
    ctx.zone('left', { down: () => endAutorun() });
    ctx.edgeIgnore(12);
    ctx.controlsHeight((D.ctlH = 292));
  },
  update(s, dt, ctx) {
    D.clock += dt;
    D.frames++;
    tickGameHolds(s);
    relayout();
    senses(s, dt);
    senseStick(s, dt);
    tickGuards();
    tickOpenQueue(s);
    const P = s.player;
    // short tumbles / climbing: dimmed and inert; a long fall: hidden
    const inert = !!(P.ragdoll || P.climbing) && D.downT < LONG_DOWN_S;
    const hideAll = (P.ragdoll || P.climbing) && D.downT >= LONG_DOWN_S;
    if (inert !== D.inert) {
      D.inert = inert;
      if (inert && D.fanOpen) openFan(false);
      for (const k in D.slots) D.slots[k].c.node.classList.toggle('ud-inert', inert);
    }
    const roles = hideAll ? { scene: 'down', more: false, offers: [] } : computeRoles(s);
    D.cur = roles;
    D.scene = roles.scene;
    // a new set (on foot ↔ in a vehicle ↔ in the air): fingers let go, the stick keeps going
    const kind = P.inVehicle ? (roles.lever ? 'air' : 'veh') : 'foot';
    if (kind !== D.setKind) {
      D.setKind = kind;
      killFingers();
      if (D.fanOpen) openFan(false);
    }
    if (D.fanOpen && D.fanScene !== D.scene) openFan(false);
    // the stick works the pedals only in a tank (3.3)
    const tank = !!(s.vehicle && s.vehicle.ctx === 'tank' && P.driver);
    if (tank !== D.stickPedals) {
      D.stickPedals = tank;
      ctx.setStick({ pedals: tank });
    }
    for (const k of ['P', 'A', 'B', 'C', 'D', 'E', 'F']) applyRole(D.slots[k], roles[k] || null);
    applyRole(D.slots.lever, roles.lever ? Object.assign({}, roles.lever, leverRole(roles.lever.lever)) : null);
    for (const k of ['yawL', 'yawR', 'hatk', 'hsp1', 'hsp2']) applyRole(D.slots[k], roles[k] || null);
    D.more.show(!!roles.more);
    if (!roles.more && D.fanOpen) openFan(false);
    // the pill: a new offer shows after 0.1 s; a lost one stays (inert) 0.4 s; in a vehicle at once
    const pill = D.slots.pill;
    let pr = roles.pill;
    const pk = pr ? pr.key : '';
    if (P.inVehicle || !pr) {
      D.pillCand = pk;
      D.pillCandT = D.clock;
    } else if (pk !== D.pillCand) {
      D.pillCand = pk;
      D.pillCandT = D.clock;
    }
    const old = pill.key && pill.role && !/^(exit|bail)$/.test(pill.key) ? pill.role : null;
    if (P.inVehicle) D.pillGoneT = -1;
    else if (!pr) {
      if (old && D.pillGoneT < 0) D.pillGoneT = D.clock;
      pr = old && D.clock - D.pillGoneT < PILL_HIDE_S ? Object.assign({}, old, { off: true, ignore: () => true }) : null;
    } else {
      D.pillGoneT = -1;
      if (pk !== pill.key && D.clock - D.pillCandT < PILL_SHOW_S) pr = old ? Object.assign({}, old, { off: true, ignore: () => true }) : null;
    }
    applyRole(pill, pr);
    // the game's own hold progress on the pill's ring
    if (pill.f && !pill.f.dead && pill.role && pill.role.holdProgress) pill.c.ring(s.near.holdProgress > 0 ? s.near.holdProgress : 0.02);
    // ▾N: more than one thing in reach → a small tab right above the pill's end (never over the
    // player); tapping it lists the others above it for 3 s, one tap there runs that one
    const offers = !P.inVehicle && pr === roles.pill ? roles.offers : [];
    const multi = offers.length > 1;
    const dz = (d) => ctx.size(d) / ctx.S; // design px of a control's real (≥ 44 css px) size
    const tabY = Math.round((D.pillY - dz(PILL.h) / 2 - 8 - dz(44) / 2) * 10) / 10;
    const candY = (i) => Math.round((tabY - dz(44) / 2 - 8 - dz(PILL.h) / 2 - (dz(PILL.h) + 8) * i) * 10) / 10;
    if (!multi) D.candUntil = 0;
    const candOpen = multi && D.clock < D.candUntil;
    applyRole(
      D.tab,
      multi
        ? {
            key: 'tab' + offers.length,
            ut: 'cands',
            icon: '',
            label: '▾' + offers.length,
            tone: candOpen ? 'gold' : undefined,
            tap: () => (D.candUntil = D.clock < D.candUntil ? 0 : D.clock + 3),
          }
        : null,
    );
    if (multi) D.tab.c.set({ x: Math.round((PILL.r - dz(44) / 2) * 10) / 10, y: tabY });
    D.cands.forEach((sl, i) => {
      // only as many as fit below the top 160 px
      const fits = ctx.pos(0, candY(i), AN).y - ctx.size(PILL.h) / 2 >= ctx.insets.top + 160;
      const o = candOpen && fits ? offers[i + 1] : null;
      if (!o) {
        applyRole(sl, null);
        return;
      }
      const pick = () => {
        D.candUntil = 0;
        o.run();
      };
      // a crime in the list is a 0.4 s hold there too; everything else one tap
      const role = Object.assign({}, o, {
        key: 'cand:' + o.key,
        ut: 'cand' + (i + 1),
        btn: null,
        holdProgress: false,
        hold: o.crime ? pick : null,
        tap: o.crime ? o.tap : pick,
        y: candY(i),
      });
      applyRole(sl, role);
    });
    // gauges
    const gauge = (k, role) => {
      const gg = role && role.gauge && !D.fanOpen && D.slots[k].shown ? role.gauge : null;
      D.gauges[k].show(!!gg);
      if (gg) D.gauges[k].set({ value: Math.round(gg.v * 100) / 100, color: gg.color });
    };
    gauge('P', roles.P);
    gauge('C', roles.C);
    gauge('F', roles.F);
    drawLever(roles);
    flushAxes();
    placeFrame(roles.frame || null, !!s.combat.lock);
    const ch = roles.pill && !P.inVehicle ? 352 : roles.lever ? 312 : 292;
    if (ch !== D.ctlH) ctx.controlsHeight((D.ctlH = ch));
  },
  unmount() {
    // the framework removes the components and releases every input right after this: fingers
    // still down end here, their timers must not press anything any more
    if (!D) return;
    D.gone = true;
    endAutorun();
    for (const k in D.slots) {
      if (D.slots[k].guardTimer) clearTimeout(D.slots[k].guardTimer);
      const f = D.slots[k].f;
      if (f && !f.dead) {
        f.dead = true;
        if (f.timers) f.timers.forEach((id) => clearTimeout(id));
      }
    }
  },
});
