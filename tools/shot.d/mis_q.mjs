// Missions dev helper: node tools/shot.d/mis_q.mjs <file.js> ['{"param":1}']
// Evaluates the file body (async function body with `G`) in the test build and prints the JSON
// result plus any game errors. Used while developing missions / jobs / news.
import fs from 'node:fs';
import { openGame, makeHelpers, formatProblem } from '../lib.mjs';

const src = fs.readFileSync(process.argv[2], 'utf8');
const extra = process.argv[3] ? JSON.parse(process.argv[3]) : {};
const game = await openGame({ params: Object.assign({ test: 1, q: 'low' }, extra) });
const h = makeHelpers(game.page);
game.page.on('console', (m) => {
  if (m.type() === 'log' && String(m.text()).startsWith('[mis]')) console.log(m.text());
});
try {
  const r = await h.evalG(src);
  console.log(JSON.stringify(r, null, 1));
} catch (e) {
  console.log('ERR', e.message);
}
const errs = await h.errors();
for (const e of errs) console.log('GAME ERR', e.msg, (e.stack || '').split('\n').slice(0, 5).join(' | '));
for (const p of game.problems.slice(0, 10)) console.log('PROBLEM', formatProblem(p).slice(0, 500));
await game.close();
