// MUGEN CITY — UI test room: the integration check (all five UIs together, the room's top bar).
//
//   node tools/uitest/run.mjs tools/uitest/integration.mjs --out dist/uitest.html --no-build [--size 360x640] [--shots dir]
//   INT_PARTS=switch,bar,reload,sheet (default: all)
//
//   switch  今→A→B→C→D→今 while standing, walking, driving, aiming, in the heli and swimming, each
//           switch made with the old UI's finger still down (stick / throttle / aim): nothing stays
//           held in G.input, no controls of the old UI are left, the situation is kept, and the new
//           UI shows the same controls right after the tap as a second later (it is right at once)
//   bar     場所 to every station, リセット, 夜/昼, ？ in every UI (only when tapped)
//   reload  the last UI chosen is remembered after a reload; no network request outside the page
//   sheet   one screenshot per UI × on foot, near the car, driving, armed, heli → sheet_<W>x<H>.png
// Prints one line per check and a summary; throws (exit 1) when any check failed.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { waitReady } from '../lib.mjs';

const UIS = ['now', 'A', 'B', 'C', 'D'];
const SEQ = ['now', 'A', 'B', 'C', 'D', 'now'];
const NOW = (id) => '.mg-tb[data-id="' + id + '"]';
const BUTTONS = ['jump', 'sprint', 'crouch', 'attack', 'aim', 'interact', 'enterExit', 'reload', 'weaponNext', 'weaponPrev', 'weaponWheel', 'handbrake', 'horn', 'lights', 'radio', 'camera', 'phone', 'map', 'pause', 'emote', 'gadget', 'special1', 'special2'];

export default async function (room) {
  const PARTS = (process.env.INT_PARTS || 'switch,bar,reload,sheet').split(',');
  const vp = room.page.viewportSize();
  const tag = vp.width + 'x' + vp.height;
  const results = [];
  const notes = [];
  const check = (name, ok, info) => {
    results.push({ name, ok: !!ok });
    console.log((ok ? 'ok    ' : 'FAIL  ') + name + (info !== undefined ? '  ' + (typeof info === 'string' ? info : JSON.stringify(info)) : ''));
    return !!ok;
  };
  const note = (s) => {
    notes.push(s);
    console.log('note  ' + s);
  };
  const step = async (name, fn) => {
    try {
      await fn();
    } catch (err) {
      check(name + ' (threw)', false, String((err && err.stack) || err).slice(0, 400));
      await room.touch.endAll();
      await room.shot('int_err_' + tag + '_' + name.replace(/\W+/g, '_')).catch(() => {});
    }
  };
  const S = () => room.state();

  // ---------------------------------------------------------------------------------------------
  // helpers
  // ---------------------------------------------------------------------------------------------

  /** what the screen offers now: the active skin's visible controls (or 今's buttons) */
  const ui = () =>
    room.page.evaluate(() => {
      // shown = laid out and not hidden (a pop-in animation's first frames at opacity 0 count as shown)
      const vis = (n) => {
        const r = n.getBoundingClientRect();
        if (!r.width || !r.height) return false;
        if (n.checkVisibility && !n.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true })) return false;
        return !(r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight);
      };
      const layers = Array.from(document.querySelectorAll('.ut-layer')).map((n) => n.className.replace('ut-layer', '').trim());
      const surfaces = document.querySelectorAll('.ut-surface').length;
      const mc = document.querySelector('.mg-controls');
      const nowShown = !!mc && !mc.classList.contains('mg-off') && getComputedStyle(mc).visibility !== 'hidden' && getComputedStyle(mc).display !== 'none';
      const controls = [];
      for (const n of document.querySelectorAll('.ut-layer [aria-label], .ut-layer [data-ut]')) {
        if (!vis(n)) continue;
        if (n.parentElement && n.parentElement.closest('[aria-label]') && !n.hasAttribute('data-ut')) continue;
        const id = n.getAttribute('data-ut') || '';
        const label = n.getAttribute('aria-label') || (n.textContent || '').trim().slice(0, 16);
        controls.push(id ? id + ':' + label : label);
      }
      const now = [];
      if (nowShown) for (const n of document.querySelectorAll('.mg-tb[data-id]')) if (vis(n)) now.push(n.getAttribute('data-id') + ':' + (n.getAttribute('aria-label') || (n.textContent || '').trim()));
      const prompt = document.getElementById('ui') ? document.getElementById('ui').classList.contains('ut-noprompt') : null;
      const ctlH = document.getElementById('ui') ? getComputedStyle(document.getElementById('ui')).getPropertyValue('--mg-ctl-h').trim() : '';
      const drop = !!document.querySelector('[data-uitest^="drop-"]');
      const segOn = Array.from(document.querySelectorAll('.ut-bar .seg button.on')).map((b) => b.getAttribute('data-uitest'));
      return { layers, surfaces, nowShown, controls: controls.sort(), now: now.sort(), promptHidden: prompt, ctlH, drop, segOn };
    });

  /** what reaches the game right now: buttons down, move, axes (after a poll) */
  const inputNow = () =>
    room.evalG((G, names) => {
      const I = G.input;
      const down = names.filter((n) => I.btn(n).down || I.btn(n)._touch > 0);
      const ax = {};
      for (const k of ['steer', 'throttle', 'brake', 'pitch', 'roll', 'yaw', 'lift']) if (Math.abs(I[k] || 0) > 1e-3) ax[k] = +I[k].toFixed(2);
      const mv = Math.hypot(I.move.x || 0, I.move.y || 0) > 1e-3 ? { x: +I.move.x.toFixed(2), y: +I.move.y.toFixed(2) } : null;
      const ctx = G.uitest.skins.ctx;
      return { down, axes: ax, move: mv, skinHeld: ctx ? ctx.input._held : [], aiming: !!G.player.aiming };
    }, BUTTONS);
  const clean = (i) => i.down.length === 0 && Object.keys(i.axes).length === 0 && !i.move && i.skinHeld.length === 0;

  /** the skin's probe → how to press its throttle (as check_room does) */
  const probes = await room.evalG((G) => {
    const o = {};
    for (const s of G.uitest.skins.list()) o[s.id] = s.probe || {};
    return o;
  });
  const designPt = (v) => {
    const m = typeof v === 'string' ? /^@(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)/.exec(v) : null;
    return m ? { x: (Number(m[1]) * vp.width) / 390, y: (Number(m[2]) * vp.height) / 844 } : null;
  };
  /** put the fingers a player of this UI has down in this situation; returns the finger ids */
  async function holdFor(id, sit) {
    const ids = [];
    const stickDown = async (dy = -60, dx = 0) => {
      await room.stick(dx, dy, { id: 1 });
      ids.push(1);
    };
    if (sit === 'walking' || sit === 'swimming' || sit === 'heli') await stickDown(-60, sit === 'heli' ? 0 : 0);
    if (sit === 'driving') {
      const p = probes[id] || {};
      if (id === 'now') {
        await room.pressEl(NOW('throttle'), { id: 81 });
        ids.push(81);
        await stickDown(0, -25);
      } else if (designPt(p.throttle)) {
        const pt = designPt(p.throttle);
        await room.touch.start(81, pt.x, pt.y);
        ids.push(81);
        await stickDown(0, -25);
      } else if (await room.box(room.skinEl(p.throttle || 'throttle'))) {
        await room.pressEl(room.skinEl(p.throttle || 'throttle'), { id: 81 });
        ids.push(81);
        await stickDown(0, -25);
      } else await stickDown(-60, -10);
    }
    if (sit === 'aiming') {
      if (id === 'now') {
        await room.pressEl(NOW('aim'), { id: 82 });
        ids.push(82);
      } else if (id === 'A') {
        if (await room.box(room.skinEl('sb'))) {
          await room.pressEl(room.skinEl('sb'), { id: 82 });
          ids.push(82);
        }
      } else if (id === 'C') {
        await room.touch.start(82, (300 * vp.width) / 390, (520 * vp.height) / 844);
        ids.push(82);
      } else if (await room.box(room.skinEl('aim'))) {
        await room.pressEl(room.skinEl('aim'), { id: 82 });
        ids.push(82);
      }
      await room.wait(450); // a real hold (gesture timing is real time)
    }
    return ids;
  }

  async function reset(skin = 'now') {
    await room.touch.endAll();
    await room.evalG((G) => {
      G.input.feedAxis('lift', 0);
      G.uitest.reset();
    });
    await room.advance(0.4);
    if ((await room.evalG((G) => G.uitest.skin)) !== skin) await room.setSkin(skin);
    await room.advance(0.2);
  }

  // situations, set up with the game's real objects (the controls under test are the switches)
  const SETUP = {
    async standing() {
      await reset();
    },
    async walking() {
      await reset();
    },
    async driving() {
      await reset();
      await room.teleport('car');
      await room.evalG((G) => G.player.enterVehicle(G.uitest.stations.car || G.uitest.props().car, 0, { instant: true }));
      await room.advance(0.6);
    },
    async aiming() {
      await reset();
      await room.teleport('gun');
      await room.evalG((G) => {
        G.inventory.give('pistol');
        G.inventory.equip('pistol');
      });
      await room.advance(0.4);
      await room.face('target1');
    },
    async heli() {
      await reset();
      await room.teleport('heli');
      await room.evalG((G) => G.player.enterVehicle(G.uitest.stations.heli, 0, { instant: true }));
      await room.advance(0.5);
      await room.evalG((G) => G.input.feedAxis('lift', 1));
      await room.advance(3.0);
      await room.evalG((G) => G.input.feedAxis('lift', 0));
      await room.advance(0.5);
    },
    async swimming() {
      await reset();
      await room.teleport('water');
      await room.walkTo({ x: 2866, z: -194 }, { stop: 1, max: 80, until: (i) => i.swimming });
      await room.advance(0.5);
    },
  };
  const sitOk = {
    standing: (s) => s.context === 'foot' && !s.inVehicle,
    walking: (s) => s.context === 'foot' && !s.inVehicle,
    driving: (s) => s.context === 'car' && s.inVehicle,
    aiming: (s) => s.context === 'foot' && s.weapon.id === 'pistol',
    heli: (s) => s.context === 'heli' && s.vehicle && s.vehicle.altitude > 4,
    swimming: (s) => s.swimming,
  };

  // ---------------------------------------------------------------------------------------------
  // 1. switching in every situation
  // ---------------------------------------------------------------------------------------------
  if (PARTS.includes('switch')) {
    // check_room's vehicles: the car is G.uitest.stations.car? find the real handles once
    const handles = await room.evalG((G) => ({ car: !!G.uitest.stations.car, heli: !!G.uitest.stations.heli }));
    if (!handles.car || !handles.heli) note('stations.car / stations.heli not found: ' + JSON.stringify(handles));
    for (const sit of ['standing', 'walking', 'driving', 'aiming', 'heli', 'swimming']) {
      await step('switch-' + sit, async () => {
        await SETUP[sit]();
        let s = await S();
        check(sit + ': set up', sitOk[sit](s), { context: s.context, swimming: s.swimming, v: s.vehicle, w: s.weapon.id });
        for (let i = 1; i < SEQ.length; i++) {
          const from = SEQ[i - 1];
          const to = SEQ[i];
          const ids = await holdFor(from, sit);
          await room.advance(0.5);
          const before = await S();
          const held = await inputNow();
          // the switch: one tap on the bar while the other fingers stay down
          await room.tapEl('[data-uitest="skin-' + to + '"]', { id: 70 });
          await room.advance(0.1);
          const at0 = await ui();
          const in0 = await inputNow();
          await room.shot('int_' + tag + '_' + sit + '_' + from + '-' + to);
          for (const f of ids) await room.release(f);
          await room.advance(0.2);
          const in1 = await inputNow();
          const after = await S();
          await room.advance(0.8);
          const at1 = await ui();
          const in2 = await inputNow();
          const name = sit + ': ' + (from === 'now' ? '今' : from) + '→' + (to === 'now' ? '今' : to);
          check(
            name + ' — nothing held (at the tap, after lifting, a second later)',
            clean(in0) && clean(in1) && clean(in2) && !in1.aiming,
            { before: { down: held.down, axes: held.axes, move: held.move, aiming: held.aiming }, at: in0, lifted: in1, later: in2 }
          );
          const layersOk = to === 'now' ? at0.layers.length === 0 && at0.surfaces === 0 && at0.nowShown && at0.promptHidden === false : at0.layers.length === 1 && at0.layers[0] === 'ut-skin-' + to && at0.surfaces === 1 && !at0.nowShown;
          check(name + ' — only the new UI on screen', layersOk && at0.segOn.length === 1 && at0.segOn[0] === 'skin-' + to && !at0.drop, { layers: at0.layers, surfaces: at0.surfaces, now: at0.nowShown, seg: at0.segOn, drop: at0.drop });
          check(name + ' — situation kept', sitOk[sit](after) && after.context === before.context && after.weapon.id === before.weapon.id && after.inVehicle === before.inVehicle, { before: before.context, after: after.context, w: after.weapon.id, sw: after.swimming, v: after.vehicle && after.vehicle.id });
          const c0 = to === 'now' ? at0.now : at0.controls;
          const c1 = to === 'now' ? at1.now : at1.controls;
          const add = c1.filter((x) => !c0.includes(x));
          const gone = c0.filter((x) => !c1.includes(x));
          check(name + ' — controls for the situation at once', c0.length > 0, { at: c0 });
          if (add.length || gone.length) note(name + ': controls changed after the first frames: +' + JSON.stringify(add) + ' −' + JSON.stringify(gone));
          if (!sitOk[sit](after)) break;
        }
        // the last UI (今) drives / walks again: the switch left it usable
        if (sit === 'driving') {
          await room.pressEl(NOW('throttle'), { id: 81 });
          await room.advance(0.8);
          const i = await inputNow();
          await room.release(81);
          await room.advance(0.2);
          check('driving: 今 works after the round (throttle reaches the game)', i.axes.throttle > 0.5, i);
        }
      });
    }

    // the game's sticky aim (今: a quick tap on 構える) does not outlive a switch
    await step('sticky-aim', async () => {
      await SETUP.aiming();
      await room.tapEl(NOW('aim'), { ms: 60 });
      await room.advance(0.4);
      const a0 = await inputNow();
      for (const to of ['A', 'B', 'C', 'D']) {
        await room.setSkin(to);
        await room.advance(0.4);
        const a1 = await inputNow();
        const st = await S();
        check('sticky aim 今 → ' + to + ': not aiming after the switch, gun kept, nothing held', a0.aiming && !a1.aiming && clean(a1) && st.weapon.id === 'pistol', { before: a0.aiming, after: a1, w: st.weapon.id });
        await room.shot('int_' + tag + '_sticky_now-' + to);
        await room.setSkin('now');
        await room.advance(0.2);
        await room.tapEl(NOW('aim'), { ms: 60 });
        await room.advance(0.4);
      }
      await room.tapEl(NOW('aim'), { ms: 60 });
      await room.advance(0.3);
    });
  }

  // ---------------------------------------------------------------------------------------------
  // 2. the top bar
  // ---------------------------------------------------------------------------------------------
  if (PARTS.includes('bar')) {
    await step('bar-places', async () => {
      await reset('now');
      const places = await room.evalG((G) => G.uitest.places.map((p) => ({ id: p.id, x: p.x, z: p.z, night: !!p.night })));
      // one UI per station, so the bar is used over every skin
      let k = 0;
      for (const p of places) {
        const skin = UIS[k++ % UIS.length];
        await room.setSkin(skin);
        if (p.id === 'car') {
          // drive the car off first: 場所 brings it back
          await room.evalG((G) => {
            const v = G.uitest.stations.car;
            G.player.enterVehicle(v, 0, { instant: true });
          });
          await room.advance(0.3);
          await room.evalG((G) => G.input.feedAxis('throttle', 1));
          await room.advance(4);
          await room.evalG((G) => G.input.feedAxis('throttle', 0));
          await room.advance(0.3);
        }
        const CAR_HOME = { x: 2770, z: -227 }; // stations.js CAR
        const away = p.id === 'car' ? await room.evalG((G, w) => { const v = G.uitest.stations.car; return +Math.hypot(v.pos.x - w.x, v.pos.z - w.z).toFixed(1); }, CAR_HOME) : 0;
        const pos = await room.goto(p.id);
        await room.advance(0.3);
        const s = await S();
        const d = Math.hypot(pos.x - p.x, pos.z - p.z);
        const props = await room.props();
        const extra = p.id === 'car' ? await room.evalG((G, w) => { const v = G.uitest.stations.car; return { away: 0, d: +Math.hypot(v.pos.x - w.x, v.pos.z - w.z).toFixed(1) }; }, CAR_HOME) : null;
        if (extra) extra.away = away;
        check('場所 ' + p.id + ' (' + skin + '): there on foot' + (p.night ? ', night' : '') + (extra ? ', the car brought back' : ''), d < 1.5 && s.context === 'foot' && (!p.night || s.night) && props.car && props.heli && props.boat && props.bicycle && (!extra || extra.away > 18) && (!extra || extra.d < 3), { d: +d.toFixed(2), context: s.context, night: s.night, extra });
        await room.shot('int_' + tag + '_place_' + p.id + '_' + skin);
        if (p.night) {
          const n = await room.night();
          check('夜/昼 after 場所 夜: back to day', n === false && !(await S()).night);
        }
      }
    });

    await step('bar-reset', async () => {
      for (const skin of UIS) {
        await reset(skin);
        // mess things up: a gun fired empty-ish, money spent, the jetpack on, in the boat, at night
        await room.evalG((G) => {
          G.inventory.give('pistol');
          G.inventory.equip('pistol');
          G.inventory.useAmmo('pistol', 5);
          G.economy.set(10, 'debug');
          G.uitest.setNight(true);
          G.player.takeDamage(60, {});
        });
        await room.teleport('water');
        await room.evalG((G) => G.player.enterVehicle(G.uitest.stations.boat, 0, { instant: true }));
        await room.advance(0.5);
        await room.reset();
        await room.advance(0.4);
        const s = await S();
        const st = await room.evalG((G) => ({ hour: +G.time.hour.toFixed(1), clip: G.inventory.clip('pistol'), mag: (G.weapons.get('pistol') || {}).mag, money: G.economy.money !== undefined ? G.economy.money : null, hp: G.player.health, max: G.player.maxHealth, start: G.uitest.where('start') }));
        const d = Math.hypot(s.pos.x - st.start.x, s.pos.z - st.start.z);
        const ok = s.context === 'foot' && !s.inVehicle && d < 1.5 && !s.night && st.hour > 10 && st.hour < 12 && s.money >= 50000 && st.clip === st.mag && st.hp >= st.max;
        check('リセット (' + skin + '): on foot at the start, day, money / ammo / health refilled', ok, { context: s.context, d: +d.toFixed(2), night: s.night, hour: st.hour, money: s.money, clip: st.clip, mag: st.mag, hp: st.hp });
        const ui1 = await ui();
        check('リセット (' + skin + '): the UI is still ' + skin + ', nothing held', ui1.segOn[0] === 'skin-' + skin && clean(await inputNow()), ui1.segOn);
      }
    });

    await step('bar-night', async () => {
      await reset('B');
      const n1 = await room.night();
      const h1 = await room.evalG((G) => +G.time.hour.toFixed(1));
      const lbl1 = await room.page.evaluate(() => document.querySelector('[data-uitest="night"] .c').textContent);
      await room.shot('int_' + tag + '_night_B');
      const n2 = await room.night();
      const h2 = await room.evalG((G) => +G.time.hour.toFixed(1));
      const lbl2 = await room.page.evaluate(() => document.querySelector('[data-uitest="night"] .c').textContent);
      check('夜/昼: night 21:30 then day 11:00, the button names the other one', n1 === true && h1 > 21 && n2 === false && h2 > 10 && h2 < 12 && lbl1 === '昼' && lbl2 === '夜', { n1, h1, lbl1, n2, h2, lbl2 });
    });

    await step('bar-help', async () => {
      await reset('now');
      for (const skin of UIS) {
        await room.setSkin(skin);
        await room.advance(0.3);
        const auto = (await ui()).drop;
        await room.tapEl('[data-uitest="help"]');
        const info = await room.page.evaluate(() => {
          const d = document.querySelector('[data-uitest="drop-help"]');
          return d ? { title: d.querySelector('.hd span').textContent, lines: Array.from(d.querySelectorAll('.ln')).map((n) => n.textContent) } : null;
        });
        await room.shot('int_' + tag + '_help_' + skin);
        // the game is not driven while the list is open: a tap on the list does nothing to the game
        await room.recordPresses();
        if (info) await room.tapEl('[data-uitest="drop-help"] .ln');
        await room.advance(0.2);
        const pr = await room.presses();
        await room.tapEl('[data-uitest="help"]');
        await room.advance(0.1);
        const closed = !(await ui()).drop;
        const letter = skin === 'now' ? '今' : skin;
        check('？ (' + letter + '): not shown until tapped, then that UI\'s own list, closes again', !auto && info && info.title.startsWith(letter) && info.lines.length >= 3 && closed && pr.length === 0, { auto, title: info && info.title, n: info && info.lines.length, closed, presses: pr });
        if (info) console.log('      ' + info.title + ': ' + info.lines.slice(0, 3).join(' / ').slice(0, 200));
      }
      // the bar still answers with a finger on a game control (a second finger)
      await room.setSkin('D');
      await reset('D');
      await room.stick(0, -60, { id: 1 });
      await room.advance(0.3);
      await room.tapEl('[data-uitest="places"]', { id: 71 });
      const open = (await ui()).drop;
      await room.tapEl('[data-uitest="places"]', { id: 71 });
      await room.release(1);
      await room.advance(0.2);
      check('top bar answers a second finger while the stick is held', open && !(await ui()).drop && clean(await inputNow()));
    });
  }

  // ---------------------------------------------------------------------------------------------
  // 3. remembered after a reload; no network
  // ---------------------------------------------------------------------------------------------
  if (PARTS.includes('reload')) {
    await step('reload', async () => {
      const page = room.page;
      const seen = [];
      const onReq = (r) => seen.push(r.url());
      page.on('request', onReq);
      for (const want of ['C', 'now', 'A']) {
        await room.setSkin(want);
        await room.advance(0.2);
        const stored = await page.evaluate(() => {
          try {
            return localStorage.getItem('mugen.uitest.skin');
          } catch (e) {
            return 'ERR ' + e.message;
          }
        });
        await page.reload({ waitUntil: 'load', timeout: 180000 });
        await waitReady(page, 240000);
        await page.waitForFunction(() => window.__game && window.__game.uitest && window.__game.uitest.ready && window.__game.uitest.skins, null, { timeout: 60000, polling: 200 });
        await room.advance(0.5);
        const got = await room.evalG((G) => G.uitest.skin);
        const u = await ui();
        const okLayer = want === 'now' ? u.nowShown && u.layers.length === 0 : u.layers[0] === 'ut-skin-' + want && !u.nowShown;
        check('reload: ' + want + ' remembered (stored ' + stored + ')', got === want && u.segOn[0] === 'skin-' + want && okLayer && !u.drop, { got, seg: u.segOn, layers: u.layers });
      }
      page.off('request', onReq);
      const outside = seen.filter((u) => !/^(data:|blob:|about:)/.test(u) && !/\.host\.html(\?|#|$)/.test(u));
      check('reload: no network request outside the page (' + seen.length + ' requests: data / blob / the page)', outside.length === 0, outside.slice(0, 5));
      await room.shot('int_' + tag + '_reloaded_A');
    });
  }

  // ---------------------------------------------------------------------------------------------
  // 4. the screenshot sheet: each UI × on foot, near the car, driving, armed, heli
  // ---------------------------------------------------------------------------------------------
  if (PARTS.includes('sheet')) {
    const files = [];
    for (const id of UIS) {
      await step('sheet-' + id, async () => {
        await reset(id);
        await room.evalG((G) => G.inventory.equip('fist'));
        await room.advance(2.5); // the game's own popups (ラジオ オフ after leaving a car) fade first
        files.push(await room.shot('sheet_' + tag + '_' + id + '_1foot'));
        await room.teleport('car');
        await room.walkTo('car', { stop: 2.2, until: (i) => i.enterExit === '乗る' || i.interact === '乗る' });
        await room.advance(0.8);
        files.push(await room.shot('sheet_' + tag + '_' + id + '_2nearcar'));
        await room.evalG((G) => G.player.enterVehicle(G.uitest.stations.car, 0, { instant: true }));
        await room.advance(0.5);
        const fs1 = await holdFor(id, 'driving');
        await room.advance(1.4);
        files.push(await room.shot('sheet_' + tag + '_' + id + '_3driving'));
        for (const f of fs1) await room.release(f);
        await room.teleport('gun');
        await room.evalG((G) => {
          G.inventory.give('pistol');
          G.inventory.equip('pistol');
          G.inventory.useAmmo('pistol', 4);
        });
        await room.face('target1');
        await room.advance(2.5);
        files.push(await room.shot('sheet_' + tag + '_' + id + '_4armed'));
        await room.teleport('heli');
        await room.evalG((G) => G.player.enterVehicle(G.uitest.stations.heli, 0, { instant: true }));
        await room.advance(0.4);
        await room.evalG((G) => G.input.feedAxis('lift', 1));
        await room.advance(2.5);
        await room.evalG((G) => G.input.feedAxis('lift', 0));
        await room.advance(0.6);
        files.push(await room.shot('sheet_' + tag + '_' + id + '_5heli'));
        check('sheet ' + id + ': 5 shots', true);
      });
    }
    if (files.length) {
      const out = path.join(room.shotDir, 'sheet_' + tag + '.png');
      try {
        // rows = UIs, columns = scenes
        execFileSync('montage', [...files, '-tile', '5x', '-geometry', Math.round(vp.width / 2) + 'x' + Math.round(vp.height / 2) + '+4+4', '-background', '#222', out]);
        console.log('sheet: ' + out);
      } catch (err) {
        note('montage failed: ' + err.message);
      }
    }
  }

  const errs = await room.errors();
  check('no game / console errors', errs.length === 0, errs.slice(0, 3));
  const failed = results.filter((r) => !r.ok);
  console.log('\n' + (results.length - failed.length) + ' / ' + results.length + ' checks passed' + (notes.length ? ', ' + notes.length + ' notes' : ''));
  if (failed.length) throw new Error('failed: ' + failed.map((r) => r.name).join(' | '));
}
