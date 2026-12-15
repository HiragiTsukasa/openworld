// MUGEN CITY — UI test room: full flows for skin C「指ことば」 with real touch (CDP) and the real
// game state. Every situation the concept covers: on foot (flicks, taps, look, dash, the self ring,
// pinch, edge / home-bar starts), near a car and driving (the invisible pedal: gas, brake, nitro
// band, drift, look; moving and stopped; 降りる / 飛び降りる; the car ring), the bicycle, the boat,
// swimming and diving, pistol and rifle (the safety tap, clip full and not, auto fire, the quiet
// reload, the weapon chip and ring), fists and bat (fight mode, charge), a lock switch flick, the
// shop, the heli (right stick, bail, parachute by flick and chip, cut away), the jetpack, night,
// crime offers (0.3 s hold), drive-by, switching UI mid-drive / mid-aim, and the 360 × 640 layout.
//
//   node tools/uitest/run.mjs tools/uitest/t_C.mjs --out <room.html> --no-build --shots <dir>
//   node tools/uitest/run.mjs tools/uitest/t_C.mjs --out <room.html> --no-build --size 360x640 --shots <dir>
//   T_C=car,gun node tools/uitest/run.mjs …      only these sections (foot car bicycle gun fight shop
//                                                water heli jetpack night crime switch layout)
//
// Screenshots: C_<size>_<nn>_<what>.png in the shots dir. Returns {checks, passed, failed, shots}.

const ALL = ['foot', 'car', 'bicycle', 'gun', 'fight', 'shop', 'water', 'heli', 'jetpack', 'night', 'crime', 'switch', 'layout'];

export default async function (room) {
  const page = room.page;
  const vp = page.viewportSize();
  const tagSize = vp.width + 'x' + vp.height;
  const only = (process.env.T_C || '').split(',').filter(Boolean);
  const want = (k) => (only.length ? only.includes(k) : ALL.includes(k) && (k !== 'layout' || vp.width < 390));
  const results = [];
  const shots = [];
  let shotN = 0;
  const check = (name, ok, info) => {
    results.push({ name, ok: !!ok, info: ok ? undefined : info });
    console.log((ok ? '  ok   ' : '  FAIL ') + name + (ok ? '' : '  ' + JSON.stringify(info).slice(0, 500)));
  };
  const shot = async (what) => {
    shotN++;
    const p = await room.shot('C_' + tagSize + '_' + String(shotN).padStart(2, '0') + '_' + what);
    shots.push(p);
    return p;
  };
  const wait = room.wait;
  const el = (id) => room.skinEl(id);
  const S = Math.max(0.8, Math.min(1.14, Math.min(vp.width / 390, vp.height / 760)));
  /** a design point (390 × 844) anchored right / bottom → css px */
  const rb = (x, y) => ({ x: vp.width - (390 - x) * S, y: vp.height - (844 - y) * S });

  /** what skin C shows now (DOM) */
  const ui = () =>
    page.evaluate(() => {
      const vis = (n) => {
        if (!n) return false;
        const r = n.getBoundingClientRect();
        if (!r.width || !r.height) return false;
        if (n.checkVisibility && !n.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
        return true;
      };
      const root = document.querySelector('.ut-skin-C');
      const q = (id) => (root ? root.querySelector('[data-ut="' + id + '"]') : null);
      const chips = [];
      if (root)
        for (const n of root.querySelectorAll('.ut-chip')) {
          if (!vis(n)) continue;
          const r = n.getBoundingClientRect();
          chips.push({ id: n.getAttribute('data-ut'), label: n.textContent, cls: n.className, cx: r.left + r.width / 2, cy: r.top + r.height / 2 });
        }
      const btn = (id) => {
        const n = q(id);
        if (!vis(n)) return null;
        const bd = n.querySelector('.bd');
        const r = n.getBoundingClientRect();
        return { label: n.getAttribute('aria-label'), text: n.textContent, cls: n.className, badge: bd ? bd.textContent : '', cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
      };
      const ringN = root ? root.querySelector('.ut-pop') : null;
      const ring = ringN && vis(ringN) ? Array.from(ringN.querySelectorAll('.ut-tb .lb, .ut-sheet button span')).map((n) => n.textContent) : [];
      const ringId = ringN && vis(ringN) ? ringN.getAttribute('data-ut') : null;
      const cap = q('caption');
      const t = root ? root.querySelector('.ut-toast') : null;
      const ped = root ? root.querySelector('.c-pedal') : null;
      const teth = root ? Array.from(root.querySelectorAll('.c-svg line[stroke-dasharray]')).filter((n) => n.style.display !== 'none').length : 0;
      const stickG = root ? root.querySelector('.c-svg g') : null;
      const dot = stickG ? stickG.querySelector('circle:last-child') : null;
      const prog = root ? root.querySelector('.c-prog') : null;
      const wrim = q('wrim');
      return {
        chips,
        chip: (k) => null,
        exit: btn('exit'),
        weapon: btn('weapon'),
        gadget: btn('gadget'),
        rim: vis(wrim) ? +getComputedStyle(wrim).getPropertyValue('--p') : null,
        ring,
        ringId,
        caption: cap && vis(cap) ? cap.textContent : '',
        capFaded: !!(cap && cap.classList.contains('fade')),
        toast: t && !t.classList.contains('hide') ? t.textContent : null,
        pedal: ped && ped.style.display === 'block' ? ped.getAttribute('class') : null,
        tethers: teth,
        stick: !!(stickG && stickG.style.display !== 'none'),
        dash: !!(dot && dot.getAttribute('fill') === '#FFD23F'),
        prog: prog && prog.style.display === 'block' ? +getComputedStyle(prog).getPropertyValue('--p') : null,
        buttons: root ? Array.from(root.querySelectorAll('.ut-tb')).filter((n) => vis(n) && !n.closest('.ut-pop')).map((n) => n.getAttribute('data-ut')) : [],
      };
    });
  const chipBy = (u, re) => u.chips.find((c) => re.test(c.label) || re.test(c.id));
  /** the real game state (read-only) */
  const snap = () =>
    room.evalG((G) => {
      const s = G.uitest.state();
      const p = G.player;
      const V = s.vehicle;
      const m = G.camera.matrixWorld.elements;
      return {
        context: s.context,
        pstate: s.player.state,
        crouching: s.player.crouching,
        sprinting: s.player.sprinting,
        aiming: s.player.aiming,
        swimming: s.player.swimming,
        diving: s.player.diving,
        falling: s.player.falling,
        speed: +s.player.speed.toFixed(2),
        health: s.player.health,
        grounded: s.player.grounded,
        weapon: { id: s.weapon.id, clip: s.weapon.clip, mag: s.weapon.mag, reserve: s.weapon.reserve, owned: s.weapon.owned.slice(), reloading: s.weapon.reloading },
        vehicle: V ? { cls: V.cls, ctx: V.ctx, kmh: V.kmh, speed: +V.speed.toFixed(2), altitude: +V.altitude.toFixed(1), airborne: V.airborne, stopped: V.stopped, canBail: V.canBail, lights: V.lights, lightsMode: V.lightsMode, nitro: V.nitro, yaw: +(V.entity.yaw || 0).toFixed(3) } : null,
        gadget: { id: s.gadget.id, active: s.gadget.active, fuel: +s.gadget.fuel.toFixed(3) },
        money: s.money,
        night: s.night,
        lock: s.combat.lock ? s.combat.lock.id || 'npc' : null,
        jumpLabel: s.labels.jump && s.labels.jump.visible !== false ? s.labels.jump.label : '',
        offers: s.near.offers.map((o) => o.label),
        pos: { x: +p.pos.x.toFixed(2), y: +p.pos.y.toFixed(2), z: +p.pos.z.toFixed(2) },
        camYaw: +Math.atan2(-m[8], -m[10]).toFixed(4),
        camPitch: +Math.asin(Math.max(-1, Math.min(1, -m[9]))).toFixed(4),
        menu: s.menu,
        panel: G.ui ? G.ui.panelOpen || null : null,
      };
    });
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
  const fed = () => room.fed();
  const stick = async (dx, dy, o) => {
    await room.stick(dx, dy, o);
    await wait(40);
  };
  const mv = async (id, x, y) => {
    await room.touch.move(id, x, y);
    await wait(30);
  };
  /** the screen point of the player's body (lift m above the feet) */
  const me = (lift = 1) =>
    room.evalG((G, l) => {
      const v = G.player.pos.clone();
      v.y += l;
      v.project(G.camera);
      return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight };
    }, lift);
  const vehPt = () =>
    room.evalG(() => {
      const G = window.G || null;
      return G;
    });
  void vehPt;
  const myVehicle = () =>
    room.evalG((G) => {
      const v = G.player.vehicle.pos.clone();
      v.y += 0.6;
      v.project(G.camera);
      return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight };
    });
  const tapChip = async (re, id = 83) => {
    const u = await ui();
    const c = chipBy(u, re);
    if (!c) return false;
    await room.tap(c.cx, c.cy, { id });
    await room.advance(0.3);
    return true;
  };
  const tapBtn = async (id, fid = 84) => {
    const b = await room.box(el(id));
    if (!b) return false;
    await room.tap(b.cx, b.cy, { id: fid });
    await room.advance(0.3);
    return true;
  };
  /** an item of an open ring / sheet */
  const ringTap = async (label) => {
    const it = await page.evaluate((l) => {
      for (const n of document.querySelectorAll('.ut-skin-C .ut-pop .ut-tb, .ut-skin-C .ut-pop .ut-sheet button')) {
        if (!n.textContent.includes(l)) continue;
        const r = n.getBoundingClientRect();
        if (r.width) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
      return null;
    }, label);
    if (!it) return false;
    await room.tap(it.x, it.y, { id: 97 });
    await room.advance(0.3);
    return true;
  };
  const closeRing = async () => {
    const u = await ui();
    if (u.ringId) {
      await room.tap(8 + 30, vp.height * 0.2, { id: 98 });
      await room.advance(0.2);
    }
  };
  /** the weapon ring (hold the weapon chip) → pick a weapon */
  const pickWeapon = async (label, id) => {
    const b = await room.box(el('weapon'));
    if (!b) return false;
    await room.hold(b.cx, b.cy, 480, { id: 85 });
    await room.advance(0.1);
    await ringTap(label);
    const r = await until((u, s) => s.weapon.id === id, 1.5);
    return r.ok;
  };
  const fresh = async () => {
    await room.touch.endAll();
    await room.evalG((G) => G.uitest.reset());
    await room.advance(0.6);
    if ((await room.evalG((G) => G.uitest.skin)) !== 'C') await room.setSkin('C');
    await room.advance(0.3);
    await closeRing();
    const s = await snap();
    if (s.weapon.id !== 'fist' && s.weapon.owned.length > 1) await pickWeapon('素手', 'fist');
    await room.advance(0.2);
  };
  // spots on the bare right half: a gesture spot (upper middle) and the pedal spot (lower right)
  const RX = Math.round(vp.width * 0.74);
  const RY = Math.round(vp.height * 0.4);
  const PX = Math.round(vp.width * 0.77);
  const PY = Math.round(vp.height * 0.84);
  /** a quick flick on the right half */
  const flick = (dy, o = {}) => room.swipe(o.x || RX, o.y || RY, o.dx || 0, dy, o.ms || 110, { id: o.id || 92, steps: 4 });
  /** a quick flick on the right half whose finger then stays down */
  const flickHold = async (id, dy) => {
    await room.touch.start(id, RX, RY);
    for (let i = 1; i <= 4; i++) {
      await wait(25);
      await room.touch.move(id, RX, RY + (dy * i) / 4);
    }
    await wait(20);
  };

  await room.recordPresses();

  // =============================================================================================
  if (want('foot')) {
    console.log('-- foot');
    await room.reset();
    const cur = await room.setSkin('C');
    check('foot: switched to C through the top bar', cur === 'C', cur);
    await room.advance(0.5);
    let u = await ui();
    let s = await snap();
    check('foot: no control buttons at all (bare hands, nothing near): 0 chips, 0 buttons', u.chips.length === 0 && u.buttons.length === 0, u);
    check('foot: the caption names the finger words (↑ジャンプ タップ殴る ↓しゃがむ)', /ジャンプ/.test(u.caption) && /殴る/.test(u.caption) && /しゃがむ/.test(u.caption), u.caption);
    await shot('foot');
    const help = await room.help();
    check('foot: ？ explains the finger words for the situation', help.length >= 5 && help.some((l) => /はらう/.test(l)), help);
    // tap = jab
    await room.presses();
    await room.tap(RX, RY, { id: 90 });
    await room.advance(0.3);
    let pr = await room.presses();
    check('foot: tap on the bare right half → attack (jab) reaches G.input', pr.includes('attack') && !pr.includes('jump'), pr);
    await room.advance(0.5);
    // flick ↑ = jump, ↓ = crouch / stand
    await flick(-80);
    await room.advance(0.3);
    pr = await room.presses();
    s = await snap();
    check('foot: flick ↑ → jump (no attack, no crouch)', pr.includes('jump') && !pr.includes('attack') && !pr.includes('crouch'), pr);
    await room.advance(0.8);
    await flick(80);
    await room.advance(0.4);
    s = await snap();
    pr = await room.presses();
    check('foot: flick ↓ → crouch (the player crouches)', s.crouching && pr.includes('crouch'), { c: s.crouching, pr });
    await flick(80);
    await room.advance(0.4);
    s = await snap();
    check('foot: flick ↓ again → stands up', !s.crouching, s.crouching);
    // a slow drag up / down is a look, never a jump
    await room.presses();
    let c0 = await snap();
    await room.drag(93, RX, RY, 0, -90, { steps: 9, ms: 450 });
    await room.advance(0.2);
    s = await snap();
    pr = await room.presses();
    check('foot: a slow drag ↑ is a look (camera pitch moves, no jump)', !pr.includes('jump') && !pr.includes('crouch') && Math.abs(s.camPitch - c0.camPitch) > 0.02, { pr, p0: c0.camPitch, p1: s.camPitch });
    c0 = await snap();
    await room.drag(93, RX, RY, -120, 0, { steps: 8, ms: 240 });
    await room.advance(0.2);
    s = await snap();
    pr = await room.presses();
    check('foot: a sideways drag turns the camera (no action)', pr.length === 0 && Math.abs(s.camYaw - c0.camYaw) > 0.05, { pr, d: s.camYaw - c0.camYaw });
    // a flick that starts at the side edge / on the home bar does nothing
    await room.swipe(vp.width - 4, RY, 0, -80, 110, { id: 92, steps: 4 });
    await room.advance(0.3);
    await room.swipe(RX, vp.height - 12, 0, -80, 110, { id: 92, steps: 4 });
    await room.advance(0.3);
    pr = await room.presses();
    check('foot: flicks starting at the side edge / on the home bar are ignored', !pr.includes('jump'), pr);
    // one thumb: walk; past the rim: dash (dot turns yellow)
    const p0 = await snap();
    await stick(0, -45);
    await room.advance(0.6);
    s = await snap();
    u = await ui();
    check('foot: one thumb on the invisible stick walks (a dot and a line show it)', s.speed > 1 && !s.sprinting && u.stick && !u.dash, { speed: s.speed, u: u.stick });
    await shot('foot_walk');
    await stick(0, -82);
    await room.advance(0.8);
    s = await snap();
    u = await ui();
    let f = await fed();
    check('foot: pushed past the rim → dash (sprint held, dot yellow)', s.sprinting && f.skinHeld.includes('sprint') && u.dash, { sp: s.sprinting, held: f.skinHeld, dash: u.dash });
    await shot('foot_dash');
    // two thumbs: dashing + flick ↑
    await flick(-80);
    await room.advance(0.3);
    pr = await room.presses();
    s = await snap();
    check('foot: two thumbs — dashing and a ↑ flick jump together', pr.includes('jump') && s.speed > 3, { pr, speed: s.speed });
    await room.release(1);
    await room.advance(0.6);
    f = await fed();
    s = await snap();
    check('foot: thumbs up → nothing held, not moving', f.skinHeld.length === 0 && f.move.x === 0 && f.move.y === 0, f);
    check('foot: walked a real distance', Math.hypot(s.pos.x - p0.pos.x, s.pos.z - p0.pos.z) > 3, s.pos);
    // walking + double tap on the right = dash lock (the game's sprint lock)
    await stick(0, -45);
    await room.advance(0.3);
    await room.tap(RX, RY, { id: 90 });
    await wait(80);
    await room.tap(RX, RY, { id: 90 });
    await room.advance(0.8);
    s = await snap();
    pr = await room.presses();
    check('foot: walking + double tap → dash lock (sprinting, no jab)', s.sprinting && pr.includes('sprint') && !pr.includes('attack'), { sp: s.sprinting, pr });
    await room.release(1);
    await room.advance(0.5);
    // left: tap, then put the thumb down again and drag = dash at once
    await room.tap(100, Math.round(vp.height * 0.83), { id: 1 });
    await wait(60);
    await stick(0, -45);
    await room.advance(0.5);
    s = await snap();
    check('foot: left tap then drag → dash from the start (sprint)', s.sprinting, s.sprinting);
    await room.release(1);
    await room.advance(0.6);
    // tap yourself → the self ring
    const m = await me(1);
    await room.tap(m.x, m.y, { id: 1 });
    await wait(320);
    await room.advance(0.1);
    u = await ui();
    check('foot: tap yourself → the self ring (エモート アイテム 視点 写真; no 武器 with bare hands only)', u.ringId === 'selfring' && ['エモート', 'アイテム', '視点', '写真'].every((k) => u.ring.includes(k)) && !u.ring.includes('武器'), u.ring);
    await shot('foot_selfring');
    await ringTap('アイテム');
    u = await ui();
    check('foot: 「アイテム」 → このテストでは未対応, ring closed', u.toast === 'このテストでは未対応' && !u.ringId, u);
    // the health bar opens the same ring
    const hb = await room.box(el('hit-self'));
    if (hb) await room.tap(hb.cx, hb.cy, { id: 96 });
    await room.advance(0.2);
    u = await ui();
    check('foot: tap the health bar → the self ring', !!hb && u.ringId === 'selfring', { hb, ring: u.ringId });
    await room.presses();
    await ringTap('視点');
    pr = await room.presses();
    check('foot: ring 「視点」 → camera reaches G.input', pr.includes('camera'), pr);
    await ringTap('エモート'); // (closed already: no-op)
    // closing the ring by a tap on its backdrop over the minimap must not also open the map
    if (hb) await room.tap(hb.cx, hb.cy, { id: 96 });
    await room.advance(0.2);
    const radar = await page.evaluate(() => {
      const n = document.querySelector('.mg-radar-slot');
      if (!n) return null;
      const r2 = n.getBoundingClientRect();
      return { x: r2.left + r2.width / 2, y: r2.top + r2.height / 2 };
    });
    const ringWas = (await ui()).ringId;
    if (radar) await room.tap(radar.x, radar.y, { id: 98 });
    await room.advance(0.3);
    u = await ui();
    s = await snap();
    check('foot: a tap on the ring backdrop over the minimap closes the ring only (no ghost tap: the map stays shut)', ringWas === 'selfring' && !u.ringId && !s.menu && !s.panel, { ringWas, ring: u.ringId, menu: s.menu, panel: s.panel, radar });
    // pinch = view
    await room.presses();
    await room.touch.start(61, RX - 30, RY);
    await room.touch.start(62, RX + 20, RY + 50);
    for (let i = 1; i <= 6; i++) {
      await mv(61, RX - 30 - i * 8, RY - i * 8);
      await mv(62, RX + 20 + i * 5, RY + 50 + i * 12);
    }
    await room.touch.end(61);
    await room.touch.end(62);
    await room.advance(0.3);
    pr = await room.presses();
    check('foot: two fingers apart (pinch) → view switch, nothing else', pr.includes('camera') && !pr.includes('attack') && !pr.includes('jump'), pr);
  }

  // =============================================================================================
  if (want('car')) {
    console.log('-- car');
    let pr;
    await fresh();
    await room.goto('car');
    const w = await room.walkTo('car', { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    let r = await until((u) => !!chipBy(u, /^ride$/), 1.5);
    const rc = r.u.chips.find((c) => c.id === 'ride');
    check('car: near the car → one chip 「乗る」 in the lane, tied to the car (tether)', r.ok && /乗る/.test(rc.label) && r.u.tethers >= 1, { w, u: r.u });
    await shot('car_near');
    await tapChip(/^乗る/);
    r = await until((u, s) => s.context === 'car', 3);
    check('car: chip 乗る → in the car (real context car)', r.ok, r.s.context);
    await room.advance(0.4);
    r = await until((u) => u.exit && u.exit.label === '降りる', 1.5);
    check('car: stopped → 降りる chip; caption 「右を押す アクセル ・ 下にずらす ブレーキ」; no other button', r.ok && /アクセル/.test(r.u.caption) && /ブレーキ/.test(r.u.caption) && r.u.buttons.join() === 'exit', r.u);
    await shot('car_in_stopped');
    // two thumbs: the pedal (press on the lower right) + the stick steering
    const yaw0 = (await snap()).vehicle.yaw;
    await room.touch.start(81, PX, PY);
    await wait(150);
    await stick(-40, 0);
    await room.advance(2.5);
    let s = await snap();
    let u = await ui();
    let f = await fed();
    check('car: two thumbs — pedal pressed + stick: moving and turning', s.vehicle.kmh > 20 && Math.abs(s.vehicle.yaw - yaw0) > 0.15 && f.skinAxes.throttle === 1, { kmh: s.vehicle.kmh, dyaw: s.vehicle.yaw - yaw0, axes: f.skinAxes });
    check('car: the pedal shadow shows the gas band; 降りる hidden while the pedal is down', u.pedal && /gas/.test(u.pedal) && !u.exit, { pedal: u.pedal, exit: u.exit });
    await shot('car_driving');
    // the stick's y is not the gas
    await room.release(1);
    // slide up on a car without nitro = still gas (no sprint)
    await mv(81, PX, PY - 22);
    await mv(81, PX, PY - 48);
    await room.advance(0.2);
    f = await fed();
    s = await snap();
    check('car: slide ↑ on a car without nitro → still the gas (no nitro)', !s.vehicle.nitro && f.skinAxes.throttle === 1 && !f.held.includes('sprint'), { nitro: s.vehicle.nitro, f });
    // sideways while pressing = look (gas stays)
    const cy0 = (await snap()).camYaw;
    await mv(81, PX - 30, PY - 48);
    await mv(81, PX - 70, PY - 48);
    await room.advance(0.2);
    s = await snap();
    f = await fed();
    check('car: pedal slid sideways → looks around, gas kept', Math.abs(s.camYaw - cy0) > 0.03 && f.skinAxes.throttle === 1, { d: s.camYaw - cy0, f: f.skinAxes });
    await mv(81, PX, PY);
    // drift: fast, hard steer, slide ↓
    await stick(-56, 0);
    r = await until((u2, s2) => s2.vehicle.kmh > 42, 6, 0.25);
    await mv(81, PX, PY + 20);
    await mv(81, PX, PY + 40);
    await room.advance(0.15);
    f = await fed();
    u = await ui();
    check('car: > 40 km/h, steering hard, slide ↓ → drift (handbrake + gas)', r.ok && f.held.includes('handbrake') && f.skinAxes.throttle === 1, { kmh: r.s.vehicle.kmh, f, pedal: u.pedal });
    await room.release(1);
    await room.advance(0.3);
    f = await fed();
    check('car: steering straight, slide ↓ → brake (no handbrake)', f.skinAxes.brake === 1 && !f.held.includes('handbrake') && !f.skinAxes.throttle, f);
    await shot('car_brake');
    await mv(81, PX, PY);
    await room.advance(1.2);
    // let go while moving: after 0.4 s the exit chip comes back as 飛び降りる (coral)
    await room.touch.end(81);
    r = await until((u2, s2) => !!u2.exit, 1.2, 0.1);
    check('car: pedal released while fast → 飛び降りる (coral) after a moment', r.ok && r.u.exit.label === '飛び降りる' && /coral/.test(r.u.exit.cls) && r.s.vehicle.canBail, { exit: r.u.exit, v: r.s.vehicle });
    await shot('car_coasting_bail');
    // a quick tap on 飛び降りる does not bail
    await tapBtn('exit');
    s = await snap();
    check('car: a quick tap on 飛び降りる does nothing (needs a hold)', s.context === 'car', s.context);
    // brake to a stop with the pedal slid down
    await room.touch.start(81, PX, PY);
    await mv(81, PX, PY + 20);
    await mv(81, PX, PY + 40);
    r = await until((u2, s2) => s2.vehicle && s2.vehicle.stopped, 8, 0.2);
    await room.touch.end(81);
    r = await until((u2) => u2.exit && u2.exit.label === '降りる', 1.5);
    check('car: pedal slid ↓ brakes to a stop → 降りる', r.ok, { exit: r.u.exit, v: r.s.vehicle });
    await shot('car_stopped');
    // reverse: brake held when stopped
    await room.touch.start(81, PX, PY);
    await mv(81, PX, PY + 20);
    await mv(81, PX, PY + 40);
    await room.advance(1.5);
    s = await snap();
    await room.touch.end(81);
    await room.advance(0.2);
    check('car: brake held when stopped → reverses (real signed speed < 0)', (await room.evalG((G) => G.uitest.state().vehicle.signed)) < 0 || s.vehicle.kmh > 2, s.vehicle);
    await room.advance(1.5);
    // a tap above = horn (after the double-tap window); a double tap = view
    await room.presses();
    await room.tap(RX, RY, { id: 90 });
    await wait(330);
    await room.advance(0.2);
    pr = await room.presses();
    check('car: tap on the right → horn', pr.includes('horn'), pr);
    await room.tap(RX, RY, { id: 90 });
    await wait(80);
    await room.tap(RX, RY, { id: 90 });
    await room.advance(0.3);
    pr = await room.presses();
    check('car: double tap → view (camera), no horn', pr.includes('camera') && !pr.includes('horn'), pr);
    // tap the car itself → the car ring
    const cp = await myVehicle();
    await room.tap(cp.x, cp.y, { id: 90 });
    await wait(320);
    await room.advance(0.1);
    u = await ui();
    check('car: tap your car → the car ring (ラジオ ライト 視点 降りる)', u.ringId === 'carring' && ['ラジオ', 'ライト', '視点', '降りる'].every((k) => u.ring.some((x) => x.includes(k))), { ring: u.ring, cp });
    await shot('car_ring');
    const l0 = (await snap()).vehicle.lightsMode;
    await ringTap('ライト');
    s = await snap();
    check('car: ring 「ライト」 → headlights switched (real vehicle)', s.vehicle.lightsMode !== l0, { l0, l1: s.vehicle.lightsMode });
    const sp = await room.box(el('hit-car'));
    if (sp) await room.tap(sp.cx, sp.cy, { id: 96 });
    await room.advance(0.2);
    u = await ui();
    check('car: tap the speedometer → the car ring', !!sp && u.ringId === 'carring', { sp, ring: u.ringId });
    await room.presses();
    await ringTap('ラジオ');
    pr = await room.presses();
    check('car: ring 「ラジオ」 → radio reaches G.input', pr.includes('radio'), pr);
    // out with 降りる
    await tapBtn('exit');
    r = await until((u2, s2) => s2.context === 'foot', 3);
    check('car: 降りる → on foot', r.ok, r.s.context);
    // back in, fast, hold 飛び降りる → bail
    await room.walkTo('car', { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    await until((u2) => !!chipBy(u2, /^ride$/), 1.5);
    await tapChip(/^乗る/);
    await until((u2, s2) => s2.context === 'car', 3);
    await room.advance(0.4);
    await room.touch.start(81, PX, PY);
    r = await until((u2, s2) => s2.vehicle && s2.vehicle.speed > 10, 6, 0.25);
    await room.touch.end(81);
    r = await until((u2) => u2.exit && u2.exit.label === '飛び降りる', 1.2);
    const eb = await room.box(el('exit'));
    await room.touch.start(86, eb.cx, eb.cy);
    await wait(450);
    await room.advance(0.1);
    await room.touch.end(86);
    r = await until((u2, s2) => s2.context === 'foot' || s2.pstate === 'ragdoll', 3);
    check('car: hold 飛び降りる (0.35 s) while fast → bails out (real exit while moving)', r.ok, { ctx: r.s.context, st: r.s.pstate });
    await room.advance(2);
  }

  // =============================================================================================
  if (want('bicycle')) {
    console.log('-- bicycle');
    await fresh();
    await room.goto('car');
    await room.walkTo('bicycle', { stop: 1.6, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    let r = await until((u) => !!chipBy(u, /^ride$/), 1.5);
    check('bicycle: chip 乗る at the bicycle', r.ok, r.u.chips);
    await tapChip(/^乗る/);
    r = await until((u, s) => s.vehicle && s.vehicle.cls === 'bicycle' && /こぐ/.test(u.caption), 3);
    check('bicycle: on the bicycle (real class bicycle); caption 「右を押す こぐ」', r.ok && /こぐ/.test(r.u.caption), { v: r.s.vehicle, cap: r.u.caption });
    await room.advance(0.4);
    await room.touch.start(81, PX, PY);
    await wait(150);
    await room.advance(2);
    let s = await snap();
    check('bicycle: press the pedal → pedals (moving)', s.vehicle.kmh > 5, s.vehicle);
    await shot('bicycle');
    await room.touch.end(81);
    await room.presses();
    await room.tap(RX, RY, { id: 90 });
    await wait(330);
    await room.advance(0.1);
    const pr = await room.presses();
    check('bicycle: tap → the bell (horn)', pr.includes('horn'), pr);
    const cp = await myVehicle();
    await room.tap(cp.x, cp.y, { id: 90 });
    await wait(320);
    await room.advance(0.1);
    const u = await ui();
    check('bicycle: the ring has no ライト', u.ringId === 'carring' && !u.ring.some((x) => /ライト/.test(x)), u.ring);
    await closeRing();
    await room.touch.start(81, PX, PY);
    await mv(81, PX, PY + 40);
    r = await until((u2, s2) => s2.vehicle && s2.vehicle.stopped, 6, 0.2);
    await room.touch.end(81);
    r = await until((u2) => u2.exit && u2.exit.label === '降りる', 1.5);
    check('bicycle: slide ↓ brakes to a stop → 降りる', r.ok, r.u.exit);
    await tapBtn('exit');
    r = await until((u2, s2) => s2.context === 'foot', 3);
    check('bicycle: 降りる → off', r.ok, r.s.context);
  }

  // =============================================================================================
  if (want('gun')) {
    console.log('-- gun');
    await fresh();
    await room.goto('gun');
    await room.walkTo('pistol', { stop: 0.7, until: (i) => i.interact === '拾う' });
    let r = await until((u) => !!chipBy(u, /拾う/), 1.5);
    check('gun: chip 拾う at the pistol', r.ok, r.u.chips);
    await shot('pistol_offer');
    await tapChip(/拾う/);
    r = await until((u, s) => s.weapon.owned.includes('pistol'), 2);
    if (r.s.weapon.id !== 'pistol') await pickWeapon('拳銃', 'pistol');
    r = await until((u, s) => s.weapon.id === 'pistol' && u.weapon && /構える/.test(u.caption), 2);
    const mag = r.s.weapon.mag;
    check('gun: pistol in hand → the weapon chip (2 weapons) with the clip badge and a full rim', r.ok && r.u.weapon?.badge === String(mag) && r.u.rim > 0.99, r.u);
    check('gun: caption 「タップ 構える」 (safety: calm)', /構える/.test(r.u.caption), r.u.caption);
    await shot('pistol_full');
    await room.aimAt(await room.where('target0'), { from: [RX, RY] });
    await room.advance(0.2);
    // the safety: the first tap only raises
    let s0 = await snap();
    await room.tap(RX, RY + 40, { id: 90 });
    await room.advance(0.3);
    let s = await snap();
    check('gun: first tap in calm → raised (aiming), no shot', s.aiming && s.weapon.clip === s0.weapon.clip, { aiming: s.aiming, c0: s0.weapon.clip, c1: s.weapon.clip });
    let u = (await until((u2) => /撃つ/.test(u2.caption), 1)).u;
    check('gun: raised → caption 「タップ 撃つ」', /撃つ/.test(u.caption), u.caption);
    await shot('pistol_raised');
    await room.presses();
    await room.tap(RX, RY + 40, { id: 90 });
    await room.advance(0.3);
    s = await snap();
    let pr = await room.presses();
    check('gun: raised, tap → one shot (clip −1)', s.weapon.clip === s0.weapon.clip - 1 && pr.includes('attack'), { c: s.weapon.clip, pr });
    // hold: keeps firing (semi-auto re-presses)
    s0 = await snap();
    await room.touch.start(81, RX, RY + 40);
    await wait(260);
    for (let i = 0; i < 5; i++) {
      await room.advance(0.15);
      await wait(40);
    }
    s = await snap();
    await room.touch.end(81);
    await room.advance(0.1);
    check('gun: raised, hold → keeps shooting (several rounds)', s0.weapon.clip - s.weapon.clip >= 2, { c0: s0.weapon.clip, c1: s.weapon.clip });
    u = await ui();
    check('gun: clip not full → badge and rim follow the clip', u.weapon?.badge === String(s.weapon.clip) && u.rim < 0.99, u);
    await shot('pistol_partial');
    // the quiet reload: under half, 1.5 s quiet
    for (let i = 0; i < 8 && (await snap()).weapon.clip >= mag / 2; i++) {
      await room.tap(RX, RY + 40, { id: 90 });
      await room.advance(0.3);
    }
    s0 = await snap();
    r = await until((u2, s2) => s2.weapon.clip === mag, 5, 0.25);
    check('gun: under half and quiet → reloads by itself (real magazine)', s0.weapon.clip < mag / 2 && r.ok, { from: s0.weapon.clip, to: r.s.weapon.clip });
    r = await until((u2, s2) => !s2.aiming, 8, 0.5);
    check('gun: the gun goes down by itself after a quiet while', r.ok, r.s.aiming);
    // the rifle: chip 拾う while armed
    await room.walkTo('rifle', { stop: 0.7, until: (i) => i.interact === '拾う' });
    r = await until((u2) => !!chipBy(u2, /拾う/), 1.5);
    check('gun: armed near the rifle → chip 拾う (the right half stays the gun)', r.ok, r.u.chips);
    await shot('armed_offer');
    await tapChip(/拾う/);
    r = await until((u2, s2) => s2.weapon.owned.includes('rifle'), 2);
    check('gun: chip 拾う → the rifle is ours', r.ok, r.s.weapon);
    // weapon chip: tap = next; hold = the weapon ring
    const w0 = (await snap()).weapon.id;
    await tapBtn('weapon');
    r = await until((u2, s2) => s2.weapon.id !== w0, 1);
    check('gun: tap the weapon chip → next weapon (real weaponNext)', r.ok, { w0, w1: r.s.weapon.id });
    const wb = await room.box(el('weapon'));
    await room.hold(wb.cx, wb.cy, 480, { id: 85 });
    await room.advance(0.1);
    u = await ui();
    check('gun: hold the weapon chip → the weapon ring with what we own', u.ringId === 'weaponring' && u.ring.some((x) => /拳銃/.test(x)) && u.ring.some((x) => /ライフル/.test(x)) && u.ring.some((x) => /素手/.test(x)), u.ring);
    await shot('weapon_ring');
    await ringTap('ライフル');
    r = await until((u2, s2) => s2.weapon.id === 'rifle', 1.5);
    const rmag = r.s.weapon.mag;
    check('gun: ring 「ライフル」 → rifle in hand, clip full on the badge', r.ok && r.u.weapon && r.u.weapon.badge === String(rmag), { w: r.s.weapon, u: r.u.weapon });
    await shot('rifle_full');
    await room.tap(RX, RY + 40, { id: 90 });
    await room.advance(0.3);
    s0 = await snap();
    await room.touch.start(81, RX, RY + 40);
    await wait(280);
    await room.advance(0.8);
    s = await snap();
    await room.touch.end(81);
    await room.advance(0.1);
    check('gun: rifle raised, hold → automatic fire', s0.weapon.clip - s.weapon.clip >= 4, { c0: s0.weapon.clip, c1: s.weapon.clip });
    await shot('rifle_partial');
  }

  // =============================================================================================
  if (want('fight')) {
    console.log('-- fight');
    await fresh();
    await room.goto('fight');
    await room.walkTo('npc1', { stop: 1.6 });
    // face a little past the person, so they stand beside the player on screen (not behind)
    const side = await room.evalG((G) => {
      const w = G.uitest.where('npc1');
      const p = G.player.pos;
      const a = Math.atan2(w.x - p.x, w.z - p.z) + 0.55;
      return { x: p.x + Math.sin(a) * 10, z: p.z + Math.cos(a) * 10 };
    });
    await room.face(side);
    await room.advance(0.3);
    let u = await ui();
    check('fight: next to a person in calm: a chip for the person (話しかける …), caption 殴る', u.chips.length >= 1 && /殴る/.test(u.caption), { chips: u.chips.map((c) => c.label), cap: u.caption });
    await shot('fists_npc');
    // a tap on the person in calm = the game's own tap (its list), not a punch
    const np = await room.project(Object.assign({}, await room.where('npc1'), { y: (await room.where('npc1')).y + 1 }));
    await room.presses();
    await room.tap(np.x, np.y, { id: 90 });
    await room.advance(0.5);
    let pr = await room.presses();
    let s = await snap();
    check('fight: tap ON the person in calm → no punch (the game\'s tap on a person)', !pr.includes('attack'), { pr, panel: s.panel });
    check('fight: (the person was beside the player, not under the self box)', Math.abs(np.x - (await me(1)).x) > 50 && !(await ui()).ringId, { np, me: await me(1) });
    if (s.panel) await room.evalG((G) => G.ui.closePanel && G.ui.closePanel());
    await closeRing();
    await room.advance(0.3);
    // a tap on bare ground beside them = a jab → a fight
    await room.presses();
    await room.tap(RX, Math.round(vp.height * 0.3), { id: 90 });
    await room.advance(0.4);
    pr = await room.presses();
    let r = await until((u2) => /パンチ/.test(u2.caption), 1);
    check('fight: tap beside → punch reaches the game; fight mode (caption パンチ / ため)', pr.includes('attack') && r.ok, { pr, cap: r.u.caption });
    r = await until((u2, s2) => s2.aiming, 1);
    check('fight: fight mode with a person close → fighting pose (aim held)', r.ok, r.s.aiming);
    await shot('fists_fight');
    // hold = charge (attack held), release = the heavy blow
    await room.presses();
    await room.touch.start(81, RX, Math.round(vp.height * 0.3));
    await wait(120);
    await room.advance(0.6);
    const f = await fed();
    await room.touch.end(81);
    await room.advance(0.3);
    pr = await room.presses();
    check('fight: hold → attack held (charging), then released', f.skinHeld.includes('attack') && pr.includes('attack'), { f: f.skinHeld, pr });
    r = await until((u2) => !/パンチ/.test(u2.caption), 12, 0.5);
    check('fight: fight mode ends by itself', r.ok, r.u.caption);
    // the bat
    await room.walkTo('bat', { stop: 0.6, until: (i) => i.interact === '拾う' });
    r = await until((u2) => !!chipBy(u2, /拾う/), 1.5);
    check('fight: chip 拾う at the bat', r.ok, r.u.chips);
    await tapChip(/拾う/);
    r = await until((u2, s2) => s2.weapon.id === 'bat' || s2.weapon.owned.includes('bat'), 1.5);
    if (r.s.weapon.id !== 'bat') await pickWeapon('バット', 'bat');
    r = await until((u2, s2) => s2.weapon.id === 'bat' && /振る/.test(u2.caption), 1.5);
    check('fight: bat in hand → caption 「タップ 振る」, the weapon chip shows the bat', r.ok && r.u.weapon, { cap: r.u.caption, w: r.u.weapon });
    await room.walkTo('npc1', { stop: 1.3 });
    await room.face('npc1');
    await room.advance(0.2);
    await shot('bat');
    await room.presses();
    await room.tap(RX, Math.round(vp.height * 0.3), { id: 90 });
    await room.advance(0.3);
    pr = await room.presses();
    check('fight: tap → the bat swings (attack)', pr.includes('attack'), pr);
  }

  // =============================================================================================
  if (want('shop')) {
    console.log('-- shop');
    await fresh();
    await room.goto('shop');
    await room.walkTo('vending', { stop: 1.2, until: (i) => !!i.interact });
    const r = await until((u) => !!chipBy(u, /買う/), 1.5);
    check('shop: chip 「買う ¥120」 by the machine', r.ok && /¥/.test(chipBy(r.u, /買う/).label), r.u.chips);
    await shot('shop');
    const m0 = (await snap()).money;
    await tapChip(/買う/);
    await room.advance(1.2);
    const s = await snap();
    check('shop: chip 買う → money spent (real economy)', s.money < m0, { before: m0, after: s.money, panel: s.panel });
    if (s.panel) await room.evalG((G) => G.ui.closePanel && G.ui.closePanel());
  }

  // =============================================================================================
  if (want('water')) {
    console.log('-- water');
    await fresh();
    await room.goto('water');
    await room.walkTo('boat', { stop: 3, max: 90, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    let r = await until((u) => !!chipBy(u, /^ride$/), 1.5);
    check('water: swimming next to the boat → chip 乗る', r.ok && r.s.swimming, { chips: r.u.chips, swim: r.s.swimming });
    await shot('swim_boat_offer');
    await tapChip(/^乗る/);
    r = await until((u, s) => s.context === 'boat' && /アクセル/.test(u.caption), 3);
    check('water: in the boat (real context boat); caption アクセル / ブレーキ', r.ok, { ctx: r.s.context, cap: r.u.caption });
    await room.advance(0.4);
    await room.touch.start(81, PX, PY);
    await wait(150);
    await stick(-30, 0);
    await room.advance(2.5);
    let s = await snap();
    check('water: two thumbs — pedal + stick: the boat moves', s.vehicle && s.vehicle.kmh > 10, s.vehicle);
    await shot('boat_moving');
    await room.release(1);
    await mv(81, PX, PY + 20);
    await mv(81, PX, PY + 40);
    r = await until((u2, s2) => s2.vehicle && s2.vehicle.kmh < 4, 10, 0.25);
    await room.touch.end(81);
    r = await until((u2) => u2.exit && u2.exit.label === '降りる', 2);
    check('water: pedal slid ↓ → the boat slows; 降りる', r.ok, { exit: r.u.exit, v: r.s.vehicle });
    await shot('boat_stopped');
    await tapBtn('exit');
    r = await until((u2, s2) => s2.context === 'foot' && !u2.exit, 4);
    check('water: 降りる → out of the boat (real context foot), the exit chip gone', r.ok, { ctx: r.s.context, swim: r.s.swimming, exit: r.u.exit });
    // swim away from the boat
    const bp = await room.where('boat');
    const pp = (await snap()).pos;
    const ax = pp.x - bp.x;
    const az = pp.z - bp.z;
    const al = Math.hypot(ax, az) || 1;
    await room.walkTo({ x: bp.x + (ax / al) * 10, z: bp.z + (az / al) * 10 }, { stop: 1.5, max: 40 });
    r = await until((u2) => /潜る/.test(u2.caption) && u2.chips.length === 0, 2);
    check('water: swimming, nothing near → no chips; caption 「↓ 潜る ・ ↑ 跳ねる」', r.ok && !r.s.diving, { cap: r.u.caption, chips: r.u.chips });
    await shot('swim');
    // flick ↓ and keep the finger down: dive and keep going down
    const ys = r.s.pos.y;
    await flickHold(81, 80);
    await room.advance(1.5);
    s = await snap();
    check('water: flick ↓ and keep holding → real dive, going down', s.diving && s.pos.y < ys - 1, { diving: s.diving, ys, y: s.pos.y });
    await room.touch.end(81);
    await room.advance(0.2);
    r = await until((u2) => /浮く/.test(u2.caption), 1);
    check('water: under water → caption 「↑ 浮く ・ ↓ もっと潜る」', r.ok, r.u.caption);
    await shot('dive');
    const y1 = (await snap()).pos.y;
    await flickHold(81, -80);
    await room.advance(1.2);
    s = await snap();
    await room.touch.end(81);
    check('water: flick ↑ and hold → comes up (real rise)', s.pos.y > y1 + 0.3, { y1, y: s.pos.y });
    r = await until((u2, s2) => !s2.diving, 10, 0.25);
    check('water: back at the surface (not diving)', r.ok, { diving: r.s.diving, y: r.s.pos.y });
  }

  // =============================================================================================
  if (want('heli')) {
    console.log('-- heli');
    await fresh();
    await room.goto('heli');
    await room.walkTo('heli', { stop: 3, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    let r = await until((u) => !!chipBy(u, /^ride$/), 1.5);
    check('heli: chip 乗る at the heli', r.ok, r.u.chips);
    await tapChip(/^乗る/);
    r = await until((u, s) => s.context === 'heli' && u.exit && /高さ/.test(u.caption), 4);
    check('heli: in the heli on the ground → 降りる; caption 「右手 上下 高さ ・ 左右 旋回」', r.ok, { ctx: r.s.context, exit: r.u.exit, cap: r.u.caption });
    await shot('heli_ground');
    await room.advance(0.4);
    // the invisible right stick: press on the lower right and push up = climb
    await room.touch.start(81, PX, PY);
    await mv(81, PX, PY - 30);
    await mv(81, PX, PY - 60);
    await room.advance(0.2);
    let f = await fed();
    check('heli: right stick pushed up → lift axis up (real G.input)', f.skinAxes.lift > 0.8, f.skinAxes);
    r = await until((u, s) => s.vehicle && s.vehicle.altitude > 4 && s.vehicle.altitude < 15, 8, 0.2);
    let u = await ui();
    check('heli: low in the air → 降りる gone, chip 「マグネット」 (the game\'s special1)', r.ok && !u.exit && !!chipBy(u, /マグネット/), { alt: r.s.vehicle && r.s.vehicle.altitude, chips: u.chips, exit: u.exit });
    await room.presses();
    if (chipBy(u, /マグネット/)) await tapChip(/マグネット/, 87);
    let pr = await room.presses();
    check('heli: chip マグネット → special1 reaches G.input', pr.includes('special1'), pr);
    r = await until((u2, s2) => s2.vehicle && s2.vehicle.altitude > 45, 20, 0.5);
    check('heli: keep pushing → climbs high (real altitude)', r.ok, r.s.vehicle);
    await shot('heli_air');
    // sideways = turn (yaw axis), let go = hold the height
    const yaw0 = (await snap()).vehicle.yaw;
    await mv(81, PX + 30, PY);
    await mv(81, PX + 55, PY);
    await room.advance(1.2);
    f = await fed();
    let s = await snap();
    check('heli: right stick sideways → yaw axis and the heli turns', f.skinAxes.yaw > 0.8 && Math.abs(s.vehicle.yaw - yaw0) > 0.2, { axes: f.skinAxes, dyaw: s.vehicle.yaw - yaw0 });
    await room.touch.end(81);
    await room.advance(0.4);
    const a0 = (await snap()).vehicle.altitude;
    await room.advance(2);
    s = await snap();
    f = await fed();
    check('heli: right stick let go → axes 0, the heli holds its height', !f.skinAxes.lift && !f.skinAxes.yaw && Math.abs(s.vehicle.altitude - a0) < 4, { a0, a1: s.vehicle.altitude, f: f.skinAxes });
    // tap the heli → the ring with 飛び降りる
    const hp = await myVehicle();
    await room.tap(hp.x, hp.y, { id: 90 });
    await wait(320);
    await room.advance(0.1);
    u = await ui();
    check('heli: tap the heli in the air → ring with 飛び降りる', u.ringId === 'carring' && u.ring.some((x) => /飛び降りる/.test(x)), { ring: u.ring, hp });
    await shot('heli_ring');
    await ringTap('飛び降りる');
    r = await until((u2, s2) => s2.context === 'foot' && s2.jumpLabel === 'パラシュート', 3);
    check('heli: 飛び降りる → out of the heli high up (real fall)', r.ok && r.s.pos.y > 20, { ctx: r.s.context, y: r.s.pos.y, jl: r.s.jumpLabel });
    r = await until((u2) => !!chipBy(u2, /パラシュート/) && /パラシュート/.test(u2.caption), 1.5);
    check('heli: falling → chip 「パラシュート」 (gold) and caption 「↑ パラシュート」', r.ok && /gold/.test(chipBy(r.u, /パラシュート/).cls), { chips: r.u.chips, cap: r.u.caption });
    await shot('bail_falling');
    // ↑ flick = open
    await flick(-80);
    r = await until((u2, s2) => s2.pstate === 'parachute', 1.5);
    check('heli: flick ↑ → parachute open (real state)', r.ok, r.s.pstate);
    r = await until((u2) => /切り離す/.test(u2.caption), 1);
    check('heli: under the canopy → caption 「↓ 長押し 切り離す」, no chips', r.ok && r.u.chips.length === 0, { cap: r.u.caption, chips: r.u.chips });
    await shot('parachute');
    // a quick ↓ flick does not cut away; a 0.6 s hold does (with a ring)
    await flick(80);
    await room.advance(0.5);
    s = await snap();
    check('heli: a quick ↓ flick does not cut away', s.pstate === 'parachute', s.pstate);
    await flickHold(81, 80);
    await room.advance(0.3);
    u = await ui();
    check('heli: ↓ held → the cut-away ring fills', u.prog !== null && u.prog > 0.2 && u.prog < 1, u.prog);
    await shot('parachute_cut');
    await room.advance(0.5);
    await room.touch.end(81);
    r = await until((u2, s2) => s2.pstate !== 'parachute', 1);
    check('heli: ↓ held 0.6 s → cut away (real state)', r.ok, r.s.pstate);
    // still high: open again with the chip
    r = await until((u2, s2) => !!chipBy(u2, /パラシュート/), 2);
    if (r.ok) {
      await tapChip(/パラシュート/, 88);
      r = await until((u2, s2) => s2.pstate === 'parachute', 1.5);
      check('heli: chip パラシュート → open again (real state)', r.ok, r.s.pstate);
    } else check('heli: chip パラシュート after the cut (still high, the game offers it)', false, { jl: r.s.jumpLabel, y: r.s.pos.y, st: r.s.pstate });
    r = await until((u2, s2) => s2.pstate === 'foot' && s2.grounded, 40, 0.5);
    check('heli: landed on foot, alive', r.ok && r.s.health > 0, { st: r.s.pstate, h: r.s.health });
    await shot('landed');
  }

  // =============================================================================================
  if (want('jetpack')) {
    console.log('-- jetpack');
    await fresh();
    await room.goto('gadget');
    await room.walkTo('stand', { stop: 1.2, until: (i) => !!i.interact });
    let r = await until((u) => u.chips.length > 0, 1.5);
    check('jetpack: a chip at the stand (ジェットパックを装備)', r.ok && /ジェット/.test(r.u.chips[0].label), r.u.chips);
    await shot('stand');
    await tapChip(/ジェット/);
    r = await until((u, s) => s.gadget.id === 'jetpack' && u.gadget, 2);
    check('jetpack: equipped → the gadget chip 「ジェット」', r.ok && /ジェット/.test(r.u.gadget?.text), { g: r.s.gadget, u: r.u.gadget });
    await shot('jet_equipped');
    await tapBtn('gadget');
    r = await until((u, s) => s.pstate === 'jetpack' && /上昇/.test(u.caption), 2);
    check('jetpack: chip ジェット → flying (real state); caption 「右手 上 上昇 ・ 下 下降」; chip lit', r.ok && r.u.gadget && /\bon\b/.test(r.u.gadget.cls), { st: r.s.pstate, cap: r.u.caption, g: r.u.gadget });
    const y0 = r.s.pos.y;
    await room.touch.start(81, PX, PY);
    await mv(81, PX, PY - 30);
    await mv(81, PX, PY - 60);
    await room.advance(1.5);
    let s = await snap();
    let f = await fed();
    check('jetpack: right stick up → jump held, rises (real height)', f.skinHeld.includes('jump') && s.pos.y > y0 + 2, { y0, y: s.pos.y, f: f.skinHeld });
    await shot('jetpack');
    const y1 = s.pos.y;
    await mv(81, PX, PY + 30);
    await mv(81, PX, PY + 60);
    await room.advance(0.8);
    s = await snap();
    check('jetpack: right stick down → descends', s.pos.y < y1 - 0.3, { y1, y: s.pos.y });
    await room.touch.end(81);
    await stick(0, -85);
    await room.advance(0.6);
    f = await fed();
    check('jetpack: left stick past the rim → boost (sprint held)', f.held.includes('sprint'), f.held);
    await room.release(1);
    await room.advance(0.2);
    await tapBtn('gadget');
    r = await until((u, s2) => s2.pstate !== 'jetpack', 2);
    check('jetpack: chip ジェット again → off', r.ok, r.s.pstate);
    await room.advance(3);
  }

  // =============================================================================================
  if (want('night')) {
    console.log('-- night');
    await fresh();
    const n = await room.night();
    check('night: 夜 through the top bar', n === true, n);
    await room.advance(0.5);
    await shot('night_foot');
    // the self ring → ガジェット = the game's gadget wheel → ライト
    const m = await me(1);
    await room.tap(m.x, m.y, { id: 1 });
    await wait(320);
    await room.advance(0.1);
    await ringTap('ガジェット');
    let r = await until((u, s) => s.panel === 'wheel', 2);
    check('night: self ring 「ガジェット」 → the game\'s gadget wheel', r.ok, r.s.panel);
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
    r = await until((u, s) => s.gadget.id === 'flashlight' && u.gadget, 2);
    check('night: flashlight chosen → the gadget chip shows it', r.ok, { g: r.s.gadget, u: r.u.gadget });
    await tapBtn('gadget');
    r = await until((u, s) => s.gadget.active && u.gadget && /\bon\b/.test(u.gadget.cls), 2);
    check('night: gadget chip → the light is on (real gadget), chip lit', r.ok, { g: r.s.gadget, u: r.u.gadget });
    await shot('night_light');
    await room.goto('car');
    await room.walkTo('car', { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    r = await until((u) => !!chipBy(u, /^ride$/), 1.5);
    check('night: chip 乗る at night', r.ok, r.u.chips);
    await shot('night_car');
    await tapChip(/^乗る/);
    r = await until((u, s) => s.context === 'car', 3);
    await room.advance(0.5);
    await room.touch.start(81, PX, PY);
    await wait(150);
    await room.advance(1.5);
    const s = await snap();
    check('night: driving at night, headlights on by themselves (real lights)', s.vehicle && s.vehicle.kmh > 5 && s.vehicle.lights, s.vehicle);
    await shot('night_drive');
    await room.touch.end(81);
    await room.night();
  }

  // =============================================================================================
  if (want('crime')) {
    console.log('-- crime');
    await fresh();
    let s = await snap();
    if (!s.weapon.owned.includes('pistol')) {
      await room.goto('gun');
      await room.walkTo('pistol', { stop: 0.7, until: (i) => i.interact === '拾う' });
      await until((u) => !!chipBy(u, /拾う/), 1.5);
      await tapChip(/拾う/);
      await until((u, s2) => s2.weapon.owned.includes('pistol'), 2);
    }
    if ((await snap()).weapon.id !== 'pistol') await pickWeapon('拳銃', 'pistol');
    await room.goto('fight');
    await room.walkTo('npc1', { stop: 1.4 });
    await room.face('npc1');
    let r = await until((u) => u.chips.some((c) => /カツアゲ|奪う/.test(c.label)), 1.5);
    const cc = r.ok ? r.u.chips.find((c) => /カツアゲ|奪う/.test(c.label)) : null;
    const full = cc ? await page.evaluate((id) => { const n = document.querySelector('.ut-skin-C [data-ut="' + id + '"] span:last-child'); return n ? n.scrollWidth <= n.clientWidth + 1 : false; }, cc.id) : false;
    check('crime: armed next to a person → a coral chip 「カツアゲ」 with the clock (hold) mark, label not cut', r.ok && /coral/.test(cc.cls) && /c-hm/.test(cc.cls) && full, { chips: r.u.chips, full });
    await shot('crime_offer');
    await room.presses();
    await room.tap(cc.cx, cc.cy, { id: 87 });
    await room.advance(0.3);
    let pr = await room.presses();
    check('crime: a tap does not do it', !pr.includes('interact'), pr);
    await room.touch.start(87, cc.cx, cc.cy);
    await wait(420);
    await room.advance(0.2);
    pr = await room.presses();
    await room.touch.end(87);
    await room.advance(0.3);
    check('crime: a 0.3 s hold does it (interact reaches the game)', pr.includes('interact'), pr);
    await room.advance(1);
    // the lock switch: step back so all three people are on screen, raise, flick sideways
    await room.evalG((G) => G.uitest.reset());
    await room.advance(0.6);
    await room.goto('fight');
    const back = await room.evalG((G) => {
      const w = G.uitest.where('npc1');
      const p = G.player.pos;
      const dx = p.x - w.x;
      const dz = p.z - w.z;
      const l = Math.hypot(dx, dz) || 1;
      return { x: w.x + (dx / l) * 9, z: w.z + (dz / l) * 9 };
    });
    await room.walkTo(back, { stop: 1, max: 40 });
    await room.face('npc1');
    if ((await snap()).weapon.id !== 'pistol') await pickWeapon('拳銃', 'pistol');
    await room.tap(RX, RY, { id: 90 });
    r = await until((u, s2) => s2.aiming && s2.lock, 1.5);
    check('crime: raise the gun facing people → locked on (real aim target)', r.ok, { aiming: r.s.aiming, lock: r.s.lock });
    const lock0 = r.s.lock;
    // (CDP moves are slow: 170 px in 3 moves lands at about 1.1 px/ms, the spec's 1.0 px/ms flick)
    await room.swipe(RX - 80, RY, 170, 0, 60, { id: 92, steps: 3 });
    await room.advance(0.2);
    s = await snap();
    let lock1 = s.lock;
    if (lock1 === lock0) {
      await room.swipe(RX + 60, RY, -170, 0, 60, { id: 92, steps: 3 });
      await room.advance(0.2);
      lock1 = (await snap()).lock;
    }
    check('crime: in 構え a quick sideways flick moves the lock to the next person', lock0 && lock1 && lock1 !== lock0 && (await snap()).weapon.clip === r.s.weapon.clip, { lock0, lock1 });
    await shot('lock_switch');
    // drive-by: the car ring's 武器, then a tap = shoot
    await room.evalG((G) => G.uitest.reset());
    await room.advance(0.6);
    await room.goto('car');
    await room.walkTo('car', { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    await until((u) => !!chipBy(u, /^ride$/), 1.5);
    await tapChip(/^乗る/);
    await until((u, s2) => s2.context === 'car', 3);
    await room.advance(0.4);
    if ((await snap()).weapon.id === 'pistol') {
      const cp = await myVehicle();
      await room.tap(cp.x, cp.y, { id: 90 });
      await wait(320);
      await room.advance(0.1);
      const u = await ui();
      check('crime: armed in the car → the car ring offers 武器', u.ring.some((x) => /武器/.test(x)), u.ring);
      await ringTap('武器');
      r = await until((u2) => /撃つ/.test(u2.caption), 1);
      await room.presses();
      await room.tap(RX, RY, { id: 90 });
      await room.advance(0.3);
      pr = await room.presses();
      check('crime: drive-by on → caption タップ 撃つ; a tap shoots from the seat (attack)', r.ok && pr.includes('attack') && !pr.includes('horn'), { cap: r.u.caption, pr });
      await shot('car_driveby');
    } else check('crime: pistol kept in hand into the car', false, (await snap()).weapon);
  }

  // =============================================================================================
  if (want('switch')) {
    console.log('-- switch');
    await fresh();
    let s = await snap();
    if (!s.weapon.owned.includes('pistol')) {
      await room.goto('gun');
      await room.walkTo('pistol', { stop: 0.7, until: (i) => i.interact === '拾う' });
      await until((u) => !!chipBy(u, /拾う/), 1.5);
      await tapChip(/拾う/);
      await until((u, s2) => s2.weapon.owned.includes('pistol'), 2);
    }
    if ((await snap()).weapon.id !== 'pistol') await pickWeapon('拳銃', 'pistol');
    // calm: a hold raises the gun (no shot) and keeps it up while the finger stays
    const c0 = (await snap()).weapon.clip;
    await room.touch.start(81, RX, RY);
    await wait(260);
    await room.advance(0.4);
    const a0 = await snap();
    await room.setSkin('now');
    await room.advance(0.4);
    const a1 = await snap();
    const f = await fed();
    await room.touch.end(81);
    check('switch: calm hold = raised without a shot; C → 今 mid-aim: aim let go, nothing held, gun kept', a0.aiming && a0.weapon.clip === c0 && !a1.aiming && f.held.length === 0 && a1.weapon.id === 'pistol', { a0: a0.aiming, c: [c0, a0.weapon.clip], a1: a1.aiming, held: f.held });
    await room.setSkin('C');
    await room.advance(0.5);
    const u = (await until((u2) => /構える/.test(u2.caption), 1)).u;
    check('switch: back to C → calm gun again (caption タップ 構える), weapon chip', /構える/.test(u.caption) && !!u.weapon, { cap: u.caption, w: u.weapon });
    // mid-drive
    await fresh();
    await room.goto('car');
    await room.walkTo('car', { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    await until((u2) => !!chipBy(u2, /^ride$/), 1.5);
    await tapChip(/^乗る/);
    await until((u2, s2) => s2.context === 'car', 3);
    await room.advance(0.4);
    await room.touch.start(81, PX, PY);
    await wait(150);
    await stick(-30, 0);
    await room.advance(1.5);
    s = await snap();
    await room.setSkin('B');
    await room.advance(0.3);
    const f2 = await fed();
    const s2 = await snap();
    check('switch: C → B mid-drive (pedal + stick down): nothing held, no axis, still in the car', s.vehicle.kmh > 10 && f2.held.length === 0 && Object.keys(f2.skinAxes).length === 0 && s2.context === 'car', { kmh: s.vehicle.kmh, f2 });
    await room.touch.endAll();
    await room.setSkin('C');
    await room.advance(0.3);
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
          return { l: r.left, t: r.top, r: r.right, b: r.bottom };
        };
        const root = document.querySelector('.ut-skin-C');
        const R = {};
        if (root) {
          for (const n of root.querySelectorAll('.ut-chip, .ut-tb, [data-ut="caption"]')) {
            if (n.closest('.ut-pop')) continue;
            const b = vis(n);
            if (b) R[n.getAttribute('data-ut')] = b;
          }
        }
        const hit = (a, b, m = 0) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > m && Math.min(a.b, b.b) - Math.max(a.t, b.t) > m;
        const bad = [];
        const keys = Object.keys(R);
        for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) if (hit(R[keys[i]], R[keys[j]], 1)) bad.push(keys[i] + '×' + keys[j]);
        const W = innerWidth;
        const H = innerHeight;
        for (const k of keys) if (R[k].l < 0 || R[k].t < 0 || R[k].r > W || R[k].b > H) bad.push(k + ' off screen');
        for (const k of keys) if (k !== 'caption' && (R[k].r - R[k].l < 44 || R[k].b - R[k].t < (/offer|ride|chute|more|magnet/.test(k) ? 40 : 44))) bad.push(k + ' < 44 px');
        // the game's HUD (everything in #ui but the skin layers) must not sit under the skin's things
        const hud = [];
        const ui = document.getElementById('ui');
        if (ui) {
          for (const n of ui.querySelectorAll('*')) {
            if (n.closest('.ut-layer') || n.closest('.ut-surface') || n.closest('[data-uitest]')) continue;
            const b = vis(n);
            if (!b) continue;
            const area = (b.r - b.l) * (b.b - b.t);
            if (area < 200 || area > W * H * 0.5) continue;
            // only what is drawn: a filled / bordered box, its own text, or a canvas / image / svg
            // (not the empty layout boxes the HUD is built from)
            const cs = getComputedStyle(n);
            const filled = cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.backgroundImage !== 'none' || parseFloat(cs.borderTopWidth) > 0;
            const ownText = Array.from(n.childNodes).some((c) => c.nodeType === 3 && c.textContent.trim());
            if (!filled && !ownText && !/^(CANVAS|IMG|svg)$/.test(n.tagName)) continue;
            for (const k of keys) if (hit(R[k], b, 2)) hud.push(k + '×' + (typeof n.className === 'string' ? n.className.split(' ')[0] : n.tagName));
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
    await until((u) => !!chipBy(u, /^ride$/), 1.5);
    await overlap('near car');
    await shot('layout_car_near');
    await tapChip(/^乗る/);
    await until((u, s) => s.context === 'car' && u.exit, 3);
    await room.advance(0.4);
    await overlap('in car (stopped)');
    await shot('layout_car_stopped');
    await room.touch.start(81, PX, PY);
    await wait(150);
    await room.advance(2);
    await overlap('driving');
    await shot('layout_driving');
    await room.touch.end(81);
    await room.goto('gun');
    await room.walkTo('pistol', { stop: 0.7, until: (i) => i.interact === '拾う' });
    await until((u) => !!chipBy(u, /拾う/), 1.5);
    await tapChip(/拾う/);
    await until((u, s) => s.weapon.owned.includes('pistol'), 1.5);
    if ((await snap()).weapon.id !== 'pistol') await pickWeapon('拳銃', 'pistol');
    await room.walkTo('rifle', { stop: 0.7, until: (i) => i.interact === '拾う' });
    const rr = await until((u) => !!chipBy(u, /拾う/) && !!u.weapon, 1.5);
    check('layout ' + tagSize + ': pistol in hand, the rifle chip and the weapon chip', rr.ok, rr.u);
    await overlap('armed + offer');
    await shot('layout_armed_offer');
    await fresh();
    await room.goto('gadget');
    await room.walkTo('stand', { stop: 1.2, until: (i) => !!i.interact });
    await until((u) => u.chips.length > 0, 1.5);
    await tapChip(/ジェット/);
    await until((u) => !!u.gadget, 2);
    await tapBtn('gadget');
    await until((u, s) => s.pstate === 'jetpack', 2);
    await overlap('jetpack');
    await shot('layout_jetpack');
    await room.advance(3);
    await room.goto('heli');
    await room.walkTo('heli', { stop: 3, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    await until((u) => !!chipBy(u, /^ride$/), 1.5);
    await tapChip(/^乗る/);
    await until((u, s) => s.context === 'heli' && u.exit, 4);
    await overlap('heli');
    await shot('layout_heli');
    // the car ring from the speedometer (the heli itself is under the camera on the pad)
    const sb = await room.box(el('hit-car'));
    if (sb) await room.tap(sb.cx, sb.cy, { id: 90 });
    await room.advance(0.2);
    const ringBad = await page.evaluate(() => {
      const out = [];
      const pop = document.querySelector('.ut-skin-C .ut-pop');
      if (!pop) return ['no ring'];
      for (const n of pop.querySelectorAll('.ut-tb')) {
        const r = n.getBoundingClientRect();
        if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight || r.width < 44) out.push(n.textContent);
      }
      return out;
    });
    check('layout ' + tagSize + ' ring: every item on screen and ≥ 44 px', ringBad.length === 0, ringBad);
    await shot('layout_ring');
    await closeRing();
  }

  await room.touch.endAll();
  const errs = await room.errors();
  check('no errors', errs.length === 0, errs.slice(0, 5));
  const failed = results.filter((r) => !r.ok);
  return { size: tagSize, checks: results.length, passed: results.length - failed.length, failed: failed.map((r) => r.name + ' ' + JSON.stringify(r.info).slice(0, 300)), shots };
}
