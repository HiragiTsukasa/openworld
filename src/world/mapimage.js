// MUGEN CITY — the 2048² map image of 無限島 (helper of worldmap.js, no system).
//
// Base layer (1024², 16 m / px, rendered once while loading): depth-shaded sea (turquoise
// shallows → deep blue), hill-shaded land coloured from the same splat rules as the terrain
// shader (surface.js), a light district tint in the city / towns, crisp rivers and the lake.
// Overlays are layers painted in order on every redraw: 'lots' 20, 'roads' 30 (by class:
// expressways + ramps, arterials, streets, alleys, rural, dashed dirt tracks, runway / taxiways,
// bridges outlined), plus anything other modules add with G.world.addMapLayer. No text is baked
// into the image: place names are vector labels drawn by the radar / full map (src/ui), which
// stay crisp at every zoom. `canvas.mgTile(x0, z0, metres, n, data)` renders crisp base-terrain
// tiles for the full map's street zoom; `canvas.mgLayers()` lists the overlay layer names.
//
// In the real game nothing shows the map while the world loads or behind the title screen: the
// build (about 2 s on a phone) runs as the sliced job 'world:map' after the first frame (held
// until main.js releases the late jobs). Meanwhile `canvas.mgReady === false`: per-frame readers
// (the radar) draw without the underlay; an explicit reader (the full map, the phone's map app)
// calls `canvas.mgFinish()` first, which completes the image synchronously. Test mode (?test=1)
// builds while loading, as before.

import { CONFIG } from '../core/config.js';
import * as HF from './heightfield.js';
import * as I from './island.js';
import * as S from './surface.js';
import { due, sliceStart } from './slice.js';
import { G } from '../core/game.js';

const SIZE = CONFIG.WORLD_SIZE;
const HALF = CONFIG.WORLD_HALF;
const MAP = 2048;
const BASE = 1024;
const COLOR_N = 512;

/** map palette per terrain layer (sRGB 0..255; a little richer than the texture averages) */
const PAL = [
  [92, 138, 62], [168, 152, 92], [58, 92, 52], [150, 128, 80], [150, 118, 82], [96, 84, 62],
  [228, 212, 168], [160, 156, 148], [128, 124, 118], [118, 108, 98], [246, 248, 252], [176, 174, 168],
];

function hexRGB(hex) {
  const v = parseInt(String(hex || '#888888').slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** key / priority of the background build job (above the far streaming ring, below near chunks) */
const JOB_KEY = 'world:map';
const JOB_PRIORITY = 25;
/** its helping per frame in ms (the slices themselves are those of slice.js: ≤ 8 ms): title screen / play */
const JOB_TITLE_MS = 12;
const JOB_PLAY_MS = 4;
/** on a device whose frames take long the helping grows with them: this share of the frame time, up to the cap */
const JOB_SLOW_SHARE = 0.08;
const JOB_SLOW_MS = 48;

/**
 * createMap({lots: () => lots, net: () => roadnet, water(x, z, out)}) → map
 *   map.build()        generator rendering the base layer (yields every few rows). In the real
 *                      game, before the game is ready, it only queues the job 'world:map' (on
 *                      hold until the first frame was drawn) and returns
 *   map.canvas()       the 2048² canvas. Renders synchronously what is missing — except while the
 *                      background job is pending: then the canvas comes back as it is
 *                      (`canvas.mgReady === false`, unpainted) and `canvas.mgFinish()` completes it
 *   map.finish()       completes the image now (same as canvas.mgFinish())
 *   map.ready          true once base + overlays are painted
 *   map.redraw()       recomposes base + layers
 *   map.addLayer(name, draw(ctx, m), order) / map.removeLayer(name)
 */
export function createMap(opts) {
  const hasDom = typeof document !== 'undefined' && typeof document.createElement === 'function';
  let canvas = null;
  let base = null;
  let built = false;
  /** base + overlays are on the canvas */
  let ready = false;
  /** the one build in progress (boot drain, background job and synchronous finisher share it) */
  let iter = null;
  /** true while the background job owns the build: canvas() does not force it */
  let background = false;
  let colGrid = null; // 32 m colour grid kept for tiles
  let tileH = null;
  const tileWq = { level: -Infinity, dist: Infinity, kind: 0, width: 0 };
  const layers = [];
  const m = {
    size: MAP,
    scale: MAP / SIZE,
    px: (x) => (x + HALF) * (MAP / SIZE),
    py: (z) => (z + HALF) * (MAP / SIZE),
  };

  /**
   * what worldmap.js drains while loading: the whole build in test mode; in the real game only
   * the hand-over to the job queue
   */
  function* build() {
    if (!hasDom) return;
    if (!iter) iter = buildNow();
    const jobs = G.jobs;
    if (!ready && !G.ready && G.flags && !G.flags.test && jobs && typeof jobs.add === 'function' && typeof jobs.hold === 'function') {
      if (!canvas) makeCanvas();
      background = true;
      // (held like the other late jobs of main.js until the first frame is out; this hold is set
      // here because the job is queued long before main.js sets its own)
      jobs.hold([JOB_KEY]);
      jobs.add(
        function* mapJob() {
          let last = 0;
          try {
            for (;;) {
              // one helping per frame — larger while the title screen is up (nobody steers) — and
              // parked in between: a teleport's job flush does not run the whole build. Where a
              // frame takes 100 ms and more, 4 ms helpings would stretch the build over minutes:
              // the helping follows the frame time there (nobody notices 8 % on top)
              const t0 = performance.now();
              const gap = last > 0 ? t0 - last : 0;
              last = t0;
              const span = Math.max(G.menus && G.menus.titleShown ? JOB_TITLE_MS : JOB_PLAY_MS, Math.min(JOB_SLOW_MS, gap * JOB_SLOW_SHARE));
              let done = false;
              do {
                sliceStart();
                done = !iter || iter.next().done;
              } while (!done && performance.now() - t0 < span);
              if (done) break;
              yield jobs.NEXT_FRAME;
            }
          } finally {
            background = false;
          }
        },
        { priority: JOB_PRIORITY, key: JOB_KEY }
      );
      return;
    }
    yield* iter;
  }

  function* buildNow() {
    base = document.createElement('canvas');
    base.width = base.height = BASE;
    const bctx = base.getContext('2d');
    const img = bctx.createImageData(BASE, BASE);
    const data = img.data;
    const H = HF.state.H;
    const GN = HF.GN;
    const GS = HF.GS;
    // ---- colour grid (512², 32 m) from the splat rules
    const col = new Float32Array(COLOR_N * COLOR_N * 3);
    const sp = new Float32Array(16);
    const cs = SIZE / COLOR_N;
    const tints = I.DISTRICT_DEFS.map((d) => hexRGB(d.color));
    for (let cz = 0; cz < COLOR_N; cz++) {
      const z = (cz + 0.5) * cs - HALF;
      for (let cx = 0; cx < COLOR_N; cx++) {
        const x = (cx + 0.5) * cs - HALF;
        const o = (cz * COLOR_N + cx) * 3;
        if (HF.coastRaw(x, z) < -200) {
          col[o] = col[o + 1] = col[o + 2] = 0;
          continue;
        }
        const h = HF.gridHeight(x, z);
        const hx = HF.gridHeight(x + 8, z) - HF.gridHeight(x - 8, z);
        const hz = HF.gridHeight(x, z + 8) - HF.gridHeight(x, z - 8);
        const ny = 16 / Math.sqrt(hx * hx + hz * hz + 256);
        S.splatAt(x, z, h, ny, sp);
        let r = 0;
        let g = 0;
        let b = 0;
        for (let k = 0; k < 12; k++) {
          const w = sp[k];
          if (w <= 0) continue;
          r += PAL[k][0] * w;
          g += PAL[k][1] * w;
          b += PAL[k][2] * w;
        }
        r *= sp[12];
        g *= sp[13];
        b *= sp[14];
        const di = HF.districtIndex(x, z);
        if (di < 255) {
          const d = I.DISTRICT_DEFS[di];
          if (d.kind === 'city' || d.kind === 'town') {
            const t = tints[di];
            const k = d.kind === 'city' ? 0.42 : 0.3;
            r += (t[0] - r) * k;
            g += (t[1] - g) * k;
            b += (t[2] - b) * k;
          }
        }
        col[o] = r;
        col[o + 1] = g;
        col[o + 2] = b;
      }
      if (due()) yield;
    }
    colGrid = col;
    // ---- 1024² shading pass
    const ps = SIZE / BASE; // 16 m
    const wq = { level: -Infinity, dist: Infinity, kind: 0, width: 0 };
    // light from the north-west, 40° above the horizon
    const lx = -0.54;
    const ly = 0.64;
    const lz = -0.54;
    for (let py = 0; py < BASE; py++) {
      const z = (py + 0.5) * ps - HALF;
      const iz = Math.min(GN - 3, Math.max(2, py * 2 + 1));
      for (let px = 0; px < BASE; px++) {
        const x = (px + 0.5) * ps - HALF;
        const ix = Math.min(GN - 3, Math.max(2, px * 2 + 1));
        const h = H[iz * GN + ix];
        const dhx = (H[iz * GN + ix + 2] - H[iz * GN + ix - 2]) / (4 * GS);
        const dhz = (H[(iz + 2) * GN + ix] - H[(iz - 2) * GN + ix]) / (4 * GS);
        const il = 1 / Math.sqrt(dhx * dhx * 2.2 + dhz * dhz * 2.2 + 1);
        // exaggerated normal (×1.5) for readable relief
        const nx = -dhx * 1.5 * il;
        const nz = -dhz * 1.5 * il;
        const ny = il;
        const lit = Math.max(0, nx * lx + ny * ly + nz * lz) / 0.64;
        const o = (py * BASE + px) * 4;
        let r;
        let g;
        let b;
        let water = h < 0;
        let level = 0;
        if (!water && h < 400) {
          opts.water(x, z, wq);
          if (wq.kind && wq.dist <= 0 && h < wq.level - 0.2) {
            water = true;
            level = wq.level;
          }
        }
        if (water) {
          const depth = level - h;
          if (level > 0) {
            // lakes / rivers / ponds: green-blue, darker with depth
            const k = smooth(0, 14, depth);
            r = 54 - 30 * k;
            g = 128 - 40 * k;
            b = 150 - 22 * k;
          } else {
            // the sea: turquoise shallows → deep ocean blue
            const k1 = smooth(0, 6, depth);
            const k2 = smooth(4, 30, depth);
            const k3 = smooth(25, 90, depth);
            r = 96 - 52 * k1 - 22 * k2 - 10 * k3;
            g = 214 - 46 * k1 - 68 * k2 - 46 * k3;
            b = 208 - 6 * k1 - 26 * k2 - 50 * k3;
            // faint relief of the sea bed
            const s = 0.94 + 0.08 * lit;
            r *= s;
            g *= s;
            b *= s;
          }
        } else {
          // bilinear colour lookup in the 32 m grid
          const fx = Math.min(COLOR_N - 1.001, Math.max(0, (x + HALF) / cs - 0.5));
          const fz = Math.min(COLOR_N - 1.001, Math.max(0, (z + HALF) / cs - 0.5));
          const x0 = fx | 0;
          const z0 = fz | 0;
          const tx = fx - x0;
          const tz = fz - z0;
          const o00 = (z0 * COLOR_N + x0) * 3;
          const o10 = o00 + 3;
          const o01 = o00 + COLOR_N * 3;
          const o11 = o01 + 3;
          const w00 = (1 - tx) * (1 - tz);
          const w10 = tx * (1 - tz);
          const w01 = (1 - tx) * tz;
          const w11 = tx * tz;
          r = col[o00] * w00 + col[o10] * w10 + col[o01] * w01 + col[o11] * w11;
          g = col[o00 + 1] * w00 + col[o10 + 1] * w10 + col[o01 + 1] * w01 + col[o11 + 1] * w11;
          b = col[o00 + 2] * w00 + col[o10 + 2] * w10 + col[o01 + 2] * w01 + col[o11 + 2] * w11;
          if (r + g + b < 1) {
            r = 228;
            g = 212;
            b = 168;
          }
          // hillshade + a touch of elevation tint
          const s = 0.62 + 0.5 * lit;
          const e = 1 + Math.min(0.12, h / 4000);
          r *= s * e;
          g *= s * e;
          b *= s * e;
          // wet shoreline
          if (h < 0.6) {
            r *= 0.9;
            g *= 0.9;
            b *= 0.92;
          }
        }
        data[o] = r > 255 ? 255 : r;
        data[o + 1] = g > 255 ? 255 : g;
        data[o + 2] = b > 255 ? 255 : b;
        data[o + 3] = 255;
      }
      if (due()) yield;
    }
    yield;
    bctx.putImageData(img, 0, 0);
    built = true;
    yield;
    // (the overlays in slices too: thousands of lots and road strokes)
    pending = redrawSliced();
    yield* pending;
    setReady();
  }

  function setReady() {
    ready = true;
    if (canvas) canvas.mgReady = true;
  }

  /**
   * tile(x0, z0, metres, n, data, wq) — generator: renders the base terrain only (sea depth, lakes /
   * rivers, splat colour, hill shade; no roads, lots or text) of the square [x0, x0 + metres]² into
   * `data` (Uint8ClampedArray n·n·4, RGBA). Yields every 8 rows; returns false when the base layer
   * is not built yet. Used by the full map for a crisp street-zoom underlay (canvas.mgTile).
   */
  function* tile(x0, z0, metres, n, data) {
    if (!built || !colGrid) return false;
    const ps = metres / n;
    const m1 = n + 2;
    const hs = tileH && tileH.length >= m1 * m1 ? tileH : (tileH = new Float32Array(m1 * m1));
    for (let j = 0; j < m1; j++) {
      const z = z0 + (j - 0.5) * ps;
      for (let i = 0; i < m1; i++) hs[j * m1 + i] = HF.gridHeight(x0 + (i - 0.5) * ps, z);
      if ((j & 15) === 15) yield;
    }
    const cs = SIZE / COLOR_N;
    const col = colGrid;
    const lx = -0.54;
    const ly = 0.64;
    const lz = -0.54;
    const wq = tileWq;
    for (let py = 0; py < n; py++) {
      const z = z0 + (py + 0.5) * ps;
      for (let px = 0; px < n; px++) {
        const x = x0 + (px + 0.5) * ps;
        const k0 = (py + 1) * m1 + px + 1;
        const h = hs[k0];
        const dhx = (hs[k0 + 1] - hs[k0 - 1]) / (2 * ps);
        const dhz = (hs[k0 + m1] - hs[k0 - m1]) / (2 * ps);
        const il = 1 / Math.sqrt(dhx * dhx * 2.2 + dhz * dhz * 2.2 + 1);
        const lit = Math.max(0, -dhx * 1.5 * il * lx + il * ly - dhz * 1.5 * il * lz) / 0.64;
        let r;
        let g;
        let b;
        let water = h < 0;
        let level = 0;
        if (!water && h < 400) {
          opts.water(x, z, wq);
          if (wq.kind && wq.dist <= 0 && h < wq.level - 0.2) {
            water = true;
            level = wq.level;
          }
        }
        if (water) {
          const depth = level - h;
          if (level > 0) {
            const k = smooth(0, 14, depth);
            r = 54 - 30 * k;
            g = 128 - 40 * k;
            b = 150 - 22 * k;
          } else {
            const k1 = smooth(0, 6, depth);
            const k2 = smooth(4, 30, depth);
            const k3 = smooth(25, 90, depth);
            const s = 0.94 + 0.08 * lit;
            r = (96 - 52 * k1 - 22 * k2 - 10 * k3) * s;
            g = (214 - 46 * k1 - 68 * k2 - 46 * k3) * s;
            b = (208 - 6 * k1 - 26 * k2 - 50 * k3) * s;
          }
        } else {
          const fx = Math.min(COLOR_N - 1.001, Math.max(0, (x + HALF) / cs - 0.5));
          const fz = Math.min(COLOR_N - 1.001, Math.max(0, (z + HALF) / cs - 0.5));
          const cx0 = fx | 0;
          const cz0 = fz | 0;
          const tx = fx - cx0;
          const tz = fz - cz0;
          const o00 = (cz0 * COLOR_N + cx0) * 3;
          const o10 = o00 + 3;
          const o01 = o00 + COLOR_N * 3;
          const o11 = o01 + 3;
          const w00 = (1 - tx) * (1 - tz);
          const w10 = tx * (1 - tz);
          const w01 = (1 - tx) * tz;
          const w11 = tx * tz;
          r = col[o00] * w00 + col[o10] * w10 + col[o01] * w01 + col[o11] * w11;
          g = col[o00 + 1] * w00 + col[o10 + 1] * w10 + col[o01 + 1] * w01 + col[o11 + 1] * w11;
          b = col[o00 + 2] * w00 + col[o10 + 2] * w10 + col[o01 + 2] * w01 + col[o11 + 2] * w11;
          if (r + g + b < 1) {
            r = 228;
            g = 212;
            b = 168;
          }
          const s = (0.62 + 0.5 * lit) * (1 + Math.min(0.12, h / 4000)) * (h < 0.6 ? 0.9 : 1);
          r *= s;
          g *= s;
          b *= s;
        }
        const o = (py * n + px) * 4;
        data[o] = r > 255 ? 255 : r;
        data[o + 1] = g > 255 ? 255 : g;
        data[o + 2] = b > 255 ? 255 : b;
        data[o + 3] = 255;
      }
      if ((py & 7) === 7) yield;
    }
    return true;
  }

  function makeCanvas() {
    canvas = document.createElement('canvas');
    canvas.width = canvas.height = MAP;
    // helpers for the UI maps (read through G.world.mapImage at call time)
    canvas.mgTile = tile;
    canvas.mgLayers = () => layers.map((l) => l.name);
    canvas.mgNoText = true;
    /** false while the image is not painted yet (background build): do not draw it; mgFinish() completes it */
    canvas.mgReady = ready;
    canvas.mgFinish = finish;
  }

  /** completes the image synchronously (whatever a background build has left) → true when painted */
  function finish() {
    if (!hasDom) return false;
    if (!canvas) makeCanvas();
    if (!ready) {
      if (!iter) iter = buildNow();
      for (let n = 0; n < 1000000; n++) {
        if (iter.next().done) break;
      }
      // (a build that failed half-way: whatever is there is composed once)
      if (!ready) {
        if (built) redraw();
        setReady();
      }
      if (background && G.jobs && G.jobs.cancel) G.jobs.cancel(JOB_KEY);
      background = false;
    }
    return ready;
  }

  function ensure() {
    if (!hasDom) return;
    if (!canvas) makeCanvas();
    // (the background job is on its way: per-frame readers get the canvas as it is)
    if (!ready && !background) finish();
  }

  function drawWater(ctx) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgb(52,124,150)';
    for (const r of HF.state.rivers) {
      const pts = r.pts;
      for (let i = 0; i < pts.length - 1; i += 2) {
        const a = pts[i];
        const b = pts[Math.min(pts.length - 1, i + 2)];
        ctx.lineWidth = Math.max(1.4, a.w * m.scale * 1.1);
        ctx.beginPath();
        ctx.moveTo(m.px(a.x), m.py(a.z));
        ctx.lineTo(m.px(b.x), m.py(b.z));
        ctx.stroke();
      }
    }
    const lo = HF.state.lakeOutline;
    if (lo && lo.length > 4) {
      ctx.beginPath();
      ctx.moveTo(m.px(lo[0]), m.py(lo[1]));
      for (let i = 2; i < lo.length; i += 2) ctx.lineTo(m.px(lo[i]), m.py(lo[i + 1]));
      ctx.closePath();
      ctx.fillStyle = 'rgba(40,110,140,0.55)';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(210,235,240,0.5)';
      ctx.stroke();
    }
    ctx.restore();
  }

  /** the time-sliced redraw in progress (build), or null */
  let pending = null;

  function redraw() {
    // (a sliced redraw under way is finished first: its canvas state must not leak into this one)
    if (pending) {
      const it = pending;
      pending = null;
      while (!it.next().done) {
        /* drain */
      }
    }
    const it = redrawSliced();
    while (!it.next().done) {
      /* drain */
    }
  }

  /**
   * the redraw as a generator (yields between layers and inside the built-in ones). A layer
   * painter may be a generator function: it is resumed until done, here and in redraw().
   */
  function* redrawSliced() {
    if (!hasDom) return;
    if (!canvas) makeCanvas();
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    if (base) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(base, 0, 0, MAP, MAP);
      yield;
      drawWater(ctx);
    } else {
      ctx.fillStyle = '#1b4e7a';
      ctx.fillRect(0, 0, MAP, MAP);
    }
    const list = layers.slice();
    for (let i = 0; i < list.length; i++) {
      yield;
      ctx.save();
      try {
        const r = list[i].draw(ctx, m);
        if (r && typeof r.next === 'function') {
          while (!r.next().done) yield;
        }
      } catch (err) {
        if (typeof console !== 'undefined') console.warn('map layer ' + list[i].name + ' failed', err);
      }
      ctx.restore();
    }
    pending = null;
  }

  function addLayer(name, draw, order) {
    removeLayer(name);
    if (typeof draw !== 'function') return;
    layers.push({ name, draw, order: Number.isFinite(order) ? order : 50 });
    layers.sort((a, b) => a.order - b.order);
    if (built) redraw();
  }

  function removeLayer(name) {
    for (let i = layers.length - 1; i >= 0; i--) if (layers[i].name === name) layers.splice(i, 1);
  }

  // ---- built-in layers ---------------------------------------------------------------------------

  addLayer('lots', function* (ctx) {
    const lots = opts.lots();
    for (let i = 0; i < lots.length; i++) {
      if ((i & 63) === 0 && due()) yield;
      const lot = lots[i];
      ctx.save();
      ctx.translate(m.px(lot.cx), m.py(lot.cz));
      ctx.rotate(-lot.yaw);
      ctx.fillStyle =
        lot.zone === 'park' ? '#6fb565' : lot.zone === 'plaza' ? '#d9d2c2' : lot.zone === 'parking' ? '#8f949c'
          : lot.zone === 'farm' ? '#b7a56a' : lot.zone === 'industrial' ? '#8b8580' : lot.zone === 'house' ? '#cdbf9c' : '#8d91a6';
      ctx.fillRect(-lot.w * 0.5 * m.scale, -lot.d * 0.5 * m.scale, lot.w * m.scale, lot.d * m.scale);
      ctx.restore();
    }
  }, 20);

  // road styles: [fill colour, px width at least, casing colour]; widths follow the real width
  const ROAD_STYLE = {
    expressway: ['#3fd6c8', 2.6, '#0d3b3f'],
    ramp: ['#7fe4da', 1.4, '#0d3b3f'],
    arterial: ['#ffd77a', 2.0, 'rgba(48,40,24,0.9)'],
    rural: ['#f4ead2', 1.5, 'rgba(48,44,40,0.85)'],
    street: ['#ffffff', 1.1, 'rgba(40,44,56,0.8)'],
    alley: ['#d8d8dc', 0.7, 'rgba(40,44,56,0.6)'],
    dirt: ['#a3825a', 1.0, null],
    runway: ['#5b5f66', 3, '#e8e8e8'],
    taxiway: ['#6d7178', 1.6, null],
  };
  const ROAD_ORDER = ['dirt', 'runway', 'taxiway', 'alley', 'street', 'rural', 'arterial', 'ramp', 'expressway'];

  addLayer('roads', function* (ctx) {
    const net = opts.net();
    if (!net) return;
    // (centre lines straight from the typed store: no point objects)
    const st = net.store;
    const path = (seg) => {
      ctx.beginPath();
      if (st) {
        let q = st.pOff[seg.id];
        const e = st.pOff[seg.id + 1];
        ctx.moveTo(m.px(st.PX[q]), m.py(st.PZ[q]));
        for (q++; q < e; q++) ctx.lineTo(m.px(st.PX[q]), m.py(st.PZ[q]));
        return;
      }
      const pts = seg.points;
      ctx.moveTo(m.px(pts[0].x), m.py(pts[0].z));
      for (let k = 1; k < pts.length; k++) ctx.lineTo(m.px(pts[k].x), m.py(pts[k].z));
    };
    // (line state is set again after every pause: another painter may have run meanwhile)
    const round = () => {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
    };
    const styleOf = (seg) => (seg.ramp && seg.type === 'expressway' ? 'ramp' : seg.type in ROAD_STYLE ? seg.type : 'street');
    const widthOf = (seg, st) => Math.max(st[1], seg.width * m.scale);
    const groups = {};
    for (const k of ROAD_ORDER) groups[k] = [];
    for (const seg of net.segments) groups[styleOf(seg)].push(seg);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // casings (bridges get a pale outline instead)
    for (const k of ROAD_ORDER) {
      const st = ROAD_STYLE[k];
      if (!st[2]) continue;
      for (const seg of groups[k]) {
        if (due()) {
          yield;
          round();
        }
        path(seg);
        ctx.lineWidth = widthOf(seg, st) + (seg.bridge ? 2.6 : 1.4);
        ctx.strokeStyle = seg.bridge ? 'rgba(236,240,248,0.95)' : st[2];
        ctx.setLineDash([]);
        ctx.stroke();
      }
    }
    for (const k of ROAD_ORDER) {
      const st = ROAD_STYLE[k];
      for (const seg of groups[k]) {
        if (due()) {
          yield;
          round();
        }
        path(seg);
        ctx.lineWidth = widthOf(seg, st);
        ctx.strokeStyle = seg.bridge && k !== 'expressway' && k !== 'ramp' ? '#c9ccd4' : st[0];
        ctx.setLineDash(k === 'dirt' ? [3, 2.5] : []);
        ctx.stroke();
        if (seg.bridge && (seg.bridgeKind === 'suspension' || seg.bridgeKind === 'cable')) {
          // towers of the big bridges
          const n = seg.points.length;
          for (const f of [0.28, 0.72]) {
            const p = seg.points[Math.min(n - 1, Math.round(f * (n - 1)))];
            ctx.fillStyle = seg.bridgeKind === 'suspension' ? '#ff5a4a' : '#ffffff';
            ctx.fillRect(m.px(p.x) - 2, m.py(p.z) - 2, 4, 4);
          }
        }
      }
    }
    ctx.setLineDash([]);
    // runway centre lines
    for (const seg of groups.runway) {
      path(seg);
      ctx.lineWidth = 0.8;
      ctx.strokeStyle = '#ffffff';
      ctx.setLineDash([4, 3]);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }, 30);


  return {
    build,
    canvas() {
      ensure();
      return canvas;
    },
    finish,
    get built() {
      return built;
    },
    get ready() {
      return ready;
    },
    redraw() {
      if (built) redraw();
    },
    addLayer,
    removeLayer,
    tile,
  };
}
