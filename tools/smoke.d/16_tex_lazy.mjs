// Lazy texture sets and cold jumps (tex module): in the real game a texture set is generated when
// something draws it. A cold jump (G.chunks.ensureLoadedAround behind every teleport, respawn and
// fast travel) must not show the flat placeholders: the sets drawn around the arrival point are
// finished before the call returns (G.textures.completeNear, nearest first, inside a wall-clock
// budget), the rest arrives through a rush on a raised job budget (G.textures.rush,
// G.jobs.boost('tex')), and fades wait for G.textures.settled().
// The smoke runs eager (?test=1), so the scenario switches lazy mode on and puts generated sets
// back to their placeholder (G.textures.invalidate).

export const timeout = 480;

const NEON = { x: 1056.43, z: 141.82 };
const AWAY = { x: -1810.98, z: -5104.8 };

export default async (page, h) => {
  // ---- warm: the destination once, eager ------------------------------------------------------
  const warm = await h.evalG((G, a) => {
    G.player.teleport(a.x, NaN, a.z);
    G.debug.advance(0.2, { render: true });
    const T = G.textures;
    const keys = T.keys.filter((k) => /^(facade_|roof_|wood|plaster|tiles|concrete|brick|metal)/.test(k) && T.ready(k));
    return { lazy: T.lazy, keys, arrival: Object.assign({}, G.chunks.arrival), pending: T.visiblePending(), apis: ['completeNear', 'wanted', 'rush', 'settled', 'invalidate'].filter((n) => typeof T[n] !== 'function') };
  }, NEON);
  h.log('warm: ' + warm.keys.length + ' building keys generated, arrival ' + JSON.stringify(warm.arrival));
  h.assert(warm.apis.length === 0, 'G.textures has completeNear / wanted / rush / settled / invalidate (missing: ' + warm.apis.join(',') + ')');
  h.assert(warm.lazy === false, 'test mode is eager (G.textures.lazy === false)');
  h.assert(warm.keys.length >= 6, 'the neon district generated building sets (' + warm.keys.length + ')');
  h.assert(warm.pending === 0, 'eager mode: nothing pending after the teleport (' + warm.pending + ')');
  h.assert(warm.arrival.radius >= 40 && warm.arrival.nearMs >= 300 && warm.arrival.rush >= 2, 'G.chunks.arrival holds the arrival budget');

  try {
    // ---- 1. default budget: the near sets exist when the teleport returns -----------------------
    const cold = await h.evalG(
      (G, a) => {
        const T = G.textures;
        G.player.teleport(a.away.x, NaN, a.away.z);
        T.lazy = true;
        const invalidated = T.invalidate(a.keys);
        const stillReady = a.keys.filter((k) => T.ready(k)).length;
        const gen0 = T.stats().generations;
        const t0 = performance.now();
        G.player.teleport(a.neon.x, NaN, a.neon.z);
        const ms = Math.round(performance.now() - t0);
        const wanted = T.wanted(a.neon.x, a.neon.z);
        const r = G.chunks.arrival.radius;
        const out = {
          invalidated, stillReady, ms,
          made: a.keys.filter((k) => T.ready(k)),
          generations: T.stats().generations - gen0,
          near: wanted.filter((e) => e.dist <= r).map((e) => e.key),
          far: wanted.length,
          pending0: T.visiblePending(),
          rushing: T.rushing,
          frames: -1,
        };
        // the rest: a bounded number of frames
        for (let i = 0; i <= 240; i++) {
          if (T.visiblePending() === 0 && T.pending === 0) {
            out.frames = i;
            break;
          }
          G.frame(1 / 60, false);
        }
        out.pendingEnd = T.visiblePending();
        return out;
      },
      { keys: warm.keys, neon: NEON, away: AWAY }
    );
    h.log('cold jump: ' + JSON.stringify(cold));
    h.assert(cold.invalidated >= 6 && cold.stillReady === 0, 'invalidate() put the sets back to their placeholder (' + cold.invalidated + ', still ready ' + cold.stillReady + ')');
    h.assert(cold.made.length >= 3 && cold.generations >= 3, 'the teleport generated the sets its arrival scene draws (' + cold.made.join(' ') + ')');
    h.assert(cold.near.length === 0, 'no set within the arrival radius is missing when teleport() returns (' + cold.near.join(' ') + ')');
    h.assert(cold.rushing, 'a rush is on after the jump');
    h.assert(cold.frames >= 0 && cold.frames <= 240 && cold.pendingEnd === 0, 'visiblePending() reaches 0 within 240 frames (' + cold.frames + ')');
    h.assert(cold.ms < 60000, 'teleport returned (' + cold.ms + ' ms)');

    // ---- 2. no synchronous budget: the rush brings the sets on a raised job budget ---------------
    const rush = await h.evalG(
      async (G, a) => {
        const T = G.textures;
        const A = G.chunks.arrival;
        G.player.teleport(a.away.x, NaN, a.away.z);
        T.invalidate(a.keys);
        const keep = Object.assign({}, A);
        A.ms = A.nearMs = A.frameMs = 0;
        G.player.teleport(a.neon.x, NaN, a.neon.z);
        Object.assign(A, keep);
        const out = { pending0: T.visiblePending(), rushing: T.rushing, boostMax: 0, frames: -1, backlog: G.jobs.boosted('backlog') };
        // a fade would wait for this
        const settled = T.settled(20);
        for (let i = 0; i <= 900; i++) {
          if (G.jobs.boostMs > out.boostMax) out.boostMax = G.jobs.boostMs;
          if (T.visiblePending() === 0 && T.pending === 0) {
            out.frames = i;
            break;
          }
          G.frame(1 / 60, false);
        }
        out.settled = await settled;
        out.near = T.wanted(a.neon.x, a.neon.z).length;
        // the boost goes when nothing is left, the rush after its lookout time
        const t0 = performance.now();
        while (performance.now() - t0 < 6000 && (T.rushing || G.jobs.boosted('tex'))) {
          await new Promise((r) => setTimeout(r, 50));
          G.frame(1 / 60, false);
        }
        out.rushEnd = !T.rushing;
        out.boostEnd = G.jobs.boosted('tex') ? G.jobs.boostMs : 0;
        return out;
      },
      { keys: warm.keys, neon: NEON, away: AWAY }
    );
    h.log('rush: ' + JSON.stringify(rush));
    h.assert(rush.pending0 >= 2, 'without the synchronous budget sets are pending when teleport() returns (' + rush.pending0 + ')');
    h.assert(rush.rushing && rush.boostMax >= 8, 'the rush raises the job budget (boostMs ' + rush.boostMax + ')');
    h.assert(rush.frames > 0 && rush.frames <= 900, 'the rush finishes every visible set within 900 frames (' + rush.frames + ')');
    h.assert(rush.settled === 0 && rush.near === 0, 'settled() resolves with 0 once nothing is pending (' + rush.settled + ')');
    h.assert(rush.rushEnd && rush.boostEnd === 0, 'rush and boost end by themselves (rushing ' + !rush.rushEnd + ', boost ' + rush.boostEnd + ')');

    // ---- 2b. generated, but dropped before the first upload: such a set shows its placeholder too --
    // (a set made for a scene that was never drawn — behind the loading screen, behind the camera —
    // loses its pixels in trim(); `generated` stays true)
    const dropped = await h.evalG(
      (G, a) => {
        const T = G.textures;
        const A = G.chunks.arrival;
        G.player.teleport(a.away.x, NaN, a.away.z);
        T.invalidate(a.keys);
        T.complete(a.keys); // pixels on the CPU, no frame drew them …
        T.trim(true); // … and gone again
        const out = { ready: a.keys.filter((k) => T.ready(k)).length, frames: -1 };
        const gen0 = T.stats().generations;
        const keep = Object.assign({}, A);
        A.ms = A.nearMs = A.frameMs = 0;
        G.player.teleport(a.neon.x, NaN, a.neon.z);
        Object.assign(A, keep);
        out.pending0 = T.visiblePending();
        out.wanted0 = T.wanted(a.neon.x, a.neon.z).length;
        for (let i = 0; i <= 900; i++) {
          if (T.visiblePending() === 0 && T.pending === 0) {
            out.frames = i;
            break;
          }
          G.frame(1 / 60, false);
        }
        out.generations = T.stats().generations - gen0;
        out.wanted1 = T.wanted(a.neon.x, a.neon.z).length;
        return out;
      },
      { keys: warm.keys, neon: NEON, away: AWAY }
    );
    h.log('dropped before upload: ' + JSON.stringify(dropped));
    h.assert(dropped.ready === warm.keys.length, 'sets that lost their pixels before the first upload still count as generated (' + dropped.ready + ')');
    h.assert(dropped.pending0 >= 2 && dropped.wanted0 >= 2, 'visiblePending() / wanted() see them as missing (' + dropped.pending0 + ', ' + dropped.wanted0 + ')');
    h.assert(dropped.frames > 0 && dropped.frames <= 900 && dropped.generations >= 2 && dropped.wanted1 === 0, 'the rush regenerates and uploads them (' + dropped.frames + ' frames, ' + dropped.generations + ' generations)');

    // ---- 3. boost sources do not overwrite each other ------------------------------------------
    const boost = await h.evalG(async (G) => {
      const J = G.jobs;
      // (the rush of the step before ends first: its boost would hide the smaller requests below)
      const t0 = performance.now();
      while (performance.now() - t0 < 6000 && (G.textures.rushing || J.boosted('tex'))) {
        await new Promise((r) => setTimeout(r, 50));
        G.frame(1 / 60, false);
      }
      const before = J.boostMs;
      J.boost('a', 4);
      J.boost('b', 9, 0.15);
      const both = J.boostMs;
      J.boost('b', 0);
      const one = J.boostMs;
      J.boost('b', 9, 0.15);
      await new Promise((r) => setTimeout(r, 260));
      const expired = [J.boosted('b'), J.boostMs];
      J.boostMs = 7; // the anonymous source
      const legacy = J.boostMs;
      J.boostMs = 0;
      J.boost('a', 0);
      return { before, both, one, expired, legacy, after: J.boostMs };
    });
    h.log('boost: ' + JSON.stringify(boost));
    h.assert(boost.before < 4, 'no boost is left once the rush is over (' + boost.before + ')');
    h.assert(boost.both === Math.max(9, boost.before) && boost.one === Math.max(4, boost.before), 'boostMs is the largest live request');
    h.assert(boost.expired[0] === false && boost.expired[1] === Math.max(4, boost.before), 'a timed boost expires');
    h.assert(boost.legacy >= 7 && boost.after === boost.before, 'assigning boostMs still works; sources clear');
  } finally {
    // eager again, every set this scenario touched generated (later scenarios expect final textures)
    await h.evalG((G, keys) => {
      const T = G.textures;
      T.lazy = false;
      T.complete(keys);
      G.debug.advance(0.1, { render: true });
    }, warm.keys);
  }
  const end = await h.evalG((G, keys) => ({ lazy: G.textures.lazy, ready: keys.filter((k) => G.textures.ready(k)).length, pending: G.textures.visiblePending(), rushing: G.textures.rushing }), warm.keys);
  h.assert(end.lazy === false && end.ready === warm.keys.length && end.pending === 0, 'eager mode restored, every set generated again (' + JSON.stringify(end) + ')');
};
