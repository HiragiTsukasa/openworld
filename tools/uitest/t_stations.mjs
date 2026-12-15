// MUGEN CITY — UI test room: the stations after use, and the radio, with real touch (CDP).
//   heli    (skin A) board, climb to ~30 m, bail, parachute, land → リセット: a fresh heli on the pad,
//           boarded by touch and lifting off at once. Again → wait until the abandoned heli has come
//           down by itself (it hovers, then drops and crash-lands) → 場所→ヘリ: fresh and usable.
//           Then a low bail (~6 m: it hovers out of reach) → 場所→ヘリ: fresh and usable.
//   car     (今) drive off, jump out at speed → 場所→車: a fresh car on its spot, enterable at once
//   bike    (今) pedal off, jump off → リセット: a fresh bicycle on its spot
//   boat    (今) drive the boat away, get out in the water → 場所→水: a fresh boat on its spot
//   radio   in every UI (今 A B C D): getting in the car tunes no station and shows no station popup
//           (screenshots right after getting in and while driving); 今's radio button still works,
//           and the car starts quiet again next time
//
//   node tools/uitest/run.mjs tools/uitest/t_stations.mjs --out <room.html> --no-build [--shots <dir>]
//   T_ST=heli,radio node tools/uitest/run.mjs …     only these parts (heli car bike boat radio)
//
// Screenshots: ST_<size>_<nn>_<what>.png. Returns {checks, passed, failed}; throws when a check failed.

const NOW = (id) => '.mg-tb[data-id="' + id + '"]';

export default async function (room) {
  const page = room.page;
  const vp = page.viewportSize();
  const tagSize = vp.width + 'x' + vp.height;
  const only = (process.env.T_ST || '').split(',').filter(Boolean);
  const want = (k) => (only.length ? only.includes(k) : true);
  const results = [];
  let shotN = 0;
  const check = (name, ok, info) => {
    results.push({ name, ok: !!ok, info: ok ? undefined : info });
    console.log((ok ? '  ok   ' : '  FAIL ') + name + (ok ? '' : '  ' + JSON.stringify(info).slice(0, 500)));
  };
  const shot = (what) => room.shot('ST_' + tagSize + '_' + String(++shotN).padStart(2, '0') + '_' + what);
  const wait = room.wait;
  const RX = Math.round(vp.width * 0.72);
  const RY = Math.round(vp.height * 0.42);

  /** a station vehicle now: identity (uid per entity), where, how it rests, its health */
  const veh = (key) =>
    room.evalG((G, k) => {
      const st = G.uitest.stations;
      const v = st[k];
      if (!v) return null;
      if (!window.__utUids) window.__utUids = new WeakMap();
      if (!window.__utUids.has(v)) window.__utUids.set(v, (window.__utN = (window.__utN || 0) + 1));
      const gy = G.world.groundAt(v.pos.x, v.pos.z);
      return {
        uid: window.__utUids.get(v),
        alive: v.alive !== false && G.vehicles.list.indexOf(v) >= 0,
        x: +v.pos.x.toFixed(2),
        y: +v.pos.y.toFixed(2),
        z: +v.pos.z.toFixed(2),
        agl: +(v.pos.y - gy).toFixed(2),
        speed: +Math.abs(v.speed || 0).toFixed(2),
        hp: +(v.health / v.maxHealth).toFixed(3),
        engineOn: !!v.engineOn,
        tilt: v.quat ? +(Math.abs(v.quat.x) + Math.abs(v.quat.z)).toFixed(3) : 0,
        same: G.vehicles.list.filter((q) => q.def && q.def.id === v.def.id).length,
      };
    }, key);
  /** the station spot of a vehicle (where it is spawned) */
  const spot = { car: { x: 2770, z: -227 }, bicycle: { x: 2765, z: -220 }, boat: { x: 2872, z: -186 }, heli: { x: 2793, z: -254 } };
  const dHome = (v, k) => +Math.hypot(v.x - spot[k].x, v.z - spot[k].z).toFixed(2);
  const snap = () =>
    room.evalG((G) => {
      const s = G.uitest.state();
      return {
        context: s.context,
        pstate: s.player.state,
        grounded: s.player.grounded,
        swimming: s.player.swimming,
        alt: s.vehicle ? +s.vehicle.altitude.toFixed(1) : null,
        kmh: s.vehicle ? s.vehicle.kmh : null,
        y: +G.player.pos.y.toFixed(1),
        jump: s.labels.jump && s.labels.jump.visible !== false ? s.labels.jump.label : '',
        radio: G.radio ? G.radio.index : null,
        popup: !!document.querySelector('.mg-radio.on'),
        popupText: (document.querySelector('.mg-radio.on .rn') || {}).textContent || '',
      };
    });
  const until = async (pred, max = 4, step = 0.1) => {
    let s = null;
    for (let t = 0; t <= max + 1e-6; t += step) {
      s = await snap();
      s.sb = await page.evaluate(() => {
        const n = document.querySelector('.ut-skin-A [data-ut="sb"]');
        return n ? n.getAttribute('aria-label') : null;
      });
      if (pred(s)) return { s, ok: true };
      await room.advance(step);
    }
    return { s, ok: false };
  };
  const fresh = async (skin) => {
    await room.touch.endAll();
    await room.evalG((G) => G.uitest.reset());
    await room.advance(0.6);
    if ((await room.evalG((G) => G.uitest.skin)) !== skin) await room.setSkin(skin);
    await room.advance(0.3);
  };

  // ---- skin A helpers (the heli) ----
  const tapSB = async () => {
    await wait(190);
    const b = await room.box(room.skinEl('sb'));
    if (!b) return false;
    await room.tap(b.cx, b.cy, { id: 82 });
    await room.advance(0.3);
    return true;
  };
  const mv = async (id, x, y) => {
    await room.touch.move(id, x, y);
    await wait(30);
  };
  const ringPick = async (id, label, dwell) => {
    const it = await page.evaluate((l) => {
      for (const n of document.querySelectorAll('.ut-skin-A [data-ut^="ring-"]')) {
        if (n.getAttribute('aria-label') !== l) continue;
        const r = n.getBoundingClientRect();
        if (r.width) return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
      }
      return null;
    }, label);
    if (!it) {
      await room.touch.end(id);
      return false;
    }
    await mv(id, it.cx - 10, it.cy - 10);
    await mv(id, it.cx, it.cy);
    await wait(dwell || 80);
    await room.touch.end(id);
    await room.advance(0.3);
    return true;
  };
  /** walk to the heli, get in with SB 乗る (touch) */
  const boardHeli = async () => {
    await room.walkTo('heli', { stop: 3, max: 400, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    let r = await until((s) => s.sb === '乗る', 2);
    if (!r.ok) return { offer: false, in: false };
    await tapSB();
    r = await until((s) => s.context === 'heli', 5);
    return { offer: true, in: r.ok };
  };
  /** hold SB (the 高度 lever) until the heli is `alt` m up; lifts the finger */
  const climb = async (alt, max = 14) => {
    await wait(190);
    const b = await room.box(room.skinEl('sb'));
    if (!b) return { ok: false };
    await room.touch.start(81, b.cx, b.cy);
    await wait(130);
    const r = await until((s) => s.alt > alt, max, 0.25);
    await room.touch.end(81);
    await room.advance(0.3);
    return { ok: r.ok, alt: r.s.alt };
  };
  /** the action ring → 脱出 (hold), then パラシュート, then down to the ground or the water */
  const bailAndLand = async (chute = true) => {
    await room.touch.start(91, RX, RY);
    await wait(720);
    await room.advance(0.05);
    await ringPick(91, '脱出', 520);
    let r = await until((s) => s.context === 'foot', 3);
    const out = { bailed: r.ok, y: r.s.y };
    if (chute) {
      r = await until((s) => s.sb === 'パラシュート' && s.jump === 'パラシュート', 3);
      await tapSB();
      r = await until((s) => s.pstate === 'parachute', 2);
      out.chute = r.ok;
    }
    r = await until((s) => (s.pstate === 'foot' && s.grounded) || s.swimming, 60, 0.5);
    out.landed = r.ok;
    out.where = r.s.swimming ? 'water' : 'ground';
    return out;
  };
  const freshHeli = (h, before) => !!h && h.alive && h.uid !== before.uid && dHome(h, 'heli') < 0.6 && h.agl < 0.5 && h.hp === 1 && h.speed < 0.3 && !h.engineOn && h.same === 1;

  // =============================================================================================
  if (want('heli')) {
    console.log('-- heli');
    try {
      await fresh('A');
      await room.goto('heli');
      let b = await boardHeli();
      check('heli: SB 乗る → in the heli (touch)', b.in, b);
      let c = await climb(28);
      check('heli: climbed to ~30 m', c.ok, c);
      let land = await bailAndLand();
      const h1 = await veh('heli');
      check('heli: bailed, parachute opened, landed', land.bailed && land.chute && land.landed, land);
      check('heli: the abandoned heli hovers high above the pad', h1.agl > 20, h1);
      await shot('heli_abandoned');
      // リセット (top bar)
      await room.reset();
      await room.advance(0.5);
      let h2 = await veh('heli');
      check('heli: リセット → a fresh heli on the pad (new, on the pad, resting, full health, engine off)', freshHeli(h2, h1), { h1, h2, d: h2 && dHome(h2, 'heli') });
      await shot('heli_after_reset');
      b = await boardHeli();
      c = b.in ? await climb(6, 12) : { ok: false };
      check('heli: after リセット it is boarded by touch and lifts off at once', b.in && c.ok, { b, c });

      // again, and let the abandoned heli come down by itself before 場所→ヘリ
      c = await climb(28);
      land = await bailAndLand();
      let h3 = null;
      for (let i = 0; i < 60; i++) {
        h3 = await veh('heli');
        if (h3.agl < 0.6 && h3.speed < 0.2 && !h3.engineOn) break;
        await room.advance(1);
      }
      check('heli: abandoned again at ~30 m; it came down by itself (crash-landed: ' + Math.round(h3.hp * 100) + '% health)', c.ok && land.bailed && h3.agl < 0.6, { c, land, h3 });
      await shot('heli_crashed');
      await room.goto('heli');
      await room.advance(0.5);
      let h4 = await veh('heli');
      check('heli: 場所→ヘリ → a fresh heli on the pad', freshHeli(h4, h3), { h3, h4, d: h4 && dHome(h4, 'heli') });
      b = await boardHeli();
      c = b.in ? await climb(6, 12) : { ok: false };
      check('heli: after 場所→ヘリ it is boarded by touch and lifts off at once', b.in && c.ok, { b, c });

      // a low bail: the heli hovers a few metres up, out of reach
      c = await climb(5.5, 12);
      await room.advance(0.5);
      land = await bailAndLand(false);
      const h5 = await veh('heli');
      check('heli: bailed low (~6 m); the heli hovers out of reach', c.ok && land.bailed && h5.agl > 2, { c, land, h5 });
      await room.goto('heli');
      await room.advance(0.5);
      const h6 = await veh('heli');
      check('heli: 場所→ヘリ after a low bail → a fresh heli on the pad', freshHeli(h6, h5), { h5, h6, d: h6 && dHome(h6, 'heli') });
      b = await boardHeli();
      c = b.in ? await climb(6, 12) : { ok: false };
      check('heli: … boarded and lifting off at once', b.in && c.ok, { b, c });
      await shot('heli_reused');
    } catch (err) {
      check('heli (threw)', false, String((err && err.stack) || err).slice(0, 400));
    }
  }

  // ---- 今 helpers (car / bike / boat) ----
  const nowIn = async (name, ctxs, o = {}) => {
    await room.walkTo(name, { stop: o.stop || 2.2, max: o.max || 120, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    const sel = (await room.box(NOW('enterExit'))) ? NOW('enterExit') : NOW('interact');
    if (!(await room.box(sel))) return false;
    await room.tapEl(sel);
    for (let i = 0; i < 30; i++) {
      await room.advance(0.2);
      if (ctxs.includes((await snap()).context)) return true;
    }
    return false;
  };
  const nowDrive = async (kmh, max = 8) => {
    if (!(await room.box(NOW('throttle')))) return null;
    await room.pressEl(NOW('throttle'), { id: 5 });
    let s = null;
    for (let t = 0; t < max; t += 0.25) {
      await room.advance(0.25);
      s = await snap();
      if (s.kmh > kmh) break;
    }
    return s;
  };
  const jumpOut = async () => {
    await room.tapEl(NOW('enterExit'), { id: 9 });
    await room.release(5);
    let s = null;
    for (let i = 0; i < 20; i++) {
      await room.advance(0.25);
      s = await snap();
      if (s.context === 'foot') break;
    }
    return s;
  };
  const freshAt = (v, before, k, tol) => !!v && v.alive && v.uid !== before.uid && dHome(v, k) < tol && v.hp === 1 && v.speed < 0.5 && v.tilt < 0.2 && v.same === 1;

  // =============================================================================================
  if (want('car')) {
    console.log('-- car');
    try {
      await fresh('now');
      await room.goto('car');
      const inCar = await nowIn('car', ['car']);
      const s = inCar ? await nowDrive(45) : null;
      check('car: in by touch (今), driving > 45 km/h', inCar && s && s.kmh > 45, s);
      const o = await jumpOut();
      check('car: 乗降 at speed → jumped out', o && o.context === 'foot', o);
      await room.advance(4);
      const c1 = await veh('car');
      await shot('car_left');
      check('car: the car rolled on, away from its spot', dHome(c1, 'car') > 3, { c1, d: dHome(c1, 'car') });
      await room.goto('car');
      await room.advance(0.5);
      const c2 = await veh('car');
      check('car: 場所→車 → a fresh car on its spot', freshAt(c2, c1, 'car', 0.6), { c1, c2, d: dHome(c2, 'car') });
      const again = await nowIn('car', ['car']);
      check('car: … and it is enterable at once', again, await snap());
    } catch (err) {
      check('car (threw)', false, String((err && err.stack) || err).slice(0, 400));
    }
  }

  if (want('bike')) {
    console.log('-- bike');
    try {
      await fresh('now');
      await room.goto('car');
      const on = await nowIn('bicycle', ['bike']);
      const s = on ? await nowDrive(16) : null;
      check('bike: on the bicycle by touch (今), pedalling', on && s && s.kmh > 10, s);
      const o = await jumpOut();
      check('bike: 乗降 while moving → off', o && o.context === 'foot', o);
      await room.advance(3);
      const b1 = await veh('bicycle');
      await shot('bike_left');
      await room.reset();
      await room.advance(0.5);
      const b2 = await veh('bicycle');
      check('bike: リセット → a fresh bicycle on its spot (it was left ' + dHome(b1, 'bicycle') + ' m away)', freshAt(b2, b1, 'bicycle', 0.6), { b1, b2, d: dHome(b2, 'bicycle') });
    } catch (err) {
      check('bike (threw)', false, String((err && err.stack) || err).slice(0, 400));
    }
  }

  if (want('boat')) {
    console.log('-- boat');
    try {
      await fresh('now');
      await room.goto('water');
      const inBoat = await nowIn('boat', ['boat'], { stop: 3, max: 120 });
      const s = inBoat ? await nowDrive(30, 6) : null;
      check('boat: in the boat by touch (今), driving away', inBoat && s && s.kmh > 15, s);
      await room.release(5);
      await room.advance(3);
      let o = await jumpOut();
      for (let i = 0; i < 12 && o && o.context === 'foot' && !o.swimming; i++) {
        await room.advance(0.25);
        o = await snap();
      }
      check('boat: got out in the water', o && o.context === 'foot' && o.swimming, o);
      const b1 = await veh('boat');
      await shot('boat_left');
      await room.goto('water');
      await room.advance(0.5);
      const b2 = await veh('boat');
      check('boat: 場所→水 → a fresh boat on its spot (it was left ' + dHome(b1, 'boat') + ' m away)', !!b2 && b2.alive && b2.uid !== b1.uid && dHome(b2, 'boat') < 1 && b2.hp === 1 && b2.same === 1, { b1, b2, d: dHome(b2, 'boat') });
    } catch (err) {
      check('boat (threw)', false, String((err && err.stack) || err).slice(0, 400));
    }
  }

  // =============================================================================================
  if (want('radio')) {
    console.log('-- radio');
    for (const id of ['now', 'A', 'B', 'C', 'D']) {
      try {
        await fresh(id);
        await room.goto('car');
        await room.walkTo('car', { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
        await room.advance(0.2);
        await wait(250);
        // the UI's own ride / throttle / exit controls (as check_room: the skin's probe, or 今's buttons)
        const probe = await room.evalG((G, sid) => {
          const d = G.uitest.skins.list().find((k) => k.id === sid);
          return d && d.probe ? d.probe : {};
        }, id);
        const pid = (k) => (probe[k] !== undefined ? probe[k] : k === 'exit' ? probe.ride || 'ride' : k);
        const at = (k) => {
          const v = pid(k);
          const m = typeof v === 'string' ? /^@(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)(v|\^|\*\d)?$/.exec(v) : null;
          return m ? { cx: (Number(m[1]) * vp.width) / 390, cy: (Number(m[2]) * vp.height) / 844, slide: m[3] === 'v' } : null;
        };
        const sel = (k) => {
          if (id === 'now') return NOW(k === 'ride' || k === 'exit' ? 'enterExit' : k);
          const v = pid(k);
          if (!v || v[0] === '@') return null;
          const base = v.endsWith('^') ? v.slice(0, -1) : v;
          return /^[.[#]/.test(base) ? base : room.skinEl(base);
        };
        let ride = await room.box(sel('ride'));
        if (!ride && id === 'now') ride = await room.box(NOW('interact'));
        if (ride) await room.tap(ride.cx, ride.cy);
        let s = null;
        for (let i = 0; i < 25; i++) {
          await room.advance(0.1);
          s = await snap();
          if (s.context === 'car') break;
        }
        await room.advance(0.6); // the get-in has ended; the popup would show now (2.6 s)
        s = await snap();
        const ui = id === 'now' ? '今' : id;
        check(ui + ': in the car — radio off, no station popup', s.context === 'car' && s.radio === -1 && !s.popup, s);
        await shot(id + '_in_car');
        if (id === 'now') {
          // 今's radio button: a station and its popup (asked for); off on the way out, and the
          // same car starts quiet again next time
          const rb = await room.box(NOW('radio'));
          if (rb) {
            await room.tap(rb.cx, rb.cy, { id: 12 });
            await room.advance(0.3);
            s = await snap();
            check('今: the radio button still tunes a station (popup shown when asked for)', s.radio >= 0 && s.popup, s);
          }
          await room.tapEl(NOW('enterExit'));
          await room.advance(3);
          s = await snap();
          check('今: out of the car — the radio is off', s.context === 'foot' && s.radio === -1, s);
          await room.walkTo('car', { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
          await wait(200);
          const e2 = (await room.box(NOW('enterExit'))) ? NOW('enterExit') : NOW('interact');
          if (await room.box(e2)) await room.tapEl(e2);
          for (let i = 0; i < 25; i++) {
            await room.advance(0.1);
            if ((await snap()).context === 'car') break;
          }
          await room.advance(0.6);
          s = await snap();
          check('今: back in the same car — it starts quiet again (radio off, no popup)', s.context === 'car' && s.radio === -1 && !s.popup, s);
        }
        // drive a moment (the UI's throttle, else the stick's pedals)
        const thr = at('throttle') || (sel('throttle') ? await room.box(sel('throttle')) : null);
        if (thr && thr.slide !== undefined) {
          await room.touch.start(81, thr.cx, thr.cy);
          if (thr.slide) for (let i = 1; i <= 4; i++) await room.touch.move(81, thr.cx, thr.cy + i * 15);
        } else if (thr) await room.touch.start(81, thr.cx, thr.cy);
        else await room.stick(0, -60);
        await room.advance(1.6);
        s = await snap();
        check(ui + ': driving — still no station popup', s.kmh > 5 && !s.popup && s.radio === -1, s);
        await shot(id + '_driving');
        await room.touch.endAll();
      } catch (err) {
        check(id + ' radio (threw)', false, String((err && err.stack) || err).slice(0, 400));
      }
    }
  }

  await room.touch.endAll();
  const errs = await room.errors();
  check('no game / console errors', errs.length === 0, errs.slice(0, 3));
  const failed = results.filter((r) => !r.ok);
  console.log('\n' + (results.length - failed.length) + ' / ' + results.length + ' checks passed');
  const out = { checks: results.length, passed: results.length - failed.length, failed: failed.map((r) => r.name) };
  if (failed.length) throw new Error('failed: ' + out.failed.join(' | '));
  return out;
}
