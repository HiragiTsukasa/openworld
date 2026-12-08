// Missions bot: plays story missions / job shifts end-to-end with the debug bot (G.missions.bot():
// each objective type performs its step with debug helpers — teleport, instant entry, damage —
// while the real step logic decides completion). Prints a step log per run and game errors.
//
//   node tools/shot.d/mis_bot.mjs [s01,s02,... | all] [jobs: taxi,pizza,... | alljobs] [--shots]
// Screenshots (with --shots) go to shots/mis_<id>_<n>.png at a few steps of each run.
import { openGame, makeHelpers, formatProblem } from '../lib.mjs';

const args = process.argv.slice(2);
const shots = args.includes('--shots');
const want = args.filter((a) => !a.startsWith('--'));
const STORY = ['s01', 's02', 's03', 's04', 's05', 's06', 's07', 's08', 's09', 's10', 's11', 's12', 's13', 's14'];
const JOBS = ['taxi', 'delivery', 'pizza', 'ambulance', 'fire', 'vigilante', 'garbage', 'bus', 'trucking', 'tow', 'courier', 'fishing', 'farm'];
let missions = [];
let jobs = [];
for (const w of want) {
  if (w === 'all') missions = STORY.slice();
  else if (w === 'alljobs') jobs = JOBS.slice();
  else if (STORY.includes(w)) missions.push(w);
  else if (JOBS.includes(w)) jobs.push(w);
  else if (w.includes(',')) for (const x of w.split(',')) (STORY.includes(x) ? missions : jobs).push(x);
}

const game = await openGame({ params: { test: 1, q: 'low' } });
const h = makeHelpers(game.page);
let failures = 0;

async function runMission(id, k) {
  await h.evalG((G, a) => {
    G.debug.resetState();
    G.debug.seedRandom(100 + a.k);
    G.__misFail = null;
    if (!G.__misHook) {
      G.__misHook = 1;
      G.events.on('mission:fail', (e) => (G.__misFail = e.reason));
    }
    G.missions.results = false;
    for (const d of G.missions.story) if (d.chapter < G.missions.get(a.id).chapter) G.missions.completed.add(d.id);
    return G.missions.start(a.id, { force: true, teleport: true, botChoice: a.choice });
  }, { id, k, choice: id === 's14' || id === 's12' ? k % 2 : 0 });
  const log = [];
  let last = -2;
  let n = 0;
  for (let i = 0; i < 900; i++) {
    const s = await h.evalG(async (G) => {
      const st = G.missions.state();
      if (st.active) G.missions.bot();
      G.debug.advance(0.35, { render: false });
      await new Promise((r) => setTimeout(r, 0));
      return st;
    });
    if (!s.active) break;
    if (s.step !== last) {
      last = s.step;
      log.push(s.step + ':' + s.stepType + (s.objective ? '「' + s.objective + '」' : ''));
      if (shots && n < 4 && !s.waiting) {
        await h.evalG((G) => G.debug.advance(0.2));
        await h.shot('mis_' + id + '_' + n++);
      }
    }
  }
  const end = await h.evalG((G, id) => ({ done: G.missions.isCompleted(id), active: G.missions.active && G.missions.active.id, state: G.missions.state(), fail: G.missions.lastFail, ents: G.missions.run ? G.missions.run.ents.size : 0, ending: G.missions.flags.ending || null, money: G.economy.money, why: G.__misFail }), id);
  if (!end.done) failures++;
  console.log((end.done ? 'PASS ' : 'FAIL ') + id + ' steps=' + log.length + (end.ending ? ' ending=' + end.ending : '') + (end.done ? '' : ' reason=' + end.why + ' at step ' + end.state.step));
  if (!end.done || process.env.MIS_VERBOSE) console.log('   ' + log.join('\n   '));
  if (end.active) await h.evalG((G) => G.missions.abort());
}

async function runJob(id, k) {
  const ok = await h.evalG((G, a) => {
    G.debug.resetState();
    G.debug.seedRandom(300 + a.k);
    G.missions.results = false;
    // start at the job's depot (or here for road jobs)
    const d = G.missions.jobs.depotOf(a.id);
    if (d) G.debug.teleport(d.x + 4, d.z + 4);
    return G.missions.startJob(a.id, { spawn: true });
  }, { id, k });
  if (!ok) {
    failures++;
    console.log('FAIL job ' + id + ' did not start');
    return;
  }
  const log = [];
  let lastT = -1;
  for (let i = 0; i < 700; i++) {
    const s = await h.evalG(async (G) => {
      const st = G.missions.state();
      if (st.job && !(st.job.gap > 0)) G.missions.bot();
      G.debug.advance(0.35, { render: false });
      await new Promise((r) => setTimeout(r, 0));
      return G.missions.state();
    });
    if (!s.job) break;
    if (s.job.tasks !== lastT) {
      lastT = s.job.tasks;
      log.push('tasks=' + s.job.tasks + ' streak=' + s.job.streak + ' lvl=' + s.job.level + ' ¥' + s.job.earned);
      if (shots && s.job.tasks === 1) await h.shot('mis_job_' + id);
    }
    if (s.job.tasks >= 3) break;
  }
  const end = await h.evalG((G) => {
    const st = G.missions.state();
    G.missions.endJob('abort');
    return { st, after: G.missions.state(), ents: G.missions.run ? G.missions.run.ents.size : 0 };
  });
  const tasks = end.st.job ? end.st.job.tasks : 0;
  const pass = tasks >= 3 && !end.after.job && !end.after.active;
  if (!pass) failures++;
  console.log((pass ? 'PASS' : 'FAIL') + ' job ' + id + ' tasks=' + tasks + ' fails=' + (end.st.job ? end.st.job.fails : '?') + ' earned=' + (end.st.job ? end.st.job.earned : 0) + (pass ? '' : ' obj=' + end.st.objective + ' / ' + end.st.sub));
  if (!pass || process.env.MIS_VERBOSE) console.log('   ' + log.join('\n   '));
}

let k = 0;
for (const id of missions) await runMission(id, k++);
for (const id of jobs) await runJob(id, k++);
const errs = await h.errors();
for (const e of errs) console.log('GAME ERR', e.msg, (e.stack || '').split('\n').slice(0, 4).join(' | '));
for (const p of game.problems.slice(0, 10)) console.log('PROBLEM', formatProblem(p).slice(0, 400));
console.log(failures ? failures + ' FAILED' : 'ALL PASSED');
await game.close();
process.exit(failures ? 1 : 0);
