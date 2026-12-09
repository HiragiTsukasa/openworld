// Vehicle physics scenario (module vphys), on floating test pads (no world geometry involved):
// acceleration / top speed, braking, full-lock circle (no flip), player drift hold, ramp jump,
// head-on collision damage + events, NPC run-over, bullet → flat tyre, damage → fire →
// explosion → burning wreck → push, water sinking (when deep water is found), rail → physics
// promotion at speed, a custom controller class via registerVehicleClass, 20-vehicle step budget.
// Final wave: bus / van / truck climb 30 % and 45 % ramps from a standstill (at the foot and on
// the slope), aircraft in flight are not held over chunks without colliders (grounded vehicles
// are), `vehicle:repair`, `setTuning`, a vehicle flown by its autopilot is not evicted at the cap.

export const timeout = 360;

export default async (page, h) => {
  const r = await h.evalG((G) => {
    const out = { errors: [] };
    const R = G.physics.RAPIER;
    const st = (d) => G.debug.advance(d, { render: false });
    const hold0 = G.vehicles.holdOutsidePhysics;
    G.vehicles.holdOutsidePhysics = false;
    const home = G.player.pos.clone();
    const cols = [];
    const box = (x, y, z, hx, hy, hz, pitch) => {
      const a = pitch || 0;
      const c = G.physics.addStatic(R.ColliderDesc.cuboid(hx, hy, hz).setFriction(0.9), { pos: { x, y, z }, rot: { x: Math.sin(-a / 2), y: 0, z: 0, w: Math.cos(a / 2) }, groups: 'STATIC' });
      cols.push(c);
      return c;
    };
    const Y = 800;
    const X0 = -1200;
    const Z0 = -1500;
    box(X0, Y - 0.5, Z0, 150, 0.5, 1600, 0); // 300 m x 3.2 km slab
    const upY = (v) => 1 - 2 * (v.quat.x * v.quat.x + v.quat.z * v.quat.z);
    const spawn = (id, x, z, yaw, o) => G.vehicles.spawn(id, Object.assign({ pos: { x, y: Y + 0.15, z }, yaw: yaw || 0 }, o || {}));
    const events = [];
    const offs = ['vehicle:collision', 'vehicle:destroyed', 'damage'].map((n) => G.events.on(n, (e) => events.push([n, e])));
    try {
      // ---- API ------------------------------------------------------------------------------------
      const V = G.vehicles;
      out.api = ['spawn', 'despawn', 'nearest', 'inRadius', 'registerClass', 'registerController', 'stats', 'clear'].filter((k) => typeof V[k] !== 'function');
      // ---- acceleration / top speed (straight 3 km) --------------------------------------------
      out.accel = {};
      for (const id of ['sedan', 'motorcycle', 'bus']) {
        const v = spawn(id, X0 - 100, Z0 - 1500, 0);
        st(1);
        v.setControls({ throttle: 1 });
        let t = 0;
        let t100 = 0;
        let minUp = 1;
        const vmax = v.def.maxSpeed;
        while (t < 70 && v.speed < vmax * 0.86 && v.pos.z < Z0 + 1550) {
          st(0.25);
          t += 0.25;
          if (!t100 && v.speed > 27.78) t100 = t;
          minUp = Math.min(minUp, upY(v));
        }
        out.accel[id] = { pct: Math.round((v.speed / vmax) * 100), t, t100, minUp: +minUp.toFixed(3), dx: +(v.pos.x - (X0 - 100)).toFixed(2) };
        V.despawn(v);
      }
      // ---- braking from 100 km/h ----------------------------------------------------------------
      {
        const v = spawn('sedan', X0 - 60, Z0 - 1500, 0);
        st(1);
        let t = 0;
        while (v.speed < 27.8 && t < 20) {
          v.setControls({ throttle: 1 });
          st(0.1);
          t += 0.1;
        }
        const z0 = v.pos.z;
        const s0 = v.speed;
        v.setControls({ throttle: 0, brake: 1 });
        t = 0;
        while (v.speed > 0.3 && t < 10) {
          st(1 / 30);
          t += 1 / 30;
        }
        out.brake = { from: +(s0 * 3.6).toFixed(0), dist: +(v.pos.z - z0).toFixed(1), dx: +(v.pos.x - (X0 - 60)).toFixed(2), up: +upY(v).toFixed(3) };
        V.despawn(v);
      }
      // ---- full-lock circle at 80 km/h (AI / no driver): no flip -------------------------------
      {
        const v = spawn('sports', X0 + 60, Z0 + 900, 0);
        st(1);
        let t = 0;
        while (v.speed < 22 && t < 20) {
          v.setControls({ throttle: 1 });
          st(0.1);
          t += 0.1;
        }
        let minUp = 1;
        let maxSlip = 0;
        for (let i = 0; i < 240; i++) {
          v.setControls({ throttle: v.speed < 22 ? 0.8 : 0.2, steer: 1 });
          st(1 / 30);
          minUp = Math.min(minUp, upY(v));
          maxSlip = Math.max(maxSlip, Math.abs(v.slipAngle));
        }
        out.circle = { minUp: +minUp.toFixed(3), slip: +maxSlip.toFixed(2), kmh: +(v.speed * 3.6).toFixed(0), r: +Math.abs(v.speed / (v.controller.yawRate || 1e-6)).toFixed(1) };
        V.despawn(v);
      }
      // ---- player drift hold: handbrake flick, then throttle + steer --------------------------
      {
        const v = spawn('sports', X0 + 60, Z0 + 600, 0);
        st(0.8);
        G.player.teleport(X0 + 63, Y + 1, Z0 + 600, 0);
        st(0.2);
        G.player.enterVehicle(v, 0, { instant: true });
        let t = 0;
        while (v.speed < 19.4 && t < 20) {
          G.input.simulate({ throttle: 1 });
          st(0.1);
          t += 0.1;
        }
        let drift = 0;
        let maxSlip = 0;
        let minUp = 1;
        for (let i = 0; i < 105; i++) {
          if (i < 14) G.input.simulate({ throttle: 0.4, steer: 1, buttons: { handbrake: true } });
          else G.input.simulate({ throttle: 0.85, steer: 0.55 });
          st(1 / 30);
          const s = Math.abs(v.slipAngle);
          if (s > 0.2) drift += 1 / 30;
          maxSlip = Math.max(maxSlip, s);
          minUp = Math.min(minUp, upY(v));
        }
        out.drift = { held: +drift.toFixed(2), maxSlip: +maxSlip.toFixed(2), kmh: +(v.speed * 3.6).toFixed(0), minUp: +minUp.toFixed(3), state: v.controller.drifting };
        G.input.simulate(null);
        G.player.exitVehicle({ instant: true });
        st(0.2);
        V.despawn(v);
      }
      // ---- ramp jump at 90 km/h: airborne, lands upright ---------------------------------------
      {
        const ang = 0.26;
        box(X0 + 100, Y + Math.sin(ang) * 3.5 - 0.3, Z0 + 200, 3, 0.3, 3.5, ang);
        const v = spawn('sedan', X0 + 100, Z0 + 60, 0);
        st(0.8);
        let air = 0;
        let maxAir = 0;
        let minUp = 1;
        let landed = false;
        for (let i = 0; i < 600 && !(landed && v.pos.z > Z0 + 300); i++) {
          v.setControls({ throttle: v.speed < 25 ? 1 : 0.3 });
          st(1 / 30);
          minUp = Math.min(minUp, upY(v));
          if (v.controller.contacts === 0) air += 1 / 30;
          else {
            if (air > 0.3) landed = true;
            maxAir = Math.max(maxAir, air);
            air = 0;
          }
        }
        out.ramp = { air: +maxAir.toFixed(2), minUp: +minUp.toFixed(3), landed, upright: upY(v) > 0.9 };
        V.despawn(v);
      }
      // ---- head-on collision at 50 + 50 km/h ----------------------------------------------------
      {
        events.length = 0;
        const a = spawn('sedan', X0 - 40, Z0 - 60, 0);
        const b = spawn('sedan', X0 - 39.6, Z0 + 60, Math.PI);
        st(0.6);
        let hit = false;
        for (let i = 0; i < 400; i++) {
          for (const v of [a, b]) v.setControls({ throttle: hit ? 0 : v.speed < 13.9 ? 1 : 0.2 });
          st(1 / 30);
          if (!hit && events.some((e) => e[0] === 'vehicle:collision')) hit = true;
        }
        const ce = events.filter((e) => e[0] === 'vehicle:collision').map((e) => e[1]);
        out.collide = { n: ce.length, dv: +Math.max(0, ...ce.map((e) => e.dv || 0)).toFixed(1), front: ce.some((e) => e.zone === 'front'), hpA: a.health / a.maxHealth, hpB: b.health / b.maxHealth, zoneA: a.zoneDamage.front, alive: !a.wrecked && !b.wrecked };
        V.despawn(a);
        V.despawn(b);
      }
      // ---- run over an NPC at 40 km/h ------------------------------------------------------------
      if (G.npcs && G.npcs.spawn) {
        events.length = 0;
        const n = G.npcs.spawn({ pos: { x: X0 + 20, y: Y + 0.1, z: Z0 }, behavior: 'idle' });
        st(0.3);
        const v = spawn('van', X0 + 20, Z0 - 50, 0);
        st(0.5);
        for (let i = 0; i < 300 && v.pos.z < Z0 + 10; i++) {
          v.setControls({ throttle: v.speed < 11 ? 1 : 0.3 });
          st(1 / 30);
        }
        const hits = events.filter((e) => e[0] === 'damage' && e[1].target === n);
        out.runover = { hits: hits.length, type: hits[0] && hits[0][1].info && hits[0][1].info.type, source: !!(hits[0] && hits[0][1].info && hits[0][1].info.source === v), hp: n.health };
        V.despawn(v);
        if (G.npcs.despawn) G.npcs.despawn(n);
      }
      // ---- bullet → flat tyre ---------------------------------------------------------------------
      {
        const v = spawn('sedan', X0 + 40, Z0 - 300, 0);
        st(0.8);
        const wp = v.pos.clone();
        v.model.wheels[0].pivot.getWorldPosition(wp);
        const o = { x: wp.x + 6, y: wp.y + 0.3, z: wp.z };
        const d = { x: wp.x - o.x, y: wp.y - o.y, z: wp.z - o.z };
        const l = Math.hypot(d.x, d.y, d.z);
        G.combat.fire(G.player, 'pistol', o, { x: d.x / l, y: d.y / l, z: d.z / l }, { spread: 0 });
        st(0.2);
        out.tyre = { popped: v.controller.layout.filter((w) => w.popped).length, model: !!v.model.wheels[0].popped };
        V.despawn(v);
      }
      // ---- damage → fire → explosion → burning wreck → push ------------------------------------
      {
        events.length = 0;
        const v = spawn('sedan', X0 - 80, Z0 + 300, 0);
        st(0.8);
        G.combat.dealDamage(v, v.maxHealth * 0.88, { type: 'collision', zone: 'front' });
        const burning = v.onFire;
        let t = 0;
        while (!v.wrecked && t < 15) {
          st(0.5);
          t += 0.5;
        }
        st(2);
        const ints = v.getInteractions(G.player).map((i) => i.id);
        const p0 = v.pos.clone();
        const push = v.getInteractions(G.player).find((i) => i.id === 'push');
        G.player.teleport(v.pos.x, Y + 1, v.pos.z - 4.5, 0);
        st(0.2);
        if (push) push.action(G.player);
        st(1);
        out.burn = { burning, t, wrecked: v.wrecked, destroyed: events.filter((e) => e[0] === 'vehicle:destroyed').length, wreckFire: v.onFire, ints, pushed: +v.pos.distanceTo(p0).toFixed(2), up: +upY(v).toFixed(2) };
        V.despawn(v);
      }
      // ---- rail → physics promotion near the player keeps the speed ----------------------------
      {
        G.player.teleport(X0, Y + 1, Z0 - 800, 0);
        st(0.5);
        const v = spawn('sedan', X0 - 150, Z0 - 794, Math.PI / 2, { mode: 'rail' });
        let x = X0 - 150;
        let promoted = null;
        for (let i = 0; i < 700 && !promoted; i++) {
          if (v.mode === 'rail') {
            x += 15 / 60;
            v.setRailTransform(x, Y, Z0 - 794, Math.PI / 2, 15);
          } else promoted = { dist: +Math.abs(v.pos.x - X0).toFixed(1), speed: +v.speed.toFixed(2) };
          st(1 / 60);
        }
        st(0.5);
        out.rail = Object.assign({ after: +v.speed.toFixed(2), up: +upY(v).toFixed(3), mode: v.mode }, promoted || {});
        V.despawn(v);
      }
      // ---- custom controller class ---------------------------------------------------------------
      {
        const calls = { init: 0, fixed: 0, update: 0, dispose: 0 };
        class Hover {
          init(v) {
            this.v = v;
            calls.init++;
          }
          fixedUpdate() {
            calls.fixed++;
          }
          update() {
            calls.update++;
          }
          dispose() {
            calls.dispose++;
          }
        }
        G.vehicles.registerClass('smoke_hover_test', Hover);
        const def = G.vehicles.defs.compact;
        const flags = def.flags;
        const prev = flags.controller;
        flags.controller = 'smoke_hover_test';
        const v = spawn('compact', X0 + 120, Z0 - 600, 0);
        flags.controller = prev;
        st(0.5);
        const name = v.controllerName;
        V.despawn(v);
        out.custom = Object.assign({ name }, calls);
      }
      // ---- 20 vehicles: physics budget ------------------------------------------------------------
      {
        const vs = [];
        const ids = ['sedan', 'compact', 'van', 'sports', 'taxi', 'police', 'bus', 'motorcycle', 'suv', 'pickup'];
        for (let i = 0; i < 20; i++) {
          const a = (i / 20) * Math.PI * 2;
          vs.push(spawn(ids[i % ids.length], X0 + Math.cos(a) * 70, Z0 + 1200 + Math.sin(a) * 70, a));
        }
        st(1);
        for (const v of vs) v.setControls({ throttle: 0.5, steer: 0.4 });
        st(3);
        const s = G.vehicles.stats();
        out.budget = { fixedMs: +s.fixedMs.toFixed(3), updateMs: +s.updateMs.toFixed(3), physics: s.physics, flipped: vs.filter((v) => upY(v) < 0.5).length };
        for (const v of vs) V.despawn(v);
      }
      // ---- 30 % / 45 % ramps from a standstill: bus, van, truck -----------------------------------
      {
        out.climb = {};
        const grades = [0.3, 0.45];
        for (let gi = 0; gi < grades.length; gi++) {
          const grade = grades[gi];
          const ang = Math.atan(grade);
          const L = 34; // half length of the ramp slab
          const footZ = Z0 - 1250;
          const rx = X0 + 50 + gi * 50;
          box(rx, Y + Math.sin(ang) * L - Math.cos(ang) * 0.5, footZ + Math.cos(ang) * L + Math.sin(ang) * 0.5, 7, 0.5, L, ang);
          for (const id of ['bus', 'van', 'box_truck']) {
            const def = G.vehicles.defs[id];
            const res = {};
            // (a) parked on the flat with the nose at the foot of the ramp
            let v = spawn(id, rx, footZ - def.dims.length / 2 - 0.8, 0);
            st(1.5);
            let y0 = v.pos.y;
            v.setControls({ throttle: 1 });
            let t = 0;
            while (t < 9 && v.pos.y - y0 < 4) {
              st(0.25);
              t += 0.25;
            }
            res.foot = +(v.pos.y - y0).toFixed(1);
            res.footT = t;
            res.footUp = +upY(v).toFixed(2);
            V.despawn(v);
            // (b) standing on the slope with no input (hill hold), then full throttle
            const d = 14;
            v = G.vehicles.spawn(id, { pos: { x: rx, y: Y + Math.sin(ang) * d + 0.6, z: footZ + Math.cos(ang) * d }, yaw: 0 });
            st(2.5);
            y0 = v.pos.y;
            const z0 = v.pos.z;
            st(1.5);
            res.roll = +(v.pos.z - z0).toFixed(2); // rolled back while waiting (m along z)
            res.hold = +v.speed.toFixed(2);
            y0 = v.pos.y;
            v.setControls({ throttle: 1 });
            t = 0;
            let minV = 0;
            while (t < 7 && v.pos.y - y0 < 4) {
              st(0.25);
              t += 0.25;
              minV = Math.min(minV, v.velocity.z);
            }
            res.slope = +(v.pos.y - y0).toFixed(1);
            res.slopeT = t;
            res.back = +minV.toFixed(2); // most negative forward speed after the throttle went down
            V.despawn(v);
            out.climb[id + '@' + grade * 100] = res;
          }
        }
      }
      // ---- repair(): event -----------------------------------------------------------------------
      {
        const v = spawn('sedan', X0 + 40, Z0 - 340, 0);
        st(0.5);
        let n = 0;
        let same = false;
        const off = G.events.on('vehicle:repair', (e) => {
          n++;
          same = !!e && e.vehicle === v;
        });
        v.takeDamage(v.maxHealth * 0.3, { type: 'collision', zone: 'front' });
        v.damageZone('front', 0.5);
        const hurt = v.health < v.maxHealth && v.zoneDamage.front > 0.4;
        v.repair();
        off();
        out.repair = { n, same, hurt, full: v.health === v.maxHealth, zone: v.zoneDamage.front };
        V.despawn(v);
      }
      // ---- setTuning(): multipliers over stock, reversible ---------------------------------------
      {
        const v = spawn('sedan', X0 + 40, Z0 - 380, 0);
        st(1);
        const T = v.controller.tune;
        const stock = { power: T.power, vmax: T.vmax, braking: T.braking, mu: T.mu, hp: v.maxHealth };
        v.health = v.maxHealth * 0.5;
        const ret = v.setTuning({ power: 1.5, vmax: 1.2, braking: 1.3, grip: 1.1, armor: 2 });
        const up = { power: T.power / stock.power, vmax: T.vmax / stock.vmax, braking: T.braking / stock.braking, mu: T.mu / stock.mu, hp: v.maxHealth / stock.hp, frac: v.health / v.maxHealth };
        // partial update keeps the other keys; out-of-range values are clamped
        v.setTuning({ power: 99 });
        const clampP = v.tuning.power;
        const kept = v.tuning.vmax;
        v.setTuning({ power: 1, vmax: 1, braking: 1, grip: 1, armor: 1 });
        const back = Math.abs(T.power - stock.power) < 1e-6 && Math.abs(T.vmax - stock.vmax) < 1e-6 && Math.abs(T.braking - stock.braking) < 1e-6 && Math.abs(T.mu - stock.mu) < 1e-6 && v.maxHealth === stock.hp;
        // behaviour: 4 s of full throttle with and without +60 % power
        const run = (pw) => {
          v.body.setTranslation({ x: X0 + 40, y: Y + 0.6, z: Z0 - 380 }, true);
          v.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
          v.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
          v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
          v.clearControls();
          st(1);
          v.setTuning({ power: pw });
          v.setControls({ throttle: 1 });
          st(4);
          const sp = v.speed;
          v.clearControls();
          return sp;
        };
        const s1 = run(1);
        const s2 = run(1.6);
        v.setTuning({ power: 1 });
        out.tuning = { ret: ret === v.tuning, up, clampP, kept, back, s1: +s1.toFixed(1), s2: +s2.toFixed(1) };
        V.despawn(v);
      }
      // ---- the cap never evicts a vehicle flown by its autopilot ---------------------------------
      {
        const pp = G.player.pos;
        const cap0 = V.maxVehicles;
        const car = spawn('sedan', X0, Z0 - 1000, 0);
        // the heli hovers farther from the player than everything else: first in line for eviction
        let far = 0;
        for (const o of V.list) far = Math.max(far, Math.hypot(o.pos.x - pp.x, o.pos.z - pp.z));
        let dx = car.pos.x - pp.x;
        let dz = car.pos.z - pp.z;
        const dl = Math.hypot(dx, dz) || 1;
        dx /= dl;
        dz /= dl;
        const hd = far + 120;
        const heli = V.spawn('helicopter', { pos: { x: pp.x + dx * hd, z: pp.z + dz * hd }, airborne: true, alt: 90 });
        heli.autopilot.hoverAt({ x: heli.pos.x, y: heli.pos.y, z: heli.pos.z });
        st(1);
        const dHeli = Math.hypot(heli.pos.x - pp.x, heli.pos.z - pp.z);
        let farthest = true;
        for (const o of V.list) if (o !== heli && Math.hypot(o.pos.x - pp.x, o.pos.z - pp.z) >= dHeli) farthest = false;
        V.maxVehicles = V.list.length; // at the cap: the next spawn has to evict one
        const extra = spawn('compact', X0 + 20, Z0 - 1000, 0);
        out.evict = { active: heli.autopilot.active, farthest, heli: V.list.includes(heli), n: V.list.length, cap: V.cap, extra: !!extra && V.list.includes(extra), engine: heli.engineOn };
        // without the autopilot the same heli is the one that goes
        heli.autopilot.stop();
        const extra2 = spawn('compact', X0 + 30, Z0 - 1000, 0);
        out.evict.after = V.list.includes(heli);
        V.maxVehicles = cap0;
        for (const o of [car, heli, extra, extra2]) if (o && V.list.includes(o)) V.despawn(o);
      }
      // ---- hold over chunks without colliders: grounded vehicles wait, aircraft in flight fly on --
      {
        const pp = G.player.pos;
        let spot = null;
        for (let rr = 400; rr < 2600 && !spot; rr += 150) {
          for (let a = 0; a < 6.283 && !spot; a += 0.4) {
            const x = pp.x + Math.cos(a) * rr;
            const z = pp.z + Math.sin(a) * rr;
            const ch = G.chunks && G.chunks.at ? G.chunks.at(x, z) : null;
            // a heading away from the player keeps the flight over chunks without colliders
            const ch2 = ch && G.chunks.at(x + Math.cos(a) * 250, z + Math.sin(a) * 250);
            if (ch && !ch.physics && ch2 && !ch2.physics) spot = { x, z, a };
          }
        }
        if (spot) {
          V.holdOutsidePhysics = true;
          const gy = Math.max(0, G.world.groundAt(spot.x, spot.z));
          const yaw = Math.atan2(Math.cos(spot.a), Math.sin(spot.a));
          const car = V.spawn('sedan', { pos: { x: spot.x, y: gy + 40, z: spot.z }, yaw });
          const plane = V.spawn('prop_plane', { pos: { x: spot.x + 30, z: spot.z + 30 }, yaw, airborne: true, alt: 260 });
          const heli = V.spawn('helicopter', { pos: { x: spot.x - 30, z: spot.z - 30 }, yaw, airborne: true, alt: 120 });
          const p0 = plane.pos.clone();
          const h0 = heli.pos.y;
          const c0 = car.pos.y;
          st(3);
          out.hold = {
            car: car.suspended, carDy: +(car.pos.y - c0).toFixed(2),
            plane: plane.suspended, noHold: plane.controller.noHold, moved: +Math.hypot(plane.pos.x - p0.x, plane.pos.z - p0.z).toFixed(0), planeDy: +(plane.pos.y - p0.y).toFixed(1),
            heli: heli.suspended, heliDy: +(heli.pos.y - h0).toFixed(1),
          };
          V.despawn(car);
          V.despawn(plane);
          V.despawn(heli);
          V.holdOutsidePhysics = false;
        } else out.hold = null;
      }
      // ---- water: float → flood → sink (when deep water is near the start) -------------------
      {
        const W = G.world;
        let spot = null;
        for (let rr = 100; rr < 3000 && !spot; rr += 100) {
          for (let a = 0; a < 6.283 && !spot; a += 0.3) {
            const x = home.x + Math.cos(a) * rr;
            const z = home.z + Math.sin(a) * rr;
            const wl = W.waterLevelAt ? W.waterLevelAt(x, z) : NaN;
            if (Number.isFinite(wl) && wl - W.groundAt(x, z) > 5) spot = { x, z, wl };
          }
        }
        if (spot) {
          G.player.teleport(spot.x + 25, spot.wl + 3, spot.z, 0);
          st(1.5);
          const v = G.vehicles.spawn('compact', { pos: { x: spot.x, y: spot.wl + 1, z: spot.z }, yaw: 0 });
          st(1.5);
          const floatY = v.pos.y - spot.wl;
          st(12);
          out.water = { floatY: +floatY.toFixed(2), sunk: +(v.pos.y - spot.wl).toFixed(2), flooded: v.flooded, inWater: v.inWater };
          V.despawn(v);
        } else out.water = null;
      }
    } catch (err) {
      out.errors.push(String(err && err.stack ? err.stack : err).slice(0, 400));
    }
    offs.forEach((f) => f());
    for (const c of cols) G.physics.remove(c);
    G.input.simulate(null);
    if (G.player.vehicle) G.player.exitVehicle({ instant: true });
    G.player.teleport(home.x, home.y + 0.5, home.z, G.player.yaw);
    G.vehicles.holdOutsidePhysics = hold0;
    st(0.5);
    return out;
  });
  h.log('vphys: ' + JSON.stringify(r));
  h.assert(r.errors.length === 0, 'vphys scenario ran without exceptions ' + r.errors.join(' | '));
  h.assert(r.api.length === 0, 'G.vehicles API (missing ' + r.api + ')');
  for (const id in r.accel) {
    const a = r.accel[id];
    h.assert(a.pct >= 85 && a.minUp > 0.95 && Math.abs(a.dx) < 3, id + ' reaches >= 85 % of maxSpeed on a straight, stable (' + JSON.stringify(a) + ')');
  }
  h.assert(r.brake.from >= 95 && r.brake.dist > 20 && r.brake.dist < 55 && Math.abs(r.brake.dx) < 1.5 && r.brake.up > 0.95, 'sedan brakes 100 → 0 in a straight line (' + JSON.stringify(r.brake) + ')');
  h.assert(r.circle.minUp > 0.9 && r.circle.slip < 0.6 && r.circle.kmh > 40, 'full-lock circle at 80 km/h without flipping or spinning (' + JSON.stringify(r.circle) + ')');
  h.assert(r.drift.held > 1.5 && r.drift.maxSlip < 1.1 && r.drift.minUp > 0.9 && r.drift.kmh > 30, 'handbrake drift is held, not spun (' + JSON.stringify(r.drift) + ')');
  h.assert(r.ramp.air > 0.4 && r.ramp.landed && r.ramp.upright && r.ramp.minUp > 0.6, 'ramp jump lands upright (' + JSON.stringify(r.ramp) + ')');
  h.assert(r.collide.n > 0 && r.collide.front && r.collide.dv > 4 && r.collide.hpA < 0.95 && r.collide.zoneA > 0.1 && r.collide.alive, 'head-on collision: events, damage, deformation (' + JSON.stringify(r.collide) + ')');
  if (r.runover) h.assert(r.runover.hits === 1 && r.runover.type === 'collision' && r.runover.source, 'vehicle runs over an NPC once via G.combat (' + JSON.stringify(r.runover) + ')');
  h.assert(r.tyre.popped === 1 && r.tyre.model, 'a bullet pops the tyre it hits (' + JSON.stringify(r.tyre) + ')');
  h.assert(r.burn.burning && r.burn.wrecked && r.burn.destroyed === 1 && r.burn.wreckFire && r.burn.ints.includes('push') && r.burn.pushed > 0.5, 'damage → fire → explosion → burning, pushable wreck (' + JSON.stringify(r.burn) + ')');
  h.assert(r.rail.mode === 'physics' && r.rail.dist > 20 && Math.abs(r.rail.speed - 15) < 1 && r.rail.after > 12 && r.rail.up > 0.98, 'rail → physics promotion near the player keeps the speed (' + JSON.stringify(r.rail) + ')');
  h.assert(r.custom.name === 'smoke_hover_test' && r.custom.init === 1 && r.custom.fixed > 10 && r.custom.update > 5 && r.custom.dispose === 1, 'registerVehicleClass controller lifecycle (' + JSON.stringify(r.custom) + ')');
  h.assert(r.budget.physics === 20 && r.budget.fixedMs < 3 && r.budget.flipped === 0, '20 driving vehicles step budget (' + JSON.stringify(r.budget) + ')');
  if (r.water) h.assert(r.water.flooded && r.water.sunk < -1, 'a car in deep water floods and sinks (' + JSON.stringify(r.water) + ')');
  for (const k in r.climb) {
    const c = r.climb[k];
    h.assert(c.foot >= 3 && c.footUp > 0.85, k + ' % ramp: climbs from a standstill at the foot (' + JSON.stringify(c) + ')');
    h.assert(c.slope >= 3 && c.roll > -0.6 && c.back > -1, k + ' % ramp: holds on the slope and pulls away uphill (' + JSON.stringify(c) + ')');
  }
  h.assert(Object.keys(r.climb).length === 6, 'ramp climbs ran for bus, van and box truck on both grades');
  h.assert(r.repair.n === 1 && r.repair.same && r.repair.hurt && r.repair.full && r.repair.zone === 0, "repair() emits 'vehicle:repair' {vehicle} once (" + JSON.stringify(r.repair) + ')');
  const tu = r.tuning;
  h.assert(tu.ret && Math.abs(tu.up.power - 1.5) < 0.01 && Math.abs(tu.up.vmax - 1.2) < 0.01 && Math.abs(tu.up.braking - 1.3) < 0.01 && Math.abs(tu.up.mu - 1.1) < 0.01 && Math.abs(tu.up.hp - 2) < 0.01 && Math.abs(tu.up.frac - 0.5) < 0.02, 'setTuning applies power / vmax / braking / grip / armor multipliers (' + JSON.stringify(tu.up) + ')');
  h.assert(tu.clampP === 4 && Math.abs(tu.kept - 1.2) < 1e-6 && tu.back && tu.s2 > tu.s1 * 1.08, 'setTuning clamps, keeps omitted keys, resets to stock and changes the drive (' + JSON.stringify(tu) + ')');
  h.assert(r.evict.active && r.evict.farthest && r.evict.heli && r.evict.extra && r.evict.after === false, 'a vehicle flown by its autopilot is not evicted at the cap (' + JSON.stringify(r.evict) + ')');
  if (r.hold) h.assert(r.hold.car === true && Math.abs(r.hold.carDy) < 0.5 && r.hold.plane === false && r.hold.noHold && r.hold.moved > 60 && Math.abs(r.hold.planeDy) < 40 && r.hold.heli === false && Math.abs(r.hold.heliDy) < 15, 'aircraft in flight are not held over chunks without colliders, a falling car is (' + JSON.stringify(r.hold) + ')');
  else h.log('vphys: no chunk without colliders found for the hold check');
};
