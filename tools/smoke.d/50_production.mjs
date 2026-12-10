// Production boot path (no ?test=1): what the test-mode scenarios cannot see.
//
//   dist/index.html, dpr 2, empty storage → title (no save written behind it, even when the page
//   is hidden) → はじめる → loading → real requestAnimationFrame frames → save → reload →
//   つづきから → position and game clock restored · dist/artifact.html inside a sandboxed iframe
//   (no storage, no pointer lock) boots without errors and reports saving as unavailable.
//
// Uses its own browser contexts (the shared test-mode page is left alone).

import fs from 'node:fs';
import path from 'node:path';
import { gameUrl, waitReady, DIST } from '../lib.mjs';

export const timeout = 600;

function watch(page, problems) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push('console.error: ' + msg.text().slice(0, 300));
  });
  page.on('pageerror', (err) => problems.push('pageerror: ' + String(err && err.message ? err.message : err).slice(0, 300)));
}

async function waitFor(page, fn, arg, ms, what) {
  try {
    await page.waitForFunction(fn, arg, { timeout: ms, polling: 100 });
  } catch (_) {
    throw new Error('timeout waiting for ' + what);
  }
}

async function clickButton(page, label) {
  await page.locator('#ui button.mg-btn', { hasText: label }).first().click({ timeout: 30000 });
}

export default async (page, h) => {
  const browser = page.context().browser();

  // ---- index.html: title → new game → realtime frames → save → reload → continue -------------
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, locale: 'ja-JP' });
  const problems = [];
  try {
    const p = await ctx.newPage();
    watch(p, problems);
    await p.goto(gameUrl({ file: 'index.html' }), { waitUntil: 'load', timeout: 120000 });
    await waitReady(p, 240000);
    await waitFor(p, () => window.__game.menus && window.__game.menus.titleShown, null, 60000, 'the title screen');
    // hiding the page behind the title must not create a save
    const behindTitle = await p.evaluate(() => {
      const G = window.__game;
      const before = G.save.hasSave();
      let events = 0;
      const on = () => events++;
      G.events.on('app:hidden', on);
      G.events.on('app:visible', on);
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      const suspended = G.suspended.has('hidden');
      delete document.visibilityState;
      document.dispatchEvent(new Event('visibilitychange'));
      G.events.off('app:hidden', on);
      G.events.off('app:visible', on);
      return { before, after: G.save.hasSave(), suspended, resumed: !G.suspended.has('hidden'), events, available: G.save.available };
    });
    h.log('title: ' + JSON.stringify(behindTitle));
    h.assert(!behindTitle.before && !behindTitle.after, 'no save is written behind the title screen (' + JSON.stringify(behindTitle) + ')');
    h.assert(behindTitle.suspended && behindTitle.resumed && behindTitle.events === 2, 'a hidden page suspends the loop and emits app:hidden / app:visible');
    h.assert(behindTitle.available === true, 'storage is available on a normal page');

    await clickButton(p, 'はじめる');
    await waitFor(p, () => { const G = window.__game; return !G.menus.titleShown && !G.menus.loading && G.input.context === 'foot'; }, null, 240000, 'the game after はじめる');
    const f0 = await p.evaluate(() => window.__game.time.frame);
    // liveness, not frame rate: software WebGL on a loaded machine may render < 2 fps on this
    // full-quality page, so wait for the frames themselves (bounded) instead of a fixed 2.5 s
    await p.waitForTimeout(2500);
    await p.waitForFunction((f0) => window.__game.time.frame - f0 > 5, f0, { timeout: 60000, polling: 250 }).catch(() => {});
    const live = await p.evaluate((f0) => {
      const G = window.__game;
      const c = G.renderer.canvas;
      return {
        frames: G.time.frame - f0,
        errors: G.debug.errors.length,
        canvas: [c.width, c.height],
        expect: [Math.round(c.clientWidth * G.quality.pixelRatio), Math.round(c.clientHeight * G.quality.pixelRatio)],
        pixelRatio: G.quality.pixelRatio,
        alive: G.player.alive,
        state: G.player.state,
      };
    }, f0);
    h.log('live: ' + JSON.stringify(live));
    h.assert(live.frames > 5, 'the realtime loop runs after the title (' + live.frames + ' frames)');
    h.assert(live.errors === 0 && problems.length === 0, 'no errors on the production path (' + problems.slice(0, 3).join(' | ') + ')');
    h.assert(Math.abs(live.canvas[0] - live.expect[0]) <= 2 && Math.abs(live.canvas[1] - live.expect[1]) <= 2, 'canvas size = css size x pixel ratio (' + JSON.stringify(live) + ')');

    const saved = await p.evaluate(() => {
      const G = window.__game;
      G.time.setHour(21.25);
      G.time.day = 3;
      return { ok: G.save.now(), x: G.player.pos.x, z: G.player.pos.z };
    });
    h.assert(saved.ok, 'G.save.now() writes the save');
    await p.reload({ waitUntil: 'load', timeout: 120000 });
    await waitReady(p, 240000);
    await waitFor(p, () => window.__game.menus && window.__game.menus.titleShown, null, 60000, 'the title screen after reload');
    await clickButton(p, 'つづきから');
    await waitFor(p, () => { const G = window.__game; return !G.menus.titleShown && !G.menus.loading; }, null, 240000, 'the game after つづきから');
    await p.waitForTimeout(500);
    const restored = await p.evaluate(() => {
      const G = window.__game;
      return { x: G.player.pos.x, z: G.player.pos.z, hour: G.time.hour, day: G.time.day, alive: G.player.alive, errors: G.debug.errors.length };
    });
    h.log('continue: ' + JSON.stringify(restored));
    h.assert(Math.hypot(restored.x - saved.x, restored.z - saved.z) < 3 && restored.alive, 'つづきから restores the position (' + JSON.stringify(restored) + ')');
    h.assert(restored.day === 3 && restored.hour >= 21.2 && restored.hour < 21.6, 'つづきから restores the game clock (' + restored.day + ' / ' + restored.hour.toFixed(2) + ')');
    h.assert(restored.errors === 0 && problems.length === 0, 'no errors after continuing (' + problems.slice(0, 3).join(' | ') + ')');
  } finally {
    await ctx.close().catch(() => {});
  }

  // ---- artifact.html in a sandboxed iframe: no storage, no pointer lock ------------------------------
  const host = path.join(DIST, 'smoke-sandbox-host.html');
  fs.writeFileSync(host, '<!doctype html><meta charset="utf-8"><style>html,body,iframe{margin:0;border:0;width:100%;height:100%}</style><iframe sandbox="allow-scripts" src="artifact.html"></iframe>');
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, locale: 'ja-JP' });
  const problems2 = [];
  try {
    const p = await ctx2.newPage();
    watch(p, problems2);
    await p.goto(gameUrl({ file: host }), { waitUntil: 'load', timeout: 120000 });
    const frame = p.frames().find((f) => f !== p.mainFrame());
    h.assert(!!frame, 'the sandboxed iframe exists');
    await frame.waitForFunction(() => window.__game && window.__game.ready, null, { timeout: 240000, polling: 250 });
    const sb = await frame.evaluate(() => ({ available: window.__game.save.available, saved: window.__game.save.now(), errors: window.__game.debug.errors.length, bootError: window.__bootError || null }));
    h.log('sandbox: ' + JSON.stringify(sb));
    h.assert(!sb.bootError && sb.errors === 0 && problems2.length === 0, 'artifact.html boots in a sandboxed iframe without errors (' + problems2.slice(0, 3).join(' | ') + ')');
    h.assert(sb.available === false && sb.saved === false, 'blocked storage is reported (save.available = false)');
  } finally {
    await ctx2.close().catch(() => {});
    fs.rmSync(host, { force: true });
  }
};
