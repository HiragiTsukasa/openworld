// MUGEN CITY — UI test room: the foundation check (and a worked example of the driver helpers).
//
//   node tools/uitest/run.mjs tools/uitest/check_room.mjs [--out /tmp/room.html] [--no-build]
//
// Plays the room end to end with real touch input and checks the game state, not just the DOM:
//   1. every station prop exists;
//   2. 今 (the game's own touch UI): walk to the car, get in, drive, brake to a stop, get out;
//      pick up the pistol, aim, shoot a target, reload;
//   3. every concept skin (A–D, stubs or full): it switches in (今 hidden, its own layer up),
//      jump / attack reach G.input, the invisible stick walks to the car, its ride control gets in,
//      the stick drives; switching UI mid-drive with a finger still down leaves nothing held and
//      keeps the player in the car; its control gets out; 今 comes back exactly;
//   4. switching mid-aim releases the aim and keeps the gun.
// Prints one line per check and a summary; throws (exit 1) when any check failed.

const NOW = (id) => '.mg-tb[data-id="' + id + '"]';

export default async function (room) {
  const results = [];
  const check = (name, ok, info) => {
    results.push({ name, ok: !!ok });
    console.log((ok ? 'ok    ' : 'FAIL  ') + name + (info !== undefined ? '  ' + (typeof info === 'string' ? info : JSON.stringify(info)) : ''));
    return !!ok;
  };
  const step = async (name, fn) => {
    try {
      await fn();
    } catch (err) {
      check(name + ' (threw)', false, String((err && err.message) || err).slice(0, 300));
      await room.touch.endAll();
      await room.shot('check_err_' + name.replace(/\W+/g, '_')).catch(() => {});
    }
  };

  // ---- 1. props -----------------------------------------------------------------------------
  await step('props', async () => {
    const p = await room.props();
    check('props: car, bicycle, boat, heli', p.car && p.bicycle && p.boat && p.heli, p);
    check('props: 3 weapon pickups (pistol, rifle, bat)', p.pickups === 3);
    check('props: 3 sparring partners, vending machine, 3 targets, jetpack stand, helipad, signs', p.npcs === 3 && p.vending && p.targets === 3 && p.stand && p.pad && p.signs >= 7);
    const quiet = await room.evalG((G) => ({ npcs: G.npcs.list.length, vehicles: G.vehicles.list.length, wanted: G.police ? G.police.wanted || 0 : 0, hour: +G.time.hour.toFixed(1) }));
    check('quiet: only the room props, no wanted level, daytime', quiet.npcs === 3 && quiet.vehicles === 4 && quiet.wanted === 0 && quiet.hour > 8 && quiet.hour < 17, quiet);
  });

  // ---- 2. 今: car ------------------------------------------------------------------------------
  await step('now-car', async () => {
    await room.setSkin('now');
    await room.goto('car');
    const w = await room.walkTo('car', { stop: 2.2, until: (i) => i.interact === '乗る' || i.enterExit === '乗る' });
    check('今: walked to the car, 乗る offered', w.interact === '乗る' || w.enterExit === '乗る', w);
    await room.tapEl((await room.box(NOW('enterExit'))) ? NOW('enterExit') : NOW('interact'));
    await room.advance(2.5);
    let s = await room.state();
    check('今: in the car', s.context === 'car' && s.inVehicle, s.context);
    await room.pressEl(NOW('throttle'), { id: 5 });
    await room.advance(1.5);
    await room.stick(-30, 0);
    await room.advance(0.8);
    await room.release(1);
    await room.release(5);
    s = await room.state();
    check('今: drives (throttle + stick steer)', s.vehicle && s.vehicle.kmh > 8, s.vehicle);
    await room.shot('check_now_drive');
    // hold the brake until the car stands (held on, it would start reversing)
    await room.pressEl(NOW('brake'), { id: 6 });
    for (let i = 0; i < 20; i++) {
      await room.advance(0.2);
      s = await room.state();
      if (s.vehicle && s.vehicle.stopped) break;
    }
    await room.release(6);
    check('今: braked to a stop', s.vehicle && s.vehicle.stopped, s.vehicle);
    await room.tapEl(NOW('enterExit'));
    await room.advance(2);
    s = await room.state();
    check('今: got out', s.context === 'foot' && !s.inVehicle, s.playerState);
  });

  // ---- 2. 今: gun ------------------------------------------------------------------------------
  await step('now-gun', async () => {
    await room.goto('gun');
    const w = await room.walkTo('pistol', { stop: 0.7, until: (i) => i.interact === '拾う' });
    check('今: at the pistol, 拾う offered', w.interact === '拾う', w);
    await room.tapEl(NOW('interact'));
    await room.advance(0.8);
    let s = await room.state();
    check('今: picked up the pistol', s.weapon.id === 'pistol' && s.weapon.kind === 'ranged', s.weapon);
    await room.face('target1');
    await room.pressEl(NOW('aim'), { id: 7 });
    await room.advance(0.6);
    const tgt = await room.where('target1');
    await room.aimAt(tgt, { from: [300, 330] });
    const hits0 = await room.evalG((G) => G.uitest.stations.targets.reduce((a, t) => a + t.hits, 0));
    const clip0 = (await room.state()).weapon.clip;
    for (let i = 0; i < 5; i++) {
      await room.tapEl(NOW('attack'), { id: 8 });
      await room.advance(0.35);
    }
    await room.shot('check_now_aim');
    await room.release(7);
    await room.advance(0.3);
    s = await room.state();
    const hits1 = await room.evalG((G) => G.uitest.stations.targets.reduce((a, t) => a + t.hits, 0));
    check('今: shot (clip went down)', s.weapon.clip < clip0, { clip0, clip: s.weapon.clip });
    check('今: hit a target', hits1 > hits0, { hits0, hits1 });
    const rl = await room.box(NOW('reload'));
    check('今: reload button shown with a part-empty clip', !!rl);
    if (rl) {
      await room.tapEl(NOW('reload'));
      await room.advance(2.5);
      s = await room.state();
      check('今: reloaded', !s.weapon.needsReload, s.weapon);
    }
  });

  // ---- 3. concept skins -----------------------------------------------------------------------
  const skins = await room.evalG((G) => G.uitest.skins.list().map((s) => s.id).filter((id) => id !== 'now'));
  for (const id of skins) {
    await step('skin-' + id, async () => {
      await room.evalG((G) => G.uitest.reset());
      await room.advance(0.5);
      const cur = await room.setSkin(id);
      const vis = await room.page.evaluate(() => {
        const c = document.querySelector('.mg-controls');
        return { touchOff: !!c && (c.classList.contains('mg-off') || getComputedStyle(c).visibility === 'hidden'), layer: !!document.querySelector('.ut-layer') };
      });
      const s0 = await room.state();
      check(id + ': switched in, 今 hidden and inert, skin layer up', cur === id && vis.touchOff && vis.layer && !s0.touchShown, vis);
      await room.shot('check_' + id + '_foot');
      await room.recordPresses();
      // which element does what: a skin may name them (registerSkin {probe: {jump, attack, ride,
      // exit}}: element ids; attack: null = no attack is offered on foot with bare hands and nobody
      // near, by design); else the ids jump / attack / ride, else the right half
      const probe = await room.evalG((G, sid) => {
        const d = G.uitest.skins.list().find((k) => k.id === sid);
        return d && d.probe ? d.probe : {};
      }, id);
      const pid = (k) => (probe[k] !== undefined ? probe[k] : k === 'exit' ? probe.ride || 'ride' : k);
      // a probe value is an element id, or a CSS selector (starts with '.', '[' or '#': the first
      // visible match), and a trailing '^' means a quick flick up on it instead of a tap
      // '@x,y' is a design point (390×844, scaled to the viewport) on the bare skin surface: the
      // throttle / brake are a press there ('@x,yv': press, then slide 60 px down) — for skins
      // whose pedal is a gesture, not an element; jump '@x,y^' = a quick flick up there (90 px in
      // 3 moves); attack '@x,y*N' = N taps there 0.5 s apart (a skin whose first tap with a gun
      // only raises it)
      const vp = room.page.viewportSize();
      const at = (k) => {
        const v = pid(k);
        const m = typeof v === 'string' ? /^@(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)(v|\^|\*\d)?$/.exec(v) : null;
        if (!m) return null;
        const sfx = m[3] || '';
        return { cx: (Number(m[1]) * vp.width) / 390, cy: (Number(m[2]) * vp.height) / 844, slide: sfx === 'v', flick: sfx === '^', taps: sfx[0] === '*' ? Number(sfx.slice(1)) : 1 };
      };
      const pressAt = async (p) => {
        await room.touch.start(81, p.cx, p.cy);
        if (p.slide) for (let i = 1; i <= 4; i++) await room.touch.move(81, p.cx, p.cy + i * 15);
      };
      const sel = (k) => {
        const v = pid(k);
        if (!v || v[0] === '@') return null;
        const base = v.endsWith('^') ? v.slice(0, -1) : v;
        return /^[.[#]/.test(base) ? base : room.skinEl(base);
      };
      const flick = (k) => !!pid(k) && pid(k).endsWith('^');
      // jump / attack: a control with that id, or the right half (tap = attack, swipe up = jump)
      const jp = at('jump');
      const jb = !jp && sel('jump') ? await room.box(sel('jump')) : null;
      if (jp && jp.flick) await room.swipe(jp.cx, jp.cy, 0, -90, 60, { steps: 3 });
      else if (jp) await room.tap(jp.cx, jp.cy);
      else if (jb && flick('jump')) await room.swipe(jb.cx, jb.cy, 0, -60, 100, { steps: 4 });
      else if (jb) await room.tapEl(sel('jump'));
      else await room.swipe(300, 520, 0, -90, 150);
      await room.advance(0.4);
      const ap = at('attack');
      if (pid('attack') === null) {
        /* no attack offered here */
      } else if (ap) {
        for (let i = 0; i < ap.taps; i++) {
          await room.tap(ap.cx, ap.cy);
          await room.advance(0.5);
        }
      } else if (await room.box(sel('attack'))) await room.tapEl(sel('attack'));
      else await room.tap(300, 520);
      await room.advance(0.6);
      const pr = await room.presses();
      const atkOk = pid('attack') === null || pr.includes('attack');
      check(id + ': jump' + (pid('attack') === null ? '' : ' and attack') + ' reach G.input', pr.includes('jump') && atkOk, pr);
      // invisible stick → walk to the car, the skin's ride control → in
      await room.goto('car');
      const w = await room.walkTo('car', { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
      check(id + ': the invisible stick walked to the car (乗る offered)', w.d < 6 && (w.enterExit === '乗る' || w.interact === '乗る'), w);
      await room.advance(0.2);
      await room.shot('check_' + id + '_nearcar');
      await room.wait(200);
      const ride = await room.box(sel('ride'));
      check(id + ': ride control shown near the car', !!ride);
      if (ride) await room.tap(ride.cx, ride.cy);
      await room.advance(2.5);
      let s = await room.state();
      check(id + ': in the car', s.context === 'car', s.context);
      // drive with the stick (pedals) — or the skin's own pedal control when it shows one
      // ([data-ut="throttle"] / "brake", or probe.throttle / probe.brake) — and switch UI
      // mid-drive with the finger still down
      await room.advance(0.3);
      const thr = at('throttle') || (sel('throttle') ? await room.box(sel('throttle')) : null);
      if (thr && thr.slide !== undefined) await pressAt(thr);
      else if (thr) await room.touch.start(81, thr.cx, thr.cy);
      else await room.stick(0, -60);
      await room.advance(1.6);
      s = await room.state();
      check(id + ': the ' + (thr ? "skin's throttle" : 'stick') + ' drives (pedals)', s.vehicle && s.vehicle.kmh > 5, s.vehicle);
      await room.shot('check_' + id + '_drive');
      const other = id === 'A' ? 'B' : 'A';
      await room.setSkin(other);
      let fed = await room.fed();
      const clean = (f) => f.held.length === 0 && f.move && f.move.x === 0 && f.move.y === 0 && Object.keys(f.skinAxes).length === 0 && f.skinHeld.length === 0;
      check(id + ' → ' + other + ' mid-drive: nothing held, still in the car', clean(fed) && (await room.state()).context === 'car', fed);
      await room.release(1);
      if (thr) await room.release(81);
      await room.advance(0.2);
      await room.setSkin(id);
      await room.advance(0.3);
      // brake to a stop with the stick (pulled back) or the skin's brake, then out through the skin
      const brk = at('brake') || (sel('brake') ? await room.box(sel('brake')) : null);
      if (brk && brk.slide !== undefined) await pressAt(brk);
      else if (brk) await room.touch.start(81, brk.cx, brk.cy);
      else await room.stick(0, 60);
      for (let i = 0; i < 20; i++) {
        await room.advance(0.2);
        s = await room.state();
        if (s.vehicle && s.vehicle.stopped) break;
      }
      await room.release(1);
      if (brk) await room.release(81);
      await room.advance(0.3);
      check(id + ': the ' + (brk ? "skin's brake" : 'stick') + ' brakes to a stop', s.vehicle && s.vehicle.stopped, s.vehicle);
      if ((await room.state()).inVehicle) {
        const out = await room.box(sel('exit'));
        if (out) await room.tap(out.cx, out.cy);
        else await room.doubleTap(300, 520);
        await room.advance(2);
        s = await room.state();
        check(id + ': got out', s.context === 'foot' && !s.inVehicle, s.context);
      }
      await room.setSkin('now');
      fed = await room.fed();
      const back = await room.page.evaluate(() => {
        const c = document.querySelector('.mg-controls');
        return { touchOn: !!c && !c.classList.contains('mg-off'), layer: !!document.querySelector('.ut-layer'), ctlH: getComputedStyle(document.getElementById('ui')).getPropertyValue('--mg-ctl-h').trim() };
      });
      const s2 = await room.state();
      check(id + ' → 今: 今 back exactly (controls shown, skin layer gone, nothing held)', back.touchOn && !back.layer && s2.touchShown && clean(fed) && back.ctlH !== '56px', back);
    });
  }

  // ---- 4. switch mid-aim ----------------------------------------------------------------------
  await step('mid-aim', async () => {
    await room.evalG((G) => G.uitest.reset());
    await room.advance(0.5);
    await room.setSkin('now');
    await room.goto('gun');
    await room.walkTo('pistol', { stop: 0.7, until: (i) => i.interact === '拾う' });
    if (await room.box(NOW('interact'))) await room.tapEl(NOW('interact'));
    await room.advance(0.6);
    await room.pressEl(NOW('aim'), { id: 7 });
    await room.advance(0.5);
    const a0 = await room.state();
    await room.setSkin(skins[0] || 'now');
    await room.advance(0.3);
    const a1 = await room.state();
    const fed = await room.fed();
    await room.release(7);
    check('今 → ' + (skins[0] || 'now') + ' mid-aim: aim let go, gun kept, nothing held', a0.aiming && !a1.aiming && a1.weapon.id === 'pistol' && fed.held.length === 0, { before: a0.aiming, after: a1.aiming, weapon: a1.weapon.id, held: fed.held });
    await room.setSkin('now');
  });

  const errs = await room.errors();
  check('no game / console errors', errs.length === 0, errs.slice(0, 3));
  const failed = results.filter((r) => !r.ok);
  console.log('\n' + (results.length - failed.length) + ' / ' + results.length + ' checks passed');
  if (failed.length) throw new Error('failed: ' + failed.map((r) => r.name).join(' | '));
}
