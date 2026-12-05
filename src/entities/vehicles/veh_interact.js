// MUGEN CITY — vehicle interactions (module vphys). Helper of vehicle.js:
//   makeInteractions(v) → the reusable interaction objects Vehicle.getInteractions picks from
//   (乗る / 助手席に乗る / 奪う / こじ開ける / 押す / ひっくり返す / 修理)
//   hasPopped(v) → any flat tyre

import * as THREE from 'three';
import { emitStimulus, playSound } from './veh_common.js';

const _v = new THREE.Vector3();

export function hasPopped(v) {
  const w = v.model.wheels;
  for (let i = 0; i < w.length; i++) if (w[i].popped) return true;
  return false;
}

export function makeInteractions(v) {
  const enterAs = (p, seat, passenger) => {
    if (p && typeof p.enterVehicle === 'function') p.enterVehicle(v, seat, passenger ? { passenger: true } : undefined);
  };
  return {
    enter: { id: 'enter', label: '乗る', icon: 'car', priority: 6, hold: 0, enabled: true, action: (p) => enterAs(p, 0, false) },
    passenger: {
      id: 'passenger', label: '助手席に乗る', icon: 'enter', priority: 3, hold: 0, enabled: true,
      action: (p) => enterAs(p, Math.max(1, v.freeSeat(true)), true),
    },
    jack: {
      id: 'jack', label: '奪う', icon: 'person', priority: 6, hold: 0, enabled: true,
      action: (p) => {
        if (v.locked) v.breakIn(p);
        emitStimulus('theft', v.pos, 30, 0.8, p);
        enterAs(p, 0, false);
      },
    },
    breakIn: {
      id: 'breakIn', label: 'こじ開ける', icon: 'lock', priority: 5, hold: 0.9, enabled: true,
      action: (p) => {
        v.breakIn(p);
        enterAs(p, 0, false);
      },
    },
    push: {
      id: 'push', label: '押す', icon: 'arrow_up', priority: 1, hold: 0, enabled: true,
      action: (p) => {
        if (!p || !p.pos) return;
        _v.set(v.pos.x - p.pos.x, 0, v.pos.z - p.pos.z);
        v.push(_v, 1);
        emitStimulus('nudge', v.pos, 10, 0.2, p);
      },
    },
    flip: {
      id: 'flip', label: 'ひっくり返す', icon: 'rotate_left', priority: 7, hold: 0.6, enabled: true,
      action: () => v.flip(),
    },
    repair: {
      id: 'repair', label: '修理', icon: 'wrench', priority: 2, hold: 2, enabled: true,
      action: () => {
        // roadside fix: tyres, engine running again, body patched up (not a full restoration)
        if (v.wrecked) return;
        const keep = Object.assign({}, v.zoneDamage);
        const hp = Math.max(v.health, v.maxHealth * 0.75);
        v.repair();
        v.health = hp;
        for (const k in keep) if (keep[k] > 0.2) v.damageZone(k, keep[k] * 0.5);
        playSound('ui_buy', v.pos, 0.6);
      },
    },
  };
}
