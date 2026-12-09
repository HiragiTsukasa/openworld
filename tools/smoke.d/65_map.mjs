// Map scenario (radar + full map declutter): the world map underlay carries no baked text (vector
// labels only), the radar keeps at most ~12 icons with none on the player arrow — on foot downtown
// and in a helicopter at ~240 m / ~650 m — the arrow is drawn on top of everything, the full map's
// default filter hides parking / bus stops, the 'base' chip shows owned property / vehicle blips
// only, street zoom builds crisp terrain tiles, and the radar dims indoors.

export const timeout = 240;

export default async (page, h) => {
  // ---- underlay: no baked labels ----------------------------------------------------------------
  const img = await h.evalG((G) => {
    const m = G.world.mapImage;
    return { ok: !!m, noText: !!(m && m.mgNoText), layers: m && m.mgLayers ? m.mgLayers() : null, tile: !!(m && typeof m.mgTile === 'function') };
  });
  h.log('mapImage ' + JSON.stringify(img));
  h.assert(img.ok && img.noText && Array.isArray(img.layers) && !img.layers.some((n) => /label|text|name/i.test(n)), 'map underlay has no baked text layer (' + (img.layers || []).join(',') + ')');
  h.assert(img.tile, 'map underlay renders crisp street-zoom tiles');

  // ---- radar on foot downtown -------------------------------------------------------------------
  const foot = await h.evalG((G) => {
    G.debug.setTime(11);
    const s = G.debug.findDriveSpot(-20, 120) || { x: -20, z: 120 };
    G.debug.teleport(s.x, s.z);
    G.debug.advance(1.2);
    return Object.assign({}, G.minimap.radarStats);
  });
  h.log('radar foot ' + JSON.stringify(foot));
  h.assert(foot.icons > 0 && foot.icons <= 12 && foot.arrowHits === 0, 'radar on foot downtown: ≤ 12 icons, none on the arrow (' + foot.icons + ')');

  // ---- arrow on top: a blip right on the player is drawn under the arrow ---------------------------
  const top = await h.evalG((G) => {
    const p = G.player.pos;
    G.minimap.addBlip({ id: 'smoke_under_arrow', pos: { x: p.x, y: p.y, z: p.z }, icon: 'star', color: '#ff2050', big: true, route: true });
    G.debug.advance(0.4);
    const cv = document.querySelector('.mg-radar-canvas');
    let px = null;
    if (cv) {
      const c = Math.floor(cv.width / 2);
      const d = cv.getContext('2d').getImageData(c - 1, c - 1, 3, 3).data;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let i = 0; i < d.length; i += 4) {
        r += d[i];
        g += d[i + 1];
        b += d[i + 2];
      }
      px = [r / 9, g / 9, b / 9].map(Math.round);
    }
    G.minimap.removeBlip('smoke_under_arrow');
    G.debug.advance(0.2);
    return { px };
  });
  h.log('arrow ' + JSON.stringify(top));
  h.assert(top.px && top.px[1] > 170 && top.px[2] > 170 && Math.abs(top.px[0] - top.px[1]) < 50, 'player arrow is drawn on top of a blip at the player (' + top.px + ')');

  // ---- helicopter at ~240 m and ~650 m ----------------------------------------------------------
  const heli = await h.evalG((G) => {
    const out = {};
    G.debug.teleport(200, 300);
    const v = G.debug.spawnVehicle('helicopter', { pos: { x: 200, y: G.world.heightAt(200, 300) + 1, z: 300 }, yaw: Math.PI * 1.25 });
    G.debug.enterVehicle(v);
    G.debug.advance(0.5, { render: false });
    for (const [tag, x, y, z] of [
      ['h240', 250, 260, 350],
      ['h650', -200, 650, -600],
    ]) {
      v.setTransform(x, y, z, Math.PI * 1.25);
      G.input.simulate({ lift: 0.1 });
      G.debug.advance(1.5, { render: false });
      G.debug.advance(1.0);
      out[tag] = Object.assign({}, G.minimap.radarStats);
      out[tag].range = Math.round(out[tag].range);
      out[tag].alt = Math.round(v.pos.y - G.world.heightAt(v.pos.x, v.pos.z));
    }
    G.input.simulate(null);
    G.player.exitVehicle({ instant: true });
    G.debug.advance(0.3, { render: false });
    return out;
  });
  h.log('radar heli ' + JSON.stringify(heli));
  for (const k of ['h240', 'h650']) h.assert(heli[k].icons <= 12 && heli[k].arrowHits === 0, 'radar in a helicopter ' + k + ' (' + heli[k].alt + ' m AGL, range ' + heli[k].range + '): ≤ 12 icons, none on the arrow (' + heli[k].icons + ')');
  h.assert(heli.h650.range > heli.h240.range, 'radar range grows with altitude (' + heli.h240.range + ' → ' + heli.h650.range + ')');

  // ---- full map: default filter hides parking / bus stops; 'base' chip -----------------------------
  const full = await h.evalG((G) => {
    const o = {};
    const P = G.economy && G.economy.properties;
    const s = G.debug.findDriveSpot(-20, 120) || { x: -20, z: 120 };
    G.debug.teleport(s.x, s.z);
    G.debug.advance(0.3, { render: false });
    const p = G.player.pos;
    // an owned safehouse puts a 'base' blip on the map; an unrelated blip of another kind next to it
    let granted = null;
    if (P && P.list) {
      const home = P.list.filter((x) => x && x.kind !== 'business' && !x.owned && x.poi).sort((a, b) => Math.hypot(a.poi.x - p.x, a.poi.z - p.z) - Math.hypot(b.poi.x - p.x, b.poi.z - p.z))[0];
      if (home && P.grant(home.id, { quiet: true }).ok) granted = home;
    }
    G.minimap.addBlip({ id: 'smoke_job', pos: { x: s.x + 30, y: 0, z: s.z + 30 }, icon: 'briefcase', color: '#ffd23f', kind: 'job' });
    G.debug.advance(1.2);
    G.minimap.open({ zoom: 1 });
    G.debug.advance(0.4);
    o.filter = G.minimap.view.filter;
    const all = G.minimap.view;
    o.allKinds = all.blipKinds;
    o.allPois = all.pois;
    o.nearHidden = G.world.pois.filter((q) => (q.type === 'parking' || q.type === 'bus_stop') && Math.hypot(q.x - s.x, q.z - s.z) < 300).length;
    o.chips = [...document.querySelectorAll('.mg-mv-chip')].map((n) => n.dataset.cat);
    o.baseChip = o.chips.includes('base');
    G.minimap.setMapFilter('base');
    G.debug.advance(0.3);
    o.baseKinds = G.minimap.view.blipKinds;
    o.baseTypes = [...new Set(G.minimap.view.poiTypes)];
    o.baseOn = !!document.querySelector('.mg-mv-chip.on[data-cat="base"]');
    G.minimap.setMapFilter('all');
    G.debug.advance(0.2);
    // street zoom: crisp tiles get built
    G.minimap.close();
    G.minimap.open({ zoom: 2 });
    G.debug.advance(0.3);
    o.streetTypes = [...new Set(G.minimap.view.poiTypes)];
    o.pending = G.minimap.flushMapTiles(15000);
    o.tiles = Object.assign({}, G.minimap.mapTiles);
    G.minimap.close();
    G.debug.advance(0.2);
    G.minimap.removeBlip('smoke_job');
    if (granted) {
      granted.owned = false;
      if (P._countOwned) P._countOwned();
    }
    o.granted = !!granted;
    return o;
  });
  h.log('full map ' + JSON.stringify(full));
  h.assert(full.filter === 'all' && full.allKinds.includes('job') && full.allPois > 0, 'full map: default filter shows POIs and blips');
  h.assert(full.granted && full.baseChip && full.allKinds.includes('base'), "owned property shows as a 'base' blip with a 'base' chip");
  h.assert(full.baseOn && full.baseKinds.length > 0 && full.baseKinds.every((k) => k === 'base') && !full.baseTypes.some((t) => t === 'parking' || t === 'convenience_store' || t === 'bar'), "'base' filter shows owned property / vehicle blips only (" + full.baseKinds.join(',') + ' / ' + full.baseTypes.join(',') + ')');
  h.assert(full.nearHidden > 0 && full.streetTypes.length > 0 && !full.streetTypes.includes('parking') && !full.streetTypes.includes('bus_stop'), 'default map filter hides parking / bus stops (' + full.nearHidden + ' nearby; drawn ' + full.streetTypes.join(',') + ')');
  h.assert(full.pending === 0 && full.tiles.ready > 0, 'street zoom builds crisp terrain tiles (' + JSON.stringify(full.tiles) + ')');

  // ---- indoors: the radar dims and names the interior ---------------------------------------------
  const inside = await h.evalG((G) => {
    const I = G.interiors;
    const def = I && I.list && I.list.find((d) => d && d.center && (d.name || (d.poi && d.poi.name)));
    if (!def) return { skip: true };
    const y = def.frame && Number.isFinite(def.frame.y) ? def.frame.y : NaN;
    G.player.teleport(def.center.x, Number.isFinite(y) ? y + 0.2 : NaN, def.center.z, 0);
    G.debug.advance(1.0);
    const o = { indoors: I.isIndoors, rs: G.minimap.radarStats.indoors, name: G.minimap.radarStats.interior };
    const s = G.debug.findDriveSpot(-20, 120) || { x: -20, z: 120 };
    G.debug.teleport(s.x, s.z);
    G.debug.advance(1.0);
    o.after = G.minimap.radarStats.indoors;
    o.afterIndoors = I.isIndoors;
    return o;
  });
  h.log('indoors ' + JSON.stringify(inside));
  if (!inside.skip) {
    h.assert(inside.rs === inside.indoors && (!inside.indoors || inside.name.length > 0), 'radar dims indoors and shows the interior name (' + inside.indoors + ', ' + inside.name + ')');
    h.assert(inside.after === false && inside.afterIndoors === false, 'radar restores outside');
  }
};
