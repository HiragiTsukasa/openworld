// Texture + material library scenario (tex module): every §7 key generates a complete PBR set
// with metadata and real detail inside the per-slice budget, atlas frame tables are sane,
// materials compile with their shader patches (wetness / snow / wind / night windows / flakes /
// flicker, plain and instanced), shared uniforms follow G.time / G.weather / night, and the sign /
// plate generators work.

export const timeout = 600;

export default async (page, h) => {
  // ---- every key: complete set, maps, meta, variance, budget ----------------------------------
  const tex = await h.evalG((G) => {
    const T = G.textures;
    const keys = T.keys.slice();
    const t0 = performance.now();
    T.complete(keys);
    const totalMs = Math.round(performance.now() - t0);
    const bad = [];
    const lowVar = [];
    const probe = document.createElement('canvas');
    probe.width = probe.height = 48;
    const pctx = probe.getContext('2d', { willReadFrequently: true });
    // std-dev of luminance and alpha (0..255) over a downsampled copy of an image
    const variance = (img) => {
      let px;
      let n;
      if (img.data && !(img instanceof HTMLCanvasElement)) {
        const step = Math.max(1, Math.floor((img.width * img.height) / 4096));
        px = [];
        for (let i = 0; i < img.width * img.height; i += step) px.push(img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2], img.data[i * 4 + 3]);
        n = px.length / 4;
      } else {
        pctx.clearRect(0, 0, 48, 48);
        pctx.drawImage(img, 0, 0, 48, 48);
        px = pctx.getImageData(0, 0, 48, 48).data;
        n = 48 * 48;
      }
      let sl = 0, sl2 = 0, sa = 0, sa2 = 0;
      for (let i = 0; i < n; i++) {
        const l = px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11;
        sl += l;
        sl2 += l * l;
        sa += px[i * 4 + 3];
        sa2 += px[i * 4 + 3] * px[i * 4 + 3];
      }
      const sd = (s, s2) => Math.sqrt(Math.max(0, s2 / n - (s / n) * (s / n)));
      return Math.max(sd(sl, sl2), sd(sa, sa2));
    };
    const sizeOk = (img) => img && img.width >= 64 && img.height >= 32 && img.width <= 2048 && img.height <= 2048;
    let maxStep = ['', 0];
    const slowSteps = [];
    for (const key of keys) {
      const s = T.getSet(key);
      if (!s.ready || s.error || s.fallback) bad.push(key + ':not-ready');
      if (!s.map || !s.map.isTexture || !sizeOk(s.map.image)) bad.push(key + ':map');
      for (const [name, t] of [['normal', s.normalMap], ['orm', s.roughnessMap], ['emissive', s.emissiveMap]]) {
        if (t && (!t.isTexture || !sizeOk(t.image))) bad.push(key + ':' + name);
        if (t && name === 'orm' && t.colorSpace === 'srgb') bad.push(key + ':orm-colorspace');
        if (t && name === 'normal' && t.colorSpace === 'srgb') bad.push(key + ':normal-colorspace');
      }
      if (s.map.colorSpace !== 'srgb' && !/^(noise|water_normal|water_ripple)$/.test(key)) bad.push(key + ':map-colorspace');
      if (!s.map.generateMipmaps || !(s.map.anisotropy >= 1)) bad.push(key + ':mips');
      if (!s.meta || typeof s.meta !== 'object') bad.push(key + ':meta');
      if (/^facade_/.test(key)) {
        const m = s.meta;
        if (!s.normalMap || !s.roughnessMap || !s.emissiveMap) bad.push(key + ':facade-maps');
        if (!(m.tileW > 0 && m.tileH > 0 && m.floors >= 1 && m.bays >= 1 && m.litRatio > 0)) bad.push(key + ':facade-meta');
        if (m.groundFloor && !T.has(m.groundFloor)) bad.push(key + ':groundFloor');
      }
      if (/^(asphalt|concrete|sidewalk|grass|dirt|brick|plaster|wood|metal|bark)$/.test(key) && !(s.normalMap && s.roughnessMap && s.meta.tile > 0)) bad.push(key + ':surface-set');
      // detail may live in albedo or (clean glass / plastic / paint / chrome) in normal / ORM
      const v = Math.max(variance(s.map.image), s.normalMap ? variance(s.normalMap.image) : 0, s.roughnessMap ? variance(s.roughnessMap.image) : 0);
      if (v < 3) lowVar.push(key + ' ' + v.toFixed(1));
      if (s.normalMap && variance(s.normalMap.image) < 1) lowVar.push(key + ':normal');
      const st = T.stepMaxMs[key] || 0;
      if (st >= 30) {
        // re-measure once: a GC pause or a busy CI machine must not fail the budget
        const p = T.profile(key);
        const worst = p.slow.reduce((a, b) => Math.max(a, b[1]), 0);
        if (worst >= 30) slowSteps.push(key + ' ' + worst);
      }
      if (st > maxStep[1]) maxStep = [key, st];
    }
    // atlas frame tables: inside [0,1], non-empty, no overlaps
    const atlasBad = [];
    for (const key of keys) {
      const fr = T.frames(key);
      const a = T.atlas(key);
      if (!fr && !(a && a.cols)) continue;
      if (a && a.cols && a.cells.length !== a.cols * a.rows) atlasBad.push(key + ':cells');
      if (!fr) continue;
      const list = Object.values(fr);
      for (const f of list) if (!(f.u0 >= 0 && f.u1 <= 1 && f.u0 < f.u1 && f.v0 >= 0 && f.v1 <= 1 && f.v0 < f.v1)) atlasBad.push(key + ':' + f.name);
      for (let i = 0; i < list.length; i++)
        for (let j = i + 1; j < list.length; j++) {
          const p = list[i], q = list[j];
          if (p.u0 < q.u1 - 1e-6 && q.u0 < p.u1 - 1e-6 && p.v0 < q.v1 - 1e-6 && q.v0 < p.v1 - 1e-6) atlasBad.push(key + ':' + p.name + '/' + q.name);
        }
    }
    const rm = T.frames('road_markings');
    const ts = T.frames('traffic_signs');
    const frameMeta = !!(rm && rm.arrow_left && rm.arrow_left.metres.w > 0 && ts && ts.stop && ts.stop.metres.h > 0 && T.frames('sign_atlas') && T.frames('neon_atlas'));
    // aliases resolve to the canonical sets
    const aliasBad = Object.entries(T.aliases).filter(([a, k]) => T.getSet(a) !== T.getSet(k) || !T.has(a)).map((e) => e[0]);
    const stats = T.stats();
    const gen = Object.entries(T.generationMs).sort((a, b) => b[1] - a[1]);
    // grouped CPU ms per family
    const fam = {};
    for (const [k, ms] of gen) {
      const f = k.replace(/_\d+$/, '').replace(/^(facade)_.*/, '$1');
      fam[f] = (fam[f] || 0) + ms;
    }
    return {
      count: keys.length,
      totalMs,
      bad,
      lowVar,
      slowSteps,
      maxStep,
      atlasBad: atlasBad.slice(0, 10),
      frameMeta,
      aliasBad,
      gpuMB: stats.gpuMB,
      top: gen.slice(0, 8).map((e) => e[0] + ' ' + e[1]),
      fam: Object.entries(fam).sort((a, b) => b[1] - a[1]).slice(0, 10).map((e) => e[0] + ' ' + e[1]),
    };
  });
  h.assert(tex.bad.length === 0, 'every key: complete PBR set, sizes, colour spaces, mipmaps, meta (' + tex.bad.slice(0, 12).join(' ') + ')');
  h.assert(tex.lowVar.length === 0, 'every map has real detail (variance) (' + tex.lowVar.join(', ') + ')');
  h.assert(tex.slowSteps.length === 0, 'every generator slice < 30 ms (' + tex.slowSteps.join(', ') + ')');
  h.assert(tex.atlasBad.length === 0 && tex.frameMeta, 'atlas frame tables valid and non-overlapping (' + tex.atlasBad.join(' ') + ')');
  h.assert(tex.aliasBad.length === 0, 'texture aliases resolve (' + tex.aliasBad.join(' ') + ')');
  h.assert(tex.gpuMB > 0 && tex.gpuMB < 512, 'GPU texture memory estimate within budget (' + tex.gpuMB + ' MB)');
  h.log(tex.count + ' keys in ' + tex.totalMs + ' ms, ' + tex.gpuMB + ' MB GPU est., worst slice ' + tex.maxStep.join(' ') + ' ms');

  // ---- baked averages (src/render/tex_avg.js) match what the generators draw ------------------
  // (placeholders and released textures show these colours; same averaging as tools/tex_avg.mjs)
  const avg = await h.evalG((G) => {
    const T = G.textures;
    const mean = (img, plain) => {
      let d;
      const n = img.width * img.height;
      if (img.data) d = img.data;
      else d = img.getContext('2d').getImageData(0, 0, img.width, img.height).data;
      let r = 0, g = 0, b = 0, a = 0;
      for (let i = 0; i < n * 4; i += 4) {
        const al = plain ? 1 : d[i + 3];
        r += d[i] * al;
        g += d[i + 1] * al;
        b += d[i + 2] * al;
        a += d[i + 3];
      }
      const w = plain ? n : a;
      return w > 0 ? [r / w, g / w, b / w, a / n / 255] : [128, 128, 128, 0];
    };
    const missing = [];
    const stale = [];
    let worst = 0;
    T.complete(T.keys);
    for (const key of T.keys) {
      const s = T.getSet(key);
      const a = T.average(key);
      if (!a) {
        missing.push(key);
        continue;
      }
      const m = mean(s.map.image, s.map.colorSpace !== 'srgb');
      const d = Math.max(Math.abs(m[0] - ((a[0] >> 16) & 255)), Math.abs(m[1] - ((a[0] >> 8) & 255)), Math.abs(m[2] - (a[0] & 255)), Math.abs(m[3] - a[2]) * 255);
      if (d > worst) worst = d;
      if (d > 10) stale.push(key + ' Δ' + d.toFixed(0));
      if ((a[1] >= 0) !== !!s.roughnessMap) stale.push(key + ':orm');
    }
    return { missing, stale, worst: Math.round(worst * 10) / 10, scale: G.quality.get('textureSize') };
  });
  h.assert(avg.missing.length === 0 && avg.stale.length === 0, 'baked averages match the generators at scale ' + avg.scale + ' — after changing a generator run `npm run build && node tools/tex_avg.mjs` (missing: ' + avg.missing.slice(0, 8).join(' ') + '; stale: ' + avg.stale.slice(0, 8).join(', ') + ')');

  // ---- lifecycle: pixels are dropped after use and come back on request ------------------------
  const life = await h.evalG((G) => {
    const T = G.textures;
    T.complete(['asphalt', 'facade_office_1', 'leaves_1']);
    const s = T.getSet('asphalt');
    const real = s.map.image.width;
    // CPU pixels held by what G.textures generates (sets, signs, plates). Atlases that other
    // modules registered keep theirs until their first upload (an NPC atlas that was never drawn,
    // the terrain layer arrays waiting for their last layer): they are not counted here
    const own = (r) => T.has(r.name.split(':')[0]) || /^(sign|plate):/.test(r.name);
    const ownMB = () => Math.round((T.inventory().filter(own).reduce((n, r) => n + r.cpuBytes, 0) / 1048576) * 10) / 10;
    const before = ownMB();
    const totalBefore = T.stats().cpuMB;
    const released = T.trim(true);
    const ph = s.map.image;
    const a = T.average('asphalt');
    // the stand-in: tiny, tagged, in the baked average colour
    const c = ph.getContext('2d').getImageData(0, 0, 1, 1).data;
    const phOk = ph.__ph === true && ph.width <= 4 && Math.abs(c[0] - ((a[0] >> 16) & 255)) <= 2 && Math.abs(c[1] - ((a[0] >> 8) & 255)) <= 2 && Math.abs(c[2] - (a[0] & 255)) <= 2;
    const after = ownMB();
    const totalAfter = T.stats().cpuMB;
    const inv = T.inventory();
    const held = inv.filter((r) => r.cpuBytes > 65536 && own(r)).map((r) => r.name);
    // pixels on request
    const gens = T.stats().generations;
    const again = T.pixels('asphalt') || (T.complete('asphalt'), T.pixels('asphalt'));
    const back = !!again && s.map.image.width === real && !s.map.image.__ph;
    const regen = T.stats().generations - gens;
    // a sign texture redraws itself when its image is read after the release
    const sign = T.makeSign('スモーク試験', 'shop');
    const sw = sign.image.width;
    T.trim(true);
    const signPh = !!sign.source.data.__ph;
    const signBack = sign.image.width === sw && !sign.image.__ph;
    T.trim(true);
    return { real, before, after, totalBefore, totalAfter, released, phOk, held, back, regen, lost: T.lost, signPh, signBack, unnamed: inv.filter((r) => !r.name).length, lazy: T.lazy, visiblePending: T.visiblePending() };
  });
  h.assert(life.released > 0 && life.after < life.before && life.after < 0.5, 'trim(true) drops the CPU pixels of every generated set, sign and plate (' + life.before + ' → ' + life.after + ' MB, ' + life.released + ' images)');
  h.log('CPU pixels of all managed textures: ' + life.totalBefore + ' → ' + life.totalAfter + ' MB after trim (the rest: registered atlases that were not uploaded yet, e.g. NPC atlases never drawn)');
  h.assert(life.phOk, 'a released texture keeps a 4 × 4 stand-in in the baked average colour');
  h.assert(life.held.length === 0, 'no generated set, sign or plate keeps a large CPU copy after trim (' + life.held.slice(0, 8).join(' ') + ')');
  h.assert(life.back && life.regen === 1, 'pixels(key) / complete(key) regenerate released pixels on request (' + life.real + ' px, ' + life.regen + ' generation)');
  h.assert(life.signPh && life.signBack, 'sign textures release their canvas and redraw when `image` is read');
  h.assert(life.lost === 0 && life.unnamed === 0, 'no lost and no unnamed managed texture (' + life.lost + ', ' + life.unnamed + ')');
  h.assert(life.lazy === false && life.visiblePending === 0, 'test mode generates eagerly; nothing visible is pending');
  h.log('slowest keys (ms): ' + tex.top.join(', '));
  h.log('by family (ms): ' + tex.fam.join(', '));

  // ---- materials: families, patches, compile (plain + instanced), count ----------------------
  const mat = await h.evalG((G) => {
    const M = G.materials;
    const T = G.textures;
    const bad = [];
    const before = M.count;
    const mats = [];
    for (const key of T.keys) {
      const m = M.get(key);
      if (!m || !m.isMaterial) bad.push(key + ':material');
      else mats.push(m);
    }
    const has = (key, p) => M.patchNames(M.get(key)).includes(p);
    if (!has('facade_office_1', 'windows') || !has('facade_office_1', 'wet')) bad.push('facade-patches');
    if (!has('asphalt', 'wet') || !has('asphalt', 'snow') || !has('roof_tile', 'snow')) bad.push('ground-patches');
    if (!has('leaves_1', 'wind:tree') || !has('bark', 'wind:tree')) bad.push('tree-wind');
    const asph = M.get('asphalt', { vertexColors: true, polygonOffset: -4 });
    if (asph !== M.get('asphalt', { vertexColors: true, polygonOffset: -4 }) || !asph.vertexColors || !M.patchNames(asph).includes('wet')) bad.push('asphalt-variant');
    const extra = [
      M.carPaint(0xc0392b),
      M.carPaint(0x1f4fa0),
      M.glass(0x9fb2c0),
      M.chrome(),
      M.rubber(),
      M.neon(0xff3df0, { flicker: true }),
      M.neon(0x3dd8ff),
      M.lightLens('head'),
      M.lightLens('tail'),
      M.lightLens('brake'),
      M.lightLens('signal_green'),
      M.facade('facade_apartment_2', { seed: 7 }),
      M.solid(0x777777, { weather: true }),
    ];
    if (M.carPaint(0xc0392b) !== extra[0] || M.neon(0xff3df0, { flicker: true }) !== extra[5] || M.lightLens('tail') !== extra[8]) bad.push('helper-cache');
    if (!M.patchNames(extra[0]).includes('flakes') || !M.patchNames(extra[5]).includes('flicker')) bad.push('helper-patches');
    if (M.get('car_paint', { color: 0xc0392b }) !== extra[0]) bad.push('car_paint-route');
    if (M.facade('facade_apartment_2', { seed: 3 }) !== extra[11] || M.facade('facade_apartment_2', { seed: 4 }) === extra[11]) bad.push('facade-buckets');
    const flag = M.clone(M.solid(0xcc3333));
    M.applyWind(flag, { mode: 'flag', strength: 0.3 });
    const fc = M.clone(extra[11]);
    if (fc === extra[11] || M.patchNames(fc).join() !== M.patchNames(extra[11]).join() || fc.userData.mg.uWinSeed === extra[11].userData.mg.uWinSeed) bad.push('clone');
    mats.push(...extra, flag, fc);
    // constructors from live objects (three.js is bundled)
    const Obj3D = Object.getPrototypeOf(G.scene.constructor);
    const sc = G.debug.showcase(new Obj3D(), { ground: true });
    const ground = sc.scene.children.find((o) => o.isMesh);
    const Mesh = ground.constructor;
    const geo = ground.geometry;
    let Inst = null;
    G.scene.traverse((o) => {
      if (!Inst && o.isInstancedMesh && o.constructor.name !== 'BatchedMesh') Inst = o.constructor;
    });
    const root = new Obj3D();
    mats.forEach((m, i) => {
      const me = new Mesh(geo, m);
      me.position.set((i % 12) * 2.2 - 12, 0.5, -Math.floor(i / 12) * 2.2);
      root.add(me);
    });
    let instanced = 0;
    if (Inst) {
      for (const m of [M.get('leaves_1'), M.get('bark'), M.get('asphalt'), M.get('facade_office_1')]) {
        const im = new Inst(geo, m, 2);
        im.position.set(instanced * 2.2, 0.5, 4);
        root.add(im);
        instanced++;
      }
    }
    G.debug.showcase(null);
    const s2 = G.debug.showcase(root, { ground: true });
    s2.camera.position.set(0, 18, 22);
    s2.camera.lookAt(0, 0, -6);
    s2.camera.updateMatrixWorld();
    const r = G.renderer.three;
    // night + rain + snow so every branch of the patches runs
    M.setOverride('night', 1);
    M.setOverride('wetness', 1);
    M.setOverride('rain', 1);
    M.setOverride('snow', 0.6);
    G.debug.render();
    const progs = (r.info.programs || []).map((p) => p.cacheKey || '');
    const diag = (r.info.programs || []).filter((p) => p.diagnostics && !p.diagnostics.runnable).length;
    const patched = progs.filter((k) => k.indexOf('mg:') >= 0).length;
    const winLit = extra[11].emissiveIntensity;
    M.setOverride('night', 0);
    const winDay = extra[11].emissiveIntensity;
    for (const n of ['night', 'wetness', 'rain', 'snow']) M.setOverride(n, null);
    G.debug.showcase(null);
    root.clear();
    return { bad, count: M.count, created: M.count - before, mats: mats.length, patched, diag, instanced, winLit, winDay };
  });
  h.assert(mat.bad.length === 0, 'material families, patches, helpers, caching and clone (' + mat.bad.join(' ') + ')');
  h.assert(mat.diag === 0 && mat.patched >= 5, 'patched shaders compile (' + mat.patched + ' patched programs, instanced ' + mat.instanced + ')');
  h.assert(mat.winLit > 0.5 && mat.winDay === 0, 'facade windows follow the night factor (' + mat.winLit + ' / ' + mat.winDay + ')');
  h.assert(mat.count < 260, 'material count stays low (' + mat.count + ')');
  h.log(mat.mats + ' materials rendered (' + mat.patched + ' patched programs), library holds ' + mat.count);

  // ---- shared uniforms follow time / weather / night --------------------------------------------
  const uni = await h.evalG((G) => {
    const U = G.materials.uniforms;
    const names = ['uTime', 'uNight', 'uWetness', 'uRain', 'uWindDir', 'uWindSpeed', 'uSnow'];
    const missing = names.filter((n) => !U[n] || !('value' in U[n]));
    const W = G.weather;
    const saved = W ? { wetness: W.wetness, rain: W.rainIntensity, speed: W.windSpeed, dir: W.windDir && W.windDir.clone() } : null;
    const t0 = U.uTime.value;
    G.debug.advance(0.25, { render: false });
    // weather eases its own fields every frame: set them and run only the materials update
    if (W) {
      W.wetness = 0.7;
      W.rainIntensity = 0.4;
      W.windSpeed = 9;
      if (W.windDir) W.windDir.set(0, 0, 1);
    }
    G.materials.update(1 / 60);
    const r = {
      missing,
      time: U.uTime.value > t0,
      wet: Math.abs(U.uWetness.value - 0.7) < 0.05,
      rain: Math.abs(U.uRain.value - 0.4) < 0.05,
      wind: Math.abs(U.uWindSpeed.value - 9) < 0.5 && Math.abs(U.uWindDir.value.y - 1) < 0.01,
      night: U.uNight.value === G.materials.night,
      lit: U.uWindowLit.value >= 0 && U.uWindowLit.value <= 1,
      weather: !!W,
    };
    G.materials.setOverride('snow', 0.5);
    r.snow = U.uSnow.value === 0.5;
    G.materials.setOverride('snow', null);
    if (W && saved) {
      W.wetness = saved.wetness;
      W.rainIntensity = saved.rain;
      W.windSpeed = saved.speed;
      if (saved.dir) W.windDir.copy(saved.dir);
    }
    return r;
  });
  h.assert(uni.missing.length === 0, 'G.materials.uniforms has the contract uniforms (' + uni.missing.join(' ') + ')');
  h.assert(uni.time && uni.night && uni.lit && uni.snow && (!uni.weather || (uni.wet && uni.rain && uni.wind)), 'uniforms update from time / weather / night (' + JSON.stringify(uni) + ')');

  // ---- signs and plates ------------------------------------------------------------------------
  const sg = await h.evalG((G) => {
    const T = G.textures;
    const styles = ['shop', 'neon', 'vertical', 'road', 'station', 'plate', 'billboard', 'warning', 'danger', 'wood', 'info', 'lightbox', 'banner'];
    const bad = [];
    for (const st of styles) {
      const t = T.makeSign('ムゲン商店\n本日営業', st);
      if (!t || !t.isTexture || !(t.userData.aspect > 0) || t !== T.makeSign('ムゲン商店\n本日営業', st)) bad.push(st);
    }
    const p = T.makePlate(42);
    const p2 = T.makePlate(43, 'kei');
    const names = new Set();
    for (let i = 0; i < 40; i++) names.add(T.shopName(i, 'food'));
    return { bad, plate: !!p && p.isTexture && typeof p.userData.text === 'string' && p.userData.text.length > 4 && p !== p2 && p === T.makePlate(42), names: names.size };
  });
  h.assert(sg.bad.length === 0 && sg.plate && sg.names > 25, 'makeSign styles / makePlate / shopName variety (' + JSON.stringify(sg) + ')');
};
