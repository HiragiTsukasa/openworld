// HUD layout verification shots (portrait, run with --touch 1): mission + area banner + radio +
// subtitle, race intro / countdown, heli + job chip, hospital respawn + depot marker + toasts,
// fishing bite, aim lock + bubbles, taxi meter + wanted stars. Every shot also logs the pairwise
// intersections of the visible HUD blocks (should be none).
//   node tools/shot.mjs --touch 1 --script tools/shot.d/hud_layout.mjs
//   env: HUD_OUT=/abs/dir (default dist/), HUD_SCENES=mission,race,heli,respawn,fish,aim,taxi
const OUT = (process.env.HUD_OUT || 'dist').replace(/\/$/, '') + '/';
const ONLY = (process.env.HUD_SCENES || '').split(',').filter(Boolean);

/** page-side: visible HUD blocks + their pairwise intersections */
export function collectLayout() {
  const vis = (n) => {
    if (!n || !n.isConnected) return false;
    if (n.checkVisibility && !n.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = n.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const items = [];
  const add = (name, sel, group) => {
    document.querySelectorAll(sel).forEach((n, i) => {
      if (!vis(n)) return;
      const r = n.getBoundingClientRect();
      items.push({ name: name + (i ? i : ''), group: group || name, r: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)] });
    });
  };
  add('objective', '.mg-objective:not(.mg-hidden)');
  add('banner', '.mg-banner .bt, .mg-banner .bk, .mg-banner .bs', 'banner');
  add('radio', '.mg-radio.on');
  add('subtitle', '.mg-sub-line:not(.mg-hidden)');
  add('prompt', '.mg-prompt:not(.mg-hidden)');
  add('toast', '.mg-toast', 'toast');
  add('wanted', '.mg-wanted:not(.none)');
  add('money', '.mg-money');
  add('tl', '.mg-tl');
  add('topbar', '.mg-topbar');
  add('taxi', '.trf-meter');
  add('actpanel', '.act-panel.on, .act-race.on, .act-combo.on, .act-card.on', 'act');
  add('count', '.act-count b');
  add('fish', '.fsh.on');
  add('bang', '.fsh-bang.on');
  add('jobchip', '.mis-jobchip.on');
  add('hint', '.mg-hintcard');
  add('ctl', '.mg-layer-controls .mg-tb, .mg-layer-controls .mg-sld', 'ctl');
  const hits = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      if (a.group === b.group) continue;
      if (a.r[0] < b.r[2] - 1 && b.r[0] < a.r[2] - 1 && a.r[1] < b.r[3] - 1 && b.r[1] < a.r[3] - 1) hits.push(a.name + '×' + b.name);
    }
  }
  return { hits, items: items.map((x) => x.name + ':' + x.r.join(',')) };
}

export default async (page, h) => {
  const want = (k) => !ONLY.length || ONLY.includes(k);
  const shot = async (name) => {
    await page.waitForTimeout(450); // CSS transitions (fades / slides) run on the wall clock
    const lay = await page.evaluate(collectLayout);
    console.log('LAYOUT ' + name + ' hits=' + JSON.stringify(lay.hits) + ' ' + lay.items.join(' '));
    await h.shot(OUT + name + '.png');
  };
  const clean = () =>
    h.evalG((G) => {
      if (G.activities && G.activities.active) G.activities.stop({ failed: true, quiet: true });
      if (G.missions && G.missions.run) G.missions.abort();
      if (G.ui.panelOpen) G.ui.closePanel();
      if (G.player.vehicle) G.player.exitVehicle({ instant: true });
      G.police.setLevel(0);
      G.ui.objective(null);
      G.ui.subtitle(null);
      G.ui.banner(null);
      G.ui.clearHints && G.ui.clearHints();
      G.debug.advance(1, { render: false });
    });

  if (want('mission')) {
    // s3_02: story mission start, then an area banner while it runs, radio popup + subtitle
    await h.evalG((G) => {
      G.debug.setTime(14);
      G.missions.completed.add('s01');
      G.missions.start('s02', { force: true, teleport: true });
      G.debug.advance(0.6, { render: false });
      G.ui.banner('工業地帯', '港湾エリア', { style: 'area' });
      G.debug.advance(0.3);
    });
    await shot('hud_s3_01_mission_intro');
    // play the 'enter the test car' step (and its talk) through with the mission bot; one action
    // per evaluate so the dialog promises settle in between
    for (let i = 0; i < 60; i++) {
      const done = await h.evalG((G) => {
        const st = G.missions.state();
        const busy = G.ui.activeDialog || G.ui.panelOpen;
        if (!busy && st.stepType && st.stepType !== 'enter' && st.stepType !== 'talk') return true;
        if (G.ui.activeDialog) G.ui.activeDialog.choose(0);
        else if (G.ui.panelOpen) G.ui.closePanel();
        else G.missions.bot();
        G.debug.advance(0.4, { render: false });
        return false;
      });
      if (done) break;
    }
    await h.evalG((G) => {
      G.debug.advance(1, { render: false });
      G.ui.objective('レースに勝て', { sub: 'CP 1/6' });
      G.ui.notify('テッコツロック', { icon: 'radio', sub: 'ロック' });
      G.ui.subtitle('相手は黒鉄レーシングの見習い二人。2位以内でゴールしなさい。', { speaker: 'ミサキ', duration: 6 });
      G.ui.banner('工業地帯', null, { style: 'area' });
      G.debug.advance(0.3);
    });
    await shot('hud_s3_02_mission_objective');
    await clean();
  }

  if (want('race')) {
    // s5_01 / s5_02: race intro (activity banner + countdown), area banner during the countdown.
    // Test mode zeroes CSS animations, which would leave the countdown digit at its last keyframe
    // (opacity 0): pin it visible for the shots.
    await page.addStyleTag({ content: '#ui.mg-test .act-count b{animation:none!important;opacity:1!important}' });
    await h.evalG((G) => {
      G.debug.setTime(16);
      G.debug.actStart('race_race_start_2', { teleport: true });
      G.debug.advance(0.5, { render: false });
      G.ui.notify('ムゲンFM', { icon: 'radio', sub: 'シティポップ' });
      G.ui.banner('東の平野', null, { style: 'area' });
      G.debug.advance(0.1);
    });
    await shot('hud_s5_01_race_intro');
    await h.evalG((G) => {
      G.debug.advance(2.4, { render: false });
      G.ui.banner('東の平野', null, { style: 'area' });
      G.debug.advance(0.1);
    });
    await shot('hud_s5_02_race_countdown');
    await h.evalG((G) => {
      G.input.simulate({ throttle: 1 });
      G.debug.advance(2.5, { render: false });
      G.police.setLevel(2);
      G.ui.notify('ニアミス!', { type: 'good' });
      G.debug.advance(0.2);
    });
    await shot('hud_s5_03_race_after');
    await h.evalG((G) => G.input.simulate(null));
    await clean();
  }

  if (want('heli')) {
    // s5_30: heli at altitude with the job offer chip (touch: no [J], clear of the lift slider)
    await h.evalG((G) => {
      G.debug.setTime(10);
      G.debug.teleport(200, 300);
      const v = G.debug.spawnVehicle('helicopter', { pos: { x: 200, y: G.world.heightAt(200, 300) + 1, z: 300 }, yaw: Math.PI * 1.25 });
      G.debug.enterVehicle(v);
      G.debug.advance(0.5, { render: false });
      v.setTransform(250, 260, 350, Math.PI * 1.25);
      G.input.simulate({ lift: 0.1 });
      G.debug.advance(1.5, { render: false });
      G.input.simulate(null);
    });
    await h.settle(20000);
    await h.evalG((G) => G.debug.advance(0.5));
    await shot('hud_s5_30_heli_chip');
    await clean();
  }

  if (want('respawn')) {
    // s3_09: down → hospital respawn next to the ambulance depot, toast burst
    await h.evalG((G) => {
      G.debug.setTime(15);
      const P = G.player;
      const hosp = G.world.nearestPoi(P.pos.x, P.pos.z, 'hospital');
      if (hosp) G.debug.teleport(hosp.x + 30, hosp.z + 30);
      G.debug.advance(1, { render: false });
      P.respawn();
      G.missions.jobs && G.missions.jobs.rescan && G.missions.jobs.rescan();
      G.debug.advance(1.2, { render: false });
      G.ui.banner(null); // a district banner from the teleport would hide the feed
      G.debug.advance(0.6, { render: false });
      for (const t of ['実績解除: 指名手配', '手配が解除された', '保険適用で治療費 ¥5,300 が戻った', '治療費 ¥13,300 を支払った', '手配が解除された']) G.ui.notify(t, { type: 'info' });
      G.debug.advance(0.3);
    });
    await shot('hud_s3_09_respawn');
    await h.evalG((G) => G.debug.advance(1.4));
    await shot('hud_s3_09b_respawn_later');
    await clean();
  }

  if (want('fish')) {
    // s5_06 / s5_07: fishing panel low + compact, hint above it, '!' above the bobber on a bite
    await h.evalG((G) => {
      G.debug.setTime(7);
      G.debug.actStart('fish_pier_1', { teleport: true });
      G.debug.advance(1, { render: false });
      G.debug.advance(0.1);
    });
    await shot('hud_s5_06_fishing_ready');
    await h.evalG((G) => {
      const A = G.activities;
      for (let i = 0; i < 120 && A.active; i++) {
        const st = A.state().data;
        if (st.phase === 'bite') break;
        if (st.phase !== 'wait') G.debug.actBot();
        G.debug.advance(0.1, { render: false });
      }
      G.debug.advance(0.05);
    });
    await shot('hud_s5_07_fishing_bite');
    await clean();
    const hintAfter = await h.evalG((G) => ({ hint: G.ui.currentHint && G.ui.currentHint(), q: G.ui.queuedHints ? G.ui.queuedHints().length : -1 }));
    console.log('FISH-HINT-AFTER ' + JSON.stringify(hintAfter));
  }

  if (want('aim')) {
    // s8_01: pistol aim lock bracket + two talking NPCs (bubbles stack, nearest two)
    await h.evalG((G) => {
      G.debug.setTime(15);
      const s = G.debug.findDriveSpot(-20, 120, { length: 60 }) || { x: -20, z: 120, yaw: 0 };
      G.debug.teleport(s.x, s.z);
      G.player.yaw = s.yaw || 0;
      if (G.cameraRig) {
        G.cameraRig.yaw = s.yaw || 0;
        G.cameraRig.snap && G.cameraRig.snap();
      }
      G.inventory.give('pistol');
      G.inventory.equip('pistol');
      const npcs = [];
      for (let i = 0; i < 3; i++) npcs.push(G.debug.spawnNpc({ pos: { x: s.x + Math.sin(s.yaw) * 12 + i * 1.2, z: s.z + Math.cos(s.yaw) * 12 } }));
      G.debug.advance(3.5, { render: false });
      npcs.forEach((n, i) => n && G.ui.speechBubble(n, ['お願い、撃たないで!', 'やばい、逃げよ…', 'なになに?'][i], 4, { force: true }));
      G.input.simulate({ buttons: { aim: true } });
      G.debug.advance(0.8, { render: false });
      if (!G.markers.lockTarget && npcs[1]) G.markers.setLock(npcs[1]);
      G.debug.advance(0.1);
    });
    const aim = await h.evalG((G) => {
      const n = document.querySelector('.mg-lock');
      const r = n && n.getBoundingClientRect();
      return { aiming: G.player.aiming, target: !!G.player.aimTarget, lock: !!G.markers.lockTarget, bubbles: G.markers.counts.bubbles, lockNode: n ? [n.style.display, n.style.transform, n.style.getPropertyValue('--s'), r && Math.round(r.left)] : null };
    });
    console.log('AIM ' + JSON.stringify(aim));
    await shot('hud_s8_01_aim_lock');
    await h.evalG((G) => G.markers.setLock(null));
    await h.evalG((G) => G.input.simulate(null));
    await clean();
  }

  if (want('taxi')) {
    // taxi meter + two wanted stars + activity panel: right column stacks under the money / stars
    await h.evalG((G) => {
      G.debug.setTime(20);
      const T = G.transit && G.transit.taxi;
      if (T && T._meter) T._meter(true);
      const m = document.querySelector('.trf-meter');
      if (m) {
        const d = m.querySelectorAll('div');
        if (d[2]) d[2].textContent = 'ムゲン港 フェリーターミナル';
        const sp = m.querySelectorAll('span');
        if (sp[0]) sp[0].textContent = '¥1,240';
        if (sp[1]) sp[1].textContent = '1.8 km';
      }
      G.police.setLevel(2);
      G.activities.widgets.panel.set({ title: 'ドリフト', icon: 'speed', rows: [['スコア', '12,400'], ['残り', '0:42', 'warn']], bar: 0.6 });
      G.ui.objective('港まで客を送り届けろ', { sub: '残り 01:12' });
      G.debug.advance(0.4);
    });
    await shot('hud_taxi_wanted');
    await h.evalG((G) => {
      const T = G.transit && G.transit.taxi;
      if (T && T._meter) T._meter(false);
      G.activities.widgets.panel.hide();
    });
    await clean();
  }
};
