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
      // jump / attack: a control with that id, or the right half (tap = attack, swipe up = jump)
      if (await room.box(room.skinEl('jump'))) await room.tapEl(room.skinEl('jump'));
      else await room.swipe(300, 520, 0, -90, 150);
      await room.advance(0.4);
      if (await room.box(room.skinEl('attack'))) await room.tapEl(room.skinEl('attack'));
      else await room.tap(300, 520);
      await room.advance(0.6);
      const pr = await room.presses();
      check(id + ': jump and attack reach G.input', pr.includes('jump') && pr.includes('attack'), pr);
      // invisible stick → walk to the car, the skin's ride control → in
      await room.goto('car');
      const w = await room.walkTo('car', { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
      check(id + ': the invisible stick walked to the car (乗る offered)', w.d < 6 && (w.enterExit === '乗る' || w.interact === '乗る'), w);
      await room.advance(0.2);
      await room.shot('check_' + id + '_nearcar');
      const ride = await room.box(room.skinEl('ride'));
      check(id + ': ride control shown near the car', !!ride);
      if (ride) await room.tap(ride.cx, ride.cy);
      await room.advance(2.5);
      let s = await room.state();
      check(id + ': in the car', s.context === 'car', s.context);
      // drive with the stick (pedals) and switch UI mid-drive with the finger still down
      await room.stick(0, -60);
      await room.advance(1.6);
      s = await room.state();
      check(id + ': the stick drives (pedals)', s.vehicle && s.vehicle.kmh > 5, s.vehicle);
      await room.shot('check_' + id + '_drive');
      const other = id === 'A' ? 'B' : 'A';
      await room.setSkin(other);
      let fed = await room.fed();
      const clean = (f) => f.held.length === 0 && f.move && f.move.x === 0 && f.move.y === 0 && Object.keys(f.skinAxes).length === 0 && f.skinHeld.length === 0;
      check(id + ' → ' + other + ' mid-drive: nothing held, still in the car', clean(fed) && (await room.state()).context === 'car', fed);
      await room.release(1);
      await room.advance(0.2);
      await room.setSkin(id);
      // brake to a stop with the stick (pulled back), then out through the skin
      await room.stick(0, 60);
      for (let i = 0; i < 20; i++) {
        await room.advance(0.2);
        s = await room.state();
        if (s.vehicle && s.vehicle.stopped) break;
      }
      await room.release(1);
      await room.advance(0.3);
      check(id + ': the stick brakes to a stop', s.vehicle && s.vehicle.stopped, s.vehicle);
      if ((await room.state()).inVehicle) {
        const out = await room.box(room.skinEl('ride'));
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
