// UI module scenario (ARCHITECTURE §18 + addenda): G.ui API (confirm, wheel, hint, subtitle,
// loading, banners, feed), HUD state (money counting, wanted stars, vehicle block), radar + full
// map (tap = waypoint, pinch zoom, POI card), 3D markers, and real multi-touch through CDP touch
// events: joystick + look drag + button at the same time, hold-to-open weapon wheel with
// drag-select, vehicle pedals, steering buttons, left-handed mirror, heli collective slider.
// HUD layout model: banner(null), activity kicker, registerIcon, hint contexts / clearHints, toast
// cap + stagger + merge, and pairwise rect checks of the visible HUD blocks during a race intro
// (held area banner, radio, subtitle, objective, taxi meter, activity panel, wanted stars) and in
// a helicopter with the job chip on touch.
import { collectLayout } from '../shot.d/hud_layout.mjs';

export const timeout = 360;

export default async (page, h) => {
  const cdp = await page.context().newCDPSession(page);
  /** active touch points (id → {x, y}); every dispatch sends the whole active set */
  const fingers = new Map();
  const send = (type) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: [...fingers.entries()].map(([id, p]) => ({ x: p.x, y: p.y, id, radiusX: 3, radiusY: 3, force: 1 })),
    });
  const down = async (id, x, y) => {
    fingers.set(id, { x, y });
    await send('touchStart');
  };
  const move = async (id, x, y) => {
    fingers.set(id, { x, y });
    await send('touchMove');
  };
  const up = async (id) => {
    fingers.delete(id);
    await send('touchEnd');
  };
  const advance = (s) => h.evalG((G, t) => G.debug.advance(t, { render: false }), s);
  /** centre of an on-screen control in viewport px */
  const btn = (id) =>
    h.evalG((G, i) => {
      const n = G.touch.button(i);
      if (!n || n.classList.contains('mg-hidden')) return null;
      const r = n.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, left: r.left };
    }, id);
  const frame = await h.evalG(() => {
    const r = document.getElementById('game').getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });

  // ---- API surface + panels ---------------------------------------------------------------------
  const api = await h.evalG(async (G) => {
    const U = G.ui;
    const out = {};
    // let the start-up district banner run out first
    G.debug.advance(3.5, { render: false });
    out.missing = ['wheel', 'confirm', 'hint', 'loading', 'subtitle', 'notify', 'banner', 'objective', 'prompt', 'dialog', 'listPanel', 'registerPanel', 'openPanel', 'closePanel', 'fade', 'setHudMode', 'speechBubble', 'floatText', 'registerPhoneApp'].filter(
      (f) => typeof U[f] !== 'function'
    );
    out.missingC = ['button', 'iconButton', 'row', 'list', 'card', 'grid', 'tabs', 'segmented', 'slider', 'toggle', 'stepper', 'progress', 'badge', 'chip', 'sheet', 'toast'].filter((f) => typeof U.c[f] !== 'function');
    out.icons = U.iconNames.length;
    out.touch = typeof G.touch.openWeaponWheel === 'function' && G.touch.enabled && G.touch.clusterHeight > 120 && document.getElementById('ui').classList.contains('mg-touch');
    out.ctlVar = parseFloat(getComputedStyle(U.root).getPropertyValue('--mg-ctl-h')) > 120;
    // confirm → Promise<boolean>
    let p = U.confirm('テスト用の確認です');
    out.confirmOpen = U.panelOpen === 'confirm' && G.input.context === 'menu';
    U.activeDialog.choose(0);
    out.confirmYes = (await p) === true && U.panelOpen === null;
    p = U.confirm({ title: '削除', text: '本当に削除しますか？', ok: '削除', cancel: 'やめる', danger: true });
    U.activeDialog.choose(1);
    out.confirmNo = (await p) === false && U.panelOpen === null && G.input.context === 'foot';
    // wheel: slow motion while open, disabled items refuse, select → onSelect + restore
    let picked = null;
    const scale0 = G.time.scale;
    const wh = U.wheel({
      title: 'テスト',
      items: [
        { id: 'a', label: 'エー', icon: 'star' },
        { id: 'b', label: 'ビー', icon: 'heart' },
        { id: 'c', label: 'シー', icon: 'bolt', disabled: true },
      ],
      onSelect: (id) => (picked = id),
    });
    out.wheelOpen = U.panelOpen === 'wheel' && G.time.scale < scale0 && document.querySelectorAll('.mg-wheel-item').length === 3;
    out.wheelDisabled = !wh.select('c') && U.panelOpen === 'wheel';
    wh.select('b');
    out.wheelPick = picked === 'b' && U.panelOpen === null && G.time.scale === scale0;
    // hint once per id, subtitle, loading card
    out.hint = U.hint('smoke_ui_hint', '一度だけのヒント') !== false && U.hint('smoke_ui_hint', '一度だけのヒント') === false;
    U.subtitle('テストの字幕です', { speaker: 'タカハシ', duration: 1 });
    const ld = U.loading({ title: '読み込み中' });
    ld.set(0.5, '地形を生成中');
    out.loading = !!document.querySelector('.mg-loading');
    ld.hide();
    // feed + banners + objective
    for (let i = 0; i < 6; i++) U.notify('通知テスト ' + i, { type: ['info', 'good', 'bad', 'money', 'hint', 'info'][i] });
    U.objective('とても長い目標テキスト：港の倉庫に向かい取引相手と合流せよ', { sub: '残り 02:45' });
    G.debug.advance(0.1, { render: false });
    out.toasts = document.querySelectorAll('.mg-toast').length;
    for (const style of ['area', 'mission', 'pass', 'fail', 'down', 'busted']) U.banner('バナー', 'サブ', { style, duration: 0.2 });
    G.debug.advance(0.5, { render: false });
    out.bannerGone = document.querySelector('.mg-banner').style.display === 'none';
    U.objective(null);
    // money counting + delta, wanted stars
    const m0 = G.economy.money;
    G.economy.add(12345, 'smoke');
    G.debug.advance(2.5, { render: false });
    const txt = document.querySelector('.mg-money').textContent.replace(/[^0-9]/g, '');
    out.money = Number(txt) === m0 + 12345;
    G.police.setLevel(4);
    G.debug.advance(0.3, { render: false });
    out.stars = document.querySelectorAll('.mg-wanted span.on').length === 4;
    G.police.setLevel(0);
    return out;
  });
  h.assert(api.missing.length === 0 && api.missingC.length === 0, 'ui API complete (missing ' + api.missing.concat(api.missingC).join(', ') + ')');
  h.assert(api.icons >= 120, 'icon set has ≥ 120 icons (' + api.icons + ')');
  for (const k of ['touch', 'ctlVar', 'confirmOpen', 'confirmYes', 'confirmNo', 'wheelOpen', 'wheelDisabled', 'wheelPick', 'hint', 'loading', 'bannerGone', 'money', 'stars']) h.assert(api[k] === true, 'ui: ' + k);
  h.assert(api.toasts >= 1 && api.toasts <= 4, 'feed shows 1..4 toasts at once (' + api.toasts + ')');

  // ---- multi-touch: joystick + look + jump at the same time ----------------------------------------
  const jump = await btn('jump');
  h.assert(!!jump, 'jump button visible on foot');
  const jx = frame.x + 70;
  const jy = frame.y + frame.h - 130;
  const lx = frame.x + frame.w * 0.5;
  const ly = frame.y + frame.h * 0.4;
  await advance(0.1);
  await down(1, jx, jy);
  await move(1, jx, jy - 60);
  await down(2, lx, ly);
  await move(2, lx + 40, ly + 10);
  await down(3, jump.x, jump.y);
  const multi = await h.evalG((G) => {
    G.debug.advance(1 / 60, { render: false });
    return { my: G.input.move.y, look: G.input.look.dx, jump: G.input.btn('jump').down, joy: G.touch.joystick.active };
  });
  await up(3);
  await up(2);
  await up(1);
  const after = await h.evalG((G) => {
    G.debug.advance(2 / 60, { render: false });
    return { my: G.input.move.y, jump: G.input.btn('jump').down, joy: G.touch.joystick.active };
  });
  h.assert(multi.my > 0.6 && multi.joy, 'joystick drives move.y while other fingers are down (' + multi.my.toFixed(2) + ')');
  h.assert(Math.abs(multi.look) > 0.01, 'look drag feeds the camera at the same time (' + multi.look.toFixed(3) + ')');
  h.assert(multi.jump === true, 'jump button held by the third finger');
  h.assert(after.my === 0 && after.jump === false && !after.joy, 'all controls released after lifting the fingers');

  // ---- tap-to-interact: a short tap emits tap:world ------------------------------------------------
  await h.evalG((G) => {
    window.__smokeTap = 0;
    window.__smokeTapOff = G.events.on('tap:world', () => window.__smokeTap++);
  });
  await down(4, lx, ly);
  await up(4);
  const tapped = await h.evalG((G) => {
    G.debug.advance(2 / 60, { render: false });
    window.__smokeTapOff();
    return window.__smokeTap;
  });
  h.assert(tapped === 1, 'short tap on the view → tap:world (' + tapped + ')');

  // ---- hold the weapon button → weapon wheel, slide to an item, release ---------------------------
  await h.evalG((G) => {
    for (const w of ['pistol', 'smg', 'shotgun']) G.debug.give(w);
    G.inventory.equip('fist');
  });
  const wbtn = await btn('weapon');
  h.assert(!!wbtn, 'weapon button visible');
  await down(5, wbtn.x, wbtn.y);
  await page.waitForTimeout(450);
  const wheelUp = await h.evalG((G) => G.ui.panelOpen === 'wheel');
  const target = await h.evalG(() => {
    const items = [...document.querySelectorAll('.mg-wheel-item')];
    const it = items.find((n) => !n.classList.contains('cur') && !n.classList.contains('disabled'));
    const r = it.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await move(5, (wbtn.x + target.x) / 2, (wbtn.y + target.y) / 2);
  await move(5, target.x, target.y);
  await up(5);
  const ww = await h.evalG((G) => {
    G.debug.advance(0.1, { render: false });
    return { open: G.ui.panelOpen, weapon: G.inventory.current, scale: G.time.scale, ctx: G.input.context };
  });
  h.assert(wheelUp, 'holding the weapon button opens the weapon wheel');
  h.assert(ww.open === null && ww.weapon !== 'fist' && ww.scale === 1 && ww.ctx === 'foot', 'slide-select on the wheel equips a weapon (' + JSON.stringify(ww) + ')');
  // a short tap cycles instead
  const w0 = ww.weapon;
  await down(5, wbtn.x, wbtn.y);
  await up(5);
  const w1 = await h.evalG((G) => {
    G.debug.advance(3 / 60, { render: false });
    return G.inventory.current;
  });
  h.assert(w1 !== w0, 'a short tap on the weapon button selects the next weapon');

  // ---- action pill follows setActionLabel ----------------------------------------------------------
  const pill = await h.evalG((G) => {
    G.input.setActionLabel('interact', { label: '話しかける', icon: 'chat', visible: true });
    const n = G.touch.button('interact');
    const shown = !n.classList.contains('mg-hidden') && n.textContent.includes('話しかける') && G.ui.root.classList.contains('mg-act-on');
    G.input.setActionLabel('interact', null);
    return shown && n.classList.contains('mg-hidden');
  });
  h.assert(pill, 'contextual action pill shows / hides with G.input.setActionLabel');

  // ---- car: pedals + joystick steering, steering-button mode ---------------------------------------
  await h.evalG((G) => {
    G.input.setContext('car');
    G.debug.advance(1 / 60, { render: false });
  });
  const gas = await btn('throttle');
  h.assert(!!gas && !!(await btn('brake')) && !!(await btn('handbrake')), 'car layout: throttle, brake, handbrake buttons');
  await down(6, gas.x, gas.y);
  await down(7, jx, jy);
  await move(7, jx + 70, jy);
  const car = await h.evalG((G) => {
    G.debug.advance(1 / 60, { render: false });
    return { t: G.input.throttle, s: G.input.steer };
  });
  await up(7);
  await up(6);
  h.assert(car.t === 1 && car.s > 0.6, 'throttle pedal + joystick steering together (' + JSON.stringify(car) + ')');
  await h.evalG((G) => {
    G.settings.set('steeringMode', 'buttons');
    G.debug.advance(1 / 60, { render: false });
  });
  const sl = await btn('steerL');
  h.assert(!!sl, 'steering buttons appear in steeringMode "buttons"');
  await down(8, sl.x, sl.y);
  const steer = await h.evalG((G) => {
    G.debug.advance(1 / 60, { render: false });
    return { s: G.input.steer, joy: !G.touch.joystick.active };
  });
  await up(8);
  h.assert(steer.s === -1, 'left steering button steers left (' + steer.s + ')');
  await h.evalG((G) => G.settings.set('steeringMode', 'joystick'));

  // ---- left-handed mirror --------------------------------------------------------------------------
  await h.evalG((G) => {
    G.input.setContext('foot');
    G.settings.set('leftHanded', true);
    G.debug.advance(1 / 60, { render: false });
  });
  const lh = await btn('attack');
  await h.evalG((G) => G.settings.set('leftHanded', false));
  const rh = await btn('attack');
  h.assert(lh && rh && lh.x < frame.x + frame.w / 2 && rh.x > frame.x + frame.w / 2, 'left-handed setting mirrors the button cluster');

  // ---- heli: collective slider springs back -------------------------------------------------------
  await h.evalG((G) => {
    G.input.setContext('heli');
    G.debug.advance(1 / 60, { render: false });
  });
  const sld = await btn('lift');
  h.assert(!!sld, 'heli layout has the collective slider');
  await down(9, sld.x, sld.y);
  await move(9, sld.x, sld.y - sld.h * 0.45);
  const lift1 = await h.evalG((G) => {
    G.debug.advance(1 / 60, { render: false });
    return G.input.lift;
  });
  await up(9);
  const lift2 = await h.evalG((G) => {
    G.debug.advance(1 / 60, { render: false });
    return G.input.lift;
  });
  h.assert(lift1 > 0.6 && lift2 === 0, 'collective up → lift, release → hover (' + lift1.toFixed(2) + ', ' + lift2 + ')');
  await h.evalG((G) => {
    G.input.setContext('foot');
    G.debug.advance(1 / 60, { render: false });
  });

  // ---- release QA (rel-touch): stick ring clearance, bicycle cluster, stale pill, tap-through ----
  // every button of every layout (hidden ones forced visible for the measurement) stays clear of the
  // idle joystick ring at 360 / 390 / 412 px, right- and left-handed; buttons that can show together
  // never overlap each other
  const vp0 = page.viewportSize();
  const ringHits = [];
  let bikeInfo = null;
  for (const [vw, vh] of [[360, 640], [360, 780], [390, 844], [412, 915]]) {
    await page.setViewportSize({ width: vw, height: vh });
    await page.waitForTimeout(150);
    for (const lh of [false, true]) {
      const r = await h.evalG((G, a) => {
        G.settings.set('leftHanded', a.lh);
        G.touch.relayout();
        const p = G.player;
        const hits = [];
        let bike = null;
        const ride = (id) => {
          if (p.vehicle) p.exitVehicle({ instant: true });
          const v = G.vehicles.spawn(id, { pos: { x: p.pos.x + 5, y: p.pos.y + 0.6, z: p.pos.z } });
          p.enterVehicle(v, 0, { instant: true, force: true });
          G.debug.advance(0.1, { render: false });
          return v;
        };
        for (const c of ['foot', 'car', 'bike', 'bicycle', 'boat', 'tank', 'heli', 'plane', 'ufo', 'passenger']) {
          let v = null;
          if (c === 'bicycle' || c === 'ufo') v = ride(c);
          else {
            if (p.vehicle) p.exitVehicle({ instant: true });
            G.input.setContext(c);
            G.debug.advance(1 / 60, { render: false });
          }
          const joy = document.querySelector('.mg-controls .mg-joy').getBoundingClientRect();
          const set = [...document.querySelectorAll('.mg-controls .mg-ctl-set')].find((n) => !n.classList.contains('mg-hidden'));
          const bs = [];
          for (const n of set ? set.querySelectorAll('.mg-tb') : []) {
            const was = n.classList.contains('mg-hidden');
            n.classList.remove('mg-hidden');
            const b = n.getBoundingClientRect();
            if (was) n.classList.add('mg-hidden');
            if (b.width) bs.push({ name: n.getAttribute('aria-label') + (was ? '(h)' : ''), b, was, pill: n.classList.contains('pill') });
          }
          const ov = (A, B) => Math.min(A.right, B.right) - Math.max(A.left, B.left) > 0.5 && Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top) > 0.5;
          if (!joy.width && c !== 'passenger') hits.push(c + ': no joystick ring');
          for (const x of bs) if (!x.pill && ov(x.b, joy)) hits.push(c + ': ' + x.name + ' × stick');
          for (let i = 0; i < bs.length; i++)
            for (let j = i + 1; j < bs.length; j++) if (!bs[i].pill && !bs[j].pill && !(bs[i].was && bs[j].was) && ov(bs[i].b, bs[j].b)) hits.push(c + ': ' + bs[i].name + ' × ' + bs[j].name);
          if (c === 'bicycle') {
            const hud = document.querySelector('.mg-hud');
            const gear = hud && hud.querySelector('.mg-gear');
            const nz = hud && hud.querySelector('.mg-vrow.nz');
            bike = {
              ctx: G.input.context,
              // 撃つ (drive-by) appears only while armed — the combat module's label, not the layout
              shown: bs.filter((x) => !x.was && !x.pill && !(x.name === '撃つ' && (G.input.getActionLabel('attack') || {}).visible)).map((x) => x.name).sort().join(','),
              gone: ['nitro', 'handbrake', 'radio', 'lights'].filter((id) => !G.touch.button(id)).length,
              gear: gear ? getComputedStyle(gear).display : 'none',
              nitro: nz ? getComputedStyle(nz).display : 'none',
            };
          }
          if (v) {
            p.exitVehicle({ instant: true });
            G.vehicles.despawn(v);
          }
        }
        G.input.setContext('foot');
        return { hits, bike };
      }, { lh });
      for (const x of r.hits) ringHits.push(vw + 'x' + vh + (lh ? ' LH ' : ' ') + x);
      if (r.bike && vw === 390 && !lh) bikeInfo = r.bike;
    }
  }
  await page.setViewportSize(vp0);
  await page.waitForTimeout(150);
  await h.evalG((G) => {
    G.settings.set('leftHanded', false);
    G.touch.relayout();
    G.debug.advance(1 / 60, { render: false });
  });
  h.assert(ringHits.length === 0, 'touch layouts: no button over the joystick ring or another button (foot/car/bike/bicycle/boat/tank/heli/plane/UFO/passenger × 4 sizes × handedness) ' + ringHits.slice(0, 8).join(' | '));
  h.assert(
    bikeInfo && bikeInfo.ctx === 'bike' && bikeInfo.shown === 'こぐ,ブレーキ,ベル,視点,降りる' && bikeInfo.gone === 4 && bikeInfo.gear === 'none' && bikeInfo.nitro === 'none',
    'bicycle: reduced cluster こぐ / ブレーキ / ベル / 降りる / 視点, no gear chip or nitro bar ' + JSON.stringify(bikeInfo)
  );

  // 乗る through the interaction: once seated the pill is gone (G.interaction.current === null) and a
  // camera drag starting where it was turns the camera
  const ride0 = await h.evalG((G) => {
    const p = G.player;
    G.input.setActionLabel('interact', null);
    const v = G.vehicles.spawn('sedan', { pos: { x: p.pos.x + Math.sin(p.yaw) * 3.2, y: p.pos.y + 0.6, z: p.pos.z + Math.cos(p.yaw) * 3.2 }, yaw: p.yaw + Math.PI / 2 });
    window.__smokeCar = v;
    G.debug.advance(0.6, { render: false });
    G.interaction.refresh();
    G.debug.advance(0.1, { render: false });
    const n = G.touch.button('interact');
    const r = n.getBoundingClientRect();
    return { cur: G.interaction.current && G.interaction.current.id, shown: !n.classList.contains('mg-hidden'), x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  const ride1 = await h.evalG((G) => {
    G.interaction.trigger();
    for (let i = 0; i < 30 && G.player.state !== 'vehicle'; i++) G.debug.advance(0.1, { render: false });
    G.debug.advance(0.5, { render: false });
    const n = G.touch.button('interact');
    return { state: G.player.state, ctx: G.input.context, cur: G.interaction.current, hidden: !n || n.classList.contains('mg-hidden'), act: G.ui.root.classList.contains('mg-act-on') };
  });
  const yaw0 = await h.evalG((G) => G.cameraRig.yaw);
  await down(13, ride0.x, ride0.y);
  await move(13, ride0.x - 40, ride0.y + 4);
  await move(13, ride0.x - 90, ride0.y + 8);
  const look = await h.evalG((G) => {
    G.debug.advance(1 / 60, { render: false });
    return { dx: G.input.look.dx };
  });
  await up(13);
  const yaw1 = await h.evalG((G) => {
    G.debug.advance(2 / 60, { render: false });
    return G.cameraRig.yaw;
  });
  h.assert(ride0.cur === 'enter' && ride0.shown, '乗る offered by the pill next to a parked car ' + JSON.stringify(ride0));
  h.assert(ride1.state === 'vehicle' && ride1.cur === null && ride1.hidden && !ride1.act, 'seated after 乗る: no stale interact pill while G.interaction.current is null ' + JSON.stringify(ride1));
  h.assert(Math.abs(look.dx) > 0.01 || Math.abs(yaw1 - yaw0) > 0.01, 'a drag starting where the pill was turns the camera (' + look.dx + ', ' + (yaw1 - yaw0).toFixed(3) + ')');
  await h.evalG((G) => {
    if (G.player.vehicle) G.player.exitVehicle({ instant: true });
    const v = window.__smokeCar;
    if (v) G.vehicles.despawn(v);
    window.__smokeCar = null;
    G.input.setContext('foot');
    G.debug.advance(0.3, { render: false });
  });

  // tap-through: the pill opens a list sheet on touch start; the click synthesised when the finger
  // lifts must not hit the row that now lies under it (5 real taps); a fresh tap and el.click() work
  await h.evalG((G) => {
    const p = G.player;
    const e = {
      type: 'prop',
      pos: p.pos.clone().set(p.pos.x + Math.sin(p.yaw) * 1.1, p.pos.y, p.pos.z + Math.cos(p.yaw) * 1.1),
      radius: 0.3,
      getInteractions: () => [
        {
          id: 'smoke_shop',
          label: '買い物をする',
          icon: 'cart',
          priority: 90,
          action: () => {
            window.__smokeSel = 0;
            G.ui.listPanel({
              title: 'テスト商店',
              items: Array.from({ length: 16 }, (_, i) => ({ id: 'i' + i, label: '商品 ' + (i + 1), desc: '説明', price: 120 })),
              onSelect: () => window.__smokeSel++,
            });
          },
        },
      ],
    };
    G.entities.add(e);
    window.__smokeCounter = e;
  });
  const tt = [];
  for (let k = 0; k < 5; k++) {
    const at = await h.evalG((G) => {
      if (G.ui.panelOpen) G.ui.closePanel();
      G.interaction.refresh();
      G.debug.advance(0.1, { render: false });
      const n = G.touch.button('interact');
      const r = n.getBoundingClientRect();
      return { label: G.interaction.current && G.interaction.current.label, x: r.left + r.width / 2, y: r.top + r.height / 2, shown: !n.classList.contains('mg-hidden') };
    });
    await down(14, at.x, at.y);
    const mid = await h.evalG((G, a) => {
      for (let i = 0; i < 6 && !G.ui.panelOpen; i++) G.debug.advance(1 / 60, { render: false });
      const under = document.elementFromPoint(a.x, a.y);
      return { open: G.ui.panelOpen, row: !!(under && under.closest('.mg-row,.mg-card')) };
    }, at);
    await up(14);
    await page.waitForTimeout(60);
    const res = await h.evalG((G) => {
      G.debug.advance(2 / 60, { render: false });
      return { open: G.ui.panelOpen, detail: !!document.querySelector('.mg-lp-detail'), sel: window.__smokeSel || 0 };
    });
    tt.push({ label: at.label, shown: at.shown, ...mid, ...res });
  }
  h.assert(
    tt.every((r) => r.shown && r.label === '買い物をする' && r.open === 'list' && r.row && !r.detail && r.sel === 0),
    'tap-through: 5/5 real taps on the pill open the sheet on its list page (row under the finger untouched) ' + JSON.stringify(tt)
  );
  const rowTap = await h.evalG(() => {
    const r = document.querySelectorAll('.mg-lp .mg-row')[1].getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await down(15, rowTap.x, rowTap.y);
  await up(15);
  await page.waitForTimeout(60);
  const rowOk = await h.evalG((G) => {
    G.debug.advance(2 / 60, { render: false });
    const touchDetail = !!document.querySelector('.mg-lp-detail');
    G.ui.closePanel();
    G.ui.listPanel({ title: 'クリック', items: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], onSelect: () => (window.__smokeSel = 'click') });
    document.querySelectorAll('.mg-lp .mg-row')[1].click();
    const out = { touchDetail, click: window.__smokeSel };
    if (G.ui.panelOpen) G.ui.closePanel();
    G.entities.remove(window.__smokeCounter);
    window.__smokeCounter = null;
    G.interaction.refresh();
    return out;
  });
  h.assert(rowOk.touchDetail && rowOk.click === 'click', 'after the guard a real row tap opens the detail and a scripted el.click() selects ' + JSON.stringify(rowOk));
  // 44 px touch targets: list tabs, quantity -/+, segmented buttons, settings action buttons
  const tgt = await h.evalG((G) => {
    const lp = G.ui.listPanel({ title: 'T', tabs: [{ id: 'a', label: '車' }, { id: 'b', label: 'バイク' }], items: [{ id: 'q', label: 'Q', desc: 'd', price: 10, maxQty: 5 }] });
    const tabH = [...document.querySelectorAll('.mg-lp .mg-tab')].map((n) => n.getBoundingClientRect().height);
    if (lp && lp.showDetail) lp.showDetail('q');
    const seg = G.ui.c.segmented([{ value: 1, label: '低' }, { value: 2, label: '高' }], { value: 1 });
    const act = document.createElement('div');
    act.className = 'mg-set-act';
    act.appendChild(G.ui.c.button('削除', { size: 'sm' }));
    G.ui.panelContainer.appendChild(seg.node);
    G.ui.panelContainer.appendChild(act);
    const hmin = (sel) => {
      const l = [...document.querySelectorAll(sel)].map((n) => n.getBoundingClientRect().height);
      return l.length ? Math.round(Math.min(...l)) : 0;
    };
    const out = { tab: tabH.length ? Math.round(Math.min(...tabH)) : 0, step: hmin('.mg-stepper .mg-icon-btn'), seg: hmin('.mg-seg-btn'), act: hmin('.mg-set-act .mg-btn') };
    G.ui.closePanel();
    return out;
  });
  h.assert(tgt.tab >= 44 && tgt.step >= 44 && tgt.seg >= 44 && tgt.act >= 44, 'touch targets >= 44 px: tabs, quantity -/+, segmented, settings buttons ' + JSON.stringify(tgt));

  // ---- full map: tap = waypoint, pinch = zoom, route ----------------------------------------------
  await h.evalG((G) => {
    G.ui.minimap.setWaypoint(null);
    G.minimap.open({ zoom: 1 });
    G.debug.advance(0.3, { render: false });
  });
  const z0 = await h.evalG((G) => G.minimap.view.zoom);
  const cx = frame.x + frame.w * 0.3;
  const cy = frame.y + frame.h * 0.62;
  await down(10, cx, cy);
  await up(10);
  const wp = await h.evalG((G) => {
    G.debug.advance(0.5, { render: false });
    return { wp: !!G.ui.minimap.waypoint, marker: G.ui.marker.markers.has('waypoint'), card: !!document.querySelector('.mg-mv-card:not(.mg-hidden)') };
  });
  h.assert(wp.wp && wp.marker && wp.card, 'tapping the full map sets a waypoint (+ 3D marker, card) ' + JSON.stringify(wp));
  const mapT = await h.evalG(() => {
    const chips = [...document.querySelectorAll('.mg-mv-chip')].map((n) => n.getBoundingClientRect().height);
    const x = document.querySelector('.mg-mv-card .mg-mv-ch .mg-icon-btn');
    return { chip: chips.length ? Math.round(Math.min(...chips)) : 0, x: x ? Math.round(x.getBoundingClientRect().height) : 0 };
  });
  h.assert(mapT.chip >= 44 && mapT.x >= 44, 'map filter chips and the card close X are 44 px targets ' + JSON.stringify(mapT));
  const mx = frame.x + frame.w / 2;
  const my = frame.y + frame.h / 2;
  await down(11, mx - 30, my);
  await down(12, mx + 30, my);
  await move(11, mx - 90, my);
  await move(12, mx + 90, my);
  await up(12);
  await up(11);
  const z1 = await h.evalG((G) => {
    G.debug.advance(0.1, { render: false });
    return G.minimap.view.zoom;
  });
  h.assert(z1 > z0 * 2, 'pinch-out zooms the full map (' + z0.toFixed(2) + ' → ' + z1.toFixed(2) + ')');
  const radar = await h.evalG((G) => {
    G.ui.closePanel();
    G.debug.advance(2, { render: false });
    const r = G.minimap.route;
    const ok = G.minimap.draw();
    G.ui.minimap.setWaypoint(null);
    return { n: r.n, ok, cleared: !G.ui.marker.markers.has('waypoint') };
  });
  h.assert(radar.ok && radar.cleared, 'radar draws; clearing the waypoint removes its marker');
  h.assert(radar.n >= 2, 'GPS route follows the roads to the waypoint (' + radar.n + ' points)');

  // ---- HUD modes ------------------------------------------------------------------------------------
  const modes = await h.evalG((G) => {
    const out = [];
    for (const m of ['vehicle', 'aircraft', 'boat', 'cinematic', 'photo', 'foot']) {
      G.ui.setHudMode(m);
      G.debug.advance(1 / 30, { render: false });
      out.push(document.querySelector('.mg-hud').dataset.mode === m);
    }
    return out.every(Boolean);
  });
  h.assert(modes, 'setHudMode switches every HUD mode');

  // ---- HUD layout model: API ------------------------------------------------------------------------
  const lm = await h.evalG((G) => {
    const U = G.ui;
    const out = {};
    if (U.panelOpen) U.closePanel();
    G.debug.advance(4, { render: false });
    // banner(null) ends the current banner early
    U.banner('テスト', 'サブ', { style: 'mission', duration: 6 });
    G.debug.advance(0.1, { render: false });
    const was = U.bannerShown;
    U.banner(null);
    G.debug.advance(0.6, { render: false });
    out.bannerNull = was === true && !U.bannerShown && document.querySelector('.mg-banner').style.display === 'none';
    // activity style: cyan kicker, 'アクティビティ' unless given
    U.banner('ドリフト', 'スコアを稼げ', { style: 'activity', duration: 2 });
    G.debug.advance(0.05, { render: false });
    const bk = document.querySelector('.mg-banner.activity .bk');
    out.kicker = !!bk && bk.textContent === 'アクティビティ' && U.bannerStyle === 'activity';
    U.banner('中央道 高速バトル', '4.08 km', { style: 'activity', kicker: 'レース ・ ルーキー' });
    G.debug.advance(0.05, { render: false });
    const bk2 = document.querySelector('.mg-banner.activity .bk');
    out.kicker2 = !!bk2 && bk2.textContent === 'レース ・ ルーキー';
    U.banner(null);
    G.debug.advance(0.6, { render: false });
    // registerIcon: a new name joins the set, an existing one is kept unless {override}
    const n0 = U.iconNames.length;
    out.regNew = U.registerIcon('smoke_box', '<svg viewBox="0 0 24 24"><path d="M3 3h18v18H3z"/></svg>') === true && U.iconNames.length === n0 + 1 && U.icon('smoke_box', 16).includes('M3 3h18v18H3z');
    out.regKeep = U.registerIcon('star', '<path d="M0 0h1"/>') === false && !U.icon('star', 16).includes('M0 0h1');
    // hints: clearHints(context) drops queued + visible ones; a context's while() ending drops it
    U.clearHints();
    U.hint('smoke_ctx_a', 'コンテキスト付きのヒント', { context: 'smoke_ctx' });
    U.hint('smoke_ctx_b', '二つ目のヒント', { context: 'smoke_ctx' });
    G.debug.advance(0.1, { render: false });
    const c1 = U.currentHint();
    out.hintCtx = !!c1 && c1.context === 'smoke_ctx' && U.queuedHints().length === 1;
    out.cleared = U.clearHints('smoke_ctx') === 2 && !U.currentHint() && U.queuedHints().length === 0;
    // dropped before it was shown → not remembered as seen
    out.reHint = U.hint('smoke_ctx_b', '二つ目のヒント', { context: 'smoke_ctx' }) === true;
    U.clearHints();
    let alive = true;
    U.hint('smoke_ctx_c', '条件付きのヒント', { context: { id: 'smoke_while', while: () => alive } });
    U.hint('smoke_ctx_d', '条件付きの二つ目', { context: { id: 'smoke_while', while: () => alive } });
    G.debug.advance(0.1, { render: false });
    const c2 = U.currentHint();
    alive = false;
    G.debug.advance(0.3, { render: false });
    out.hintWhile = !!c2 && c2.context === 'smoke_while' && !U.currentHint() && U.queuedHints().length === 0;
    // toasts: at most 2 at once, one new toast per ~0.6 s, duplicates merged (×n)
    G.debug.advance(5, { render: false });
    for (let i = 0; i < 5; i++) U.notify('トースト ' + i, { type: 'info', duration: 2 });
    for (let i = 0; i < 3; i++) U.notify('同じ通知', { type: 'good', duration: 2 });
    const seen = new Set();
    const at = [];
    let maxLive = 0;
    let merged = false;
    for (let i = 0; i < 240; i++) {
      G.debug.advance(0.05, { render: false });
      const live = document.querySelectorAll('.mg-toast:not(.out)');
      maxLive = Math.max(maxLive, live.length);
      live.forEach((n) => {
        if (seen.has(n)) return;
        seen.add(n);
        at.push(G.time.now);
        if (n.textContent.includes('同じ通知') && n.textContent.includes('×3')) merged = true;
      });
    }
    let gap = 99;
    for (let i = 1; i < at.length; i++) gap = Math.min(gap, at[i] - at[i - 1]);
    out.toast = { maxLive, shown: seen.size, gap: Math.round(gap * 100) / 100, merged };
    return out;
  });
  for (const k of ['bannerNull', 'kicker', 'kicker2', 'regNew', 'regKeep', 'hintCtx', 'cleared', 'reHint', 'hintWhile']) h.assert(lm[k] === true, 'hud layout API: ' + k);
  h.assert(lm.toast.maxLive >= 1 && lm.toast.maxLive <= 2, 'at most 2 toasts at once ' + JSON.stringify(lm.toast));
  h.assert(lm.toast.shown === 6 && lm.toast.merged, 'duplicate toasts merge into one (×3) ' + JSON.stringify(lm.toast));
  h.assert(lm.toast.gap >= 0.55, 'toasts appear staggered (≥ 0.6 s apart) ' + JSON.stringify(lm.toast));

  // ---- HUD layout model: no two visible blocks intersect ------------------------------------------
  // test mode zeroes CSS animations, which leaves the countdown digit at its last keyframe (opacity
  // 0): pin it visible so it takes part in the check
  const pin = await page.addStyleTag({ content: '#ui.mg-test .act-count b{animation:none!important;opacity:1!important}' });
  const layout = (tag) =>
    page.evaluate(collectLayout).then((r) => {
      r.tag = tag;
      return r;
    });
  /** advances through `steps` (s), collecting the layout + banner style after each */
  const sample = async (name, steps) => {
    const out = { shots: [], styles: [] };
    for (const dt of steps) {
      const st = await h.evalG((G, t) => {
        if (t) G.debug.advance(t, { render: false });
        G.debug.advance(0.05);
        return G.ui.bannerStyle || '-';
      }, dt);
      out.styles.push(st);
      out.shots.push(await layout(name + '@' + out.shots.length));
    }
    out.hits = out.shots.filter((r) => r.hits.length).map((r) => r.tag + ': ' + r.hits.join(' ') + ' | ' + r.items.join(' '));
    out.blocks = new Set(out.shots.flatMap((r) => r.items.map((x) => x.split(':')[0].replace(/[0-9]+$/, ''))));
    return out;
  };
  const has = (set, keys) => keys.every((k) => set.has(k));

  // 1) activity race intro in a car: activity banner + countdown, area banner on hold, radio, an
  // objective, wanted 2, the race panel docked under the money / stars
  const raceOk = await h.evalG((G) => {
    G.ui.clearHints();
    G.debug.setTime(16);
    const ok = G.debug.actStart('race_race_start_2', { teleport: true, mode: 'race', tier: 0, bet: 0 });
    G.debug.advance(0.3, { render: false });
    G.ui.banner('東の平野', null, { style: 'area' }); // waits for the race intro
    G.ui.notify('ムゲンFM', { icon: 'radio', sub: 'シティポップ' });
    G.ui.objective('レースに勝て', { sub: 'CP 1/6' });
    // the layout scenes below only need the two stars: with a live pursuit the officers reach the
    // parked player after some seconds (seed- and order-dependent) and pull him out of the car /
    // helicopter in the middle of a measurement — the police look away for these scenes
    G.police.setIgnorePlayer(true);
    G.police.setLevel(2);
    G.debug.advance(0.1, { render: false });
    return !!ok && !!G.activities.active;
  });
  h.assert(raceOk, 'race activity starts for the layout check');
  const race = await sample('race', [0, 1, 1, 1]);
  // the radio popup hides during big banners: tune in again once the intro banner is gone
  await h.evalG((G) => G.ui.notify('ラジオ: ムゲンFM', { icon: 'radio', sub: 'シティポップ' }));
  const race2 = await sample('race', [0.2, 1, 1, 1.5, 1.5]);
  race.shots.push(...race2.shots);
  race.styles.push(...race2.styles);
  race.hits.push(...race2.hits);
  for (const k of race2.blocks) race.blocks.add(k);
  h.assert(race.hits.length === 0, 'race intro + banners + countdown + radio + objective + race panel + wanted 2 never overlap ' + race.hits.join(' || '));
  const firstArea = race.styles.indexOf('area');
  h.assert(race.styles[0] === 'activity' && firstArea > 2, 'the area banner waits for the race intro, then shows (' + race.styles.join(',') + ')');
  h.assert(has(race.blocks, ['banner', 'radio', 'objective', 'wanted', 'actpanel', 'count', 'ctl']), 'race layout check saw every block (' + [...race.blocks].join(',') + ')');

  // 2) story mission in a car: mission banner, area banner after it, objective, radio, subtitle,
  // taxi meter + activity score panel in the right column, wanted 2
  const misOk = await h.evalG((G) => {
    G.activities.stop({ failed: true, quiet: true });
    G.ui.banner(null);
    G.debug.advance(1, { render: false });
    if (!G.player.vehicle) {
      const P = G.player;
      const v = G.debug.spawnVehicle('sports', { pos: { x: P.pos.x + 3, y: P.pos.y + 0.5, z: P.pos.z } });
      if (v) G.debug.enterVehicle(v);
      G.debug.advance(0.5, { render: false });
    }
    G.ui.banner('ストリートデビュー', '赤とんぼのテスト走行', { style: 'mission', kicker: '第 2 話', duration: 3 });
    G.ui.banner('工業地帯', '港湾エリア', { style: 'area' }); // waits for the mission banner
    G.ui.objective('テスト車に乗れ', { sub: '残り 02:45' });
    G.ui.notify('テッコツロック', { icon: 'radio', sub: 'ロック' });
    G.ui.subtitle('相手は黒鉄レーシングの見習い二人。2位以内でゴールしなさい。', { speaker: 'ミサキ', duration: 6 });
    G.police.setIgnorePlayer(true); // (the race un-ignored the player when it stopped)
    G.police.setLevel(2);
    const T = G.transit && G.transit.taxi;
    if (T && T._meter) T._meter(true);
    G.activities.widgets.panel.set({ title: 'ドリフト', icon: 'speed', rows: [['スコア', '12,400'], ['残り', '0:42', 'warn']], bar: 0.6 });
    G.debug.advance(0.1, { render: false });
    return G.input.context === 'car' && !!document.querySelector('.trf-meter');
  });
  h.assert(misOk, 'mission layout check runs in a car with the taxi meter');
  const mis = await sample('mission', [0, 1, 1.2, 1.2]);
  await h.evalG((G) => G.ui.notify('ラジオ: テッコツロック', { icon: 'radio', sub: 'ロック' }));
  // the district name waits for room (radio popup + subtitle in a car), then shows
  const mis2 = await sample('mission', [0.2, 1, 1.5, 1.5, 1.5]);
  mis.styles.push(...mis2.styles);
  mis.hits.push(...mis2.hits);
  for (const k of mis2.blocks) mis.blocks.add(k);
  h.assert(mis.hits.length === 0, 'mission + area banner + objective + radio + subtitle + taxi meter + activity panel + wanted 2 never overlap ' + mis.hits.join(' || '));
  h.assert(mis.styles[0] === 'mission' && mis.styles.includes('area'), 'the area banner follows the mission banner once there is room (' + mis.styles.join(',') + ')');
  h.assert(has(mis.blocks, ['banner', 'radio', 'subtitle', 'objective', 'wanted', 'taxi', 'actpanel']), 'mission layout check saw every block (' + [...mis.blocks].join(',') + ')');

  h.log('layout banners: race ' + race.styles.join(',') + ' | mission ' + mis.styles.join(','));

  // 3) helicopter on touch: the job chip finds a slot clear of the touch buttons (and has no [J])
  const heli = await h.evalG((G) => {
    const T = G.transit && G.transit.taxi;
    if (T && T._meter) T._meter(false);
    G.ui.objective(null);
    G.ui.subtitle(null);
    if (G.player.vehicle) G.player.exitVehicle({ instant: true });
    G.debug.advance(1, { render: false });
    const P = G.player;
    const v = G.debug.spawnVehicle('helicopter', { pos: { x: P.pos.x + 6, y: G.world.heightAt(P.pos.x + 6, P.pos.z) + 1, z: P.pos.z } });
    if (v) G.debug.enterVehicle(v);
    G.debug.advance(0.6, { render: false });
    // spoken lines arrive at random: police radio chatter (wanted 2), and in a vehicle the news
    // bulletins (ムゲンFM ニュース, read whenever a radio-category headline is posted — how many are
    // pending depends on what the session did before). Either lifts the radio popup / makes it
    // yield, so the plain heli layout is measured without any of them; a police line is then shown
    // on purpose (below)
    const sub0 = G.ui.subtitle;
    window.__uiSub0 = sub0;
    window.__uiDropped = [];
    G.ui.subtitle = function (t, o) {
      if (t && o && o.speaker) {
        window.__uiDropped.push(o.speaker);
        return undefined;
      }
      return sub0.apply(this, arguments);
    };
    G.ui.subtitle(null);
    G.ui.notify('ムゲンFM', { icon: 'radio', sub: 'シティポップ' });
    G.ui.banner('セントラル', null, { style: 'area' });
    G.debug.advance(0.5);
    const chip = document.querySelector('.mis-jobchip.on');
    const lift = G.touch.button('lift');
    return { ctx: G.input.context, chip: !!chip, kbd: !!(chip && chip.querySelector('kbd')), lift: !!(lift && !lift.classList.contains('mg-hidden')) };
  });
  const unwrapSub = () =>
    h.evalG((G) => {
      if (window.__uiSub0) G.ui.subtitle = window.__uiSub0;
      delete window.__uiSub0;
      const d = window.__uiDropped || [];
      delete window.__uiDropped;
      return d;
    });
  let hs;
  try {
    h.assert(heli.chip && !heli.kbd && heli.lift, 'heli on touch: job chip without [J], collective slider shown ' + JSON.stringify(heli));
    hs = await sample('heli', [0, 1, 1.5]);
  } finally {
    const dropped = await unwrapSub();
    if (dropped.length) h.log('heli: spoken lines held back during the plain layout: ' + dropped.join(', '));
  }
  h.assert(hs.hits.length === 0, 'heli: job chip, radio, banner, wanted 2, activity panel clear of each other and the touch buttons ' + hs.hits.join(' || '));
  h.assert(has(hs.blocks, ['jobchip', 'radio', 'banner', 'wanted', 'actpanel', 'ctl']), 'heli layout check saw every block (' + [...hs.blocks].join(',') + ' | banners ' + hs.styles.join(',') + ' | ' + hs.shots.map((r) => r.items.join(' ')).join(' || ') + ' | diag ' + JSON.stringify(hs.diag || null) + ')');
  // a police radio line lifts the radio popup: with the tall heli controls there is no room for
  // subtitle + radio popup + job chip under the stage, so the popup (lowest priority) yields and
  // the chip moves clear of the subtitle at once
  await h.evalG((G) => {
    G.ui.notify('ムゲンFM', { icon: 'radio', sub: 'シティポップ' });
    G.debug.advance(0.3, { render: false });
    G.ui.subtitle('本部より各車、セントラルで暴走ヘリの通報。付近の車両は急行せよ', { speaker: '警察無線', duration: 5 });
  });
  const hs2 = await sample('heli+sub', [0, 0.6]);
  h.assert(hs2.hits.length === 0, 'heli + police radio subtitle: job chip, radio popup and subtitle never overlap ' + hs2.hits.join(' || '));
  h.assert(hs2.shots.every((r) => r.items.some((x) => x.startsWith('jobchip:')) && r.items.some((x) => x.startsWith('subtitle:'))), 'heli + subtitle: the job chip stays on screen next to the subtitle (' + hs2.shots.map((r) => r.items.filter((x) => /^(jobchip|subtitle|radio):/.test(x)).join(' ')).join(' | ') + ')');
  // the shown chip takes a real touch and starts the shift; hidden again, it takes no pointer
  // events (an invisible chip left over a free slot once swallowed the pinch on the full map)
  const chipAt = await page.evaluate(() => {
    const c = document.querySelector('.mis-jobchip.on');
    if (!c) return null;
    const r = c.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const e = document.elementFromPoint(x, y);
    return { x, y, top: !!(e && e.closest('.mis-jobchip') === c) };
  });
  h.assert(chipAt && chipAt.top, 'heli: the shown job chip is the touch target at its place ' + JSON.stringify(chipAt));
  await down(21, chipAt.x, chipAt.y);
  await up(21);
  await page.waitForFunction(() => !document.querySelector('.mis-jobchip.on'), null, { timeout: 5000 }).catch(() => {});
  const chipTap = await h.evalG((G, a) => {
    const c = document.querySelector('.mis-jobchip');
    const e = document.elementFromPoint(a.x, a.y);
    const out = { job: G.missions.work ? G.missions.work.def.id : null, shown: c.classList.contains('on'), pe: getComputedStyle(c).pointerEvents, under: !!(e && e.closest('.mis-jobchip')) };
    if (G.missions.work) G.missions.endJob('abort');
    return out;
  }, chipAt);
  h.assert(chipTap.job && !chipTap.shown && chipTap.pe === 'none' && !chipTap.under, 'heli: a touch on the job chip starts the shift, the hidden chip takes no touches ' + JSON.stringify(chipTap));
  await pin.evaluate((n) => n.remove());
  await h.evalG((G) => {
    G.activities.widgets.panel.hide();
    if (G.player.vehicle) G.player.exitVehicle({ instant: true });
    G.police.setIgnorePlayer(false);
    G.police.setLevel(0);
    G.ui.banner(null);
    G.debug.advance(1, { render: false });
  });
  await h.shot('smoke-ui-hud');
};
