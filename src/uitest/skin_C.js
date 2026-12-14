// MUGEN CITY — UI test room, skin C「指ことば」(concept C: no buttons, gestures only).
//
// STUB: proves the path from gestures and a world chip to the game (jump, get in / out, attack
// through G.input) on the shared framework. The full gesture language (はらう, self-tap menu,
// ripples, pinch, edge-start ignore …) is built from tools/uitest/README.md and the concept documents.

import { registerSkin } from './skins.js';

registerSkin({
  id: 'C',
  letter: 'C',
  name: '指ことば',
  short: '指ことば',
  ghost: 'none',
  help: [
    ['左半分をなぞる', '移動'],
    ['右半分をドラッグ', 'カメラ'],
    ['右半分をタップ', '攻撃'],
    ['右半分を上へはらう', 'ジャンプ'],
    ['乗り物の上の「乗る」', '乗る（乗っている間は右半分をダブルタップで降りる）'],
    'この案はまだ準備中です（ジャンプ・乗り降り・攻撃だけ）',
  ],
  mount(ctx) {
    ctx.label({ x: 195, y: 226, anchor: 'ct', text: 'C案は準備中：ジャンプ・乗り降り・攻撃だけ', tone: 'gold' });
    ctx.edgeIgnore(12);
    ctx.setLook({ delay: 120 });
    ctx.zone('right', {
      tap: () => ctx.input.tapFor('attack', 120),
      swipeUp: () => ctx.input.tapFor('jump', 160),
      double: () => {
        if (ctx.state && ctx.state.player.inVehicle) ctx.input.tapFor('enterExit', 120);
      },
    });
    ctx.data.ride = ctx.chip({
      id: 'ride',
      icon: 'car_enter',
      label: '乗る',
      hidden: true,
      tap: () => {
        const ride = ctx.state && ctx.state.near.rideOffer;
        if (ride) ctx.input.tapFor(ride.via, 120);
      },
    });
  },
  update(s, dt, ctx) {
    const ride = !s.player.inVehicle ? s.near.rideOffer : null;
    ctx.data.ride.set({ at: ride ? ride.vehicle : null, label: ride ? ride.label : '乗る' });
    ctx.data.ride.show(!!ride);
  },
});
