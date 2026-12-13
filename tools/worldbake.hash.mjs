// MUGEN CITY — which sources the world bake depends on (shared by build.mjs and tools/worldbake.mjs).
//
// bakeSourceHash(root) → hex string over the generator sources (comments / formatting do not
// count: the files are hashed minified) and the CONFIG values they read. A bake recorded from
// other sources is stale: the build leaves it out and the game generates the world at run time.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { transformSync } from 'esbuild';

/** the recorded data (repository-relative) */
export const BAKE_DATA_FILE = 'src/world/worldbake_data.js';

/** everything the road network (stage 1) and the lots are a function of */
export const BAKE_SOURCES = [
  'src/core/rng.js',
  'src/world/island.js',
  'src/world/heightfield.js',
  'src/world/wnoise.js',
  'src/world/geo2d.js',
  'src/world/roadgraph.js',
  'src/world/roadplan.js',
  'src/world/roadnet.js',
  'src/world/segstore.js',
  'src/world/lots.js',
  'src/world/worldmap.js',
  'src/world/bake.js',
];

const CONFIG_KEYS = ['WORLD_SEED', 'WORLD_SIZE', 'WORLD_HALF', 'CHUNK', 'SEA_LEVEL'];

export function bakeSourceHash(root) {
  const h = crypto.createHash('sha256');
  for (const f of BAKE_SOURCES) {
    const code = fs.readFileSync(path.join(root, f), 'utf8');
    h.update(f + '\n' + transformSync(code, { minify: true, loader: 'js', target: 'es2020', charset: 'utf8' }).code + '\n');
  }
  const cfg = fs.readFileSync(path.join(root, 'src/core/config.js'), 'utf8');
  for (const k of CONFIG_KEYS) {
    const m = new RegExp('\\b' + k + '\\s*:\\s*([^,\\n]+)').exec(cfg);
    if (!m) throw new Error('worldbake: CONFIG.' + k + ' not found in src/core/config.js');
    h.update(k + '=' + m[1].trim() + '\n');
  }
  return h.digest('hex').slice(0, 16);
}

/** bakeState(root) → {hash, have, fresh}: the source hash, the hash stored in the data file (or null), equal? */
export function bakeState(root) {
  const hash = bakeSourceHash(root);
  let have = null;
  try {
    const m = /"src":"([0-9a-f]+)"/.exec(fs.readFileSync(path.join(root, BAKE_DATA_FILE), 'utf8').slice(0, 2000));
    have = m ? m[1] : null;
  } catch (_) {
    have = null;
  }
  return { hash, have, fresh: have === hash };
}
