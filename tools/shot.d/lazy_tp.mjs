// MUGEN CITY — cold jumps in the REAL game (no ?test: lazy texture sets, fades, job budgets).
//
//   node tools/shot.d/lazy_tp.mjs [--q medium] [--throttle 4] [--dpr 3] [--out /abs/dir]
//                                 [--file /abs/index.html] [--only neon,beach] [--early]
//
// Standalone (not a tools/shot.mjs --script: that one always loads ?test=1, where textures are
// eager and fades are instant). Loads the release build as a phone (390x844, touch), dismisses
// the title and lets the game loop run by itself. Then, per destination:
//   1. G.player.teleport(x, NaN, z)            → no set within the arrival radius may be missing
//                                                 when the call returns (G.textures.wanted)
//   2. the frame loop                           → G.textures.visiblePending() === 0 within 1.5 s
//   3. G.player.teleport(..., {fade: true})     → visiblePending() === 0 when the fade opens
// and at the end: fast travel through the map UI (ファストトラベル on a safehouse) and a death →
// hospital respawn, both with visiblePending() === 0 when the screen fades in.
// Screenshots (<out>/lazy_<name>_{t0,fade,ft,respawn}.png) are for looking at: flat single-colour
// facades or floors near the camera = failure. Prints one line per check and PASS / FAIL; exit 1
// on FAIL.

import fs from 'node:fs';
import path from 'node:path';
import { DIST, SHOTS, parseArgs, openGame } from '../lib.mjs';

const { flags } = parseArgs(process.argv.slice(2));
const q = typeof flags.q === 'string' ? flags.q : 'medium';
const throttle = Number(flags.throttle) || 4;
const out = typeof flags.out === 'string' ? flags.out : path.join(SHOTS, 'lazy');
const file = typeof flags.file === 'string' ? flags.file : path.join(DIST, 'index.html');
const only = typeof flags.only === 'string' ? flags.only.split(',') : null;
fs.mkdirSync(out, { recursive: true });

const DESTS = [
  ['mountain', -720, -2910, 13],
  ['neon', 1056.43, 141.82, 22],
  ['oldtown', -779.34, -543.93, 13],
  ['beach', -509.41, 2410.11, 13],
].filter((d) => !only || only.includes(d[0]));

const T0 = Date.now();
const log = (...a) => console.log('[' + ((Date.now() - T0) / 1000).toFixed(0) + 's]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(ok, msg) {
  if (!ok) failed++;
  log((ok ? 'ok    ' : 'FAIL  ') + msg);
}

const game = await openGame({ file, params: { q, touch: 1 }, dpr: Number(flags.dpr) || 3, wait: false, args: ['--enable-precise-memory-info'] });
const { page, context } = game;
const shot = (name) => page.screenshot({ path: path.join(out, 'lazy_' + name + '.png'), timeout: 180000 }).catch((e) => log('screenshot failed: ' + String(e && e.message).slice(0, 80)));
try {
  if (throttle > 1) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  }
  // (the page was loaded unthrottled up to here: only the jumps are measured)
  for (;;) {
    const s = await page.evaluate(() => ({ ready: !!(window.__game && window.__game.ready), err: window.__bootError || null })).catch(() => null);
    if (s && s.err) throw new Error('boot error: ' + s.err);
    if (s && s.ready) break;
    if (Date.now() - T0 > 10 * 60000) throw new Error('boot timeout');
    await sleep(500);
  }
  const boot = await page.evaluate(() => {
    const G = window.__game;
    try {
      if (G.menus && G.menus.titleShown) G.menus.hideTitle();
    } catch (_) {
      /* no title */
    }
    // what every fade-in sees: the number of sets still showing their placeholder
    window.__fadeIn = [];
    const fade = G.ui.fade;
    G.ui.fade = function (toBlack, seconds) {
      if (!toBlack) window.__fadeIn.push({ pending: G.textures.visiblePending(), generating: G.textures.pending, t: Math.round(performance.now()) });
      return fade.call(this, toBlack, seconds);
    };
    return { lazy: G.textures.lazy, test: !!G.flags.test, q: G.quality.level, touch: G.quality.touch, arrival: G.chunks.arrival };
  });
  log('boot ' + JSON.stringify(boot));
  check(boot.lazy === true && !boot.test, 'real game: lazy texture sets');
  // the far ring and the late jobs drain first (a teleport would flush them and distort the
  // numbers); --early jumps right after the first frame: ground layers of the terrain are still
  // being generated. (Not before it: a jump during the program warm-up of the boot unloads
  // materials that three's compileAsync is still polling — an error the base build has too.)
  for (let i = 0; i < 240; i++) {
    const st = await page.evaluate(() => ({ left: window.__game.jobs.pending + window.__game.chunks.pendingCount, first: !!(window.__game.bootStats && window.__game.bootStats.firstFrame) }));
    if (flags.early ? st.first : st.left === 0) break;
    await sleep(flags.early ? 100 : 500);
  }

  for (const [name, x, z, hour] of DESTS) {
    // 1 + 2: plain teleport
    const r = await page.evaluate(
      async ({ x, z, hour }) => {
        const G = window.__game;
        const T = G.textures;
        G.debug.setTime(hour);
        const gen0 = T.stats().generations;
        const t0 = performance.now();
        G.player.teleport(x, NaN, z);
        const ms = Math.round(performance.now() - t0);
        const wanted = T.wanted(x, z);
        const near = wanted.filter((e) => e.dist <= G.chunks.arrival.radius).map((e) => e.key);
        const o = { ms, made: T.stats().generations - gen0, near, missing: wanted.length, rushing: T.rushing, t: -1, frames: G.time.frame };
        // one frame, then the picture of the arrival
        await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
        o.after2 = T.visiblePending();
        return o;
      },
      { x, z, hour }
    );
    await shot(name + '_t0');
    const settle = await page.evaluate(async () => {
      const G = window.__game;
      const T = G.textures;
      const t0 = performance.now();
      const f0 = G.time.frame;
      while (performance.now() - t0 < 6000) {
        if (T.visiblePending() === 0 && T.pending === 0) return { ms: Math.round(performance.now() - t0), frames: G.time.frame - f0, left: 0 };
        await new Promise((res) => setTimeout(res, 50));
      }
      return { ms: 6000, frames: G.time.frame - f0, left: Math.max(T.visiblePending(), T.pending) };
    });
    log(name + ' teleport ' + JSON.stringify(r) + ' settle ' + JSON.stringify(settle));
    check(r.near.length === 0, name + ': no set within the arrival radius is missing when teleport() returns (' + r.near.join(' ') + ')');
    check(r.after2 === 0 || settle.ms <= 1500, name + ': visiblePending() is 0 within 1.5 s (after 2 frames ' + r.after2 + ', settled after ' + settle.ms + ' ms)');
  }

  // 3: faded teleports, back over the same places in another order (and one more cold place)
  const FADED = [['harbor', 2100, 900, 13]].concat(DESTS.slice(0, 2));
  for (const [name, x, z, hour] of FADED) {
    const r = await page.evaluate(
      async ({ x, z, hour }) => {
        const G = window.__game;
        G.debug.setTime(hour);
        window.__fadeIn.length = 0;
        const t0 = performance.now();
        await G.player.teleport(x, NaN, z, undefined, { fade: true });
        return { ms: Math.round(performance.now() - t0), fadeIn: window.__fadeIn.slice(), faded: G.ui.faded };
      },
      { x, z, hour }
    );
    await shot(name + '_fade');
    log(name + ' faded teleport ' + JSON.stringify(r));
    check(r.fadeIn.length === 1 && r.fadeIn[0].pending === 0, name + ': visiblePending() is 0 when the faded teleport fades in');
  }

  // fast travel through the map UI: from the mountain to the farthest safehouse the player owns
  // (the property system refuses the others with a toast)
  const ft = await page.evaluate(async () => {
    const G = window.__game;
    G.debug.setTime(13);
    G.player.teleport(-720, NaN, -2910);
    await new Promise((res) => setTimeout(res, 1500));
    const p = G.player.pos;
    const props = G.economy && G.economy.properties;
    const mine = (q) => {
      const rec = props && props.forPoi ? props.forPoi(q) : null;
      return !rec || rec.owned;
    };
    const homes = G.world.pois.filter((q) => q.type === 'safehouse' && mine(q)).sort((a, b) => Math.hypot(b.x - p.x, b.z - p.z) - Math.hypot(a.x - p.x, a.z - p.z));
    if (!homes.length) return { error: 'no owned safehouse' };
    window.__fadeIn.length = 0;
    G.minimap.open({ select: homes[0].id });
    await new Promise((res) => setTimeout(res, 600));
    const btn = Array.from(document.querySelectorAll('.mg-mapview .mg-btn.cyan')).find((b) => /ファストトラベル/.test(b.textContent));
    return { poi: homes[0].id, dist: Math.round(Math.hypot(homes[0].x - p.x, homes[0].z - p.z)), button: !!btn, mapReady: G.world.mapImage ? G.world.mapImage.mgReady !== false : null, wanted: G.police ? G.police.level : 0 };
  });
  log('fast travel ' + JSON.stringify(ft));
  check(ft.button, 'the map card of an owned safehouse offers ファストトラベル');
  if (ft.button) {
    await shot('map');
    const gen0 = await page.evaluate(() => window.__game.textures.stats().generations);
    // a real tap on the button (the fade, the teleport and the fade-in follow on their own)
    await page.locator('.mg-mapview .mg-btn.cyan', { hasText: 'ファストトラベル' }).first().tap({ timeout: 60000 });
    let res = null;
    for (let i = 0; i < 120 && !res; i++) {
      await sleep(250);
      res = await page.evaluate(
        (gen0) => (window.__fadeIn.length ? { fadeIn: window.__fadeIn.slice(), panel: window.__game.ui.panelOpen || null, made: window.__game.textures.stats().generations - gen0, pos: [Math.round(window.__game.player.pos.x), Math.round(window.__game.player.pos.z)] } : null),
        gen0
      );
    }
    await shot('ft');
    log('fast travel fade-in ' + JSON.stringify(res));
    check(!!res && res.fadeIn[0].pending === 0, 'fast travel: visiblePending() is 0 when the screen fades in');
  }

  // death → hospital respawn (the down flow fades out, respawns, fades in): in the forest, far
  // from every hospital
  const dead = await page.evaluate(async () => {
    const G = window.__game;
    await new Promise((res) => setTimeout(res, 1500));
    G.player.teleport(-1810.98, NaN, -5104.8);
    await new Promise((res) => setTimeout(res, 1500));
    window.__fadeIn.length = 0;
    try {
      G.player.kill({ type: 'fall' });
    } catch (e) {
      return { error: String(e) };
    }
    return { alive: G.player.alive, state: G.player.state, gen: G.textures.stats().generations };
  });
  log('death ' + JSON.stringify(dead));
  let back = null;
  for (let i = 0; i < 480 && !back; i++) {
    await sleep(250);
    back = await page.evaluate(
      (gen0) => (window.__fadeIn.length && window.__game.player.alive ? { fadeIn: window.__fadeIn.slice(), made: window.__game.textures.stats().generations - gen0, pos: [Math.round(window.__game.player.pos.x), Math.round(window.__game.player.pos.z)] } : null),
      dead.gen || 0
    );
  }
  await shot('respawn');
  log('respawn ' + JSON.stringify(back));
  check(!!back && back.fadeIn[back.fadeIn.length - 1].pending === 0, 'hospital respawn: visiblePending() is 0 when the screen fades in');

  const errs = await page.evaluate(() => window.__game.debug.errors.map((e) => e.system + ': ' + e.msg).slice(0, 5));
  check(errs.length === 0 && game.problems.length === 0, 'no errors (' + errs.concat(game.problems.map((p) => p.text)).join(' | ').slice(0, 300) + ')');
} catch (err) {
  failed++;
  log('ERROR ' + (err && err.stack ? err.stack : err));
} finally {
  await game.close();
}
console.log(failed ? 'FAIL (' + failed + ')' : 'PASS');
process.exit(failed ? 1 : 0);
