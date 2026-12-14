// MUGEN CITY — UI test room, skin B「親指アーク」(concept B).
//
// STUB: proves the path from a skin to the game (jump, get in / out, attack through G.input) on
// the shared framework. The full concept (four fixed slots on the thumb's arc, the ≡ tool handle
// with its fan, the pill …) is built from tools/uitest/README.md and the concept documents.

import { registerSkin } from './skins.js';

registerSkin({
  id: 'B',
  letter: 'B',
  name: '親指アーク',
  short: '親指',
  ghost: 'faint',
  help: [
    ['左半分をなぞる', '移動'],
    ['右半分をドラッグ', 'カメラ'],
    ['主（大）', '攻撃'],
    ['上', 'ジャンプ'],
    ['横', '乗る／降りる（乗り物の近く・乗っている間）'],
    'この案はまだ準備中です（ジャンプ・乗り降り・攻撃だけ）',
  ],
  mount(ctx) {
    ctx.label({ x: 195, y: 226, anchor: 'ct', text: 'B案は準備中：ジャンプ・乗り降り・攻撃だけ', tone: 'gold' });
    ctx.data.main = ctx.button({ id: 'main', x: 326, y: 752, size: 84, icon: 'attack', label: '攻撃', tone: 'coral', btn: 'attack' });
    ctx.data.up = ctx.button({ id: 'up', x: 306, y: 656, size: 62, icon: 'jump', label: 'ジャンプ', btn: 'jump' });
    ctx.data.side = ctx.button({ id: 'side', x: 230, y: 734, size: 56, icon: 'car_enter', label: '乗る', tone: 'cyan', btn: 'enterExit', hidden: true });
    ctx.controlsHeight(170);
  },
  update(s, dt, ctx) {
    const inVeh = s.player.inVehicle;
    ctx.data.side.show(inVeh || s.near.enterExit.visible || !!s.near.vehicle);
    ctx.data.side.set(inVeh ? { icon: 'exit', label: '降りる' } : { icon: 'car_enter', label: s.near.enterExit.label || '乗る' });
  },
});
