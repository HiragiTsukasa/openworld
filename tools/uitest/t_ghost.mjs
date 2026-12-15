// MUGEN CITY — UI test room: ghost taps. A browser follows a touch with a `click` that is hit-tested
// only after the finger lifts; a ring, wheel, sheet, fan or drop-down that closes on that touch
// leaves the screen at once, so the click must not reach what lies beneath (over the minimap it
// would open the map). With real touch (CDP), in each concept UI A–D:
//   * the skin's own pop-up (A: the action ring, B: the ≡ fan, C: the self ring, D: the ⋯ fan)
//     opened, then closed by a tap on its backdrop right over the minimap: no 'map' press, no panel;
//   * a deliberate tap on the minimap right after still opens the map (the guard is not a blanket);
//   * the shared components (ctx.wheel, ctx.sheet): an item tap runs it (the sheet's buttons act on
//     click: that click must pass), a backdrop tap over the minimap closes it and nothing else;
//   * the room's top bar: the 場所 list closed by a tap over the minimap.
//
//   node tools/uitest/run.mjs tools/uitest/t_ghost.mjs --out <room.html> --no-build [--size 360x640] [--shots <dir>]
//   T_GHOST=A,C node tools/uitest/run.mjs …     only these UIs (default A,B,C,D, then the top bar)
//
// Returns {checks, passed, failed}; throws when a check failed.

export default async function (room) {
  const page = room.page;
  const vp = page.viewportSize();
  const tagSize = vp.width + 'x' + vp.height;
  const only = (process.env.T_GHOST || '').split(',').filter(Boolean);
  const want = (k) => (only.length ? only.includes(k) : true);
  const results = [];
  const check = (name, ok, info) => {
    results.push({ name, ok: !!ok, info: ok ? undefined : info });
    console.log((ok ? '  ok   ' : '  FAIL ') + name + (ok ? '' : '  ' + JSON.stringify(info).slice(0, 400)));
  };
  const wait = room.wait;
  // A's long press: on the right half where the ring is centred on the finger (design 230, 400 —
  // its centre is clamped to x 130–230, y 330–570), so lifting there leaves it open for a tap at
  // every size (at 72 % of a 360-wide screen the clamped ring puts an item under the finger)
  const S = Math.max(0.8, Math.min(1.14, Math.min(vp.width / 390, vp.height / 760)));
  const RX = Math.round(vp.width / 2 + (230 - 195) * S);
  const RY = Math.round(vp.height / 2 + (400 - 422) * S);

  /** the minimap's centre (css px) */
  const radar = () =>
    page.evaluate(() => {
      const n = document.querySelector('.mg-radar-slot');
      if (!n) return null;
      const r = n.getBoundingClientRect();
      return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
    });
  /** what the game did: presses since the last call, the open panel, the input context */
  const fired = async () => {
    const pr = await room.presses();
    const g = await room.evalG((G) => ({ panel: G.ui.panelOpen || null, menu: !!G.uitest.state().menu, ctx: G.input.context }));
    return { presses: pr, panel: g.panel, menu: g.menu, ctx: g.ctx };
  };
  const quietOK = (f) => !f.presses.includes('map') && !f.panel && !f.menu;
  /** after a check: a panel a ghost opened is closed again, so the next check starts clean */
  const settle = async (f) => {
    if (f && (f.panel || f.menu)) await closePanel();
  };
  /** a tap, then the browser's click (real time), then the game's next frames */
  const tapAt = async (p, id) => {
    await room.tap(p.x, p.y, { id });
    await wait(150);
    await room.advance(0.3);
  };
  const closePanel = async () => {
    await room.evalG((G) => {
      if (G.ui.panelOpen && G.ui.closePanel) G.ui.closePanel();
    });
    await room.advance(0.4);
    await room.presses();
  };
  const fresh = async (skin) => {
    await room.touch.endAll();
    await room.evalG((G) => G.uitest.reset());
    await room.advance(0.5);
    if ((await room.evalG((G) => G.uitest.skin)) !== skin) await room.setSkin(skin);
    await room.advance(0.6);
    await wait(250);
    await room.presses();
  };
  const exists = (sel) => page.evaluate((s) => !!document.querySelector(s), sel);

  /** each skin's own pop-up: open(it) → opened?; isOpen() */
  const OWN = {
    A: {
      what: 'the action ring (long press on the bare right half)',
      async open() {
        await room.touch.start(91, RX, RY);
        await wait(720);
        await room.advance(0.05);
        await room.touch.end(91);
        await wait(60);
        await room.advance(0.1);
      },
      isOpen: () => exists('.ut-skin-A .a-ring-bd'),
    },
    B: {
      what: 'the ≡ fan',
      async open() {
        await room.tapEl(room.skinEl('tool'));
        await wait(60);
        await room.advance(0.1);
      },
      isOpen: () => exists('.ut-skin-B .ub-back.on'),
    },
    C: {
      what: 'the self ring (a tap on the health bar)',
      async open() {
        await room.tapEl(room.skinEl('hit-self'), { id: 96 });
        await wait(420); // a tap that is no double tap lands after the double-tap window
        await room.advance(0.2);
      },
      isOpen: () => exists('.ut-skin-C .ut-pop'),
    },
    D: {
      what: 'the ⋯ fan',
      async open() {
        await room.tapEl(room.skinEl('more'));
        await wait(60);
        await room.advance(0.1);
      },
      isOpen: () => exists('.ut-skin-D .ud-back.on'),
    },
  };

  await room.recordPresses();
  for (const id of ['A', 'B', 'C', 'D']) {
    if (!want(id)) continue;
    console.log('-- ' + id);
    try {
      await fresh(id);
      const R = await radar();
      if (!R) throw new Error('no minimap');
      // 1. the skin's own pop-up, closed by a tap on its backdrop over the minimap
      const own = OWN[id];
      await own.open();
      const opened = await own.isOpen();
      if (opened) await room.shot('ghost_' + tagSize + '_' + id + '_open');
      await room.presses();
      await tapAt(R, 98);
      let f = await fired();
      check(id + ': ' + own.what + ' closed by a tap over the minimap — the map stays shut', opened && !(await own.isOpen()) && quietOK(f), { opened, f });
      await settle(f);
      // 2. a deliberate tap on the minimap right after: the map opens (only ghosts are swallowed)
      await tapAt(R, 99);
      f = await fired();
      check(id + ': a deliberate tap on the minimap right after opens the map', f.presses.includes('map') && f.panel === 'map', f);
      await closePanel();
      // 3. the shared wheel: an item runs; the backdrop over the minimap closes it, nothing else
      await room.evalG((G) => {
        window.__ghostAct = '';
        G.uitest.skins.ctx.wheel({
          title: 'テスト',
          items: ['いち', 'に', 'さん', 'よん'].map((label) => ({ icon: 'dot', label, act: () => (window.__ghostAct = label) })),
        }).node.setAttribute('data-ut', 'ghost-wheel');
      });
      await room.advance(0.1);
      const item = await page.evaluate(() => {
        for (const n of document.querySelectorAll('[data-ut="ghost-wheel"] .ut-tb')) {
          if (!n.textContent.includes('に')) continue;
          const r = n.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }
        return null;
      });
      await room.presses();
      if (item) await tapAt(item, 97);
      let act = await page.evaluate(() => window.__ghostAct);
      f = await fired();
      check(id + ': shared wheel — an item tap runs it and closes the wheel, nothing beneath fires', act === 'に' && !(await exists('[data-ut="ghost-wheel"]')) && f.presses.length === 0 && quietOK(f), { act, f });
      await settle(f);
      await room.evalG((G) => {
        window.__ghostAct = '';
        G.uitest.skins.ctx.wheel({ title: 'テスト', items: [{ icon: 'dot', label: 'いち', act: () => (window.__ghostAct = 'いち') }] }).node.setAttribute('data-ut', 'ghost-wheel');
      });
      await room.advance(0.1);
      await tapAt(R, 98);
      act = await page.evaluate(() => window.__ghostAct);
      f = await fired();
      check(id + ': shared wheel — closed by a tap over the minimap, the map stays shut', !act && !(await exists('[data-ut="ghost-wheel"]')) && quietOK(f), { act, f });
      await settle(f);
      // 4. the shared sheet: its buttons act on click (that click must pass); backdrop over the minimap
      const openSheet = () =>
        room.evalG((G) => {
          window.__ghostAct = '';
          G.uitest.skins.ctx.sheet({
            title: 'テスト',
            items: ['いち', 'に', 'さん'].map((label) => ({ icon: 'dot', label, act: () => (window.__ghostAct = label) })),
          }).node.setAttribute('data-ut', 'ghost-sheet');
        });
      await openSheet();
      await room.advance(0.1);
      await room.shot('ghost_' + tagSize + '_' + id + '_sheet');
      const sb = await page.evaluate(() => {
        for (const n of document.querySelectorAll('[data-ut="ghost-sheet"] .ut-sheet button')) {
          if (!n.textContent.includes('さん')) continue;
          const r = n.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }
        return null;
      });
      await room.presses();
      if (sb) await tapAt(sb, 97);
      act = await page.evaluate(() => window.__ghostAct);
      f = await fired();
      check(id + ': shared sheet — a button tap runs it (its click passes) and closes the sheet', act === 'さん' && !(await exists('[data-ut="ghost-sheet"]')) && f.presses.length === 0 && quietOK(f), { act, f });
      await settle(f);
      await openSheet();
      await room.advance(0.1);
      await tapAt(R, 98);
      act = await page.evaluate(() => window.__ghostAct);
      f = await fired();
      check(id + ': shared sheet — closed by a tap over the minimap, the map stays shut', !act && !(await exists('[data-ut="ghost-sheet"]')) && quietOK(f), { act, f });
      await settle(f);
    } catch (err) {
      check(id + ' (threw)', false, String((err && err.message) || err).slice(0, 300));
      await room.touch.endAll();
      await closePanel().catch(() => {});
    }
  }

  // the room's own top bar: the 場所 list closed by a tap over the minimap
  if (want('bar')) {
    console.log('-- top bar');
    try {
      await fresh(only.find((k) => /^[A-D]$/.test(k)) || 'A');
      const R = await radar();
      await room.tapEl('[data-uitest="places"]');
      await room.advance(0.1);
      const opened = await exists('[data-uitest="drop-places"]');
      await room.presses();
      await tapAt(R, 98);
      const f = await fired();
      check('top bar: the 場所 list closed by a tap over the minimap — the map stays shut', opened && !(await exists('[data-uitest="drop-places"]')) && quietOK(f), { opened, f });
      await settle(f);
    } catch (err) {
      check('top bar (threw)', false, String((err && err.message) || err).slice(0, 300));
    }
  }

  const errs = await room.errors();
  check('no game / console errors', errs.length === 0, errs.slice(0, 3));
  const failed = results.filter((r) => !r.ok);
  console.log('\n' + (results.length - failed.length) + ' / ' + results.length + ' checks passed');
  const out = { checks: results.length, passed: results.length - failed.length, failed: failed.map((r) => r.name) };
  if (failed.length) throw new Error('failed: ' + out.failed.join(' | '));
  return out;
}
