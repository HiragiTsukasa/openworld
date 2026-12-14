// MUGEN CITY — build script.
//
//   node build.mjs            → dist/index.html  (minified release, single self-contained file)
//                               dist/dev.html    (unminified, keepNames, readable stack traces)
//                               dist/artifact.html (fragment: <title> + <style> + markup + script,
//                                                   no doctype/html/head/body — for iframe hosts)
//   node build.mjs --uitest   → dist/uitest.html  (only this file: the UI test room, a minified
//                               fragment like artifact.html titled UIテストルーム; see
//                               tools/uitest/README.md). `--out <path>` writes it elsewhere,
//                               `--debug` keeps it unminified with readable names.
//
// Everything is inlined (classic <script>, no modules, no fetch) so the files work from file://.

import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { bakeState } from './tools/worldbake.hash.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist');
const BUNDLE_MARK = '/*__BUNDLE__*/';

function kb(bytes) {
  return (bytes / 1024).toFixed(1).padStart(9) + ' kB';
}

/**
 * The height-synthesis worker (src/world/hf_worker.js) as one self-contained script. It is
 * embedded as a string (see workerSourcePlugin) and started from a Blob, so the page still
 * loads nothing.
 */
async function bundleWorker(dev, uitest) {
  const result = await build({
    entryPoints: [path.join(SRC, 'world', 'hf_worker.js')],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    charset: 'utf8',
    legalComments: 'none',
    minify: !dev,
    treeShaking: true,
    define: defines(dev, uitest),
    logLevel: 'warning',
  });
  return result.outputFiles[0].text;
}

/** replaces src/world/hf_worker_src.js (a null stub in the repository) with the worker bundle */
function workerSourcePlugin(code) {
  return {
    name: 'hf-worker-source',
    setup(b) {
      b.onLoad({ filter: /[\\/]world[\\/]hf_worker_src\.js$/ }, () => ({
        contents: 'export const HF_WORKER_SRC = ' + JSON.stringify(code) + ';',
        loader: 'js',
      }));
    },
  };
}

/**
 * The world bake (src/world/worldbake_data.js, recorded by `npm run bake`) is only embedded when
 * it was recorded from the current generator sources; a stale one is replaced by `null` and the
 * game generates the world at run time (slower boot, same world).
 */
function worldBakePlugin(fresh) {
  return {
    name: 'world-bake',
    setup(b) {
      if (fresh) return;
      b.onLoad({ filter: /[\\/]world[\\/]worldbake_data\.js$/ }, () => ({
        contents: 'export const WORLD_BAKE = null;',
        loader: 'js',
      }));
    },
  };
}

/** compile-time constants: __DEV__ (dist/dev.html), __UITEST__ (the UI test room build only) */
function defines(dev, uitest) {
  return { __DEV__: dev ? 'true' : 'false', __UITEST__: uitest ? 'true' : 'false' };
}

async function bundle(dev, bakeFresh, uitest = false, minify = !dev) {
  const worker = await bundleWorker(dev, uitest);
  const result = await build({
    plugins: [workerSourcePlugin(worker), worldBakePlugin(bakeFresh)],
    entryPoints: [path.join(SRC, 'main.js')],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    charset: 'utf8',
    legalComments: 'none',
    minify,
    keepNames: !minify,
    treeShaking: true,
    define: defines(dev, uitest),
    logLevel: 'warning',
  });
  let code = result.outputFiles[0].text;
  if (dev) code += '\n//# sourceURL=mugen-city.dev.js\n';
  return code;
}

/** Makes JS safe to place inside an inline <script> element. */
function escapeInlineScript(code) {
  const escaped = code.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
  // the replacements only touch string / regex / comment contexts; prove the result still parses
  new vm.Script(escaped, { filename: 'bundle.js' });
  return escaped;
}

function extract(template, re, what) {
  const m = re.exec(template);
  if (!m) throw new Error('src/index.html: cannot find ' + what);
  return m[1];
}

function fullPage(template, code) {
  if (!template.includes(BUNDLE_MARK)) throw new Error('src/index.html: missing ' + BUNDLE_MARK);
  // function replacer: `$` sequences in the bundle must not be interpreted
  return template.replace(BUNDLE_MARK, () => code);
}

function fragmentPage(template, code, titleOverride) {
  const title = titleOverride || extract(template, /<title>([\s\S]*?)<\/title>/i, '<title>');
  const style = extract(template, /<style>([\s\S]*?)<\/style>/i, '<style>');
  const body = extract(template, /<!--BODY-->([\s\S]*?)<!--\/BODY-->/, '<!--BODY--> markers').trim();
  const html = '<title>' + title + '</title>\n<style>' + style + '</style>\n' + body + '\n<script>' + code + '</script>\n';
  if (/<!doctype|<html[\s>]|<head[\s>]|<body[\s>]/i.test(html.slice(0, html.indexOf('<script>')))) {
    throw new Error('artifact fragment must not contain doctype/html/head/body tags');
  }
  return html;
}

function parseCli(argv) {
  const o = { uitest: false, debug: false, out: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--uitest') o.uitest = true;
    else if (a === '--debug') o.debug = true;
    else if (a === '--out' && i + 1 < argv.length) o.out = argv[++i];
    else if (a.startsWith('--out=')) o.out = a.slice(6);
    else throw new Error('unknown argument ' + a + ' (known: --uitest, --out <path>, --debug)');
  }
  if ((o.out || o.debug) && !o.uitest) throw new Error('--out / --debug only apply to --uitest');
  return o;
}

/** the UI test room: one fragment page (like artifact.html) with the room compiled in */
async function buildUitest(template, bake, cli, t0) {
  const code = escapeInlineScript(await bundle(false, bake.fresh, true, !cli.debug));
  const html = fragmentPage(template, code, 'UIテストルーム');
  const out = cli.out ? path.resolve(cli.out) : path.join(DIST, 'uitest.html');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, html);
  console.log('  ' + path.relative(ROOT, out).padEnd(19) + kb(Buffer.byteLength(html)));
  console.log('build ok in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
}

async function main() {
  const t0 = Date.now();
  const cli = parseCli(process.argv.slice(2));
  const template = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
  fs.mkdirSync(DIST, { recursive: true });

  const bake = bakeState(ROOT);
  if (!bake.fresh) {
    console.warn('  WARNING: the world bake is ' + (bake.have ? 'STALE (recorded from ' + bake.have + ', sources are ' + bake.hash + ')' : 'missing') + ': built WITHOUT it — the island is generated at boot (≈ +9 s on a phone). Run `npm run bake`.');
  }
  if (cli.uitest) return buildUitest(template, bake, cli, t0);
  const [devCode, relCode] = await Promise.all([bundle(true, bake.fresh), bundle(false, bake.fresh)]);
  const dev = escapeInlineScript(devCode);
  const rel = escapeInlineScript(relCode);

  const outputs = [
    ['dev.html', fullPage(template, dev)],
    ['index.html', fullPage(template, rel)],
    ['artifact.html', fragmentPage(template, rel)],
  ];
  for (const [name, html] of outputs) {
    fs.writeFileSync(path.join(DIST, name), html);
    console.log('  dist/' + name.padEnd(14) + kb(Buffer.byteLength(html)));
  }
  console.log('build ok in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
