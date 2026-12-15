// MUGEN CITY — UI test room: full flows for skin A「おまかせボタン」 with real touch (CDP) and the
// real game state. Every situation the concept covers: on foot, near a car, driving (moving and
// stopped, drift, radio, bail), bicycle, boat, swimming and diving, pistol and rifle (clip full and
// not, firing, reload by S2 and the quiet reload, the weapon ring), fists and bat, the shop, the heli
// (auto rudder, bail, parachute, flare), the jetpack, night with the flashlight, the action ring,
// switching UI mid-drive / mid-aim, and the 360 × 640 layout.
//
//   node tools/uitest/run.mjs tools/uitest/t_A.mjs --out <room.html> --no-build --shots <dir>
//   node tools/uitest/run.mjs tools/uitest/t_A.mjs --out <room.html> --no-build --size 360x640 --shots <dir>
//   T_A=car,gun node tools/uitest/run.mjs …      only these sections (foot car bicycle gun fight shop
//                                                water heli jetpack night switch layout)
//
// Screenshots: A_<size>_<nn>_<what>.png in the shots dir. Returns {checks, passed, failed, shots}.

const ALL = ['foot', 'car', 'bicycle', 'gun', 'fight', 'shop', 'water', 'heli', 'jetpack', 'night', 'crime', 'switch', 'layout'];

export default async function (room) {
  const page = room.page;
  const vp = page.viewportSize();
  const tagSize = vp.width + 'x' + vp.height;
  const only = (process.env.T_A || '').split(',').filter(Boolean);
  const want = (k) => (only.length ? only.includes(k) : k !== 'layout' || vp.width < 390);
  const results = [];
  const shots = [];
  let shotN = 0;
  const check = (name, ok, info) => {
    results.push({ name, ok: !!ok, info: ok ? undefined : info });
    console.log((ok ? '  ok   ' : '  FAIL ') + name + (ok ? '' : '  ' + JSON.stringify(info).slice(0, 400)));
  };
  const shot = async (what) => {
    shotN++;
    const p = await room.shot('A_' + tagSize + '_' + String(shotN).padStart(2, '0') + '_' + what);
    shots.push(p);
    return p;
  };
  const wait = room.wait;
  const el = (id) => room.skinEl(id);

  /** what skin A shows now (DOM) */
  const ui = () =>
    page.evaluate(() => {
      const vis = (n) => {
        if (!n) return false;
        const r = n.getBoundingClientRect();
        if (!r.width || !r.height) return false;
        if (n.checkVisibility && !n.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
        return true;
      };
      const q = (id) => document.querySelector('.ut-skin-A [data-ut="' + id + '"]');
      const btn = (id) => {
        const n = q(id);
        if (!vis(n) || n.classList.contains('a-out')) return null;
        const bd = n.querySelector('.bd');
        return { label: n.getAttribute('aria-label'), cls: n.className, badge: bd ? bd.textContent : '' };
      };
      const txt = (id) => {
        const n = q(id);
        return vis(n) ? n.textContent : null;
      };
      const rim = q('rim');
      const ring = Array.from(document.querySelectorAll('.ut-skin-A [data-ut^="ring-"]'))
        .filter(vis)
        .map((n) => n.getAttribute('aria-label'));
      const t = document.querySelector('.ut-skin-A .ut-toast');
      const dash = document.querySelector('.ut-skin-A .a-dash');
      return {
        sb: btn('sb'),
        s1: btn('s1'),
        s2: btn('s2'),
        tag: txt('tag'),
        up: txt('tick-up'),
        dn: txt('tick-dn'),
        rim: vis(rim) ? +getComputedStyle(rim).getPropertyValue('--p') : null,
        ring,
        toast: t && !t.classList.contains('hide') ? t.textContent : null,
        dash: !!(dash && dash.classList.contains('on')),
      };
    });
  /** the real game state (read-only) */
  const snap = () =>
    room.evalG((G) => {
      const s = G.uitest.state();
      const p = G.player;
      const V = s.vehicle;
      return {
        context: s.context,
        pstate: s.player.state,
        crouching: s.player.crouching,
        sprinting: s.player.sprinting,
        aiming: s.player.aiming,
        swimming: s.player.swimming,
        diving: s.player.diving,
        oxygen: +s.player.oxygen.toFixed(3),
        speed: +s.player.speed.toFixed(2),
        health: s.player.health,
        grounded: s.player.grounded,
        weapon: { id: s.weapon.id, clip: s.weapon.clip, mag: s.weapon.mag, reserve: s.weapon.reserve, owned: s.weapon.owned.slice() },
        vehicle: V ? { cls: V.cls, ctx: V.ctx, kmh: V.kmh, speed: +V.speed.toFixed(2), altitude: +V.altitude.toFixed(1), airborne: V.airborne, lights: V.lights, lightsMode: V.lightsMode, yaw: +(V.entity.yaw || 0).toFixed(3) } : null,
        gadget: { id: s.gadget.id, active: s.gadget.active, fuel: +s.gadget.fuel.toFixed(3) },
        money: s.money,
        night: s.night,
        jumpLabel: s.labels.jump && s.labels.jump.visible !== false ? s.labels.jump.label : '',
        sinceAttack: s.combat.sinceAttack,
        pos: { x: +p.pos.x.toFixed(2), y: +p.pos.y.toFixed(2), z: +p.pos.z.toFixed(2) },
        menu: s.menu,
        panel: G.ui ? G.ui.panelOpen || null : null,
      };
    });
  const sbBox = () => room.box(el('sb'));
  /** advance in small steps until pred(ui, snap) (max sec) */
  const until = async (pred, max = 4, step = 0.1) => {
    let u = null;
    let s = null;
    for (let t = 0; t <= max; t += step) {
      u = await ui();
      s = await snap();
      if (pred(u, s)) return { u, s, ok: true };
      await room.advance(step);
    }
    return { u, s, ok: false };
  };
  // (a press within 180 ms of a verb change is guarded by the skin: tests leave that gap)
  const tapSB = async () => {
    await wait(190);
    const b = await sbBox();
    await room.tap(b.cx, b.cy, { id: 82 });
    await room.advance(0.3);
  };
  const tapId = async (id) => {
    const b = await room.box(el(id));
    if (!b) throw new Error('not shown: ' + id);
    await room.tap(b.cx, b.cy, { id: 83 });
    await room.advance(0.3);
  };
  /** finger down on SB and kept (the commit window passes in real time) */
  const pressSB = async (id = 81) => {
    await wait(190);
    const b = await sbBox();
    await room.touch.start(id, b.cx, b.cy);
    await wait(130);
    await room.advance(0.05);
    return b;
  };
  /** the action ring: long press on the bare right half (real time) */
  const openRing = async (x, y, id = 91) => {
    await room.touch.start(id, x, y);
    await wait(720);
    await room.advance(0.05);
  };
  const ringItem = (label) =>
    page.evaluate((l) => {
      for (const n of document.querySelectorAll('.ut-skin-A [data-ut^="ring-"]')) {
        if (n.getAttribute('aria-label') !== l) continue;
        const r = n.getBoundingClientRect();
        if (r.width) return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
      }
      return null;
    }, label);
  /** the opener finger slides onto an item (dwell ms) and lifts */
  const ringPick = async (id, label, dwell = 80) => {
    const it = await ringItem(label);
    if (!it) return false;
    await mv(id, it.cx - 10, it.cy - 10);
    await mv(id, it.cx, it.cy);
    await wait(dwell);
    await room.touch.end(id);
    await room.advance(0.3);
    return true;
  };
  /** the weapon ring (SB flick ←, slide onto the item, lift) → that weapon in hand */
  const ringWeapon = async (label, id) => {
    const bb = await sbBox();
    await room.touch.start(85, bb.cx, bb.cy);
    for (let i = 1; i <= 4; i++) {
      await wait(20);
      await mv(85, bb.cx - i * 14, bb.cy);
    }
    await room.advance(0.05);
    const ok = await ringPick(85, label);
    const r = await until((u, s) => s.weapon.id === id, 1.5);
    return ok && r.ok;
  };
  /** reset the room (the room keeps weapons picked up) and, unless armed, bare hands again */
  const fresh = async (armed) => {
    await room.touch.endAll();
    await room.evalG((G) => G.uitest.reset());
    await room.advance(0.6);
    if ((await room.evalG((G) => G.uitest.skin)) !== 'A') await room.setSkin('A');
    await room.advance(0.2);
    if (!armed && (await snap()).weapon.id !== 'fist') {
      await room.advance(0.4);
      await ringWeapon('素手', 'fist');
      await room.advance(0.3);
    }
  };
  const fed = () => room.fed();
  /** the left thumb (room.stick) — then a moment of real time so the browser delivers the move */
  const stick = async (dx, dy, o) => {
    await room.stick(dx, dy, o);
    await wait(40);
  };
  /** a finger moves (and the browser gets to deliver it before the next simulated frame) */
  const mv = async (id, x, y) => {
    await room.touch.move(id, x, y);
    await wait(30);
  };
  const W2 = vp.width / 2;
  const RX = Math.round(vp.width * 0.72); // a bare spot on the right half (above the buttons)
  const RY = Math.round(vp.height * 0.42);

  await room.recordPresses();

  // =============================================================================================
  if (want('foot')) {
    console.log('-- foot');
    await room.reset();
    const cur = await room.setSkin('A');
    check('foot: switched to A through the top bar', cur === 'A', cur);
    let u = await ui();
    let s = await snap();
    check('foot: SB = ジャンプ (dim), no sub buttons, no tag', u.sb && u.sb.label === 'ジャンプ' && /\bdim\b/.test(u.sb.cls) && !u.s1 && !u.s2 && !u.tag, u);
    await shot('foot');
    const help = await room.help();
    check('foot: ？ explains the controls for the situation', help.length >= 5 && help.some((l) => /おまかせ/.test(l)), help);
    await room.presses();
    await tapSB();
    let pr = await room.presses();
    check('foot: SB tap → jump reaches G.input', pr.includes('jump'), pr);
    await room.advance(0.8);
    // flick ↓ = crouch, again = stand up
    let b = await sbBox();
    await room.swipe(b.cx, b.cy, 0, 56, 100, { id: 84, steps: 4 });
    await room.advance(0.4);
    s = await snap();
    pr = await room.presses();
    check('foot: SB flick ↓ → crouch (player crouches)', s.crouching && pr.includes('crouch') && !pr.includes('jump'), { s: s.crouching, pr });
    await room.swipe(b.cx, b.cy, 0, 56, 100, { id: 84, steps: 4 });
    await room.advance(0.4);
    s = await snap();
    check('foot: SB flick ↓ again → stands up', !s.crouching, s.crouching);
    // flick ↑ = jump
    await room.presses();
    await room.swipe(b.cx, b.cy, 0, -56, 100, { id: 84, steps: 4 });
    await room.advance(0.3);
    pr = await room.presses();
    check('foot: SB flick ↑ → jump', pr.includes('jump'), pr);
    await room.advance(0.8);
    // flick ← with bare hands only: no weapon ring, a short note
    await room.swipe(b.cx, b.cy, -60, 0, 100, { id: 84, steps: 4 });
    await room.advance(0.1);
    u = await ui();
    check('foot: SB flick ← with no weapons → 武器なし, no ring', u.ring.length === 0 && u.toast === '武器なし', u);
    // one finger: the invisible stick walks; keep pushing → dash
    const p0 = await snap();
    await stick(0, -50);
    await room.advance(0.6);
    s = await snap();
    check('foot: one thumb on the invisible stick walks', s.speed > 1 && !s.sprinting, s);
    await stick(0, -90);
    await room.advance(0.8);
    s = await snap();
    u = await ui();
    let f = await fed();
    const dd = await room.evalG((G) => {
      const c = G.uitest.skins.ctx;
      const D = c.data;
      const st = c.stick;
      return { st: { a: st.active, x: +st.x.toFixed(2), y: +st.y.toFixed(2), raw: +st.raw.toFixed(2) }, dragT: D.dragT, fullT: D.fullT, sprint: D.sprint, pst: G.uitest.state().player.state, rdt: G.time.realDt, gdt: G.time.dt, scale: G.time.scale, walking: D.walking, still: D.stillT };
    });
    check('foot: keep pushing past the edge → dash (sprint held, speed lines)', s.sprinting && f.skinHeld.includes('sprint') && u.dash, { sp: s.sprinting, held: f.skinHeld, dash: u.dash, dd });
    await shot('foot_dash');
    // two thumbs: stick + SB at once
    await room.presses();
    b = await sbBox();
    await room.tap(b.cx, b.cy, { id: 82 });
    await room.advance(0.3);
    pr = await room.presses();
    s = await snap();
    check('foot: two thumbs — dashing and SB jump at the same time', pr.includes('jump') && s.speed > 3, { pr, speed: s.speed });
    await room.release(1);
    await room.advance(0.6);
    f = await fed();
    check('foot: thumbs up → nothing held, not moving', f.skinHeld.length === 0 && f.move.x === 0 && f.move.y === 0, f);
    const moved = Math.hypot(s.pos.x - p0.pos.x, s.pos.z - p0.pos.z);
    check('foot: walked a real distance', moved > 3, moved);
    // the action ring: tap yourself
    const me = await room.evalG((G) => {
      const v = G.player.pos.clone();
      v.y += 1;
      v.project(G.camera);
      return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight };
    });
    await room.tap(me.x, me.y, { id: 93 });
    await room.advance(0.1);
    u = await ui();
    check('foot: tap yourself → the action ring (8 slots)', u.ring.length >= 7 && u.ring.includes('エモート') && u.ring.includes('しゃがむ') && u.ring.includes('電話'), u.ring);
    await shot('foot_ring');
    await room.tap(me.x, me.y, { id: 93 });
    await room.advance(0.2);
    // ring item that is not in the game yet → 未対応
    await openRing(RX, RY);
    u = await ui();
    check('foot: long press on the bare right half → action ring', u.ring.includes('アイテム'), u.ring);
    await ringPick(91, 'アイテム');
    u = await ui();
    check('foot: 「アイテム」 → このテストでは未対応 toast, ring closed', u.toast === 'このテストでは未対応' && u.ring.length === 0, u);
    await room.presses();
    await openRing(RX, RY);
    await ringPick(91, '視点');
    pr = await room.presses();
    check('foot: ring 「視点」 → camera reaches G.input', pr.includes('camera'), pr);
    // a short tap on the right half is not the ring
    await room.tap(RX, RY, { id: 94 });
    await room.advance(0.1);
    u = await ui();
    check('foot: a short tap on the right does not open the ring', u.ring.length === 0, u.ring);
    // pinch = view
    await room.presses();
    await room.touch.start(61, RX - 30, RY);
    await room.touch.start(62, RX + 30, RY + 40);
    for (let i = 1; i <= 6; i++) {
      await mv(61, RX - 30 - i * 10, RY - i * 6);
      await mv(62, RX + 30 + i * 6, RY + 40 + i * 12);
    }
    await room.touch.end(61);
    await room.touch.end(62);
    await room.advance(0.2);
    pr = await room.presses();
    check('foot: two-finger pinch → view switch (camera)', pr.includes('camera'), pr);
  }

  // =============================================================================================
  if (want('car')) {
    console.log('-- car');
    await fresh();
    await room.goto('car');
    const w = await room.walkTo('car', { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    let r = await until((u) => u.sb && u.sb.label === '乗る', 1.5);
    check('car: near the car SB = 乗る (cyan) with a tag naming the car', r.ok && /cyan/.test(r.u.sb.cls) && r.u.tag && /乗る/.test(r.u.tag) && /ルミエ|：/.test(r.u.tag), { w, u: r.u });
    await shot('car_near');
    await wait(220);
    await tapSB();
    r = await until((u, s) => s.context === 'car', 3);
    check('car: SB 乗る → in the car (real context car)', r.ok, r.s.context);
    r = await until((u) => u.sb && u.sb.label === 'アクセル' && u.s1 && u.s1.label === '降りる', 1.5);
    check('car: stopped: SB = アクセル, S1 = 降りる, ↓ドリフト hint', r.ok && r.u.dn === '↓ ドリフト', r.u);
    await shot('car_in_stopped');
    // two thumbs: SB throttle + stick steering
    const yaw0 = (await snap()).vehicle.yaw;
    await pressSB(81);
    await stick(-45, 0);
    await room.advance(2.5);
    let s = await snap();
    let u = await ui();
    let f = await fed();
    check('car: two thumbs — SB gas + stick steer: moving and turning', s.vehicle.kmh > 20 && Math.abs(s.vehicle.yaw - yaw0) > 0.15 && f.skinAxes.throttle === 1, { kmh: s.vehicle.kmh, dyaw: s.vehicle.yaw - yaw0, axes: f.skinAxes });
    check('car: moving: S1 降りる hidden', !u.s1, u.s1);
    await shot('car_driving');
    // lever: slide ↓ = handbrake (drift), back = gas only
    const b = await sbBox();
    await mv(81, b.cx, b.cy + 22);
    await mv(81, b.cx, b.cy + 42);
    await room.advance(0.2);
    f = await fed();
    check('car: slide ↓ on SB → handbrake (drift) held with the gas', f.held.includes('handbrake') && f.skinAxes.throttle === 1, f);
    await mv(81, b.cx, b.cy);
    await room.advance(0.2);
    f = await fed();
    check('car: slide back → handbrake let go', !f.held.includes('handbrake'), f.held);
    await mv(81, b.cx, b.cy - 42);
    await room.advance(0.2);
    f = await fed();
    u = await ui();
    // the room's sedan has no nitro (car.js boosts only with nitro): ↑ is not offered and does nothing
    check('car: no nitro on this car: no ↑ hint and slide ↑ holds nothing', !f.held.includes('sprint') && !u.up, { held: f.held, up: u.up });
    await room.touch.end(81);
    await room.release(1);
    await room.advance(0.2);
    f = await fed();
    check('car: SB up → gas and nitro off', !f.skinAxes.throttle && !f.held.includes('sprint'), f);
    // brake with the stick, S1 降りる comes back
    await stick(0, 70);
    r = await until((u2, s2) => s2.vehicle && s2.vehicle.speed < 1, 8, 0.2);
    await room.release(1);
    r = await until((u2) => u2.s1 && u2.s1.label === '降りる', 1.5);
    check('car: stick pulled back brakes; slow → S1 降りる appears', r.ok, { s1: r.u.s1, v: r.s.vehicle });
    await shot('car_stopped');
    // radio: a quick ← flick on SB
    await room.presses();
    await room.swipe(b.cx, b.cy, -64, 0, 100, { id: 84, steps: 4 });
    await room.advance(0.3);
    let pr = await room.presses();
    u = await ui();
    check('car: SB flick ← → radio (next station), no gas', pr.includes('radio') && u.toast && /ラジオ/.test(u.toast), { pr, toast: u.toast });
    // the ring while driving: lights
    const l0 = (await snap()).vehicle.lightsMode;
    await openRing(RX, RY);
    u = await ui();
    check('car: ring while driving has ラジオ ホーン ライト 視点 降りる 武器 電話', ['ラジオ', 'ホーン', 'ライト', '視点', '降りる', '武器', '電話'].every((k) => u.ring.includes(k)), u.ring);
    await shot('car_ring');
    await ringPick(91, 'ライト');
    s = await snap();
    check('car: ring 「ライト」 → headlights switched (real vehicle)', s.vehicle.lightsMode !== l0, { before: l0, after: s.vehicle.lightsMode });
    // out with S1
    await tapId('s1');
    r = await until((u2, s2) => s2.context === 'foot', 3);
    check('car: S1 降りる → on foot', r.ok, r.s.context);
    // bail: back in, fast, ring → 飛び降りる (hold)
    await room.walkTo('car', { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    await until((u2) => u2.sb && u2.sb.label === '乗る', 1.5);
    await wait(220);
    await tapSB();
    await until((u2, s2) => s2.context === 'car' && u2.sb && u2.sb.label === 'アクセル', 3);
    await pressSB(81);
    r = await until((u2, s2) => s2.vehicle && s2.vehicle.speed > 9, 6, 0.25);
    await openRing(RX, RY);
    u = await ui();
    check('car: fast → ring offers 飛び降りる', u.ring.includes('飛び降りる'), u.ring);
    // a quick pick of a hold item does not bail
    await ringPick(91, '飛び降りる', 60);
    s = await snap();
    u = await ui();
    check('car: 飛び降りる needs a hold (quick slide-off → still driving)', s.context === 'car' && /長押し/.test(u.toast || ''), { ctx: s.context, toast: u.toast });
    await room.touch.end(91);
    await wait(60);
    const ring2 = await ui();
    if (ring2.ring.length) {
      // the ring stayed open for a tap: close it
      await room.tap(8 + 30, vp.height * 0.3, { id: 95 });
    }
    await openRing(RX, RY);
    const sp0 = (await snap()).vehicle.speed;
    await ringPick(91, '飛び降りる', 520);
    r = await until((u2, s2) => s2.context === 'foot', 3);
    check('car: hold 飛び降りる → bailed out of the moving car', r.ok && sp0 > 7, { ctx: r.s.context, speed: sp0, state: r.s.pstate });
    await room.touch.end(81);
    await room.advance(1.5);
    await shot('car_bail');
    f = await fed();
    check('car: after the bail nothing is held', f.skinHeld.length === 0 && !f.skinAxes.throttle, f);
  }

  // =============================================================================================
  if (want('bicycle')) {
    console.log('-- bicycle');
    await fresh();
    await room.goto('car');
    await room.walkTo('bicycle', { stop: 1.6, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    let r = await until((u) => u.sb && u.sb.label === '乗る', 1.5);
    check('bicycle: SB = 乗る near the bicycle', r.ok, r.u);
    await wait(220);
    await tapSB();
    r = await until((u, s) => s.context === 'bike' && u.sb && u.sb.label === 'こぐ', 3);
    check('bicycle: on the bicycle: SB = こぐ, ↓ブレーキ', r.ok && r.u.dn === '↓ ブレーキ', { ctx: r.s.context, u: r.u });
    await pressSB(81);
    await stick(30, 0);
    await room.advance(2.5);
    let s = await snap();
    check('bicycle: two thumbs — こぐ + steer → riding', s.vehicle && s.vehicle.kmh > 8, s.vehicle);
    await shot('bicycle');
    const b = await sbBox();
    await mv(81, b.cx, b.cy + 42);
    await room.advance(0.2);
    const f = await fed();
    check('bicycle: slide ↓ → brake instead of pedalling', f.skinAxes.brake === 1 && !f.skinAxes.throttle, f.skinAxes);
    await room.touch.end(81);
    await room.release(1);
    r = await until((u2, s2) => u2.s1 && u2.s1.label === '降りる', 8, 0.25);
    check('bicycle: slow → S1 降りる', r.ok, r.u.s1);
    await tapId('s1');
    r = await until((u2, s2) => s2.context === 'foot', 3);
    check('bicycle: S1 → off the bicycle', r.ok, r.s.context);
  }

  // =============================================================================================
  if (want('gun')) {
    console.log('-- gun');
    await fresh();
    await room.goto('gun');
    await room.walkTo('pistol', { stop: 0.7, until: (i) => i.interact === '拾う' });
    let r = await until((u) => u.sb && u.sb.label === '拾う', 1.5);
    check('gun: SB = 拾う with the tag 「拾う：ハンドガン」', r.ok && r.u.tag && /拾う/.test(r.u.tag) && /ハンドガン/.test(r.u.tag), r.u);
    await shot('pistol_offer');
    await wait(220);
    await tapSB();
    r = await until((u, s) => s.weapon.id === 'pistol' && u.sb && u.sb.label === '撃つ', 2);
    if (!r.ok && r.s.weapon.owned.includes('pistol')) {
      // owned already (a gun picked up again only adds rounds): take it from the weapon ring
      await room.advance(0.3);
      await ringWeapon('拳銃', 'pistol');
      r = await until((u, s) => s.weapon.id === 'pistol' && u.sb && u.sb.label === '撃つ', 2);
    }
    check('gun: picked up — SB = 撃つ (coral) with the magazine badge', r.ok && /coral/.test(r.u.sb.cls) && /^\d+\/(\d+|∞)$/.test(r.u.sb.badge) && r.u.rim > 0.99, r.u);
    const mag = r.s.weapon.mag;
    await shot('pistol_full');
    await room.aimAt(await room.where('target0'), { from: [Math.round(vp.width * 0.75), Math.round(vp.height * 0.35)] });
    await room.presses();
    let s0 = await snap();
    await tapSB();
    let s = await snap();
    let pr = await room.presses();
    check('gun: SB tap → raised and one shot (clip −1, aiming)', s.weapon.clip === s0.weapon.clip - 1 && s.aiming && pr.includes('attack'), { before: s0.weapon.clip, after: s.weapon.clip, aiming: s.aiming });
    await room.advance(1.6);
    s = await snap();
    check('gun: the gun goes down again after a moment (aim let go)', !s.aiming, s.aiming);
    // hold: keeps firing (semi-auto re-presses), slide = aim
    s0 = await snap();
    const b = await pressSB(81);
    for (let i = 0; i < 6; i++) {
      await mv(81, b.cx - i * 2, b.cy);
      await wait(130);
      await room.advance(0.15);
    }
    s = await snap();
    await room.touch.end(81);
    await room.advance(0.1);
    check('gun: hold SB → keeps shooting (several rounds)', s0.weapon.clip - s.weapon.clip >= 2, { before: s0.weapon.clip, after: s.weapon.clip });
    let u = await ui();
    check('gun: clip not full → badge and rim follow the clip', u.sb.badge.startsWith(String(s.weapon.clip) + '/') && u.rim < 0.99, u);
    await shot('pistol_partial');
    // empty it below 30 % → S2 リロード
    for (let i = 0; i < 8 && (await snap()).weapon.clip / mag > 0.3; i++) {
      await tapSB();
      await room.advance(0.1);
    }
    r = await until((u2) => u2.s2 && u2.s2.label === 'リロード', 0.5);
    check('gun: clip ≤ 30 % in a fight → S2 リロード', r.ok, { u: r.u, clip: r.s.weapon.clip });
    await shot('pistol_low_reload');
    await wait(150);
    await tapId('s2');
    r = await until((u2, s2) => s2.weapon.clip === mag, 4);
    check('gun: S2 リロード → full again (real reload)', r.ok, r.s.weapon);
    // the quiet reload: under half, 1.5 s without firing
    for (let i = 0; i < 8 && (await snap()).weapon.clip / mag >= 0.5; i++) await tapSB();
    s0 = await snap();
    r = await until((u2, s2) => s2.weapon.clip === mag, 5, 0.25);
    check('gun: under half and 1.5 s quiet → reloads by itself', s0.weapon.clip < mag * 0.5 && r.ok, { from: s0.weapon.clip, to: r.s.weapon.clip });
    // rifle: an offer with a gun in hand goes to S1, SB stays the gun
    await room.walkTo('rifle', { stop: 0.7, until: (i) => i.interact === '拾う' });
    r = await until((u2) => u2.s1 && u2.s1.label === '拾う', 1.5);
    check('gun: armed near the rifle → SB stays 撃つ, S1 = 拾う (cyan)', r.ok && r.u.sb.label === '撃つ' && /cyan/.test(r.u.s1.cls), r.u);
    await shot('armed_offer_s1');
    await wait(150);
    await tapId('s1');
    r = await until((u2, s2) => s2.weapon.owned.includes('rifle'), 2);
    check('gun: S1 拾う → the rifle is ours', r.ok, r.s.weapon);
    // weapon ring: flick ← and slide onto the weapon
    const want2 = r.s.weapon.id === 'rifle' ? '拳銃' : 'ライフル';
    const wantId = want2 === '拳銃' ? 'pistol' : 'rifle';
    const bb = await sbBox();
    await room.touch.start(85, bb.cx, bb.cy);
    for (let i = 1; i <= 4; i++) {
      await wait(25);
      await mv(85, bb.cx - i * 14, bb.cy);
    }
    await room.advance(0.05);
    u = await ui();
    check('gun: SB flick ← → weapon ring with the weapons owned', u.ring.includes('拳銃') && u.ring.includes('ライフル') && u.ring.includes('素手'), u.ring);
    await shot('weapon_ring');
    await ringPick(85, want2);
    r = await until((u2, s2) => s2.weapon.id === wantId, 1.5);
    check('gun: slide onto 「' + want2 + '」 and lift → it is in hand (real next/prev presses)', r.ok, r.s.weapon.id);
    if (r.s.weapon.id !== 'rifle') {
      await room.touch.start(85, bb.cx, bb.cy);
      for (let i = 1; i <= 4; i++) {
        await wait(25);
        await mv(85, bb.cx - i * 14, bb.cy);
      }
      await room.advance(0.05);
      await ringPick(85, 'ライフル');
      await until((u2, s2) => s2.weapon.id === 'rifle', 1.5);
    }
    r = await until((u2, s2) => s2.weapon.id === 'rifle' && u2.sb && u2.sb.label === '撃つ' && u2.sb.badge.startsWith(s2.weapon.clip + '/'), 1);
    const rmag = r.s.weapon.mag;
    check('gun: rifle in hand, clip full, SB shows the rifle\'s magazine', r.ok && r.s.weapon.clip === rmag && r.u.sb.badge.startsWith(rmag + '/'), { w: r.s.weapon, badge: r.u.sb.badge });
    await shot('rifle_full');
    s0 = await snap();
    await pressSB(81);
    await room.advance(0.8);
    s = await snap();
    await room.touch.end(81);
    await room.advance(0.1);
    check('gun: rifle — hold SB = automatic fire', s0.weapon.clip - s.weapon.clip >= 4, { before: s0.weapon.clip, after: s.weapon.clip });
    await shot('rifle_partial');
  }

  // =============================================================================================
  if (want('fight')) {
    console.log('-- fight');
    await fresh();
    await room.goto('fight');
    await room.walkTo('npc1', { stop: 1.25 });
    await room.face('npc1');
    let r = await until((u) => u.s1 && u.s1.label === '殴る', 1.5);
    check('fight: bare hands facing a person → S1 = 殴る (coral)', r.ok && /coral/.test(r.u.s1.cls), { u: r.u });
    check('fight: standing still → SB = 話す (low-priority offer)', r.u.sb && r.u.sb.label === '話す', r.u.sb);
    await shot('fists_npc');
    await room.presses();
    await wait(150);
    await tapId('s1');
    let pr = await room.presses();
    r = await until((u) => u.sb && u.sb.label === '殴る', 1);
    check('fight: S1 殴る → punch reaches the game, fight mode: SB = 殴る, stance raised', pr.includes('attack') && r.ok && r.s.aiming, { pr, u: r.u.sb, aiming: r.s.aiming });
    await shot('fists_fight');
    const b = await pressSB(81);
    await wait(500);
    await room.advance(0.3);
    let u = await ui();
    await room.touch.end(81);
    await room.advance(0.3);
    pr = await room.presses();
    check('fight: hold SB → charged blow (attack held, ring fills)', pr.includes('attack') && /\bring\b/.test(u.sb.cls), { pr, cls: u.sb.cls });
    r = await until((u2) => u2.sb && u2.sb.label !== '殴る', 10, 0.5);
    check('fight: fight mode ends by itself (SB back to the place)', r.ok, r.u.sb);
    await room.walkTo('bat', { stop: 0.6, until: (i) => i.interact === '拾う' });
    r = await until((u2) => u2.sb && u2.sb.label === '拾う', 1.5);
    check('fight: SB = 拾う at the bat', r.ok && /金属バット/.test(r.u.tag || ''), r.u);
    await wait(150);
    await tapSB();
    r = await until((u2, s) => s.weapon.id === 'bat' && u2.sb && u2.sb.label === '振る', 1.5);
    check('fight: bat in hand → SB = 振る (coral)', r.ok && /coral/.test(r.u.sb.cls), r.u.sb);
    await room.walkTo('npc1', { stop: 1.3 });
    await room.face('npc1');
    await room.advance(0.2);
    await shot('bat');
    await room.presses();
    await tapSB();
    pr = await room.presses();
    check('fight: SB 振る → swing reaches the game', pr.includes('attack'), pr);
    void b;
  }

  // =============================================================================================
  if (want('shop')) {
    console.log('-- shop');
    await fresh();
    await room.goto('shop');
    await room.walkTo('vending', { stop: 1.2, until: (i) => !!i.interact });
    const r = await until((u) => u.sb && u.sb.label === '買う', 1.5);
    check('shop: SB = 買う with the price in the tag', r.ok && /¥/.test(r.u.tag || '') && /自動販売機/.test(r.u.tag || ''), r.u);
    await shot('shop');
    const m0 = (await snap()).money;
    await wait(220);
    await tapSB();
    await room.advance(1.2);
    const s = await snap();
    check('shop: SB 買う → money spent (real economy)', s.money < m0, { before: m0, after: s.money, panel: s.panel });
    if (s.panel) await room.evalG((G) => G.ui.closePanel && G.ui.closePanel());
  }

  // =============================================================================================
  if (want('water')) {
    console.log('-- water');
    await fresh();
    await room.goto('water');
    await room.walkTo('boat', { stop: 3, max: 90, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    let r = await until((u, s) => u.sb && u.sb.label === '乗る', 1.5);
    check('water: swimming next to the boat → SB = 乗る', r.ok && r.s.swimming, { u: r.u.sb, swim: r.s.swimming });
    await shot('swim_boat_offer');
    await wait(220);
    await tapSB();
    r = await until((u, s) => s.context === 'boat' && u.sb && u.sb.label === 'アクセル', 3);
    check('water: in the boat, SB = アクセル', r.ok, r.s.context);
    await pressSB(81);
    await stick(-30, 0);
    await room.advance(2.5);
    let s = await snap();
    check('water: two thumbs — boat moving', s.vehicle && s.vehicle.kmh > 10, s.vehicle);
    await shot('boat_moving');
    await room.touch.end(81);
    await room.release(1);
    await stick(0, 70);
    r = await until((u2) => u2.s1 && u2.s1.label === '降りる', 10, 0.25);
    await room.release(1);
    check('water: boat slow → S1 降りる', r.ok, r.u.s1);
    await shot('boat_stopped');
    await tapId('s1');
    r = await until((u2, s2) => s2.context === 'foot', 4);
    check('water: S1 降りる → out of the boat', r.ok, r.s.context);
    // swim away from the boat
    const bp = await room.where('boat');
    const pp = (await snap()).pos;
    const ax = pp.x - bp.x;
    const az = pp.z - bp.z;
    const al = Math.hypot(ax, az) || 1;
    await room.walkTo({ x: bp.x + (ax / al) * 10, z: bp.z + (az / al) * 10 }, { stop: 1.5, max: 40 });
    r = await until((u2) => u2.sb && u2.sb.label === '潜る', 2);
    check('water: swimming, nothing near → SB = 潜る', r.ok && !r.s.diving, r.u.sb);
    await shot('swim');
    // hold 潜る: dive and keep going down
    const ys = r.s.pos.y;
    await wait(220);
    await pressSB(81);
    await room.advance(1.5);
    s = await snap();
    check('water: hold SB 潜る → real dive, going down', s.diving && s.pos.y < ys - 1, { diving: s.diving, ys, y: s.pos.y });
    await room.touch.end(81);
    await room.advance(0.1);
    r = await until((u2) => u2.sb && u2.sb.label === '潜る' && u2.up === '↑ 浮上' && u2.rim !== null, 1);
    check('water: under water SB = 潜る lever (↑浮上) with the breath rim following the real oxygen', r.ok && r.s.oxygen < 1 && Math.abs(r.u.rim - r.s.oxygen) < 0.1, { u: r.u, oxy: r.s.oxygen });
    await shot('dive');
    const yA = r.s.pos.y;
    const b = await pressSB(81);
    await room.advance(0.8);
    s = await snap();
    check('water: press again under water → down', s.diving && s.pos.y < yA - 0.3, { yA, y: s.pos.y });
    const y1 = s.pos.y;
    await mv(81, b.cx, b.cy - 22);
    await mv(81, b.cx, b.cy - 40);
    await room.advance(1.2);
    s = await snap();
    check('water: slide ↑ → comes up (浮上)', s.pos.y > y1 + 0.3, { y1, y: s.pos.y });
    await room.touch.end(81);
    r = await until((u2, s2) => !s2.diving, 10, 0.25);
    check('water: back at the surface (not diving)', r.ok, { diving: r.s.diving, y: r.s.pos.y });
  }

  // =============================================================================================
  if (want('heli')) {
    console.log('-- heli');
    await fresh();
    await room.goto('heli');
    await room.walkTo('heli', { stop: 3, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    let r = await until((u) => u.sb && u.sb.label === '乗る', 1.5);
    check('heli: SB = 乗る', r.ok && /はやぶさ|：/.test(r.u.tag || ''), r.u);
    await wait(220);
    await tapSB();
    r = await until((u, s) => s.context === 'heli' && u.sb && u.sb.label === '高度', 4);
    check('heli: in the heli, SB = 高度 lever (↑上昇 ↓下降), S1 = 降りる on the ground', r.ok && r.u.s1 && r.u.s1.label === '降りる' && r.u.dn === '↓ 下降', r.u);
    await shot('heli_ground');
    await pressSB(81);
    r = await until((u, s) => s.vehicle && s.vehicle.altitude > 22, 10, 0.5);
    let s = r.s;
    let u = await ui();
    check('heli: hold SB → climbs (real altitude)', r.ok, s.vehicle);
    check('heli: airborne → S1 = マグネット (the heli special), no 降りる', u.s1 && u.s1.label === 'マグネット', u.s1);
    await room.touch.end(81);
    await room.advance(0.5);
    // auto rudder: turn the camera, the nose follows
    const camB = () =>
      room.evalG((G) => {
        const m = G.camera.matrixWorld.elements;
        return Math.atan2(-m[8], -m[10]);
      });
    const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    const yaw0 = (await snap()).vehicle.yaw;
    const c0 = await camB();
    for (let i = 0; i < 2; i++) await room.drag(96, RX - 70, RY, 140, 0, { steps: 8 });
    await room.advance(0.1);
    const dc = wrap((await camB()) - c0);
    await room.advance(4);
    s = await snap();
    const dyaw = wrap(s.vehicle.yaw - yaw0);
    const nose = await room.evalG((G) => {
      const v = G.player.vehicle;
      const q = v.pos.clone();
      q.x += Math.sin(v.yaw) * 40;
      q.z += Math.cos(v.yaw) * 40;
      q.project(G.camera);
      return { x: ((q.x + 1) / 2) * innerWidth, behind: q.z > 1 };
    });
    check('heli: camera turned → the heli turns the same way and its nose ends in the middle (auto rudder)', Math.abs(dc) > 0.2 && Math.sign(dyaw) === Math.sign(dc) && Math.abs(dyaw) > 0.2 && !nose.behind && Math.abs(nose.x - W2) < vp.width * 0.12, { dc, dyaw, nose });
    await shot('heli_air');
    // manual rudder from the ring: S1 / S2 become 左旋回 / 右旋回 (the real yaw axis)
    await openRing(RX, RY);
    await ringPick(91, 'ラダー手動');
    let ru = await until((u2) => u2.s1 && u2.s1.label === '左旋回' && u2.s2 && u2.s2.label === '右旋回', 1);
    check('heli: ring 「ラダー手動」 → S1 左旋回 / S2 右旋回', ru.ok, { s1: ru.u.s1, s2: ru.u.s2 });
    await shot('heli_manual_rudder');
    const yawM = ru.s.vehicle.yaw;
    const s2b = await room.box(el('s2'));
    await room.touch.start(88, s2b.cx, s2b.cy);
    await wait(40);
    await room.advance(0.1);
    let fr = await fed();
    await room.advance(1.0);
    const yawM2 = (await snap()).vehicle.yaw;
    await room.touch.end(88);
    await room.advance(0.1);
    const fr2 = await fed();
    check('heli: hold 右旋回 → yaw axis +1 and the heli turns; let go → 0', fr.skinAxes.yaw === 1 && Math.abs(wrap(yawM2 - yawM)) > 0.2 && !fr2.skinAxes.yaw, { axes: fr.skinAxes, dyaw: wrap(yawM2 - yawM), after: fr2.skinAxes });
    await openRing(RX, RY);
    await ringPick(91, 'ラダー自動');
    ru = await until((u2) => u2.s1 && u2.s1.label === 'マグネット', 1);
    check('heli: ring 「ラダー自動」 → back to auto (S1 マグネット)', ru.ok, ru.u.s1);
    // bail: ring → 脱出 (hold)
    await openRing(RX, RY);
    u = await ui();
    check('heli: ring in the air: 脱出 ラダー手動 視点 ラジオ', ['脱出', 'ラダー手動', '視点', 'ラジオ'].every((k) => u.ring.includes(k)), u.ring);
    await shot('heli_ring');
    await ringPick(91, '脱出', 520);
    r = await until((u2, s2) => s2.context === 'foot', 3);
    check('heli: hold 脱出 → out of the heli in the air', r.ok && r.s.pos.y > 15, { ctx: r.s.context, y: r.s.pos.y });
    u = await ui();
    check('heli: right after the bail SB is not 乗る (the heli just left is not offered)', !(u.sb && u.sb.label === '乗る'), u.sb);
    r = await until((u2, s2) => u2.sb && u2.sb.label === 'パラシュート' && s2.jumpLabel === 'パラシュート', 3);
    check('heli: falling → SB = パラシュート (gold, blinking)', r.ok && /a-yel/.test(r.u.sb.cls) && /a-blink/.test(r.u.sb.cls) && r.s.jumpLabel === 'パラシュート', { u: r.u.sb, jl: r.s.jumpLabel });
    await shot('bail_falling');
    await room.presses();
    await tapSB();
    r = await until((u2, s2) => s2.pstate === 'parachute' && u2.sb && u2.sb.label === 'フレア', 2);
    check('heli: SB パラシュート → parachute open (real state), SB = フレア, S1 = 切り離す', r.ok && r.u.s1 && r.u.s1.label === '切り離す', { st: r.s.pstate, u: r.u });
    await shot('parachute');
    await pressSB(81);
    await room.advance(0.3);
    let f = await fed();
    check('heli: hold フレア → stick pulled back (flare)', f.move && f.move.y === -1, f.move);
    await room.touch.end(81);
    await room.advance(0.2);
    f = await fed();
    check('heli: let go → flare off', f.move && f.move.y === 0, f.move);
    // a quick tap on 切り離す does not cut away
    await wait(150);
    await tapId('s1');
    s = await snap();
    check('heli: a tap on 切り離す does nothing (needs a hold)', s.pstate === 'parachute', s.pstate);
    r = await until((u2, s2) => s2.pstate === 'foot' && s2.grounded, 40, 0.5);
    check('heli: landed on foot, unhurt', r.ok && r.s.health > 0, { st: r.s.pstate, h: r.s.health });
    await shot('landed');
  }

  // =============================================================================================
  if (want('jetpack')) {
    console.log('-- jetpack');
    await fresh();
    await room.goto('gadget');
    await room.walkTo('stand', { stop: 1.2, until: (i) => !!i.interact });
    let r = await until((u) => u.sb && u.sb.label === '装備', 1.5);
    check('jetpack: SB = 装備 at the stand', r.ok, r.u);
    await shot('stand');
    await wait(220);
    await tapSB();
    r = await until((u, s) => s.gadget.id === 'jetpack' && u.s2, 2);
    check('jetpack: equipped → S2 = the jetpack', r.ok && /ジェット/.test(r.u.s2.label), { g: r.s.gadget, s2: r.u.s2 });
    await shot('jet_equipped');
    await wait(150);
    await tapId('s2');
    r = await until((u, s) => s.pstate === 'jetpack' && u.sb && u.sb.label === '上昇', 2);
    check('jetpack: S2 → flying: SB = 上昇 (fuel rim), S1 = ブースト, S2 = 止める', r.ok && r.u.s1 && r.u.s1.label === 'ブースト' && r.u.s2 && r.u.s2.label === '止める' && r.u.rim !== null, r.u);
    const y0 = r.s.pos.y;
    await pressSB(81);
    await room.advance(1.5);
    let s = await snap();
    check('jetpack: hold SB → rises', s.pos.y > y0 + 2, { y0, y: s.pos.y });
    await shot('jetpack');
    const b = await sbBox();
    await mv(81, b.cx, b.cy + 22);
    await mv(81, b.cx, b.cy + 40);
    const y1 = s.pos.y;
    await room.advance(0.8);
    s = await snap();
    check('jetpack: slide ↓ → descends', s.pos.y < y1 - 0.3, { y1, y: s.pos.y });
    await room.touch.end(81);
    const s1b = await room.box(el('s1'));
    await room.touch.start(86, s1b.cx, s1b.cy);
    await room.advance(0.3);
    const f = await fed();
    await room.touch.end(86);
    check('jetpack: hold S1 → boost (sprint held)', f.held.includes('sprint'), f.held);
    await room.advance(0.2);
    await tapId('s2');
    r = await until((u, s2) => s2.pstate !== 'jetpack', 2);
    check('jetpack: S2 止める → jetpack off', r.ok, r.s.pstate);
    await room.advance(3);
  }

  // =============================================================================================
  if (want('night')) {
    console.log('-- night');
    await fresh();
    const n = await room.night();
    check('night: 夜 through the top bar', n === true, n);
    // the gadget wheel from the action ring, then the flashlight
    await openRing(RX, RY);
    await ringPick(91, 'ガジェット');
    let r = await until((u, s) => s.panel === 'wheel', 2);
    check('night: ring 「ガジェット」 → the game\'s gadget wheel', r.ok, r.s.panel);
    const it = await page.evaluate(() => {
      for (const n2 of document.querySelectorAll('#ui *')) {
        if (n2.children.length || n2.textContent.trim() !== 'ライト') continue;
        const r2 = n2.getBoundingClientRect();
        if (r2.width) return { x: r2.left + r2.width / 2, y: r2.top + r2.height / 2 };
      }
      return null;
    });
    if (it) await room.tap(it.x, it.y, { id: 97 });
    await room.advance(0.4);
    r = await until((u, s) => s.gadget.id === 'flashlight' && u.s2, 2);
    check('night: flashlight chosen → S2 = ライト', r.ok && /ライト/.test(r.u.s2.label), { g: r.s.gadget, s2: r.u.s2 });
    await wait(150);
    await tapId('s2');
    r = await until((u, s) => s.gadget.active && u.s2 && /\bon\b/.test(u.s2.cls), 2);
    check('night: S2 ライト → the light is on (real gadget), S2 lit', r.ok, { g: r.s.gadget, s2: r.u.s2 });
    await shot('night_light');
    await room.goto('car');
    await room.walkTo('car', { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    await until((u) => u.sb && u.sb.label === '乗る', 1.5);
    await shot('night_car');
    await room.night();
  }

  // =============================================================================================
  if (want('crime')) {
    console.log('-- crime');
    await fresh(true);
    let s = await snap();
    if (s.weapon.id === 'fist') {
      if (!s.weapon.owned.includes('pistol')) {
        await room.goto('gun');
        await room.walkTo('pistol', { stop: 0.7, until: (i) => i.interact === '拾う' });
        await until((u) => u.sb && u.sb.label === '拾う', 1.5);
        await tapSB();
      }
      if ((await snap()).weapon.id === 'fist') await ringWeapon('拳銃', 'pistol');
    }
    await room.goto('fight');
    await room.walkTo('npc1', { stop: 1.4 });
    let r = await until((u) => u.s1 && /カツアゲ|奪う/.test(u.s1.label), 1.5);
    check('crime: armed next to a person → S1 = カツアゲ with ★ and the hold rim, tag in coral', r.ok && r.u.s1.badge === '★' && /a-holdrim/.test(r.u.s1.cls) && /★/.test(r.u.tag || ''), r.u);
    await shot('crime_offer');
    await room.presses();
    await wait(150);
    await tapId('s1');
    let pr = await room.presses();
    const u = await ui();
    check('crime: a tap does not do it (toast: 長押しで…)', !pr.includes('interact') && /長押し/.test(u.toast || ''), { pr, toast: u.toast });
    const b = await room.box(el('s1'));
    await room.touch.start(87, b.cx, b.cy);
    await wait(450);
    await room.advance(0.2);
    pr = await room.presses();
    await room.touch.end(87);
    await room.advance(0.3);
    check('crime: a 0.3 s hold does it (interact reaches the game)', pr.includes('interact'), pr);
    await room.advance(1);
    // armed at the car: 乗る on S1 (SB stays the gun); in the car S2 = 撃つ (drive-by)
    await room.evalG((G) => G.uitest.reset());
    await room.advance(0.6);
    await room.goto('car');
    await room.walkTo('car', { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    r = await until((u2) => u2.s1 && u2.s1.label === '乗る', 1.5);
    check('crime: armed at the car → SB = 撃つ, S1 = 乗る', r.ok && r.u.sb.label === '撃つ', { sb: r.u.sb, s1: r.u.s1 });
    await wait(150);
    await tapId('s1');
    r = await until((u2, s2) => s2.context === 'car' && u2.s2 && u2.s2.label === '撃つ', 3);
    check('crime: in the car with a gun → S2 = 撃つ (drive-by)', r.ok, { ctx: r.s.context, s2: r.u.s2 });
    await shot('car_driveby');
    await room.presses();
    await wait(150);
    await tapId('s2');
    pr = await room.presses();
    check('crime: S2 撃つ → attack reaches the game from the seat', pr.includes('attack'), pr);
  }

  // =============================================================================================
  if (want('switch')) {
    console.log('-- switch');
    await fresh();
    await room.goto('gun');
    await room.walkTo('pistol', { stop: 0.7, until: (i) => i.interact === '拾う' });
    await until((u) => u.sb && u.sb.label === '拾う', 1.5);
    await wait(220);
    await tapSB();
    const rp = await until((u, s) => s.weapon.id === 'pistol', 1.5);
    if (!rp.ok) {
      await room.advance(0.3);
      await ringWeapon('拳銃', 'pistol');
    }
    await room.advance(0.3);
    await pressSB(81);
    await room.advance(0.3);
    const a0 = await snap();
    await room.setSkin('now');
    await room.advance(0.3);
    const a1 = await snap();
    const f = await fed();
    await room.touch.end(81);
    check('switch: A → 今 mid-aim with SB held: aim let go, nothing held, gun kept', a0.aiming && !a1.aiming && f.held.length === 0 && a1.weapon.id === 'pistol', { a0: a0.aiming, a1: a1.aiming, held: f.held });
    await room.setSkin('A');
    await room.advance(0.3);
    const u = await ui();
    check('switch: back to A → SB = 撃つ', u.sb && u.sb.label === '撃つ', u.sb);
  }

  // =============================================================================================
  if (want('layout')) {
    console.log('-- layout ' + tagSize);
    const overlap = async (what) => {
      const o = await page.evaluate(() => {
        const vis = (n) => {
          if (!n) return null;
          const r = n.getBoundingClientRect();
          if (!r.width || !r.height) return null;
          if (n.checkVisibility && !n.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return null;
          if (n.classList.contains('a-out')) return null;
          return { l: r.left, t: r.top, r: r.right, b: r.bottom };
        };
        const ids = ['sb', 's1', 's2', 'tag', 'tick-up', 'tick-dn'];
        const R = {};
        for (const id of ids) {
          const b = vis(document.querySelector('.ut-skin-A [data-ut="' + id + '"]'));
          if (b) R[id] = b;
        }
        const hit = (a, b, m = 0) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > m && Math.min(a.b, b.b) - Math.max(a.t, b.t) > m;
        const bad = [];
        const keys = Object.keys(R);
        for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) if (hit(R[keys[i]], R[keys[j]], 1)) bad.push(keys[i] + '×' + keys[j]);
        const W = innerWidth;
        const H = innerHeight;
        for (const k of keys) if (R[k].l < 0 || R[k].t < 0 || R[k].r > W || R[k].b > H) bad.push(k + ' off screen');
        for (const k of ['sb', 's1', 's2']) if (R[k] && (R[k].r - R[k].l < 44 || R[k].b - R[k].t < 44)) bad.push(k + ' < 44 px');
        // the game's HUD (everything in #ui but the skin layers) must not sit under the buttons
        const hud = [];
        const root = document.getElementById('ui');
        if (root) {
          for (const n of root.querySelectorAll('*')) {
            if (n.closest('.ut-layer') || n.closest('.ut-surface') || n.closest('[data-uitest]')) continue;
            const b = vis(n);
            if (!b) continue;
            const area = (b.r - b.l) * (b.b - b.t);
            if (area < 200 || area > W * H * 0.5) continue;
            const cs = getComputedStyle(n);
            if (cs.pointerEvents === 'none' && cs.backgroundColor === 'rgba(0, 0, 0, 0)' && !n.textContent.trim()) continue;
            for (const k of ['sb', 's1', 's2', 'tag']) if (R[k] && hit(R[k], b, 2)) hud.push(k + '×' + (n.className && n.className.baseVal === undefined ? String(n.className).split(' ')[0] : n.tagName));
          }
        }
        return { bad, hud: Array.from(new Set(hud)).slice(0, 8), shown: keys };
      });
      check('layout ' + tagSize + ' ' + what + ': no overlaps, on screen, ≥ 44 px (' + o.shown.join(' ') + ')', o.bad.length === 0 && o.hud.length === 0, o);
    };
    await fresh();
    await overlap('foot');
    await shot('layout_foot');
    await room.goto('car');
    await room.walkTo('car', { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    await until((u) => u.sb && u.sb.label === '乗る', 1.5);
    await overlap('near car');
    await shot('layout_car_near');
    await wait(220);
    await tapSB();
    await until((u, s) => s.context === 'car' && u.s1, 3);
    await overlap('in car');
    await pressSB(81);
    await room.advance(2);
    await overlap('driving');
    await shot('layout_driving');
    await room.touch.end(81);
    await room.goto('gun');
    await room.walkTo('pistol', { stop: 0.7, until: (i) => i.interact === '拾う' });
    await until((u) => u.sb && u.sb.label === '拾う', 1.5);
    await wait(220);
    await tapSB();
    let rr = await until((u, s) => s.weapon.id === 'pistol', 1.5);
    // a gun picked up again only adds rounds: then take it from the weapon ring
    if (!rr.ok) {
      await room.advance(0.3);
      await ringWeapon('拳銃', 'pistol');
    }
    await room.walkTo('rifle', { stop: 0.7, until: (i) => i.interact === '拾う' });
    rr = await until((u) => u.s1 && u.sb && u.sb.label === '撃つ', 1.5);
    check('layout ' + tagSize + ': pistol in hand, the rifle offer on S1', rr.ok, rr.u);
    await overlap('armed + offer');
    await shot('layout_armed_offer');
    for (let i = 0; i < 12 && !(await ui()).s2; i++) await tapSB();
    await overlap('armed + reload');
    await shot('layout_reload');
    await fresh();
    await room.goto('gadget');
    await room.walkTo('stand', { stop: 1.2, until: (i) => !!i.interact });
    await until((u) => u.sb && u.sb.label === '装備', 1.5);
    await wait(220);
    await tapSB();
    await until((u) => u.s2, 2);
    await wait(150);
    await tapId('s2');
    await until((u, s) => s.pstate === 'jetpack' && u.s1 && u.s2, 2);
    await overlap('jetpack');
    await shot('layout_jetpack');
    await room.advance(3);
    await room.goto('heli');
    await room.walkTo('heli', { stop: 3, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    await until((u) => u.sb && u.sb.label === '乗る', 1.5);
    await wait(220);
    await tapSB();
    await until((u, s) => s.context === 'heli' && u.s1 && u.sb && u.sb.label === '高度', 4);
    await overlap('heli');
    await shot('layout_heli');
    await openRing(RX, RY);
    const ringBad = await page.evaluate(() => {
      const out = [];
      for (const n of document.querySelectorAll('.ut-skin-A [data-ut^="ring-"]')) {
        const r = n.getBoundingClientRect();
        if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight || r.width < 44) out.push(n.getAttribute('aria-label'));
      }
      return out;
    });
    check('layout ' + tagSize + ' ring: every item on screen and ≥ 44 px', ringBad.length === 0, ringBad);
    await shot('layout_ring');
    await room.touch.end(91);
  }

  await room.touch.endAll();
  const errs = await room.errors();
  check('no errors', errs.length === 0, errs.slice(0, 5));
  const failed = results.filter((r) => !r.ok);
  return { size: tagSize, checks: results.length, passed: results.length - failed.length, failed: failed.map((r) => r.name + ' ' + JSON.stringify(r.info).slice(0, 300)), shots };
}
