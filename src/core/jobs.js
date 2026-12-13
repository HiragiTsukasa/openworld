// MUGEN CITY — time-sliced job scheduler (G.jobs, ARCHITECTURE §3.5).
//
//   const h = G.jobs.add(function* () { for (...) { work(); yield; } }, { priority: 5, key: 'chunk:3:4' });
//   h.cancel();  h.done;  await h.promise;
//
// Generators should `yield` roughly every 0.5 ms of work. The scheduler steps the highest
// priority job until the frame budget is used up (FIFO among equal priorities).
// A job that waits for something must not spin: `yield G.jobs.NEXT_FRAME` parks it until the
// next run() (frame), `yield G.jobs.sleep(seconds)` until that much real time has passed —
// lower-priority jobs run meanwhile.

import { registerSystem, reportError } from './game.js';
import { CONFIG } from './config.js';

const GeneratorFunction = Object.getPrototypeOf(function* () {}).constructor;

class Job {
  constructor(gen, priority, key, seqNo) {
    this.gen = gen;
    this.priority = priority;
    this.key = key;
    this.seq = seqNo;
    /** true once the generator finished (or failed / was cancelled) */
    this.done = false;
    this.cancelled = false;
    this.error = null;
    this.running = false;
    /** run id before which the job is parked (NEXT_FRAME) */
    this.wakeRun = 0;
    /** performance.now() before which the job is parked (sleep) */
    this.wakeAt = 0;
    /** true while the job's key is on hold (see jobs.hold): not run, not counted as pending */
    this.held = false;
    this._promise = null;
    this._resolve = null;
  }

  /**
   * cancel() — stops the job; its generator's `finally` blocks run. Safe to call repeatedly.
   */
  cancel() {
    if (this.done) return;
    this.cancelled = true;
    this.done = true;
    if (!this.running) {
      try {
        if (this.gen && this.gen.return) this.gen.return();
      } catch (err) {
        reportError(err, 'jobs', 'cancel');
      }
    }
    if (this.key !== undefined && keyed.get(this.key) === this) keyed.delete(this.key);
    if (this._resolve) this._resolve(false);
  }

  /**
   * promise → Promise<boolean> resolved with true when the job completed, false when it was
   * cancelled or threw.
   */
  get promise() {
    if (!this._promise) {
      if (this.done) this._promise = Promise.resolve(!this.cancelled && !this.error);
      else this._promise = new Promise((resolve) => (this._resolve = resolve));
    }
    return this._promise;
  }
}

/** @type {Job[]} sorted by priority desc, then seq asc */
const queue = [];
/** @type {Map<any, Job>} */
const keyed = new Map();
let seqNo = 0;
/** id of the current run() — one per frame (a flush() counts as one) */
let runId = 1;
let inFlush = false;
/** sentinel: `yield G.jobs.NEXT_FRAME` parks the job until the next frame */
const NEXT_FRAME = Object.freeze({ jobsNextFrame: true });

/** true when the job may be stepped in the current run */
function runnable(job, t) {
  return !job.done && !job.running && !job.held && job.wakeRun <= runId && job.wakeAt <= t;
}

/** keys on hold (see jobs.hold) */
const heldKeys = new Set();

function finish(job, err) {
  job.done = true;
  job.running = false;
  if (err) job.error = err;
  if (job.key !== undefined && keyed.get(job.key) === job) keyed.delete(job.key);
  if (job._resolve) job._resolve(!err && !job.cancelled);
}

function now() {
  return performance.now();
}

/** boost requests by source → {ms, until (performance.now())} */
const boosts = new Map();
let boostMax = 0;
/** earliest expiry among the boosts */
let boostNext = Infinity;

function refreshBoost(t) {
  boostMax = 0;
  boostNext = Infinity;
  boosts.forEach((b, k) => {
    if (b.until <= t) {
      boosts.delete(k);
      return;
    }
    if (b.ms > boostMax) boostMax = b.ms;
    if (b.until < boostNext) boostNext = b.until;
  });
}

export const jobs = registerSystem({
  name: 'jobs',
  order: 1,
  runWhenPaused: true,

  /** per-frame budget in ms while not loading */
  budgetMs: CONFIG.JOBS_BUDGET_MS,
  /** set true during loading screens to use the larger loading budget */
  loading: false,
  /**
   * boostMs → per-frame budget in ms requested by the boost sources (see boost()); 0 = none. The
   * frame uses max(budgetMs, boostMs). Assigning it sets the anonymous source 'default'.
   */
  get boostMs() {
    return boostMax;
  },
  set boostMs(ms) {
    this.boost('default', ms);
  },

  /**
   * boost(source, ms, seconds=Infinity) — raises the per-frame budget to at least `ms` on behalf
   * of `source` (any string: 'backlog' = the far ring after the loading screen, 'tex' = textures
   * after a teleport, …) until boost(source, 0) or for `seconds` of real time. Sources do not
   * overwrite each other: boostMs is the largest request alive.
   * @param {string} source
   * @param {number} ms
   * @param {number} [seconds]
   */
  boost(source, ms, seconds) {
    const v = Number(ms);
    if (v > 0) {
      const until = seconds > 0 && Number.isFinite(seconds) ? now() + seconds * 1000 : Infinity;
      boosts.set(source, { ms: v, until });
    } else boosts.delete(source);
    refreshBoost(now());
  },

  /** boosted(source) → true while that source's boost is alive */
  boosted(source) {
    if (boostNext <= now()) refreshBoost(now());
    return boosts.has(source);
  },
  /** statistics of the last run() call */
  stats: { steps: 0, ms: 0, completed: 0 },
  /** `yield G.jobs.NEXT_FRAME` — parks the job until the next frame's run() */
  NEXT_FRAME,

  /**
   * sleep(seconds) → yield value that parks the job for that much real time.
   *   while (!ready()) yield G.jobs.sleep(0.25);
   * @param {number} seconds
   * @returns {{jobsWakeAt: number}}
   */
  sleep(seconds) {
    return { jobsWakeAt: now() + Math.max(0, Number(seconds) || 0) * 1000 };
  },

  /**
   * add(generatorFn | generator | fn, {priority=0, key}) → handle {cancel(), done, promise, key}.
   * Higher priority runs first. A new job with the same `key` cancels the pending one.
   * Plain functions are accepted and run as a single step.
   * @param {Function|Generator} work
   * @param {{priority?: number, key?: any}} [opts]
   * @returns {Job}
   */
  add(work, opts) {
    const priority = opts && typeof opts.priority === 'number' ? opts.priority : 0;
    const key = opts ? opts.key : undefined;
    let gen;
    if (typeof work === 'function') {
      if (work instanceof GeneratorFunction) gen = work();
      else
        gen = (function* () {
          work();
        })();
    } else {
      gen = work;
    }
    const job = new Job(gen, priority, key, seqNo++);
    if (key !== undefined && heldKeys.has(key)) job.held = true;
    if (!gen || typeof gen.next !== 'function') {
      reportError(new Error('jobs.add: expected a generator or function'), 'jobs', 'add');
      finish(job, new Error('invalid job'));
      return job;
    }
    if (key !== undefined) {
      const prev = keyed.get(key);
      if (prev) prev.cancel();
      keyed.set(key, job);
    }
    // sorted insert (priority desc, FIFO within a priority)
    let at = queue.length;
    while (at > 0 && queue[at - 1].priority < priority) at--;
    queue.splice(at, 0, job);
    return job;
  },

  /**
   * cancel(key) → true when a pending job with that key was cancelled.
   * @param {any} key
   * @returns {boolean}
   */
  cancel(key) {
    const job = keyed.get(key);
    if (!job) return false;
    job.cancel();
    return true;
  },

  /**
   * has(key) → true while a job with that key is pending.
   * @param {any} key
   * @returns {boolean}
   */
  has(key) {
    return keyed.has(key);
  },

  /**
   * list() → [{key, priority, parked}] of the unfinished jobs, in running order (debug, loading
   * diagnostics; allocates). `parked`: waiting for the next frame or a sleep.
   * @returns {{key: any, priority: number, parked: boolean}[]}
   */
  list() {
    const t = now();
    const out = [];
    for (let i = 0; i < queue.length; i++) {
      const j = queue[i];
      if (!j.done) out.push({ key: j.key, priority: j.priority, parked: j.held || j.wakeRun > runId || j.wakeAt > t });
    }
    return out;
  },

  /**
   * pendingAbove(priority) → number of unfinished jobs with a priority above `priority`
   * (loading screens: "is anything more urgent than the far streaming still queued?").
   * @param {number} priority
   * @returns {number}
   */
  pendingAbove(priority) {
    let n = 0;
    for (let i = 0; i < queue.length; i++) {
      if (queue[i].priority <= priority) break;
      if (!queue[i].done && !queue[i].held) n++;
    }
    return n;
  },

  /** pending → number of unfinished jobs in the queue. */
  get pending() {
    let n = 0;
    for (let i = 0; i < queue.length; i++) if (!queue[i].done && !queue[i].held) n++;
    return n;
  },

  /**
   * hold(keys) — jobs with one of these keys (queued now or added later) are neither run nor
   * counted by `pending` until `release()`: warm-ups that a loading screen must not wait for
   * (main.js holds them until the first frame is drawn). `has(key)` stays true.
   * @param {any[]} keys
   */
  hold(keys) {
    for (const k of keys) heldKeys.add(k);
    for (let i = 0; i < queue.length; i++) if (!queue[i].done && heldKeys.has(queue[i].key)) queue[i].held = true;
  },

  /** release() — ends every hold (see hold); the jobs run in their normal priority order. */
  release() {
    heldKeys.clear();
    for (let i = 0; i < queue.length; i++) queue[i].held = false;
  },

  /**
   * run(budgetMs) → number of jobs still pending. Steps jobs until the budget is exhausted
   * (always performs at least one step when work is pending). Called once per frame by the core.
   * @param {number} budgetMs
   * @returns {number}
   */
  run(budgetMs) {
    const stats = this.stats;
    stats.steps = 0;
    stats.completed = 0;
    if (boostNext !== Infinity && boostNext <= now()) refreshBoost(now());
    if (queue.length === 0) {
      stats.ms = 0;
      return 0;
    }
    const t0 = now();
    if (!inFlush) runId++;
    const deadline = t0 + (budgetMs > 0 ? budgetMs : 0);
    let i = 0;
    while (i < queue.length) {
      const job = queue[i];
      if (job.done) {
        queue.splice(i, 1);
        continue;
      }
      if (job.running || job.held || job.wakeRun > runId || job.wakeAt > t0) {
        // running: re-entrant run()/flush() from inside this job; else parked (NEXT_FRAME / sleep)
        i++;
        continue;
      }
      job.running = true;
      let res = null;
      let failed = null;
      try {
        res = job.gen.next();
      } catch (err) {
        failed = err;
      }
      job.running = false;
      stats.steps++;
      if (failed) {
        reportError(failed, 'jobs', job.key !== undefined ? String(job.key) : 'job');
        finish(job, failed);
        stats.completed++;
      } else if (job.cancelled) {
        // cancelled from inside its own step
        try {
          if (job.gen.return) job.gen.return();
        } catch (err) {
          reportError(err, 'jobs', 'cancel');
        }
      } else if (res.done) {
        finish(job, null);
        stats.completed++;
      } else if (res.value === NEXT_FRAME) {
        job.wakeRun = runId + 1;
      } else if (res.value && typeof res.value === 'object' && typeof res.value.jobsWakeAt === 'number') {
        job.wakeAt = res.value.jobsWakeAt;
      }
      // a step may have queued a higher-priority job: always restart from the front
      i = 0;
      if (now() >= deadline) break;
    }
    // drop finished jobs left at the front
    while (queue.length > 0 && queue[0].done) queue.shift();
    stats.ms = now() - t0;
    return queue.length;
  },

  /**
   * flush(maxMs=Infinity) → number of jobs still pending (0 = everything finished).
   * Runs all queued jobs synchronously (loading screens, teleports, tests).
   * @param {number} [maxMs]
   * @returns {number}
   */
  flush(maxMs = Infinity) {
    const t0 = now();
    let guard = 0;
    // a flush is one frame for NEXT_FRAME: parked jobs wait for the next run() / flush()
    const nested = inFlush;
    if (!nested) runId++;
    inFlush = true;
    try {
      for (;;) {
        let any = false;
        const t = now();
        for (let i = 0; i < queue.length; i++) {
          if (runnable(queue[i], t)) {
            any = true;
            break;
          }
        }
        if (!any) break;
        const left = maxMs - (now() - t0);
        if (left <= 0) break;
        this.run(Math.min(left, 50));
        if (++guard > 1e7) break;
      }
    } finally {
      inFlush = nested;
    }
    return this.pending;
  },

  /**
   * clear() — cancels every pending job.
   */
  clear() {
    for (let i = queue.length - 1; i >= 0; i--) queue[i].cancel();
    queue.length = 0;
    keyed.clear();
  },
});

export default jobs;
