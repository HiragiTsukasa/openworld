// Missions screenshots: giver + offer dialog, objective HUD / markers during a race, stealth,
// rings, heli lift, a job shift, results / fail screens and the ミッション phone app.
//   node tools/shot.d/mis_shots.mjs [scene,...]   → shots/misv_<scene>.png
import { openGame, makeHelpers, formatProblem } from '../lib.mjs';

const only = process.argv[2] ? process.argv[2].split(',') : null;
const game = await openGame({ params: { test: 1, q: 'medium' } });
const h = makeHelpers(game.page);

async function reset(seed) {
  await h.evalG((G, s) => {
    if (G.missions.run) G.missions.abort();
    if (G.ui.activeDialog) G.ui.activeDialog.choose(0);
    G.debug.resetState();
    G.debug.seedRandom(s);
    G.missions.results = true;
    if (G.phone.isOpen) G.phone.close();
  }, seed || 7);
}

/** start a mission and let the bot play until step `idx` begins (dialogs answered) */
async function startAt(id, idx, choice) {
  await h.evalG((G, a) => {
    for (const d of G.missions.story) if (d.chapter < G.missions.get(a.id).chapter) G.missions.completed.add(d.id);
    G.missions.start(a.id, { force: true, teleport: true, botChoice: a.choice || 0 });
  }, { id, choice });
  for (let i = 0; i < 400; i++) {
    const s = await h.evalG(async (G, idx) => {
      const st = G.missions.state();
      if (!st.active || (st.step >= idx && !st.waiting)) return st;
      G.missions.bot();
      G.debug.advance(0.3, { render: false });
      await new Promise((r) => setTimeout(r, 0));
      return null;
    }, idx);
    if (s) return s;
  }
  return null;
}

const scenes = {
  async giver() {
    await reset(3);
    await h.evalG((G) => {
      const p = G.world.pois.find((q) => q.type === 'mission_giver' && q.data && q.data.npc === 'racer');
      G.missions.completed.add('s01');
      G.events.emit('debug:refresh');
      const yaw = p.yaw || 0;
      // stand to one side so the giver is not hidden behind the player
      const a = yaw + 0.55;
      G.debug.teleport(p.x + Math.sin(a) * 5.5, p.z + Math.cos(a) * 5.5);
      G.player.yaw = a + Math.PI;
      if (G.cameraRig) G.cameraRig.yaw = a + Math.PI - 0.12;
    });
    await h.evalG((G) => G.missions.retry && G.debug.advance(2.5));
  },
  async offer() {
    await h.evalG((G) => {
      G.missions.offer('s02');
    });
    await h.advance(1.5);
  },
  async race() {
    await reset(11);
    await startAt('s02', 3);
    await h.evalG((G) => {
      G.debug.advance(1.2);
      // drive towards the first checkpoint a bit
      const r = G.missions.run;
      const c = r && r.st && r.st.cps && r.st.cps[0];
      if (c && G.player.vehicle) {
        const v = G.player.vehicle;
        const dx = c.x - v.pos.x;
        const dz = c.z - v.pos.z;
        const L = Math.hypot(dx, dz) || 1;
        v.setTransform(v.pos.x + (dx / L) * 25, v.pos.y + 0.3, v.pos.z + (dz / L) * 25, Math.atan2(dx, dz));
      }
      G.debug.advance(1.5);
    });
  },
  async stealth() {
    await reset(5);
    await startAt('s05', 1);
    await h.evalG((G) => {
      const r = G.missions.run;
      const g = r.group('guards')[0];
      const y = r.pos.yard;
      if (G.player.vehicle) G.player.exitVehicle({ instant: true });
      // stand in front of a guard: the detection meter fills
      if (g) {
        const yaw = g.yaw || 0;
        G.debug.teleport(g.pos.x + Math.sin(yaw) * 13, g.pos.z + Math.cos(yaw) * 13);
        G.player.yaw = yaw + Math.PI;
        if (G.cameraRig) G.cameraRig.yaw = yaw + Math.PI;
      } else G.debug.teleport(y.x, y.z);
      G.debug.advance(0.3);
    });
  },
  async rings() {
    await reset(9);
    await startAt('s10', 3);
    await h.evalG((G) => {
      const r = G.missions.run;
      const rings = r.pos.rings;
      const v = G.player.vehicle;
      if (v && rings && rings[0]) {
        const a = rings[0];
        const b = rings[1] || a;
        const yaw = Math.atan2(b.x - a.x, b.z - a.z);
        v.setTransform(a.x - Math.sin(yaw) * 140, a.y + 2, a.z - Math.cos(yaw) * 140, yaw);
        if (v.setMode) v.setMode('frozen');
        if (G.cameraRig) G.cameraRig.yaw = yaw;
      }
      G.ui.subtitle(null);
      G.debug.advance(3.5);
    });
  },
  async lift() {
    await reset(13);
    await startAt('s09', 3);
    await h.evalG((G) => {
      const r = G.missions.run;
      const c = r.get('tcar');
      const v = G.player.vehicle;
      if (c && v) v.setTransform(c.pos.x - 14, c.pos.y + 16, c.pos.z - 14, Math.PI * 0.25);
      G.debug.advance(1);
    });
  },
  async brawl() {
    await reset(17);
    await startAt('s06', 1);
    await h.evalG((G) => G.debug.advance(2.5));
  },
  async job() {
    await reset(21);
    await h.evalG(async (G) => {
      if (G.player.vehicle) G.player.exitVehicle({ instant: true });
      const h = G.world.spawnPoint;
      G.debug.teleport(h.x, h.z);
      G.missions.startJob('pizza', { spawn: true });
      for (let i = 0; i < 40; i++) {
        const st = G.missions.state();
        if (st.job && st.job.tasks === 0 && st.step >= 1 && !(st.job.gap > 0)) break;
        if (!(st.job && st.job.gap > 0)) G.missions.bot();
        G.debug.advance(0.3, { render: false });
        await new Promise((r) => setTimeout(r, 0));
      }
      G.debug.advance(1);
    });
  },
  async result() {
    await reset(23);
    await startAt('s03', 99);
    await h.advance(2.5);
  },
  async fail() {
    await h.evalG((G) => G.ui.activeDialog && G.ui.activeDialog.choose(0));
    await reset(25);
    await startAt('s03', 3);
    await h.evalG((G) => G.missions.fail('ラーメンが伸びてしまった…'));
    await h.advance(2.5);
  },
  async app() {
    await h.evalG((G) => G.ui.activeDialog && G.ui.activeDialog.choose(2));
    await reset(27);
    await h.evalG((G) => {
      for (const id of ['s01', 's02', 's03', 's04']) G.missions.completed.add(id);
      G.phone.open('missions');
    });
    await h.advance(1);
  },
  async appjobs() {
    await h.evalG((G) => {
      const tabs = document.querySelectorAll('.mg-tabs [role="tab"], .mg-tabs > *');
      if (tabs[1]) tabs[1].click();
    });
    await h.advance(0.6);
  },
  async news() {
    await h.evalG((G) => {
      G.phone.close();
      G.news.trigger('explosion', { area: 'ネオン街' });
      G.news.trigger('sports', { sport: '野球', a: 'ムゲン・シーガルズ', b: '焔島ボルケーノズ', x: 5, y: 3 });
      G.news.trigger('mission_s04', {});
      G.phone.open('news');
    });
    await h.advance(1);
  },
};

for (const [name, fn] of Object.entries(scenes)) {
  if (only && !only.includes(name)) continue;
  try {
    await fn();

    await h.shot('misv_' + name);
    console.log('shot', name);
  } catch (e) {
    console.log('ERR', name, e.message.split('\n')[0]);
  }
}
const errs = await h.errors();
for (const e of errs) console.log('GAME ERR', e.msg, (e.stack || '').split('\n').slice(0, 4).join(' | '));
for (const p of game.problems.slice(0, 10)) console.log('PROBLEM', formatProblem(p).slice(0, 400));
await game.close();
