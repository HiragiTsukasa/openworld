// Economy visual checks. ECO_VIEW = comma list of: map, sign, night, shop, courier (default all).
// Shots go to ECO_OUT (directory, default dist/eco).
//   node tools/shot.mjs --out /tmp/x.png --script tools/shot.d/eco_view.mjs

import path from 'node:path';

export default async (page, h) => {
  const views = (process.env.ECO_VIEW || 'map,sign,night,shop,courier').split(',');
  const out = process.env.ECO_OUT || path.resolve('dist/eco');
  const shot = (n) => h.shot(path.join(out, n + '.png'));
  await h.evalG((G) => {
    G.debug.resetState();
    if (G.landmarks) {
      G.landmarks.spawnClerks = true;
      G.landmarks.spawnCustomers = true;
    }
    G.shops.spawnClerks = true;
    G.economy.set(50000000, 'test');
  });

  if (views.includes('map')) {
    const r = await h.evalG((G) => {
      const P = G.economy.properties;
      const safes = P.list.filter((p) => p.kind === 'safehouse' && !p.owned).sort((a, b) => a.price - b.price);
      P.buy(safes[0].id);
      P.buy(safes[3].id);
      const biz = P.list.filter((p) => p.kind === 'business');
      P.buy(biz[0].id);
      P.buy(biz[2].id);
      P.accrue(30);
      G.economy.world.refresh();
      const home = P.get(P.homeId()).poi;
      G.minimap.open({ focus: { x: home.x, z: home.z }, zoom: 0 });
      return { blips: G.economy.world.blipIds() };
    });
    await h.advance(0.5);
    h.log('map blips ' + JSON.stringify(r));
    h.log('saved ' + (await shot('map')));
    await h.evalG((G) => G.minimap.close());
  }

  const toShop = async (types, hour) => {
    return h.evalG(
      async (G, a) => {
        const sp = G.world.spawnPoint;
        let best = null;
        let bd = Infinity;
        for (const t of a.types) {
          for (const p of G.world.pois) {
            if (p.type !== t) continue;
            const d = (p.x - sp.x) ** 2 + (p.z - sp.z) ** 2;
            if (d < bd) {
              bd = d;
              best = p;
            }
          }
        }
        if (!best) return null;
        G.debug.setTime(a.hour);
        G.debug.teleport(best.x, best.z);
        await G.debug.settle(20000);
        G.debug.advance(1.5);
        G.economy.world.refresh();
        const s = G.economy.world.signs.find((x) => x.poi === best.id);
        return { poi: best.id, type: best.type, name: best.name, x: best.x, z: best.z, yaw: best.yaw, sign: s || null, open: G.shops.isOpen(best) };
      },
      { types, hour }
    );
  };

  for (const v of ['sign', 'night', 'closed']) {
    if (!views.includes(v)) continue;
    const r = await toShop(v === 'closed' ? ['bar'] : ['restaurant', 'bar', 'gun_shop'], v === 'night' ? 21.5 : v === 'closed' ? 12 : 15);
    h.log(v + ' ' + JSON.stringify(r));
    if (r && r.sign) {
      const s = r.sign;
      await h.evalG(
        (G, s) => {
          if (G.ui.dismissHint) G.ui.dismissHint();
          G.ui.hud.setVisible(false);
          if (G.touch && G.touch.setVisible) G.touch.setVisible(false);
          const a = s.yaw + 0.5;
          G.debug.cam(s.x + Math.sin(a) * 3.6, s.y + 1.5, s.z + Math.cos(a) * 3.6, s.x, s.y + 0.55, s.z);
        },
        { x: s.x, y: s.y, z: s.z, yaw: s.yaw }
      );
      await h.advance(0.3);
      h.log('saved ' + (await shot(v)));
      await h.evalG((G) => {
        G.debug.camRelease();
        G.ui.hud.setVisible(true);
        if (G.touch && G.touch.setVisible) G.touch.setVisible(true);
      });
    }
  }

  if (views.includes('shop')) {
    const r = await toShop(['convenience_store'], 14);
    const info = await h.evalG(async (G, r) => {
      const I = G.interiors;
      const door = I.doorSpot(r.poi) || null;
      const counter = I.counterSpot(r.poi) || null;
      if (door) G.player.teleport(door.x, NaN, door.z, door.yaw);
      G.debug.advance(1);
      if (counter) G.player.teleport(counter.x, NaN, counter.z, counter.yaw);
      G.debug.advance(1.2);
      const v = G.economy.world.visit;
      return { door, counter, interior: I.current ? I.current.id : null, visit: v ? { poi: v.poi.id, clerk: !!v.clerk } : null, shopEnts: [...G.entities.byType('shop')].length };
    }, r);
    h.log('shop ' + JSON.stringify(info));
    h.log('saved ' + (await shot('shop_enter')));
    await h.evalG((G, r) => G.shops.open(G.world.pois.find((p) => p.id === r.poi)), r);
    await h.advance(0.4);
    h.log('saved ' + (await shot('shop_panel')));
    await h.evalG((G) => G.ui.closePanel());
  }

  if (views.includes('courier')) {
    const r = await toShop(['car_dealer'], 11);
    const info = await h.evalG(async (G) => {
      G.economy.properties.courier = true;
      const ok = G.shops.vehicles.buy('sports', { color: 0xff3d71 });
      const d = G.economy.properties.delivery;
      return { ok, d: d ? { phase: d.phase, courier: d.courier } : null };
    });
    h.log('courier ' + JSON.stringify(info));
    for (let i = 0; i < 8; i++) {
      await h.advance(5);
      const st = await h.evalG((G) => {
        const d = G.economy.properties.delivery;
        const v = d && d.vehicle;
        const p = G.player.pos;
        return d ? { phase: d.phase, t: Math.round(d.t), dist: v ? Math.round(Math.hypot(v.pos.x - p.x, v.pos.z - p.z)) : -1, speed: v ? +v.speed.toFixed(1) : 0, driver: v && v.driver ? v.driver.type : null } : null;
      });
      h.log('  ' + JSON.stringify(st));
      if (st && st.phase === 'ready') break;
    }
    await h.evalG((G) => {
      const d = G.economy.properties.delivery;
      const v = d && d.vehicle;
      if (v) G.debug.cam(v.pos.x + 6, v.pos.y + 3, v.pos.z + 6, v.pos.x, v.pos.y + 0.8, v.pos.z);
    });
    await h.advance(1);
    h.log('saved ' + (await shot('courier')));
    await h.evalG((G) => G.debug.camRelease());
  }
  const errs = await h.errors();
  h.log('errors ' + JSON.stringify(errs.slice(0, 5)));
};
