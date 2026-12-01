// MUGEN CITY — title / pause / settings screens (G.menus, ARCHITECTURE §18).
//
// FOUNDATION STUB — to be replaced by the `ui` module (keep the API). Registering `G.menus`
// makes hud.js hand the `pause` button and the pause screen over to this system.
//
//   G.menus.showTitle() / hideTitle() / titleShown      title: はじめる / つづきから / 設定
//   G.menus.startNewGame({confirm}) / continueGame()
//   G.menus.openPause() / closePause() / pauseShown      pause: 再開 / 設定 / タイトルへ
//   G.menus.openSettings()                                panel 'settings'
//
// Events: `game:new {}` (emitted before a fresh game starts — systems reset their state to the
// new-game defaults; the save is already erased), `title:closed {newGame}`.
// The title is skipped in test mode (`?test=1`); tests call `G.menus.showTitle()` themselves.

import { G, registerSystem } from '../core/game.js';
import { ui, el, icon, onTap, injectCSS } from './theme.js';

const CSS = `
.mg-title-screen{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;pointer-events:auto;
  padding:calc(var(--sat,0px) + 9vh) 24px calc(var(--sab,0px) + 22px);
  background:linear-gradient(180deg,rgba(5,7,16,.78) 0%,rgba(5,7,16,.18) 34%,rgba(5,7,16,.3) 56%,rgba(5,7,16,.9) 100%)}
.mg-title-screen .logo{font:900 46px/1 var(--mg-font);letter-spacing:.08em;text-align:center;
  background:linear-gradient(100deg,#36e0ff 10%,#ffffff 48%,#ff4fa3 92%);-webkit-background-clip:text;background-clip:text;
  color:transparent;filter:drop-shadow(0 0 18px rgba(54,224,255,.45)) drop-shadow(0 3px 0 rgba(0,0,0,.35))}
.mg-title-screen .logo small{display:block;font-size:58px;letter-spacing:.14em;margin-top:6px}
.mg-title-screen .jp{margin-top:14px;font:800 17px/1 var(--mg-font);letter-spacing:.62em;text-indent:.62em;color:#fff;
  text-shadow:0 0 12px rgba(255,79,163,.8),0 1px 2px #000}
.mg-title-screen .tag{margin-top:12px;font-size:12.5px;color:var(--mg-dim);letter-spacing:.12em;text-shadow:0 1px 2px #000}
.mg-title-screen .sp{flex:1}
.mg-title-screen .btns{display:flex;flex-direction:column;gap:12px;width:min(300px,84%)}
.mg-title-screen .btns .mg-btn{min-height:54px;font-size:17px;letter-spacing:.2em;text-indent:.2em;border-radius:16px}
.mg-title-screen .foot{margin-top:18px;font-size:10.5px;color:rgba(255,255,255,.5);letter-spacing:.08em}
.mg-pause-screen{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;
  pointer-events:auto;background:rgba(5,7,16,.66);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px)}
.mg-pause-screen .t{font:900 30px/1 var(--mg-font);letter-spacing:.3em;text-indent:.3em;margin-bottom:14px;
  text-shadow:0 0 16px rgba(54,224,255,.6)}
.mg-pause-screen .mg-btn{width:min(260px,74%);min-height:50px;font-size:15px;letter-spacing:.14em}
.mg-set-row{display:flex;align-items:center;gap:10px;min-height:50px;padding:6px 2px;border-bottom:1px solid var(--mg-line)}
.mg-set-row .lb{flex:1;min-width:0;font-weight:700}
.mg-set-row .ct{display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end;pointer-events:auto}
.mg-set-row .val{min-width:44px;text-align:center;font-weight:800;font-variant-numeric:tabular-nums}
.mg-seg{min-width:40px;min-height:36px;padding:0 9px;border-radius:10px;border:1px solid var(--mg-line);background:rgba(255,255,255,.06);
  color:var(--mg-text);font:700 12px/1 var(--mg-font);pointer-events:auto}
.mg-seg.on{background:linear-gradient(180deg,#3fe6ff,#1bb3e6);color:#04121a;border-color:transparent}
`;

const QUALITY = [
  ['auto', '自動'],
  ['low', '低'],
  ['medium', '中'],
  ['high', '高'],
  ['ultra', '最高'],
];

let titleNode = null;
let pauseNode = null;
let titleRestore = null;
let pauseRestore = null;
let prevCamMode = 'follow';

function button(label, cls, fn) {
  return onTap(el('button', { class: 'mg-btn' + (cls ? ' ' + cls : ''), text: label, attrs: { type: 'button' } }), () => {
    if (G.audio) {
      G.audio.unlock && G.audio.unlock();
      G.audio.play('ui_tap');
    }
    fn();
  });
}

function settingsRow(parent, label, build) {
  const row = el('div', { class: 'mg-set-row' });
  row.appendChild(el('div', { class: 'lb', text: label }));
  const ct = el('div', { class: 'ct' });
  build(ct);
  row.appendChild(ct);
  parent.appendChild(row);
}

function segmented(ct, options, get, set) {
  const nodes = [];
  const refresh = () => {
    const v = get();
    for (let i = 0; i < nodes.length; i++) nodes[i].classList.toggle('on', options[i][0] === v);
  };
  for (let i = 0; i < options.length; i++) {
    const b = onTap(el('button', { class: 'mg-seg', text: options[i][1], attrs: { type: 'button' } }), () => {
      set(options[i][0]);
      refresh();
    });
    nodes.push(b);
    ct.appendChild(b);
  }
  refresh();
}

function stepper(ct, get, set, min, max, step, fmt) {
  const val = el('div', { class: 'val', text: fmt(get()) });
  const change = (d) => {
    const v = Math.round(Math.max(min, Math.min(max, get() + d)) / step) * step;
    set(v);
    val.textContent = fmt(get());
  };
  ct.appendChild(onTap(el('button', { class: 'mg-seg', html: icon('minus', 16), attrs: { type: 'button', 'aria-label': '下げる' } }), () => change(-step)));
  ct.appendChild(val);
  ct.appendChild(onTap(el('button', { class: 'mg-seg', html: icon('plus', 16), attrs: { type: 'button', 'aria-label': '上げる' } }), () => change(step)));
}

const ON_OFF = [
  [true, 'オン'],
  [false, 'オフ'],
];
const percent = (v) => Math.round(v * 100) + '%';

export const menus = registerSystem({
  name: 'menus',
  order: 29,
  stub: true,
  runWhenPaused: true,

  /** true while the title screen is up */
  titleShown: false,
  /** true while the pause screen is up */
  pauseShown: false,

  /** showTitle() — title screen over a slow cinematic camera; gameplay input is suspended. */
  showTitle() {
    if (this.titleShown) return;
    this.titleShown = true;
    if (ui.panelOpen) ui.closePanel();
    if (G.time.paused) G.setPaused(false);
    const node = (titleNode = el('div', { class: 'mg-title-screen' }));
    node.appendChild(el('div', { class: 'logo', html: 'MUGEN<small>CITY</small>' }));
    node.appendChild(el('div', { class: 'jp', text: 'ムゲンシティ' }));
    node.appendChild(el('div', { class: 'tag', text: '無限島で、なんでもできる。' }));
    node.appendChild(el('div', { class: 'sp' }));
    const btns = el('div', { class: 'btns' });
    const has = !!(G.save && G.save.hasSave && G.save.hasSave());
    btns.appendChild(button('はじめる', has ? '' : 'primary', () => this.startNewGame({ confirm: true })));
    const cont = button('つづきから', has ? 'primary' : 'disabled', () => this.continueGame());
    if (!has) cont.setAttribute('disabled', '');
    btns.appendChild(cont);
    btns.appendChild(button('設定', 'ghost', () => this.openSettings()));
    node.appendChild(btns);
    node.appendChild(el('div', { class: 'foot', text: 'MUGEN CITY  v' + (G.version || '0') }));
    ui.layer('title', 35).appendChild(node);
    titleRestore = G.input.pushContext('menu');
    if (G.hud) G.hud.setVisible(false);
    if (G.player && G.player.setControlEnabled) G.player.setControlEnabled(false);
    if (G.cameraRig) {
      prevCamMode = G.cameraRig.mode;
      G.cameraRig.setMode('cinematic');
    }
  },

  /** hideTitle() — removes the title screen and gives control back to the player. */
  hideTitle() {
    if (!this.titleShown) return;
    this.titleShown = false;
    if (titleNode) titleNode.remove();
    titleNode = null;
    if (titleRestore) titleRestore();
    titleRestore = null;
    if (G.hud) G.hud.setVisible(true);
    const p = G.player;
    if (p && p.setControlEnabled) p.setControlEnabled(true);
    if (G.cameraRig) {
      G.cameraRig.setMode(p && p.vehicle ? 'vehicle' : prevCamMode === 'cinematic' ? 'follow' : prevCamMode);
      if (G.cameraRig.snap) G.cameraRig.snap();
    }
  },

  /**
   * startNewGame({confirm}) — erases the save, emits `game:new`, closes the title. With
   * `confirm: true` and an existing save the player is asked first. → Promise<boolean>
   */
  async startNewGame(opts) {
    const has = !!(G.save && G.save.hasSave && G.save.hasSave());
    if (has && opts && opts.confirm) {
      const choice = await ui.dialog({
        title: 'はじめから',
        text: 'セーブデータを消して、最初から始めますか?',
        choices: [{ label: 'はじめる', style: 'danger' }, { label: 'やめる' }],
      });
      if (choice !== 0) return false;
    }
    if (G.save && G.save.reset) G.save.reset();
    G.newGame = true;
    G.events.emit('game:new', {});
    this.hideTitle();
    G.events.emit('title:closed', { newGame: true });
    ui.banner('ムゲンシティ', 'ようこそ、無限島へ', { style: 'area', duration: 3.5 });
    return true;
  },

  /** continueGame() — closes the title and continues with the loaded save. */
  continueGame() {
    this.hideTitle();
    G.events.emit('title:closed', { newGame: false });
  },

  /** openPause() — pauses the game and shows the pause screen. */
  openPause() {
    if (this.titleShown) return;
    if (ui.panelOpen) ui.closePanel();
    if (!G.time.paused) G.setPaused(true);
    else this._showPause(true);
  },

  /** closePause() — resumes the game. */
  closePause() {
    if (ui.panelOpen) ui.closePanel();
    if (G.time.paused) G.setPaused(false);
    else this._showPause(false);
  },

  /** openSettings() → true when the settings panel opened. */
  openSettings() {
    return ui.openPanel('settings');
  },

  _showPause(show) {
    if (show) {
      if (pauseNode || this.titleShown) return;
      this.pauseShown = true;
      pauseNode = el('div', { class: 'mg-pause-screen' });
      pauseNode.appendChild(el('div', { class: 't', text: '一時停止' }));
      pauseNode.appendChild(button('再開', 'primary', () => this.closePause()));
      pauseNode.appendChild(button('設定', '', () => this.openSettings()));
      pauseNode.appendChild(button('タイトルへ', 'ghost', () => {
        if (G.save && G.save.now) G.save.now();
        this.closePause();
        this.showTitle();
      }));
      ui.layer('pause', 38).appendChild(pauseNode);
      pauseRestore = G.input.pushContext('menu');
    } else {
      this.pauseShown = false;
      if (pauseNode) pauseNode.remove();
      pauseNode = null;
      if (pauseRestore) pauseRestore();
      pauseRestore = null;
    }
  },

  init() {
    injectCSS('menus', CSS);
    const S = G.settings;
    ui.registerPanel('settings', {
      open(body) {
        const head = el('div', { class: 'mg-sheet-head' });
        head.appendChild(el('div', { class: 'mg-title', text: '設定' }));
        head.appendChild(onTap(el('div', { class: 'mg-icon-btn', html: icon('close', 22) }), () => ui.closePanel()));
        body.appendChild(head);
        const list = el('div', { class: 'mg-scroll mg-sheet-body' });
        body.appendChild(list);
        settingsRow(list, '画質', (ct) =>
          segmented(ct, QUALITY, () => S.get('quality', 'auto'), (v) => {
            S.set('quality', v);
            if (v !== 'auto' && G.quality) G.quality.set(v);
          })
        );
        settingsRow(list, '解像度の自動調整', (ct) =>
          segmented(ct, ON_OFF, () => S.get('dynamicResolution', true) !== false, (v) => {
            S.set('dynamicResolution', v);
            if (G.quality) G.quality.setAuto(v);
          })
        );
        settingsRow(list, '視点感度', (ct) => stepper(ct, () => S.get('lookSensitivity', 1), (v) => S.set('lookSensitivity', v), 0.3, 2.5, 0.1, (v) => v.toFixed(1)));
        settingsRow(list, '上下反転', (ct) => segmented(ct, ON_OFF, () => S.get('invertY', false) === true, (v) => S.set('invertY', v)));
        settingsRow(list, '全体の音量', (ct) => stepper(ct, () => S.get('volumeMaster', 0.8), (v) => S.set('volumeMaster', v), 0, 1, 0.1, percent));
        settingsRow(list, '音楽', (ct) => stepper(ct, () => S.get('volumeMusic', 0.6), (v) => S.set('volumeMusic', v), 0, 1, 0.1, percent));
        settingsRow(list, '効果音', (ct) => stepper(ct, () => S.get('volumeSfx', 0.9), (v) => S.set('volumeSfx', v), 0, 1, 0.1, percent));
        settingsRow(list, '振動', (ct) => segmented(ct, ON_OFF, () => S.get('haptics', true) !== false, (v) => S.set('haptics', v)));
        settingsRow(list, 'FPS表示', (ct) =>
          segmented(ct, ON_OFF, () => S.get('showFps', false) === true, (v) => {
            S.set('showFps', v);
            if (G.debug && G.debug.setOverlay) G.debug.setOverlay(v);
          })
        );
      },
    });
    G.events.on('game:pause', (e) => {
      // photo mode pauses the world too, but brings its own overlay
      const paused = !!(e && e.paused);
      this._showPause(paused && !(G.photo && G.photo.active));
    });
    G.events.on('game:ready', () => {
      if (!G.flags.test && !G.flags.notitle) this.showTitle();
    });
  },

  update() {
    if (!G.input.btn('pause').pressed || this.titleShown) return;
    if (G.photo && G.photo.active) return; // photo mode handles its own exit
    if (ui.panelOpen) ui.closePanel();
    else if (G.time.paused) this.closePause();
    else this.openPause();
  },
});

export default menus;
