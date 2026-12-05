// UI module scenario (ARCHITECTURE §18 + addenda): G.ui API (confirm, wheel, hint, subtitle,
// loading, banners, feed), HUD state (money counting, wanted stars, vehicle block), radar + full
// map (tap = waypoint, pinch zoom, POI card), 3D markers, and real multi-touch through CDP touch
// events: joystick + look drag + button at the same time, hold-to-open weapon wheel with
// drag-select, vehicle pedals, steering buttons, left-handed mirror, heli collective slider.

export const timeout = 300;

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
  await h.shot('smoke-ui-hud');
};
