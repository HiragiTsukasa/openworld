// MUGEN CITY — activities: shared mini-game controls (module `missions`, stage 2).
//
// mgControls({primary, secondary, quit}) → {label(btn, text, icon), release()}: pushes the input
// context 'minigame' (touch layout: big primary = `attack`, secondary = `jump`, quit = `enterExit`;
// desktop: LMB / E = primary, Space = secondary, F = quit), disables the player's movement and
// restores everything on release. mgPressed(name) / mgDown(name) read the mapped buttons.

import { G } from '../core/game.js';
import { safe } from './act_util.js';

let built = false;

function ensureLayout() {
  const T = G.touch;
  if (!T || !T.layouts) return;
  if (!T.layouts.minigame) {
    T.layouts.minigame = [
      { id: 'mgA', btn: 'attack', label: '決定', icon: 'check', size: 'xl', slot: 'p', tone: 'cyan' },
      { id: 'mgB', btn: 'jump', label: 'サブ', icon: 'jump', size: 'lg', ring: 1, a: 8 },
      { id: 'mgQ', btn: 'enterExit', label: 'やめる', icon: 'close', size: 'md', ring: 1, a: 72 },
    ];
    built = false;
  }
  if (!built && T.rebuild) {
    safe(() => T.rebuild(), 'touchRebuild');
    built = true;
  }
}

export function mgControls(o) {
  const opts = o || {};
  ensureLayout();
  const I = G.input;
  const P = G.player;
  let restore = null;
  if (I && I.pushContext) restore = safe(() => I.pushContext('minigame'), 'pushContext');
  if (P && P.setControlEnabled) safe(() => P.setControlEnabled(false), 'ctl');
  const label = (btn, text, ic, visible) => {
    if (I && I.setActionLabel) safe(() => I.setActionLabel(btn, { label: text, icon: ic, visible: visible !== false, enabled: true }), 'label');
  };
  label('attack', opts.primary || '決定', opts.primaryIcon || 'check');
  label('jump', opts.secondary || '', opts.secondaryIcon || 'jump', !!opts.secondary);
  label('enterExit', opts.quit || 'やめる', 'close');
  let done = false;
  return {
    label,
    release() {
      if (done) return;
      done = true;
      if (typeof restore === 'function') safe(restore, 'popContext');
      if (P && P.setControlEnabled) safe(() => P.setControlEnabled(true), 'ctl');
      if (I && I.setActionLabel) {
        safe(() => I.setActionLabel('attack', null), 'label');
        safe(() => I.setActionLabel('jump', null), 'label');
        safe(() => I.setActionLabel('enterExit', null), 'label');
      }
    },
  };
}

const MAP = { a: ['attack', 'interact'], b: ['jump'], q: ['enterExit'] };
export function mgPressed(k) {
  const I = G.input;
  if (!I || !I.btn) return false;
  for (const n of MAP[k] || [k]) {
    const b = I.btn(n);
    if (b && b.pressed) return true;
  }
  return false;
}
export function mgDown(k) {
  const I = G.input;
  if (!I || !I.btn) return false;
  for (const n of MAP[k] || [k]) {
    const b = I.btn(n);
    if (b && b.down) return true;
  }
  return false;
}
export function mgReleased(k) {
  const I = G.input;
  if (!I || !I.btn) return false;
  for (const n of MAP[k] || [k]) {
    const b = I.btn(n);
    if (b && b.released) return true;
  }
  return false;
}
