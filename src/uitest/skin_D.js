// MUGEN CITY — UI test room, skin D「すっきりクラシック」(concept D).
//
// STUB: proves the path from a skin to the game (jump, get in / out, attack through G.input) on
// the shared framework. The full concept (fixed slots P A B C D E F, the ⋯ menu, the pill, set
// swaps …) is built from tools/uitest/README.md and the concept documents.

import { registerSkin } from './skins.js';

registerSkin({
  id: 'D',
  letter: 'D',
  name: 'すっきりクラシック',
  short: 'すっきり',
  ghost: 'faint',
  help: [
    ['左半分をなぞる', '移動'],
    ['右半分をドラッグ', 'カメラ'],
    ['P（大）', '攻撃'],
    ['A', 'ジャンプ'],
    ['ピル', '乗る／降りる（乗り物の近く・乗っている間）'],
    'この案はまだ準備中です（ジャンプ・乗り降り・攻撃だけ）',
  ],
  mount(ctx) {
    ctx.label({ x: 195, y: 226, anchor: 'ct', text: 'D案は準備中：ジャンプ・乗り降り・攻撃だけ', tone: 'gold' });
    ctx.data.p = ctx.button({ id: 'attack', x: 330, y: 736, size: 80, icon: 'attack', label: '攻撃', btn: 'attack' });
    ctx.data.a = ctx.button({ id: 'jump', x: 234, y: 729, size: 62, icon: 'jump', label: 'ジャンプ', btn: 'jump' });
    ctx.data.pill = ctx.pill({ id: 'ride', x: 376 - 52, y: 516, w: 104, h: 46, icon: 'car_enter', label: '乗る', tone: 'cyan', btn: 'enterExit', hidden: true });
    ctx.controlsHeight(170);
  },
  update(s, dt, ctx) {
    const inVeh = s.player.inVehicle;
    const ride = s.near.rideOffer;
    ctx.data.pill.show(inVeh || !!ride);
    if (inVeh) ctx.data.pill.set({ btn: 'enterExit', icon: 'exit', label: s.vehicle && s.vehicle.canBail ? '飛び降りる' : '降りる' });
    else if (ride) ctx.data.pill.set({ btn: ride.via, icon: 'car_enter', label: ride.label });
  },
});
