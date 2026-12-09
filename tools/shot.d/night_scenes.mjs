// Night-render scene shots: dusk rain, a night lightning frame, a daytime explosion (flash → core
// → smoke), a power cut (lights on / off), the shop preview studio at night (neutral grade).
//
//   SCENE_OUT=/abs/dir SCENE_TAG=low SCENE_ONLY=rain,lightning,explosion,powercut,preview \
//     node tools/shot.mjs --q low --out /abs/dir/x.png --script tools/shot.d/night_scenes.mjs
//
// Prints `SCENE <tag> <name> {...}` with the canvas mean luma (0..255) and scene facts.
const OUT = process.env.SCENE_OUT || '/tmp';
const TAG = process.env.SCENE_TAG || 'q';
const ONLY = (process.env.SCENE_ONLY || 'rain,lightning,explosion,powercut,preview').split(',');

const lumaOf = (G) => {
  G.debug.render();
  const cv = G.renderer.canvas;
  const w = 64;
  const h = Math.round((w * cv.height) / cv.width);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(cv, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  let all = 0;
  for (let i = 0; i < d.length; i += 4) all += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  return Math.round(all / (w * h));
};

export default async (page, h) => {
  await h.evalG('window.__luma = ' + lumaOf.toString());
  const place = (G, x, z, hour, weather) => {
    G.debug.camRelease();
    G.debug.setTime(hour);
    G.debug.setWeather(weather);
    if (G.weather && G.weather.set) G.weather.set(weather, { instant: true });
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
  const shot = async (name, info) => {
    const file = OUT + '/' + TAG + '_' + name + '.png';
    await h.shot(file);
    const mean = await h.evalG((G) => window.__luma(G));
    console.log('SCENE ' + TAG + ' ' + name + ' ' + JSON.stringify(Object.assign({ mean }, info || {})));
  };

  if (ONLY.includes('rain')) {
    await h.evalG((G) => window.__place(G, -20, 120, 18.6, 'rain'));
    await h.settle(20000);
    await h.evalG((G) => G.debug.advance(1));
    await shot('rain_dusk', await h.evalG((G) => ({ rain: G.weather.visibleRain, wet: G.weather.wetness })));
  }

  if (ONLY.includes('lightning')) {
    await h.evalG((G) => window.__place(G, -20, 120, 22, 'storm'));
    await h.settle(20000);
    await h.evalG((G) => G.debug.advance(1));
    const base = await h.evalG((G) => window.__luma(G));
    await h.evalG((G) => {
      G.weather.strike();
      G.debug.advance(0.05);
    });
    await shot('lightning_night', await h.evalG((G, base) => ({ base, flash: +G.weather.lightning.toFixed(2) }), base));
  }

  if (ONLY.includes('explosion')) {
    await h.evalG((G) => {
      const s = window.__place(G, -20, 120, 13, 'clear');
      const fx = Math.sin(s.yaw || 0);
      const fz = Math.cos(s.yaw || 0);
      window.__boom = { x: G.player.pos.x + fx * 14, y: G.player.pos.y + 0.5, z: G.player.pos.z + fz * 14 };
    });
    await h.settle(20000);
    for (const [i, t] of [[0, 0.05], [1, 0.25], [2, 0.9]]) {
      await h.evalG((G, a) => {
        G.fx.clear();
        G.particles.clear();
        G.fx.explosion(window.__boom, 1.5);
        G.debug.advance(a.t);
        G.fx.shakeOffset && G.fx.shakeOffset.set(0, 0, 0);
      }, { t });
      await shot('explosion_day_' + i, { t });
    }
    await h.evalG((G) => {
      G.fx.clear();
      G.particles.clear();
    });
  }

  if (ONLY.includes('powercut')) {
    await h.evalG((G) => window.__place(G, -20, 120, 22, 'clear'));
    await h.settle(20000);
    await h.evalG((G) => G.debug.advance(0.6));
    await shot('powercut_before');
    const ev = await h.evalG((G) => {
      const e = G.worldEvents.trigger('power_cut', { force: true });
      G.debug.advance(2.5);
      return { started: !!e, dist: e && e.data && e.data.dist ? e.data.dist.id : null, lightsOn: e && e.data ? G.props.districtLightsOn(e.data.lightsOff) : null, dark: G.buildings.stats().darkChunks };
    });
    await shot('powercut_after', ev);
    await h.evalG((G) => {
      const p = G.player.pos;
      G.debug.cam(p.x - 60, p.y + 70, p.z - 60, p.x + 40, p.y, p.z + 40);
      G.debug.advance(0.3);
    });
    await shot('powercut_aerial');
    await h.evalG((G) => {
      G.debug.camRelease();
      if (G.worldEvents.stop) G.worldEvents.stop('power_cut');
      G.props.setDistrictLights(G.world.districtAt(G.player.pos.x, G.player.pos.z).id, true);
      G.buildings.setDistrictLights(G.world.districtAt(G.player.pos.x, G.player.pos.z).id, true);
    });
  }

  if (ONLY.includes('preview')) {
    await h.evalG((G) => window.__place(G, -20, 120, 22, 'clear'));
    await h.settle(20000);
    const info = await h.evalG((G) => {
      const car = G.vehicleModels.create('sedan');
      const obj = car && car.isObject3D ? car : car && car.group ? car.group : car && car.root;
      const ok = G.ui.preview3D(obj, { spin: 0 });
      G.debug.advance(0.5);
      const g = G.renderer.grade;
      return { ok, override: G.renderer.overrideActive, exposure: g.exposure, toe: g.toe, sat: g.saturation, contrast: g.contrast };
    });
    await shot('preview_night', info);
    await h.evalG((G) => G.ui.preview3D(null));
  }
};
