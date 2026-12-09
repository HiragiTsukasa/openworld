// Audio module scenario (ARCHITECTURE §17): test-mode no-op (no AudioContext, correctly shaped
// handles), forced unlock with a real AudioContext, every sound name renders / plays under the
// voice cap, unknown names are ignored, engines are capped, loops virtualise, ambience reacts,
// G.radio station API + events + offline render quality, and the ミュージック phone app.

export const timeout = 240;

export default async (page, h) => {
  // ---- test mode: everything is a safe no-op -------------------------------------------------------
  const pre = await h.evalG((G) => {
    const A = G.audio;
    const p = { x: 0, y: 0, z: 0 };
    const r = { ctxBefore: !!A.ctx, unlockedBefore: A.unlocked };
    r.unlockNoForce = A.unlock();
    r.ctxAfter = !!A.ctx;
    const s = A.play('explosion', { pos: p, volume: 0.5 });
    const l = A.play('fire', { pos: p, loop: true });
    const e = A.engine('car');
    e.setPos(p);
    e.update({ rpm: 0.5, rpmAbs: 3000, load: 0.5, speed: 10, gear: 2, throttle: 1, boost: 0, damage: 0 });
    r.shape =
      ['stop', 'setPos', 'setPitch', 'setVolume'].every((k) => typeof s[k] === 'function' && typeof l[k] === 'function') &&
      ['update', 'setPos', 'setVolume', 'stop'].every((k) => typeof e[k] === 'function');
    s.setPitch(1.2);
    l.setVolume(0.3);
    s.stop();
    l.stop(0.2);
    e.stop();
    A.setListener(p, { x: 0, y: 0, z: -1 });
    A.setVolumes({ sfx: 0.9 });
    A.duck(0.5, 0.5);
    r.radioApi = ['setStation', 'next', 'prev', 'nowPlaying', 'renderOffline', 'info'].every((k) => typeof G.radio[k] === 'function');
    r.stations = G.radio.stations.length;
    r.names = A.allNames().length;
    return r;
  });
  h.assert(!pre.ctxBefore && !pre.unlockedBefore && !pre.ctxAfter && !pre.unlockNoForce, 'test mode: no AudioContext without {force:true}');
  h.assert(pre.shape, 'no-op handles are correctly shaped');
  h.assert(pre.radioApi && pre.stations === 8, 'G.radio API + 8 stations (' + pre.stations + ')');
  h.assert(pre.names >= 90, 'sound name list (' + pre.names + ')');

  // ---- real AudioContext: every sound, voice cap, unknown name --------------------------------------
  await page.mouse.click(180, 380);
  const live = await h.evalG(async (G) => {
    const A = G.audio;
    const wait = (ms) => new Promise((res) => setTimeout(res, ms));
    const r = {};
    r.unlock = A.unlock({ force: true });
    for (let i = 0; i < 20 && (!A.ctx || A.ctx.state !== 'running'); i++) await wait(50);
    r.state = A.ctx ? A.ctx.state : 'none';
    r.unlocked = A.unlocked;
    const pp = G.player && G.player.pos ? G.player.pos : { x: 0, y: 0, z: 0 };
    const at = (dx) => ({ x: pp.x + dx, y: pp.y, z: pp.z });
    const t0 = performance.now();
    const hs = [];
    const warn0 = console.warn;
    const unknownWarn = [];
    console.warn = (...a) => {
      if (String(a[0]).indexOf('unknown sound') >= 0) unknownWarn.push(String(a[0]));
      else warn0.apply(console, a);
    };
    let maxV = 0;
    let bad = 0;
    for (const n of A.allNames()) {
      const s = A.play(n, { pos: at(2 + (hs.length % 7)) });
      if (!s || typeof s.stop !== 'function') bad++;
      hs.push(s);
      maxV = Math.max(maxV, A.info().voices);
    }
    r.playMs = Math.round(performance.now() - t0);
    r.bad = bad;
    r.maxVoices = maxV;
    r.unknown = typeof A.play('definitely_not_a_sound').stop === 'function';
    A.play('definitely_not_a_sound');
    for (const n of ['throw', 'impact_soft', 'ui_click', 'tire_pop', 'footstep_road', 'voice_f_excited', 'siren_ambulance']) A.play(n);
    console.warn = warn0;
    r.unknownWarn = unknownWarn;
    G.debug.advance(0.3, { render: false });
    const i1 = A.info();
    r.voices = i1.voices;
    r.loops = i1.loops;
    r.bufferMB = i1.bufferMB;
    // a far loop goes virtual, coming close makes it real again
    const far = A.play('alarm', { pos: at(900), loop: true });
    G.debug.advance(0.3, { render: false });
    r.farVirtual = A.info().virtualLoops > 0;
    far.setPos(at(3));
    G.debug.advance(0.3, { render: false });
    r.farPlaying = far.playing;
    far.stop(0.05);
    for (const s of hs) s.stop(0.05);
    // engines: 8 requested, at most 6 voiced
    const kinds = ['car_small', 'car', 'car_sport', 'v8', 'diesel_truck', 'bus', 'bike', 'heli', 'jet', 'boat'];
    const es = kinds.map((k, i) => {
      const e = A.engine(k);
      e.setPos(at(3 + i * 4));
      e.update({ rpm: 0.3 + i * 0.05, rpmAbs: 2500, load: 0.6, speed: 8 + i, gear: 2, throttle: 0.7, boost: 0.2, damage: 0 });
      return e;
    });
    for (let k = 0; k < 6; k++) {
      for (const e of es) e.update({ rpm: 0.6, rpmAbs: 4000, load: 0.8, speed: 15, gear: 3, throttle: 1, boost: 0.5, damage: 0.1 });
      G.debug.advance(0.1, { render: false });
    }
    const i2 = A.info();
    r.engines = i2.engines;
    r.engineVoices = i2.engineVoices;
    for (const e of es) e.stop();
    A.stopAll(0.05);
    for (let k = 0; k < 8; k++) {
      G.debug.advance(0.2, { render: false });
      await wait(60);
    }
    const i3 = A.info();
    r.after = { voices: i3.voices, oneshots: i3.oneshots, engines: i3.engines, engineVoices: i3.engineVoices, loops: i3.loops };
    r.amb = i3.ambience && i3.ambience.env ? i3.ambience.env.biome : null;
    return r;
  });
  h.log('audio live', JSON.stringify(live));
  h.assert(live.unlock !== false && live.unlocked && live.state === 'running', 'forced unlock → running AudioContext (' + live.state + ')');
  h.assert(live.bad === 0 && live.unknown, 'every name plays; unknown names return a no-op handle');
  h.assert(live.unknownWarn.length === 1, 'only the bogus name warns, once; aliases resolve (' + live.unknownWarn.join(' | ') + ')');
  h.assert(live.maxVoices <= 24 && live.voices <= 24, 'voice cap 24 (' + live.maxVoices + ')');
  h.assert(live.bufferMB <= 32, 'buffer cache bounded (' + live.bufferMB + ' MB)');
  h.assert(live.farVirtual && live.farPlaying, 'far loops are virtual and come back when near');
  h.assert(live.engines === 10 && live.engineVoices <= 6 && live.engineVoices >= 1, 'engine voices capped at 6 (' + live.engineVoices + '/' + live.engines + ')');
  h.assert(live.after.oneshots === 0 && live.after.engines === 0 && live.after.engineVoices === 0, 'stopAll releases one-shots and engines ' + JSON.stringify(live.after));
  h.assert(typeof live.amb === 'string', 'ambience samples the world (' + live.amb + ')');

  // ---- radio -----------------------------------------------------------------------------------------
  const radio = await h.evalG(async (G) => {
    const R = G.radio;
    const wait = (ms) => new Promise((res) => setTimeout(res, ms));
    const ev = [];
    const off = G.events.on('radio:change', (e) => ev.push(e.index));
    const r = {};
    R.setStation(3);
    for (let k = 0; k < 60 && !R.playing; k++) {
      G.debug.advance(0.1, { render: false });
      await wait(50);
    }
    r.playing = R.playing;
    for (let k = 0; k < 10; k++) {
      G.debug.advance(0.1, { render: false });
      await wait(60);
    }
    const i1 = R.info();
    r.voices = i1.voices;
    r.notes = i1.stats.notes;
    R.next();
    r.afterNext = R.index;
    R.prev();
    R.prev();
    r.afterPrev = R.index;
    const np = R.nowPlaying(5);
    r.np = !!(np && np.title && np.artist && np.station && np.station.name);
    r.det = JSON.stringify(R.nowPlaying(5)) === JSON.stringify(np);
    R.setStation(-1);
    for (let k = 0; k < 20; k++) {
      G.debug.advance(0.1, { render: false });
      await wait(40);
    }
    r.off = !R.playing && R.index === -1;
    r.events = ev.join(',');
    off();
    const res = await R.renderOffline(0, 6, { clock: 40, sampleRate: 16000 });
    r.stats = res && res.stats;
    // phone app
    r.app = !!(G.ui && G.ui.phoneApps && G.ui.phoneApps.some && G.ui.phoneApps.some((a) => a.id === 'music'));
    if (G.phone && G.phone.open) {
      G.phone.open('music');
      G.debug.advance(0.2, { render: false });
      const root = document.querySelector('.mg-mu');
      r.appRows = root ? root.querySelectorAll('.mg-mu-row').length : -1;
      G.phone.close();
    }
    return r;
  });
  h.log('radio', JSON.stringify(radio));
  h.assert(radio.playing && radio.notes > 0, 'station plays in real time (' + radio.notes + ' notes)');
  h.assert(radio.voices <= 15, 'music voice cap (' + radio.voices + ')');
  h.assert(radio.afterNext === 4 && radio.afterPrev === 2, 'next / prev');
  h.assert(radio.np && radio.det, 'nowPlaying is deterministic');
  h.assert(radio.off, 'radio off');
  h.assert(radio.events.split(',').length >= 4, 'radio:change events (' + radio.events + ')');
  const st = radio.stats;
  h.assert(st && st.nan === 0 && st.clip === 0 && st.peak > 0.05 && st.peak < 1 && st.silence < 0.5 && Math.abs(st.dc) < 0.01, 'offline station render is clean ' + JSON.stringify(st));
  if (radio.appRows !== undefined) h.assert(radio.appRows === 8, 'ミュージック app lists 8 stations (' + radio.appRows + ')');

  // ---- per-station loudness normalisation: every station's median RMS within ±1.5 dB ---------------
  const loud = await h.evalG(async (G) => {
    const R = G.radio;
    if (typeof R.loudness !== 'function') return { api: false };
    const rows = [];
    for (let i = 0; i < R.stations.length; i++) {
      const L = await R.loudness(i, { seconds: 5 });
      rows.push({ id: R.stations[i].id, db: L ? +L.db.toFixed(2) : NaN, peak: L ? +L.peak.toFixed(3) : NaN });
    }
    return { api: true, rows };
  });
  h.assert(loud.api, 'G.radio.loudness()');
  if (loud.api) {
    const mean = loud.rows.reduce((s, r) => s + r.db, 0) / loud.rows.length;
    const off = loud.rows.filter((r) => !(Math.abs(r.db - mean) <= 1.5));
    h.log('loudness', mean.toFixed(2) + ' dBFS ' + loud.rows.map((r) => r.id + ' ' + (r.db - mean).toFixed(2)).join(', '));
    h.assert(off.length === 0, 'station RMS within ±1.5 dB of ' + mean.toFixed(1) + ' dBFS' + (off.length ? ' (off: ' + JSON.stringify(off) + ')' : ''));
    const hot = loud.rows.filter((r) => !(r.peak < 0.951));
    h.assert(hot.length === 0, 'normalised stations stay under the ±0.95 ceiling' + (hot.length ? ' ' + JSON.stringify(hot) : ''));
  }

  // leave the context quiet for later scenarios
  await h.evalG((G) => {
    G.audio.stopAll(0);
    if (G.audio.ctx && G.audio.ctx.suspend) G.audio.ctx.suspend();
  });
};
