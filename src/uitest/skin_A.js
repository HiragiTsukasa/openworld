// MUGEN CITY — UI test room, skin A「おまかせボタン」(concept A).
//
// STUB: proves the path from a skin to the game (jump, get in / out, attack through G.input) on
// the shared framework. The full concept (one smart main button, two sub buttons, action ring on a
// long press, world chips …) is built from tools/uitest/README.md and the concept documents.

import { registerSkin } from './skins.js';

registerSkin({
  id: 'A',
  letter: 'A',
  name: 'おまかせボタン',
  short: 'おまかせ',
  ghost: 'faint',
  help: [
    ['左半分をなぞる', '移動（大きく倒し続けるとダッシュ）'],
    ['右半分をドラッグ', 'カメラ'],
    ['大きいボタン', '攻撃（押している間）'],
    ['小さいボタン', 'ジャンプ'],
    ['乗る／降りる', '乗り物の近く・乗っている間だけ出ます'],
    'この案はまだ準備中です（ジャンプ・乗り降り・攻撃だけ）',
  ],
  mount(ctx) {
    ctx.label({ x: 195, y: 226, anchor: 'ct', text: 'A案は準備中：ジャンプ・乗り降り・攻撃だけ', tone: 'gold' });
    ctx.data.main = ctx.button({ id: 'main', x: 316, y: 738, size: 88, icon: 'attack', label: '攻撃', tone: 'coral', btn: 'attack' });
    ctx.data.jump = ctx.button({ id: 'jump', x: 222, y: 768, size: 56, icon: 'jump', label: 'ジャンプ', btn: 'jump' });
    ctx.data.ride = ctx.button({ id: 'ride', x: 292, y: 640, size: 56, icon: 'car_enter', label: '乗る', tone: 'cyan', btn: 'enterExit', hidden: true });
    ctx.controlsHeight(170);
  },
  update(s, dt, ctx) {
    const inVeh = s.player.inVehicle;
    const near = s.near.enterExit.visible || !!s.near.vehicle;
    ctx.data.ride.show(inVeh || near);
    if (inVeh) ctx.data.ride.set({ icon: 'exit', label: s.vehicle && s.vehicle.canBail ? '飛び降りる' : '降りる' });
    else ctx.data.ride.set({ icon: 'car_enter', label: s.near.enterExit.label || '乗る' });
    ctx.data.main.set({ label: s.weapon.kind === 'ranged' ? '撃つ' : '攻撃', icon: s.weapon.kind === 'ranged' ? 'w_pistol' : 'attack' });
  },
});
