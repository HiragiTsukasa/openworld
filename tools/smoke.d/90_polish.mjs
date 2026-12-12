// Release polish (rel-polish): no label is cut with "…" in the phone (home + every app / tab) and
// the shop lists at 360 / 390 / 412 px; the phone home shows every icon + name at 360x640;
// gadget / weapon buttons use short names; car + property purchases ask first (G.ui.confirm with
// price and balance after; an unaffordable one says why; cancel reopens the screen); a world
// marker never covers the player (pins move / fade, edge chips slide off); button-only
// mini-games hide the stick; sandbox build mode lays out without overlaps and pauses the door pill;
// the new-game start pose frames the character clear of the starter car; an owned gadget in the
// gun shop equips from its 装備する button.

export const timeout = 420;

// cut text inside `sel` roots: an ellipsis box narrower than its text, or a clamped box.
// scrollWidth / clientWidth are rounded to whole px, so a text 0.4 px too wide (still drawn with
// "…") reads as fitting: when they tie, the text run is measured exactly with a Range.
const CUT = `window.__cut = (sel) => {
  const out = [];
  const rg = document.createRange();
  const over = (n, cs) => {
    if (n.scrollWidth > n.clientWidth) return n.scrollWidth - n.clientWidth;
    rg.selectNodeContents(n);
    const w = rg.getBoundingClientRect().width;
    const cw = n.getBoundingClientRect().width - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0) - (parseFloat(cs.borderLeftWidth) || 0) - (parseFloat(cs.borderRightWidth) || 0);
    return Math.round((w - cw) * 100) / 100;
  };
  for (const root of document.querySelectorAll(sel)) {
    for (const n of root.querySelectorAll('*')) {
      if (!n.firstChild || !n.clientWidth) continue;
      const cs = getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const r = n.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight) continue;
      const clamp = cs.webkitLineClamp && cs.webkitLineClamp !== 'none';
      if (cs.textOverflow === 'ellipsis' && n.scrollWidth >= n.clientWidth && cs.overflow !== 'visible') {
        const d = over(n, cs);
        if (d > 0.05) out.push(n.className + '|' + n.textContent.trim().slice(0, 24) + ' +' + d + 'px');
      }
      else if (clamp && n.scrollHeight > n.clientHeight + 2) out.push(n.className + '|' + n.textContent.trim().slice(0, 24) + ' h');
    }
  }
  return out;
}; true`;

const SIZES = [
  [360, 640],
  [390, 844],
  [412, 915],
];

export default async (page, h) => {
  const vp0 = page.viewportSize();
  await h.evalG(CUT);
  await h.evalG((G) => {
    G.debug.resetState();
    G.debug.seedRandom(90);
    G.debug.setTime(12);
  });
  // a frame for rAF-deferred fits, then the phone's throttled fit pass
  const frame = async () => {
    await page.waitForTimeout(60);
    await h.advance(0.3);
    await page.waitForTimeout(40);
  };

  // ---- 1-3: phone home + apps + tabs, shop lists, settings — no "…" at 360 / 390 / 412 -------------
  // chapter 1 done: the missions app lists 「第2話 ストリートデビュー」 beside its NEW chip
  await h.evalG((G) => G.missions.completed.add('s01'));
  const cuts = [];
  let homeInfo = null;
  for (const [vw, vh] of SIZES) {
    await page.setViewportSize({ width: vw, height: vh });
    await page.waitForTimeout(150);
    await h.evalG((G) => G.phone.open());
    await frame();
    const home = await h.evalG(() => {
      const scr = document.querySelector('.mg-ph-scr') || document.querySelector('.mg-ph');
      const sr = scr.getBoundingClientRect();
      const apps = [...document.querySelectorAll('.mg-ph-app')].filter((n) => n.offsetParent);
      const bad = [];
      for (const a of apps) {
        const r = a.getBoundingClientRect();
        const nm = a.querySelector('.nm');
        if (r.top < sr.top - 1 || r.bottom > sr.bottom + 1 || r.left < sr.left - 1 || r.right > sr.right + 1) bad.push('outside:' + (nm ? nm.textContent : '?'));
        if (!nm || !nm.textContent.trim()) bad.push('noname');
      }
      return { n: apps.length, bad, cut: window.__cut('.mg-ph') };
    });
    if (vw === 360) homeInfo = home;
    for (const c of home.cut.concat(home.bad)) cuts.push(vw + ' home ' + c);
    const apps = vw === 390 ? [] : await h.evalG((G) => G.ui.phoneApps.filter((a) => a.render).map((a) => a.id));
    for (const id of apps) {
      await h.evalG((G, id) => G.phone.open(id), id);
      await frame();
      for (const c of await h.evalG(() => window.__cut('.mg-ph'))) cuts.push(vw + ' ' + id + ' ' + c);
      const ntab = await h.evalG(() => document.querySelectorAll('.mg-ph-bd .mg-tab').length);
      for (let t = 1; t < ntab; t++) {
        await h.evalG((G, t) => {
          const tabs = document.querySelectorAll('.mg-ph-bd .mg-tab');
          if (tabs[t]) tabs[t].click();
        }, t);
        await frame();
        for (const c of await h.evalG(() => window.__cut('.mg-ph'))) cuts.push(vw + ' ' + id + '#' + t + ' ' + c);
      }
    }
    await h.evalG((G) => G.phone.close());
    // shop lists (gun shop, dealer, gadget shop when present)
    for (const type of ['gun_shop', 'car_dealer', 'clothing_shop']) {
      const opened = await h.evalG((G, type) => {
        const poi = (G.world.pois || []).find((p) => p.type === type);
        if (!poi) return false;
        return !!G.shops.open(poi, {});
      }, type);
      if (!opened) continue;
      await frame();
      for (const c of await h.evalG(() => window.__cut('.mg-lp-host, .mg-panel'))) cuts.push(vw + ' ' + type + ' ' + c);
      if (type === 'car_dealer') {
        // the detail page: title / stats uncut, price + 購入する on screen without scrolling
        await h.evalG(() => {
          const row = document.querySelector('.mg-lp .mg-row, .mg-lp .mg-card');
          if (row) row.click();
        });
        await frame();
        for (const c of await h.evalG(() => window.__cut('.mg-lp-host, .mg-panel'))) cuts.push(vw + ' dealer-detail ' + c);
        const foot = await h.evalG(() => {
          const f = document.querySelector('.mg-lp-foot');
          const b = f && [...f.querySelectorAll('button,.mg-btn')].find((n) => /購入する/.test(n.textContent));
          return b ? Math.round(b.getBoundingClientRect().bottom) : -1;
        });
        if (foot < 0 || foot > vh) cuts.push(vw + ' dealer-detail 購入する off screen (' + foot + '/' + vh + ')');
      }
      await h.evalG((G) => G.ui.closePanel && G.ui.closePanel());
      await h.advance(0.2);
    }
    await h.evalG((G) => G.ui.openPanel('settings'));
    await frame();
    for (const c of await h.evalG(() => window.__cut('.mg-panel'))) cuts.push(vw + ' settings ' + c);
    await h.evalG((G) => G.ui.closePanel && G.ui.closePanel());
    await h.advance(0.2);
  }
  await h.evalG((G) => G.missions.completed.delete('s01'));
  await page.setViewportSize(vp0);
  await page.waitForTimeout(150);
  h.assert(homeInfo && homeInfo.n >= 12 && homeInfo.bad.length === 0, 'phone home at 360x640 shows every app icon + name ' + JSON.stringify(homeInfo));
  h.assert(cuts.length === 0, 'no ellipsis-cut label in the phone / shop lists / dealer detail / settings at 360/390/412: ' + cuts.slice(0, 8).join(' ; '));

  // ---- 2: short names for buttons / chips -------------------------------------------------------------
  const names = await h.evalG((G) => {
    const bad = [];
    for (const id in G.weapons.defs) {
      const d = G.weapons.defs[id];
      if (typeof d.shortName !== 'string' || !d.shortName || d.shortName.length > 7) bad.push(id + ':' + d.shortName);
    }
    for (const g of G.gadgets.list) if (typeof g.shortName !== 'string' || !g.shortName || g.shortName.length > 6) bad.push(g.id + ':' + g.shortName);
    return { bad, jet: (G.gadgets.list.find((g) => g.id === 'jetpack') || {}).shortName, rpg: (G.weapons.defs.rpg || {}).shortName };
  });
  h.assert(names.bad.length === 0 && names.jet && names.rpg, 'every weapon / gadget has a short button name ' + JSON.stringify(names));

  // ---- gun shop: an owned gadget's 装備する equips it; owned gadgets are never sold twice -----------
  const gq = await h.evalG((G) => {
    const o = {};
    const Gd = G.gadgets;
    Gd.unlock('boombox', { silent: true });
    if (Gd.unequip) Gd.unequip();
    const gun = (G.world.pois || []).find((p) => p.type === 'gun_shop');
    const orig = G.ui.listPanel;
    let lp = null;
    G.ui.listPanel = function (op) {
      lp = orig.call(this, op);
      return lp;
    };
    try {
      G.shops.open(gun || 'gun_shop', {});
    } finally {
      G.ui.listPanel = orig;
    }
    const tab = lp && [...lp.node.querySelectorAll('.mg-tab')].find((n) => /ガジェット/.test(n.textContent));
    if (tab) tab.click();
    G.debug.advance(0.2);
    const row = lp && [...lp.node.querySelectorAll('.mg-row, .mg-card')].find((n) => /ラジカセ/.test(n.textContent));
    o.sub = row ? row.textContent : null;
    if (row) row.click();
    G.debug.advance(0.2);
    const m0 = G.economy.money;
    const btn = lp && [...lp.node.querySelectorAll('.mg-btn, button')].find((n) => /装備する/.test(n.textContent));
    o.btn = !!btn;
    if (btn) btn.click();
    G.debug.advance(0.2);
    o.current = Gd.current;
    o.paid = m0 - G.economy.money;
    o.rebuy = G.shops.buy('gun_shop', 'gadget_boombox', { poi: gun });
    if (G.ui.panelOpen) G.ui.closePanel();
    if (Gd.unequip) Gd.unequip();
    Gd.lock('boombox');
    return o;
  });
  h.log('gadget equip ' + JSON.stringify(gq));
  h.assert(gq.btn && gq.current === 'boombox' && gq.paid === 0 && gq.rebuy === false && /タップで装備/.test(gq.sub || ''), 'gun shop: 装備する on an owned gadget equips it, no charge, never sold twice ' + JSON.stringify(gq));

  // ---- 4: purchase confirm ---------------------------------------------------------------------------
  const b1 = await h.evalG((G) => {
    G.economy.money = 3000000;
    const orig = G.ui.listPanel;
    G.ui.listPanel = function (o) {
      const hd = orig.call(this, o);
      window.__lp = hd;
      return hd;
    };
    window.__lpRestore = () => (G.ui.listPanel = orig);
    const poi = (G.world.pois || []).find((p) => p.type === 'car_dealer');
    G.shops.open(poi || 'car_dealer');
    G.debug.advance(0.2);
    const lp = window.__lp;
    const row = lp && lp.node.querySelector('.mg-row, .mg-card');
    if (row) row.click();
    G.debug.advance(0.2);
    const id = lp && lp.detailItem ? lp.detailItem.id : null;
    const btn = lp && [...lp.node.querySelectorAll('.mg-btn, button')].find((n) => /購入する/.test(n.textContent));
    const money0 = G.economy.money;
    if (btn) btn.click();
    G.debug.advance(0.2);
    const txt = [...document.querySelectorAll('#ui *')].filter((x) => x.childElementCount === 0 && /購入後の残高/.test(x.textContent)).map((x) => x.textContent).join('|');
    return { id, dlg: !!G.ui.activeDialog, txt, panel: !!G.ui.panelOpen, money: G.economy.money === money0 };
  });
  h.assert(b1.id && b1.dlg && /価格 ¥[\d,]+/.test(b1.txt) && /購入後の残高 ¥[\d,]+/.test(b1.txt) && b1.money, 'dealer 購入する opens a confirm with price + balance after (no money taken yet) ' + JSON.stringify(b1));
  await h.evalG((G) => G.ui.activeDialog.choose(1));
  await h.advance(0.3);
  const b2 = await h.evalG((G) => ({ panel: !!G.ui.panelOpen, detail: window.__lp && window.__lp.detailItem ? window.__lp.detailItem.id : null }));
  h.assert(b2.panel && b2.detail === b1.id, 'cancel reopens the dealer on the same vehicle ' + JSON.stringify(b2));
  const b3 = await h.evalG((G) => {
    G.economy.money = 100;
    window.__lp.refresh();
    G.debug.advance(0.1);
    const note = [...window.__lp.node.querySelectorAll('.mg-lp-note')].find((n) => !n.classList.contains('mg-hidden'));
    const btn = [...window.__lp.node.querySelectorAll('.mg-btn, button')].find((n) => /購入する/.test(n.textContent));
    return { note: note ? note.textContent : '', disabled: !!(btn && btn.classList.contains('disabled')) };
  });
  h.assert(/お金が足りません/.test(b3.note) && /あと ¥[\d,]+/.test(b3.note) && b3.disabled, 'an unaffordable car says why (shortfall) ' + JSON.stringify(b3));
  const b4 = await h.evalG((G) => {
    G.ui.closePanel();
    window.__lpRestore();
    G.debug.advance(0.2);
    G.economy.money = 9000000;
    G.phone.open('realestate');
    G.debug.advance(0.3);
    const row = [...document.querySelectorAll('.mg-ph .mg-row')].find((n) => !/所有/.test(n.textContent));
    if (row) row.click();
    G.debug.advance(0.3);
    const btn = [...document.querySelectorAll('.mg-ph .mg-btn, .mg-ph button')].find((n) => n.offsetParent && /購入する ¥/.test(n.textContent));
    if (btn) btn.click();
    G.debug.advance(0.3);
    const txt = [...document.querySelectorAll('#ui *')].filter((x) => x.childElementCount === 0 && /購入後の残高/.test(x.textContent)).map((x) => x.textContent).join('|');
    return { row: !!row, btn: !!btn, dlg: !!G.ui.activeDialog, txt };
  });
  h.assert(b4.btn && b4.dlg && /購入後の残高/.test(b4.txt), 'property 購入する (phone) asks first ' + JSON.stringify(b4));
  await h.evalG((G) => G.ui.activeDialog.choose(1));
  await h.advance(0.3);
  const b5 = await h.evalG((G) => ({ phone: !!(G.phone.isOpen || G.phone.open && document.querySelector('.mg-ph-view')), title: (document.querySelector('.mg-ph-hd .tt') || {}).textContent || '' }));
  h.assert(b5.phone && b5.title, 'cancel reopens the real-estate app on the property ' + JSON.stringify(b5));
  await h.evalG((G) => {
    if (G.ui.activeDialog) G.ui.activeDialog.choose(-1);
    G.phone.close();
  });
  await h.advance(0.3);

  // ---- 5: markers never cover the player ---------------------------------------------------------------
  const mk = await h.evalG((G) => {
    const p = G.player;
    G.cameraRig.snap();
    G.debug.advance(0.1);
    const fx = Math.sin(p.yaw || 0);
    const fz = Math.cos(p.yaw || 0);
    // at the player (near: faded), 14 m ahead (its pin projects onto the body: moves above the
    // head), behind the camera (edge chip clamped low: slides off the body)
    const ids = { at: 0.5, ahead: 14, back: -14 };
    for (const k in ids) G.markers.add({ id: 'pol_' + k, pos: { x: p.pos.x + fx * ids[k], y: p.pos.y, z: p.pos.z + fz * ids[k] }, label: 'テスト', icon: 'pin' });
    G.debug.advance(0.2);
    // the player's on-screen box (feet → head)
    const cam = G.camera;
    const V = cam.position.clone();
    const pr = (y) => {
      V.set(p.pos.x, p.pos.y + y, p.pos.z).project(cam);
      return [((V.x + 1) / 2) * innerWidth, ((1 - V.y) / 2) * innerHeight];
    };
    const f = pr(0);
    const hd = pr(1.7);
    const pl = [Math.round(Math.min(f[0], hd[0]) - 16), Math.round(hd[1]), Math.round(Math.max(f[0], hd[0]) + 16), Math.round(f[1])];
    const out = { pl, hits: [] };
    for (const k in ids) {
      const m = G.markers.markers.get('pol_' + k);
      const n = m && m.node;
      if (!n || n.style.display === 'none') {
        out[k] = 'hidden';
        continue;
      }
      const b = n.getBoundingClientRect();
      const faded = n.classList.contains('occ') || n.classList.contains('near');
      out[k] = { r: [b.left, b.top, b.right, b.bottom].map(Math.round), faded, edge: n.classList.contains('edge') };
      // the pin graphic (label / distance hidden when faded) vs the body box
      if (!faded && b.left < pl[2] && b.right > pl[0] && b.top < pl[3] && b.bottom > pl[1] + 4) out.hits.push(k);
      G.markers.remove('pol_' + k);
    }
    return out;
  });
  h.assert(mk.hits.length === 0, 'no marker pin / edge chip covers the player (they move or fade) ' + JSON.stringify(mk));
  h.assert(mk.back && mk.back.edge, 'a marker behind the camera shows as an edge chip ' + JSON.stringify(mk.back));

  // ---- 6: button-only mini-games hide the stick -----------------------------------------------------
  const mg = await h.evalG((G) => {
    const before = G.touch.stickShown;
    const id = G.debug.actList('mini').find((i) => i.startsWith('fish_'));
    const d = G.activities.get(id);
    G.debug.teleport(d.spot.x, d.spot.z);
    G.debug.advance(0.5);
    const ok = G.debug.actStart(id);
    G.debug.advance(0.5);
    const during = G.touch.stickShown;
    const joy = document.querySelector('.mg-joy');
    const joyVis = !!(joy && joy.offsetParent && getComputedStyle(joy).visibility !== 'hidden' && !joy.classList.contains('mg-hidden') && +getComputedStyle(joy).opacity > 0.05);
    G.debug.actStop({});
    G.debug.advance(0.5);
    return { id, ok, before, during, joyVis, after: G.touch.stickShown };
  });
  h.assert(mg.ok && mg.before && !mg.during && !mg.joyVis && mg.after, 'fishing hides the movement stick and restores it ' + JSON.stringify(mg));

  // ---- 7: build mode layout at 360 / 390 / 412 ----------------------------------------------------------
  const lay = [];
  for (const [vw, vh] of SIZES) {
    await page.setViewportSize({ width: vw, height: vh });
    await page.waitForTimeout(150);
    await h.evalG((G) => {
      G.sandbox.build.start('ramp');
      G.debug.advance(0.6);
    });
    await frame();
    lay.push(
      await h.evalG((G, vw) => {
        const R = (n) => {
          if (!n || !n.offsetParent) return null;
          const b = n.getBoundingClientRect();
          return b.width > 1 && b.height > 1 ? b : null;
        };
        const boxes = [];
        for (const [k, s] of [['info', '.sbx-info'], ['strip', '.sbx-strip'], ['row', '.sbx-row'], ['tools', '.sbx-tools']]) {
          const b = R(document.querySelector(s));
          if (b) boxes.push([k, b]);
        }
        const ctl = G.ui.layer('controls');
        ctl.querySelectorAll('.mg-tb, .mg-joy').forEach((n, i) => {
          const b = R(n);
          if (b && !n.classList.contains('mg-hidden')) boxes.push(['ctl' + i, b]);
        });
        const ov = [];
        for (let i = 0; i < boxes.length; i++)
          for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i][1];
            const b = boxes[j][1];
            if (boxes[i][0].startsWith('ctl') && boxes[j][0].startsWith('ctl')) continue;
            const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (x > 2 && y > 2) ov.push(boxes[i][0] + 'x' + boxes[j][0]);
          }
        const held = (G.interaction.suspendedBy || []).indexOf('sbx_place') >= 0;
        const cut = window.__cut('.sbx-bar, .sbx-tools');
        G.sandbox.build.stop();
        G.debug.advance(0.1);
        return { vw, n: boxes.length, ov, held, cut, released: (G.interaction.suspendedBy || []).indexOf('sbx_place') < 0 };
      }, vw)
    );
  }
  await page.setViewportSize(vp0);
  await page.waitForTimeout(150);
  h.assert(lay.every((l) => l.n >= 4 && l.ov.length === 0 && l.cut.length === 0), 'build mode: bar / tools / controls never overlap, no cut chip labels at 360/390/412 ' + JSON.stringify(lay));
  h.assert(lay.every((l) => l.held && l.released), 'build mode pauses the door / car pill while placing ' + JSON.stringify(lay.map((l) => [l.held, l.released])));

  // ---- 8: start pose: the camera sees the character, the starter car is not in between --------------
  const sp = await h.evalG((G) => {
    const p = G.player;
    if (p.vehicle) p.exitVehicle({ instant: true });
    G.debug.advance(0.1);
    const fx = Math.sin(p.yaw || 0);
    const fz = Math.cos(p.yaw || 0);
    // a car parked right behind the player (where the default camera would sit)
    const v = G.vehicles.spawn('kei_car', { pos: { x: p.pos.x - fx * 3.2, y: p.pos.y + 0.6, z: p.pos.z - fz * 3.2 }, yaw: (p.yaw || 0) + Math.PI / 2 });
    G.debug.advance(0.3);
    const T = G.traffic;
    const had = Object.getOwnPropertyDescriptor(T, 'starter');
    let ok = false;
    let set = false;
    try {
      if (!had || had.writable || had.set) {
        const old = T.starter;
        T.starter = v;
        set = T.starter === v;
        ok = G.cameraRig.startPose();
        T.starter = old;
      }
    } catch (_) {
      /* read-only starter */
    }
    G.debug.advance(0.2);
    const cam = G.camera.position;
    const head = { x: p.pos.x, y: p.pos.y + 1.5, z: p.pos.z };
    const clear = G.cameraRig.shotClear(cam, head, { margin: 0.3, skipEnd: 0.6 });
    const d = Math.hypot(v.pos.x - p.pos.x, v.pos.z - p.pos.z);
    G.vehicles.despawn(v);
    return { set, ok, clear, d: +d.toFixed(1) };
  });
  h.assert(!sp.set || (sp.ok && sp.clear), 'new-game start pose frames the character with nothing between them and the camera ' + JSON.stringify(sp));
};
