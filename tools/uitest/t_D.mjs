// UI test room — skin D「すっきりクラシック」: full flows with real touch (CDP), checked against the game state.
//
//   node tools/uitest/run.mjs tools/uitest/t_D.mjs --out /tmp/x/room.html --skin D [--size 360x640]
//   TD_PARTS=foot,car node tools/uitest/run.mjs tools/uitest/t_D.mjs --out … --no-build --skin D
//
// Parts (default all): layout foot run autorun car driveby bike boat swim gun fight shop cands heli jet night more switch
// Each part screenshots its key moments (shots dir: --shots) and records checks; every screenshot
// also audits the controls on screen (≥ 44 px, no two overlap, all inside, none in the top 150 px).
// The result lists every failed check and the totals.

const PARTS = (process.env.TD_PARTS || 'layout,foot,run,autorun,car,driveby,bike,boat,swim,gun,fight,shop,cands,heli,jet,night,more,switch').split(',');

export default async function (room) {
  const checks = [];
  const shots = [];
  const W = room.page.viewportSize().width;
  const H = room.page.viewportSize().height;
  const tag = W + 'x' + H;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok, detail: ok ? undefined : detail });
    console.log((ok ? '  ok   ' : '  FAIL ') + name + (ok ? '' : '  ' + JSON.stringify(detail)));
    return !!ok;
  };
  /** the visible skin-D controls: data-ut → {slot, label, badge, cls, box} (+ _tags, _toast) */
  const ui = () =>
    room.page.evaluate(() => {
      const out = {};
      for (const n of document.querySelectorAll('.ut-skin-D [data-ut]')) {
        const r = n.getBoundingClientRect();
        if (!r.width || n.style.display === 'none' || getComputedStyle(n).display === 'none') continue;
        const lb = n.querySelector('.lb');
        const bd = n.querySelector('.bd');
        const id = n.getAttribute('data-ut');
        out[id] = {
          slot: n.getAttribute('data-slot') || '',
          label: lb ? lb.textContent : '',
          badge: bd ? bd.textContent : '',
          cls: n.className,
          pe: n.style.pointerEvents,
          x: Math.round(r.left),
          y: Math.round(r.top),
          w: Math.round(r.width),
          h: Math.round(r.height),
          cx: r.left + r.width / 2,
          cy: r.top + r.height / 2,
        };
      }
      const tags = [];
      for (const n of document.querySelectorAll('.ut-skin-D .ut-tag')) if (n.style.display !== 'none' && n.textContent) tags.push(n.textContent);
      out._tags = tags;
      const toast = document.querySelector('.ut-skin-D .ut-toast:not(.hide)');
      out._toast = toast ? toast.textContent : '';
      const fr = document.querySelector('.ut-skin-D .ud-frame');
      out._frame = fr && fr.style.display !== 'none' ? (fr.classList.contains('on') ? 'locked' : 'thin') : '';
      const g = document.querySelector('.ut-skin-D .ud-ghost');
      const run = document.querySelector('.ut-skin-D .ud-run');
      out._ghost = g ? !g.classList.contains('off') : false;
      out._run = !!run && run.style.display !== 'none' && !(g && g.classList.contains('off'));
      out._rings = [...document.querySelectorAll('.ut-skin-D .ut-ring')].filter((n) => n.style.display !== 'none').length;
      return out;
    });
  const ids = (u) => Object.keys(u).filter((k) => k[0] !== '_');
  /** every screenshot also audits the controls on screen: ≥ 44 px, no two overlap, all inside, top 150 px free */
  const geom = { shots: 0, bad: [] };
  const audit = async (name) => {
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
    const u = await ui();
    let boxes = ids(u).map((k) => Object.assign({ k }, u[k]));
    // the ⋯ fan open: the slots are dimmed behind its backdrop; only the fan items and ⋯ take touches
    if (boxes.some((b) => b.slot === 'fan')) boxes = boxes.filter((b) => b.slot === 'fan' || b.slot === 'M');
    const issues = [];
    for (const a of boxes) {
      if (Math.min(a.w, a.h) < 44) issues.push(['small', a.k, a.w, a.h]);
      if (a.x < 0 || a.y < 0 || a.x + a.w > W || a.y + a.h > H) issues.push(['outside', a.k, a.x, a.y, a.w, a.h]);
      if (a.y < 150) issues.push(['top150', a.k, a.y]);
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
    const p = await room.shot('D_' + tag + '_' + name);
    shots.push(p);
    return p;
  };
  const S = () =>
    room.evalG((G) => {
      const s = G.uitest.state();
      const P = s.player;
      const V = s.vehicle;
      const m = G.camera.matrixWorld.elements;
      return {
        context: s.context,
        state: P.state,
        inVehicle: P.inVehicle,
        grounded: P.grounded,
        crouching: P.crouching,
        sprinting: P.sprinting,
        swimming: P.swimming,
        diving: P.diving,
        parachute: P.parachute,
        aiming: P.aiming,
        speed: +P.speed.toFixed(2),
        y: +P.pos.y.toFixed(2),
        yaw: +P.yaw.toFixed(3),
        cam: +Math.atan2(-m[8], -m[10]).toFixed(3),
        weapon: { id: s.weapon.id, kind: s.weapon.kind, clip: s.weapon.clip, mag: s.weapon.mag, reserve: s.weapon.reserve, reloading: s.weapon.reloading, owned: s.weapon.owned.slice() },
        vehicle: V ? { id: V.id, cls: V.cls, ctx: V.ctx, kmh: V.kmh, signed: +V.signed.toFixed(2), stopped: V.stopped, canBail: V.canBail, altitude: +V.altitude.toFixed(1), airborne: V.airborne, lights: V.lights, lightsMode: V.lightsMode } : null,
        gadget: { id: s.gadget.id, active: s.gadget.active, fuel: +s.gadget.fuel.toFixed(2) },
        money: s.money,
        jumpLabel: s.labels && s.labels.jump ? s.labels.jump.label : '',
        interact: s.near.interact.visible ? s.near.interact.label : '',
        ride: s.near.rideOffer ? s.near.rideOffer.label : '',
        rideKind: s.near.rideOffer ? s.near.rideOffer.kind : '',
        offers: s.near.offers.map((o) => o.label),
        npcDist: +s.near.npcDist.toFixed(2),
        menu: s.menu,
        lock: !!s.combat.lock,
        night: s.night,
      };
    });
  /** the left thumb (room.stick) + a real-time wait: Chromium hands pointer moves over with the next real frame */
  const stick = async (dx, dy, o) => {
    await room.stick(dx, dy, o);
    await wait(150);
    await room.advance(0.05);
  };
  const settle = async (sec = 0.3) => {
    await room.advance(sec);
    await wait(280); // a control that just appeared / changed ignores touches for 120–200 ms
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
    if (o.waitMs) await wait(o.waitMs);
    await room.advance(sec);
    if (o.during) await o.during();
    await room.touch.end(fid);
    return b;
  };
  /** a real-time hold (the skin's hold timers run in real time), then a few frames */
  const holdId = async (id, ms = 650, fid = 81) => {
    const b = await room.box(room.skinEl(id));
    if (!b) throw new Error('not visible: ' + id);
    await room.touch.start(fid, b.cx, b.cy);
    await wait(ms);
    await room.advance(0.1);
    await room.touch.end(fid);
    await room.advance(0.3);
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
  const closeWheel = async () => {
    if (await wheelOpen()) {
      await room.tap(30, H - 40);
      await room.advance(0.4);
    }
  };
  /** ⋯ → open the fan */
  const openMore = async () => {
    await tapId('more');
    await room.advance(0.05);
    await wait(220);
    return ids(await ui()).filter((k) => /^fan-/.test(k));
  };
  const closeMore = async () => {
    await room.tap(20, Math.round(H * 0.35));
    await room.advance(0.1);
  };
  /** ⋯ → a fan item by key (fan-<key>) */
  const fanTap = async (key) => {
    await openMore();
    const b = await room.box(room.skinEl('fan-' + key));
    if (!b) {
      await closeMore();
      return false;
    }
    await room.tap(b.cx, b.cy);
    await room.advance(0.3);
    return true;
  };
  /** cycle 武器 (D: tap = next) until that weapon is in hand */
  const cycleTo = async (id) => {
    for (let i = 0; i < 8; i++) {
      const s = await S();
      if (s.weapon.id === id) return true;
      if (!(await room.box(room.skinEl('weapon')))) return false;
      await tapId('weapon');
      await settle(0.3);
    }
    return (await S()).weapon.id === id;
  };
  const toFists = async () => {
    if ((await S()).weapon.kind === 'fists') return true;
    return cycleTo('fist');
  };
  /** walk to a vehicle until the pill offers THAT one (the car and the bicycle stand 7 m apart) */
  const rideTo = async (name, kind) => {
    let w = await room.walkTo(name, { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    for (let i = 0; i < 3 && (await S()).rideKind !== kind; i++) w = await room.walkTo(name, { stop: 1.4 - i * 0.2 });
    await settle(0.3);
    return w;
  };
  /** walk to a pickup and pick it up through the pill */
  const pickUp = async (name) => {
    await room.walkTo(name, { stop: 1.0, until: (i) => /拾/.test(i.interact) });
    await settle(0.3);
    const u = await ui();
    if (u.act && /拾/.test(u.act.label)) {
      await tapId('act');
      await settle(0.6);
      return true;
    }
    return false;
  };
  const enter = async () => {
    await tapId('ride');
    await room.advance(2.5);
    await settle(0.3);
  };
  const leave = async () => {
    for (let i = 0; i < 3; i++) {
      const u = await ui();
      const s = await S();
      if (!s.inVehicle) return true;
      if (u.exit && u.exit.label === '降りる') {
        await tapId('exit');
        await room.advance(2.0);
      } else if (u.brake) await pressFor('brake', 2.5);
      else await room.advance(1);
      await settle(0.2);
    }
    return !(await S()).inVehicle;
  };
  const errorsBefore = (await room.errors()).length;
  const part = async (name, fn) => {
    if (!PARTS.includes(name)) return;
    try {
      await fn();
    } catch (e) {
      check(name + ': ran without a test exception', false, String((e && e.stack) || e).slice(0, 400));
      await room.touch.endAll();
      await closeWheel().catch(() => {});
    }
  };

  await room.setSkin('D');
  await room.reset();
  await settle(0.5);

  // ------------------------------------------------------------------ layout: every slot at once
  await part('layout', async () => {
    console.log('# layout ' + tag);
    // F = the jetpack (equipped at the stand), then a pistol with a part-empty clip (C リロード),
    // D 武器, B 構える, E = しゃがむ (pinned by default while a gun is in hand) — all of P A B C D E F ⋯ plus the pill at once
    await room.goto('gadget');
    await room.walkTo('stand', { stop: 1.2, until: (i) => /ジェット/.test(i.interact) });
    await settle(0.3);
    if ((await ui()).act) await tapId('act');
    await settle(0.6);
    await room.goto('gun');
    await pickUp('pistol');
    await cycleTo('pistol');
    await room.face('target1');
    for (let i = 0; i < 7; i++) {
      await tapId('attack');
      await room.advance(0.3);
    }
    await settle(0.4);
    const ua = await ui();
    check('layout ' + tag + ': a gun in hand → E しゃがむ without pinning anything (the default pin)', ua.pin && ua.pin.slot === 'E' && ua.pin.label === 'しゃがむ', { pin: ua.pin, u: ids(ua) });
    await tapId('pin');
    await room.advance(0.4);
    const sc = await S();
    await tapId('pin');
    await room.advance(0.4);
    check('layout ' + tag + ': tap E → crouches, tap again → stands', sc.crouching && !(await S()).crouching, sc.crouching);
    await room.walkTo('rifle', { stop: 1.0, until: (i) => /拾/.test(i.interact) });
    await settle(0.4);
    const u = await ui();
    const s = await S();
    const want = ['attack', 'jump', 'aim', 'reload', 'weapon', 'pin', 'gadget', 'more', 'act'];
    check('layout ' + tag + ': P A B C D E F ⋯ and the pill all shown at once', want.every((k) => u[k]), { have: ids(u), w: s.weapon, g: s.gadget });
    const boxes = ids(u).map((k) => Object.assign({ k }, u[k]));
    const minHit = Math.min(...boxes.map((b) => Math.min(b.w, b.h)));
    check('layout ' + tag + ': every control ≥ 44 px', minHit >= 44, minHit);
    const ov = [];
    for (const a of boxes)
      for (const b of boxes) {
        if (a.k >= b.k) continue;
        const round = !/ pl/.test(a.cls) && !/ pl/.test(b.cls);
        const gap = Math.hypot(a.cx - b.cx, a.cy - b.cy) - a.w / 2 - b.w / 2;
        const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        if (round ? gap < 4 : ix > 0 && iy > 0) ov.push([a.k, b.k, Math.round(gap)]);
      }
    check('layout ' + tag + ': no two controls overlap (round ones ≥ 4 px apart)', ov.length === 0, ov);
    check('layout ' + tag + ': all inside the screen, none in the top 150 px', boxes.every((b) => b.x >= 0 && b.y >= 150 && b.x + b.w <= W && b.y + b.h <= H), boxes.map((b) => [b.k, b.x, b.y, b.w, b.h]));
    const pill = u.act;
    const player = await room.evalG((G) => {
      const p = G.player.pos;
      return { x: p.x, y: p.y + 1, z: p.z };
    });
    const pp = await room.project(player);
    check('layout ' + tag + ': the pill does not cover the player', pill && !(pp.x > pill.x && pp.x < pill.x + pill.w && pp.y > pill.y && pp.y < pill.y + pill.h), { pill, pp });
    await shot('layout_all');
    await toFists();
    await settle(0.3);
    check('layout: bare hands → the default E しゃがむ goes away', !(await ui()).pin, ids(await ui()));
  });

  // ------------------------------------------------------------------ foot: P quiet, jump, attack
  await part('foot', async () => {
    console.log('# foot');
    await room.reset();
    await settle(0.5);
    check('foot: bare hands', await toFists());
    await settle(0.3);
    const u = await ui();
    // (D 武器 / F gadget stay while something is owned / equipped: reset keeps the inventory)
    const extra = ids(u).filter((k) => !['attack', 'jump', 'more', 'weapon', 'gadget'].includes(k));
    check('foot: P 攻撃 quiet (nobody near), A ジャンプ, ⋯ — no B / C / E / pill', u.attack && /ud-quiet/.test(u.attack.cls) && u.attack.label === '攻撃' && u.jump && u.jump.label === 'ジャンプ' && u.more && extra.length === 0, ids(u));
    await shot('foot');
    await room.recordPresses();
    const y0 = (await S()).y;
    await tapId('jump');
    await room.advance(0.25);
    const s1 = await S();
    check('foot: tap A ジャンプ jumps (the player leaves the ground)', s1.y > y0 + 0.2 || !s1.grounded, { y0, s1 });
    await room.advance(1);
    await tapId('attack');
    await room.advance(0.5);
    const pr = await room.presses();
    check('foot: jump and attack reach G.input', pr.includes('jump') && pr.includes('attack'), pr);
    // a control that just appeared does not take a touch for a moment (it turns the camera instead)
    await room.goto('gun');
    await settle(0.2);
    await room.page.evaluate(() => {
      const log = (window.__udLog = []);
      const t0 = performance.now();
      const seen = new Map();
      const obs = new MutationObserver(() => {
        for (const n of document.querySelectorAll('.ut-skin-D [data-slot="pill"]')) {
          const st = (n.style.display === 'none' ? 'hidden' : 'shown') + '/' + (n.style.pointerEvents || 'auto');
          if (seen.get(n) !== st) {
            seen.set(n, st);
            log.push([Math.round(performance.now() - t0), n.getAttribute('data-ut'), st]);
          }
        }
      });
      obs.observe(document.querySelector('.ut-skin-D'), { subtree: true, attributes: true, attributeFilter: ['style', 'data-ut'] });
      window.__udObs = obs;
    });
    await room.walkTo('pistol', { stop: 1.0, until: (i) => /拾/.test(i.interact) });
    await settle(0.3);
    const log = await room.page.evaluate(() => {
      window.__udObs.disconnect();
      return window.__udLog;
    });
    const i0 = log.findIndex((e) => e[1] === 'act' && e[2] === 'shown/none');
    const i1 = log.findIndex((e, i) => i > i0 && e[1] === 'act' && e[2] === 'shown/auto');
    check('foot: the pill 拾う appears not touchable (its touches go to the camera) and takes touches ≈ 0.18 s later', i0 >= 0 && i1 > i0 && log[i1][0] - log[i0][0] >= 150 && log[i1][0] - log[i0][0] < 600, log);
  });

  // ------------------------------------------------------------------ run: stick, sprint, no sprint lock
  await part('run', async () => {
    console.log('# run');
    await room.reset();
    await settle(0.4);
    const sc = Math.min(1.14, Math.max(0.8, Math.min(W / 390, H / 760)));
    await stick(0, -Math.round(30 * sc));
    await room.advance(0.6);
    let s = await S();
    let u = await ui();
    check('run: the stick walks (small push: no run), the ghost dot shows', s.speed > 0.8 && !s.sprinting && u._ghost && !u._run, { s, g: u._ghost, r: u._run });
    await stick(0, -Math.round(60 * sc));
    await room.advance(0.5);
    s = await S();
    u = await ui();
    check('run: pushed far (≥ 0.85 R) = run at once, » shown', s.sprinting && u._run, { s, run: u._run });
    await shot('run_sprint');
    await room.release(1);
    await room.advance(1.2);
    s = await S();
    u = await ui();
    check('run: letting go stops (no sprint lock left behind), the ghost fades', s.speed < 1 && !u._ghost, { s, g: u._ghost });
    // a quick push and release: the run never latches
    await stick(0, -Math.round(60 * sc));
    await room.advance(0.12);
    await room.release(1);
    await room.advance(0.2);
    await stick(0, -Math.round(25 * sc));
    await room.advance(0.8);
    s = await S();
    await room.release(1);
    check('run: a short full push then a small one = walking (no sprint lock)', !s.sprinting, s);
  });

  // ------------------------------------------------------------------ autorun (a ⋯ setting, off by default)
  await part('autorun', async () => {
    console.log('# autorun');
    await room.reset();
    await settle(0.4);
    const sc = Math.min(1.14, Math.max(0.8, Math.min(W / 390, H / 760)));
    // off by default: fully forward 1.5 s then lift → stops
    await stick(0, -Math.round(60 * sc));
    await room.advance(1.5);
    await room.release(1);
    await room.advance(1.0);
    let s = await S();
    check('autorun: off by default (lifting after a long full push stops)', s.speed < 1, s);
    const fan = await openMore();
    const ar = (await ui())['fan-autorun'];
    check('autorun: ⋯ has オート切 (the 9th item)', fan.length === 9 && ar && ar.label === 'オート切', { fan, ar });
    await closeMore();
    await fanTap('autorun');
    check('autorun: ⋯ オート → on (toast)', /オートラン：入/.test((await ui())._toast), (await ui())._toast);
    await stick(0, -Math.round(60 * sc));
    await room.advance(1.3);
    const u0 = await ui();
    await room.release(1);
    await room.advance(1.5);
    s = await S();
    let u = await ui();
    check('autorun: full forward 1 s (» armed) then lift → keeps running, 「» オートラン」 shown', u0._run && s.speed > 3 && u._tags.some((t) => /オートラン/.test(t)), { s, tags: u._tags, armed: u0._run });
    await shot('run_autorun');
    await room.tap(60, Math.round(H * 0.83), { id: 4 });
    await room.advance(1.0);
    s = await S();
    u = await ui();
    check('autorun: a touch on the left stops it', s.speed < 1.5 && !u._tags.some((t) => /オートラン/.test(t)), { s, tags: u._tags });
    await fanTap('autorun');
    check('autorun: ⋯ オート → off again', /オートラン：切/.test((await ui())._toast), (await ui())._toast);
  });

  // ------------------------------------------------------------------ car
  await part('car', async () => {
    console.log('# car');
    await room.reset();
    await room.goto('car');
    const w = await rideTo('car', 'car');
    let u = await ui();
    check('car: near the car the pill offers 乗る｜ルミエ (verb｜its name)', u.ride && /^乗る｜ルミエ/.test(u.ride.label), { w, ride: u.ride });
    await shot('near_car');
    await tapId('ride');
    for (let i = 0; i < 12 && !(await S()).inVehicle; i++) await room.advance(0.25);
    const eb = await room.box(room.skinEl('exit'));
    if (eb) {
      await room.tap(eb.cx, eb.cy);
      await room.advance(0.4);
    }
    check('car: a tap on 降りる right after getting in does not get out again', (await S()).inVehicle, !!eb);
    await room.advance(2.0);
    await settle(0.3);
    let s = await S();
    check('car: tap 乗る → driving', s.context === 'car' && s.inVehicle, s);
    u = await ui();
    check('car stopped: P アクセル, A ブレーキ, B ドリフト, D ホーン, pill 降りる; no ニトロ (this car has none), no 撃つ', u.throttle && u.throttle.label === 'アクセル' && u.brake && u.brake.label === 'ブレーキ' && u.drift && u.horn && u.horn.label === 'ホーン' && u.exit && u.exit.label === '降りる' && !u.nitro && !u.driveby, ids(u));
    check('car: the foot slots are gone (ジャンプ / 攻撃)', !u.jump && !u.attack, ids(u));
    await shot('car_stopped');
    await room.recordPresses();
    await tapId('horn');
    await room.advance(0.3);
    check('car: D ホーン honks (G.input horn)', (await room.presses()).includes('horn'));
    // two thumbs: right thumb on アクセル, left thumb steers
    const t = await room.box(room.skinEl('throttle'));
    const yaw0 = s.yaw;
    await room.touch.start(80, t.cx, t.cy);
    await room.advance(2.5);
    s = await S();
    check('car: holding アクセル drives (km/h > 20)', s.vehicle && s.vehicle.kmh > 20, s.vehicle);
    await stick(-60, 0);
    await room.advance(1.2);
    const s2 = await S();
    check('car: two thumbs at once — the stick steers while アクセル is held', Math.abs(s2.yaw - yaw0) > 0.15 && s2.vehicle.kmh > 15, { yaw0, s2 });
    await room.release(1);
    await settle(0.2);
    u = await ui();
    check('car moving: the pill is 飛び降りる (red, 長押し)', u.exit && u.exit.label === '飛び降りる' && /coral/.test(u.exit.cls) && u.exit.badge === '長押し', u.exit);
    await shot('car_moving');
    await room.recordPresses();
    await pressFor('drift', 0.4, { id: 82 });
    check('car: B ドリフト = handbrake while held', (await room.presses()).includes('handbrake'));
    await room.touch.end(80);
    // brake to a stop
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
    await pressFor('brake', 1.5);
    s = await S();
    check('car: holding ブレーキ when stopped reverses', s.vehicle && s.vehicle.signed < -0.5, s.vehicle);
    await pressFor('throttle', 0.4);
    await room.advance(2.0);
    await settle(0.2);
    u = await ui();
    check('car: stopped again → pill 降りる', u.exit && u.exit.label === '降りる', u.exit);
    await tapId('exit');
    await room.advance(2.0);
    s = await S();
    check('car: 降りる → on foot', !s.inVehicle && s.context === 'foot', s);
    await settle(0.2);
    u = await ui();
    check('car: on foot again → A ジャンプ / P 攻撃 back, the car slots gone', u.jump && u.attack && !u.throttle && !u.horn, ids(u));
    // bail: speed up, a tap on 飛び降りる does nothing, a 0.4 s hold bails
    await rideTo('car', 'car');
    await enter();
    const tb = await room.box(room.skinEl('throttle'));
    await room.touch.start(80, tb.cx, tb.cy);
    await room.advance(2.5);
    s = await S();
    await settle(0.1);
    u = await ui();
    const canBail = s.vehicle && s.vehicle.canBail && u.exit && u.exit.label === '飛び降りる';
    check('car: fast → pill 飛び降りる', canBail, { v: s.vehicle, pill: u.exit });
    if (canBail) {
      const pb = await room.box(room.skinEl('exit'));
      await room.tap(pb.cx, pb.cy, { id: 81 });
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
    await settle(0.2);
    check('car: after the bail the held アクセル finger did nothing more (no stuck input)', (await room.fed()).skinHeld.length === 0, await room.fed());
  });

  // ------------------------------------------------------------------ drive-by: F 撃つ with a gun in hand
  await part('driveby', async () => {
    console.log('# driveby');
    await room.reset();
    await room.goto('gun');
    await pickUp('pistol');
    await cycleTo('pistol');
    let s = await S();
    check('driveby: a gun in hand', s.weapon.kind === 'ranged', s.weapon);
    await room.goto('car');
    await rideTo('car', 'car');
    await enter();
    s = await S();
    let u = await ui();
    check('driveby: in the car with a gun → F 撃つ (with the clip)', s.context === 'car' && u.driveby && u.driveby.label === '撃つ' && u.driveby.slot === 'F' && u.driveby.badge === String(s.weapon.clip), { ctx: s.context, u: u.driveby });
    await shot('car_driveby');
    if (u.driveby) {
      const clip0 = s.weapon.clip;
      const cam0 = s.cam;
      // hold 撃つ and slide the finger: fires and turns the camera at once
      const b = await room.box(room.skinEl('driveby'));
      await room.touch.start(82, b.cx, b.cy);
      await room.advance(0.3);
      for (let i = 1; i <= 5; i++) {
        await room.touch.move(82, b.cx - i * 14, b.cy);
        await wait(60);
        await room.advance(0.06);
      }
      await room.advance(0.3);
      await room.touch.end(82);
      await room.advance(0.3);
      s = await S();
      check('driveby: holding F 撃つ fires from the seat', s.weapon.clip < clip0, { clip0, w: s.weapon });
      check('driveby: sliding the finger on 撃つ turns the camera', Math.abs(s.cam - cam0) > 0.05, { cam0, cam: s.cam });
    }
    await leave();
  });

  // ------------------------------------------------------------------ bicycle
  await part('bike', async () => {
    console.log('# bike');
    await room.reset();
    await room.goto('car');
    const w = await room.walkTo('bicycle', { stop: 1.2, until: (i) => i.d < 2.6 && (i.enterExit === '乗る' || i.interact === '乗る') });
    await settle(0.3);
    let s = await S();
    let u = await ui();
    check('bike: the pill offers 乗る｜ママチャリ', s.rideKind === 'bicycle' && u.ride && /ママチャリ/.test(u.ride.label), { w, ride: u.ride });
    await enter();
    s = await S();
    u = await ui();
    check('bike: on the bicycle — P こぐ / A ブレーキ / D ベル, no ドリフト, no ニトロ', s.vehicle && s.vehicle.cls === 'bicycle' && u.throttle && u.throttle.label === 'こぐ' && u.brake && u.horn && u.horn.label === 'ベル' && !u.drift && !u.nitro, { v: s.vehicle, u: ids(u) });
    await pressFor('throttle', 2.5, { during: async () => shot('bicycle_moving') });
    s = await S();
    check('bike: こぐ pedals (km/h > 5)', s.vehicle && s.vehicle.kmh > 5, s.vehicle);
    await room.recordPresses();
    await tapId('horn');
    await room.advance(0.3);
    check('bike: ベル rings (horn)', (await room.presses()).includes('horn'));
    await pressFor('brake', 2.5);
    check('bike: 降りる → on foot', await leave(), await S());
  });

  // ------------------------------------------------------------------ boat (then into the water)
  await part('boat', async () => {
    console.log('# boat');
    await room.reset();
    await room.goto('water');
    const w = await room.walkTo('boat', { stop: 2.5, max: 90, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    await settle(0.3);
    let s = await S();
    let u = await ui();
    check('boat: the pill offers 乗る｜飛魚', !!u.ride && s.rideKind === 'boat' && /飛魚/.test(u.ride.label), { w, ride: u.ride, s: s.state });
    await shot('near_boat');
    if (u.ride) await tapId('ride');
    await room.advance(3);
    await settle(0.3);
    s = await S();
    u = await ui();
    check('boat: in the boat — P アクセル / A 後退, no ドリフト', s.vehicle && s.vehicle.ctx === 'boat' && u.throttle && u.brake && u.brake.label === '後退' && !u.drift, { v: s.vehicle, u: ids(u) });
    await pressFor('throttle', 2, { during: async () => shot('boat_moving') });
    s = await S();
    check('boat: アクセル drives the boat (km/h > 10)', s.vehicle && s.vehicle.kmh > 10, s.vehicle);
    // 後退 until the boat stands (held on, it would back up to the shore)
    const bb = await room.box(room.skinEl('brake'));
    await room.touch.start(80, bb.cx, bb.cy);
    for (let i = 0; i < 20; i++) {
      await room.advance(0.2);
      s = await S();
      if (s.vehicle && (s.vehicle.stopped || s.vehicle.signed < 0)) break;
    }
    await room.touch.end(80);
    await room.advance(1);
    await settle(0.2);
    u = await ui();
    if (u.exit && u.exit.label === '降りる') await tapId('exit');
    await room.advance(2.5);
    s = await S();
    // the game sometimes sets the player down on the deck (grounded, y ~0.75): step off into the sea with the stick
    let stepped = false;
    if (!s.inVehicle && !s.swimming && s.grounded) {
      stepped = true;
      await stick(-55, 0);
      await room.advance(1.5);
      await room.release(1);
      await room.advance(1.5);
      s = await S();
    }
    check('boat: 降りる at sea → swimming' + (stepped ? ' (after a step off the deck)' : ''), !s.inVehicle && s.swimming, s);
  });

  // ------------------------------------------------------------------ swim
  await part('swim', async () => {
    console.log('# swim');
    let s = await S();
    if (!s.swimming) {
      await room.reset();
      await room.goto('water');
      const bw = await room.where('boat');
      await room.walkTo({ x: bw.x + 14, z: bw.z - 6 }, { stop: 1.5, max: 160 });
      await room.advance(1.5);
      s = await S();
    }
    await settle(0.3);
    let u = await ui();
    check('swim: swimming — P 潜る, A 浮上, ⋯ (no ジャンプ / 攻撃)', s.swimming && u.dive && u.dive.label === '潜る' && u.surface && u.surface.label === '浮上' && !u.jump && !u.attack, { s: s.state, u: ids(u) });
    await shot('swim');
    await tapId('dive');
    await room.advance(0.4);
    s = await S();
    check('swim: tap 潜る dives', s.diving, s);
    await room.advance(2.5);
    let uDive = null;
    await pressFor('dive', 0.9, {
      during: async () => {
        await settle(0.05);
        uDive = await ui();
        await shot('swim_dive');
      },
    });
    s = await S();
    check('swim: under water P carries the oxygen ring', s.diving && uDive && uDive._rings >= 1, { s: s.diving, rings: uDive && uDive._rings });
    const y0 = s.y;
    await pressFor('surface', 2.0);
    await room.advance(0.5);
    s = await S();
    check('swim: holding A 浮上 rises', s.y > y0 + 0.3 || !s.diving, { y0, s });
    // the stick swims; pushed far = fast swim (the skin holds sprint)
    await stick(0, -25);
    await room.advance(1.0);
    const slow = await S();
    await stick(0, -60);
    await room.advance(1.2);
    s = await S();
    const fedS = await room.fed();
    await room.release(1);
    check('swim: the stick swims; pushed far = fast swim (sprint held, faster)', slow.speed > 0.5 && fedS.skinHeld.includes('sprint') && s.speed > slow.speed * 1.2, { slow: slow.speed, fast: s.speed, held: fedS.skinHeld });
  });

  // ------------------------------------------------------------------ guns: pistol, rifle, aim, reload, switch
  await part('gun', async () => {
    console.log('# gun');
    await room.reset();
    await room.goto('gun');
    await room.walkTo('pistol', { stop: 1.0, until: (i) => /拾/.test(i.interact) });
    await settle(0.3);
    let u = await ui();
    check('gun: at the pistol the pill offers 拾う｜ハンドガン (verb｜what)', u.act && /^拾う｜ハンドガン/.test(u.act.label), u.act);
    await shot('near_pickup');
    await tapId('act');
    await settle(0.6);
    await cycleTo('pistol');
    let s = await S();
    await room.face('target1');
    await settle(0.2);
    u = await ui();
    const res = (w) => (w.reserve === -1 ? '∞' : String(w.reserve));
    check('gun: pistol in hand — P 撃つ with clip｜reserve, B 構える, D 武器; full clip → no C リロード', s.weapon.id === 'pistol' && u.attack && u.attack.label === '撃つ' && u.attack.badge === s.weapon.clip + '｜' + res(s.weapon) && u.aim && u.aim.label === '構える' && u.weapon && !u.reload, { w: s.weapon, u: ids(u), badge: u.attack && u.attack.badge });
    await shot('armed_pistol_full');
    await tapId('aim');
    await room.advance(0.4);
    s = await S();
    await settle(0.2);
    u = await ui();
    check('gun: tap B 構える → aiming (stays), B reads 構え中 (lit)', s.aiming && u.aim && u.aim.label === '構え中' && /ud-lit/.test(u.aim.cls), { aiming: s.aiming, aim: u.aim });
    const clip0 = s.weapon.clip;
    for (let i = 0; i < 3; i++) {
      await tapId('attack');
      await room.advance(0.35);
    }
    s = await S();
    await settle(0.1);
    u = await ui();
    check('gun: P 撃つ fires (clip goes down); right after shooting with ¾ left no C yet', s.weapon.clip < clip0 && !u.reload, { clip0, clip: s.weapon.clip, reload: !!u.reload });
    await room.advance(1.8);
    await settle(0.1);
    u = await ui();
    check('gun: not full and 1.5 s without a shot → C リロード shows', !!u.reload, ids(u));
    await shot('armed_pistol_aim_notfull');
    // two thumbs: walking and shooting at once
    await stick(-30, -40);
    const ab = await room.box(room.skinEl('attack'));
    await room.touch.start(82, ab.cx, ab.cy);
    await room.advance(0.3);
    await room.touch.end(82);
    await room.advance(0.3);
    const s2 = await S();
    await room.release(1);
    check('gun: two thumbs — walking and shooting at once', s2.speed > 0.5 && s2.weapon.clip < s.weapon.clip, { s2: s2.speed, clip: s2.weapon.clip, before: s.weapon.clip });
    // P: press and slide = shoot and look
    await room.face('target2');
    await settle(0.1);
    s = await S();
    const pb = await room.box(room.skinEl('attack'));
    await room.touch.start(83, pb.cx, pb.cy);
    await room.advance(0.2);
    for (let i = 1; i <= 6; i++) {
      await room.touch.move(83, pb.cx - i * 12, pb.cy - i * 3);
      await wait(60);
      await room.advance(0.05);
    }
    await room.touch.end(83);
    await room.advance(0.3);
    const s3 = await S();
    check('gun: press P and slide = shoots and turns the camera', s3.weapon.clip < s.weapon.clip && Math.abs(s3.cam - s.cam) > 0.05, { clip: [s.weapon.clip, s3.weapon.clip], cam: [s.cam, s3.cam] });
    // reload with C: the ring on P fills, C goes away while reloading
    await settle(0.1);
    if (!(await ui()).reload) await room.advance(1.8);
    await settle(0.1);
    await tapId('reload');
    await room.advance(0.4);
    s = await S();
    await settle(0.05);
    u = await ui();
    check('gun: tap C リロード → reloading; C hides at once, the reload ring shows on P', s.weapon.reloading && !u.reload && u._rings >= 1, { w: s.weapon, reload: !!u.reload, rings: u._rings });
    await shot('armed_pistol_reloading');
    await room.advance(1.8);
    s = await S();
    check('gun: reloaded (clip full)', s.weapon.clip === s.weapon.mag, s.weapon);
    // fire to ≤ 25 %: C shows at once (≤ 50 %) and turns gold
    for (let i = 0; i < 12; i++) {
      s = await S();
      if (s.weapon.clip <= Math.floor(s.weapon.mag * 0.25)) break;
      await tapId('attack');
      await room.advance(0.3);
    }
    await settle(0.1);
    u = await ui();
    check('gun: ≤ 25 % left → C リロード right away, gold', u.reload && /gold/.test(u.reload.cls), { clip: (await S()).weapon.clip, reload: u.reload });
    await tapId('aim'); // sticky aim off
    await room.advance(0.4);
    await settle(0.2);
    await shot('armed_pistol_low');
    await tapId('reload');
    await room.advance(2.0);
    // hold B = aim while held; switch UI mid-aim
    s = await S();
    check('gun: aim off before the hold test', !s.aiming, s.aiming);
    const hb = await room.box(room.skinEl('aim'));
    await room.touch.start(84, hb.cx, hb.cy);
    await wait(260);
    await room.advance(0.5);
    const sh = await S();
    await room.setSkin('now');
    const fed = await room.fed();
    check('gun: switching UI mid-aim releases everything', fed.held.length === 0 && fed.skinHeld.length === 0, fed);
    await room.touch.end(84);
    await room.setSkin('D');
    await room.advance(0.5);
    const sr = await S();
    check('gun: holding B aims while held; after the switch the aim is let go', sh.aiming && !sr.aiming, { sh: sh.aiming, sr: sr.aiming });
    // rifle
    await pickUp('rifle');
    await cycleTo('rifle');
    await room.face('target2');
    await settle(0.2);
    s = await S();
    u = await ui();
    check('gun: rifle in hand — P 撃つ, badge clip｜reserve, no C (full)', s.weapon.id === 'rifle' && u.attack && u.attack.badge === s.weapon.clip + '｜' + res(s.weapon) && !u.reload, { w: s.weapon, a: u.attack });
    await shot('armed_rifle_full');
    const rb = await room.box(room.skinEl('attack'));
    await room.touch.start(85, rb.cx, rb.cy);
    await room.advance(0.6);
    await room.touch.end(85);
    await room.advance(0.3);
    s = await S();
    check('gun: holding P fires the rifle (auto)', s.weapon.clip < s.weapon.mag - 1, s.weapon);
    await room.advance(1.8);
    await settle(0.2);
    await shot('armed_rifle_notfull');
    // D: tap = next weapon; hold = the game's weapon wheel
    const before = s.weapon.id;
    await tapId('weapon');
    await settle(0.3);
    s = await S();
    check('gun: tap D 武器 → next weapon', s.weapon.id !== before, { before, now: s.weapon.id });
    await holdId('weapon', 500);
    await wait(250);
    await room.advance(0.2);
    const wo = await wheelOpen();
    check('gun: hold D 武器 → the game weapon wheel', wo);
    if (wo) await wheelPick('素手');
    await closeWheel();
    await settle(0.3);
    s = await S();
    u = await ui();
    check('gun: 素手 from the wheel → fists, B / C gone (calm)', s.weapon.kind === 'fists' && !u.aim && !u.reload && !u.lock, { w: s.weapon.id, u: ids(u) });
  });

  // ------------------------------------------------------------------ fists and the bat
  await part('fight', async () => {
    console.log('# fight');
    await room.reset();
    await room.goto('fight');
    await settle(0.3);
    check('fight: bare hands', await toFists());
    await room.walkTo('npc0', { stop: 1.8 });
    await room.face('npc0');
    await settle(0.4);
    let u = await ui();
    let s = await S();
    check('fight: someone in reach → P 攻撃 red (not quiet), no ロック yet', u.attack && !/ud-quiet/.test(u.attack.cls) && /coral/.test(u.attack.cls) && !u.lock, { a: u.attack, d: s.npcDist });
    await shot('fists_near');
    await room.recordPresses();
    for (let i = 0; i < 3; i++) {
      await tapId('attack');
      await room.advance(0.35);
    }
    await room.advance(0.4);
    await settle(0.2);
    u = await ui();
    check('fight: 攻撃 reaches the game', (await room.presses()).includes('attack'));
    check('fight: fighting → B ロック appears, a thin red frame marks who it would take', u.lock && u.lock.label === 'ロック' && u._frame === 'thin', { u: ids(u), frame: u._frame });
    await shot('fists_fight');
    if (u.lock) {
      await tapId('lock');
      await room.advance(0.5);
      s = await S();
      await settle(0.1);
      u = await ui();
      check('fight: tap ロック → locked on (fighting stance), B reads ロック中, the frame solid', s.aiming && s.lock && u.lock && u.lock.label === 'ロック中' && u._frame === 'locked', { aiming: s.aiming, lock: s.lock, b: u.lock, f: u._frame });
      await shot('fists_lock');
      // aiming at someone the game offers カツアゲ: a crime is a 0.4 s hold on the pill, a tap only says so
      if (u.act && /カツアゲ/.test(u.act.label)) {
        const m0 = (await S()).money;
        check('fight: カツアゲ on the pill is red with 長押し', /coral/.test(u.act.cls) && u.act.badge === '長押し', u.act);
        await tapId('act');
        await room.advance(0.6);
        const u2 = await ui();
        check('fight: a tap on カツアゲ does not do it (toast: 長押しで…)', (await S()).money === m0 && /長押し/.test(u2._toast), { toast: u2._toast });
      }
      await tapId('lock');
      await room.advance(0.4);
      s = await S();
      check('fight: tap ロック中 → let go', !s.aiming, s.aiming);
    }
    await room.advance(9);
    await settle(0.3);
    u = await ui();
    check('fight: calm 4 s after the fight → ロック goes away', !u.lock, ids(u));
    // the bat
    await pickUp('bat');
    await cycleTo('bat');
    s = await S();
    await room.walkTo('npc1', { stop: 1.8 });
    await room.face('npc1');
    await settle(0.2);
    u = await ui();
    check('fight: bat in hand — P 振る', s.weapon.kind === 'melee' && u.attack && u.attack.label === '振る', { w: s.weapon, a: u.attack });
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
    const u = await ui();
    check('shop: the pill offers 買う ¥120 (gold)', u.act && /買う/.test(u.act.label) && /gold/.test(u.act.cls), u.act);
    await shot('shop');
    const m0 = (await S()).money;
    if (u.act) await tapId('act');
    await room.advance(1.5);
    const s = await S();
    check('shop: tap 買う → money −120', s.money === m0 - 120, { m0, m: s.money });
  });

  // ------------------------------------------------------------------ ▾N: two things in reach
  await part('cands', async () => {
    console.log('# cands');
    await room.reset();
    await room.goto('gun');
    const a = await room.where('pistol');
    const b = await room.where('rifle');
    // stand a step back from the two pickups, facing between them (both on screen, both in reach)
    await room.walkTo({ x: (a.x + b.x) / 2 - 1.7, z: (a.z + b.z) / 2 }, { stop: 0.3 });
    await room.face({ x: (a.x + b.x) / 2 + 6, z: (a.z + b.z) / 2 });
    await room.advance(0.4);
    await settle(0.3);
    let s = await S();
    let u = await ui();
    check('cands: two pickups in reach → the pill plus ▾2 (right above the pill\'s end, not over the player)', s.offers.length >= 2 && u.act && u.cands && u.cands.label === '▾2' && u.cands.cy < u.act.y && u.cands.x >= u.act.x, { offers: s.offers, u: ids(u), tab: u.cands, pill: u.act });
    await shot('cands');
    if (u.cands) {
      const n0 = s.offers.length;
      await tapId('cands');
      await settle(0.1);
      u = await ui();
      check('cands: tap ▾2 → the other one listed above it (拾う｜…)', u.cand1 && /^拾う｜/.test(u.cand1.label) && u.cand1.cy < u.cands.y, { u: ids(u), c: u.cand1 });
      await shot('cands_open');
      if (u.cand1) {
        await tapId('cand1');
        await room.advance(1.0);
        await settle(0.2);
        s = await S();
        u = await ui();
        check('cands: picking it runs that one (picked up: one thing less in reach), the list closes', s.offers.length < n0 && !u.cand1 && !u.cands, { n0, offers: s.offers, u: ids(u) });
      }
    }
  });

  // ------------------------------------------------------------------ heli, bail, parachute
  await part('heli', async () => {
    console.log('# heli');
    await room.reset();
    await room.goto('heli');
    await room.walkTo('heli', { stop: 3.0, max: 80, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
    await settle(0.3);
    let u = await ui();
    check('heli: the pill offers 乗る｜はやぶさ', u.ride && /はやぶさ/.test(u.ride.label), u.ride);
    if (u.ride) await tapId('ride');
    await room.advance(3);
    await settle(0.3);
    let s = await S();
    u = await ui();
    check('heli: in the heli — the lever, 左旋回 / 右旋回, pill 降りる; no アクセル / ジャンプ', s.vehicle && s.vehicle.ctx === 'heli' && u.lift && u.yawL && u.yawR && u.exit && u.exit.label === '降りる' && !u.throttle && !u.jump, { v: s.vehicle, u: ids(u) });
    await shot('heli_ground');
    // right thumb pushes the lever up, left thumb flies forward
    const lb = await room.box(room.skinEl('lift'));
    await room.touch.start(85, lb.cx, lb.cy);
    for (let i = 1; i <= 4; i++) {
      await room.touch.move(85, lb.cx, lb.cy - (i * (lb.h / 2 - 10)) / 4);
      await wait(60);
      await room.advance(0.05);
    }
    await room.advance(5);
    s = await S();
    check('heli: lever up climbs', s.vehicle && s.vehicle.altitude > 8, s.vehicle);
    await stick(0, -40);
    await room.advance(2.5);
    const sMove = await S();
    await room.release(1);
    check('heli: two thumbs — the stick flies forward while the lever is up', sMove.vehicle && sMove.vehicle.kmh > 8 && sMove.vehicle.altitude > s.vehicle.altitude, sMove.vehicle);
    await room.advance(2);
    await room.touch.end(85);
    await room.advance(1);
    const sh0 = await S();
    await room.advance(2);
    const sh1 = await S();
    check('heli: letting go of the lever = hover (altitude holds)', Math.abs(sh1.vehicle.altitude - sh0.vehicle.altitude) < 3, { a0: sh0.vehicle.altitude, a1: sh1.vehicle.altitude });
    const yaw0 = sh1.yaw;
    await pressFor('yawR', 1.2, { id: 86 });
    s = await S();
    check('heli: 右旋回 held turns the heli', Math.abs(s.yaw - yaw0) > 0.2, { yaw0, yaw: s.yaw });
    await settle(0.3);
    u = await ui();
    check('heli: high up → pill 飛び降りる (red, 長押し)', s.vehicle && s.vehicle.altitude > 8 && u.exit && u.exit.label === '飛び降りる' && u.exit.badge === '長押し', { v: s.vehicle, pill: u.exit });
    await shot('heli_air');
    const pb = await room.box(room.skinEl('exit'));
    await room.tap(pb.cx, pb.cy);
    await room.advance(0.4);
    check('heli: a tap on 飛び降りる does not jump out', (await S()).inVehicle);
    await stick(0, -50);
    await room.advance(2.0);
    await room.touch.start(86, pb.cx, pb.cy);
    await wait(700);
    await room.advance(0.2);
    await room.touch.end(86);
    await room.release(1);
    await room.advance(0.5);
    s = await S();
    check('heli: hold 飛び降りる → out of the heli', !s.inVehicle, s);
    for (let i = 0; i < 8 && s.grounded && s.y > 20; i++) {
      await stick(-60, 0);
      await room.advance(0.4);
      s = await S();
    }
    await room.release(1);
    check('heli: free fall', !s.grounded && s.y > 20, s);
    for (let i = 0; i < 8; i++) {
      await settle(0.1);
      u = await ui();
      if (u.open) break;
      await room.advance(0.15);
    }
    check('heli: falling → only P 開く (gold, blinking); no ⋯', u.open && u.open.label === '開く' && /ud-blink/.test(u.open.cls) && !u.more && ids(u).length === 1, { u: ids(u), jl: s.jumpLabel });
    await shot('freefall');
    if (u.open) await tapId('open');
    await room.advance(1.2);
    s = await S();
    check('heli: 開く opens the parachute', s.parachute || s.state === 'parachute', s);
    await settle(0.2);
    u = await ui();
    check('heli: under the canopy only B 切り離す (red, 長押し)', u.cut && u.cut.slot === 'B' && u.cut.badge === '長押し' && ids(u).length === 1, ids(u));
    await stick(30, -40);
    await room.advance(1);
    await shot('parachute');
    await room.release(1);
    if (u.cut) {
      const cb = await room.box(room.skinEl('cut'));
      await room.tap(cb.cx, cb.cy);
      await room.advance(0.4);
      s = await S();
      check('heli: a tap on 切り離す does nothing', s.parachute || s.state === 'parachute', s);
      await room.touch.start(87, cb.cx, cb.cy);
      await wait(600);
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
    check('jet: the pill offers ジェットパックを装備', u.act && /ジェット/.test(u.act.label), u.act);
    await shot('gadget_stand');
    if (u.act) await tapId('act');
    await room.advance(1);
    await settle(0.3);
    let s = await S();
    u = await ui();
    check('jet: equipped → F shows the jetpack', s.gadget.id === 'jetpack' && u.gadget && u.gadget.slot === 'F', { g: s.gadget, u: ids(u) });
    if (u.gadget) await tapId('gadget');
    await room.advance(0.6);
    await settle(0.3);
    s = await S();
    u = await ui();
    check('jet: tap F → flying — P 上昇 / A 下降 / C ブースト / F ジェット (lit) with the fuel ring', s.state === 'jetpack' && u.jet_up && u.jet_up.slot === 'P' && u.jet_down && u.jet_down.slot === 'A' && u.boost && u.boost.slot === 'C' && u.gadget && u.gadget.label === 'ジェット' && / on/.test(u.gadget.cls) && u._rings >= 1, { s: s.state, u: ids(u), rings: u._rings });
    const y0 = s.y;
    await pressFor('jet_up', 2, { id: 88 });
    s = await S();
    check('jet: holding P 上昇 rises', s.y > y0 + 2, { y0, y: s.y });
    await shot('jetpack');
    const yTop = s.y;
    await pressFor('jet_down', 1.0, { id: 88 });
    s = await S();
    check('jet: holding A 下降 descends', s.y < yTop - 0.3, { yTop, y: s.y });
    await stick(0, -50);
    const bb = await room.box(room.skinEl('boost'));
    await room.touch.start(89, bb.cx, bb.cy);
    await room.advance(1.2);
    s = await S();
    await room.touch.end(89);
    await room.release(1);
    check('jet: two thumbs — stick + C ブースト moves fast', s.speed > 5, s);
    await tapId('gadget');
    await room.advance(3);
    s = await S();
    check('jet: tap F ジェット → off', s.state !== 'jetpack', s);
  });

  // ------------------------------------------------------------------ night: flashlight, car lights
  await part('night', async () => {
    console.log('# night');
    await room.reset();
    await room.goto('night');
    await settle(0.4);
    let s = await S();
    check('night: it is night', s.night, s);
    await shot('night_foot');
    const opened = await fanTap('gadget');
    await wait(300);
    await room.advance(0.6);
    const wo = await wheelOpen();
    check('night: ⋯ ガジェット (none equipped) → the game gadget wheel', opened && wo, { opened, wo });
    if (wo) await wheelPick('ライト');
    await closeWheel();
    await settle(0.4);
    s = await S();
    let u = await ui();
    check('night: ライト picked → F shows it', s.gadget.id === 'flashlight' && !!u.gadget, { g: s.gadget, u: ids(u) });
    if (u.gadget) {
      await tapId('gadget');
      await room.advance(0.5);
      await settle(0.2);
      s = await S();
      u = await ui();
      check('night: tap F ライト → light on (lit)', s.gadget.active && / on/.test(u.gadget.cls), s.gadget);
      await shot('night_flashlight');
      await tapId('gadget');
      await room.advance(0.4);
    }
    await room.goto('night');
    await rideTo('car', 'car');
    if ((await ui()).ride) await enter();
    s = await S();
    const l0 = s.vehicle && s.vehicle.lightsMode;
    const fan = await openMore();
    u = await ui();
    check('night: ⋯ in the car — 視点 ラジオ ライト… (car set)', fan.includes('fan-view') && fan.includes('fan-radio') && fan.includes('fan-lights') && !fan.includes('fan-crouch'), fan);
    await shot('car_fan');
    await closeMore();
    await fanTap('lights');
    await room.advance(0.4);
    s = await S();
    check('night: ⋯ ライト switches the car lights', s.vehicle && s.vehicle.lightsMode !== l0, { l0, v: s.vehicle });
    if (s.vehicle && !s.vehicle.lights) {
      await fanTap('lights');
      await room.advance(0.4);
    }
    await pressFor('throttle', 1.5, { during: async () => shot('night_car') });
    await pressFor('brake', 2);
    await leave();
  });

  // ------------------------------------------------------------------ ⋯: fan, slide-pick, pin, unsupported, help
  await part('more', async () => {
    console.log('# more');
    await room.reset();
    await settle(0.4);
    const fan = await openMore();
    check('more: tap ⋯ opens the fan (9 items on foot)', fan.length === 9, fan);
    await shot('more_fan');
    await room.recordPresses();
    await tapId('fan-view');
    await room.advance(0.3);
    check('more: 視点 → camera (G.input)', (await room.presses()).includes('camera'));
    let u = await ui();
    check('more: the fan closes after a pick', !ids(u).some((k) => /^fan-/.test(k)), ids(u));
    // the backdrop closes it too
    await openMore();
    await closeMore();
    await wait(100);
    u = await ui();
    check('more: a tap outside closes the fan', !ids(u).some((k) => /^fan-/.test(k)), ids(u));
    // press ⋯ and slide onto しゃがむ, lift = pick
    await openMore();
    const cb = await room.box(room.skinEl('fan-crouch'));
    await closeMore();
    const mb = await room.box(room.skinEl('more'));
    await room.touch.start(90, mb.cx, mb.cy);
    for (let i = 1; i <= 6; i++) {
      await room.touch.move(90, mb.cx + ((cb.cx - mb.cx) * i) / 6, mb.cy + ((cb.cy - mb.cy) * i) / 6);
      await wait(60);
    }
    await room.touch.end(90);
    await room.advance(0.4);
    let s = await S();
    check('more: press ⋯ and slide to しゃがむ → crouches (one gesture)', s.crouching, s.crouching);
    await fanTap('crouch');
    await room.advance(0.3);
    check('more: しゃがむ again → stands', !(await S()).crouching);
    // pin: hold an item 0.6 s → E
    await openMore();
    const cb2 = await room.box(room.skinEl('fan-crouch'));
    await room.hold(cb2.cx, cb2.cy, 750, { id: 91 });
    await settle(0.3);
    u = await ui();
    check('more: hold しゃがむ in the fan → pinned to E', u.pin && u.pin.slot === 'E' && u.pin.label === 'しゃがむ' && /E にピン留め/.test(u._toast), { pin: u.pin, toast: u._toast });
    await tapId('pin');
    await room.advance(0.4);
    s = await S();
    await settle(0.1);
    u = await ui();
    check('more: tap E → crouches; E reads しゃがみ中 (lit)', s.crouching && u.pin && u.pin.label === 'しゃがみ中' && / on/.test(u.pin.cls), { c: s.crouching, pin: u.pin });
    await shot('pin_E');
    await tapId('pin');
    await room.advance(0.4);
    check('more: tap E again → stands', !(await S()).crouching);
    const kept = await room.page.evaluate(() => {
      try {
        return JSON.parse(localStorage.getItem('mugen.uitest.D') || '{}').pinFoot;
      } catch (_) {
        return 'blocked';
      }
    });
    check('more: the pin is remembered (this browser)', kept === 'crouch', kept);
    await holdId('pin', 750);
    await settle(0.2);
    check('more: long-press E → unpinned', !(await ui()).pin, ids(await ui()));
    // unsupported in this test: フォト, アイテム
    await fanTap('photo');
    u = await ui();
    check('more: フォト → 「このテストでは未対応」', /未対応/.test(u._toast), u._toast);
    await settle(0.8);
    await fanTap('items');
    u = await ui();
    check('more: アイテム → 「このテストでは未対応」', /未対応/.test(u._toast), u._toast);
    // エモート: the game's emote wheel
    await fanTap('emote');
    await wait(300);
    await room.advance(0.2);
    const em = await wheelOpen();
    check('more: エモート opens the game emote wheel', em);
    await shot('more_emote');
    await closeWheel();
    await settle(0.3);
    const help = await room.help();
    check('more: ？ lists the controls and the slots now', help.length >= 8 && help.some((l) => /今：P＝/.test(String(l))), help.slice(-2));
  });

  // ------------------------------------------------------------------ switching UI mid-drive
  await part('switch', async () => {
    console.log('# switch');
    await room.reset();
    await room.goto('car');
    await rideTo('car', 'car');
    await enter();
    const tb = await room.box(room.skinEl('throttle'));
    await room.touch.start(80, tb.cx, tb.cy);
    await stick(-40, 0);
    await room.advance(1.5);
    await room.setSkin('now');
    const fed = await room.fed();
    const s = await S();
    check('switch: mid-drive (two thumbs down) → 今: nothing held, still driving', fed.held.length === 0 && fed.skinHeld.length === 0 && Object.keys(fed.skinAxes).length === 0 && s.inVehicle, fed);
    await room.touch.end(80);
    await room.release(1);
    await room.setSkin('D');
    await room.advance(0.4);
    await settle(0.2);
    const u = await ui();
    check('switch: back to D in the car — the car set shows again', u.throttle && u.brake && u.exit, ids(u));
    await pressFor('brake', 2.5);
    await leave();
  });

  check('geometry ' + tag + ': at all ' + geom.shots + ' screenshots every control ≥ 44 px, none overlap, all inside, top 150 px free', geom.shots > 0 && geom.bad.length === 0, geom.bad.slice(0, 6));
  const errs = (await room.errors()).slice(errorsBefore);
  check('no game / console errors', errs.length === 0, errs.slice(0, 5));
  const failed = checks.filter((c) => !c.ok);
  return { size: tag, total: checks.length, passed: checks.length - failed.length, failed: failed.map((c) => c.name + ' ' + JSON.stringify(c.detail)), shots };
}
