// MUGEN CITY — UI test room driver: build the room, open it in headless Chromium as a phone
// (390 × 844, touch), and hand a script helpers for real touch input and game state.
//
//   node tools/uitest/run.mjs <script.mjs> [options]
//
//     --out <file.html>   build target (default: a private file in the OS temp dir, so agents
//                         running at the same time never overwrite each other's build)
//     --no-build          reuse --out as it is
//     --size 390x844      viewport (also 360x640 …)
//     --live              realtime loop (default: test mode, the script steps time with advance())
//     --skin <id>         start in this UI ('now' | 'A' | 'B' | 'C' | 'D'; default 'now')
//     --shots <dir>       screenshot folder (default shots/uitest)
//     --debug             unminified build
//
//   The script: `export default async function (room) { … }` (see tools/uitest/README.md).
//   Library: `import { openRoom, buildRoom } from './tools/uitest/run.mjs'`.
//
// One browser per run. Headless software GL is slow: nothing here waits for frames, the
// simulation is stepped with room.advance(sec) (test mode) and screenshots render explicitly.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openGame, makeHelpers, parseArgs, ROOT, SHOTS } from '../lib.mjs';

/**
 * buildRoom({out, debug}) → absolute path of the built fragment (node build.mjs --uitest --out …).
 */
export function buildRoom(opts = {}) {
  const out = path.resolve(opts.out || path.join(os.tmpdir(), 'mugen-uitest-' + process.pid + '.html'));
  const args = [path.join(ROOT, 'build.mjs'), '--uitest', '--out', out];
  if (opts.debug) args.push('--debug');
  execFileSync(process.execPath, args, { cwd: ROOT, stdio: opts.quiet ? 'pipe' : 'inherit' });
  return out;
}

/**
 * hostPage(fragment) → path of a full page around the fragment (doctype, viewport meta), the way
 * an artifact host shows it. Written next to the fragment as <name>.host.html.
 */
export function hostPage(fragment) {
  const html = fs.readFileSync(fragment, 'utf8');
  const cut = html.indexOf('</style>');
  if (cut < 0) throw new Error(fragment + ': not a room fragment (no </style>)');
  const head = html.slice(0, cut + 8);
  const body = html.slice(cut + 8);
  const page =
    '<!doctype html><html lang="ja"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
    head +
    '</head><body>' +
    body +
    '</body></html>';
  const host = fragment.replace(/\.html?$/i, '') + '.host.html';
  fs.writeFileSync(host, page);
  return host;
}

/**
 * openRoom({file, build, out, debug, width, height, live, skin, shots, readyTimeout}) → room.
 * `file` = an already built fragment (skips the build); otherwise it is built to `out`.
 */
export async function openRoom(opts = {}) {
  let file = opts.file;
  if (!file || opts.build) file = buildRoom({ out: opts.out || file, debug: opts.debug, quiet: opts.quiet });
  const host = hostPage(path.resolve(file));
  const width = Number(opts.width) || 390;
  const height = Number(opts.height) || 844;
  const params = { q: 'low' };
  if (!opts.live) params.test = '1';
  const game = await openGame({ file: host, params, width, height, touch: true, readyTimeout: opts.readyTimeout || 240000 });
  const { page } = game;
  const shotDir = path.resolve(opts.shots || path.join(SHOTS, 'uitest'));
  const h = makeHelpers(page, { shotDir });
  const cdp = await page.context().newCDPSession(page);
  // wait for the room itself (stations spawned, top bar up)
  await page.waitForFunction(() => window.__game && window.__game.uitest && window.__game.uitest.ready && window.__game.uitest.skins, null, { timeout: 60000, polling: 200 });
  if (!opts.live) await h.advance(0.5);

  // ---- touch (CDP Input.dispatchTouchEvent: real touch events, every finger on its own) ----
  const fingers = new Map(); // id → {x, y}
  const points = () => Array.from(fingers.entries()).map(([id, p]) => ({ x: p.x, y: p.y, id, radiusX: 3, radiusY: 3, force: 1 }));
  const touch = {
    /** start(id, x, y) — a finger goes down (others stay down) */
    async start(id, x, y) {
      fingers.set(id, { x, y });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points() });
    },
    /** move(id, x, y) */
    async move(id, x, y) {
      if (!fingers.has(id)) return;
      fingers.set(id, { x, y });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points() });
    },
    /** end(id) — that finger lifts (CDP: a touchEnd lists the points that lift, the rest stay down) */
    async end(id) {
      if (!fingers.has(id)) return;
      const p = fingers.get(id);
      fingers.delete(id);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: p.x, y: p.y, id, radiusX: 3, radiusY: 3, force: 1 }] });
    },
    /** endAll() */
    async endAll() {
      for (const id of Array.from(fingers.keys())) await touch.end(id);
    },
    get down() {
      return Array.from(fingers.keys());
    },
  };

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  const room = {
    page,
    cdp,
    h,
    game,
    problems: game.problems,
    touch,
    shotDir,
    live: !!opts.live,
    wait,

    /** evaluate in the page with G: (G, arg) => value */
    evalG: (fn, arg) => h.evalG(fn, arg),
    /** step the simulation (test mode) or wait real time (live mode) */
    async advance(sec) {
      if (room.live) await wait(sec * 1000);
      else await h.advance(sec);
    },

    // ---- gestures (css px of the viewport) ----
    /** tap(x, y, {id, ms}) — down, short wait, up */
    async tap(x, y, o = {}) {
      const id = o.id !== undefined ? o.id : 90;
      await touch.start(id, x, y);
      await wait(o.ms !== undefined ? o.ms : 60);
      await touch.end(id);
    },
    /** doubleTap(x, y) */
    async doubleTap(x, y, o = {}) {
      await room.tap(x, y, o);
      await wait(90);
      await room.tap(x, y, o);
    },
    /** hold(x, y, ms = 600, {id, then}) — press, keep still for `ms` (real time), release */
    async hold(x, y, ms = 600, o = {}) {
      const id = o.id !== undefined ? o.id : 91;
      await touch.start(id, x, y);
      await wait(ms);
      if (o.then) await o.then();
      await touch.end(id);
    },
    /** swipe(x, y, dx, dy, ms = 180, {id, steps}) — a quick flick */
    async swipe(x, y, dx, dy, ms = 180, o = {}) {
      const id = o.id !== undefined ? o.id : 92;
      const steps = o.steps || 6;
      await touch.start(id, x, y);
      for (let i = 1; i <= steps; i++) {
        await wait(ms / steps);
        await touch.move(id, x + (dx * i) / steps, y + (dy * i) / steps);
      }
      await touch.end(id);
    },
    /** drag(id, x, y, dx, dy, {steps, ms, keep}) — a finger moves and (unless keep) lifts */
    async drag(id, x, y, dx, dy, o = {}) {
      const steps = o.steps || 8;
      if (!fingers.has(id)) await touch.start(id, x, y);
      for (let i = 1; i <= steps; i++) {
        if (o.ms) await wait(o.ms / steps);
        await touch.move(id, x + (dx * i) / steps, y + (dy * i) / steps);
      }
      if (!o.keep) await touch.end(id);
    },
    /**
     * stick(dx, dy, {x, y, id}) — puts a left thumb down (default at x 100, y 83 % of the viewport
     * height: 700 at 390×844, 531 at 360×640) and pushes it; keeps it down
     */
    async stick(dx, dy, o = {}) {
      const id = o.id !== undefined ? o.id : 1;
      const x = o.x !== undefined ? o.x : 100;
      const y = o.y !== undefined ? o.y : Math.round(page.viewportSize().height * 0.83);
      if (!fingers.has(id)) {
        await touch.start(id, x, y);
        fingers.get(id).ox = x;
        fingers.get(id).oy = y;
      }
      const f = fingers.get(id);
      await touch.move(id, (f.ox !== undefined ? f.ox : x) + dx * 0.5, (f.oy !== undefined ? f.oy : y) + dy * 0.5);
      await touch.move(id, (f.ox !== undefined ? f.ox : x) + dx, (f.oy !== undefined ? f.oy : y) + dy);
    },
    /** release(id = 1) — lift a finger */
    release(id = 1) {
      return touch.end(id);
    },
    /**
     * box(selector) → {x, y, w, h, cx, cy} (css px) of the first VISIBLE element that matches, or
     * null. The 今 controls keep one button set per context in the DOM, so e.g.
     * '.mg-tb[data-id="enterExit"]' finds the one on screen now.
     */
    box(selector) {
      return page.evaluate((sel) => {
        // a control popping in (an opacity animation from 0, e.g. 120 ms) counts as shown: while
        // room.advance() simulates, the page's animation timeline stands still, so it would read
        // as opacity 0 for a moment a player never notices. A fade-out (to 0) does not count.
        const poppingIn = (n) => {
          for (let e = n; e && e.nodeType === 1; e = e.parentElement) {
            for (const a of e.getAnimations ? e.getAnimations() : []) {
              if (a.playState === 'finished' || !a.effect || !a.effect.getKeyframes) continue;
              const k = a.effect.getKeyframes();
              const last = k.length ? k[k.length - 1].opacity : undefined;
              if (last !== undefined && Number(last) > 0) return true;
            }
          }
          return false;
        };
        for (const n of document.querySelectorAll(sel)) {
          const r = n.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          if (n.checkVisibility && !n.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
            if (!n.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true }) || !poppingIn(n)) continue;
          }
          if (r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) continue;
          return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
        }
        return null;
      }, selector);
    },
    /** nowBtn(id) → selector of a 今 control button (touch.js data-id: attack, jump, enterExit, throttle …) */
    nowBtn(id) {
      return '.mg-tb[data-id="' + id + '"]';
    },
    /** tapEl(selector, {ms, id}) — taps the centre of an element; throws when it is not shown */
    async tapEl(selector, o = {}) {
      const b = await room.box(selector);
      if (!b) throw new Error('tapEl: ' + selector + ' not visible');
      await room.tap(b.cx, b.cy, o);
      return b;
    },
    /**
     * pressEl(selector, {id = 80}) — puts a finger on an element and KEEPS it down (a held
     * button: throttle, aim, a hold gesture …); lift it with room.release(id). Returns the box.
     */
    async pressEl(selector, o = {}) {
      const b = await room.box(selector);
      if (!b) throw new Error('pressEl: ' + selector + ' not visible');
      await touch.start(o.id !== undefined ? o.id : 80, b.cx, b.cy);
      return b;
    },

    /**
     * project({x, y, z}) → {x, y, behind} css px of a world point on screen now.
     */
    project(pt) {
      return room.evalG((G, q) => {
        const v = G.camera.position.clone().set(q.x, q.y, q.z).project(G.camera);
        return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight, behind: v.z > 1 };
      }, pt);
    },
    /**
     * aimAt({x, y, z}, {from: [x, y], id, tol, iters}) — look drags (a finger on the right half,
     * default from 300, 300) until the world point sits under the screen centre (the crosshair).
     * Measures how far the view moves per dragged px on the first drag, then corrects. Returns
     * the remaining offset in px {dx, dy}.
     */
    async aimAt(pt, o = {}) {
      const id = o.id !== undefined ? o.id : 95;
      const [fx, fy] = o.from || [300, 300];
      const cx = page.viewportSize().width / 2;
      const cy = page.viewportSize().height / 2;
      let gx = 0;
      let gy = 0;
      let off = null;
      for (let i = 0; i < (o.iters || 6); i++) {
        const a = await room.project(pt);
        off = { dx: +(a.x - cx).toFixed(1), dy: +(a.y - cy).toFixed(1) };
        if (Math.hypot(off.dx, off.dy) <= (o.tol || 4)) break;
        const clamp = (v) => Math.max(-80, Math.min(80, v));
        const dx = gx ? clamp(-off.dx / gx) : -Math.sign(off.dx) * Math.min(Math.abs(off.dx), 20);
        const dy = gy ? clamp(-off.dy / gy) : -Math.sign(off.dy) * Math.min(Math.abs(off.dy), 20);
        await room.drag(id, fx, fy, dx, dy, { steps: 4 });
        await room.advance(0.1);
        const b = await room.project(pt);
        if (Math.abs(dx) > 2 && Math.abs(b.x - a.x) > 0.5) gx = (b.x - a.x) / dx;
        if (Math.abs(dy) > 2 && Math.abs(b.y - a.y) > 0.5) gy = (b.y - a.y) / dy;
      }
      return off;
    },

    /** skinEl(id) → selector of a skin element made with an `id` (components set data-ut) */
    skinEl(id) {
      return '[data-ut="' + id + '"]';
    },
    /**
     * recordPresses() — from now on every G.input button press (the frame it goes down) is
     * recorded; presses() → the names since the last call (and clears them). Shows that a
     * control really reached the game, whatever the game then did with it.
     */
    recordPresses() {
      return room.evalG((G) => {
        const I = G.input;
        if (I.__utRec) {
          I.__utRec.length = 0;
          return true;
        }
        const names = ['jump', 'sprint', 'crouch', 'attack', 'aim', 'interact', 'enterExit', 'reload', 'weaponNext', 'weaponPrev', 'weaponWheel', 'handbrake', 'horn', 'lights', 'radio', 'camera', 'phone', 'map', 'pause', 'emote', 'gadget', 'special1', 'special2'];
        const rec = [];
        I.__utRec = rec;
        const poll = I.poll;
        I.poll = function (dt) {
          const r = poll.call(this, dt);
          for (const n of names) if (this.btn(n).pressed) rec.push(n);
          return r;
        };
        return true;
      });
    },
    presses() {
      return room.evalG((G) => (G.input.__utRec ? G.input.__utRec.splice(0) : []));
    },
    /**
     * fed() → what reaches G.input right now: {held: buttons with a finger on them (any UI),
     * move: G.input.move, skinAxes / skinHeld: what the concept skin's input proxy holds}
     */
    fed() {
      return room.evalG((G) => {
        const I = G.input;
        const names = ['jump', 'sprint', 'crouch', 'attack', 'aim', 'interact', 'enterExit', 'reload', 'handbrake', 'horn', 'special1', 'special2'];
        const held = names.filter((n) => I.btn(n)._touch > 0);
        const ctx = G.uitest.skins && G.uitest.skins.ctx;
        const axes = {};
        if (ctx) for (const a of ['throttle', 'brake', 'steer', 'lift', 'yaw', 'pitch', 'roll']) if (ctx.input.getAxis(a)) axes[a] = ctx.input.getAxis(a);
        return { held, move: I.move ? { x: +(I.move.x || 0).toFixed(3), y: +(I.move.y || 0).toFixed(3) } : null, skinAxes: axes, skinHeld: ctx ? ctx.input._held : [] };
      });
    },

    // ---- the room ----
    /** setSkin(id) through the top bar, like a user ('now' | 'A' … 'D') */
    async setSkin(id) {
      await room.tapEl('[data-uitest="skin-' + id + '"]');
      await room.advance(0.1);
      return room.evalG((G) => G.uitest.skin);
    },
    /** goto(placeId) through the 場所 list (start car gun fight shop water heli gadget night) */
    async goto(id) {
      await room.tapEl('[data-uitest="places"]');
      await room.tapEl('[data-uitest="place-' + id + '"]');
      await room.advance(0.6);
      return room.pos();
    },
    /** reset() through the top bar */
    async reset() {
      await room.tapEl('[data-uitest="reset"]');
      await room.advance(0.6);
    },
    /** night() — taps 夜 / 昼; returns whether it is night now */
    async night() {
      await room.tapEl('[data-uitest="night"]');
      await room.advance(0.2);
      return room.evalG((G) => G.uitest.night);
    },
    /** help() → the ？ lines of the current UI (opens and closes the panel) */
    async help() {
      await room.tapEl('[data-uitest="help"]');
      const lines = await page.evaluate(() => Array.from(document.querySelectorAll('[data-uitest="drop-help"] .ln')).map((n) => n.textContent));
      await room.tapEl('[data-uitest="help"]');
      return lines;
    },
    pos() {
      return room.evalG((G) => ({ x: +G.player.pos.x.toFixed(2), y: +G.player.pos.y.toFixed(2), z: +G.player.pos.z.toFixed(2), yaw: +G.player.yaw.toFixed(3) }));
    },
    /**
     * state() → a compact summary: {skin, context, playerState, inVehicle, swimming, aiming,
     * vehicle {id, kmh, speed, stopped, canBail, altitude, lights}, weapon {id, kind, clip, reserve,
     * needsReload, usable}, near {enterExit, interact, kind, npc (m to the nearest person)}, lock,
     * gadget, money, health, night, held (buttons the skin holds), touchShown, pos}
     */
    state() {
      return room.evalG((G) => {
        const s = G.uitest.state();
        const ctx = G.uitest.skins && G.uitest.skins.ctx;
        return {
          skin: G.uitest.skin,
          context: s.context,
          playerState: s.player.state,
          inVehicle: s.player.inVehicle,
          swimming: s.player.swimming,
          aiming: s.player.aiming,
          vehicle: s.vehicle ? { id: s.vehicle.id, kmh: s.vehicle.kmh, speed: +s.vehicle.speed.toFixed(2), stopped: s.vehicle.stopped, canBail: s.vehicle.canBail, altitude: +s.vehicle.altitude.toFixed(1), lights: s.vehicle.lights } : null,
          weapon: { id: s.weapon.id, kind: s.weapon.kind, clip: s.weapon.clip, reserve: s.weapon.reserve, needsReload: s.weapon.needsReload, usable: s.weapon.usable },
          near: { enterExit: s.near.enterExit.visible ? s.near.enterExit.label : '', interact: s.near.interact.visible ? s.near.interact.label : '', kind: s.near.kind, npc: s.near.npc ? +s.near.npcDist.toFixed(1) : null },
          lock: s.combat.lock ? s.combat.lock.name || s.combat.lock.type || true : null,
          gadget: s.gadget.id,
          money: s.money,
          health: s.player.health,
          night: s.night,
          held: ctx ? ctx.input._held : [],
          touchShown: s.touchShown,
          pos: { x: +G.player.pos.x.toFixed(2), y: +G.player.pos.y.toFixed(2), z: +G.player.pos.z.toFixed(2) },
        };
      });
    },
    /** props() → what the stations hold (G.uitest.props()) */
    props() {
      return room.evalG((G) => G.uitest.props());
    },
    /** where(name) → {x, y, z} of a station piece (G.uitest.where: car bicycle boat heli pistol rifle bat vending stand pad npc0..2 target0..2 or a 場所 id) */
    where(name) {
      return room.evalG((G, n) => G.uitest.where(n), name);
    },
    /**
     * walkTo(target, {stop = 1.5, max = 60, step = 0.2, r = 50, id = 1, until(info)}) — walks there
     * with the CURRENT UI's stick (a left-thumb drag from room.stick's default spot, re-aimed every `step` s of
     * game time relative to the camera). target = a where() name or {x, z}. Stops within `stop` m,
     * or when until(info) is true; info = {d, enterExit, interact, context, swimming} (labels shown
     * now, '' when none). Lifts the finger and returns the last info.
     */
    async walkTo(target, o = {}) {
      const R = o.r || 50;
      let last = null;
      for (let i = 0; i < (o.max || 60); i++) {
        last = await room.evalG((G, t) => {
          const w = typeof t === 'string' ? G.uitest.where(t) : t;
          const p = G.player.pos;
          const m = G.camera.matrixWorld.elements;
          const camB = Math.atan2(-m[8], -m[10]);
          const dx = w.x - p.x;
          const dz = w.z - p.z;
          let a = Math.atan2(dx, dz) - camB;
          while (a > Math.PI) a -= 2 * Math.PI;
          while (a < -Math.PI) a += 2 * Math.PI;
          const s = G.uitest.state();
          return { d: +Math.hypot(dx, dz).toFixed(2), a, enterExit: s.near.enterExit.visible ? s.near.enterExit.label : '', interact: s.near.interact.visible ? s.near.interact.label : '', context: s.context, swimming: s.player.swimming };
        }, target);
        if (last.d < (o.stop || 1.5) || (o.until && o.until(last))) break;
        await room.stick(-Math.sin(last.a) * R, -Math.cos(last.a) * R, { id: o.id });
        await room.advance(o.step || 0.2);
      }
      await room.release(o.id !== undefined ? o.id : 1);
      await room.advance(0.3);
      delete last.a;
      return last;
    },
    /** face(target) — turns the player (and the camera behind them) towards a where() name or {x, z} */
    async face(target) {
      await room.evalG((G, t) => {
        const w = typeof t === 'string' ? G.uitest.where(t) : t;
        const p = G.player;
        p.teleport(p.pos.x, NaN, p.pos.z, Math.atan2(w.x - p.pos.x, w.z - p.pos.z));
        if (G.cameraRig && G.cameraRig.snap) G.cameraRig.snap();
      }, target);
      await room.advance(0.2);
    },
    /** teleport(placeId) without the UI (G.uitest.goto) */
    async teleport(id) {
      await room.evalG((G, i) => G.uitest.goto(i), id);
      await room.advance(0.6);
      return room.pos();
    },
    /** cam(px, py, pz, tx, ty, tz) / camRelease() — debug camera for overview shots */
    cam(...a) {
      return room.evalG((G, v) => G.debug.cam(...v), a);
    },
    camRelease() {
      return room.evalG((G) => G.debug.camRelease());
    },
    /** shot(name) → path: renders a frame and screenshots the viewport */
    shot(name) {
      return h.shot(name);
    },
    /** errors() → G.debug.errors + console errors so far */
    async errors() {
      const e = await h.errors();
      return e.concat(game.problems.map((p) => ({ msg: p.text, stack: p.stack, system: p.type })));
    },
    async close() {
      await touch.endAll().catch(() => {});
      await game.close();
    },
  };
  if (opts.skin && opts.skin !== 'now') await room.evalG((G, id) => G.uitest.setSkin(id), opts.skin);
  return room;
}

// ------------------------------------------------------------------------------------------------
// CLI
// ------------------------------------------------------------------------------------------------

async function main() {
  const { flags, rest } = parseArgs(process.argv.slice(2), ['no-build', 'live', 'debug']);
  const script = rest[0];
  if (!script) {
    console.log('usage: node tools/uitest/run.mjs <script.mjs> [--out file.html] [--no-build] [--size 390x844] [--live] [--skin A] [--shots dir] [--debug]');
    process.exit(2);
  }
  const [w, hgt] = String(flags.size || '390x844').split('x').map(Number);
  let file = flags.out ? path.resolve(flags.out) : path.join(os.tmpdir(), 'mugen-uitest-' + process.pid + '.html');
  if (!flags['no-build']) file = buildRoom({ out: file, debug: !!flags.debug });
  else if (!fs.existsSync(file)) throw new Error('--no-build: ' + file + ' does not exist');
  const mod = await import(pathToFileURL(path.resolve(script)).href);
  const fn = mod.default;
  if (typeof fn !== 'function') throw new Error(script + ': export default async function (room) {…}');
  const t0 = Date.now();
  const room = await openRoom({ file, width: w, height: hgt, live: !!flags.live, skin: flags.skin, shots: flags.shots });
  console.log('room ready in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s (' + w + 'x' + hgt + (flags.live ? ', live' : ', test mode') + ')');
  let code = 0;
  try {
    const r = await fn(room);
    if (r !== undefined) console.log(typeof r === 'string' ? r : JSON.stringify(r, null, 1));
    const errs = await room.errors();
    if (errs.length) {
      console.log('errors: ' + errs.length);
      for (const e of errs.slice(0, 8)) console.log('  ' + (e.system || '') + ': ' + String(e.msg).slice(0, 240));
    }
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    code = 1;
  } finally {
    await room.close();
  }
  process.exit(code);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
  });
}
