// UI test room — skin B「親指アーク」: full flows with real touch (CDP), checked against the game state.
//
//   node tools/uitest/run.mjs tools/uitest/t_B.mjs --out /tmp/x/room.html --skin B [--size 360x640]
//   TB_PARTS=foot,car node tools/uitest/run.mjs tools/uitest/t_B.mjs --out … --no-build --skin B
//
// Parts (default all): layout foot crouch run car driveby bike boat swim gun fight shop heli jet night tool switch
// Each part screenshots its key moments (shots dir: --shots) and records checks; the result JSON
// lists every check with ok / detail, and the totals.

const PARTS = (process.env.TB_PARTS || 'layout,foot,crouch,run,car,driveby,bike,boat,swim,gun,fight,shop,heli,jet,night,tool,switch').split(',');

export default async function (room) {
  const checks = [];
  const shots = [];
  const W = room.page.viewportSize().width;
  const H = room.page.viewportSize().height;
  const tag = W + 'x' + H;
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok, detail: ok ? undefined : detail });
    console.log((ok ? '  ok   ' : '  FAIL ') + name + (ok ? '' : '  ' + JSON.stringify(detail)));
    return !!ok;
  };
  /** every screenshot also audits the controls on screen: ≥ 44 px, no two overlap, all inside */
  const geom = { shots: 0, bad: [] };
  const audit = async (name) => {
    // let the open / fade animations (real time, ≤ 0.3 s) end first: they scale the boxes
    await room.page.evaluate(() =>
      Promise.race([
        Promise.all(
          document
            .getAnimations()
            .filter((a) => a.playState === 'running' && a.effect && a.effect.getComputedTiming().iterations !== Infinity)
            .map((a) => a.finished.catch(() => {})),
        ),
        new Promise((r) => setTimeout(r, 900)),
      ]),
    );
    let boxes = Object.entries(await ui())
      .filter(([k]) => k[0] !== '_')
      .map(([k, v]) => Object.assign({ k }, v));
    // the ≡ fan open: the arc is dimmed behind its backdrop, only the fan items and ≡ take touches
    if (boxes.some((b) => /^fan/.test(b.slot))) boxes = boxes.filter((b) => /^fan/.test(b.slot) || b.k === 'tool');
    const issues = [];
    for (const a of boxes) {
      if (Math.min(a.w, a.h) < 44) issues.push(['small', a.k, a.w, a.h]);
      if (a.x < 0 || a.y < 0 || a.x + a.w > W || a.y + a.h > H) issues.push(['outside', a.k, a.x, a.y, a.w, a.h]);
      for (const b of boxes) {
        if (a.k >= b.k) continue;
        const round = !/ pl/.test(a.cls) && !/ pl/.test(b.cls);
        const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        if (round ? Math.hypot(a.cx - b.cx, a.cy - b.cy) < a.w / 2 + b.w / 2 : ix > 0 && iy > 0) issues.push(['overlap', a.k, b.k]);
      }
    }
    geom.shots++;
    if (issues.length) geom.bad.push({ shot: name, issues });
  };
  const shot = async (name) => {
    await audit(name);
    const p = await room.shot('B_' + tag + '_' + name);
    shots.push(p);
    return p;
  };
  const S = () => room.evalG((G) => {
    const s = G.uitest.state();
    const P = s.player;
    const V = s.vehicle;
    return {
      context: s.context,
      state: P.state,
      inVehicle: P.inVehicle,
      grounded: P.grounded,
      crouching: P.crouching,
      sprinting: P.sprinting,
      swimming: P.swimming,
      diving: P.diving,
      falling: P.falling,
      parachute: P.parachute,
      aiming: P.aiming,
      speed: +P.speed.toFixed(2),
      y: +P.pos.y.toFixed(2),
      yaw: +P.yaw.toFixed(3),
      weapon: { id: s.weapon.id, kind: s.weapon.kind, clip: s.weapon.clip, mag: s.weapon.mag, needsReload: s.weapon.needsReload },
      vehicle: V ? { id: V.id, cls: V.cls, ctx: V.ctx, kmh: V.kmh, signed: +V.signed.toFixed(2), stopped: V.stopped, canBail: V.canBail, altitude: +V.altitude.toFixed(1), lights: V.lights } : null,
      gadget: { id: s.gadget.id, active: s.gadget.active, fuel: s.gadget.fuel },
      money: s.money,
      jumpLabel: s.labels && s.labels.jump ? s.labels.jump.label : '',
      interact: s.near.interact.visible ? s.near.interact.label : '',
      ride: s.near.rideOffer ? s.near.rideOffer.label : '',
      rideKind: s.near.rideOffer ? s.near.rideOffer.kind : '',
      health: P.health,
      menu: s.menu,
      lock: !!s.combat.lock,
      night: s.night,
    };
  });
  /** the visible skin-B controls: data-ut → {label, cls, box} */
  const ui = () => room.page.evaluate(() => {
    const out = {};
    for (const n of document.querySelectorAll('.ut-skin-B [data-ut]')) {
      const r = n.getBoundingClientRect();
      if (!r.width || n.style.display === 'none' || getComputedStyle(n).display === 'none') continue;
      const lb = n.querySelector('.lb');
      const bd = n.querySelector('.bd');
      const id = n.getAttribute('data-ut');
      out[id] = { slot: n.getAttribute('data-slot') || '', label: lb ? lb.textContent : '', badge: bd ? bd.textContent : '', cls: n.className, x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    }
    const tags = [];
    for (const n of document.querySelectorAll('.ut-skin-B .ut-tag')) if (n.style.display !== 'none' && n.textContent) tags.push(n.textContent);
    out._tags = tags;
    const toast = document.querySelector('.ut-skin-B .ut-toast:not(.hide)');
    out._toast = toast ? toast.textContent : '';
    return out;
  });
  const slotOf = async (slot) => {
    const u = await ui();
    for (const k in u) if (u[k] && u[k].slot === slot) return Object.assign({ id: k }, u[k]);
    return null;
  };
  const settle = async (sec = 0.3) => {
    await room.advance(sec);
    await new Promise((r) => setTimeout(r, 280)); // the slot / pill touch locks (150 / 250 ms) after a change
    await room.advance(0.05);
  };
  const tapId = async (id, o) => {
    const b = await room.box(room.skinEl(id));
    if (!b) throw new Error('not visible: ' + id);
    await room.tap(b.cx, b.cy, o);
    return b;
  };
  /** finger down on a control, simulate `sec` of game time, lift */
  const pressFor = async (id, sec, o = {}) => {
    const b = await room.box(room.skinEl(id));
    if (!b) throw new Error('not visible: ' + id);
    const fid = o.id !== undefined ? o.id : 80;
    await room.touch.start(fid, b.cx, b.cy);
    if (o.waitMs) await new Promise((r) => setTimeout(r, o.waitMs));
    await room.advance(sec);
    if (o.during) await o.during();
    await room.touch.end(fid);
    return b;
  };
  /** the game's own wheel (weapon / gadget / emote): tap the item with that label */
  const wheelPick = async (text) => {
    const b = await room.page.evaluate((t) => {
      for (const n of document.querySelectorAll('.mg-wheel-item')) {
        const l = n.querySelector('.wl');
        if (l && l.textContent.trim() === t) {
          const r = n.getBoundingClientRect();
          return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
        }
      }
      return null;
    }, text);
    if (b) await room.tap(b.cx, b.cy);
    await room.advance(0.4);
    return !!b;
  };
  const wheelOpen = () => room.page.evaluate(() => !!document.querySelector('.mg-wheel-item'));
  /** ≡ → a fan item by its data-ut (fan-<key>) */
  const fanTap = async (key) => {
    await tapId('tool');
    await room.advance(0.1);
    let b = null;
    for (let i = 0; i < 6 && !b; i++) {
      await room.page.waitForTimeout(120);
      b = await room.box(room.skinEl('fan-' + key));
    }
    if (!b) {
      await room.tap(20, 200); // close the fan (its backdrop)
      await room.advance(0.1);
      return false;
    }
    await room.tap(b.cx, b.cy);
    await room.advance(0.3);
    return true;
  };
  /** back to bare hands: 横 swipe up (next weapon) while a side control is there, else ≡ 武器 → 素手 */
  const toFists = async () => {
    for (let i = 0; i < 6; i++) {
      const s = await S();
      if (s.weapon.kind === 'fists') return true;
      const side = (await room.box(room.skinEl('aim'))) || (await room.box(room.skinEl('fight')));
      if (side) {
        await room.swipe(side.x + side.w / 2, side.y + side.h / 2, 0, -60, 120, { steps: 3 });
        await settle(0.3);
      } else if (await fanTap('weapon')) {
        await room.page.waitForTimeout(250);
        await wheelPick('素手');
        await settle(0.3);
      } else return false;
    }
    return (await S()).weapon.kind === 'fists';
  };
  /** walk to a vehicle until the pill offers THAT one (the car and the bicycle stand 7 m apart) */
  const rideTo = async (name, kind) => {
    let w = await room.walkTo(name, { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    for (let i = 0; i < 3 && (await S()).rideKind !== kind; i++) w = await room.walkTo(name, { stop: 1.4 - i * 0.2 });
    await settle(0.3);
    return w;
  };
  /** the game's weapon wheel through ≡ 武器 */
  const toWeapon = async (label) => {
    if (!(await fanTap('weapon'))) return false;
    await room.page.waitForTimeout(250);
    const ok = await wheelPick(label);
    await settle(0.3);
    return ok;
  };
  const errorsBefore = (await room.errors()).length;
  const part = async (name, fn) => {
    if (!PARTS.includes(name)) return;
    try {
      await fn();
    } catch (e) {
      check(name + ': ran without a test exception', false, String((e && e.stack) || e).slice(0, 400));
      await room.touch.endAll();
    }
  };

  await room.setSkin('B');
  await room.reset();
  await settle(0.5);

  // ------------------------------------------------------------------ layout: no overlaps, ≥ 44 px
  await part('layout', async () => {
    console.log('# layout ' + tag);
    // show every slot at once: a gun on foot (main, up, side) + a gadget (＋)
    await room.goto('gun');
    const w = await room.walkTo('pistol', { stop: 1.0, until: (i) => /拾/.test(i.interact) });
    await settle(0.3);
    let u = await ui();
    if (u.act) await tapId('act');
    await settle(0.6);
    u = await ui();
    const vis = Object.keys(u).filter((k) => k[0] !== '_');
    const boxes = vis.map((k) => Object.assign({ k }, u[k]));
    let minHit = 1e9;
    let overlaps = [];
    for (const a of boxes) {
      minHit = Math.min(minHit, a.w, a.h);
      for (const b of boxes) {
        if (a.k >= b.k) continue;
        const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        // round buttons: the circles must not overlap
        const rr = a.w / 2 + b.w / 2;
        const dc = Math.hypot(a.cx - b.cx, a.cy - b.cy);
        const round = !/ pl/.test(a.cls) && !/ pl/.test(b.cls);
        if ((round && dc < rr) || (!round && ix > 0 && iy > 0)) overlaps.push([a.k, b.k, Math.round(dc), Math.round(rr)]);
      }
    }
    check('layout ' + tag + ': every control ≥ 44 px', minHit >= 44, { minHit, vis });
    check('layout ' + tag + ': no two controls overlap', overlaps.length === 0, overlaps);
    const inside = boxes.every((b) => b.x >= 0 && b.y >= 0 && b.x + b.w <= W && b.y + b.h <= H);
    check('layout ' + tag + ': all inside the screen', inside, boxes.map((b) => [b.k, b.x, b.y, b.w, b.h]));
    const top = Math.min(...boxes.map((b) => b.y));
    check('layout ' + tag + ': nothing in the top 150 px', top >= 150, top);
    await shot('layout_armed');
  });

  // ------------------------------------------------------------------ foot: jump, attack, ghost main
  await part('foot', async () => {
    console.log('# foot');
    await room.reset();
    await settle(0.5);
    check('foot: back to bare hands', await toFists());
    await settle(0.3);
    let u = await ui();
    check('foot: main (attack) shown faint, up (jump) and ≡ shown', u.attack && /ub-faint/.test(u.attack.cls) && u.jump && u.tool, u);
    check('foot: no side / ＋ / pill with nothing around', !(await slotOf('side')) && !(await slotOf('pill')), Object.keys(u));
    await shot('foot');
    await room.recordPresses();
    const y0 = (await S()).y;
    await tapId('jump');
    await room.advance(0.25);
    const s1 = await S();
    check('foot: tap 上 jumps (the player leaves the ground)', s1.y > y0 + 0.2 || !s1.grounded, { y0, s1 });
    await room.advance(1);
    await tapId('attack');
    await room.advance(0.5);
    const pr = await room.presses();
    check('foot: jump and attack reach G.input', pr.includes('jump') && pr.includes('attack'), pr);
  });

  // ------------------------------------------------------------------ crouch: slide down on 上
  await part('crouch', async () => {
    console.log('# crouch');
    await room.reset();
    await settle(0.4);
    const b = await room.box(room.skinEl('jump'));
    await room.recordPresses();
    await room.swipe(b.cx, b.cy, 0, 46, 60, { steps: 2 });
    await room.advance(0.4);
    let s = await S();
    let pr = await room.presses();
    check('crouch: slide down on 上 crouches (no jump)', s.crouching && !pr.includes('jump'), { s, pr });
    await settle(0.2);
    const u = await ui();
    check('crouch: 上 reads しゃがみ中 (gold)', u.jump && u.jump.label === 'しゃがみ中' && / on/.test(u.jump.cls), u.jump);
    await shot('crouch');
    await tapId('jump');
    await room.advance(0.4);
    s = await S();
    check('crouch: tap しゃがみ中 stands up', !s.crouching, s);
  });

  // ------------------------------------------------------------------ run: stick, sprint, dash lock
  await part('run', async () => {
    console.log('# run');
    await room.reset();
    await settle(0.4);
    await room.stick(0, -40);
    await room.advance(0.6);
    let s = await S();
    check('run: the stick walks (inside the ring, no sprint)', s.speed > 0.8 && !s.sprinting, s);
    await room.stick(0, -78);
    await room.advance(0.2);
    await room.page.waitForTimeout(150);
    await room.advance(0.6);
    s = await S();
    check('run: pushed past the ring = sprint', s.sprinting, s);
    await shot('run_sprint');
    await room.release(1);
    // the flick: up ≥ 2 radii within 250 ms right after running
    const sx = 100;
    const sy = Math.round(H * 0.83);
    await room.swipe(sx, sy, 0, -Math.round(130 * Math.min(1.14, Math.max(0.8, Math.min(W / 390, H / 760)))), 120, { id: 3, steps: 4 });
    await room.advance(1.2);
    s = await S();
    let u = await ui();
    check('run: flick up while running = dash lock (keeps running, ≫ 固定 shown)', s.speed > 3 && u._tags.includes('≫ 固定'), { s, tags: u._tags });
    await shot('run_dashlock');
    await room.tap(60, sy, { id: 4 });
    await room.advance(1.0);
    s = await S();
    u = await ui();
    check('run: a left touch ends the dash lock', s.speed < 1.5 && !u._tags.includes('≫ 固定'), { s, tags: u._tags });
  });

  // ------------------------------------------------------------------ car
  await part('car', async () => {
    console.log('# car');
    await room.goto('car');
    const w = await room.walkTo('car', { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    await settle(0.3);
    let u = await ui();
    check('car: near the car the pill offers 乗る', u.ride && u.ride.label === '乗る', { w, u: Object.keys(u) });
    const brk = await room.page.evaluate(() => {
      const n = document.querySelector('.ut-skin-B .ub-brk');
      return n && n.style.display !== 'none';
    });
    check('car: the car is marked with brackets', brk);
    await shot('near_car');
    await tapId('ride');
    await room.advance(2.5);
    await settle(0.3);
    let s = await S();
    check('car: tap 乗る → driving', s.context === 'car' && s.inVehicle, s);
    u = await ui();
    check('car stopped: アクセル / バック / 降りる shown, ドリフト faint', u.throttle && u.brake && u.brake.label === 'バック' && u.ride && u.ride.label === '降りる' && u.drift && /ub-faint/.test(u.drift.cls), u);
    await shot('car_stopped');
    // two thumbs: left stick steers, right thumb on アクセル
    const t = await room.box(room.skinEl('throttle'));
    const yaw0 = s.yaw;
    await room.touch.start(80, t.cx, t.cy);
    await room.advance(2.5);
    s = await S();
    check('car: holding アクセル drives (km/h > 20)', s.vehicle && s.vehicle.kmh > 20, s.vehicle);
    await room.stick(-60, 0);
    await room.advance(1.2);
    const s2 = await S();
    check('car: two thumbs at once — the stick steers while アクセル is held', Math.abs(s2.yaw - yaw0) > 0.15 && s2.vehicle.kmh > 15, { yaw0, s2 });
    await room.release(1);
    await settle(0.2);
    u = await ui();
    check('car moving: ブレーキ / 飛び降りる / ドリフト solid', u.brake && u.brake.label === 'ブレーキ' && u.ride && u.ride.label === '飛び降りる' && u.drift && !/ub-faint/.test(u.drift.cls), u);
    await shot('car_moving');
    await room.touch.end(80);
    // brake to a stop (held until the car stands: held on, the game backs up)
    const bb = await room.box(room.skinEl('brake'));
    await room.touch.start(80, bb.cx, bb.cy);
    for (let i = 0; i < 20; i++) {
      await room.advance(0.2);
      s = await S();
      if (s.vehicle && (s.vehicle.stopped || s.vehicle.signed < 0)) break;
    }
    await room.touch.end(80);
    await room.advance(0.3);
    s = await S();
    check('car: ブレーキ stops the car', s.vehicle && (s.vehicle.stopped || Math.abs(s.vehicle.signed) < 1), s.vehicle);
    await settle(0.2);
    u = await ui();
    check('car: stopped → 上 reads バック', u.brake && u.brake.label === 'バック', u.brake);
    await pressFor('brake', 1.5);
    s = await S();
    check('car: バック reverses', s.vehicle && s.vehicle.signed < -0.5, s.vehicle);
    await pressFor('brake', 0.1);
    await room.advance(2.0);
    await settle(0.2);
    await tapId('ride');
    await room.advance(2.0);
    s = await S();
    check('car: 降りる → on foot', !s.inVehicle && s.context === 'foot', s);
    // bail: a fresh car, speed up, hold 飛び降りる
    await room.goto('car');
    await room.walkTo('car', { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    await settle(0.3);
    await tapId('ride');
    await room.advance(2.5);
    await settle(0.2);
    const tb = await room.box(room.skinEl('throttle'));
    await room.touch.start(80, tb.cx, tb.cy);
    await room.advance(2.5);
    s = await S();
    await settle(0.1);
    u = await ui();
    const canBail = s.vehicle && s.vehicle.canBail && u.ride && u.ride.label === '飛び降りる';
    check('car: fast → pill 飛び降りる', canBail, { v: s.vehicle, pill: u.ride });
    if (canBail) {
      const pb = await room.box(room.skinEl('ride'));
      await room.tap(pb.cx, pb.cy);
      await room.advance(0.4);
      s = await S();
      check('car: a tap on 飛び降りる does not bail (it is a hold)', s.inVehicle, s);
      await room.hold(pb.cx, pb.cy, 650, { id: 81 });
      await room.advance(1.5);
      s = await S();
      check('car: hold 飛び降りる 0.4 s → bailed out', !s.inVehicle, s);
    }
    await room.touch.end(80);
    await room.advance(2);
  });

  // ------------------------------------------------------------------ drive-by: ＋ 撃つ only with a gun AND a threat
  await part('driveby', async () => {
    console.log('# driveby');
    await room.reset();
    await settle(0.3);
    let s = await S();
    if (s.weapon.kind !== 'ranged') {
      await room.goto('gun');
      await room.walkTo('pistol', { stop: 1.0, until: (i) => /拾/.test(i.interact) });
      await settle(0.3);
      if ((await ui()).act) await tapId('act');
      await settle(0.6);
      if ((await S()).weapon.kind !== 'ranged') await toWeapon('ハンドガン');
      s = await S();
    }
    check('driveby: a gun in hand', s.weapon.kind === 'ranged', s.weapon);
    await room.goto('car');
    await rideTo('car', 'car');
    await tapId('ride');
    await room.advance(2.5);
    await settle(0.3);
    s = await S();
    let u = await ui();
    check('driveby: a calm drive with a gun → ＋ stays empty (this car has no nitro)', s.context === 'car' && !u.driveby && !(await slotOf('plus')), Object.keys(u));
    await shot('car_armed_calm');
    // out, one shot on foot (we attacked = a threat), straight back in → ＋ 撃つ
    await tapId('ride');
    await room.advance(2.0);
    await settle(0.3);
    await pressFor('attack', 0.3);
    await settle(0.2);
    if (!(await ui()).ride) await rideTo('car', 'car');
    await tapId('ride');
    await room.advance(2.5);
    await settle(0.3);
    s = await S();
    u = await ui();
    check('driveby: right after shooting, in the car ＋ = 撃つ', s.context === 'car' && u.driveby && u.driveby.label === '撃つ' && u.driveby.slot === 'plus', { ctx: s.context, u: Object.keys(u) });
    await shot('car_driveby');
    if (u.driveby) {
      const clip0 = s.weapon.clip;
      await pressFor('driveby', 0.5);
      await room.advance(0.3);
      s = await S();
      check('driveby: holding ＋ 撃つ fires from the seat', s.weapon.clip < clip0, { clip0, w: s.weapon });
    }
    // 8 s without a signal → the threat is over, ＋ empties again
    await room.advance(9);
    await settle(0.3);
    u = await ui();
    check('driveby: 8 s calm → ＋ 撃つ goes away', !u.driveby, Object.keys(u));
    await tapId('ride');
    await room.advance(2);
  });

  // ------------------------------------------------------------------ bicycle
  await part('bike', async () => {
    console.log('# bike');
    await room.goto('car');
    const w = await room.walkTo('bicycle', { stop: 1.2, until: (i) => i.d < 2.6 && (i.enterExit === '乗る' || i.interact === '乗る') });
    await settle(0.3);
    let s = await S();
    check('bike: the pill offers the bicycle', s.rideKind === 'bicycle' && !!(await room.box(room.skinEl('ride'))), { w, s });
    await tapId('ride');
    await room.advance(2.5);
    await settle(0.3);
    s = await S();
    let u = await ui();
    check('bike: on the bicycle — こぐ / ブレーキ, no ドリフト, no ＋', s.vehicle && s.vehicle.cls === 'bicycle' && u.throttle && u.throttle.label === 'こぐ' && u.brake && !u.drift && !(await slotOf('plus')), { v: s.vehicle, u: Object.keys(u) });
    await pressFor('throttle', 2.5, { during: async () => shot('bicycle_moving') });
    s = await S();
    check('bike: こぐ pedals (km/h > 5)', s.vehicle && s.vehicle.kmh > 5, s.vehicle);
    await pressFor('brake', 2.5);
    await room.advance(0.5);
    await settle(0.2);
    await tapId('ride');
    await room.advance(2);
    s = await S();
    check('bike: 降りる → on foot', !s.inVehicle, s);
  });

  // ------------------------------------------------------------------ boat (then into the water)
  await part('boat', async () => {
    console.log('# boat');
    await room.goto('water');
    const w = await room.walkTo('boat', { stop: 2.5, max: 90, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    await settle(0.3);
    let s = await S();
    let u = await ui();
    check('boat: the pill offers the boat', !!u.ride && s.rideKind === 'boat', { w, ride: u.ride, s });
    await shot('near_boat');
    if (u.ride) await tapId('ride');
    await room.advance(3);
    await settle(0.3);
    s = await S();
    u = await ui();
    check('boat: in the boat — アクセル / バック, no ドリフト', s.vehicle && s.vehicle.ctx === 'boat' && u.throttle && u.brake && !u.drift, { v: s.vehicle, u: Object.keys(u) });
    await pressFor('throttle', 3, { during: async () => shot('boat_moving') });
    s = await S();
    check('boat: アクセル drives the boat (km/h > 10)', s.vehicle && s.vehicle.kmh > 10, s.vehicle);
    await pressFor('brake', 3);
    await room.advance(1);
    await settle(0.2);
    u = await ui();
    if (u.ride && u.ride.label === '降りる') await tapId('ride');
    await room.advance(2.5);
    s = await S();
    check('boat: 降りる at sea → swimming', !s.inVehicle && s.swimming, s);
  });

  // ------------------------------------------------------------------ swim
  await part('swim', async () => {
    console.log('# swim');
    let s = await S();
    if (!s.swimming) {
      await room.goto('water');
      const bw = await room.where('boat');
      await room.walkTo({ x: bw.x + 14, z: bw.z - 6 }, { stop: 1.5, max: 160 });
      await room.advance(1.5);
      s = await S();
    }
    await settle(0.3);
    let u = await ui();
    check('swim: swimming — main 潜る, 上 (ジャンプ / 浮上)', s.swimming && u.dive && u.surface, { s, u: Object.keys(u) });
    await shot('swim');
    await tapId('dive');
    await room.advance(0.4);
    s = await S();
    check('swim: tap 潜る dives (a short dive: the game floats an idle diver back up)', s.diving, s);
    // back up (the game floats an idle diver up), then hold 潜る = dive and keep going down
    await room.advance(2.5);
    let uDive = null;
    await pressFor('dive', 0.7, {
      during: async () => {
        await settle(0.05);
        uDive = await ui();
        await shot('swim_dive');
      },
    });
    s = await S();
    check('swim: under water 上 reads 浮上', s.diving && uDive && uDive.surface && uDive.surface.label === '浮上', { s, up: uDive && uDive.surface });
    const y0 = s.y;
    await pressFor('surface', 2.0);
    await room.advance(0.5);
    s = await S();
    check('swim: holding 浮上 rises', s.y > y0 + 0.3 || !s.diving, { y0, s });
  });

  // ------------------------------------------------------------------ guns: pistol, rifle, aim, reload, switch
  await part('gun', async () => {
    console.log('# gun');
    await room.reset();
    await room.goto('gun');
    let w = await room.walkTo('pistol', { stop: 1.0, until: (i) => /拾/.test(i.interact) });
    await settle(0.3);
    let u = await ui();
    if (u.act) {
      await shot('near_pickup');
      await tapId('act');
    }
    await settle(0.6);
    let s = await S();
    if (s.weapon.kind !== 'ranged') await toWeapon('ハンドガン'); // already carried: the pickup only adds ammo
    s = await S();
    // full clip
    if (s.weapon.id !== 'pistol') {
      for (let i = 0; i < 4 && s.weapon.id !== 'pistol'; i++) {
        const sb = await room.box(room.skinEl('aim'));
        if (!sb) break;
        await room.swipe(sb.cx, sb.cy, 0, -60, 120, { steps: 3 });
        await settle(0.3);
        s = await S();
      }
    }
    u = await ui();
    check('gun: pistol in hand — main 撃つ, 横 構える with the clip badge', s.weapon.kind === 'ranged' && u.attack && u.attack.label === '撃つ' && u.aim && u.aim.label === '構える' && u.aim.badge === String(s.weapon.clip), { s: s.weapon, u });
    await room.face('target1');
    await shot('armed_pistol_full');
    // aim: tap = sticky toggle
    await tapId('aim');
    await room.advance(0.4);
    s = await S();
    check('gun: tap 構える → aiming (stays)', s.aiming, s);
    await settle(0.2);
    u = await ui();
    check('gun: 横 reads 解除 (lit) while aiming', u.aim && u.aim.label === '解除' && /ub-lit/.test(u.aim.cls), u.aim);
    const clip0 = s.weapon.clip;
    for (let i = 0; i < 3; i++) {
      await tapId('attack');
      await room.advance(0.35);
    }
    s = await S();
    check('gun: 撃つ fires (clip goes down)', s.weapon.clip < clip0, { clip0, clip: s.weapon.clip });
    await shot('armed_pistol_aim_notfull');
    // two thumbs: shoot while the stick walks
    await room.stick(-30, -40);
    const ab = await room.box(room.skinEl('attack'));
    await room.touch.start(82, ab.cx, ab.cy);
    await room.advance(0.3);
    await room.touch.end(82);
    await room.advance(0.3);
    const s2 = await S();
    await room.release(1);
    check('gun: two thumbs — walking and shooting at once', s2.speed > 0.5 && s2.weapon.clip < s.weapon.clip, { s2, before: s.weapon.clip });
    // fire down to ≤ 25 %: 横 gold + ↓リロード
    for (let i = 0; i < 12; i++) {
      s = await S();
      if (s.weapon.clip <= Math.max(1, Math.floor(s.weapon.mag * 0.25))) break;
      await tapId('attack');
      await room.advance(0.35);
    }
    await settle(0.2);
    u = await ui();
    check('gun: low clip → ↓リロード shown, 横 pulses', u._tags.includes('↓リロード') && u.aim && /ub-pulse|ub-lit/.test(u.aim.cls), { tags: u._tags, aim: u.aim });
    await tapId('aim'); // aim off
    await room.advance(0.4);
    await settle(0.2);
    await shot('armed_pistol_low');
    // swipe down on 横 = reload
    const sb = await room.box(room.skinEl('aim'));
    await room.recordPresses();
    await room.swipe(sb.cx, sb.cy, 0, 60, 120, { steps: 3 });
    await room.advance(2.5);
    s = await S();
    check('gun: swipe down on 横 reloads (clip full)', s.weapon.clip === s.weapon.mag && (await room.presses()).includes('reload'), s.weapon);
    // auto reload: under half a magazine, not aiming, 2 s without shooting
    for (let i = 0; i < 12; i++) {
      s = await S();
      if (s.weapon.clip < s.weapon.mag * 0.5) break;
      await tapId('attack');
      await room.advance(0.3);
    }
    const lowClip = (await S()).weapon.clip;
    await room.advance(3.5);
    s = await S();
    check('gun: idle 2 s with under half a magazine → reloads by itself', lowClip < s.weapon.mag * 0.5 && s.weapon.clip === s.weapon.mag, { lowClip, w: s.weapon });
    // hold 横 = aim while held
    const hb = await room.box(room.skinEl('aim'));
    await room.touch.start(83, hb.cx, hb.cy);
    await room.page.waitForTimeout(260);
    await room.advance(0.5);
    const sh = await S();
    // switch UI mid-aim (finger still down): nothing stays held
    await room.setSkin('now');
    const fed = await room.fed();
    check('gun: switching UI mid-aim releases everything', fed.held.length === 0 && fed.skinHeld.length === 0, fed);
    await room.touch.end(83);
    await room.setSkin('B');
    await room.advance(0.5);
    const sr = await S();
    check('gun: holding 横 aims while held, lifting stops', sh.aiming && !sr.aiming, { sh: sh.aiming, sr: sr.aiming });
    // rifle
    w = await room.walkTo('rifle', { stop: 1.0, until: (i) => /拾/.test(i.interact) });
    await settle(0.3);
    if ((await ui()).act) await tapId('act');
    await settle(0.6);
    s = await S();
    check('gun: rifle picked up', s.weapon.id === 'rifle' || (await room.evalG((G) => G.inventory.weapons.includes('rifle'))), s.weapon);
    for (let i = 0; i < 4 && s.weapon.id !== 'rifle'; i++) {
      const b2 = await room.box(room.skinEl('aim'));
      await room.swipe(b2.cx, b2.cy, 0, -60, 120, { steps: 3 });
      await settle(0.3);
      s = await S();
    }
    await room.face('target2');
    await settle(0.2);
    u = await ui();
    check('gun: rifle in hand — 撃つ with the rifle icon, badge = clip', s.weapon.id === 'rifle' && u.attack && u.aim && u.aim.badge === String(s.weapon.clip), { w: s.weapon, aim: u.aim });
    await shot('armed_rifle_full');
    const rb = await room.box(room.skinEl('attack'));
    await room.touch.start(84, rb.cx, rb.cy);
    await room.advance(0.6);
    await room.touch.end(84);
    await room.advance(0.3);
    s = await S();
    check('gun: holding 撃つ fires the rifle (auto)', s.weapon.clip < s.weapon.mag - 1, s.weapon);
    await settle(0.2);
    await shot('armed_rifle_notfull');
    // swipe up on 横 = next weapon
    const before = s.weapon.id;
    const b3 = await room.box(room.skinEl('aim'));
    await room.swipe(b3.cx, b3.cy, 0, -60, 120, { steps: 3 });
    await settle(0.4);
    s = await S();
    check('gun: swipe up on 横 → next weapon', s.weapon.id !== before, { before, now: s.weapon.id });
  });

  // ------------------------------------------------------------------ fists and the bat
  await part('fight', async () => {
    console.log('# fight');
    await room.reset();
    await room.goto('fight');
    await settle(0.3);
    check('fight: bare hands', await toFists());
    await room.walkTo('npc0', { stop: 2.2 });
    await room.face('npc0');
    await settle(0.4);
    let u = await ui();
    const tri = await room.page.evaluate(() => {
      const n = document.querySelector('.ut-skin-B .ub-tri');
      return !!n && n.style.display !== 'none';
    });
    const geo = await room.evalG((G) => {
      const s = G.uitest.state();
      const n = s.near.npc;
      const p = G.player;
      return n ? { d: s.near.npcDist, npcY: n.pos.y, pY: p.pos.y, h: n.height, ang: Math.atan2(n.pos.x - p.pos.x, n.pos.z - p.pos.z) - p.yaw } : null;
    });
    check('fight: someone in front → main パンチ solid, ▼ over them', u.attack && u.attack.label === 'パンチ' && !/ub-faint/.test(u.attack.cls) && tri, { attack: u.attack, tri, geo });
    await shot('fists_near');
    const hp0 = await room.evalG((G) => {
      const n = G.uitest.stations.npcs[0];
      return n && n.entity ? n.entity.health : n && n.health;
    });
    await room.recordPresses();
    for (let i = 0; i < 3; i++) {
      await tapId('attack');
      await room.advance(0.35);
    }
    await room.advance(0.5);
    await settle(0.2);
    u = await ui();
    check('fight: パンチ reaches the game', (await room.presses()).includes('attack'), hp0);
    check('fight: after a fight starts 横 shows ファイト', !!u.fight, Object.keys(u));
    await shot('fists_fight');
    if (u.fight) {
      await tapId('fight');
      await room.advance(0.4);
      const s = await S();
      check('fight: tap ファイト → fighting stance (aim with fists)', s.aiming, s);
      // tap the partner on screen = lock-on
      const np = await room.evalG((G) => {
        const n = G.uitest.stations.npcs[0];
        const e = n && n.entity ? n.entity : n;
        return e && e.pos ? { x: e.pos.x, y: e.pos.y + (e.height ? e.height * 0.55 : 0.9), z: e.pos.z } : null;
      });
      if (np) {
        const sp = await room.project(np);
        if (!sp.behind) await room.tap(sp.x, sp.y);
        await room.advance(0.4);
        const s3 = await S();
        check('fight: tapping the partner while in stance locks on', s3.lock, s3);
        await shot('fists_lock');
      }
      await tapId('fight');
      await room.advance(0.3);
    }
    // the bat
    await room.walkTo('bat', { stop: 1.0, until: (i) => /拾/.test(i.interact) });
    await settle(0.3);
    if ((await ui()).act) await tapId('act');
    await settle(0.6);
    const s = await S();
    u = await ui();
    check('fight: bat in hand — main shows the bat (melee)', s.weapon.kind === 'melee' && u.attack && /w_bat|バット/.test(u.attack.label + (await room.page.evaluate(() => document.querySelector('.ut-skin-B [data-ut="attack"] svg') ? 1 : 0))), { w: s.weapon, a: u.attack });
    await room.face('npc1');
    await shot('bat');
    await room.recordPresses();
    await tapId('attack');
    await room.advance(0.6);
    check('fight: swing the bat', (await room.presses()).includes('attack'));
  });

  // ------------------------------------------------------------------ shop
  await part('shop', async () => {
    console.log('# shop');
    await room.reset();
    await room.goto('shop');
    await room.walkTo('vending', { stop: 1.2, until: (i) => /買/.test(i.interact) });
    await settle(0.4);
    let u = await ui();
    check('shop: the pill offers 買う ¥120', u.act && /買う/.test(u.act.label), Object.keys(u));
    await shot('shop');
    const m0 = (await S()).money;
    if (u.act) await tapId('act');
    await room.advance(1.5);
    const s = await S();
    check('shop: tap 買う → money −120', s.money === m0 - 120, { m0, m: s.money });
  });

  // ------------------------------------------------------------------ heli, bail, parachute
  await part('heli', async () => {
    console.log('# heli');
    await room.reset();
    await room.goto('heli');
    await room.walkTo('heli', { stop: 3.0, max: 80, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    await settle(0.3);
    let u = await ui();
    if (u.ride) await tapId('ride');
    await room.advance(3);
    await settle(0.3);
    let s = await S();
    u = await ui();
    check('heli: in the heli — 上昇 / 下降 / 降りる', s.vehicle && s.vehicle.ctx === 'heli' && u.heli_up && u.heli_down && u.ride && u.ride.label === '降りる', { v: s.vehicle, u: Object.keys(u) });
    await shot('heli_ground');
    // ≡ in the heli: 視点 / ラジオ / 操縦（かんたん ⇄ プロ）
    await tapId('tool');
    await room.advance(0.1);
    await room.page.waitForTimeout(300);
    u = await ui();
    check('heli: ≡ fan has 視点 / ラジオ / 操縦', !!(u['fan-view'] && u['fan-radio'] && u['fan-mode'] && u['fan-mode'].label === 'かんたん'), Object.keys(u));
    await shot('heli_fan');
    await room.tap(20, 200);
    await room.advance(0.2);
    // 上昇 held (right thumb) + stick forward (left thumb) at once
    const hb = await room.box(room.skinEl('heli_up'));
    await room.touch.start(85, hb.cx, hb.cy);
    await room.advance(5);
    s = await S();
    check('heli: holding 上昇 climbs', s.vehicle && s.vehicle.altitude > 8, s.vehicle);
    await room.stick(0, -40);
    await room.advance(2.5);
    const sMove = await S();
    await room.release(1);
    check('heli: two thumbs — the stick flies forward while 上昇 is held', sMove.vehicle && sMove.vehicle.kmh > 8 && sMove.vehicle.altitude > s.vehicle.altitude, sMove.vehicle);
    await room.advance(3);
    await room.touch.end(85);
    await settle(0.3);
    s = await S();
    u = await ui();
    check('heli: high up → pill 飛び降りる', s.vehicle && s.vehicle.altitude > 14 && u.ride && u.ride.label === '飛び降りる', { v: s.vehicle, pill: u.ride });
    await shot('heli_air');
    const pb = await room.box(room.skinEl('ride'));
    await room.tap(pb.cx, pb.cy);
    await room.advance(0.4);
    check('heli: a tap on 飛び降りる does not jump out', (await S()).inVehicle);
    // fly forward (left thumb) and hold 飛び降りる (right thumb)
    await room.stick(0, -50);
    await room.advance(2.0);
    await room.touch.start(86, pb.cx, pb.cy);
    await room.page.waitForTimeout(700);
    await room.advance(0.2);
    await room.touch.end(86);
    await room.release(1);
    await room.advance(0.5);
    s = await S();
    check('heli: hold 飛び降りる 0.6 s → out of the heli', !s.inVehicle, s);
    await shot('heli_bail');
    // stepped out onto the hovering heli's skid / roof: walk off the edge
    for (let i = 0; i < 8 && s.grounded && s.y > 20; i++) {
      await room.stick(-60, 0);
      await room.advance(0.4);
      s = await S();
    }
    await room.release(1);
    check('heli: free fall', !s.grounded && s.y > 20, s);
    for (let i = 0; i < 8; i++) {
      await settle(0.1);
      u = await ui();
      if (u.chute) break;
      await room.advance(0.15);
    }
    check('heli: falling → 上 ひらく (gold)', u.chute && u.chute.label === 'ひらく' && / on/.test(u.chute.cls), { s, u: Object.keys(u), jl: s.jumpLabel });
    await shot('freefall');
    if (u.chute) await tapId('chute');
    await room.advance(1.2);
    s = await S();
    check('heli: ひらく opens the parachute', s.parachute || s.state === 'parachute', s);
    await settle(0.2);
    u = await ui();
    check('heli: under the canopy 上 = 切り離す (hold)', !!u.cut, Object.keys(u));
    await room.stick(30, -40);
    await room.advance(1);
    await shot('parachute');
    await room.release(1);
    if (u.cut) {
      const cb = await room.box(room.skinEl('cut'));
      await room.tap(cb.cx, cb.cy);
      await room.advance(0.4);
      check('heli: a tap on 切り離す does nothing', ((s = await S()), s.parachute || s.state === 'parachute'), s);
      await room.touch.start(87, cb.cx, cb.cy);
      await room.page.waitForTimeout(600);
      await room.advance(0.3);
      await room.touch.end(87);
      await room.advance(0.5);
      s = await S();
      check('heli: hold 切り離す → cut away', !(s.parachute || s.state === 'parachute'), s);
    }
    await room.advance(6);
  });

  // ------------------------------------------------------------------ jetpack
  await part('jet', async () => {
    console.log('# jet');
    await room.reset();
    await room.goto('gadget');
    await room.walkTo('stand', { stop: 1.2, until: (i) => /ジェット/.test(i.interact) });
    await settle(0.4);
    let u = await ui();
    check('jet: the pill offers ジェットパックを装備', u.act && /ジェット/.test(u.act.label), Object.keys(u));
    await shot('gadget_stand');
    if (u.act) await tapId('act');
    await room.advance(1);
    await settle(0.3);
    let s = await S();
    u = await ui();
    check('jet: equipped → ＋ shows the gadget', s.gadget.id === 'jetpack' && !!u.gadget, { g: s.gadget, u: Object.keys(u) });
    if (u.gadget) await tapId('gadget');
    await room.advance(0.6);
    await settle(0.3);
    s = await S();
    u = await ui();
    check('jet: tap ＋ → flying — ブースト / 上昇 / ジェット (gold, fuel)', s.state === 'jetpack' && u.boost && u.jet_up && u.gadget && u.gadget.label === 'ジェット' && / on/.test(u.gadget.cls), { s, u: Object.keys(u) });
    const y0 = s.y;
    const jb = await room.box(room.skinEl('jet_up'));
    await room.touch.start(88, jb.cx, jb.cy);
    await room.page.waitForTimeout(100);
    await room.advance(2);
    s = await S();
    check('jet: holding 上昇 rises', s.y > y0 + 2, { y0, y: s.y });
    await shot('jetpack');
    // slide the same finger down: 下降
    const yTop = s.y;
    await room.touch.move(88, jb.cx, jb.cy + 40);
    await room.advance(1.2);
    s = await S();
    check('jet: sliding down on 上 descends (lever)', s.y < yTop - 0.3, { yTop, y: s.y });
    await room.touch.end(88);
    // boost + stick at once
    await room.stick(0, -50);
    const bb = await room.box(room.skinEl('boost'));
    await room.touch.start(89, bb.cx, bb.cy);
    await room.advance(1.2);
    s = await S();
    await room.touch.end(89);
    await room.release(1);
    check('jet: two thumbs — stick + ブースト moves fast', s.speed > 5, s);
    const gb = await room.box(room.skinEl('gadget'));
    if (gb) await room.tap(gb.cx, gb.cy);
    await room.advance(3);
    s = await S();
    check('jet: tap ジェット → off', s.state !== 'jetpack', s);
  });

  // ------------------------------------------------------------------ night: car lights, flashlight
  await part('night', async () => {
    console.log('# night');
    await room.reset();
    await room.goto('night');
    await settle(0.4);
    let s = await S();
    check('night: it is night', s.night, s);
    await shot('night_foot');
    // the flashlight through ≡ ガジェット → the game's gadget wheel
    const opened = await fanTap('gadget');
    await room.page.waitForTimeout(300);
    await room.advance(0.3);
    await room.advance(0.6);
    if (opened && (await wheelOpen())) await wheelPick('ライト');
    if (await wheelOpen()) {
      await room.tap(30, H - 40);
      await room.advance(0.3);
    }
    await settle(0.4);
    s = await S();
    let u = await ui();
    check('night: ≡ ガジェット → the game gadget wheel → ライト on ＋', s.gadget.id === 'flashlight' && !!u.gadget, { g: s.gadget, u: Object.keys(u) });
    if (u.gadget) {
      await tapId('gadget');
      await room.advance(0.5);
      await settle(0.2);
      s = await S();
      check('night: tap ＋ ライト → light on (gold)', s.gadget.active, s.gadget);
      await shot('night_flashlight');
      await tapId('gadget');
      await room.advance(0.4);
    }
    await room.goto('night');
    await rideTo('car', 'car');
    if ((await ui()).ride) await tapId('ride');
    await room.advance(2.5);
    await settle(0.3);
    s = await S();
    const l0 = s.vehicle && s.vehicle.lights;
    await fanTap('lights');
    await room.advance(0.4);
    s = await S();
    check('night: ≡ ライト toggles the car lights', s.vehicle && s.vehicle.lights !== l0, { l0, v: s.vehicle });
    if (s.vehicle && !s.vehicle.lights) {
      await fanTap('lights');
      await room.advance(0.4);
    }
    await pressFor('throttle', 1.5);
    await shot('night_car');
    await pressFor('brake', 2);
  });

  // ------------------------------------------------------------------ ≡ tool: fan, flicks
  await part('tool', async () => {
    console.log('# tool');
    await room.reset();
    await settle(0.4);
    await tapId('tool');
    await room.advance(0.1);
    await room.page.waitForTimeout(250);
    let u = await ui();
    const fan = Object.keys(u).filter((k) => /^fan-/.test(k));
    check('tool: tap ≡ opens the fan (6 fixed places)', fan.length === 6, fan);
    await shot('tool_fan');
    await room.recordPresses();
    await tapId('fan-view');
    await room.advance(0.3);
    check('tool: 視点 → camera (G.input)', (await room.presses()).includes('camera'));
    u = await ui();
    check('tool: the fan closes after a pick', !Object.keys(u).some((k) => /^fan-/.test(k)), Object.keys(u));
    // flick from ≡ (marking menu): up = S1 視点, left = S4 アイテム (unsupported toast)
    const tb = await room.box(room.skinEl('tool'));
    await room.recordPresses();
    await room.swipe(tb.cx, tb.cy, -8, -70, 120, { steps: 3 });
    await room.advance(0.3);
    check('tool: flick ≡ up → 視点 without opening the fan', (await room.presses()).includes('camera'));
    await room.swipe(tb.cx, tb.cy, -70, -10, 120, { steps: 3 });
    await room.advance(0.1);
    u = await ui();
    check('tool: flick ≡ left → アイテム (this test: 未対応 toast)', /未対応/.test(u._toast), u._toast);
    await settle(0.3);
    const help = await room.help();
    check('tool: ？ lists the controls and the slots now', help.length >= 8 && help.some((l) => /今：主＝/.test(String(l))), help);
    // ≡ しゃがむ
    await fanTap('crouch');
    await room.advance(0.4);
    let s = await S();
    check('tool: しゃがむ crouches', s.crouching, s);
    await fanTap('crouch');
    await room.advance(0.4);
    // ≡ エモート: the game's emote wheel opens (the skin hides under a menu), then closes
    await fanTap('emote');
    await room.page.waitForTimeout(300);
    await room.advance(0.2);
    const em = await wheelOpen();
    check('tool: エモート opens the game emote wheel', em);
    await shot('tool_emote');
    if (em) {
      await room.tap(30, H - 40);
      await room.advance(0.4);
    }
  });

  // ------------------------------------------------------------------ switching UI mid-drive
  await part('switch', async () => {
    console.log('# switch');
    await room.reset();
    await room.goto('car');
    await rideTo('car', 'car');
    await tapId('ride');
    await room.advance(2.5);
    await settle(0.3);
    const tb = await room.box(room.skinEl('throttle'));
    await room.touch.start(80, tb.cx, tb.cy);
    await room.stick(-40, 0);
    await room.advance(1.5);
    await room.setSkin('now');
    const fed = await room.fed();
    const s = await S();
    check('switch: mid-drive (two thumbs down) → 今: nothing held, still driving', fed.held.length === 0 && fed.skinHeld.length === 0 && Object.keys(fed.skinAxes).length === 0 && s.inVehicle, fed);
    await room.touch.end(80);
    await room.release(1);
    await room.setSkin('B');
    await room.advance(0.4);
    await settle(0.2);
    const u = await ui();
    check('switch: back to B in the car — the arc shows the car controls again', u.throttle && u.brake && u.ride, Object.keys(u));
    await pressFor('brake', 2.5);
  });

  check('geometry ' + tag + ': at all ' + geom.shots + ' screenshots every control ≥ 44 px, none overlap, all inside', geom.shots > 0 && geom.bad.length === 0, geom.bad.slice(0, 6));
  const errs = (await room.errors()).slice(errorsBefore);
  check('no game / console errors', errs.length === 0, errs.slice(0, 5));
  const failed = checks.filter((c) => !c.ok);
  return { size: tag, total: checks.length, passed: checks.length - failed.length, failed: failed.map((c) => c.name + ' ' + JSON.stringify(c.detail)), shots };
}
