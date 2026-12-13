// MUGEN CITY — worker pool for the island height synthesis (world module, no system).
//
// The 2049² height grid costs ~3 s of noise evaluation on one desktop core (≈ 12 s on a phone).
// Rows are independent, so bands of rows are computed by a few workers started from a Blob of
// the bundled worker source (hf_worker_src.js — no file is loaded, works from file:// and in
// sandboxed frames that allow blob workers). The main thread takes bands too — as long as that
// finishes the grid sooner (see take()) — and re-computes any band a worker fails to deliver, so
// a slow / broken / blocked worker can never stall or change the result: every band is a pure
// function of the seed.
//
//   const pool = createPool(seed, rows, bandRows, H, rowLen)   → pool | null (no workers)
//   pool.take(bandMs, prepMs) → band index for the main thread, or -1 (wait or finished);
//                            bandMs / prepMs: how long a band / prepare() took on the main thread
//   pool.band(i)           → {a, b} row range
//   pool.isDone(i) / pool.commit(i, land, maxH)   main-thread results (rows written into H)
//   pool.hold = () => bool  (optional, set by the caller) while it returns true the main thread
//                            takes no band unless one is overdue: it has better things to do
//   pool.macro             → the first worker's macro grids once it is ready (heightfield.js adopts
//                            them instead of building its own while pool.hold() is true)
//   pool.pending           → bands not finished yet
//   pool.land / pool.maxH  → accumulated statistics
//   pool.dispose()

import { HF_WORKER_SRC } from './hf_worker_src.js';

/** number of workers worth starting on this device (0 = none) */
function workerCount() {
  if (!HF_WORKER_SRC || typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) return 0;
  let hc = 4;
  let mem = 4;
  try {
    // ?hfw=0 switches the workers off (A/B measurements, tests of the single-thread path)
    if (typeof location !== 'undefined' && /[?&]hfw=0\b/.test(location.search || '')) return 0;
    if (typeof navigator !== 'undefined') {
      if (navigator.hardwareConcurrency > 0) hc = navigator.hardwareConcurrency;
      if (navigator.deviceMemory > 0) mem = navigator.deviceMemory;
    }
  } catch (_) {
    /* defaults */
  }
  let n = Math.min(4, hc - 1);
  if (mem <= 2) n = Math.min(n, 2);
  return n > 0 ? n : 0;
}

function macroWanted() {
  try {
    // ?hfm=0: the main thread always builds its own macro grids (A/B measurements)
    return !(typeof location !== 'undefined' && /[?&]hfm=0\b/.test(location.search || ''));
  } catch (_) {
    return true;
  }
}

export function createPool(seed, rows, bandRows, H, rowLen) {
  const count = workerCount();
  if (!count) return null;
  let url = null;
  const workers = [];
  const nb = Math.ceil(rows / bandRows);
  /** 0 = unassigned, 1 = assigned to a worker, 2 = done */
  const status = new Uint8Array(nb);
  /** when each band was handed to a worker */
  const since = new Float64Array(nb);
  /** band the main thread is computing (-1 = none) */
  let mainBand = -1;
  let nextFront = 0;
  let disposed = false;
  /** workers that are ready and have not failed */
  let alive = 0;
  /** mean time of prepare() / of one band on a worker (ms; 0 = not known yet) */
  let wPrep = 0;
  let wBand = 0;
  let wBands = 0;
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const pool = {
    pending: nb,
    land: 0,
    maxH: -Infinity,
    /** workers that answered `init` */
    ready: 0,
    workers: count,
    /** bands delivered by workers */
    workerBands: 0,
    /** () => true while the main thread should leave free bands to the workers (see take) */
    hold: null,
    /** the macro grids of the first worker ({coast, lake, ch}, see heightfield.js macroTables) once it is ready */
    macro: null,
    /** the first worker is asked for its macro grids (`?hfm=0` switches that off) */
    wantMacro: macroWanted(),
    /** mean time of prepare() / of one band on a worker (ms) */
    timing() {
      return { prep: Math.round(wPrep), band: Math.round(wBand) };
    },
    band(i) {
      return { a: i * bandRows, b: Math.min(rows, (i + 1) * bandRows) };
    },
    isDone(i) {
      return status[i] === 2;
    },
    take(bandMs, prepMs) {
      mainBand = -1;
      let last = -1;
      let free = 0;
      // (a band is overdue when a worker died silently or was suspended; two are in flight per worker)
      let overdue = -1;
      const late = Math.max(2500, 12 * wBand);
      const t = now();
      for (let i = nb - 1; i >= 0; i--) {
        if (status[i] === 0) {
          if (last < 0) last = i;
          free++;
        } else if (status[i] === 1 && overdue < 0 && (alive === 0 || t - since[i] > late)) overdue = i;
      }
      // (the caller has other work for this thread right now: leave the bands to the workers)
      if (pool.hold && overdue < 0 && pool.hold()) return -1;
      if (last >= 0) {
        // The main thread takes the last free band (the workers take from the front) when it
        // would finish it before the workers get there. Its own speed is measured (bandMs), or
        // until then estimated from how its prepare() compared with theirs — on a phone whose
        // main thread is busy or slow, the workers do everything and this thread just waits.
        let mine = bandMs > 0 ? bandMs : wPrep > 0 && wBand > 0 && prepMs > 0 ? (prepMs / wPrep) * wBand : 0;
        if (!(mine >= 0)) mine = 0;
        if (overdue < 0 && alive > 0 && wBand > 0 && mine > (free * wBand) / alive) return -1;
        mainBand = last;
        return last;
      }
      // every band is out: wait for the workers, but re-compute what is long overdue
      if (overdue >= 0) mainBand = overdue;
      return overdue;
    },
    commit(i, land, maxH) {
      if (mainBand === i) mainBand = -1;
      if (status[i] === 2) return;
      status[i] = 2;
      pool.pending--;
      pool.land += land;
      if (maxH > pool.maxH) pool.maxH = maxH;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const w of workers) {
        try {
          w.worker.terminate();
        } catch (_) {
          /* ignore */
        }
      }
      workers.length = 0;
      try {
        if (url) URL.revokeObjectURL(url);
      } catch (_) {
        /* ignore */
      }
    },
  };
  const assign = (w) => {
    if (disposed) return;
    while (nextFront < nb && status[nextFront] !== 0) nextFront++;
    if (nextFront >= nb || nextFront === mainBand) return;
    const i = nextFront;
    status[i] = 1;
    since[i] = now();
    w.held.push(i);
    const r = pool.band(i);
    w.worker.postMessage({ t: 'rows', i, a: r.a, b: r.b });
  };
  // a failed worker stops taking bands; what it held is free again
  const fail = (w) => {
    if (w.dead) return;
    w.dead = true;
    if (w.ready) alive--;
    for (const i of w.held) {
      if (status[i] === 1) {
        status[i] = 0;
        if (i < nextFront) nextFront = i;
      }
    }
    w.held.length = 0;
  };
  try {
    url = URL.createObjectURL(new Blob([HF_WORKER_SRC], { type: 'text/javascript' }));
    for (let k = 0; k < count; k++) {
      const w = { worker: new Worker(url), held: [], ready: false, dead: false };
      w.worker.onmessage = (e) => {
        const m = e.data;
        if (disposed || !m || w.dead) return;
        if (m.t === 'ready') {
          pool.ready++;
          w.ready = true;
          alive++;
          if (m.ms > 0) wPrep = wPrep > 0 ? (wPrep * (pool.ready - 1) + m.ms) / pool.ready : m.ms;
          if (m.macro) pool.macro = m.macro;
          // two bands in flight per worker: the next one is already queued when a result is posted
          assign(w);
          assign(w);
        } else if (m.t === 'rows') {
          const i = m.i;
          const at = w.held.indexOf(i);
          if (at >= 0) w.held.splice(at, 1);
          if (m.ms > 0) {
            wBand = (wBand * wBands + m.ms) / (wBands + 1);
            wBands++;
          }
          if (status[i] !== 2 && m.data && m.data.length === (pool.band(i).b - pool.band(i).a) * rowLen) {
            H.set(m.data, i * bandRows * rowLen);
            status[i] = 2;
            pool.pending--;
            pool.workerBands++;
            pool.land += m.land;
            if (m.maxH > pool.maxH) pool.maxH = m.maxH;
          }
          assign(w);
        }
      };
      w.worker.onerror = (e) => {
        if (e && e.preventDefault) e.preventDefault();
        fail(w);
      };
      w.worker.onmessageerror = () => fail(w);
      w.worker.postMessage({ t: 'init', seed, macro: k === 0 && pool.wantMacro });
      workers.push(w);
    }
  } catch (_) {
    pool.dispose();
    return null;
  }
  return pool;
}
