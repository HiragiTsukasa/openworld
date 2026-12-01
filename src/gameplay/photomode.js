// MUGEN CITY — photo mode (G.photo, ARCHITECTURE §16).
//
// FOUNDATION STUB — to be replaced by the `sandbox` module (keep the API). Freezes the world
// (pause), hides the HUD and hands the camera to the rig's detached 'photo' mode: move stick =
// fly, drag = look. 「撮影」 plays the shutter and counts the photo (no image export — the game
// must not download files); 「もどる」 / the pause button leaves.
//
//   G.photo.enter() → bool, G.photo.exit(), G.photo.active, G.photo.toggle(), G.photo.shoot()
// Events: `photo:enter {}`, `photo:exit {}`, `photo:shot {count}`. Phone app: 「カメラ」.

import { G, registerSystem } from '../core/game.js';
import { ui, el, onTap } from '../ui/theme.js';

let node = null;
let restoreInput = null;
let prevMode = 'follow';
let wasPaused = false;

export const photo = registerSystem({
  name: 'photo',
  order: 90,
  stub: true,
  runWhenPaused: true,

  /** true while photo mode is on */
  active: false,
  /** photos taken this session */
  count: 0,

  /** enter() → true when photo mode started. */
  enter() {
    if (this.active || !G.cameraRig) return false;
    const p = G.player;
    if (p && (p.state === 'dead' || p.state === 'busted')) return false;
    if (G.menus && G.menus.titleShown) return false;
    this.active = true;
    if (ui.panelOpen) ui.closePanel();
    prevMode = G.cameraRig.mode;
    wasPaused = G.time.paused;
    if (!wasPaused) G.setPaused(true);
    restoreInput = G.input.pushContext('photo');
    G.cameraRig.setMode('photo');
    if (G.hud) G.hud.setVisible(false);
    node = el('div', { style: 'position:absolute;left:0;right:0;bottom:calc(var(--sab,0px) + 18px);display:flex;gap:12px;justify-content:center;pointer-events:none' });
    node.appendChild(onTap(el('button', { class: 'mg-btn primary', text: '撮影', attrs: { type: 'button' }, style: 'pointer-events:auto;min-width:120px' }), () => this.shoot()));
    node.appendChild(onTap(el('button', { class: 'mg-btn', text: 'もどる', attrs: { type: 'button' }, style: 'pointer-events:auto;min-width:120px' }), () => this.exit()));
    ui.layer('top').appendChild(node);
    G.events.emit('photo:enter', {});
    return true;
  },

  /** exit() — leaves photo mode and restores camera, HUD, input and pause state. */
  exit() {
    if (!this.active) return;
    this.active = false;
    if (node) node.remove();
    node = null;
    if (restoreInput) restoreInput();
    restoreInput = null;
    const p = G.player;
    G.cameraRig.setMode(p && p.vehicle ? 'vehicle' : prevMode === 'photo' || prevMode === 'free' || prevMode === 'cinematic' ? 'follow' : prevMode);
    if (G.hud) G.hud.setVisible(true);
    if (!wasPaused && G.time.paused) G.setPaused(false);
    G.events.emit('photo:exit', {});
  },

  /** toggle() */
  toggle() {
    if (this.active) this.exit();
    else this.enter();
  },

  /** shoot() → photo count (shutter sound + flash; nothing is saved). */
  shoot() {
    if (!this.active) return this.count;
    this.count++;
    if (G.audio) G.audio.play('shutter');
    if (G.fx) G.fx.flash(0xffffff, 0.7);
    if (G.stats) G.stats.inc('photos', 1);
    G.events.emit('photo:shot', { count: this.count });
    return this.count;
  },

  init() {
    ui.registerPhoneApp({ id: 'camera', name: 'カメラ', icon: 'camera', order: 50, onOpen: () => this.enter() });
  },

  update() {
    if (this.active && G.input.btn('pause').pressed) this.exit();
  },
});

export default photo;
