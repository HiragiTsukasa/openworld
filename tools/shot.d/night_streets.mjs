// Night street readability shots + crop luminance (night-render package).
//
//   NIGHT_OUT=/abs/dir NIGHT_TAG=low NIGHT_HOUR=22 NIGHT_ONLY=street,neon \
//     node tools/shot.mjs --q low --out /abs/dir/x.png --script tools/shot.d/night_streets.mjs
//
// Views: street (downtown findDriveSpot(-20,120), chase cam), neon (774,236), level (-76,79),
// close (player close-up), facade (lit windows from street level), aerial (downtown from 70 m). For each view prints the mean luma of
// the canvas (0..255) and of the lower-left street crop (x 2-32 %, y 62-84 %).
const OUT = process.env.NIGHT_OUT || '/tmp';
const TAG = process.env.NIGHT_TAG || 'q';
const HOUR = Number(process.env.NIGHT_HOUR || 22);
const ONLY = (process.env.NIGHT_ONLY || 'street,neon,level,close,facade,aerial').split(',');
const WEATHER = process.env.NIGHT_WEATHER || 'clear';
const LEVELS = process.env.NIGHT_LEVELS ? JSON.parse(process.env.NIGHT_LEVELS) : null; // tuning: overrides for G.sky.nightLevels

const measure = (G) => {
  G.debug.render();
  const cv = G.renderer.canvas;
  const w = 96;
  const h = Math.round((w * cv.height) / cv.width);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(cv, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  let all = 0;
  let crop = 0;
  let nc = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      all += l;
      if (x >= w * 0.02 && x < w * 0.32 && y >= h * 0.62 && y < h * 0.84) {
        crop += l;
        nc++;
      }
    }
  }
  return { mean: Math.round(all / (w * h)), crop: Math.round(crop / Math.max(1, nc)), sky: G.debug.skyInfo && G.debug.skyInfo() };
};

export default async (page, h) => {
  const go = async (name, setup) => {
    if (!ONLY.includes(name)) return;
    await h.evalG(setup, { hour: HOUR, weather: WEATHER });
    await h.settle(20000);
    await h.evalG((G) => G.debug.advance(0.6));
    const file = OUT + '/' + TAG + '_' + name + '.png';
    await h.shot(file);
    const m = await h.evalG(measure);
    console.log('NIGHT ' + TAG + ' ' + name + ' ' + JSON.stringify(m));
  };
  const place = (G, x, z, a) => {
    G.debug.camRelease();
    G.debug.setTime(a.hour);
    G.debug.setWeather(a.weather);
    if (G.weather && G.weather.set) G.weather.set(a.weather, { instant: true });
    const s = G.debug.findDriveSpot(x, z, { length: 50 }) || { x, z, yaw: 0 };
    G.debug.teleport(s.x, s.z);
    G.player.yaw = s.yaw || 0;
    if (G.cameraRig) {
      G.cameraRig.yaw = s.yaw || 0;
      if (G.cameraRig.snap) G.cameraRig.snap();
    }
    G.debug.advance(1.5, { render: false });
    return s;
  };
  await h.evalG('window.__place = ' + place.toString());
  if (LEVELS) await h.evalG((G, L) => Object.assign(G.sky.nightLevels, L), LEVELS);
  await go('street', (G, a) => window.__place(G, -20, 120, a));
  await go('neon', (G, a) => window.__place(G, 774, 236, a));
  await go('level', (G, a) => window.__place(G, -76, 79, a));
  await go('close', (G, a) => {
    const s = window.__place(G, -20, 120, a);
    const y = G.player.pos.y;
    const fx = Math.sin(s.yaw || 0);
    const fz = Math.cos(s.yaw || 0);
    G.debug.cam(G.player.pos.x + fx * 3.2 + fz * 0.8, y + 1.7, G.player.pos.z + fz * 3.2 - fx * 0.8, G.player.pos.x, y + 1.1, G.player.pos.z);
  });
  await go('facade', (G, a) => {
    // lit windows up close: look sideways and up at the street's facades
    const s = window.__place(G, -20, 120, a);
    const p = G.player.pos;
    const fx = Math.sin(s.yaw || 0);
    const fz = Math.cos(s.yaw || 0);
    G.debug.cam(p.x + fz * 2 - fx * 4, p.y + 2, p.z - fx * 2 - fz * 4, p.x - fz * 24 + fx * 10, p.y + 9, p.z + fx * 24 + fz * 10);
  });
  await go('aerial', (G, a) => {
    window.__place(G, -20, 120, a);
    const p = G.player.pos;
    G.debug.cam(p.x - 60, p.y + 70, p.z - 60, p.x + 40, p.y, p.z + 40);
  });
  await h.evalG((G) => G.debug.camRelease());
};
