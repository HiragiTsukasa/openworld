// MUGEN CITY — worker pool for the island height synthesis (world module, no system).
//
// The 2049² height grid costs ~3 s of noise evaluation on one desktop core (≈ 12 s on a phone).
// Rows are independent, so bands of rows are computed by a few workers started from a Blob of
// the bundled worker source (hf_worker_src.js — no file is loaded, works from file:// and in
// sandboxed frames that allow blob workers). The main thread takes bands too, and re-computes
// any band a worker has not delivered once nothing else is left, so a slow / broken / blocked
// worker can never stall or change the result: every band is a pure function of the seed.
//
//   const pool = createPool(seed, rows, bandRows, H, rowLen)   → pool | null (no workers)
//   pool.take()            → band index for the main thread, or -1 (wait or finished)
//   pool.band(i)           → {a, b} row range
//   pool.isDone(i) / pool.commit(i, land, maxH)   main-thread results (rows written into H)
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

export function createPool(seed, rows, bandRows, H, rowLen) {
  const count = workerCount();
  if (!count) return null;
  let url = null;
  const workers = [];
  const nb = Math.ceil(rows / bandRows);
  /** 0 = unassigned, 1 = assigned to a worker, 2 = done */
  const status = new Uint8Array(nb);
  /** band the main thread is computing (-1 = none) */
  let mainBand = -1;
  let nextFront = 0;
  let disposed = false;
  const pool = {
    pending: nb,
    land: 0,
    maxH: -Infinity,
    /** workers that answered `init` */
    ready: 0,
    workers: count,
    /** bands delivered by workers */
    workerBands: 0,
    band(i) {
      return { a: i * bandRows, b: Math.min(rows, (i + 1) * bandRows) };
    },
    isDone(i) {
      return status[i] === 2;
    },
    take() {
      // unassigned bands from the back (workers take from the front) ...
      for (let i = nb - 1; i >= 0; i--) {
        if (status[i] === 0) {
          mainBand = i;
          return i;
        }
      }
      // ... then bands a worker holds but has not delivered (the last ones handed out first:
      // they are the least likely to be in progress)
      for (let i = nb - 1; i >= 0; i--) {
        if (status[i] === 1) {
          mainBand = i;
          return i;
        }
      }
      mainBand = -1;
      return -1;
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
          w.terminate();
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
    const r = pool.band(i);
    w.postMessage({ t: 'rows', i, a: r.a, b: r.b });
  };
  try {
    url = URL.createObjectURL(new Blob([HF_WORKER_SRC], { type: 'text/javascript' }));
    for (let k = 0; k < count; k++) {
      const w = new Worker(url);
      w.onmessage = (e) => {
        const m = e.data;
        if (disposed || !m) return;
        if (m.t === 'ready') {
          pool.ready++;
          // two bands in flight per worker: the next one is already queued when a result is posted
          assign(w);
          assign(w);
        } else if (m.t === 'rows') {
          const i = m.i;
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
      // a failed worker simply stops taking bands; the main thread covers what it held
      w.onerror = (e) => {
        if (e && e.preventDefault) e.preventDefault();
      };
      w.postMessage({ t: 'init', seed });
      workers.push(w);
    }
  } catch (_) {
    pool.dispose();
    return null;
  }
  return pool;
}
