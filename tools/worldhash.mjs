// MUGEN CITY — world fingerprint tool.
//
// The island (heights, roads, lanes, sidewalks, lots, POIs, districts, water, map image) is
// generated deterministically from CONFIG.WORLD_SEED; saves and ~45 smoke scenarios pin world
// positions. This tool reduces the whole generated world to a table of hashes so that any
// optimisation of the generator can prove it did not change the world.
//
//   node tools/worldhash.mjs                       run the world modules directly in Node (no
//                                                  browser, ~15 s) and print the fingerprint
//   node tools/worldhash.mjs --out base            write base.json (+ base.heights.bin)
//   node tools/worldhash.mjs --compare base.json   compare with a stored fingerprint: exit 0 when
//                                                  identical, else list the differing fields and
//                                                  max |Δheight| (exit 1)
//   node tools/worldhash.mjs --browser [--file dist/dev.html]
//                                                  the same through a real boot of a built page
//                                                  (adds the map image and G.debug test spots)
//   --nobake        browser run with `?bake=0`: the world is generated at run time instead of
//                   restored from the world bake (src/world/worldbake_data.js). Both ways must
//                   give the same fingerprint.
//   --bake          Node run that uses the world bake (default: off — the bake holds Chromium's
//                   floats, a Node run fingerprints Node's own generator)
//   --src <dir>     Node run of another source tree (e.g. a worktree of the base commit)
//   --time          print init timings / heap of the Node run
//
// The Node run and the browser run hash the same public API (tools/worldhash.fp.js); sections
// `internal` (raw height / coast / region grids) exist only in the Node run, `map` and `spots`
// only in the browser run. A comparison only covers sections present on both sides.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fingerprint } from './worldhash.fp.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

function parse(argv) {
  const f = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) f[k] = argv[++i];
    else f[k] = true;
  }
  return f;
}

async function runNode(src, keys, timing, useBake) {
  const u = (p) => pathToFileURL(path.join(src, p)).href;
  const t0 = performance.now();
  // (the bake holds what Chromium generates; Node's own generator is what a Node run fingerprints)
  if (!useBake) globalThis.__WORLD_BAKE_OFF = true;
  const { G } = await import(u('src/core/game.js'));
  await import(u('src/core/jobs.js'));
  await import(u('src/world/worldmap.js'));
  await import(u('src/world/roads.js'));
  const HF = await import(u('src/world/heightfield.js'));
  const t1 = performance.now();
  await G.world.init();
  const t2 = performance.now();
  await G.roads.init();
  const t3 = performance.now();
  if (G.errors && G.errors.length) throw new Error('errors during init: ' + JSON.stringify(G.errors.slice(0, 3)));
  if (timing) {
    if (global.gc) global.gc();
    const m = process.memoryUsage();
    console.log('node run: import ' + (t1 - t0).toFixed(0) + ' ms, world.init ' + (t2 - t1).toFixed(0) + ' ms, roads.init ' + (t3 - t2).toFixed(0) + ' ms, heapUsed ' + (m.heapUsed / 1048576).toFixed(1) + ' MB, arrayBuffers ' + (m.arrayBuffers / 1048576).toFixed(1) + ' MB');
  }
  const st = HF.state;
  const internal = {};
  for (const k of ['H', 'coast', 'lake', 'dist', 'district', 'ch']) if (st[k]) internal[k] = st[k];
  const fp = fingerprint(G, { keys, internal });
  if (timing) console.log('fingerprint ' + (performance.now() - t3).toFixed(0) + ' ms');
  return fp;
}

async function runBrowser(file, keys, nobake) {
  const lib = await import('./lib.mjs');
  const game = await lib.openGame({ file, params: { test: 1, q: 'low', bake: nobake ? 0 : undefined }, readyTimeout: 600000 });
  try {
    const bake = await game.page.evaluate(() => (window.__game.world.genInfo && window.__game.world.genInfo.bake) || null);
    console.error('world bake: ' + (bake ? (bake.used && bake.net && bake.lots ? 'used' : 'NOT used (' + (bake.reason || 'partly') + ')') : 'n/a'));
    const src = fingerprint.toString();
    const fp = await game.page.evaluate('(' + src + ')(window.__game, ' + JSON.stringify({ keys, map: true, spots: true }) + ')');
    const errs = await game.page.evaluate(() => (window.__game.debug && window.__game.debug.errors ? window.__game.debug.errors.length : 0));
    if (errs || game.problems.length) console.error('WARNING: page problems ' + game.problems.length + ', G.debug.errors ' + errs);
    return fp;
  } finally {
    await game.close();
  }
}

function flatten(hashes) {
  const m = new Map();
  for (const sec of Object.keys(hashes)) for (const k of Object.keys(hashes[sec])) m.set(sec + '.' + k, hashes[sec][k]);
  return m;
}

function readHeights(file) {
  if (!fs.existsSync(file)) return null;
  const buf = fs.readFileSync(file);
  const n = new Uint32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + 12));
  const f = new Float64Array(buf.buffer.slice(buf.byteOffset + 16, buf.byteOffset + 16 + (n[0] + n[1] + n[2]) * 8));
  return { grid64: f.subarray(0, n[0]), pts: f.subarray(n[0], n[0] + n[1]), ptsXZ: f.subarray(n[0] + n[1]) };
}

function writeHeights(file, h) {
  const n = new Uint32Array([h.grid64.length, h.pts.length, h.ptsXZ.length, 0]);
  const f = new Float64Array(n[0] + n[1] + n[2]);
  f.set(h.grid64, 0);
  f.set(h.pts, n[0]);
  f.set(h.ptsXZ, n[0] + n[1]);
  fs.writeFileSync(file, Buffer.concat([Buffer.from(n.buffer), Buffer.from(f.buffer)]));
}

function maxDelta(a, b) {
  if (!a || !b || a.length !== b.length) return NaN;
  let m = 0;
  let at = -1;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > m || d !== d) {
      m = d;
      at = i;
    }
  }
  return { max: m, at };
}

async function main() {
  const flags = parse(process.argv.slice(2));
  let base = null;
  let baseFile = null;
  if (flags.compare) {
    baseFile = path.resolve(String(flags.compare));
    base = JSON.parse(fs.readFileSync(baseFile, 'utf8'));
  }
  const keys = base ? base.keys : undefined;
  const fp = flags.browser
    ? await runBrowser(typeof flags.file === 'string' ? path.resolve(flags.file) : 'dev.html', keys, !!flags.nobake)
    : await runNode(typeof flags.src === 'string' ? path.resolve(flags.src) : ROOT, keys, !!flags.time, !!flags.bake);
  const heights = fp.heights;
  delete fp.heights;
  fp.mode = flags.browser ? 'browser' : 'node';

  if (flags.out) {
    const out = path.resolve(String(flags.out).replace(/\.json$/, '') + '.json');
    fs.writeFileSync(out, JSON.stringify(fp, null, 1));
    writeHeights(out.replace(/\.json$/, '.heights.bin'), heights);
    console.log('wrote ' + out);
  }
  const flat = flatten(fp.hashes);
  if (!base) {
    if (!flags.out || flags.print) for (const [k, v] of flat) console.log(k.padEnd(34) + v);
    console.log('counts ' + JSON.stringify(fp.counts));
    return 0;
  }
  const bflat = flatten(base.hashes);
  const diff = [];
  let common = 0;
  for (const [k, v] of bflat) {
    if (!flat.has(k)) continue;
    common++;
    if (flat.get(k) !== v) diff.push(k);
  }
  const only = [];
  for (const k of flat.keys()) if (!bflat.has(k) && !/^(internal|map|spots)\./.test(k)) only.push(k);
  for (const k of bflat.keys()) if (!flat.has(k) && !/^(internal|map|spots)\./.test(k)) only.push(k);
  for (const k of Object.keys(base.counts)) if (fp.counts[k] !== base.counts[k]) diff.push('count ' + k + ' ' + base.counts[k] + ' → ' + fp.counts[k]);
  if (!diff.length && !only.length) {
    console.log('IDENTICAL: ' + common + ' hashes match ' + path.basename(baseFile) + ' (' + base.mode + ' → ' + fp.mode + ')');
    return 0;
  }
  console.log('DIFFERENT from ' + path.basename(baseFile) + ': ' + diff.length + ' of ' + common + ' fields differ');
  for (const k of diff) console.log('  ' + k);
  if (only.length) console.log('  fields present on one side only: ' + only.join(', '));
  const bh = readHeights(baseFile.replace(/\.json$/, '.heights.bin'));
  if (bh) {
    const g = maxDelta(bh.grid64, heights.grid64);
    console.log('  max |Δheight| 64 m grid: ' + (g && g.max !== undefined ? g.max + ' (index ' + g.at + ')' : 'n/a'));
    const same = bh.ptsXZ.length === heights.ptsXZ.length && maxDelta(bh.ptsXZ, heights.ptsXZ).max === 0;
    const p = same ? maxDelta(bh.pts, heights.pts) : null;
    console.log('  max |Δheight| sample points: ' + (p ? p.max + ' (point ' + p.at + ': ' + heights.ptsXZ[p.at * 2] + ', ' + heights.ptsXZ[p.at * 2 + 1] + ')' : 'n/a (sample points differ: the road network or lots changed)'));
  }
  return 1;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err && err.stack ? err.stack : err);
    process.exit(2);
  },
);
