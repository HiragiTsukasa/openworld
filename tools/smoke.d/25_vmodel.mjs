// Vehicle model scenario (module vmodel): every road vehicle id (+ trailer) at LOD0 and LOD1 —
// structure (wheels inside the footprint, seats, doors with working pivots, colliders, lamp
// positions), the instance API (setLights / setDamage / burnt / popTire / breakGlass / setDirt /
// setColor / setJoint / dispose), triangle and draw-call budgets, cached create time, the
// fallback for unknown ids and ambient id picking. Takes one screenshot (shots/vmodel-lineup).

export const timeout = 300;

export default async (page, h) => {
  const api = await h.evalG((G) => {
    const vm = G.vehicleModels;
    const missing = [];
    for (const k of ['create', 'createVehicleModel', 'defs', 'ids', 'roadIds', 'extraIds', 'pickId', 'spawnWeight', 'prewarm', 'stats', 'lineup']) {
      if (vm[k] === undefined || vm[k] === null) missing.push(k);
    }
    const defIssues = [];
    for (const id of vm.ids) {
      const d = vm.defs[id];
      if (!d) {
        defIssues.push(id + ': no def');
        continue;
      }
      if (d.id !== id) defIssues.push(id + ': id mismatch');
      if (!d.name || !d.maker) defIssues.push(id + ': name/maker');
      if (!(d.dims && d.dims.length > 0 && d.dims.width > 0 && d.dims.height > 0)) defIssues.push(id + ': dims');
      if (!(d.mass > 0 && d.maxSpeed > 0)) defIssues.push(id + ': mass/maxSpeed');
      if (!Array.isArray(d.seats) || d.seats.length < 1) defIssues.push(id + ': seats');
    }
    return { missing, defIssues, roadIds: vm.roadIds.slice(), extraIds: vm.extraIds.slice(), nIds: vm.ids.length };
  });
  h.assert(api.missing.length === 0, 'G.vehicleModels API complete (missing: ' + api.missing.join(', ') + ')');
  h.assert(api.defIssues.length === 0, 'vehicle defs complete (' + api.defIssues.slice(0, 6).join('; ') + ')');
  h.assert(api.roadIds.length >= 34, 'road ids: ' + api.roadIds.length);

  // ---- every road model, both LODs ----------------------------------------------------------------
  const BIG = ['bus', 'fire_truck', 'semi', 'garbage_truck', 'tow_truck', 'box_truck', 'swat_van', 'ambulance', 'limo', 'monster_truck'];
  const res = await h.evalG(
    (G, a) => {
      const vm = G.vehicleModels;
      const out = { issues: [], budget: [], maxTris0: 0, maxTris1: 0, maxDc0: 0, maxDc1: 0, sum1: 0, n1: 0, errors: [] };
      const issue = (s) => {
        if (out.issues.length < 40) out.issues.push(s);
      };
      const ids = a.ids;
      const BIG_SET = new Set(a.big);
      for (const id of ids) {
        for (const lod of [0, 1]) {
          let m = null;
          try {
            m = vm.create(id, { seed: 5, lod, color: 0x3366aa });
            const d = m.def;
            const tag = id + '@' + lod;
            if (!m.group || !m.group.isObject3D) issue(tag + ': no group');
            if (d.id !== id) issue(tag + ': def ' + d.id);
            if (m.wheels.length !== d.wheelCount) issue(tag + ': wheels ' + m.wheels.length + ' vs ' + d.wheelCount);
            for (const w of m.wheels) {
              if (!w.pivot || !w.spin || !(w.radius > 0)) issue(tag + ': wheel fields');
              else if (Math.abs(w.pos.x) > d.dims.width / 2 + 0.06 || Math.abs(w.pos.z) > d.dims.length / 2 + 0.05 || Math.abs(w.pos.y - w.radius) > 0.05) {
                issue(tag + ': wheel outside footprint ' + JSON.stringify(w.pos));
              }
            }
            if (m.seats.length !== d.seats.length) issue(tag + ': seats ' + m.seats.length);
            for (const s of m.seats) {
              if (Math.abs(s.pos.x) > d.dims.width / 2 || Math.abs(s.pos.z) > d.dims.length / 2 || s.pos.y < 0 || s.pos.y > d.dims.height) issue(tag + ': seat outside body');
            }
            if (!(m.colliders.length >= 1 && m.colliders.every((c) => c.half.every((v) => v > 0)))) issue(tag + ': colliders');
            if (!['bicycle', 'go_kart', 'trailer'].includes(id) && m.headlightPos.length < 1) issue(tag + ': no headlightPos');
            for (const dr of m.doors) {
              if (!dr.pivot) issue(tag + ': door without pivot');
              const r0 = dr.pivot.rotation.y + dr.pivot.rotation.x + dr.pivot.position.z;
              dr.open = 1;
              const r1 = dr.pivot.rotation.y + dr.pivot.rotation.x + dr.pivot.position.z;
              dr.open = 0;
              const r2 = dr.pivot.rotation.y + dr.pivot.rotation.x + dr.pivot.position.z;
              if (Math.abs(r1 - r0) < 0.05 || Math.abs(r2 - r0) > 1e-6) issue(tag + ': door pivot does not move / return');
            }
            if (id === 'bicycle') {
              for (const n of ['handlebarL', 'handlebarR', 'footPegL', 'footPegR']) if (!m.parts[n]) issue(tag + ': anchor ' + n);
            }
            // instance API
            m.setLights({ head: true, tail: true, brake: true, reverse: true, indL: 0.3, siren: 0.2, interior: true, high: true });
            m.setColor(0xff3d71, 0x2de2e6, 0xffd23f);
            m.setDirt(0.6);
            if (m.joints) for (const k in m.joints) m.setJoint(k, 0.7);
            m.setDamage('front', 0.8);
            m.setDamage('left', 0.5);
            m.breakGlass('all', 1);
            m.breakGlass('windscreen', 2);
            if (m.wheels.length) m.popTire(0);
            m.setDamage('all', 1);
            if (!m.burnt) issue(tag + ': setDamage(all, 1) is not burnt');
            m.setDamage('all', 0);
            if (m.burnt) issue(tag + ': repair did not clear burnt');
            m.setLights({ head: false, tail: false, brake: false, reverse: false, indL: false, siren: false, interior: false, high: false });
            const tris = m.info.tris;
            const dc = m.info.drawCalls;
            const cap = lod === 1 ? 950 : BIG_SET.has(id) ? 7000 : 5600;
            if (tris > cap) out.budget.push(tag + ' ' + tris + ' > ' + cap);
            if (dc > (lod === 1 ? 2 : 6)) out.budget.push(tag + ' draw calls ' + dc);
            if (lod === 0) {
              out.maxTris0 = Math.max(out.maxTris0, tris);
              out.maxDc0 = Math.max(out.maxDc0, dc);
            } else {
              out.maxTris1 = Math.max(out.maxTris1, tris);
              out.sum1 += tris;
              out.n1++;
              out.maxDc1 = Math.max(out.maxDc1, dc);
            }
          } catch (e) {
            out.errors.push(id + '@' + lod + ': ' + String(e && e.stack ? e.stack : e).slice(0, 300));
          }
          if (m) {
            try {
              m.dispose();
              m.dispose();
            } catch (e) {
              out.errors.push(id + '@' + lod + ' dispose: ' + String(e).slice(0, 200));
            }
          }
        }
      }
      return out;
    },
    { ids: api.roadIds.concat(api.extraIds), big: BIG }
  ).catch((e) => ({ errors: [String(e)], issues: [], budget: [] }));
  h.assert(res.errors.length === 0, 'every road model builds and runs its API without errors (' + res.errors.slice(0, 2).join(' | ') + ')');
  h.assert(res.issues.length === 0, 'road model structure valid (' + res.issues.slice(0, 6).join('; ') + ')');
  const avg1 = Math.round(res.sum1 / Math.max(1, res.n1));
  h.assert(avg1 <= 700, 'LOD1 averages ~600 tris (' + avg1 + ')');
  h.assert(res.budget.length === 0, 'tri / draw-call budgets (LOD0 max ' + res.maxTris0 + ' tris ' + res.maxDc0 + ' dc, LOD1 max ' + res.maxTris1 + ' tris ' + res.maxDc1 + ' dc) ' + res.budget.slice(0, 6).join('; '));

  // ---- special vehicles (boats, aircraft, armour, future craft), both LODs --------------------------
  const sp = await h.evalG((G) => {
    const vm = G.vehicleModels;
    const SPECIAL = new Set(['boat', 'heli', 'plane', 'tank', 'special']);
    const ids = vm.ids.filter((id) => SPECIAL.has(vm.defs[id].class));
    const out = { ids, issues: [], budget: [], errors: [], max0: 0, max1: 0, maxDc0: 0, maxDc1: 0 };
    const issue = (s) => {
      if (out.issues.length < 40) out.issues.push(s);
    };
    const PARTS = {
      boat: ['buoyancyPoints'],
      heli: ['rotor', 'tailRotor', 'blur', 'doorFL', 'doorFR'],
      plane: ['gear', 'ailerons', 'elevator', 'rudder', 'flaps'],
      tank: ['turret', 'barrel', 'muzzle'],
    };
    const BIG = new Set(['yacht', 'jet', 'fishing_boat', 'tank', 'seaplane']);
    const has = (p) => !!p && (!Array.isArray(p) || p.length > 0);
    for (const id of ids) {
      for (const lod of [0, 1]) {
        let m = null;
        const tag = id + '@' + lod;
        try {
          m = vm.create(id, { seed: 3, lod, color: 0x3366aa });
          const d = m.def;
          if (m.wheels.length !== d.wheelCount) issue(tag + ': wheels ' + m.wheels.length + ' vs ' + d.wheelCount);
          if (m.seats.length !== d.seats.length) issue(tag + ': seats ' + m.seats.length);
          for (const s of m.seats) {
            if (Math.abs(s.pos.x) > d.dims.width / 2 || Math.abs(s.pos.z) > d.dims.length / 2 || s.pos.y < 0 || s.pos.y > d.dims.height) issue(tag + ': seat outside body');
          }
          if (!(m.colliders.length >= 1 && m.colliders.every((c) => c.half.every((v) => v > 0)))) issue(tag + ': colliders');
          for (const c of m.colliders) if (c.shape === 'hull' && !(c.points && c.points.length >= 12 && c.points.length % 3 === 0)) issue(tag + ': hull points');
          if (m.headlightPos.length < 1) issue(tag + ': no headlightPos');
          for (const p of PARTS[d.class] || []) if (!has(m.parts[p])) issue(tag + ': parts.' + p);
          for (const k of ['setGear', 'setSurfaces', 'setInputs', 'setSpin', 'setTracks', 'setBeam']) if (typeof m[k] !== 'function') issue(tag + ': ' + k);
          if (d.class === 'boat') {
            if (!(m.waterline > 0) || m.buoyancyPoints.length < 4) issue(tag + ': waterline / buoyancy');
            if (id === 'jetski' ? !(m.parts.handlebarL && m.parts.handlebarR) : !m.parts.helm) issue(tag + ': helm anchor');
          }
          if (d.class === 'heli' && !(m.seats[0].pos.z > 1.2)) issue(tag + ': pilot seat not forward');
          if (d.flags.body === 'prop' && !m.parts.propeller) issue(tag + ': propeller');
          if (d.flags.searchlight && !m.parts.searchlight) issue(tag + ': searchlight');
          if (d.class === 'tank' && !(Array.isArray(m.muzzle) && m.muzzle.length === 3 && m.muzzle[2] > 1)) issue(tag + ': muzzle array');
          if (id === 'tank' && !(lod === 1 || m.parts.tread)) issue(tag + ': tread');
          if (id === 'ufo' && !(m.parts.ring && m.parts.beam && m.parts.gear.length === 3)) issue(tag + ': ufo parts');
          if (id === 'apc' && !(m.waterline > 0 && m.joints && 'ramp' in m.joints)) issue(tag + ': apc ramp / waterline');
          // gear / surfaces / joints / lamps / damage
          if (m.parts.gear.length) {
            const g = m.parts.gear[0];
            const before = g.rotation.x + g.rotation.z + g.position.y;
            m.setGear(0);
            const after = g.rotation.x + g.rotation.z + g.position.y;
            if (m.gearDown !== 0 || Math.abs(after - before) < 0.05) issue(tag + ': setGear does not retract');
            m.setGear(1);
            if (Math.abs(g.rotation.x + g.rotation.z + g.position.y - before) > 1e-5) issue(tag + ': setGear does not restore');
          }
          if (m.parts.ailerons.length) {
            m.setSurfaces({ aileron: 1, elevator: -1, rudder: 1, flaps: 1 });
            if (Math.abs(m.parts.ailerons[0].rotation.x) < 0.1 || Math.abs(m.parts.ailerons[0].rotation.x + m.parts.ailerons[1].rotation.x) > 1e-4) issue(tag + ': ailerons');
            m.setSurfaces({ aileron: 0, elevator: 0, rudder: 0, flaps: 0 });
          }
          for (const dr of m.doors) {
            dr.open = 1;
            dr.open = 0;
          }
          if (m.joints) for (const k in m.joints) m.setJoint(k, 0.7);
          m.setLights({ head: true, tail: true, siren: 0.2, nav: true, search: true, glow: 1 });
          m.setBeam(true);
          m.setDamage('front', 0.8);
          m.breakGlass('all', 1);
          m.setDamage('all', 1);
          if (!m.burnt) issue(tag + ': not burnt');
          if (m.parts.tailBlades && m.parts.tailBlades.scale.x > 0.01) issue(tag + ': wreck pose');
          m.setDamage('all', 0);
          if (m.burnt || (m.parts.tailBlades && m.parts.tailBlades.scale.x < 0.99)) issue(tag + ': repair');
          m.setLights({ head: false, tail: false, siren: false, nav: false, search: false, glow: false });
          m.setBeam(false);
          const tris = m.info.tris;
          const dc = m.info.drawCalls;
          const cap = lod === 1 ? (BIG.has(id) ? 1800 : 1300) : BIG.has(id) ? 9000 : 6500;
          if (tris > cap) out.budget.push(tag + ' ' + tris + ' > ' + cap);
          if (dc > (lod === 1 ? 3 : 6)) out.budget.push(tag + ' draw calls ' + dc);
          if (lod === 0) {
            out.max0 = Math.max(out.max0, tris);
            out.maxDc0 = Math.max(out.maxDc0, dc);
          } else {
            out.max1 = Math.max(out.max1, tris);
            out.maxDc1 = Math.max(out.maxDc1, dc);
          }
        } catch (e) {
          out.errors.push(tag + ': ' + String(e && e.stack ? e.stack : e).slice(0, 300));
        }
        if (m) {
          try {
            m.dispose();
            m.dispose();
          } catch (e) {
            out.errors.push(tag + ' dispose: ' + String(e).slice(0, 200));
          }
        }
      }
    }
    return out;
  }).catch((e) => ({ ids: [], errors: [String(e)], issues: [], budget: [] }));
  h.assert(sp.ids.length >= 14, 'special ids: ' + sp.ids.length);
  h.assert(sp.errors.length === 0, 'every special model builds and runs its API (' + sp.errors.slice(0, 2).join(' | ') + ')');
  h.assert(sp.issues.length === 0, 'special model structure valid (' + sp.issues.slice(0, 6).join('; ') + ')');
  h.assert(sp.budget.length === 0, 'special budgets (LOD0 max ' + sp.max0 + ' tris ' + sp.maxDc0 + ' dc, LOD1 max ' + sp.max1 + ' tris ' + sp.maxDc1 + ' dc) ' + sp.budget.slice(0, 6).join('; '));

  // live animator: rotor blur, blade swap, tread scroll, ring spin (models in the scene, frames advanced)
  await h.evalG((G) => {
    const vm = G.vehicleModels;
    const keep = (G.__vmodelSmoke = {});
    for (const id of ['helicopter', 'prop_plane', 'tank', 'ufo']) {
      const m = vm.create(id, { lod: 0 });
      m.group.position.set(0, -500, 0);
      G.scene.add(m.group);
      keep[id] = m;
    }
    keep.helicopter.setSpin('all', 40);
    keep.prop_plane.setSpin('propeller', 60);
    keep.tank.setTracks(3, -2);
    keep.ufo.setLights({ glow: 1 });
    keep.ringStart = keep.ufo.parts.ring.rotation.y;
  });
  // the animator runs from the scene-graph matrix update (normally the render): drive it explicitly
  for (let i = 0; i < 8; i++) {
    await h.advance(0.08);
    await h.evalG((G) => {
      const k = G.__vmodelSmoke;
      for (const id of ['helicopter', 'prop_plane', 'tank', 'ufo']) k[id].group.updateMatrixWorld(true);
    });
  }
  const live = await h.evalG((G) => {
    const k = G.__vmodelSmoke;
    const hm = k.helicopter;
    const pm = k.prop_plane;
    const tm = k.tank;
    const r = {
      rotorBlur: hm.blur.rotor || 0,
      bladesHidden: hm.parts.rotorBlades.scale.x < 0.01,
      blurVisible: !!hm.parts.blur.visible,
      propBlur: pm.blur.propeller || 0,
      tread: tm.parts.tread.material.userData.uTrack.value.toArray(),
      ring: Math.abs(k.ufo.parts.ring.rotation.y - k.ringStart),
      glow: k.ufo.lampUniforms[11 - 1] || 0,
    };
    hm.setSpin('all', null);
    for (const id of ['helicopter', 'prop_plane', 'tank', 'ufo']) {
      G.scene.remove(k[id].group);
      k[id].dispose();
    }
    delete G.__vmodelSmoke;
    return r;
  });
  h.assert(live.rotorBlur > 0.6 && live.bladesHidden && live.blurVisible, 'spinning rotor swaps blades for the blur disc (' + JSON.stringify(live) + ')');
  h.assert(live.propBlur > 0.6, 'propeller blur (' + live.propBlur.toFixed(2) + ')');
  h.assert(Math.abs(live.tread[0]) > 0.1 && Math.abs(live.tread[1]) > 0.1 && Math.sign(live.tread[0]) !== Math.sign(live.tread[1]), 'track tread UV scrolls per side (' + live.tread.map((v) => v.toFixed(2)).join(', ') + ')');
  h.assert(live.ring > 0.1, 'UFO light ring rotates');

  // ---- cached create cost, fallback, picking ------------------------------------------------------
  const misc = await h.evalG((G) => {
    const vm = G.vehicleModels;
    const ms = [];
    for (const id of ['sedan', 'bus', 'motorcycle']) {
      vm.create(id, { lod: 0 }).dispose();
      const t0 = performance.now();
      for (let i = 0; i < 10; i++) vm.create(id, { lod: 0, seed: i }).dispose();
      ms.push((performance.now() - t0) / 10);
    }
    const warn = console.warn;
    let warns = 0;
    console.warn = () => {
      warns++;
    };
    let fb1;
    let fb2;
    try {
      fb1 = vm.create('no_such_car_' + Math.floor(Math.random() * 1e6));
      fb2 = vm.create('no_such_car_x');
      fb2.dispose();
      fb2 = vm.create('no_such_car_x');
    } finally {
      console.warn = warn;
    }
    const fallback = fb1.def.id === 'sedan' && fb2.def.id === 'sedan';
    fb1.dispose();
    fb2.dispose();
    let r = 1;
    const rnd = () => {
      r = (r * 16807) % 2147483647;
      return (r - 1) / 2147483646;
    };
    const picks = {};
    for (let i = 0; i < 200; i++) {
      const id = vm.pickId(rnd, { district: 'downtown', hour: 14 });
      picks[id] = (picks[id] || 0) + 1;
    }
    const pickOk = Object.keys(picks).every((id) => !!vm.defs[id]) && Object.keys(picks).length >= 5;
    return { ms, warns, fallback, pickOk, nPicks: Object.keys(picks).length };
  });
  h.log('vmodel cached create ms: ' + misc.ms.map((x) => x.toFixed(2)).join(' / '));
  h.assert(Math.max(...misc.ms) < 6, 'cached create is cheap (' + misc.ms.map((x) => x.toFixed(2)).join(' / ') + ' ms; target < 2 ms on desktop)');
  h.assert(misc.fallback && misc.warns === 2, 'unknown ids fall back to sedan with one warning each (' + misc.warns + ')');
  h.assert(misc.pickOk, 'pickId returns valid ids (' + misc.nPicks + ' distinct)');

  // ---- line-up screenshot -------------------------------------------------------------------------
  const shown = await h.evalG((G) => {
    if (!G.debug.vehicleLineup) return false;
    G.debug.vehicleLineup(null);
    return true;
  });
  if (shown) {
    await h.advance(0.05);
    await h.shot('vmodel-lineup');
  }
  await h.evalG((G) => {
    G.vehicleModels.lineup(null);
    G.debug.showcase(null);
  });
};
