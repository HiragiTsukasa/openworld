// MUGEN CITY — UI test room: the skin framework (one touch layer per UI concept) and the switcher.
//
//   registerSkin({id: 'A', letter: 'A', name: 'おまかせボタン', short: 'おまかせ',
//                 help: [lines] | (state) => [lines], ghost: 'faint' | 'none',
//                 mount(ctx), update(state, dt, ctx), unmount(ctx)})
//   const mgr = createSkinManager();  mgr.set('A' | 'now');  mgr.update(dt) every frame
//
// '今' (id 'now') is not a skin: it is the game's own touch UI (src/ui/touch.js), untouched. While a
// concept skin is active, G.touch is hidden through its reentrant hide('uitest') token (its controls
// are inert and released), the skin's invisible surface takes the fingers the canvas would get,
// and the skin drives the game only through ctx.input (= G.input). Switching releases every
// button / axis the old skin held and zeroes move and look, nothing else: the player keeps driving,
// aiming, swimming … The full API is documented in tools/uitest/README.md.

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';
import { CONFIG } from '../core/config.js';
import { injectCSS } from '../ui/theme.js';
import { snapshot } from './state.js';
import { createSurface } from './gestures.js';
import { installCSS, guardGhostClicks, button, chip, label, panel, ring, wheel, sheet, createNotices, createGhost, createHoldRing } from './components.js';

const STORE_KEY = 'mugen.uitest.skin';
const UNSUPPORTED = 'このテストでは未対応';
/** contexts in which the stick's vertical travel works the pedals (like touch.js) */
const PEDAL_CTX = { car: 1, bike: 1, boat: 1, tank: 1 };
const AXES = ['throttle', 'brake', 'steer', 'lift', 'yaw', 'pitch', 'roll'];

const REGISTRY = [];

/** the game's own touch UI, for comparison */
export const NOW = {
  id: 'now',
  letter: '今',
  name: '今のUI',
  short: '今のUI',
  help: [
    '今のゲームのタッチ操作です（変更なし）',
    '左下のスティック：移動（前に倒し続けるとダッシュ）',
    '画面の右側をドラッグ：カメラ',
    '右下のボタン：ジャンプ・攻撃・構えるなど（場面で入れ替わります）',
    '乗り物の近くでは「乗る」、店や人の近くでは行動のボタンが出ます',
  ],
};

/**
 * registerSkin(def) → def. Later registrations with the same id replace earlier ones.
 * Required: id, letter, name, short, mount(ctx). Optional: help, update(state, dt, ctx),
 * unmount(ctx), stick (initial ctx.setStick options), look (ctx.setLook options).
 */
export function registerSkin(def) {
  if (!def || !def.id) return def;
  const i = REGISTRY.findIndex((s) => s.id === def.id);
  if (i >= 0) REGISTRY.splice(i, 1, def);
  else REGISTRY.push(def);
  REGISTRY.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return def;
}

export function skinList() {
  return [NOW].concat(REGISTRY);
}

function storeGet() {
  try {
    return window.localStorage ? window.localStorage.getItem(STORE_KEY) : null;
  } catch (_) {
    return null;
  }
}

function storeSet(v) {
  try {
    if (window.localStorage) window.localStorage.setItem(STORE_KEY, v);
  } catch (_) {
    /* storage blocked (sandboxed iframe, privacy mode): the choice is not remembered */
  }
}

const LAYER_CSS = `
#ui.ut-noprompt .mg-prompt{display:none!important}
`;

// ------------------------------------------------------------------------------------------------
// input proxy: everything a skin does to the game goes through here (and is undone on switch)
// ------------------------------------------------------------------------------------------------

function createInputProxy() {
  const held = new Map(); // button → count fed by this skin
  const axes = {};
  const move = { x: 0, y: 0 };
  let timed = []; // tapFor: {name, left (s), frames}
  const P = {
    /** hold(name, down) — press / release a G.input button (counted, like a finger on a button) */
    hold(name, down) {
      const n = held.get(name) || 0;
      if (down) {
        held.set(name, n + 1);
        G.input.feedButton(name, true);
      } else if (n > 0) {
        if (n === 1) held.delete(name);
        else held.set(name, n - 1);
        G.input.feedButton(name, false);
      }
    },
    /** isHeld(name) → this skin holds the button now */
    isHeld(name) {
      return (held.get(name) || 0) > 0;
    },
    /** press(name) — a one-frame press (pressed + down for exactly one frame) */
    press(name) {
      G.input.press(name);
    },
    /**
     * tapFor(name, ms = 90) — held down for `ms`, then released (for actions that read `down`).
     * Counted in frames of real time (released in the frame loop, never between two frames), so
     * the game always sees the release before a following press — in a stepped test too.
     */
    tapFor(name, ms) {
      P.hold(name, true);
      timed.push({ name, left: (ms > 0 ? ms : 90) / 1000, frames: 0 });
    },
    /** axis(name, v) — throttle brake steer lift yaw pitch roll; kept until changed or released */
    axis(name, v) {
      axes[name] = Number.isFinite(v) ? v : 0;
      G.input.feedAxis(name, axes[name]);
    },
    getAxis(name) {
      return axes[name] || 0;
    },
    /** move(x, y) — the movement vector (-1..1, y forward); kept until changed */
    move(x, y) {
      move.x = Number.isFinite(x) ? x : 0;
      move.y = Number.isFinite(y) ? y : 0;
      G.input.feedMove(move.x, move.y);
    },
    get moveX() {
      return move.x;
    },
    get moveY() {
      return move.y;
    },
    /** look(dx, dy) — camera turn in radians (settings sensitivity applied by G.input) */
    look(dx, dy) {
      G.input.feedLook(dx, dy);
    },
    /** lookPx(dx, dy) — camera turn from a finger drag in css px (touch sensitivity applied) */
    lookPx(dx, dy) {
      if (!dx && !dy) return;
      const st = G.settings ? G.settings.get('touchSensitivity', 1) : 1;
      const s = CONFIG.TOUCH_SENSITIVITY * Math.max(0.3, Math.min(3, Number(st) || 1));
      G.input.feedLook(dx * s, dy * s);
    },
    /** tap(x, y) — a tap on the world at frame css px (tap:world: lock-on, tapped interactions) */
    tap(x, y) {
      G.input.tap(x, y);
    },
    /** vibrate(ms | [ms…]) — haptic feedback (G.input.vibrate: no-op when unsupported or in tests) */
    vibrate(ms) {
      if (G.input.vibrate) G.input.vibrate(ms);
    },
    /** labels — G.input.actionLabels (read-only) */
    get labels() {
      return G.input.actionLabels;
    },
    /** releaseAll() — every held button up, every axis 0, move 0 */
    releaseAll() {
      timed = [];
      held.forEach((n, name) => {
        for (let i = 0; i < n; i++) G.input.feedButton(name, false);
      });
      held.clear();
      for (const k of AXES) {
        if (axes[k]) G.input.feedAxis(k, 0);
        axes[k] = 0;
      }
      move.x = move.y = 0;
      G.input.feedMove(0, 0);
    },
    /** per frame (real dt): tapFor releases once its time is up and the game saw it down */
    _tick(dt) {
      if (!timed.length) return;
      const keep = [];
      for (const t of timed) {
        t.left -= dt;
        t.frames++;
        if (t.left <= 0 && t.frames >= 2) P.hold(t.name, false);
        else keep.push(t);
      }
      timed = keep;
    },
    /** re-asserted every frame: touch.js zeroes move on every context change */
    _assert() {
      G.input.feedMove(move.x, move.y);
      for (const k of AXES) if (axes[k]) G.input.feedAxis(k, axes[k]);
    },
    get _held() {
      return Array.from(held.keys());
    },
  };
  return P;
}

// ------------------------------------------------------------------------------------------------
// the skin context
// ------------------------------------------------------------------------------------------------

function createCtx(skin, layers) {
  const root = document.createElement('div');
  root.className = 'ut-layer ut-skin-' + skin.id;
  layers.skin.appendChild(root);
  const surfNode = document.createElement('div');
  surfNode.className = 'ut-surface';
  layers.surface.appendChild(surfNode);
  const input = createInputProxy();
  const comps = new Set();
  const offs = [];
  const _v = new THREE.Vector3();

  const geo = { W: 390, H: 844, S: 1, sat: 0, sar: 0, sab: 0, sal: 0 };
  function measure() {
    const r = G.ui && G.ui.root ? G.ui.root.getBoundingClientRect() : null;
    geo.W = r && r.width ? r.width : window.innerWidth || 390;
    geo.H = r && r.height ? r.height : window.innerHeight || 844;
    const ins = G.ui && G.ui.safeInsets ? G.ui.safeInsets() : { top: 0, right: 0, bottom: 0, left: 0 };
    geo.sat = ins.top || 0;
    geo.sar = ins.right || 0;
    geo.sab = ins.bottom || 0;
    geo.sal = ins.left || 0;
    geo.S = Math.max(0.8, Math.min(1.14, Math.min(geo.W / 390, geo.H / 760)));
  }
  measure();

  const stick = {
    enabled: true,
    /** design-px zone that starts the stick (x0..x1, y0..y1 of the 390 × 844 screen) */
    zone: { x0: 0, x1: 195, y0: 250, y1: 844 },
    /** full deflection at this distance (design px, × S) */
    radius: 52,
    /** dead zone (fraction of the radius) */
    dead: 0.12,
    /** the origin follows the finger beyond follow × radius (≥ 1) */
    follow: 1,
    /** sprint latch: 'forward' (= true, like 今: full forward for sprintHold s), 'any' (full in
     *  any direction), false (none: a skin does its own with onChange + input.hold('sprint')) */
    sprint: 'forward',
    sprintHold: 0.6,
    /** the latch lets go when the deflection drops below this */
    sprintOff: 0.5,
    /** ground vehicles: the stick's vertical travel beyond pedalDead feeds throttle / brake,
     *  reaching 1 at pedalDead + pedalSpan */
    pedals: true,
    pedalDead: 0.42,
    pedalSpan: 0.5,
    ghost: skin.ghost || 'faint',
    /** onChange(x, y, info) — whenever the stick vector changes; info = {active, raw (finger
     *  distance / radius, up to follow), px, py (finger), ox, oy (origin) css px} */
    onChange: null,
    // live
    id: -1,
    ox: 0,
    oy: 0,
    x: 0,
    y: 0,
    raw: 0,
    fx: 0,
    fy: 0,
    sprintT: 0,
    sprinting: false,
    pedalOn: false,
    lastT: 0,
    lastB: 0,
  };
  const stickInfo = { active: false, raw: 0, px: 0, py: 0, ox: 0, oy: 0 };
  const look = {
    enabled: true,
    /** ms a look drag is held back so a quick swipe can be an action instead (0 = immediate) */
    delay: 0,
    /** extra factor on the look speed (1 = the game's touch sensitivity) */
    scale: 1,
    /** onMove(dx, dy, e) → true to consume (else the camera turns); e = the finger's GestureEvent */
    onMove: null,
  };
  const zones = { left: {}, right: {}, pinch: null };
  const edgeIgnore = { px: 0 };

  const ctx = {
    skin,
    root,
    input,
    /** the latest state snapshot (also passed to update) */
    state: null,
    /** free per-skin storage, dropped on unmount */
    data: {},
    get S() {
      return geo.S;
    },
    get W() {
      return geo.W;
    },
    get H() {
      return geo.H;
    },
    get insets() {
      return { top: geo.sat, right: geo.sar, bottom: geo.sab, left: geo.sal };
    },
    /**
     * pos(x, y, anchor?) → {x, y} css px of the frame for a mock design point (390 × 844).
     * anchor: two letters, horizontal l | c | r + vertical t | m | b (e.g. 'rb'); 'c' alone = 'cm'.
     * Default: x within 30 px of the middle → c, else the nearer side; y ≥ 422 → b, else t.
     * Left / right / top / bottom anchors keep the distance to that edge (× S, plus safe area).
     */
    pos(x, y, anchor) {
      let ha = null;
      let va = null;
      if (anchor === 'c') {
        ha = 'c';
        va = 'm';
      } else if (typeof anchor === 'string') {
        for (const ch of anchor) {
          if (ch === 'l' || ch === 'r' || ch === 'c') ha = ch;
          else if (ch === 't' || ch === 'm' || ch === 'b') va = ch;
        }
      }
      if (!ha) ha = Math.abs(x - 195) <= 30 ? 'c' : x < 195 ? 'l' : 'r';
      if (!va) va = y >= 422 ? 'b' : 't';
      const S = geo.S;
      const px = ha === 'l' ? geo.sal + x * S : ha === 'r' ? geo.W - geo.sar - (390 - x) * S : geo.W / 2 + (x - 195) * S;
      const py = va === 't' ? geo.sat + y * S : va === 'b' ? geo.H - geo.sab - (844 - y) * S : geo.H / 2 + (y - 422) * S;
      return { x: Math.round(px * 10) / 10, y: Math.round(py * 10) / 10 };
    },
    /** size(d) → css px of a design size (≥ 44 for hit targets when `hit`) */
    size(d, hit) {
      const v = Math.round(d * geo.S);
      return hit === false ? v : Math.max(44, v);
    },
    /** project(entity | {x, y, z}, lift = 0) → {x, y} css px, or null when behind the camera / off screen */
    project(at, lift) {
      const cam = G.camera;
      const p = at && at.pos ? at.pos : at;
      if (!cam || !p || !Number.isFinite(p.x)) return null;
      _v.set(p.x, (p.y || 0) + (lift || 0), p.z);
      _v.project(cam);
      if (_v.z > 1 || _v.z < -1) return null;
      const x = (_v.x * 0.5 + 0.5) * geo.W;
      const y = (-_v.y * 0.5 + 0.5) * geo.H;
      if (x < -20 || x > geo.W + 20 || y < geo.sat || y > geo.H + 20) return null;
      return { x, y };
    },
    _box(spec) {
      const c = ctx.pos(spec.x, spec.y, spec.anchor);
      const pill = !!(spec.w && spec.h) && !spec.size;
      const w = pill ? ctx.size(spec.w) : ctx.size(spec.size || 56);
      const h = pill ? ctx.size(spec.h) : w;
      return { x: Math.round(c.x - w / 2), y: Math.round(c.y - h / 2), w, h };
    },
    _forget(c) {
      comps.delete(c);
    },
    _add(c) {
      comps.add(c);
      root.appendChild(c.node);
      return c;
    },

    // ---- components (see components.js) ----
    button(spec) {
      return ctx._add(button(ctx, spec));
    },
    pill(spec) {
      return ctx._add(button(ctx, spec));
    },
    chip(spec) {
      return ctx._add(chip(ctx, spec));
    },
    label(spec) {
      return ctx._add(label(ctx, spec));
    },
    panel(spec) {
      return ctx._add(panel(ctx, spec));
    },
    ring(spec) {
      return ctx._add(ring(ctx, spec));
    },
    wheel(spec) {
      return ctx._add(wheel(ctx, spec));
    },
    sheet(spec) {
      return ctx._add(sheet(ctx, spec));
    },
    toast(text, opts) {
      notices.toast(text, opts);
    },
    clearToast() {
      notices.clearToast();
    },
    banner(text) {
      notices.banner(text);
    },
    /** unsupported() — the short toast for a control the game cannot do yet */
    unsupported() {
      notices.toast(UNSUPPORTED, { warn: true, ms: 1600 });
    },

    // ---- stick / look / zones ----
    /**
     * setStick({enabled, zone, radius, dead, follow, sprint, sprintHold, sprintOff, pedals,
     * pedalDead, pedalSpan, ghost, onChange}) — see the defaults above / the README
     */
    setStick(o) {
      const opt = Object.assign({}, o || {});
      if (opt.sprint === true) opt.sprint = 'forward';
      if (opt.zone) opt.zone = Object.assign({}, stick.zone, opt.zone);
      Object.assign(stick, opt);
      if (stick.enabled === false && stick.id !== -1) stickRelease();
      if (stick.ghost === 'none') ghost.hide();
    },
    get stick() {
      return { active: stick.id !== -1, x: stick.x, y: stick.y, raw: stick.id !== -1 ? stick.raw : 0, sprinting: stick.sprinting };
    },
    /** setLook({enabled, delay, scale, onMove}) */
    setLook(o) {
      Object.assign(look, o || {});
    },
    /**
     * zone('left' | 'right' | 'pinch', spec) — gestures on the bare screen halves: tap, double,
     * hold, release, swipeUp/Down/Left/Right, waitDouble, holdMs. The left half's drag is the stick,
     * the right half's drag is the look. A tap on the right with no handler taps the world
     * (G.input.tap). 'pinch' takes a function({scale, step, x, y}).
     */
    zone(name, spec) {
      zones[name] = spec || (name === 'pinch' ? null : {});
    },
    /** edgeIgnore(px) — fingers starting this close to the left / right edge are ignored */
    edgeIgnore(px) {
      edgeIgnore.px = Math.max(0, px || 0);
    },

    // ---- HUD cooperation ----
    /**
     * hudPrompt(on) — show / hide the game's own bottom interaction prompt (「乗る」「拾う」 pill
     * of the HUD). Hidden by default under a concept skin (the skin shows actions its own way);
     * ctx.hudPrompt(true) brings it back.
     */
    hudPrompt(on) {
      if (G.ui && G.ui.root) G.ui.root.classList.toggle('ut-noprompt', on === false);
    },
    /**
     * controlsHeight(px) — how high the skin's bottom controls reach, in design px from the
     * bottom of the 844 screen (scaled like positions; the safe-area bottom is added). The HUD
     * keeps its bottom stack (prompt, subtitles, radio popup, hint cards) above it. 0 = none.
     */
    controlsHeight(px) {
      if (!G.ui || !G.ui.root) return;
      ctx._ctlH = Math.max(0, Math.round((Number(px) || 0) * geo.S));
      G.ui.root.style.setProperty('--mg-ctl-h', (ctx._ctlH || 56) + 'px');
      G.events.emit('ui:controls', { height: ctx._ctlH });
    },
    /** on(eventName, fn) — G.events subscription removed on unmount */
    on(name, fn) {
      const off = G.events.on(name, fn);
      offs.push(typeof off === 'function' ? off : () => G.events.off(name, fn));
      return off;
    },
  };
  const notices = createNotices(ctx, root);
  const ghost = createGhost(root);
  const holdRing = createHoldRing(root);

  // ---- stick ----
  function stickApply(nx, ny) {
    stick.x = nx;
    stick.y = ny;
    input.move(nx, ny);
    const ctxName = G.input.context;
    if (stick.pedals && PEDAL_CTX[ctxName]) {
      // ground vehicles: the stick's vertical travel beyond a dead band is throttle / brake
      let t = 0;
      let b = 0;
      const pd = stick.pedalDead;
      const span = Math.max(0.05, stick.pedalSpan);
      if (ny > pd) t = Math.min(1, (ny - pd) / span);
      else if (ny < -pd) b = Math.min(1, (-ny - pd) / span);
      // written only when the stick's own value changes, so a skin's pedal buttons still work
      if (t !== stick.lastT) input.axis('throttle', (stick.lastT = t));
      if (b !== stick.lastB) input.axis('brake', (stick.lastB = b));
      stick.pedalOn = true;
    } else if (stick.pedalOn) {
      stick.pedalOn = false;
      if (stick.lastT) input.axis('throttle', (stick.lastT = 0));
      if (stick.lastB) input.axis('brake', (stick.lastB = 0));
    }
    if (typeof stick.onChange === 'function') {
      stickInfo.active = stick.id !== -1;
      stickInfo.raw = stick.id !== -1 ? stick.raw : 0;
      stickInfo.px = stick.fx;
      stickInfo.py = stick.fy;
      stickInfo.ox = stick.ox;
      stickInfo.oy = stick.oy;
      stick.onChange(nx, ny, stickInfo);
    }
  }
  function stickRelease() {
    stick.id = -1;
    stick.sprintT = 0;
    if (stick.sprinting) {
      stick.sprinting = false;
      input.hold('sprint', false);
    }
    ghost.hide();
    stickApply(0, 0);
  }
  const surface = createSurface(surfNode, {
    zoneOf(x, y) {
      if (edgeIgnore.px && (x < edgeIgnore.px || x > geo.W - edgeIgnore.px)) return null;
      const z = stick.zone;
      const inStick = stick.enabled && stick.id === -1 && x >= (geo.W * z.x0) / 390 && x < (geo.W * z.x1) / 390 && y >= (geo.H * z.y0) / 844 && y <= (geo.H * z.y1) / 844;
      if (inStick) return 'stick';
      return x < geo.W / 2 ? 'left' : 'right';
    },
    stickDown(f) {
      stick.id = f.id;
      const R = stick.radius * geo.S;
      stick.ox = f.x;
      stick.oy = f.y;
      stick.fx = f.x;
      stick.fy = f.y;
      stick.raw = 0;
      stick.R = R;
      stick.sprintT = 0;
      if (stick.ghost !== 'none') ghost.show(stick.ox, stick.oy, f.x, f.y, R);
    },
    stickMove(f) {
      if (f.id !== stick.id) return;
      const R = stick.R;
      const F = R * Math.max(1, stick.follow || 1);
      let dx = f.x - stick.ox;
      let dy = f.y - stick.oy;
      const d = Math.hypot(dx, dy);
      if (d > F) {
        const k = (d - F) / d;
        stick.ox += dx * k;
        stick.oy += dy * k;
        dx = f.x - stick.ox;
        dy = f.y - stick.oy;
      }
      stick.fx = f.x;
      stick.fy = f.y;
      stick.raw = Math.hypot(dx, dy) / R;
      let nx = dx / R;
      let ny = -dy / R;
      let len = Math.hypot(nx, ny);
      if (len > 1) {
        nx /= len;
        ny /= len;
        len = 1;
      }
      if (len < stick.dead) {
        nx = 0;
        ny = 0;
      } else {
        const k = (len - stick.dead) / (1 - stick.dead) / len;
        nx *= k;
        ny *= k;
      }
      if (stick.ghost !== 'none') ghost.show(stick.ox, stick.oy, f.x, f.y, R);
      stickApply(nx, ny);
    },
    stickUp(f) {
      if (f.id === stick.id) stickRelease();
    },
    lookMove(dx, dy, e) {
      if (!look.enabled) return false;
      if (typeof look.onMove === 'function' && look.onMove(dx, dy, e) === true) return false;
      const k = Number.isFinite(look.scale) ? look.scale : 1;
      input.lookPx(dx * k, dy * k);
      return true;
    },
    lookRewind(dx, dy) {
      const k = Number.isFinite(look.scale) ? look.scale : 1;
      input.lookPx(dx * k, dy * k);
    },
    ring(x, y, p) {
      if (p < 0) holdRing.hide();
      else holdRing.show(x, y, p, geo.S);
    },
    lookDelay() {
      return look.delay || 0;
    },
    zoneSpec(name) {
      return zones[name] || null;
    },
    defaultTap(zone, e) {
      if (zone === 'right' || zone === 'left') input.tap(e.x, e.y);
    },
    pinch(e) {
      if (typeof zones.pinch === 'function') zones.pinch(e);
    },
  });

  // ---- frame ----
  let shown = true;
  ctx._frame = (state, dt) => {
    ctx.state = state;
    input._tick(dt);
    const hide = state.menu || state.context === 'photo' || state.player.down || layers.hudHidden;
    if (hide === shown) {
      shown = !hide;
      root.classList.toggle('ut-off', hide);
      surface.enable(!hide);
      if (hide) {
        stickRelease();
        input.releaseAll();
        notices.reset();
        comps.forEach((c) => {
          if (c._detach && c._detach.cancel) c._detach.cancel();
        });
      }
    }
    if (!shown) return false;
    // sprint latch: stick held fully forward (今) or fully in any direction, on foot
    if (stick.sprint && stick.id !== -1 && state.context === 'foot') {
      const any = stick.sprint === 'any';
      const mag = Math.hypot(stick.x, stick.y);
      const full = any ? mag > 0.9 : stick.y > 0.9 && Math.abs(stick.x) < 0.45;
      if (full) {
        stick.sprintT += dt;
        if (stick.sprintT > stick.sprintHold && !stick.sprinting) {
          stick.sprinting = true;
          input.hold('sprint', true);
        }
      } else {
        stick.sprintT = 0;
        if (stick.sprinting && (any ? mag : stick.y) < stick.sprintOff) {
          stick.sprinting = false;
          input.hold('sprint', false);
        }
      }
    } else if (stick.sprinting) {
      stick.sprinting = false;
      input.hold('sprint', false);
    }
    // the stick keeps its mapping when the context changes under the finger (enter / exit)
    if (stick.id !== -1) stickApply(stick.x, stick.y);
    input._assert();
    comps.forEach((c) => {
      if (c.kind === 'chip' && c.spec.at) c.place();
    });
    return true;
  };
  ctx._relayout = () => {
    measure();
    comps.forEach((c) => c.render());
  };
  ctx._dispose = () => {
    surface.enable(false);
    stickRelease();
    comps.forEach((c) => {
      try {
        c.remove();
      } catch (_) {
        /* ignore */
      }
    });
    comps.clear();
    input.releaseAll();
    offs.forEach((off) => {
      try {
        off();
      } catch (_) {
        /* ignore */
      }
    });
    offs.length = 0;
    ctx.hudPrompt(true);
    ctx._ctlH = 0;
    if (G.ui && G.ui.root) G.ui.root.style.setProperty('--mg-ctl-h', '56px');
    root.remove();
    surfNode.remove();
  };
  ctx._surface = surface;
  ctx._stick = stick;
  ctx._ctlH = 0;
  ctx._geo = geo;
  ctx.hudPrompt(false);
  surface.enable(true);
  if (skin.stick) ctx.setStick(skin.stick);
  if (skin.look) ctx.setLook(skin.look);
  return ctx;
}

// ------------------------------------------------------------------------------------------------
// manager
// ------------------------------------------------------------------------------------------------

export function createSkinManager() {
  installCSS();
  // a ring / sheet / fan closed by a touch must not pass that touch's click to what lies beneath
  guardGhostClicks();
  injectCSS('uitest-layers', LAYER_CSS);
  const layers = {
    surface: G.ui.layer('uitest_surface', 15),
    skin: G.ui.layer('uitest_skin', 31),
    hudHidden: false,
  };
  let currentId = 'now';
  let ctx = null;
  let hideToken = null;
  let state = null;
  const listeners = [];
  /** frames left until the sticky-aim check after a switch (see unstickAim) */
  let unstick = 0;

  // The game's touch aim latches on a quick tap (sticky aim, src/entities/player_combat.js): a
  // state of the input, not of the situation. A switch lets go of everything the old UI held, so
  // a latched aim is let go too (otherwise the new UI would come up aiming with no control of its
  // own showing it). A few frames after the switch — once a held aim has really been released —
  // the player still aiming on foot with nobody holding the aim button can only be the latch: one
  // press of the aim button (the same as a second tap on 構える) unlatches it.
  function unstickAim() {
    const p = G.player;
    const I = G.input;
    if (!p || !p.aiming || p.state !== 'foot' || !I || !I.btn) return;
    const b = I.btn('aim');
    if (b.down || b._touch > 0) return;
    I.press('aim');
  }

  G.events.on('ui:hudmode', (e) => {
    const m = e && e.mode;
    layers.hudHidden = m === 'cinematic' || m === 'hidden';
  });
  G.events.on('renderer:resize', () => {
    if (ctx) ctx._relayout();
  });

  function find(id) {
    return skinList().find((s) => s.id === id) || null;
  }

  // The HUD stacks its bottom pieces (prompt, subtitles, radio popup, hint cards) on top of
  // G.touch.clusterHeight. While a concept skin is up, that is the skin's controlsHeight (plus
  // the safe-area bottom); with 今 the touch UI's own value comes back untouched.
  let clusterDesc = null;
  function coverCluster(on) {
    const T = G.touch;
    if (!T) return;
    if (on && !clusterDesc) {
      clusterDesc = Object.getOwnPropertyDescriptor(T, 'clusterHeight') || { configurable: true, value: undefined, inherited: true };
      Object.defineProperty(T, 'clusterHeight', {
        configurable: true,
        enumerable: true,
        get() {
          return ctx && ctx._ctlH > 0 ? ctx._ctlH + (ctx._geo ? ctx._geo.sab : 0) : 0;
        },
      });
    } else if (!on && clusterDesc) {
      if (clusterDesc.inherited) delete T.clusterHeight;
      else Object.defineProperty(T, 'clusterHeight', clusterDesc);
      clusterDesc = null;
    }
  }

  const mgr = {
    get current() {
      return currentId;
    },
    get skin() {
      return find(currentId);
    },
    get ctx() {
      return ctx;
    },
    list: skinList,
    /** set(id) → true when switched. Keeps the game situation; releases what the old skin held. */
    set(id) {
      const next = find(id);
      if (!next) return false;
      if (id === currentId && (id === 'now' || ctx)) return true;
      // 1) the old skin lets go of everything
      if (ctx) {
        const old = ctx;
        ctx = null;
        try {
          if (old.skin.unmount) old.skin.unmount(old);
        } catch (err) {
          reportError(err, 'uitest', 'unmount:' + old.skin.id);
        }
        old._dispose();
      }
      G.input.feedMove(0, 0);
      currentId = id;
      if (id === 'now') {
        // 2a) today's touch UI back exactly as it was
        coverCluster(false);
        if (hideToken) {
          hideToken();
          hideToken = null;
        }
        if (G.touch && G.touch.relayout) G.touch.relayout();
        G.events.emit('ui:controls', { height: -1 });
      } else {
        // 2b) today's touch UI hidden and inert (its held controls released), the skin mounted
        if (!hideToken && G.touch && G.touch.hide) hideToken = G.touch.hide('uitest');
        coverCluster(true);
        ctx = createCtx(next, layers);
        try {
          next.mount(ctx);
        } catch (err) {
          reportError(err, 'uitest', 'mount:' + id);
        }
        if (!ctx._ctlH && G.ui && G.ui.root) G.ui.root.style.setProperty('--mg-ctl-h', '56px');
        G.events.emit('ui:controls', { height: ctx._ctlH });
      }
      unstick = 3;
      storeSet(id);
      for (const fn of listeners) fn(id);
      G.events.emit('uitest:skin', { id });
      return true;
    },
    /** restore() — the last UI chosen in this browser (or 今) */
    restore() {
      const id = storeGet();
      return this.set(id && find(id) ? id : 'now');
    },
    onChange(fn) {
      listeners.push(fn);
    },
    /** help() → [lines] for the ？ panel */
    help() {
      const s = find(currentId);
      if (!s) return [];
      const h = typeof s.help === 'function' ? s.help(state || snapshot()) : s.help;
      return Array.isArray(h) ? h : [];
    },
    /** state() → the latest snapshot (fresh when no skin is active) */
    state() {
      state = snapshot(state);
      return state;
    },
    update(gameDt) {
      if (unstick > 0 && !(G.time && G.time.paused) && --unstick === 0) {
        try {
          unstickAim();
        } catch (err) {
          reportError(err, 'uitest', 'unstick');
        }
      }
      if (!ctx) return;
      const dt = (G.time && G.time.realDt) || gameDt || 0;
      state = snapshot(state);
      let live = false;
      try {
        live = ctx._frame(state, dt);
      } catch (err) {
        reportError(err, 'uitest', 'frame');
      }
      if (!live || !ctx.skin.update) return;
      try {
        ctx.skin.update(state, dt, ctx);
      } catch (err) {
        reportError(err, 'uitest', 'update:' + ctx.skin.id);
      }
    },
  };
  return mgr;
}
