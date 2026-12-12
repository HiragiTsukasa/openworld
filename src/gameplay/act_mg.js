// MUGEN CITY — activities: shared mini-game controls (module `missions`, stage 2).
//
// mgControls({primary, secondary, quit, stick}) → {label(btn, text, icon), release()}: keeps the
// current input context (foot / boat) but freezes the player's own controls, relabels the on-screen
// buttons (primary = `attack`, secondary = `jump`, quit = `enterExit`; desktop: J / E = primary,
// Space = secondary, F = quit), hides the other action buttons and restores everything on release.
// `stick: false` also hides the touch movement stick (G.touch.noStick) for button-only games.
// mgPressed(name) / mgDown(name) / mgReleased(name) read the mapped buttons ('a' | 'b' | 'q').

import { G } from '../core/game.js';
import { safe } from './act_util.js';

const HIDE = ['aim', 'sprint', 'crouch', 'weaponNext', 'reload', 'emote', 'gadget', 'throttle', 'handbrake'];

export function mgControls(o) {
  const opts = o || {};
  const I = G.input;
  const P = G.player;
  const wasEnabled = !P || P.controlEnabled !== false;
  if (P && P.setControlEnabled) safe(() => P.setControlEnabled(false), 'ctl');
  const label = (btn, text, ic, visible) => {
    if (I && I.setActionLabel) safe(() => I.setActionLabel(btn, { label: text, icon: ic, visible: visible !== false, enabled: true }), 'label');
  };
  label('attack', opts.primary || '決定', opts.primaryIcon || 'check');
  label('jump', opts.secondary || '', opts.secondaryIcon || 'jump', !!opts.secondary);
  label('enterExit', opts.quit || 'やめる', 'close');
  let stickBack = null;
  if (opts.stick === false && G.touch && typeof G.touch.noStick === 'function') safe(() => (stickBack = G.touch.noStick('minigame')), 'stick');
  if (I && I.setActionLabel) for (const b of HIDE) safe(() => I.setActionLabel(b, { visible: false }), 'hide');
  let done = false;
  return {
    label,
    release() {
      if (done) return;
      done = true;
      if (P && P.setControlEnabled && wasEnabled) safe(() => P.setControlEnabled(true), 'ctl');
      if (stickBack) safe(stickBack, 'stick');
      stickBack = null;
      if (I && I.setActionLabel) {
        for (const b of ['attack', 'jump', 'enterExit'].concat(HIDE)) safe(() => I.setActionLabel(b, null), 'label');
      }
    },
  };
}

const MAP = { a: ['attack', 'interact'], b: ['jump'], q: ['enterExit'] };
function check(k, field) {
  const I = G.input;
  if (!I || !I.btn) return false;
  const list = MAP[k] || [k];
  for (let i = 0; i < list.length; i++) {
    const b = I.btn(list[i]);
    if (b && b[field]) return true;
  }
  return false;
}
export const mgPressed = (k) => check(k, 'pressed');
export const mgDown = (k) => check(k, 'down');
export const mgReleased = (k) => check(k, 'released');
