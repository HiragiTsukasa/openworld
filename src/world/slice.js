// Cooperative time slicing for the generators of the world build (roads, lots, map, …).
//
//   function* work() {
//     for (const item of items) {
//       if (due()) yield;        // hand the main thread back once the slice budget is used up
//       …
//     }
//   }
//
// The driver (worldmap.js / roads.js) calls sliceStart() right before it resumes a generator;
// due() turns true once the step has run for the budget and starts the next slice itself, so a
// generator drained by a plain loop (tests, synchronous fallbacks) still works — it only yields
// a little more often. Where the yields fall never changes a result: the steps run in the same
// order with the same state.

const now = typeof performance !== 'undefined' && performance.now ? () => performance.now() : () => Date.now();

let t0 = 0;
let budget = 8;

/**
 * sliceStart(ms?) — the driver is about to resume a generator: the slice starts now. `ms` sets
 * the budget of every following slice (default 8 ms).
 */
export function sliceStart(ms) {
  if (ms > 0) budget = ms;
  t0 = now();
}

/** due() → true when the running slice has used its budget (the next slice starts here) */
export function due() {
  const t = now();
  if (t - t0 < budget) return false;
  t0 = t;
  return true;
}

let lastTimer = 0;

/**
 * nextTask() → Promise resolved in a later task (the page can paint and handle input first).
 * Mostly a MessageChannel hop — timers nested this deep are clamped to ≥ 4 ms each, which adds
 * up to seconds over a sliced build — with a real timer hop every ~100 ms so timers and
 * rendering are never starved on any browser (hidden pages: no timers at all, they are throttled
 * to one per second).
 */
export function nextTask() {
  return new Promise((resolve) => {
    const t = now();
    try {
      const hidden = typeof document !== 'undefined' && document.hidden;
      if (typeof MessageChannel !== 'undefined' && (hidden || t - lastTimer < 100)) {
        const ch = new MessageChannel();
        ch.port1.onmessage = () => {
          ch.port1.close();
          resolve();
        };
        ch.port2.postMessage(0);
        return;
      }
    } catch (_) {
      /* fall through */
    }
    lastTimer = t;
    setTimeout(resolve, 0);
  });
}
