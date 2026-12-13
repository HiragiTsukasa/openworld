// MUGEN CITY — height-synthesis worker entry (bundled separately by build.mjs, see hf_pool.js).
//
// Runs the pure height pipeline of heightfield.js for bands of grid rows. Protocol:
//   ← {t: 'init', seed}            build the noise + macro grids      → {t: 'ready'}
//   ← {t: 'rows', i, a, b}         natural heights of rows [a, b)     → {t: 'rows', i, land, maxH, data}
// `data` is a transferred Float32Array((b − a) · GN). Same code, same engine → the same bits as
// the main thread would compute.

import { prepare, synthRows, GN } from './heightfield.js';

const acc = { land: 0, maxH: -Infinity };

self.onmessage = (e) => {
  const m = e.data;
  if (!m) return;
  if (m.t === 'init') {
    for (const _ of prepare(m.seed)) {
      /* run to completion */
    }
    self.postMessage({ t: 'ready' });
  } else if (m.t === 'rows') {
    const data = new Float32Array((m.b - m.a) * GN);
    acc.land = 0;
    acc.maxH = -Infinity;
    synthRows(data, 0, m.a, m.b, acc);
    self.postMessage({ t: 'rows', i: m.i, land: acc.land, maxH: acc.maxH, data }, [data.buffer]);
  }
};
