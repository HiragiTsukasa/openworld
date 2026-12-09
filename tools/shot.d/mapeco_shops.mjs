// map-eco shots: creative app (tabs + vehicle catalogue), car dealer (kart sorted last, preview
// framing), gun shop (gadget rows / discount badge).
//   MAPECO_OUT=/abs/dir/prefix node tools/shot.mjs --touch 1 --script tools/shot.d/mapeco_shops.mjs
import path from 'node:path';

export default async (page, h) => {
  const out = process.env.MAPECO_OUT || '/tmp/mapeco';
  const dir = path.dirname(out);
  const pre = path.basename(out);
  const shot = (n) => h.shot(path.join(dir, pre + '_' + n + '.png'));
  const tapText = async (re) => {
    const box = await h.evalG((G, src) => {
      const r = new RegExp(src);
      const els = [...document.querySelectorAll('[role=button],button,.mg-btn,div,span')].filter((e) => e.offsetParent && r.test(e.textContent.trim()) && e.children.length < 6);
      els.sort((a, b) => a.textContent.length - b.textContent.length);
      const e = els[0];
      if (!e) return null;
      const b = e.getBoundingClientRect();
      return [b.x + b.width / 2, b.y + b.height / 2];
    }, re.source);
    if (box) await page.touchscreen.tap(box[0], box[1]);
    return box;
  };
  await h.evalG((G) => {
    G.debug.setTime(12);
    const g = G.debug.findOpenGround(-300, 300, { radius: 25 }) || { x: -300, z: 300 };
    G.debug.teleport(g.x, g.z);
    G.debug.advance(1, { render: false });
    G.sandbox.openApp();
  });
  await h.wait(900);
  await shot('creative');
  await tapText(/^乗り物/);
  await h.wait(1000);
  await shot('catalog');
  console.log('catalog', JSON.stringify(await h.evalG(() => [...document.querySelectorAll('.mg-lp-row, .mg-list-row, [class*=row]')].slice(0, 4).map((n) => n.textContent.trim().slice(0, 60)))));
  await h.evalG((G) => {
    if (G.ui.panelOpen) G.ui.closePanel();
    if (G.phone && G.phone.close) G.phone.close();
  });
  const openShop = async (type) => {
    await h.evalG((G, t) => {
      if (G.ui.panelOpen) G.ui.closePanel();
      const p = G.world.pois.find((q) => q.type === t);
      if (p) G.debug.teleport(p.x + 3, p.z + 3);
      G.debug.setTime(13);
      G.debug.advance(0.5, { render: false });
      G.shops.open(p || t);
      G.debug.advance(0.3);
    }, type);
    await h.wait(900);
  };
  const tabs = () =>
    h.evalG(() => {
      const row = document.querySelector('.mg-lp .mg-tabs') || document.querySelector('.mg-tabs');
      const rr = row ? row.getBoundingClientRect() : null;
      return {
        row: rr ? [Math.round(rr.left), Math.round(rr.right), row.scrollWidth, row.clientWidth] : null,
        tabs: [...document.querySelectorAll('.mg-lp .mg-tab')].map((n) => {
          const b = n.getBoundingClientRect();
          return [n.textContent.trim(), Math.round(b.left), Math.round(b.right), n.scrollWidth > n.clientWidth + 1 ? 'CLIP' : ''];
        }),
      };
    });
  await openShop('car_dealer');
  await shot('car_dealer');
  console.log('dealer tabs', JSON.stringify(await tabs()));
  // the kart row (sorted after the cars) selected: preview framing
  const kart = await h.evalG((G) => {
    const rows = [...document.querySelectorAll('.mg-lp .mg-row')];
    const r = rows.find((n) => /カート/.test(n.textContent));
    if (!r) return { rows: rows.length, idx: -1 };
    r.scrollIntoView({ block: 'center' });
    return { rows: rows.length, idx: rows.indexOf(r), last: rows.slice(-3).map((n) => n.textContent.trim().slice(0, 24)) };
  });
  console.log('kart', JSON.stringify(kart));
  await h.wait(400);
  await tapText(/カート/);
  await h.wait(900);
  await h.evalG((G) => G.debug.advance(0.3));
  await shot('dealer_kart');
  await openShop('gun_shop');
  await shot('gun_shop');
  console.log('gun tabs', JSON.stringify(await tabs()));
  await tapText(/^ガジェット$/);
  await h.wait(900);
  await shot('gun_gadgets');
  await h.evalG((G) => {
    if (G.ui.panelOpen) G.ui.closePanel();
  });
};
