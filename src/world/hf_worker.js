// MUGEN CITY — height-synthesis worker entry (bundled separately by build.mjs, see hf_pool.js).
//
// Runs the pure height pipeline of heightfield.js for bands of grid rows. Protocol:
//   ← {t: 'init', seed, macro?}    build the noise + macro grids      → {t: 'ready', ms, macro?}
//                                  (macro: true → copies of the macro grids are sent along)
//   ← {t: 'rows', i, a, b}         natural heights of rows [a, b)     → {t: 'rows', i, land, maxH, data, ms}
// (`ms`: how long the step took here — the pool uses it to decide whether the main thread helps)
// `data` is a transferred Float32Array((b − a) · GN). Same code, same engine → the same bits as
// the main thread would compute.

import { prepare, synthRows, macroTables, GN } from './heightfield.js';

const acc = { land: 0, maxH: -Infinity };

self.onmessage = (e) => {
  const m = e.data;
  if (!m) return;
  if (m.t === 'init') {
    const t0 = performance.now();
    for (const _ of prepare(m.seed)) {
      /* run to completion */
    }
    const ms = performance.now() - t0;
    if (m.macro) {
      // the main thread asked for the macro grids (it then skips its own prepare)
      const macro = macroTables();
      self.postMessage({ t: 'ready', ms, macro }, [macro.coast.buffer, macro.lake.buffer].concat(macro.ch.map((c) => c.buffer)));
    } else self.postMessage({ t: 'ready', ms });
  } else if (m.t === 'rows') {
    const t0 = performance.now();
    const data = new Float32Array((m.b - m.a) * GN);
    acc.land = 0;
    acc.maxH = -Infinity;
    synthRows(data, 0, m.a, m.b, acc);
    self.postMessage({ t: 'rows', i: m.i, land: acc.land, maxH: acc.maxH, data, ms: performance.now() - t0 }, [data.buffer]);
  }
};
