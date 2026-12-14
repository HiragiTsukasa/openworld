// MUGEN CITY — UI test room: per-pointer gesture recognition (multi-touch).
//
// Every finger is tracked on its own, so a left thumb on the invisible stick and a right thumb on
// a button (or a hold, or a swipe) work at the same time.
//
//   attachGestures(node, spec, opts) → detach()   one element (button, pill, chip …)
//   createSurface(layer, opts) → surface           the full-screen layer behind the buttons:
//                                                  invisible stick (left), look drag (right),
//                                                  tap / double / hold / release / swipes on
//                                                  the two halves, two-finger pinch
//
// Gesture spec (all optional; each handler gets a GestureEvent, see `ev()` below):
//   down, up, move, tap, double, hold, release, swipeUp, swipeDown, swipeLeft, swipeRight,
//   holdMs (default GESTURE.HOLD_MS), waitDouble (deliver `tap` only once no second tap follows),
//   ring (true / false: show the hold ring; default: when `hold` is set)
//
// Timing constants follow the mocks: a tap is a still press < 350 ms; a hold fires at 380 ms.

import { G, reportError } from '../core/game.js';

export const GESTURE = {
  /** a tap: released within this time … */
  TAP_MS: 350,
  /** … having moved at most this far (css px) */
  SLOP: 12,
  /** a hold fires after this time without moving farther than SLOP */
  HOLD_MS: 380,
  /** the hold ring starts filling after this delay (a quick tap shows no ring) */
  RING_DELAY_MS: 90,
  /** two taps within this time and distance are a double tap */
  DOUBLE_MS: 300,
  DOUBLE_DIST: 40,
  /** a swipe: at least this far (css px) … */
  SWIPE_MIN: 40,
  /** … within this time, mostly along one axis */
  SWIPE_MS: 450,
};

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * GestureEvent: {x, y} (current, css px of the game frame), {x0, y0} (start), dx, dy (since the
 * previous move), tx, ty (total since start), ms (since down), id (pointer id), target (the node),
 * held (the hold already fired), type ('mouse' | 'touch' | 'pen').
 */
function ev(f, type) {
  return { type, x: f.x, y: f.y, x0: f.x0, y0: f.y0, dx: f.dx, dy: f.dy, tx: f.x - f.x0, ty: f.y - f.y0, ms: now() - f.t0, id: f.id, target: f.node, held: f.held, pointer: f.ptype };
}

let frameRect = null;
let frameRectAt = 0;
/** frame-local coordinates (the #game frame may be letterboxed on desktop) */
export function localPoint(e, out) {
  const t = now();
  if (!frameRect || t - frameRectAt > 500) {
    const fr = (G.renderer && G.renderer.frame) || document.getElementById('game') || document.body;
    frameRect = fr.getBoundingClientRect();
    frameRectAt = t;
  }
  out.x = e.clientX - frameRect.left;
  out.y = e.clientY - frameRect.top;
  return out;
}

function swipeDir(f) {
  const tx = f.x - f.x0;
  const ty = f.y - f.y0;
  const ax = Math.abs(tx);
  const ay = Math.abs(ty);
  if (now() - f.t0 > GESTURE.SWIPE_MS) return null;
  if (Math.max(ax, ay) < GESTURE.SWIPE_MIN) return null;
  if (ax > ay * 1.4) return tx > 0 ? 'swipeRight' : 'swipeLeft';
  if (ay > ax * 1.4) return ty > 0 ? 'swipeDown' : 'swipeUp';
  return null;
}

function call(spec, name, e) {
  const fn = spec && spec[name];
  if (typeof fn !== 'function') return false;
  try {
    fn(e);
  } catch (err) {
    reportError(err, 'uitest', 'gesture:' + name);
  }
  return true;
}

/**
 * A small per-finger state machine shared by elements and the surface.
 * spec handlers are looked up at event time, so a skin may swap them (`button.set({tap})`).
 */
function makeFinger(id, x, y, node, ptype) {
  return { id, x, y, x0: x, y0: y, dx: 0, dy: 0, t0: now(), moved: 0, held: false, holdTimer: 0, node, ptype, done: false };
}

/**
 * attachGestures(node, spec | () => spec, {onRing(progress 0..1 | -1), stop: true}) → detach().
 * `spec` may be a function returning the current spec (components pass their live spec).
 */
export function attachGestures(node, specOrFn, opts) {
  const o = opts || {};
  const getSpec = typeof specOrFn === 'function' ? specOrFn : () => specOrFn;
  const fingers = new Map();
  const pt = { x: 0, y: 0 };
  let lastTap = null; // {t, x, y}
  let tapTimer = 0;
  let ringRaf = 0;

  function ring(f) {
    if (!o.onRing) return;
    cancelAnimationFrame(ringRaf);
    const spec = getSpec();
    const holdMs = spec.holdMs || GESTURE.HOLD_MS;
    const step = () => {
      if (f.done || f.held || f.moved > GESTURE.SLOP) {
        o.onRing(f.held ? 1 : -1);
        return;
      }
      const el = now() - f.t0;
      if (el > GESTURE.RING_DELAY_MS) o.onRing(Math.min(1, (el - GESTURE.RING_DELAY_MS) / Math.max(1, holdMs - GESTURE.RING_DELAY_MS)));
      ringRaf = requestAnimationFrame(step);
    };
    ringRaf = requestAnimationFrame(step);
  }

  function down(e) {
    if (fingers.size && o.single !== false) {
      // one finger per element; a second finger on the same element is ignored
      if (o.stop !== false) e.stopPropagation();
      e.preventDefault();
      return;
    }
    localPoint(e, pt);
    const f = makeFinger(e.pointerId, pt.x, pt.y, node, e.pointerType);
    fingers.set(e.pointerId, f);
    try {
      node.setPointerCapture(e.pointerId);
    } catch (_) {
      /* synthetic pointers */
    }
    if (o.stop !== false) e.stopPropagation();
    e.preventDefault();
    const spec = getSpec();
    call(spec, 'down', ev(f, 'down'));
    if (typeof spec.hold === 'function' || typeof spec.release === 'function') {
      const ms = spec.holdMs || GESTURE.HOLD_MS;
      f.holdTimer = setTimeout(() => {
        if (f.done || f.moved > GESTURE.SLOP) return;
        f.held = true;
        call(getSpec(), 'hold', ev(f, 'hold'));
      }, ms);
      if (spec.ring !== false && typeof spec.hold === 'function') ring(f);
    }
  }

  function move(e) {
    const f = fingers.get(e.pointerId);
    if (!f) return;
    localPoint(e, pt);
    f.dx = pt.x - f.x;
    f.dy = pt.y - f.y;
    f.x = pt.x;
    f.y = pt.y;
    f.moved = Math.max(f.moved, Math.hypot(f.x - f.x0, f.y - f.y0));
    if (f.moved > GESTURE.SLOP && f.holdTimer && !f.held) {
      clearTimeout(f.holdTimer);
      f.holdTimer = 0;
    }
    call(getSpec(), 'move', ev(f, 'move'));
  }

  function up(e, cancelled) {
    const f = fingers.get(e.pointerId);
    if (!f) return;
    fingers.delete(e.pointerId);
    f.done = true;
    clearTimeout(f.holdTimer);
    if (o.onRing) o.onRing(-1);
    const spec = getSpec();
    call(spec, 'up', ev(f, cancelled ? 'cancel' : 'up'));
    if (cancelled) {
      if (f.held) call(spec, 'release', ev(f, 'release'));
      return;
    }
    if (f.held) {
      call(spec, 'release', ev(f, 'release'));
      return;
    }
    const dir = swipeDir(f);
    if (dir && call(spec, dir, ev(f, dir))) return;
    const dt = now() - f.t0;
    if (dt > GESTURE.TAP_MS || f.moved > GESTURE.SLOP) return;
    const t = now();
    if (lastTap && t - lastTap.t < GESTURE.DOUBLE_MS && Math.hypot(f.x - lastTap.x, f.y - lastTap.y) < GESTURE.DOUBLE_DIST && typeof spec.double === 'function') {
      clearTimeout(tapTimer);
      lastTap = null;
      call(spec, 'double', ev(f, 'double'));
      return;
    }
    lastTap = { t, x: f.x, y: f.y };
    if (spec.waitDouble && typeof spec.double === 'function') {
      const e2 = ev(f, 'tap');
      clearTimeout(tapTimer);
      tapTimer = setTimeout(() => {
        if (lastTap && lastTap.t === t) call(getSpec(), 'tap', e2);
      }, GESTURE.DOUBLE_MS);
    } else call(spec, 'tap', ev(f, 'tap'));
  }

  const onUp = (e) => up(e, false);
  const onCancel = (e) => up(e, true);
  const onLost = (e) => {
    if (fingers.has(e.pointerId)) up(e, true);
  };
  node.addEventListener('pointerdown', down);
  node.addEventListener('pointermove', move);
  node.addEventListener('pointerup', onUp);
  node.addEventListener('pointercancel', onCancel);
  node.addEventListener('lostpointercapture', onLost);
  node.addEventListener('contextmenu', (e) => e.preventDefault());
  const detach = () => {
    node.removeEventListener('pointerdown', down);
    node.removeEventListener('pointermove', move);
    node.removeEventListener('pointerup', onUp);
    node.removeEventListener('pointercancel', onCancel);
    node.removeEventListener('lostpointercapture', onLost);
    clearTimeout(tapTimer);
    cancelAnimationFrame(ringRaf);
    fingers.forEach((f) => {
      clearTimeout(f.holdTimer);
      f.done = true;
    });
    fingers.clear();
  };
  /** cancel() — drops every finger as if lifted without a gesture (release fires for holds) */
  detach.cancel = () => {
    fingers.forEach((f, id) => up({ pointerId: id }, true));
  };
  detach.active = () => fingers.size > 0;
  return detach;
}

// ------------------------------------------------------------------------------------------------
// the surface: invisible stick + look + zone gestures + pinch
// ------------------------------------------------------------------------------------------------

/**
 * createSurface(node, hooks) → surface.
 * hooks: {zoneOf(x, y) → 'stick' | 'left' | 'right' | null (null = ignore the finger),
 *         stickDown(f), stickMove(f), stickUp(f), lookMove(dx, dy), zoneSpec(name) → gesture spec,
 *         lookDelay() → ms, pinch(e)}
 * Fingers in the stick zone drive the stick; the zone's gesture spec ('left') still sees tap,
 * double, hold / release and swipes of that finger. Fingers elsewhere look around (drag) and give
 * the zone ('right') its gestures; a second look finger turns both into a pinch.
 */
export function createSurface(node, hooks) {
  const fingers = new Map();
  const pt = { x: 0, y: 0 };
  const lastTap = { left: null, right: null };
  const tapTimers = { left: 0, right: 0 };
  let enabled = false;
  let pinch = null; // {a, b, d0, last}

  function lookFingers() {
    const out = [];
    fingers.forEach((f) => {
      if (f.kind === 'look') out.push(f);
    });
    return out;
  }

  function flushLook(f) {
    if (f.buf && (f.bufX || f.bufY)) hooks.lookMove(f.bufX, f.bufY);
    f.buf = false;
    f.bufX = 0;
    f.bufY = 0;
  }

  function down(e) {
    if (!enabled) return;
    localPoint(e, pt);
    const zone = hooks.zoneOf(pt.x, pt.y);
    if (!zone) return;
    const f = makeFinger(e.pointerId, pt.x, pt.y, node, e.pointerType);
    f.kind = zone === 'stick' ? 'stick' : 'look';
    f.zone = zone === 'stick' ? 'left' : zone;
    const delay = f.kind === 'look' && hooks.lookDelay ? hooks.lookDelay() : 0;
    f.buf = delay > 0;
    f.bufUntil = f.t0 + delay;
    f.bufX = 0;
    f.bufY = 0;
    fingers.set(e.pointerId, f);
    try {
      node.setPointerCapture(e.pointerId);
    } catch (_) {
      /* synthetic pointers */
    }
    e.preventDefault();
    const spec = hooks.zoneSpec(f.zone) || {};
    if (f.kind === 'stick') hooks.stickDown(f);
    call(spec, 'down', ev(f, 'down'));
    if (typeof spec.hold === 'function' || typeof spec.release === 'function') {
      f.holdTimer = setTimeout(() => {
        if (f.done || f.moved > GESTURE.SLOP) return;
        f.held = true;
        call(hooks.zoneSpec(f.zone) || {}, 'hold', ev(f, 'hold'));
      }, spec.holdMs || GESTURE.HOLD_MS);
    }
    const looks = lookFingers();
    if (looks.length === 2 && hooks.pinch) {
      const [a, b] = looks;
      pinch = { a, b, d0: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), last: 1 };
      a.pinch = b.pinch = true;
      a.buf = b.buf = false;
      clearTimeout(a.holdTimer);
      clearTimeout(b.holdTimer);
    }
  }

  function move(e) {
    const f = fingers.get(e.pointerId);
    if (!f) return;
    localPoint(e, pt);
    f.dx = pt.x - f.x;
    f.dy = pt.y - f.y;
    f.x = pt.x;
    f.y = pt.y;
    f.moved = Math.max(f.moved, Math.hypot(f.x - f.x0, f.y - f.y0));
    if (f.moved > GESTURE.SLOP && f.holdTimer && !f.held) {
      clearTimeout(f.holdTimer);
      f.holdTimer = 0;
    }
    if (f.kind === 'stick') hooks.stickMove(f);
    else if (f.pinch && pinch) {
      const d = Math.hypot(pinch.a.x - pinch.b.x, pinch.a.y - pinch.b.y);
      const scale = d / pinch.d0;
      const step = scale / pinch.last;
      pinch.last = scale;
      hooks.pinch({ scale, step, x: (pinch.a.x + pinch.b.x) / 2, y: (pinch.a.y + pinch.b.y) / 2 });
    } else if (f.buf) {
      f.bufX += f.dx;
      f.bufY += f.dy;
      if (now() >= f.bufUntil) flushLook(f);
    } else hooks.lookMove(f.dx, f.dy);
    call(hooks.zoneSpec(f.zone) || {}, 'move', ev(f, 'move'));
  }

  function up(e, cancelled) {
    const f = fingers.get(e.pointerId);
    if (!f) return;
    fingers.delete(e.pointerId);
    f.done = true;
    clearTimeout(f.holdTimer);
    if (f.kind === 'stick') hooks.stickUp(f);
    if (f.pinch) {
      if (pinch) {
        pinch.a.pinch = pinch.b.pinch = false;
        // the other finger keeps looking from where it is now, without a tap
        const other = pinch.a === f ? pinch.b : pinch.a;
        other.moved = Math.max(other.moved, GESTURE.SLOP + 1);
      }
      pinch = null;
      return;
    }
    const spec = hooks.zoneSpec(f.zone) || {};
    call(spec, 'up', ev(f, cancelled ? 'cancel' : 'up'));
    if (cancelled) {
      f.buf = false;
      if (f.held) call(spec, 'release', ev(f, 'release'));
      return;
    }
    if (f.held) {
      if (f.buf) flushLook(f);
      call(spec, 'release', ev(f, 'release'));
      return;
    }
    const dir = swipeDir(f);
    if (dir && typeof spec[dir] === 'function') {
      f.buf = false; // a swipe that is an action does not also turn the camera
      call(spec, dir, ev(f, dir));
      return;
    }
    if (f.buf) flushLook(f);
    const dt = now() - f.t0;
    if (dt > GESTURE.TAP_MS || f.moved > GESTURE.SLOP) return;
    const t = now();
    const lt = lastTap[f.zone];
    if (lt && t - lt.t < GESTURE.DOUBLE_MS && Math.hypot(f.x - lt.x, f.y - lt.y) < GESTURE.DOUBLE_DIST && typeof spec.double === 'function') {
      clearTimeout(tapTimers[f.zone]);
      lastTap[f.zone] = null;
      call(spec, 'double', ev(f, 'double'));
      return;
    }
    lastTap[f.zone] = { t, x: f.x, y: f.y };
    const e2 = ev(f, 'tap');
    const deliver = () => {
      if (!call(hooks.zoneSpec(f.zone) || {}, 'tap', e2) && hooks.defaultTap) hooks.defaultTap(f.zone, e2);
    };
    if (spec.waitDouble && typeof spec.double === 'function') {
      clearTimeout(tapTimers[f.zone]);
      tapTimers[f.zone] = setTimeout(() => {
        const cur = lastTap[f.zone];
        if (cur && cur.t === t) deliver();
      }, GESTURE.DOUBLE_MS);
    } else deliver();
  }

  const onUp = (e) => up(e, false);
  const onCancel = (e) => up(e, true);
  const onLost = (e) => {
    if (fingers.has(e.pointerId)) up(e, true);
  };
  node.addEventListener('pointerdown', down);
  node.addEventListener('pointermove', move);
  node.addEventListener('pointerup', onUp);
  node.addEventListener('pointercancel', onCancel);
  node.addEventListener('lostpointercapture', onLost);
  node.addEventListener('contextmenu', (e) => e.preventDefault());

  return {
    /** enable(on) — the surface takes fingers only while enabled (off: the canvas below gets them) */
    enable(on) {
      enabled = !!on;
      node.style.pointerEvents = enabled ? 'auto' : 'none';
      if (!enabled) this.cancel();
    },
    get enabled() {
      return enabled;
    },
    /** cancel() — every finger is dropped (stick released, holds released) */
    cancel() {
      const ids = Array.from(fingers.keys());
      for (const id of ids) up({ pointerId: id }, true);
      pinch = null;
    },
    /** fingers → [{id, kind: 'stick'|'look', zone, x, y, x0, y0, held}] (read-only copies) */
    get fingers() {
      const out = [];
      fingers.forEach((f) => out.push({ id: f.id, kind: f.kind, zone: f.zone, x: f.x, y: f.y, x0: f.x0, y0: f.y0, held: f.held }));
      return out;
    },
  };
}
