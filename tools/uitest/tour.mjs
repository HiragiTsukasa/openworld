// MUGEN CITY — UI test room: a screenshot tour of the room with the current UI.
//
//   node tools/uitest/run.mjs tools/uitest/tour.mjs --out /tmp/x/room.html [--skin A] [--size 360x640] [--shots dir]
//
// Shots (prefixed with the UI id and the viewport, e.g. now_390x844_…): an overview from above,
// the top bar (cropped), its 場所 and ？ drop-downs, every station as the 場所 list leaves the
// player there, and night. Returns the list of files.

export default async function (room) {
  const vp = room.page.viewportSize();
  const skin = await room.evalG((G) => G.uitest.skin);
  const pre = skin + '_' + vp.width + 'x' + vp.height + '_';
  const files = [];
  const shot = async (name) => files.push(await room.shot(pre + name));

  // overviews of the apron with the HUD hidden (debug camera): from the south over the helipad,
  // and from the west with the sea behind; then back to the player
  await room.evalG((G) => G.uitest.reset());
  await room.advance(0.5);
  await room.evalG((G) => G.ui.setHudMode('hidden'));
  await room.cam(2790, 40, -290, 2792, 0, -200);
  await room.advance(0.3);
  await shot('overview');
  await room.cam(2725, 45, -205, 2800, 0, -210);
  await room.advance(0.3);
  await shot('overview2');
  await room.camRelease();
  await room.evalG((G) => G.ui.setHudMode('foot'));
  await room.advance(0.3);

  // the top bar (cropped) and its drop-downs
  await room.evalG((G) => G.debug.render());
  const bar = await room.box('[data-uitest="bar"]');
  const barFile = room.shotDir + '/' + pre + 'topbar.png';
  await room.page.screenshot({ path: barFile, clip: { x: 0, y: 0, width: vp.width, height: Math.ceil(bar.y + bar.h + 6) } });
  files.push(barFile);
  await room.tapEl('[data-uitest="places"]');
  await shot('places');
  await room.tapEl('[data-uitest="places"]');
  await room.tapEl('[data-uitest="help"]');
  await shot('help');
  await room.tapEl('[data-uitest="help"]');

  // every station
  const places = await room.evalG((G) => G.uitest.places.map((p) => p.id));
  for (const id of places) {
    await room.goto(id);
    await room.advance(0.6);
    await shot('place_' + id);
  }
  // back to day, on foot at the start
  await room.reset();
  await shot('start');
  return files;
}
