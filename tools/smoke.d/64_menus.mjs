// UI stage 2 scenario: title (buttons, credits, settings, new-game confirmation → loading →
// game:new), pause menu items, settings live-apply (quality, render scale, sensitivity, bloom,
// HUD scale, day length) through the real controls, phone (home, app registration, createApp,
// page stack, contacts call flow, news → shade, time slow-down), listPanel shop (tabs, grid,
// affordability, owned / equipped, quantity, detail, 3D preview), dialog / confirm / result /
// wardrobe promises and callbacks, one-time hint cards.

export const timeout = 240;

export default async (page, h) => {
  const tap = (sel) =>
    h.evalG((G, s) => {
      const n = document.querySelector(s);
      if (!n) return false;
      n.click();
      return true;
    }, sel);
  const step = (s) => h.evalG((G, t) => G.debug.advance(t, { render: false }), s || 1 / 30);

  // ---- title -----------------------------------------------------------------------------------
  const title = await h.evalG((G) => {
    G.menus.showTitle();
    const acts = [...document.querySelectorAll('.mg-ts-menu [data-act]')].map((n) => n.dataset.act);
    return { shown: G.menus.titleShown, menu: G.menus.titleMenuShown, ctx: G.input.context, hud: G.hud.visible, acts, logo: !!document.querySelector('.mg-ts .mg-emblem') };
  });
  h.assert(title.shown && title.menu && title.ctx === 'menu' && !title.hud && title.logo, 'title shown over the world (' + JSON.stringify(title) + ')');
  h.assert(['new', 'settings', 'credits'].every((a) => title.acts.includes(a)) && !title.acts.includes('continue'), 'title buttons without a save: ' + title.acts);
  h.assert(await tap('.mg-ts-menu [data-act="settings"]'), 'title settings button');
  h.assert((await h.evalG((G) => G.ui.panelOpen)) === 'settings', 'settings opens over the title');
  await h.evalG((G) => G.ui.closePanel());
  h.assert(await tap('.mg-ts-menu [data-act="credits"]'), 'title credits button');
  h.assert((await h.evalG((G) => G.ui.panelOpen === 'credits' && /three\.js/.test(G.ui.panelContainer.textContent))), 'credits panel mentions three.js');
  await h.evalG((G) => G.ui.closePanel());
  // with a save: つづきから + confirmation before a new game
  const flow = await h.evalG(async (G) => {
    const real = G.save.hasSave;
    G.save.hasSave = () => true;
    G.menus.hideTitle();
    G.menus.showTitle();
    const acts = [...document.querySelectorAll('.mg-ts-menu [data-act]')].map((n) => n.dataset.act);
    let news = 0;
    const off = G.events.on('game:new', () => news++);
    const p1 = G.menus.startNewGame({ confirm: true });
    const asked = G.ui.panelOpen === 'confirm';
    G.ui.activeDialog.choose(1);
    const r1 = await p1;
    const p2 = G.menus.startNewGame({ confirm: true });
    G.ui.activeDialog.choose(0);
    const r2 = await p2;
    off();
    G.save.hasSave = real;
    return { acts, asked, r1, r2, news, title: G.menus.titleShown, ctx: G.input.context, loads: G.menus.loadCount, hud: G.hud.visible };
  });
  h.assert(flow.acts[0] === 'continue' && flow.acts.includes('new'), 'continue first when a save exists (' + flow.acts + ')');
  h.assert(flow.asked && flow.r1 === false && flow.r2 === true && flow.news === 1, 'new game asks first, cancel keeps the save (' + JSON.stringify(flow) + ')');
  h.assert(!flow.title && flow.ctx === 'foot' && flow.hud && flow.loads >= 1, 'loading → game hands control back');

  // ---- pause -----------------------------------------------------------------------------------
  const pause = await h.evalG((G) => {
    G.menus.openPause();
    const acts = [...document.querySelectorAll('.mg-ps [data-act]')].map((n) => n.dataset.act);
    const out = { paused: G.time.paused && G.menus.pauseShown, acts };
    document.querySelector('.mg-ps [data-act="map"]').click();
    out.map = G.ui.panelOpen === 'map';
    G.ui.closePanel();
    document.querySelector('.mg-ps [data-act="settings"]').click();
    out.settings = G.ui.panelOpen === 'settings';
    G.ui.closePanel();
    out.still = G.menus.pauseShown && G.time.paused;
    document.querySelector('.mg-ps [data-act="save"]').click();
    out.saveText = document.querySelector('.mg-ps [data-act="save"] .tx span').textContent;
    document.querySelector('.mg-ps [data-act="resume"]').click();
    out.resumed = !G.time.paused && !G.menus.pauseShown && G.input.context === 'foot';
    return out;
  });
  h.assert(pause.paused && ['resume', 'map', 'settings', 'save', 'title'].every((a) => pause.acts.includes(a)), 'pause menu items (' + pause.acts + ')');
  h.assert(pause.map && pause.settings && pause.still && pause.resumed && /セーブ/.test(pause.saveText), 'pause → map / settings / save / resume (' + JSON.stringify(pause) + ')');

  // ---- settings: live apply through the controls --------------------------------------------------
  const set = await h.evalG((G) => {
    const out = {};
    G.menus.openSettings('graphics');
    const seg = (key, label) => {
      const btn = [...document.querySelectorAll('[data-key="' + key + '"] .mg-seg-btn')].find((b) => b.textContent === label);
      if (btn) btn.click();
      return !!btn;
    };
    out.seg = seg('quality', '中');
    out.medium = G.quality.level === 'medium' && G.settings.get('quality') === 'medium';
    seg('quality', '低');
    out.low = G.quality.level === 'low';
    // manual render scale (dynamic resolution off)
    document.querySelector('[data-key="dynamicResolution"]').click();
    G.settings.set('renderScale', 0.75);
    out.scale = Math.abs(G.quality.renderScale - 0.75) < 1e-6;
    G.settings.set('renderScale', 1);
    // bloom off / on
    const b0 = G.renderer.post.get('bloomStrength');
    document.querySelector('[data-key="bloom"]').click();
    out.bloomOff = G.settings.get('bloom') === false && G.renderer.post.get('bloomStrength') === 0;
    document.querySelector('[data-key="bloom"]').click();
    out.bloomOn = Math.abs(G.renderer.post.get('bloomStrength') - b0) < 1e-6;
    // sensitivity slider (keyboard step on the real control)
    G.ui.activeSettings.select('controls');
    const s0 = G.settings.get('lookSensitivity', 1);
    const track = document.querySelector('[data-key="lookSensitivity"] .mg-slider-track');
    track.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    track.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    out.sens = Math.abs(G.settings.get('lookSensitivity') - (s0 + 0.2)) < 1e-6;
    G.ui.activeSettings.select('game');
    G.settings.set('hudScale', 1.15);
    out.hud = G.hud.root.style.getPropertyValue('--mg-hud-scale') === '1.15';
    out.day = seg('dayLength', '48分') && G.time.dayLengthSec === 2880;
    seg('dayLength', '24分');
    G.ui.activeSettings.select('data');
    out.dataTab = !!document.querySelector('.mg-set-act');
    G.ui.closePanel();
    G.settings.set('hudScale', 1);
    G.settings.set('lookSensitivity', s0);
    G.settings.set('dynamicResolution', true);
    return out;
  });
  h.assert(set.seg && set.medium && set.low, 'quality applies live from the settings UI (' + JSON.stringify(set) + ')');
  h.assert(set.scale && set.bloomOff && set.bloomOn && set.sens && set.hud && set.day && set.dataTab, 'render scale / bloom / sensitivity / HUD scale / day length apply (' + JSON.stringify(set) + ')');
  // sensitivity really scales the camera input
  const look = await h.evalG((G) => {
    G.settings.set('lookSensitivity', 2);
    G.input.feedLook(0.05, 0);
    G.debug.advance(1 / 60, { render: false });
    const a = G.input.look.dx;
    G.settings.set('lookSensitivity', 1);
    G.input.feedLook(0.05, 0);
    G.debug.advance(1 / 60, { render: false });
    const b = G.input.look.dx;
    return { a, b };
  });
  h.assert(look.b > 0 && Math.abs(look.a - 2 * look.b) < 1e-4, 'look sensitivity scales the input (' + JSON.stringify(look) + ')');

  // ---- phone ----------------------------------------------------------------------------------------
  const ph = await h.evalG((G) => {
    const out = {};
    out.open = G.phone.open() && G.input.context === 'menu' && Math.abs(G.time.scale - 0.6) < 1e-6;
    out.apps = document.querySelectorAll('.mg-ph-app').length === G.ui.phoneApps.length;
    out.sorted = G.ui.phoneApps.every((a, i, arr) => i === 0 || (arr[i - 1].order || 0) <= (a.order || 0));
    G.ui.registerPhoneApp({ id: 'smoke_live', name: 'ライブ', icon: 'star', order: 5, badge: 3, render: (c) => (c.textContent = 'live') });
    out.live = !!document.querySelector('.mg-ph-app[data-app="smoke_live"] .mg-badge');
    let picked = null;
    G.phone.createApp({ id: 'smoke_tpl', name: 'テンプレ', icon: 'list', order: 6, items: [{ id: 'a', label: 'アイテムA', sub: '説明' }, { id: 'b', label: 'アイテムB' }], detail: (it) => ({ title: it.label, text: '詳細', actions: [{ label: '選ぶ', action: (nav) => ((picked = it.id), nav.back()) }] }) });
    G.phone.open('smoke_tpl');
    out.tplRows = document.querySelectorAll('.mg-ph-bd .mg-row').length === 2;
    document.querySelector('.mg-ph-bd .mg-row').click();
    out.pushed = /アイテムA/.test(document.querySelector('.mg-ph-hd .tt').textContent);
    document.querySelector('.mg-pa-det .ac .mg-btn').click();
    out.detailAction = picked === 'a' && document.querySelectorAll('.mg-ph-bd .mg-row').length === 2;
    G.phone.back();
    out.home = G.phone.app === null && !!document.querySelector('.mg-ph-apps');
    // contacts → call → onCall, phone closes
    let called = 0;
    G.phone.addContact({ id: 'smoke_c', name: 'テスト太郎', color: '#3DDC97', sub: 'テスト', onCall: () => called++ });
    G.phone.open('contacts');
    document.querySelector('[data-contact="smoke_c"]').click();
    out.called = called === 1 && !G.phone.isOpen && G.input.context === 'foot' && Math.abs(G.time.scale - 1) < 1e-6;
    // news → notification shade
    G.events.emit('news', { text: 'スモーク速報', category: 'local' });
    G.ui.notify('スモーク通知', { type: 'good' });
    out.recorded = G.phone.notifications[0].text === 'スモーク通知' && G.phone.notifications[1].kind === 'news' && G.phone.unread >= 2;
    G.phone.open();
    G.phone.openShade();
    out.shade = G.phone.shadeOpen && G.phone.unread === 0 && document.querySelectorAll('.mg-ph-ntf').length >= 2;
    G.phone.closeShade();
    G.phone.open('news');
    out.news = /スモーク速報/.test(document.querySelector('.mg-ph-bd').textContent) || !!(G.news && G.news.feed);
    G.phone.open('settings');
    out.settingsApp = document.querySelectorAll('.mg-ph-bd .mg-tab').length === 5;
    G.phone.open('save');
    out.saveApp = !!document.querySelector('.mg-pa-save .mg-btn');
    G.phone.close();
    out.closed = !G.phone.isOpen && G.input.context === 'foot';
    return out;
  });
  h.assert(Object.values(ph).every(Boolean), 'phone home / apps / template / contacts / shade / built-in apps (' + JSON.stringify(ph) + ')');
  h.assert(await h.evalG((G) => {
    G.input.simulate({ buttons: { phone: true } });
    G.debug.advance(1 / 30, { render: false });
    G.input.simulate(null);
    G.debug.advance(1 / 30, { render: false });
    const open = G.phone.isOpen;
    G.input.simulate({ buttons: { phone: true } });
    G.debug.advance(1 / 30, { render: false });
    G.input.simulate(null);
    return open && !G.phone.isOpen;
  }), 'phone button toggles the phone');

  // ---- list panel (shop) ------------------------------------------------------------------------------
  const lp = await h.evalG((G) => {
    const out = {};
    G.economy.set(1000, 'test');
    const bought = [];
    const items = [];
    for (let i = 0; i < 20; i++) items.push({ id: 'i' + i, label: '商品' + i, icon: 'cart', price: i === 3 ? 5000 : 100 + i * 10, owned: i === 1, equipped: i === 1, maxQty: i === 2 ? 5 : 1, desc: i === 2 ? '説明' : undefined, action: (it, ctx) => bought.push(it.id + ':' + ctx.qty + ':' + ctx.total) });
    const hd = G.ui.listPanel({ title: 'スモーク商店', items, tabs: [{ id: 'all', label: 'すべて' }, { id: 'few', label: '少し', items: items.slice(0, 4) }], detail: (it) => !!it.desc });
    out.open = G.ui.panelOpen === 'list' && document.querySelectorAll('.mg-lp .mg-row').length === 20;
    out.wallet = /1,000/.test(document.querySelector('.mg-lp-wallet').textContent);
    out.poor = document.querySelectorAll('.mg-lp .mg-row-price.no').length === 1;
    out.chips = !!document.querySelector('.mg-lp .mg-lp-chip.eq');
    hd.select('i3');
    out.blocked = bought.length === 0;
    hd.select('i0');
    out.bought = bought[0] === 'i0:1:100';
    hd.select('i2');
    out.detail = !!document.querySelector('.mg-lp-detail') && hd.detailItem && hd.detailItem.id === 'i2';
    const plus = document.querySelectorAll('.mg-lp-detail .mg-stepper .mg-icon-btn')[1];
    plus.click();
    plus.click();
    document.querySelector('.mg-lp-buy .mg-btn').click();
    out.qty = bought[1] === 'i2:3:360';
    hd.back();
    document.querySelectorAll('.mg-lp .mg-tab')[1].click();
    out.tab = document.querySelectorAll('.mg-lp .mg-row').length === 4;
    hd.close();
    out.closed = G.ui.panelOpen === null && G.input.context === 'foot';
    // grid + 3D preview
    const THREE = G.renderer.THREE;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1.5, 2), new THREE.MeshStandardMaterial({ color: 0xff3d71 }));
    const g2 = G.ui.listPanel({ title: 'グリッド', grid: true, items: items.slice(0, 6), onPreview: () => mesh });
    out.grid = document.querySelectorAll('.mg-lp .mg-card').length === 6;
    out.preview = G.ui.previewState.active && G.ui.previewState.object === mesh && G.hud.visible === false;
    G.debug.advance(0.1, { render: true });
    g2.close();
    out.previewOff = !G.ui.previewState.active && mesh.parent === null && G.hud.visible === true;
    mesh.geometry.dispose();
    mesh.material.dispose();
    return out;
  });
  h.assert(Object.values(lp).every(Boolean), 'list panel: rows / wallet / affordability / qty / detail / tabs / grid / preview (' + JSON.stringify(lp) + ')');

  // ---- dialog / confirm / result / wardrobe / hint -----------------------------------------------------
  const dl = await h.evalG(async (G) => {
    const out = {};
    let acted = 0;
    const p = G.ui.dialog({ speaker: 'テスター', portrait: 'テ', color: '#2DE2E6', text: '長いテキスト'.repeat(20), choices: [{ label: 'A' }, { label: 'B' }, { label: 'C', action: () => acted++ }, { label: 'D' }] });
    out.four = document.querySelectorAll('.mg-dialog .mg-dlg-ch .mg-btn').length === 4 && !!document.querySelector('.mg-dlg-init');
    document.querySelectorAll('.mg-dialog .mg-dlg-ch .mg-btn')[2].click();
    out.dialog = (await p) === 2 && acted === 1;
    const c1 = G.ui.confirm({ title: '確認', text: 'OK?' });
    document.querySelectorAll('.mg-confirm .mg-btn')[1].click();
    out.confirmYes = (await c1) === true;
    const c2 = G.ui.confirm('やめる?');
    document.querySelectorAll('.mg-confirm .mg-btn')[0].click();
    out.confirmNo = (await c2) === false;
    const r = G.ui.result({ title: 'クリア', rank: 'S', stats: [{ label: 'タイム', value: '01:00' }], rewards: [{ money: 1200 }], buttons: [{ label: 'もう一度' }, { label: 'つづける' }] });
    out.resultUi = G.ui.panelOpen === 'result' && /1,200/.test(G.ui.panelContainer.textContent);
    document.querySelectorAll('.mg-res .btns .mg-btn')[1].click();
    out.result = (await r) === 1;
    const changes = [];
    let confirmed = null;
    G.ui.openPanel('wardrobe', {
      categories: [{ id: 'top', label: 'トップス', items: [{ id: 't0', label: 'A' }, { id: 't1', label: 'B', price: 300 }], colors: [0xffffff, 0xff0000] }, { id: 'hat', label: '帽子', items: [{ id: 'h0', label: 'なし' }] }],
      onChange: (cat, sel) => changes.push(cat + ':' + sel.item + ':' + sel.color),
      onConfirm: (v, cost) => (confirmed = v.top.item + ':' + cost),
    });
    out.wdOpen = G.ui.panelOpen === 'wardrobe' && document.querySelectorAll('.mg-wd-it').length === 2 && document.querySelectorAll('.mg-wd-col').length === 2;
    document.querySelectorAll('.mg-wd-it')[1].click();
    document.querySelectorAll('.mg-wd-col')[1].click();
    out.wdChange = changes[0] === 'top:t1:16777215' && changes[1] === 'top:t1:16711680';
    G.ui.activeWardrobe.confirm();
    out.wdConfirm = confirmed === 't1:300' && G.ui.panelOpen === null;
    // hints: once per id, card above the controls
    const first = G.ui.hint('smoke_hint', 'ヒントのテスト');
    const second = G.ui.hint('smoke_hint', 'ヒントのテスト');
    G.debug.advance(0.1, { render: false });
    out.hint = first && !second && G.ui.currentHint() && G.ui.currentHint().text === 'ヒントのテスト';
    G.ui.dismissHint();
    out.hintGone = !G.ui.currentHint();
    return out;
  });
  h.assert(Object.values(dl).every(Boolean), 'dialog / confirm / result / wardrobe / hint (' + JSON.stringify(dl) + ')');

  // ---- every panel opens and closes cleanly, context restored ------------------------------------------
  const panels = await h.evalG((G) => {
    const bad = [];
    for (const name of ['settings', 'credits', 'phone', 'map']) {
      if (!G.ui.openPanel(name)) bad.push(name + ':open');
      G.debug.advance(1 / 30, { render: false });
      G.ui.closePanel();
      if (G.ui.panelOpen !== null || G.input.context !== 'foot') bad.push(name + ':close');
    }
    // Esc / pause button closes an open panel instead of pausing
    G.phone.open();
    G.input.simulate({ buttons: { pause: true } });
    G.debug.advance(1 / 30, { render: false });
    G.input.simulate(null);
    if (G.phone.isOpen || G.time.paused) bad.push('pause-closes-panel');
    return bad;
  });
  h.assert(panels.length === 0, 'panels open / close cleanly: ' + panels.join(','));
  await step(0.2);

  // ---- pause-row API (G.menus.addPauseRow) ---------------------------------------------------------------
  const rows = await h.evalG((G) => {
    const out = {};
    let hits = 0;
    let show = true;
    const remove = G.menus.addPauseRow({ id: 'smoke_row', icon: 'star', label: 'スモーク行', sub: () => 'サブ' + hits, order: 35, when: () => show, action: () => hits++ });
    out.listed = G.menus.pauseRows.includes('smoke_row') && G.menus.pauseRows.includes('photo');
    G.menus.openPause();
    const acts = [...document.querySelectorAll('.mg-ps [data-act]')].map((n) => n.dataset.act);
    out.order = acts.indexOf('smoke_row') > acts.indexOf('settings') && acts.indexOf('smoke_row') < acts.indexOf('save');
    out.sub = /サブ0/.test((document.querySelector('.mg-ps [data-act="smoke_row"]') || {}).textContent || '');
    document.querySelector('.mg-ps [data-act="smoke_row"]').click();
    out.action = hits === 1 && !G.menus.pauseShown && !G.time.paused;
    show = false;
    G.menus.openPause();
    out.when = !document.querySelector('.mg-ps [data-act="smoke_row"]');
    G.menus.closePause();
    remove();
    remove();
    out.removed = !G.menus.pauseRows.includes('smoke_row');
    G.menus.openPause();
    out.gone = !document.querySelector('.mg-ps [data-act="smoke_row"]') && document.querySelectorAll('.mg-ps [data-act="photo"]').length === 1;
    G.menus.closePause();
    return out;
  });
  h.assert(Object.values(rows).every(Boolean), 'addPauseRow: listed / ordered / sub / action closes pause / when / remove (' + JSON.stringify(rows) + ')');

  // ---- the 7-row pause menu (mission running) fits a 360x640 phone; danger row style ---------------------------------
  await page.setViewportSize({ width: 360, height: 640 });
  await page.waitForTimeout(300);
  await h.evalG((G) => {
    window.__smokeDanger = G.menus.addPauseRow({ id: 'smoke_danger', icon: 'stop', label: 'ミッションを中断', sub: '第2話「ストリートデビュー」', order: 12, cls: 'danger', action: () => {} });
    G.menus.openPause();
  });
  await page.waitForTimeout(900); // rows slide in (.28 s + 45 ms stagger)
  const psFit = await page.evaluate(() => {
    const vw = innerWidth;
    const vh = innerHeight;
    const rows = [...document.querySelectorAll('.mg-ps-menu [data-act]')].map((n) => {
      const b = n.getBoundingClientRect();
      return { act: n.dataset.act, top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height), in: b.left >= 0 && b.right <= vw && b.top >= 0 && b.bottom <= vh };
    });
    const row = document.querySelector('.mg-ps [data-act="smoke_danger"]');
    const ic = row && row.querySelector('.ic');
    return { vw, vh, rows, danger: !!row && row.classList.contains('danger'), icColor: ic ? getComputedStyle(ic).color : '' };
  });
  await h.evalG((G) => {
    G.menus.closePause();
    if (window.__smokeDanger) window.__smokeDanger();
    delete window.__smokeDanger;
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await step(0.2);
  h.log('pause @360x640: ' + psFit.rows.map((r) => r.act + ' ' + r.top + '-' + r.bottom).join(', '));
  h.assert(psFit.vw === 360 && psFit.vh === 640 && psFit.rows.length >= 7, 'pause menu at 360x640 has the 7 rows (' + psFit.rows.length + ')');
  h.assert(psFit.rows.every((r) => r.in), 'every pause row is inside the 360x640 viewport (' + JSON.stringify(psFit.rows.filter((r) => !r.in)) + ')');
  h.assert(psFit.rows.every((r) => r.h >= 44), 'pause rows keep >= 44 px touch targets (' + psFit.rows.map((r) => r.h).join(',') + ')');
  h.assert(psFit.danger && psFit.icColor === 'rgb(255, 61, 113)', "addPauseRow cls 'danger' gives a coral row (" + psFit.icColor + ')');

  // ---- サンドボックス使用 badge on save slots ------------------------------------------------------------------
  const sbx = await h.evalG((G) => {
    const S = G.sandbox;
    const was = S.used;
    const out = {};
    S.used = false;
    G.phone.open('save');
    out.clean = !document.querySelector('.mg-pa-save [data-badge="sandbox"]');
    G.phone.close();
    S.markUsed();
    G.phone.open('save');
    const b = document.querySelector('.mg-pa-save [data-badge="sandbox"]');
    out.badge = !!b && /サンドボックス使用/.test(b.textContent) && b.scrollWidth <= b.clientWidth + 1;
    G.phone.close();
    S.used = was;
    return out;
  });
  h.assert(sbx.clean && sbx.badge, 'save slot shows サンドボックス使用 only when sandbox.used (' + JSON.stringify(sbx) + ')');

  // ---- touch controls: reentrant hide tokens, down screen, UFO special2, no photo layout ---------------------
  const tc = await h.evalG((G) => {
    const T = G.touch;
    const out = {};
    G.events.emit('ui:controlsmode', { touch: true });
    G.debug.advance(1 / 30, { render: false });
    out.on = T.shown;
    out.noPhoto = !T.layouts || T.layouts.photo === undefined;
    const a = T.hide('smoke_a');
    const b = T.hide('smoke_b');
    out.two = !T.shown && T.hiddenBy.length === 2;
    a();
    a();
    out.stillHidden = !T.shown && T.hiddenBy.join() === 'smoke_b';
    // legacy save / restore channel nested inside a token
    const was = T.visible;
    T.setVisible(false);
    b();
    out.legacy = !T.shown;
    T.setVisible(was);
    out.back = T.shown && T.hiddenBy.length === 0;
    // the ダウン screen hides the controls until respawn
    G.player.setInvincible && G.player.setInvincible(false);
    G.player.kill({ type: 'bullet' });
    G.debug.advance(0.5, { render: false });
    out.down = G.player.state === 'dead' && !T.shown && T.hiddenBy.includes('down');
    const c = T.hide('smoke_c');
    G.player.respawn();
    G.debug.advance(0.5, { render: false });
    out.afterRespawn = !T.shown && T.hiddenBy.join() === 'smoke_c';
    c();
    out.respawned = T.shown;
    // UFO: special2 labelled by the controller → visible button
    const P = G.player;
    const x = P.pos.x + 8;
    const z = P.pos.z + 8;
    const v = G.debug.spawnVehicle('ufo', { pos: { x, y: G.world.heightAt(x, z) + 12, z }, yaw: 0 });
    G.debug.enterVehicle(v);
    G.debug.advance(0.5, { render: false });
    const s2 = T.button('special2');
    const lab = G.input.getActionLabel('special2');
    out.ufo = !!(lab && lab.visible !== false && s2 && !s2.classList.contains('mg-hidden') && s2.textContent.indexOf(lab.label) >= 0);
    P.exitVehicle({ instant: true });
    G.debug.advance(0.3, { render: false });
    if (G.vehicles && G.vehicles.despawn) G.vehicles.despawn(v);
    out.footNoS2 = !T.button('special2') || T.button('special2').classList.contains('mg-hidden') || G.input.context !== 'foot';
    G.events.emit('ui:controlsmode', { touch: !!G.input.isTouch });
    return out;
  });
  h.assert(Object.values(tc).every(Boolean), 'touch: hide tokens are reentrant, down screen hides until respawn, UFO special2, no photo layout (' + JSON.stringify(tc) + ')');

  // ---- plane throttle slider follows the simulated throttle; gadget hold opens the wheel in gadget states ----
  const gx = await h.evalG((G) => {
    const out = {};
    G.events.emit('ui:controlsmode', { touch: true });
    const P = G.player;
    const x = P.pos.x + 20;
    const z = P.pos.z + 20;
    const v = G.debug.spawnVehicle('prop_plane', { pos: { x, y: G.world.heightAt(x, z) + 1, z }, yaw: 0 });
    out.plane = !!v;
    if (v) {
      G.debug.enterVehicle(v);
      G.debug.advance(0.3, { render: false });
      const pct = () => {
        const n = document.querySelector('.mg-controls .mg-sld:not(.spring) .val');
        return n ? parseInt(n.textContent, 10) : -1;
      };
      const p0 = pct();
      G.input.simulate({ throttle: 0.8 });
      G.debug.advance(0.3, { render: false });
      const p1 = pct();
      G.input.simulate(null);
      G.debug.advance(0.3, { render: false });
      out.slider = p0 === 0 && p1 >= 75 && p1 <= 85;
      out.sliderPct = [p0, p1, pct()];
      P.exitVehicle({ instant: true });
      G.debug.advance(0.3, { render: false });
      G.vehicles.despawn(v);
    }
    const GD = G.gadgets;
    out.states = ['foot', 'jetpack', 'glide', 'skate', 'hoverboard'].every((s) => !!GD.wheelStates[s]);
    GD.unlock('jetpack');
    GD.equip('jetpack');
    GD.use();
    G.input.simulate({ buttons: { jump: true } });
    G.debug.advance(0.6, { render: false });
    out.jp = P.state === 'jetpack';
    G.input.simulate({ buttons: { jump: true, gadget: true } });
    for (let i = 0; i < 18 && G.ui.panelOpen !== 'wheel'; i++) G.debug.advance(1 / 30, { render: false });
    out.wheel = G.ui.panelOpen === 'wheel';
    G.input.simulate(null);
    if (G.ui.panelOpen) G.ui.closePanel();
    G.debug.advance(0.1, { render: false });
    if (P.state === 'jetpack') GD.use();
    GD.unequip();
    G.debug.advance(3, { render: false });
    out.landed = P.state === 'foot';
    G.events.emit('ui:controlsmode', { touch: !!G.input.isTouch });
    return out;
  });
  h.assert(gx.plane && gx.slider, 'plane throttle slider tracks the simulated throttle (' + JSON.stringify(gx) + ')');
  h.assert(gx.states && gx.jp && gx.wheel, 'gadget hold opens the wheel while on the jetpack (' + JSON.stringify(gx) + ')');

  // ---- text fit at 390 px: phone home names, list panel title / labels -----------------------------------------
  const fit = await h.evalG(async (G) => {
    const raf = () => new Promise((r) => requestAnimationFrame(() => r()));
    const over = (n) => n.scrollWidth > n.clientWidth + 1;
    const out = { w: innerWidth };
    G.phone.open();
    await raf();
    await raf();
    const names = [...document.querySelectorAll('.mg-ph-app .nm')];
    out.names = names.length;
    out.badNames = names.filter(over).map((n) => n.textContent);
    G.phone.close();
    const items = [];
    for (let i = 0; i < 6; i++) items.push({ id: 'f' + i, label: i % 2 ? 'ロングネーム・アサルトライフル改二型カスタム' : 'ハンドガン', sub: '弾薬 48 発付き', icon: 'gun', price: 13400 + i, locked: i === 5 ? 'Lv.3 または ミッション' : undefined });
    const hd = G.ui.listPanel({ title: 'コンビニ ミナトマート24 南住宅街店 駅前通り', sub: '解禁ランク 1 / 4', items, tabs: [{ id: 'a', label: '食品' }, { id: 'b', label: '日用品' }, { id: 'c', label: '買取' }, { id: 'd', label: '万引き' }] });
    G.economy.set(1234567, 'test');
    await raf();
    await raf();
    const title = document.querySelector('.mg-lp .mg-title');
    out.title = !!title && !over(title);
    const labels = [...document.querySelectorAll('.mg-lp .mg-row-label')];
    out.labels = labels.length;
    out.badLabels = labels.filter(over).map((n) => n.textContent);
    hd.close();
    return out;
  });
  h.log('fit', JSON.stringify(fit));
  h.assert(fit.names > 10 && fit.badNames.length === 0, 'phone home app names fit (' + JSON.stringify(fit.badNames) + ')');
  h.assert(fit.title && fit.labels === 6 && fit.badLabels.length === 0, 'list panel title / labels fit at ' + fit.w + ' px (' + JSON.stringify(fit) + ')');
};
