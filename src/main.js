// MUGEN CITY — boot sequence.
//
// loading screen → environment checks → await Rapier (WASM) → import manifest (all system
// modules self-register) → init systems in order with progress → save load → start →
// start view (near + mid rings, sliced job flush) → ready → shader warm-up → first frame →
// realtime loop (skipped in test mode: tests drive G.debug.advance); the far ring streams in
// behind the first frames. Also: the notice for a lost WebGL context.

import { G, reportError } from './core/game.js';
import { CONFIG } from './core/config.js';
import { mulberry32 } from './core/rng.js';
import './core/jobs.js';
import './core/save.js';
import './core/quality.js';
import './core/input.js';
import './core/entities.js';
import './core/debug.js';
import { loadRapier } from './physics/physics.js';

const STATUS = {
  renderer: '描画エンジンを準備中',
  physics: '物理エンジンを準備中',
  textures: 'テクスチャを生成中',
  materials: 'マテリアルを準備中',
  audio: 'サウンドを準備中',
  ui: '画面を準備中',
  sky: '空を描いています',
  world: '無限島を生成中',
  roads: '道路を敷いています',
  chunks: '街を読み込み中',
  terrain: '地形を生成中',
  buildings: 'ビルを建設中',
  vehicles: '車両を整備中',
  player: 'プレイヤーを準備中',
  npcs: '住民を呼んでいます',
  traffic: '交通を流しています',
};

const dom = {
  app: document.getElementById('app'),
  boot: document.getElementById('boot'),
  bar: document.getElementById('boot-bar'),
  status: document.getElementById('boot-status'),
  fatal: document.getElementById('fatal'),
  fatalTitle: document.getElementById('fatal-title'),
  fatalText: document.getElementById('fatal-text'),
  fatalDetail: document.getElementById('fatal-detail'),
  fatalReload: document.getElementById('fatal-reload'),
};

let shownProgress = 0;

function setProgress(fraction, text) {
  const f = Math.max(shownProgress, Math.min(1, fraction));
  shownProgress = f;
  if (dom.bar) dom.bar.style.transform = 'scaleX(' + f.toFixed(3) + ')';
  // (same text again: no new text node, the page does not lay out again)
  if (dom.status && text !== undefined && dom.status.textContent !== text) dom.status.textContent = text;
}

/**
 * Yields to the browser so the loading screen can repaint (never uses rAF: hidden tabs). A
 * message task, not a timer: nested timers are clamped to 4 ms each, which cost the loading
 * loops (several hundred slices) seconds of doing nothing.
 */
let yieldPort = null;
let yieldResolve = null;
function breathe() {
  if (yieldPort === null) {
    yieldPort = false;
    try {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => {
        const r = yieldResolve;
        yieldResolve = null;
        if (r) r();
      };
      yieldPort = ch.port2;
    } catch (_) {
      yieldPort = false;
    }
  }
  if (!yieldPort || yieldResolve) return new Promise((resolve) => setTimeout(resolve, 0));
  return new Promise((resolve) => {
    yieldResolve = resolve;
    yieldPort.postMessage(0);
  });
}

function fatal(title, text, err) {
  const detail = err ? (err.stack ? String(err.stack) : String(err.message || err)) : '';
  try {
    window.__bootError = title + (detail ? ': ' + detail : '');
  } catch (_) {
    /* ignore */
  }
  if (dom.boot) dom.boot.style.display = 'none';
  if (dom.fatal) {
    if (dom.fatalTitle) dom.fatalTitle.textContent = title;
    if (dom.fatalText) dom.fatalText.textContent = text;
    if (dom.fatalDetail) dom.fatalDetail.textContent = detail.split('\n').slice(0, 6).join('\n');
    dom.fatal.style.display = 'flex';
    if (dom.fatalReload) {
      dom.fatalReload.onclick = () => {
        try {
          window.location.reload();
        } catch (_) {
          /* sandboxed */
        }
      };
    }
  }
}

function hasWebGL2() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return false;
    const ext = gl.getExtension('WEBGL_lose_context');
    if (ext) ext.loseContext();
    return true;
  } catch (_) {
    return false;
  }
}

function ensureViewportMeta() {
  // the artifact (fragment) build has no <head> of its own
  try {
    const want = 'width=device-width,initial-scale=1,maximum-scale=1,minimum-scale=1,user-scalable=no,viewport-fit=cover';
    let meta = document.querySelector('meta[name="viewport"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'viewport';
      document.head.appendChild(meta);
    }
    if (meta.content.indexOf('viewport-fit') < 0 || meta.content.indexOf('user-scalable') < 0) meta.content = want;
  } catch (_) {
    /* ignore */
  }
}

function watchOrientation() {
  const update = () => {
    let show = false;
    try {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const coarse = navigator.maxTouchPoints > 0 || (window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
      let deviceLandscape = w > h;
      const so = window.screen && window.screen.orientation;
      if (so && typeof so.type === 'string') deviceLandscape = so.type.indexOf('landscape') === 0;
      else if (typeof window.orientation === 'number') deviceLandscape = Math.abs(window.orientation) === 90;
      const shortSide = window.screen ? Math.min(window.screen.width, window.screen.height) : Math.min(w, h);
      // phones only: tablets / desktops play inside the centred portrait frame instead
      show = !!coarse && deviceLandscape && w > h && shortSide < 600;
    } catch (_) {
      show = false;
    }
    if (dom.app) dom.app.setAttribute('data-rotate', show ? '1' : '0');
    G.suspend('rotate', show);
  };
  update();
  window.addEventListener('resize', update);
  window.addEventListener('orientationchange', update);
  try {
    if (window.screen && window.screen.orientation && window.screen.orientation.addEventListener) {
      window.screen.orientation.addEventListener('change', update);
    }
  } catch (_) {
    /* ignore */
  }
}

/** flush slice of the loading loops (ms): the loading screen repaints between two slices */
const LOAD_SLICE_MS = 30;
/** far loads beyond the mid ring + this many metres stream in after the loading screen */
const START_FAR_MARGIN = 400;
/** per-frame job budget (ms) while that backlog drains: touch / desktop */
const BACKLOG_BUDGET_TOUCH_MS = 6;
const BACKLOG_BUDGET_MS = 8;
const BACKLOG_BUDGET_TITLE_MS = 14;

/**
 * job keys held back until the first frame: the vehicle model warm-up (models are built on
 * demand meanwhile), the ferry lanes (built before the first ferry), the decal atlas (no decal
 * exists at boot) and the map image (nothing shows the map before the title is dismissed; queued
 * and held by mapimage.js during the world init, see G.world.mapImage)
 */
const LATE_JOBS = ['vmodel:prewarm', 'transit:sea', 'fx.decalAtlas', 'world:map'];

/** boot timeline in ms since navigation (G.bootStats; diagnostics and the measurement tools) */
const bootStats = { init: 0, start: 0, startView: 0, warm: 0, firstFrame: 0, backlog: 0, programs: 0, deferred: 0, capped: false };

function mark(key) {
  bootStats[key] = Math.round(performance.now());
}

async function firstLoad() {
  // the start view behind the loading screen: every chunk of the near and mid rings (terrain,
  // roads, buildings, props, vegetation, colliders), the great landmarks of the far ring, the
  // far skyline / far terrain jobs and the textures all of that draws. The far ring beyond
  // (road ribbons, rail, far vegetation on top of the far terrain) streams in afterwards.
  const jobs = G.jobs;
  const chunks = G.chunks;
  if (!jobs) return;
  const focus = chunks && chunks.focus ? chunks.focus : null;
  const defer = !!(chunks && chunks.setDeferFar && chunks.radii && focus);
  if (defer) chunks.setDeferFar(chunks.radii.lod1 + START_FAR_MARGIN);
  const pending = () => {
    let n = jobs.pending;
    if (chunks && chunks.preload && focus) {
      const all = chunks.preload(focus.x, focus.z);
      n = Math.max(n, defer ? chunks.blockingCount : all);
    }
    return n;
  };
  const t0 = performance.now();
  let left = pending();
  let initial = Math.max(1, left);
  while (left > 0) {
    if (performance.now() - t0 > 25000) {
      bootStats.capped = true;
      break;
    }
    jobs.flush(LOAD_SLICE_MS);
    left = pending();
    if (left > initial) initial = left;
    setProgress(0.8 + 0.15 * (1 - left / initial), 'ワールドを読み込み中');
    await breathe();
  }
  if (defer) bootStats.deferred = chunks.pendingCount;
}

/** the far ring left out by firstLoad streams in through the frame loop on a raised job budget */
function drainBacklog() {
  const jobs = G.jobs;
  const chunks = G.chunks;
  if (jobs && jobs.release) jobs.release();
  if (!jobs || !chunks || !chunks.setDeferFar) return;
  chunks.setDeferFar(0);
  // (+ the distant part of the far skyline, see buildings.js)
  const left = () => {
    let n = chunks.pendingCount + (jobs.has('buildings:far2') ? 1 : 0);
    for (let i = 0; i < LATE_JOBS.length; i++) if (jobs.has(LATE_JOBS[i])) n++;
    return n;
  };
  if (!(left() > 0)) {
    mark('backlog');
    return;
  }
  const base = G.quality && G.quality.touch ? BACKLOG_BUDGET_TOUCH_MS : BACKLOG_BUDGET_MS;
  // (nobody steers while the title screen is up: the backlog gets a larger share of the frame)
  const budget = () => (G.menus && G.menus.titleShown ? BACKLOG_BUDGET_TITLE_MS : base);
  // (its own boost source: the texture rush after a teleport raises the budget independently)
  jobs.boost('backlog', budget());
  const t0 = performance.now();
  const iv = setInterval(() => {
    if (left() > 0 && performance.now() - t0 < 180000) {
      jobs.boost('backlog', budget());
      return;
    }
    clearInterval(iv);
    jobs.boost('backlog', 0);
    mark('backlog');
  }, 250);
}

// ---- lost WebGL context -------------------------------------------------------------------------

const CTX_RELOAD_KEY = 'mugen.ctxReload';

function reloadPage() {
  try {
    if (G.save && G.save.now) G.save.now();
  } catch (_) {
    /* ignore */
  }
  try {
    window.location.reload();
  } catch (_) {
    /* sandboxed frame: the button stays */
  }
}

function showContextNotice(text) {
  if (!dom.fatal) return;
  if (dom.fatalTitle) dom.fatalTitle.textContent = '描画が停止しました';
  if (dom.fatalText) dom.fatalText.textContent = text;
  if (dom.fatalDetail) dom.fatalDetail.textContent = '';
  if (dom.fatalReload) dom.fatalReload.onclick = reloadPage;
  dom.fatal.style.display = 'flex';
  dom.fatal.setAttribute('data-kind', 'context');
}

function hideContextNotice() {
  if (!dom.fatal || dom.fatal.getAttribute('data-kind') !== 'context') return;
  dom.fatal.style.display = 'none';
  dom.fatal.removeAttribute('data-kind');
}

function watchContext() {
  G.events.on('renderer:contextlost', () => {
    // phones lose the context when the GPU process runs out of memory: the next automatic
    // detection starts one level lower
    try {
      if (G.quality && G.quality.noteCrash) G.quality.noteCrash('contextlost');
    } catch (_) {
      /* ignore */
    }
    showContextNotice('メモリ不足などでグラフィックスが中断されました。しばらく待っても戻らない場合は再読み込みしてください(最後のセーブから再開できます)。');
  });
  G.events.on('renderer:contextrestored', (e) => {
    if (!e || !e.reload) {
      hideContextNotice();
      return;
    }
    // the context is back but its geometry / textures are not: reload — automatically once,
    // then only through the button (a device that loses the context again right after the
    // reload must not loop)
    let recent = false;
    try {
      const last = Number(window.sessionStorage.getItem(CTX_RELOAD_KEY)) || 0;
      recent = Date.now() - last < 60000;
      if (!recent) window.sessionStorage.setItem(CTX_RELOAD_KEY, String(Date.now()));
    } catch (_) {
      recent = true;
    }
    showContextNotice('グラフィックスを復元できませんでした。再読み込みすると最後のセーブから再開できます。');
    if (!recent && !G.flags.test) setTimeout(reloadPage, 1200);
  });
}

async function boot() {
  ensureViewportMeta();
  watchOrientation();
  setProgress(0.02, '起動中');

  if (!hasWebGL2()) {
    fatal('このブラウザではプレイできません', 'WebGL2 が利用できません。最新のブラウザでお試しください。', null);
    return;
  }
  if (typeof WebAssembly !== 'object' || typeof WebAssembly.instantiate !== 'function') {
    fatal('このブラウザではプレイできません', 'WebAssembly が利用できないか、ブロックされています。', null);
    return;
  }

  if (G.flags.test) {
    // deterministic gameplay randomness in tests
    Math.random = mulberry32((CONFIG.WORLD_SEED ^ 0x5eed) >>> 0);
  }

  setProgress(0.05, '物理エンジンを起動中');
  await breathe();
  try {
    await loadRapier();
  } catch (err) {
    reportError(err, 'physics', 'wasm');
    fatal('このブラウザではプレイできません', 'WebAssembly の初期化に失敗しました(ブロックされている可能性があります)。', err);
    return;
  }

  setProgress(0.12, 'ゲームデータを読み込み中');
  await breathe();
  await import('./manifest.js');
  // UI test room (tools/uitest/README.md): compiled in by `node build.mjs --uitest`, and in the
  // dev build reachable as dist/dev.html#uitest. Both conditions are build-time constants, so the
  // release bundle carries none of it.
  if (__UITEST__ || (__DEV__ && typeof location !== 'undefined' && location.hash === '#uitest')) {
    G.flags.uitest = true;
    G.flags.notitle = true;
    await import('./uitest/room.js');
  }

  G.bootStats = bootStats;
  watchContext();
  G.jobs.loading = true;
  try {
    await G.initSystems(async (fraction, name) => {
      setProgress(0.14 + fraction * 0.6, STATUS[name]);
      await breathe();
    });
  } catch (err) {
    fatal('起動に失敗しました', '描画または物理エンジンを初期化できませんでした。', err);
    return;
  }
  mark('init');

  setProgress(0.76, 'セーブデータを確認中');
  await breathe();
  let loaded = false;
  try {
    loaded = G.save.load();
  } catch (err) {
    reportError(err, 'save', 'load');
  }
  G.newGame = !loaded;

  // warm-ups the start view does not need wait until the first frame is drawn
  if (!G.flags.test && G.jobs.hold) G.jobs.hold(LATE_JOBS);
  G.startSystems();
  mark('start');
  setProgress(0.8, 'ワールドを読み込み中');
  await breathe();
  if (!G.flags.test) await firstLoad();
  mark('startView');

  G.finishBoot();
  if (!G.flags.test && G.renderer && G.renderer.precompile) {
    // shader programs of the start view: compiled by the driver while the bar keeps moving.
    // One simulation frame without drawing first: the systems place camera, lights and pooled
    // meshes, so the programs are compiled for the state the first drawn frame has.
    setProgress(0.96, '描画を準備中');
    await breathe();
    G.frame(0, false);
    try {
      let r = null;
      const warm = G.renderer.precompile().then((v) => {
        r = v || {};
      });
      // the driver compiles on its own threads: the main thread streams the far ring meanwhile
      if (G.chunks && G.chunks.setDeferFar) G.chunks.setDeferFar(0);
      while (!r) {
        G.jobs.flush(LOAD_SLICE_MS);
        await breathe();
      }
      await warm;
      bootStats.programs = r.programs || 0;
      // (what those jobs added to the scene meanwhile: second round, nothing new may appear now)
      const more = await G.renderer.precompile();
      bootStats.programs += (more && more.programs) || 0;
    } catch (err) {
      reportError(err, 'renderer', 'precompile');
    }
  }
  mark('warm');
  G.jobs.loading = false;
  setProgress(1, '');
  // draw the first frame behind the loading screen, then reveal
  G.frame(0, true);
  mark('firstFrame');
  if (dom.boot) {
    dom.boot.classList.add('done');
    setTimeout(() => {
      if (dom.boot) dom.boot.style.display = 'none';
    }, G.flags.test ? 0 : 650);
  }
  if (!G.flags.test) {
    drainBacklog();
    // the page loaded and ran: not a crash loop (see quality.js boot marker)
    const survived = () => {
      try {
        if (G.quality && G.quality.bootSurvived) G.quality.bootSurvived();
      } catch (_) {
        /* ignore */
      }
    };
    setTimeout(survived, 15000);
    try {
      window.addEventListener('pagehide', survived);
    } catch (_) {
      /* ignore */
    }
  }
  if (!G.flags.test || G.flags.live) G.run();
}

function begin() {
  boot().catch((err) => {
    reportError(err, 'core', 'boot');
    fatal('起動に失敗しました', '予期しないエラーが発生しました。', err);
  });
}

// Defer one task so the loading screen paints before the heavy work starts.
setTimeout(begin, 0);
