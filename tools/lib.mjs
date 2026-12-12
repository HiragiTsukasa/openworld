// MUGEN CITY — shared helpers for tools/smoke.mjs and tools/shot.mjs.
//
// Headless Chromium (Playwright, preinstalled globally) with software WebGL: rendering is slow
// (1–5 fps), so nothing here waits for frames — the simulation is driven through
// G.debug.advance() / G.debug.settle() and screenshots are taken after an explicit render.

import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire('/opt/node-tools/node_modules/');
const { chromium } = require('playwright');

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DIST = path.join(ROOT, 'dist');
export const SHOTS = path.join(ROOT, 'shots');

/**
 * parseArgs(argv, booleans?) → {flags: {name: value|true}, rest: [positional]}.
 * `--name value`, `--name=value` and bare `--flag` are supported; names listed in `booleans`
 * never take a value (`--ordered a b` keeps `a` positional).
 */
export function parseArgs(argv, booleans) {
  const flags = {};
  const rest = [];
  const bool = new Set(booleans || []);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) flags[a.slice(2, eq)] = a.slice(eq + 1);
      else if (bool.has(a.slice(2))) flags[a.slice(2)] = true;
      else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) flags[a.slice(2)] = argv[++i];
      else flags[a.slice(2)] = true;
    } else rest.push(a);
  }
  return { flags, rest };
}

/**
 * gameUrl({file='dev.html', params}) → file:// URL of a built page with query parameters.
 */
export function gameUrl({ file = 'dev.html', params = {} } = {}) {
  const p = path.isAbsolute(file) ? file : path.join(DIST, file);
  if (!fs.existsSync(p)) throw new Error('missing ' + p + ' — run `npm run build` first');
  const url = pathToFileURL(p);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== false) url.searchParams.set(k, String(v));
  }
  return url.href;
}

/**
 * openGame(opts) → {browser, context, page, problems, url, close()}.
 * opts: {file, params, width=390, height=844, touch=true, dpr=1, readyTimeout=180000, wait=true,
 *        args: extra Chromium flags (e.g. ['--js-flags=--expose-gc'])}
 * `problems` collects console errors and uncaught page errors: [{type, text, stack}].
 */
export async function openGame(opts = {}) {
  const width = Number(opts.width) || 390;
  const height = Number(opts.height) || 844;
  const touch = opts.touch !== false;
  const browser = await chromium.launch(opts.args ? { args: opts.args } : undefined);
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: Number(opts.dpr) || 1,
    hasTouch: touch,
    isMobile: touch,
    locale: 'ja-JP',
  });
  const page = await context.newPage();
  const problems = [];
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const loc = msg.location();
    problems.push({
      type: 'console.error',
      text: msg.text(),
      stack: loc && loc.url ? path.basename(loc.url.split('?')[0]) + ':' + loc.lineNumber + ':' + loc.columnNumber : '',
    });
  });
  page.on('pageerror', (err) => {
    problems.push({ type: 'pageerror', text: String(err && err.message ? err.message : err), stack: err && err.stack ? err.stack : '' });
  });
  page.on('crash', () => problems.push({ type: 'crash', text: 'page crashed', stack: '' }));
  const url = gameUrl({ file: opts.file, params: opts.params });
  const game = {
    browser,
    context,
    page,
    problems,
    url,
    async close() {
      await browser.close().catch(() => {});
    },
  };
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  if (opts.wait !== false) await waitReady(page, opts.readyTimeout || 180000);
  return game;
}

/**
 * waitReady(page, timeoutMs=180000) — resolves when `window.__game.ready` is true; rejects with
 * the boot error when the fatal screen was shown.
 */
export async function waitReady(page, timeoutMs = 180000) {
  const t0 = Date.now();
  for (;;) {
    const state = await page.evaluate(() => ({
      ready: !!(window.__game && window.__game.ready),
      bootError: window.__bootError || null,
    }));
    if (state.bootError) throw new Error('boot failed: ' + state.bootError);
    if (state.ready) return;
    if (Date.now() - t0 > timeoutMs) throw new Error('timeout: __game.ready not set after ' + Math.round(timeoutMs / 1000) + ' s');
    await new Promise((r) => setTimeout(r, 250));
  }
}

/**
 * makeHelpers(page, {shotDir}) → h, the helper object passed to smoke scenarios and shot scripts:
 *
 *   h.evalG(fnOrString, arg?)  run code in the page with G: a function `(G, arg) => value`
 *                              (serialized — no closures) or a JS string (expression or
 *                              statements, may be async / use `return`). Returns plain data.
 *   h.advance(sec, opts?)      G.debug.advance — simulate without the wall clock
 *   h.settle(maxMs?)           G.debug.settle — flush generation jobs; returns pending count
 *   h.assert(cond, msg)        throws when cond is falsy
 *   h.assertNear(a, b, eps, msg)
 *   h.shot(name)               render + screenshot → shots/<name>.png (or an absolute path)
 *   h.stats()                  G.debug.stats()
 *   h.errors()                 current G.debug.errors
 *   h.simulate(state)          G.input.simulate(state)
 *   h.reset(opts?)             neutral state (no simulated input / debug camera / showcase /
 *                              panel, unpaused, time scale 1, G.debug.resetState()) — the smoke
 *                              harness calls it after every scenario. `{full: true, seed}` is
 *                              the standard reset the harness runs BEFORE every scenario (see
 *                              STANDARD_RESET below): phone / menus closed, mission / activity /
 *                              world event / gadget ended, wanted level cleared, owned gadgets
 *                              and cash / bank back to their boot values (the inventory is reset
 *                              by debug:resetState), player on foot and healthy, non-persistent
 *                              vehicles removed, boot flags (traffic / npc / animal density +
 *                              ambient, vehicle holds …), boot time (hour; the day counter keeps running) /
 *                              weather / quality restored, player at home + settled, then
 *                              `G.debug.seedRandom(seed)`. Returns `{ok, steps: [failed step]}`.
 *   h.snapshotBoot()           records the boot values the full reset restores (the harness
 *                              calls it once after the base checks)
 *   h.wait(ms)                 real-time wait (avoid unless testing timers)
 *   h.expectProblem(regex)     declare that console errors / G.debug.errors matching `regex`
 *                              are provoked on purpose by this scenario (not failures)
 *   h.log(...args)
 */
/**
 * Boot snapshot (runs in the page): primitive flags of the systems that scenarios commonly switch
 * (densities, ambient spawning, vehicle holds, mission result screens …) plus clock, weather and
 * quality. Only public, documented fields are read; missing systems are skipped.
 */
const SNAPSHOT_BOOT = (G) => {
  const flags = {};
  const read = (sys, keys) => {
    const s = G[sys];
    if (!s) return;
    for (const k of keys) {
      try {
        const v = s[k];
        if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') flags[sys + '.' + k] = v;
      } catch (_) {
        /* getter threw */
      }
    }
  };
  read('traffic', ['density', 'ambient']);
  read('npcs', ['density', 'ambient']);
  read('animals', ['density', 'ambient', 'sharksEnabled']);
  read('vehicles', ['holdOutsidePhysics', 'runOverPlayer', 'maxVehicles']);
  read('police', ['ignorePlayer']);
  read('weather', ['auto']);
  read('missions', ['results']);
  read('chunks', ['viewScale']);
  const snap = {
    flags,
    hour: G.time.hour,
    dayLengthSec: G.time.dayLengthSec,
    weather: (G.weather && (G.weather.target || G.weather.current)) || 'clear',
    quality: G.quality ? G.quality.level : null,
    // player belongings a scenario may change for good (shop purchases, rewards, cheats)
    money: G.economy && Number.isFinite(G.economy.money) ? G.economy.money : null,
    bank: G.economy && Number.isFinite(G.economy.bank) ? G.economy.bank : null,
    gadgets: G.gadgets && G.gadgets.owned ? Array.from(G.gadgets.owned) : null,
  };
  window.__smokeBoot = snap;
  return snap;
};

/**
 * Standard reset (runs in the page). Every step is guarded on its own: a missing system or a
 * throwing call never stops the others (failed step names are returned in `steps`).
 * a = {full, seed, home}
 */
const STANDARD_RESET = (G, a) => {
  const failed = [];
  const step = (name, fn) => {
    try {
      fn();
    } catch (err) {
      failed.push(name + ': ' + (err && err.message ? err.message : err));
    }
  };
  // ---- light (after every scenario) --------------------------------------------------------------
  step('input', () => G.input.simulate(null));
  step('cam', () => G.debug.camRelease());
  step('showcase', () => G.debug.showcase(null));
  step('panel', () => {
    for (let i = 0; i < 4 && G.ui && G.ui.panelOpen; i++) G.ui.closePanel();
  });
  step('pause', () => {
    if (G.time.paused) G.setPaused(false);
  });
  step('scale', () => {
    if (G.time.resetScale) G.time.resetScale();
    else G.time.scale = 1;
  });
  step('resetState', () => {
    if (G.debug.resetState) G.debug.resetState();
  });
  if (!a || !a.full) return { ok: failed.length === 0, steps: failed };
  // ---- full (before every scenario) --------------------------------------------------------------
  const boot = window.__smokeBoot || null;
  step('phone', () => {
    if (G.phone && G.phone.isOpen && G.phone.close) G.phone.close();
  });
  step('minimap', () => {
    if (G.minimap && G.minimap.isOpen && G.minimap.close && (typeof G.minimap.isOpen === 'function' ? G.minimap.isOpen() : G.minimap.isOpen)) G.minimap.close();
  });
  step('menus', () => {
    if (G.menus && G.menus.pauseShown && G.menus.closePause) G.menus.closePause();
  });
  step('panel2', () => {
    for (let i = 0; i < 4 && G.ui && G.ui.panelOpen; i++) G.ui.closePanel();
  });
  step('mission', () => {
    if (G.missions && (G.missions.active || G.missions.work) && G.missions.abort) G.missions.abort();
  });
  step('activity', () => {
    if (G.activities && G.activities.active && G.activities.stop) G.activities.stop({ quiet: true });
  });
  step('worldEvents', () => {
    if (G.worldEvents && G.worldEvents.stopAll) G.worldEvents.stopAll();
  });
  step('gadget', () => {
    if (G.gadgets && G.gadgets.current && G.gadgets.unequip) G.gadgets.unequip();
  });
  step('chaos', () => {
    if (G.sandbox && G.sandbox.chaos && G.sandbox.chaos.stop) G.sandbox.chaos.stop();
  });
  // belongings: the inventory goes back to the starting loadout through debug:resetState (above); the owned
  // gadgets (a grapple bought in one scenario stayed owned in all later ones) and the cash / bank balance are
  // restored to their boot values here
  step('gadgets', () => {
    const g = G.gadgets;
    if (!boot || !boot.gadgets || !g || !g.owned) return;
    for (const id of Array.from(g.owned)) if (boot.gadgets.indexOf(id) < 0 && g.lock) g.lock(id);
    for (const id of boot.gadgets) if (!g.owned.has(id) && g.unlock) g.unlock(id, { silent: true });
  });
  step('money', () => {
    const E = G.economy;
    if (!boot || !E) return;
    if (Number.isFinite(boot.money) && E.money !== boot.money && E.set) E.set(boot.money, 'debug');
    if (Number.isFinite(boot.bank) && E.bank !== boot.bank) E.bank = boot.bank;
  });
  step('wanted', () => {
    if (G.police && G.police.clear) G.police.clear();
  });
  const P = G.player;
  step('player', () => {
    if (!P) return;
    if (P.vehicle && P.exitVehicle) P.exitVehicle({ instant: true });
    const st = P.state;
    if (P.alive === false || st === 'dead' || st === 'busted' || st === 'ragdoll') {
      if (P.respawn) P.respawn(G.world && G.world.spawnPoint ? { x: G.world.spawnPoint.x, y: NaN, z: G.world.spawnPoint.z } : null);
    } else if (st !== 'foot' && st !== 'swim' && P.setState) P.setState('foot');
    if (P.setInvincible) P.setInvincible(false);
    if (P.setScale && P.scale !== 1) P.setScale(1);
    if (P.abilities && P.setAbility) for (const k of Object.keys(P.abilities)) if (P.abilities[k]) P.setAbility(k, false);
    if (P.heal && P.maxHealth) P.heal(P.maxHealth);
  });
  step('vehicles', () => {
    const V = G.vehicles;
    if (!V || !V.list || !V.despawn) return;
    const list = V.list.slice();
    for (const v of list) if (v && !v.persistent && v !== V.playerVehicle) V.despawn(v);
  });
  if (boot) {
    // each flag on its own (one failing flag never skips the others); a documented setter wins over
    // a plain assignment: some flags are getter-only (police.ignorePlayer — a plain assignment is
    // silently dropped, so a scenario that ended with the police looking away left every later
    // scenario's crimes ignored)
    for (const key of Object.keys(boot.flags)) {
      step('flag ' + key, () => {
        const dot = key.indexOf('.');
        const sys = G[key.slice(0, dot)];
        const k = key.slice(dot + 1);
        if (!sys) return;
        const v = boot.flags[key];
        if (sys[k] === v) return;
        const setter = 'set' + k.charAt(0).toUpperCase() + k.slice(1);
        if (typeof sys[setter] === 'function') sys[setter](v);
        else sys[k] = v;
        if (sys[k] !== v) throw new Error('not restored (' + sys[k] + ' != ' + v + ')');
      });
    }
    step('quality', () => {
      if (boot.quality && G.quality && G.quality.level !== boot.quality) G.debug.setQuality(boot.quality);
    });
    step('time', () => {
      // (the day counter is NOT rolled back: economy interest, stock ticks, job cooldowns and shop
      // stamps treat `day * 24 + hour` as a monotonic clock)
      G.debug.setTime(boot.hour);
      if (Number.isFinite(boot.dayLengthSec)) G.time.dayLengthSec = boot.dayLengthSec;
    });
    step('weather', () => G.debug.setWeather(boot.weather));
  }
  if (a.home !== false) {
    step('home', () => {
      const sp = G.world && G.world.spawnPoint;
      if (!sp) return;
      G.debug.teleport(sp.x, sp.z);
      if (P && P.teleport) P.teleport(sp.x, NaN, sp.z, Number.isFinite(sp.yaw) ? sp.yaw : 0);
      if (G.cameraRig && G.cameraRig.snap) G.cameraRig.snap();
      G.debug.settle(20000);
      G.debug.advance(0.25, { render: false });
    });
  }
  step('seed', () => {
    if (a.seed !== null && a.seed !== undefined) G.debug.seedRandom(a.seed);
  });
  return { ok: failed.length === 0, steps: failed };
};

/** seedFor(name) → stable 31-bit seed of a scenario name (FNV-1a) */
export function seedFor(name) {
  let x = 0x811c9dc5;
  const s = String(name);
  for (let i = 0; i < s.length; i++) {
    x ^= s.charCodeAt(i);
    x = Math.imul(x, 0x01000193) >>> 0;
  }
  return x & 0x7fffffff;
}

export function makeHelpers(page, { shotDir = SHOTS } = {}) {
  const expected = [];
  const h = {
    page,
    expectProblem(pattern) {
      expected.push(pattern instanceof RegExp ? pattern : new RegExp(String(pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    },
    isExpected(problem) {
      const text = String(problem.text || problem.msg || '') + '\n' + String(problem.stack || '');
      return expected.some((re) => re.test(text));
    },
    /** internal (smoke harness): forget expected problems in the page and reset the list */
    async resetExpected() {
      if (expected.length === 0) return;
      const sources = expected.map((re) => [re.source, re.flags]);
      expected.length = 0;
      await h
        .evalG((G, list) => {
          const res = list.map((s) => new RegExp(s[0], s[1]));
          G.debug.clearErrors((e) => res.some((re) => re.test(e.msg + '\n' + e.stack)));
        }, sources)
        .catch(() => {});
    },
    async evalG(code, arg) {
      if (typeof code === 'function') {
        return page.evaluate(
          async ({ src, arg }) => {
            const fn = (0, eval)('(' + src + ')');
            return await fn(window.__game, arg);
          },
          { src: code.toString(), arg }
        );
      }
      return page.evaluate(
        async ({ src, arg }) => {
          const G = window.__game;
          const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
          let fn;
          try {
            fn = new AsyncFunction('G', 'arg', 'return (' + src + '\n);');
          } catch (_) {
            fn = new AsyncFunction('G', 'arg', src);
          }
          return await fn(G, arg);
        },
        { src: String(code), arg }
      );
    },
    advance(seconds, opts) {
      return h.evalG((G, a) => G.debug.advance(a.seconds, a.opts), { seconds, opts: opts || null });
    },
    settle(maxMs) {
      return h.evalG((G, ms) => G.debug.settle(ms || undefined), maxMs || 0);
    },
    assert(cond, msg) {
      if (!cond) throw new Error('assertion failed: ' + (msg || '(no message)'));
    },
    assertNear(a, b, eps, msg) {
      if (!(Math.abs(a - b) <= eps)) throw new Error('assertion failed: ' + (msg || 'values differ') + ' (' + a + ' vs ' + b + ', eps ' + eps + ')');
    },
    async shot(name) {
      let file = String(name);
      if (!path.isAbsolute(file)) file = path.join(shotDir, file);
      if (!/\.png$/i.test(file)) file += '.png';
      fs.mkdirSync(path.dirname(file), { recursive: true });
      await h.evalG((G) => G.debug.render());
      await page.screenshot({ path: file });
      return file;
    },
    stats() {
      return h.evalG((G) => G.debug.stats());
    },
    errors() {
      return h.evalG((G) => G.debug.errors.map((e) => ({ msg: e.msg, stack: e.stack, system: e.system, t: e.t, count: e.count })));
    },
    simulate(state) {
      return h.evalG((G, s) => G.input.simulate(s), state || null);
    },
    /** back to a neutral state (light) or the standard pre-scenario state ({full: true, seed}) */
    reset(opts) {
      const o = opts || {};
      return h.evalG(STANDARD_RESET, { full: !!o.full, seed: o.seed === undefined ? null : o.seed, home: o.home !== false });
    },
    /** records the boot values that reset({full: true}) restores */
    snapshotBoot() {
      return h.evalG(SNAPSHOT_BOOT);
    },
    wait(ms) {
      return new Promise((r) => setTimeout(r, ms));
    },
    log(...args) {
      console.log('   ', ...args);
    },
  };
  return h;
}

/** formatProblem(p) → printable multi-line string for a console error / page error / game error. */
export function formatProblem(p) {
  const head = '[' + (p.type || p.system || 'error') + '] ' + (p.text || p.msg || '');
  const stack = p.stack ? '\n' + String(p.stack).split('\n').slice(0, 12).map((l) => '      ' + l).join('\n') : '';
  return head + stack + (p.count > 1 ? '\n      (x' + p.count + ')' : '');
}

/** withTimeout(promise, ms, label) → rejects when the promise takes longer than ms. */
export function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout after ' + Math.round(ms / 1000) + ' s: ' + label)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
