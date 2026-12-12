// Render module scenario (sky / weather / water / post): cycles the hours and every weather with
// G.debug.advance, checks that every shared shader uniform stays finite, the day / night factor,
// water heights (finite, bounded by the wave amplitude, CPU = documented API), the environment
// refresh rate limit, weather blending / wetness / lightning, underwater post and the post API.
// Night-render checks: the night street crop luma at 22:00 (readable band), the night lightning
// cap, instant snow cover, the shadows switch across quality changes, the neutral grade under
// renderer.setOverride / debug.showcase, no rain particles indoors.
// Screenshots: shots/render-storm-night, render-underwater, render-night-street.

export const timeout = 420;

export default async (page, h) => {
  // a quiet spot on a beach looking out to open sea (found on the real island), and a deep sea
  // point offshore (≥ 15 m deep within 130 m) for the wave / underwater tests
  const spots = await h.evalG((G) => {
    const D = G.debug;
    const sh = (D.findShore && D.findShore(-2700, 900)) || { x: -2696, y: 2, z: 900, yaw: -Math.PI / 2, seaX: -3100, seaZ: 900 };
    const sea = (D.findSeaSpot && D.findSeaSpot(sh.seaX, sh.seaZ, { minDepth: 15, radius: 130 })) || { x: -3600, z: 900, depth: 20 };
    // camera: 6 m above the beach looking out to sea; S = the sea point
    const fx = Math.sin(sh.yaw);
    const fz = Math.cos(sh.yaw);
    const R = { bx: sh.x, by: sh.y, bz: sh.z, tx: sh.x + fx * 500, tz: sh.z + fz * 500, sx: sea.x, sz: sea.z, depth: sea.depth };
    window.__rs = R;
    G.debug.teleport(R.bx, R.bz);
    G.debug.cam(R.bx, R.by + 6, R.bz, R.tx, 4, R.tz);
    G.weather.auto = false;
    return R;
  });
  h.log('beach', Math.round(spots.bx), Math.round(spots.bz), 'sea', Math.round(spots.sx), Math.round(spots.sz), 'depth', spots.depth.toFixed(1));
  await h.settle(20000);

  // ---- API surface -------------------------------------------------------------------------------
  const api = await h.evalG((G) => {
    const missing = [];
    const need = (obj, name, list) => {
      for (const k of list) if (obj[k] === undefined || obj[k] === null) missing.push(name + '.' + k);
    };
    need(G.sky, 'sky', ['sunDir', 'moonDir', 'sunLight', 'sunColor', 'ambientColor', 'horizonColor', 'zenithColor', 'nightFactor', 'isNight', 'skyColorAt',
      'setHour', 'refreshEnvironment', 'envUpdates', 'skyUniforms', 'fogUniforms']);
    need(G.weather, 'weather', ['current', 'target', 'blend', 'set', 'rainIntensity', 'snowIntensity', 'cloudCover', 'fogDensity', 'wetness', 'windDir',
      'windSpeed', 'gust', 'lightning', 'strike', 'kinds']);
    need(G.water, 'water', ['level', 'heightAt', 'levelAt', 'isUnderwater', 'waveNormalAt', 'underwaterAmountAt', 'waveHeight', 'mesh']);
    need(G.renderer.post, 'post', ['set', 'get', 'reset', 'params']);
    const c = G.sky.skyColorAt({ x: 0, y: 0.3, z: 1 }, new G.renderer.THREE.Color());
    return { missing, windVec2: G.weather.windDir.isVector2 === true, sky: [c.r, c.g, c.b] };
  });
  h.assert(api.missing.length === 0, 'render API missing: ' + api.missing.join(', '));
  h.assert(api.windVec2, 'weather.windDir must be a THREE.Vector2');
  h.assert(api.sky.every((v) => Number.isFinite(v) && v >= 0), 'skyColorAt not finite: ' + api.sky);

  // in-page checker: every numeric component of the shared / material uniforms is finite
  const CHECK = `
    const bad = [];
    const chk = (name, v) => {
      if (v === null || v === undefined) return;
      if (typeof v === 'number') { if (!Number.isFinite(v)) bad.push(name); return; }
      if (typeof v === 'boolean') return;
      if (Array.isArray(v)) { v.forEach((x, i) => chk(name + '[' + i + ']', x)); return; }
      if (v.isTexture) return;
      if (v.elements) { for (const x of v.elements) if (!Number.isFinite(x)) { bad.push(name); return; } return; }
      for (const k of ['x', 'y', 'z', 'w', 'r', 'g', 'b']) if (typeof v[k] === 'number' && !Number.isFinite(v[k])) { bad.push(name + '.' + k); return; }
    };
    const scan = (pre, u) => { for (const k in u) chk(pre + k, u[k] && 'value' in u[k] ? u[k].value : u[k]); };
    scan('sky.', G.sky.skyUniforms);
    scan('fog.', G.sky.fogUniforms);
    if (G.sky.dome && G.sky.dome.material.uniforms) scan('dome.', G.sky.dome.material.uniforms);
    if (G.water.mesh && G.water.mesh.material.uniforms) scan('water.', G.water.mesh.material.uniforms);
    for (const k of ['exposure', 'saturation', 'contrast', 'rays']) chk('grade.' + k, G.renderer.grade[k]);
    for (const k of ['lift', 'gamma', 'gain', 'tint']) chk('grade.' + k, G.renderer.grade[k]);
    chk('sun.intensity', G.sky.sunLight.intensity);
    chk('sun.pos', G.sky.sunLight.position);
    chk('env', G.scene.environmentIntensity);
  `;

  // ---- hours ---------------------------------------------------------------------------------------
  const hours = [0, 2, 4.5, 5.5, 6, 7, 9, 12, 15, 17.5, 18.5, 19, 20, 22];
  const byHour = {};
  for (const hr of hours) {
    const r = await h.evalG(
      `G.debug.setTime(${hr}); G.weather.set('clear', { instant: true }); G.debug.advance(0.25);
       ${CHECK}
       const s = G.sky;
       return { bad, night: s.nightFactor, isNight: s.isNight, sunI: s.sunLight.intensity, sunY: s.sunDir.y, exp: G.renderer.grade.exposure,
         amb: s.ambientColor.r + s.ambientColor.g + s.ambientColor.b };`
    );
    h.assert(r.bad.length === 0, 'non-finite uniforms at ' + hr + 'h: ' + r.bad.slice(0, 8).join(', '));
    h.assert(r.night >= 0 && r.night <= 1, 'nightFactor out of range at ' + hr + 'h: ' + r.night);
    h.assert(r.exp > 0.2 && r.exp < 6, 'exposure out of range at ' + hr + 'h: ' + r.exp);
    byHour[hr] = r;
  }
  h.assert(byHour[12].night < 0.05 && !byHour[12].isNight && byHour[12].sunY > 0.5, 'noon must be day: ' + JSON.stringify(byHour[12]));
  h.assert(byHour[2].night > 0.95 && byHour[2].isNight && byHour[2].sunY < 0, '02:00 must be night: ' + JSON.stringify(byHour[2]));
  h.assert(byHour[12].sunI > byHour[2].sunI * 4, 'sun light at noon must dominate the night light');
  h.assert(byHour[19].night > byHour[17.5].night && byHour[20].night >= byHour[19].night, 'dusk must darken monotonically');

  // ---- environment refresh rate limit (constant hour / weather) -----------------------------------
  const env = await h.evalG(`
    G.debug.setTime(10); G.weather.set('clear', { instant: true });
    G.debug.advance(1);
    const t = G.time.scale;
    const n0 = G.sky.envUpdates;
    for (let i = 0; i < 30; i++) G.debug.advance(1);   // 30 s, one render each second
    const n1 = G.sky.envUpdates;
    G.sky.refreshEnvironment();
    G.debug.advance(0.05); G.debug.render(); G.debug.render();
    return { n0, n1, forced: G.sky.envUpdates - n1, envMap: !!G.sky.envMap, sceneEnv: G.scene.environment === G.sky.envMap, t };
  `);
  h.assert(env.n1 - env.n0 <= 4, 'environment refreshed too often: ' + (env.n1 - env.n0) + ' in 30 s');
  h.assert(env.n1 - env.n0 >= 1, 'environment never refreshed in 30 s');
  h.assert(env.forced >= 1, 'refreshEnvironment() did not refresh');
  h.assert(env.envMap && env.sceneEnv, 'scene.environment must be the sky PMREM');

  // ---- weathers ------------------------------------------------------------------------------------
  const kinds = await h.evalG((G) => G.weather.kinds.slice());
  h.assert(['clear', 'cloudy', 'rain', 'storm', 'fog', 'snow'].every((k) => kinds.includes(k)), 'weather kinds: ' + kinds);
  const wx = await h.evalG(`
    G.debug.setTime(14);
    G.weather.set('clear', { instant: true });
    G.weather.wetness = 0;
    G.debug.advance(0.5);
    const events = [];
    const off = G.events.on('weather:change', (e) => events.push(e.weather));
    const out = {};
    G.weather.set('rain');
    G.debug.advance(6);
    out.mid = { blend: G.weather.blend, rain: G.weather.rainIntensity, cover: G.weather.cloudCover, cur: G.weather.current, target: G.weather.target };
    G.debug.advance(40);
    out.end = { blend: G.weather.blend, rain: G.weather.rainIntensity, wet: G.weather.wetness, cover: G.weather.cloudCover, precip: G.weather.precipRain,
      drawn: !!(G.weather._rain && G.weather._rain.visible && G.weather._rain.geometry.instanceCount > 0) };
    const per = {};
    for (const k of G.weather.kinds) {
      G.weather.set(k, { instant: true });
      G.debug.advance(0.5);
      ${CHECK}
      per[k] = { bad, rain: G.weather.rainIntensity, snow: G.weather.snowIntensity, fog: G.weather.fogDensity, cover: G.weather.cloudCover,
        wind: G.weather.windSpeed, wl: G.weather.windDir.length(), night: G.sky.nightFactor };
    }
    if (typeof off === 'function') off();
    out.per = per;
    out.events = events;
    return out;
  `);
  h.assert(wx.mid.blend > 0 && wx.mid.blend < 1 && wx.mid.cover > 0.17 && wx.mid.cover < 0.9 && wx.mid.rain < 0.6, 'weather must blend gradually: ' + JSON.stringify(wx.mid));
  h.assert(wx.end.blend === 1 && wx.end.rain > 0.5 && wx.end.wet > 0.3 && wx.end.cover > 0.8, 'rain must settle and wet the ground: ' + JSON.stringify(wx.end));
  h.assert(wx.end.drawn, 'rain streaks must be drawn while raining');
  h.assert(wx.events.includes('rain'), 'weather:change not emitted');
  for (const k of kinds) {
    const p = wx.per[k];
    h.assert(p.bad.length === 0, 'non-finite uniforms in ' + k + ': ' + p.bad.slice(0, 8).join(', '));
    h.assert(Math.abs(p.wl - 1) < 1e-3 && p.wind >= 0 && Number.isFinite(p.wind), 'wind invalid in ' + k);
    for (const v of [p.rain, p.snow, p.fog, p.cover]) h.assert(v >= 0 && v <= 1, k + ' intensities out of range: ' + JSON.stringify(p));
  }
  h.assert(wx.per.storm.rain > 0.8 && wx.per.snow.snow > 0.5 && wx.per.fog.fog > 0.6 && wx.per.clear.rain === 0, 'weather presets: ' + JSON.stringify(wx.per));

  // ---- lightning (storm at night) + screenshot ------------------------------------------------------
  const lt = await h.evalG(`
    G.debug.setTime(23);
    G.weather.set('storm', { instant: true });
    { const R = window.__rs; G.debug.cam(R.bx, R.by + 6, R.bz, R.tx, 30, R.tz); }
    G.debug.advance(0.5);
    const strikes = [];
    const off = G.events.on('weather:lightning', (e) => strikes.push(e.distance));
    G.weather.strike({ distance: 1200, dir: { x: -0.95, y: 0.2, z: -0.1 } });
    G.debug.advance(0.04);
    const flash = G.weather.lightning;
    const env0 = G.sky.envUpdates;
    if (typeof off === 'function') off();
    return { strikes, flash, env0 };
  `);
  h.assert(lt.strikes.length === 1 && lt.strikes[0] === 1200, 'weather:lightning not emitted');
  h.assert(lt.flash > 0.2 && lt.flash <= 1, 'lightning flash missing: ' + lt.flash);
  await h.shot('render-storm-night');
  const after = await h.evalG(`G.debug.advance(2); return { flash: G.weather.lightning };`);
  h.assert(after.flash < 0.05, 'lightning flash must decay: ' + after.flash);

  // ---- water ---------------------------------------------------------------------------------------
  const wt = await h.evalG(`
    G.debug.setTime(12);
    G.weather.set('storm', { instant: true });
    const S = window.__rs;
    G.debug.cam(S.sx, 8, S.sz, S.sx - 100, 0, S.sz - 20);
    G.debug.advance(0.5);
    const W = G.water;
    const out = { level: W.level, amp: W.waveHeight, bad: 0, over: 0, min: 1e9, max: -1e9, normals: 0 };
    const n = new G.renderer.THREE.Vector3();
    for (let i = 0; i < 400; i++) {
      // within ~110 m of the camera (inside the wave fade on every tier)
      const x = S.sx - 76 + (i % 20) * 8.1;
      const z = S.sz - 76 + Math.floor(i / 20) * 7.7;
      const y = W.heightAt(x, z);
      if (!Number.isFinite(y)) out.bad++;
      if (Math.abs(y - W.level) > W.waveHeight + 1e-6) out.over++;
      out.min = Math.min(out.min, y);
      out.max = Math.max(out.max, y);
      W.waveNormalAt(x, z, n);
      if (Number.isFinite(n.x + n.y + n.z) && Math.abs(n.length() - 1) < 1e-3 && n.y > 0.2) out.normals++;
    }
    const t0 = performance.now();
    let acc = 0;
    for (let i = 0; i < 20000; i++) acc += W.heightAt(S.sx + 100 - i * 0.0037, S.sz);
    out.usPerCall = ((performance.now() - t0) * 1000) / 20000;
    out.accFinite = Number.isFinite(acc);
    out.far = W.heightAt(S.sx, S.sz + (S.sz > 0 ? -4100 : 4100)) - W.level; // far from the camera the rendered sea is flat
    out.sea = W.levelAt(S.sx, S.sz);
    out.land = W.levelAt(-326, 40);
    out.deepUnder = W.isUnderwater({ x: S.sx, y: -12, z: S.sz });
    out.aboveUnder = W.isUnderwater({ x: S.sx, y: 25, z: S.sz });
    return out;
  `);
  h.assert(wt.bad === 0 && wt.accFinite, 'water.heightAt returned non-finite values');
  h.assert(wt.over === 0, 'water.heightAt exceeds waveHeight at ' + wt.over + ' points');
  h.assert(wt.amp > 0.2 && wt.amp < 6, 'storm wave amplitude implausible: ' + wt.amp);
  h.assert(wt.max - wt.min > 0.05, 'storm sea is flat');
  h.assert(wt.far === 0, 'waves must fade out far from the camera like the shader: ' + wt.far);
  h.assert(wt.normals === 400, 'waveNormalAt invalid at ' + (400 - wt.normals) + ' points');
  h.assert(wt.usPerCall < 25, 'water.heightAt too slow: ' + wt.usPerCall.toFixed(2) + ' µs');
  h.assert(Number.isFinite(wt.sea) && wt.land === -Infinity, 'levelAt: sea ' + wt.sea + ' land ' + wt.land);
  h.assert(wt.deepUnder && !wt.aboveUnder, 'isUnderwater wrong');

  // ---- underwater camera + screenshot ---------------------------------------------------------------
  const uw = await h.evalG(`
    G.weather.set('clear', { instant: true });
    { const S = window.__rs; G.debug.cam(S.sx, -5, S.sz, S.sx - 60, 2, S.sz - 20); }
    G.debug.advance(0.6);
    const u = { cam: G.water.cameraUnderwater, post: G.renderer.post.get('underwater'), sky: G.sky.underwater};
    return u;
  `);
  h.assert(uw.cam && uw.post > 0.5 && uw.sky > 0.5, 'underwater not detected: ' + JSON.stringify(uw));
  await h.shot('render-underwater');
  const up = await h.evalG(`
    { const S = window.__rs; G.debug.cam(S.sx, 30, S.sz, S.sx - 60, 2, S.sz - 20); }
    G.debug.advance(0.6);
    return { cam: G.water.cameraUnderwater, post: G.renderer.post.get('underwater') };
  `);
  h.assert(!up.cam && up.post < 0.05, 'underwater post must clear above the surface: ' + JSON.stringify(up));

  // ---- post API ------------------------------------------------------------------------------------
  const post = await h.evalG(`
    const P = G.renderer.post;
    for (const [k, v] of [['godRays', 0.5], ['sharpen', 0.3], ['radialBlur', 0.4], ['grain', 0.2], ['speedLines', 0.5], ['damageFlash', 0.7], ['blur', 0.5]]) P.set(k, v);
    G.debug.advance(0.1);
    const vals = { godRays: P.get('godRays'), sharpen: P.get('sharpen'), radialBlur: P.get('radialBlur') };
    P.reset();
    G.debug.advance(0.05);
    const st = G.renderer.info();
    return { vals, reset: P.get('radialBlur') === 0 && P.get('godRays') === 1, dc: st.drawCalls };
  `);
  h.assert(post.vals.godRays === 0.5 && post.vals.sharpen === 0.3 && post.vals.radialBlur === 0.4, 'post.set new keys: ' + JSON.stringify(post.vals));
  h.assert(post.reset, 'post.reset did not restore defaults');

  // ---- quality tiers (no errors, uniforms stay finite) ---------------------------------------------
  const q = await h.evalG(`
    const prev = G.quality.level || 'high';
    const out = {};
    for (const t of ['low', 'medium', 'high', 'ultra']) {
      try { G.quality.set(t); } catch (e) { out.err = String(e); }
      G.debug.advance(0.3);
      ${CHECK}
      out[t] = bad.length;
    }
    try { G.quality.set(prev); } catch (e) {}
    G.debug.advance(0.1);
    return out;
  `);
  h.assert(!q.err, 'quality.set failed: ' + q.err);
  h.assert(q.low === 0 && q.medium === 0 && q.high === 0 && q.ultra === 0, 'non-finite uniforms across quality tiers: ' + JSON.stringify(q));

  // ---- night readability (QA: streets were black) --------------------------------------------------
  // canvas luma: whole frame + the lower-left street crop (x 2-32 %, y 62-84 %), 0..255
  const MEASURE = `
    const measure = () => {
      G.debug.render();
      const cv = G.renderer.canvas;
      const w = 96, hh = Math.round((w * cv.height) / cv.width);
      const c = document.createElement('canvas');
      c.width = w; c.height = hh;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(cv, 0, 0, w, hh);
      const d = ctx.getImageData(0, 0, w, hh).data;
      let all = 0, crop = 0, nc = 0;
      for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        all += l;
        if (x >= w * 0.02 && x < w * 0.32 && y >= hh * 0.62 && y < hh * 0.84) { crop += l; nc++; }
      }
      return { mean: all / (w * hh), crop: crop / Math.max(1, nc) };
    };`;
  await h.evalG((G) => {
    G.debug.camRelease();
    G.weather.set('clear', { instant: true });
    G.debug.setTime(22);
    const s = G.debug.findDriveSpot(-20, 120, { length: 50 }) || { x: -20, z: 120, yaw: 0 };
    G.debug.teleport(s.x, s.z);
    G.player.yaw = s.yaw || 0;
    if (G.cameraRig) {
      G.cameraRig.yaw = s.yaw || 0;
      if (G.cameraRig.snap) G.cameraRig.snap();
    }
    G.debug.advance(1, { render: false });
  });
  await h.settle(20000);
  const nightSt = await h.evalG(`${MEASURE}
    G.debug.advance(0.5);
    const m = measure();
    const sky = G.debug.skyInfo();
    return { m, exposure: sky.exposure, toe: G.renderer.grade.toe };
  `);
  h.log('night street 22:00 q=low: crop ' + nightSt.m.crop.toFixed(1) + ' / frame ' + nightSt.m.mean.toFixed(1) + ' (exposure ' + nightSt.exposure.toFixed(2) + ', toe ' + nightSt.toe.toFixed(2) + ')');
  h.assert(nightSt.m.crop >= 30 && nightSt.m.crop <= 62, 'night street crop out of the readable band (35-55 target): ' + nightSt.m.crop.toFixed(1));
  await h.shot('render-night-street');

  // ---- night lightning cap / day lightning visible -------------------------------------------------
  const flashK = await h.evalG(`${MEASURE}
    const out = {};
    for (const hour of [22, 13]) {
      G.debug.setTime(hour);
      G.weather.set('storm', { instant: true });
      G.debug.advance(0.4);
      for (let i = 0; i < 20 && G.weather.lightning > 0.002; i++) G.debug.advance(0.25);
      const base = measure().mean;
      G.weather.strike({ distance: 900, dir: { x: 0.3, y: 0.3, z: 0.9 } });
      G.debug.advance(0.03);
      const lit = measure().mean;
      out[hour] = { base, lit, k: lit / Math.max(1, base), flash: G.weather.lightning };
    }
    G.weather.set('clear', { instant: true });
    G.debug.setTime(22);
    G.debug.advance(2);
    return out;
  `);
  h.log('lightning frame mean ×: night ' + flashK[22].k.toFixed(2) + ' (' + flashK[22].base.toFixed(0) + '→' + flashK[22].lit.toFixed(0) + '), day ' + flashK[13].k.toFixed(2));
  h.assert(flashK[22].flash > 0.2 && flashK[22].k <= 2.2, 'night lightning flash must be capped (≤ ~2× frame mean): ' + JSON.stringify(flashK[22]));
  h.assert(flashK[13].flash > 0.2 && flashK[13].k > 1.02, 'day lightning must stay visible: ' + JSON.stringify(flashK[13]));

  // ---- instant snow cover / denser snow ------------------------------------------------------------
  const snowT = await h.evalG(`
    G.weather.set('snow', { instant: true });
    G.debug.advance(0.1);
    const on = G.materials.uniforms.uSnow.value;
    const flakes = G.weather.visibleSnow;
    G.weather.set('clear', { instant: true });
    G.debug.advance(0.1);
    return { on, off: G.materials.uniforms.uSnow.value, flakes };
  `);
  h.assert(snowT.on > 0.85 && snowT.off < 0.05, 'snow cover must jump on an instant weather change: ' + JSON.stringify(snowT));
  h.assert(snowT.flakes >= 3000, 'snow at low quality must be dense: ' + snowT.flakes);

  // ---- shadows switch survives quality changes ------------------------------------------------------
  const shT = await h.evalG(`
    const prev = G.quality.level;
    G.sky.setShadowsEnabled(false);
    G.debug.setQuality('high');
    G.debug.advance(0.1);
    const offHigh = G.sky.sunLight.castShadow;
    G.sky.setShadowsEnabled(true);
    G.debug.advance(0.05);
    const onHigh = G.sky.sunLight.castShadow;
    G.debug.setQuality(prev);
    G.debug.advance(0.1);
    return { offHigh, onHigh, size: G.quality.get('shadowMapSize') };
  `);
  h.assert(shT.offHigh === false && shT.onHigh === true, 'G.sky.setShadowsEnabled must survive quality:change: ' + JSON.stringify(shT));

  // ---- neutral grade while an override scene renders (preview3d / showcase) ------------------------
  const gr = await h.evalG(`
    G.debug.setTime(22);
    G.debug.advance(0.1);
    const g = G.renderer.grade;
    const world = { exposure: g.exposure, toe: g.toe };
    const THREE = G.renderer.THREE;
    const sc = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(40, 0.5, 0.1, 50);
    G.renderer.setOverride(sc, cam);
    G.debug.advance(0.1);
    const ov = { exposure: g.exposure, toe: g.toe, lift: g.lift.r + g.lift.g + g.lift.b, gain: [g.gain.r, g.gain.g, g.gain.b], sat: g.saturation, active: G.renderer.overrideActive };
    G.renderer.setOverride(null, null);
    const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    G.debug.showcase(box);
    G.debug.advance(0.1);
    const sh = { exposure: g.exposure, toe: g.toe, gainB: g.gain.b };
    G.debug.showcase(null);
    box.geometry.dispose();
    box.material.dispose();
    G.debug.advance(0.1);
    return { world, ov, sh, back: g.exposure };
  `);
  h.assert(gr.world.exposure > 1.4 && gr.world.toe > 0.5, 'night grade missing: ' + JSON.stringify(gr.world));
  h.assert(gr.ov.active && gr.ov.exposure === 1 && gr.ov.toe === 0 && gr.ov.lift === 0 && gr.ov.gain.every((v) => v === 1) && gr.ov.sat === 1, 'override grade must be neutral: ' + JSON.stringify(gr.ov));
  h.assert(gr.sh.exposure === 1 && gr.sh.toe === 0 && gr.sh.gainB === 1, 'showcase grade must be neutral: ' + JSON.stringify(gr.sh));
  h.assert(gr.back > 1.4, 'world grade must come back after the override: ' + gr.back);

  // ---- no rain indoors ---------------------------------------------------------------------------------
  const ind = await h.evalG(`
    const I = G.interiors;
    if (!I || !G.world.pois) return { skipped: 'no interiors' };
    G.weather.set('rain', { instant: true });
    G.debug.advance(0.2);
    const out = { outside: G.weather.visibleRain };
    const poi = G.world.pois.filter((p) => p.type === 'convenience_store').sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))[0];
    if (!poi) return { skipped: 'no store' };
    G.debug.teleport(poi.x, poi.z);
    G.debug.settle(15000);
    const spot = I.counterSpot && I.counterSpot(poi);
    if (!spot) return Object.assign(out, { skipped: 'no counter spot' });
    G.debug.teleport(spot.x, spot.z, spot.y + 0.1);
    G.debug.advance(0.5);
    out.indoors = !!I.isIndoors;
    out.inside = G.weather.visibleRain;
    G.debug.teleport(G.world.spawnPoint.x, G.world.spawnPoint.z);
    G.debug.advance(0.5);
    out.back = !!I.isIndoors;
    out.after = G.weather.visibleRain;
    G.weather.set('clear', { instant: true });
    G.debug.advance(0.1);
    return out;
  `);
  h.log('indoors rain: ' + JSON.stringify(ind));
  if (!ind.skipped && ind.indoors) {
    h.assert(ind.outside > 0 && ind.inside === 0, 'rain particles must stop indoors: ' + JSON.stringify(ind));
    h.assert(!ind.back && ind.after > 0, 'rain must come back outdoors: ' + JSON.stringify(ind));
  }

  // ---- culled far layers (rel-final-perf): the whole-island far terrain and the far skyline are
  // one multi-draw BatchedMesh each, culled per tile / chunk; at street level a portrait camera draws
  // a fraction of them, and skyline chunks whose near buildings stand are not drawn at all
  const far = await h.evalG((G) => {
    const o = {};
    G.debug.setTime(13);
    G.weather.set('clear', { instant: true });
    G.debug.camRelease();
    const spot = G.debug.findDriveSpot(-20, 120, { length: 40 }) || { x: -20, z: 120, yaw: 0 };
    G.debug.teleport(spot.x, spot.z);
    G.player.teleport(spot.x, NaN, spot.z, spot.yaw || 0);
    G.debug.settle(30000);
    for (let i = 0; i < 60 && !(G.buildings && G.buildings.farReady); i++) G.debug.advance(0.5, { render: false });
    G.renderer.render(0);
    const t = G.scene.getObjectByName('terrain:far');
    o.tBatched = !!(t && t.isBatchedMesh);
    o.tAll = t && t._instanceInfo ? t._instanceInfo.length : 0;
    o.tDrawn = t ? t._multiDrawCount : -1;
    const g = G.scene.getObjectByName('buildings:far');
    let b = null;
    if (g) g.traverse((m) => { if (m.isBatchedMesh) b = m; });
    o.bMeshes = g ? g.children.length : -1;
    o.bAll = b && b._instanceInfo ? b._instanceInfo.length : 0;
    let hidden = 0;
    for (let i = 0; i < o.bAll; i++) if (!b.getVisibleAt(i)) hidden++;
    o.bHidden = hidden;
    o.bDrawn = b ? b._multiDrawCount : -1;
    return o;
  });
  h.log('far layers ' + JSON.stringify(far));
  h.assert(far.tBatched && far.tAll > 50 && far.tDrawn > 0 && far.tDrawn < far.tAll * 0.5, 'far terrain: tiles culled to the view (' + far.tDrawn + ' / ' + far.tAll + ' drawn)');
  h.assert(far.bMeshes === 1 && far.bAll > 50 && far.bHidden > 0 && far.bDrawn > 0 && far.bDrawn < far.bAll - far.bHidden, 'far skyline: one draw call, near chunks left out, culled to the view (' + far.bDrawn + ' drawn, ' + far.bHidden + ' near of ' + far.bAll + ')');

  // leave a sane state for the next scenario
  await h.evalG((G) => {
    G.weather.set('clear', { instant: true });
    G.debug.setTime(12);
    G.debug.camRelease();
    G.debug.teleport(G.world.spawnPoint.x, G.world.spawnPoint.z);
  });
  h.log('render: hours ' + hours.length + ', env +' + (env.n1 - env.n0) + '/30 s, heightAt ' + wt.usPerCall.toFixed(2) + ' µs, waves ±' + wt.amp.toFixed(2) + ' m');
};
