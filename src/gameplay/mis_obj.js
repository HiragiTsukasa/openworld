// MUGEN CITY — mission objective types (module `missions`).
//
// OBJ[type] = {text(run, st, step), start(run, st, step), update(run, st, dt) → true | 'fail
// reason' | undefined, end(run, st, step), progress(run, st, step) → sub text, bot(run, st,
// step)}. `bot` performs the action with debug helpers (teleport, instant entry, damage) so the
// mission bots and smoke tests exercise every step's real completion logic.
//
// Target specs (`step.target`, `step.dest`): a function (run) → {x, y?, z} | entity, a key of a
// tracked entity, a key of run.pos, or a plain {x, z}.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { safe, d2, playerRef, playerSpeed, vehClass, isDown, vehHealth, groundY, surfaceY, botMove, fmtTime } from './mis_util.js';
import { makeRing } from './mis_props.js';

const ICON_COL = { go: '#FFD23F', enemy: '#FF4D5E', friend: '#3DDC97', vehicle: '#2DE2E6', item: '#FFD23F' };

/** resolve(run, spec) → {x, y, z} position (live entity pos when the spec is an entity) | null */
export function resolve(run, spec) {
  if (!spec) return null;
  let s = spec;
  if (typeof s === 'function') s = safe(s, 'resolve', run);
  if (typeof s === 'string') s = run.get(s) || run.pos[s] || null;
  if (!s) return null;
  if (Array.isArray(s)) return null;
  if (s.pos && Number.isFinite(s.pos.x)) return s.pos;
  if (Number.isFinite(s.x) && Number.isFinite(s.z)) {
    if (!Number.isFinite(s.y)) s.y = groundY(s.x, s.z);
    return s;
  }
  return null;
}

function entityOf(run, spec) {
  let s = spec;
  if (typeof s === 'function') s = safe(s, 'entityOf', run);
  if (typeof s === 'string') s = run.get(s);
  return s && !Array.isArray(s) && s.pos ? s : null;
}

function listOf(run, spec) {
  let s = spec;
  if (typeof s === 'function') s = safe(s, 'listOf', run);
  if (typeof s === 'string') {
    const g = run.group(s);
    if (g.length) return g;
    const e = run.get(s);
    return e ? (Array.isArray(e) ? e : [e]) : [];
  }
  if (Array.isArray(s)) {
    const out = [];
    for (const k of s) {
      const e = typeof k === 'string' ? run.get(k) : k;
      if (Array.isArray(e)) out.push(...e);
      else if (e) out.push(e);
    }
    return out;
  }
  return s ? [s] : [];
}

/** does the player satisfy a step's vehicle requirement? → '' when fine, else a hint */
function modeHint(run, req) {
  const P = G.player;
  if (!req || req === 'any' || !P) return '';
  const v = P.vehicle;
  if (req === 'foot') return v ? '車を降りよう' : '';
  if (req === 'vehicle') return v ? '' : '乗り物で向かおう';
  if (typeof req === 'object') {
    if (!v) return '乗り物に乗ろう';
    if (req.class && vehClass(v) !== req.class && !(Array.isArray(req.class) && req.class.includes(vehClass(v)))) return req.hint || '指定の乗り物で来よう';
    if (req.id && v.def.id !== req.id && !(Array.isArray(req.id) && req.id.includes(v.def.id))) return req.hint || '指定の車で来よう';
    return '';
  }
  const want = run.get(req);
  if (want && !Array.isArray(want)) return v === want ? '' : want.def ? (want.def.name || '指定の車') + 'に乗って向かおう' : '指定の乗り物で向かおう';
  return '';
}

function inside(ref, pos, r, dyMax) {
  if (!ref || !pos) return false;
  if (Math.hypot(ref.x - pos.x, ref.z - pos.z) > r) return false;
  if (dyMax === Infinity) return true;
  return Math.abs(ref.y - pos.y) < Math.max(dyMax || 6, r);
}

function moveBotTo(run, pos, step, extra) {
  const o = Object.assign({}, extra);
  const v = G.player && G.player.vehicle;
  const cls = vehClass(v);
  if (step && step.air > 0) o.air = step.air;
  else if (cls === 'heli' || cls === 'plane') o.air = Number.isFinite(o.air) ? o.air : 0;
  if (Number.isFinite(pos.y) && !(o.air > 0) && cls !== 'boat') o.y = Math.max(pos.y, surfaceY(pos.x, pos.z)) + (v ? 0.6 : 0);
  botMove(pos.x, pos.z, o);
}

export const OBJ = {};

// ---- dialog only ---------------------------------------------------------------------------------
OBJ.talk = {
  update() {
    return true;
  },
};

// ---- wait (cut-scene beat / chatter while time passes) -------------------------------------------
OBJ.wait = {
  update(run, st, dt) {
    const step = st.step;
    return st.t >= (step.duration || 0);
  },
  bot(run, st) {
    st.t = 1e6;
  },
};

// ---- goto ------------------------------------------------------------------------------------------
// {target, radius, in: 'foot'|'vehicle'|key|{class,id}, stop: m/s, hold: s, air: m (bot), label, icon, dy}
OBJ.goto = {
  text(run, st, step) {
    return (step.label || '目的地') + 'へ向かえ';
  },
  start(run, st, step) {
    const pos = resolve(run, step.target);
    st.pos = pos;
    st.hold = 0;
    if (pos && step.marker !== false) run.dest(pos, { label: step.label || '', radius: step.radius || 4, icon: step.icon || 'flag', color: step.color });
  },
  update(run, st, dt) {
    const step = st.step;
    const pos = resolve(run, step.target) || st.pos;
    if (!pos) return true;
    const ref = playerRef();
    const r = step.radius || (G.player && G.player.vehicle ? 7 : 3.5);
    if (!inside(ref, pos, r, step.dy || (step.air ? Infinity : 8))) {
      st.hold = 0;
      st.hint = '';
      return undefined;
    }
    st.hint = modeHint(run, step.in);
    if (st.hint) return undefined;
    if (step.stop > 0 && playerSpeed() > step.stop) {
      st.hint = '停車しよう';
      return undefined;
    }
    st.hold += dt;
    if (step.hold > 0 && st.hold < step.hold) return undefined;
    return true;
  },
  progress(run, st, step) {
    if (st.hint) return st.hint;
    const pos = resolve(run, step.target) || st.pos;
    const ref = playerRef();
    if (step.hold > 0 && st.hold > 0) return 'キープ ' + Math.ceil(step.hold - st.hold) + '秒';
    return pos && ref ? Math.round(d2(pos, ref)) + 'm' : '';
  },
  end(run) {
    run.dest(null);
  },
  bot(run, st, step) {
    const pos = resolve(run, step.target) || st.pos;
    if (!pos) return;
    const P = G.player;
    if (step.in === 'foot' && P.vehicle) P.exitVehicle({ instant: true });
    else if (step.in && step.in !== 'any' && step.in !== 'foot' && step.in !== 'vehicle' && typeof step.in === 'string') {
      const v = run.get(step.in);
      if (v && P.vehicle !== v && v.def) P.enterVehicle(v, 0, { instant: true });
    }
    moveBotTo(run, pos, step);
  },
};

// ---- enter / steal a vehicle -------------------------------------------------------------------------
// {vehicle: key | fn, seat, label, steal}
OBJ.enter = {
  text(run, st, step) {
    const v = entityOf(run, step.vehicle);
    const name = step.label || (v && v.def ? v.def.name : '車');
    return step.steal ? '盗め: ' + name : name + 'に乗ろう';
  },
  start(run, st, step) {
    const v = entityOf(run, step.vehicle);
    st.v = v;
    if (v) run.mark('enter', { entity: v, icon: 'car', color: step.steal ? ICON_COL.enemy : ICON_COL.vehicle, label: step.label || (v.def ? v.def.name : ''), beam: true });
    if (v) run.blip('enter', { entity: v, icon: 'car', color: ICON_COL.vehicle, route: true, big: true });
  },
  update(run, st) {
    const step = st.step;
    const v = entityOf(run, step.vehicle) || st.v;
    const P = G.player;
    if (!v) return step.any && P && P.vehicle ? true : undefined;
    if (isDown(v)) return step.failText || '車が壊れてしまった';
    if (P && P.vehicle === v && (step.passenger || P.seat === 0 || P.seat === undefined)) return true;
    return undefined;
  },
  end(run) {
    run.unmark('enter');
    run.unblip('enter');
  },
  bot(run, st, step) {
    const v = entityOf(run, step.vehicle) || st.v;
    const P = G.player;
    if (!v || !P) return;
    if (P.vehicle && P.vehicle !== v) P.exitVehicle({ instant: true });
    botMove(v.pos.x + 3, v.pos.z + 3);
    v.locked = false;
    P.enterVehicle(v, step.passenger ? 1 : 0, { instant: true, force: true });
  },
};
OBJ.steal = Object.assign({}, OBJ.enter, {
  text(run, st, step) {
    const v = entityOf(run, step.vehicle);
    return '盗め: ' + (step.label || (v && v.def ? v.def.name : '車'));
  },
});

// ---- deliver a vehicle / passenger to a place ---------------------------------------------------------
// {what: 'vehicle'|'passenger', vehicle: key, npc: key, target, radius, stop, minHealth, label}
OBJ.deliver = {
  text(run, st, step) {
    return (step.what === 'passenger' ? '送り届けろ: ' : '運べ: ') + (step.label || '目的地');
  },
  start(run, st, step) {
    st.pos = resolve(run, step.target);
    if (st.pos) run.dest(st.pos, { label: step.label || '', radius: step.radius || 6, icon: step.icon || 'flag' });
    st.hold = 0;
  },
  update(run, st, dt) {
    const step = st.step;
    const P = G.player;
    const pos = resolve(run, step.target) || st.pos;
    if (step.what === 'passenger') {
      const n = entityOf(run, step.npc);
      if (!n || n.alive === false) return step.failText || '乗客がやられた';
      const v = P && P.vehicle;
      if (!v || n.vehicle !== v) {
        st.hint = n.vehicle ? '' : '乗客を乗せよう';
        return undefined;
      }
      st.hint = '';
      if (!inside(playerRef(), pos, step.radius || 9, 10)) return undefined;
      if (playerSpeed() > (step.stop || 2.5)) {
        st.hint = '停車しよう';
        return undefined;
      }
      st.hold += dt;
      if (st.hold < 0.6) return undefined;
      if (step.dropOff !== false) safe(() => n.exitVehicle({}), 'dropoff');
      return true;
    }
    const v = entityOf(run, step.vehicle) || (P && P.vehicle);
    if (!v) return undefined;
    if (isDown(v)) return step.failText || '車が壊れてしまった';
    if (step.minHealth > 0 && vehHealth(v) < step.minHealth) return step.failText || '積み荷がダメになった';
    if (!inside(v.pos, pos, step.radius || 7, 10)) return undefined;
    if (Math.abs(Number(v.speed) || 0) > (step.stop || 3)) {
      st.hint = '停車しよう';
      return undefined;
    }
    st.hint = '';
    return true;
  },
  progress(run, st, step) {
    if (st.hint) return st.hint;
    const pos = resolve(run, step.target) || st.pos;
    const ref = playerRef();
    return pos && ref ? Math.round(d2(pos, ref)) + 'm' : '';
  },
  end(run) {
    run.dest(null);
  },
  bot(run, st, step) {
    const pos = resolve(run, step.target) || st.pos;
    const P = G.player;
    if (!pos || !P) return;
    if (step.what === 'passenger') {
      const n = entityOf(run, step.npc);
      if (n && P.vehicle && n.vehicle !== P.vehicle) safe(() => n.enterVehicle(P.vehicle, 1, { instant: true }), 'botBoard');
    } else {
      const v = entityOf(run, step.vehicle);
      if (v && P.vehicle !== v) P.enterVehicle(v, 0, { instant: true, force: true });
    }
    moveBotTo(run, pos, step);
  },
};

// ---- board: an NPC gets into the player's vehicle --------------------------------------------------
// {npc: key, radius, seat, label}
OBJ.board = {
  text(run, st, step) {
    return (step.label || '乗客') + 'を乗せろ';
  },
  start(run, st, step) {
    const n = entityOf(run, step.npc);
    if (n) {
      run.mark('board', { entity: n, icon: 'person', color: ICON_COL.friend, label: step.label || '', beam: true });
      run.blip('board', { entity: n, icon: 'person', color: ICON_COL.friend, route: true, big: true });
    }
    st.wait = 0;
  },
  update(run, st, dt) {
    const step = st.step;
    const n = entityOf(run, step.npc);
    const P = G.player;
    if (!n || n.alive === false) return step.failText || '乗客がいなくなった';
    const v = P && P.vehicle;
    if (!v) {
      st.hint = '車に乗ろう';
      return undefined;
    }
    if (n.vehicle === v) return true;
    const d = d2(n.pos, v.pos);
    if (d > (step.radius || 14)) {
      st.hint = Math.round(d) + 'm';
      st.wait = 0;
      return undefined;
    }
    if (Math.abs(Number(v.speed) || 0) > 1.5) {
      st.hint = '停車しよう';
      return undefined;
    }
    st.hint = '乗車中…';
    if (st.wait === 0) {
      safe(() => n.enterVehicle(v, step.seat || (v.def && v.def.seats && v.def.seats.length > 1 ? 1 : 0), { walk: true }), 'board');
      if (G.ui) G.ui.speechBubble(n, step.greet || 'お願いします!', 2.5);
    }
    st.wait += dt;
    if (st.wait > 5 && n.vehicle !== v) safe(() => n.enterVehicle(v, step.seat || 1, { instant: true }), 'boardInstant');
    return n.vehicle === v ? true : undefined;
  },
  progress(run, st) {
    return st.hint || '';
  },
  end(run) {
    run.unmark('board');
    run.unblip('board');
  },
  bot(run, st, step) {
    const n = entityOf(run, step.npc);
    if (!n) return;
    const s = run.pos[step.npc + '_kerb'] || { x: n.pos.x + 4, z: n.pos.z + 4 };
    moveBotTo(run, s, step);
  },
};

// ---- pick up items ---------------------------------------------------------------------------------
// {items: group key | keys, count, label, radius}
OBJ.pickup = {
  text(run, st, step) {
    return (step.label || '荷物') + 'を回収しろ';
  },
  start(run, st, step) {
    st.items = listOf(run, step.items).filter((i) => !i.collected);
    st.total = step.count || st.items.length;
    st.got = 0;
    st.items.forEach((it, i) => {
      run.mark('item' + i, { entity: it, icon: step.icon || 'gift', color: ICON_COL.item, label: '', beam: true, distance: true });
      run.blip('item' + i, { entity: it, icon: step.icon || 'gift', color: ICON_COL.item, route: i === 0 });
      it.pickupRadius = step.radius || (G.player && G.player.vehicle ? 6 : 2.4);
    });
  },
  update(run, st) {
    const step = st.step;
    const ref = playerRef();
    const inVeh = !!(G.player && G.player.vehicle);
    let got = 0;
    let routed = false;
    for (let i = 0; i < st.items.length; i++) {
      const it = st.items[i];
      if (!it.collected && ref) {
        const r = step.radius || (inVeh ? 6.5 : 2.4);
        if (Math.hypot(ref.x - it.pos.x, ref.z - it.pos.z) < r && Math.abs(ref.y - it.pos.y) < 6) it.collect();
      }
      if (it.collected) {
        got++;
        if (!it._unmarked) {
          it._unmarked = true;
          run.unmark('item' + i);
          run.unblip('item' + i);
          run.vars.carried = (run.vars.carried || 0) + 1;
          if (G.ui && G.ui.floatText) G.ui.floatText(it.pos, '+1 ' + (step.label || '荷物'), { kind: 'money' });
        }
      } else if (!routed) {
        routed = true;
        if (st.routeIdx !== i) {
          st.routeIdx = i;
          run.blip('item' + i, { entity: it, icon: step.icon || 'gift', color: ICON_COL.item, route: true, big: true });
        }
      }
      if (it.animate) it.animate(run.elapsed);
    }
    st.got = got;
    return got >= st.total ? true : undefined;
  },
  progress(run, st) {
    return st.got + '/' + st.total;
  },
  end(run, st) {
    if (st.items) st.items.forEach((it, i) => {
      run.unmark('item' + i);
      run.unblip('item' + i);
    });
  },
  bot(run, st, step) {
    const it = st.items && st.items.find((x) => !x.collected);
    if (it) moveBotTo(run, { x: it.pos.x, y: it.pos.y, z: it.pos.z }, step);
  },
};

// ---- follow / tail -------------------------------------------------------------------------------------
// {target: key, min (too close, spotted), max (lost), dest (target's goal), radius, duration, spotTime, loseTime}
OBJ.follow = {
  text(run, st, step) {
    return step.label ? step.label + 'を尾行しろ' : '気づかれずに尾行しろ';
  },
  start(run, st, step) {
    const t = entityOf(run, step.target);
    if (t) {
      run.mark('tail', { entity: t, icon: 'eye', color: '#FFB547', label: '', beam: false });
      run.blip('tail', { entity: t, icon: 'car', color: '#FFB547', big: true });
    }
    st.close = 0;
    st.far = 0;
    st.tail = 0;
  },
  update(run, st, dt) {
    const step = st.step;
    const t = entityOf(run, step.target);
    if (!t || isDown(t)) return step.failText || '標的がいなくなった';
    const ref = playerRef();
    const d = d2(t.pos, ref);
    st.d = d;
    const min = step.min || 14;
    const max = step.max || 110;
    if (d < min) {
      st.close += dt;
      if (st.close > (step.spotTime || 3)) return '近づきすぎて気づかれた';
    } else st.close = Math.max(0, st.close - dt * 0.5);
    if (d > max) {
      st.far += dt;
      if (st.far > (step.loseTime || 9)) return '標的を見失った';
    } else st.far = 0;
    st.tail += dt;
    const dest = resolve(run, step.dest);
    if (dest && d2(t.pos, dest) < (step.radius || 30)) return true;
    if (step.duration > 0 && st.tail >= step.duration) return true;
    return undefined;
  },
  progress(run, st, step) {
    if (st.close > 0.5) return '近すぎる! ' + Math.round(st.d || 0) + 'm';
    if (st.far > 0.5) return '見失いそう! ' + Math.round(st.d || 0) + 'm';
    return '距離 ' + Math.round(st.d || 0) + 'm';
  },
  end(run) {
    run.unmark('tail');
    run.unblip('tail');
  },
  bot(run, st, step) {
    const t = entityOf(run, step.target);
    if (!t) return;
    const yaw = Number(t.yaw) || 0;
    const back = ((step.min || 14) + (step.max || 110)) * 0.4;
    // near the end of the tail: warp the target close to its goal to finish
    const dest = resolve(run, step.dest);
    if (dest && st.tail > 4 && typeof t.setTransform === 'function') {
      const k = d2(t.pos, dest);
      if (k > 25) {
        const x = dest.x + ((t.pos.x - dest.x) / k) * 18;
        const z = dest.z + ((t.pos.z - dest.z) / k) * 18;
        if (G.chunks) G.chunks.ensureLoadedAround(x, z);
        t.setTransform(x, groundY(x, z) + 0.4, z, Math.atan2(dest.x - x, dest.z - z));
      }
    }
    botMove(t.pos.x - Math.sin(yaw) * back, t.pos.z - Math.cos(yaw) * back, { yaw });
  },
};

// ---- chase and stop / destroy ------------------------------------------------------------------------
// {target: key, takedown: 'wreck'|'stop'|'health', health (0..1), escape (m), escapeTime, dest (target escapes there)}
OBJ.chase = {
  text(run, st, step) {
    return (step.label || '標的') + (step.takedown === 'stop' ? 'を止めろ' : 'を仕留めろ');
  },
  start(run, st, step) {
    const t = entityOf(run, step.target);
    if (t) {
      run.mark('chase', { entity: t, icon: 'target', color: ICON_COL.enemy, label: step.label || '', beam: false });
      run.blip('chase', { entity: t, icon: 'target', color: ICON_COL.enemy, big: true, blink: true });
    }
    st.far = 0;
    st.still = 0;
  },
  update(run, st, dt) {
    const step = st.step;
    const t = entityOf(run, step.target);
    if (!t) return true;
    if (isDown(t)) return true;
    if (step.takedown === 'health' && vehHealth(t) <= (step.health || 0.35)) return true;
    if (step.takedown === 'stop' || step.takedown === 'health') {
      const drv = t.driver;
      const stopped = Math.abs(Number(t.speed) || 0) < 1.2;
      if (stopped && (!drv || drv.alive === false || (drv !== G.player && drv.vehicle !== t))) return true;
      st.still = stopped && vehHealth(t) < 0.6 ? st.still + dt : 0;
      if (st.still > 4) return true;
    }
    const ref = playerRef();
    const d = d2(t.pos, ref);
    st.d = d;
    if (d > (step.escape || 320)) {
      st.far += dt;
      if (st.far > (step.escapeTime || 10)) return '逃げられた';
    } else st.far = 0;
    const dest = resolve(run, step.dest);
    if (dest && d2(t.pos, dest) < (step.radius || 25)) return '逃げ切られた';
    return undefined;
  },
  progress(run, st) {
    const t = entityOf(run, st.step.target);
    const hp = t ? Math.round(vehHealth(t) * 100) : 0;
    return '距離 ' + Math.round(st.d || 0) + 'm ・ 耐久 ' + hp + '%';
  },
  end(run) {
    run.unmark('chase');
    run.unblip('chase');
  },
  bot(run, st, step) {
    const t = entityOf(run, step.target);
    if (!t) return;
    botMove(t.pos.x - 12, t.pos.z - 12);
    if (G.combat && G.combat.dealDamage) G.combat.dealDamage(t, 1e5, { type: 'explosion', instigator: G.player, source: G.player });
    if (!isDown(t) && t.explode) t.explode({ instigator: G.player });
  },
};

// ---- kill / neutralise targets ----------------------------------------------------------------------
// {targets: group key | keys, count, label}
OBJ.kill = {
  text(run, st, step) {
    return (step.label || '敵') + 'を倒せ';
  },
  start(run, st, step) {
    st.list = listOf(run, step.targets);
    st.total = step.count || st.list.length;
    st.list.forEach((e, i) => {
      run.mark('k' + i, { entity: e, icon: 'target', color: ICON_COL.enemy, label: '', beam: false, distance: false });
      run.blip('k' + i, { entity: e, icon: 'skull', color: ICON_COL.enemy, radarOnly: false });
    });
  },
  update(run, st) {
    let down = 0;
    for (let i = 0; i < st.list.length; i++) {
      const e = st.list[i];
      if (isDown(e) || e._despawned) {
        down++;
        if (!e._misOff) {
          e._misOff = true;
          run.unmark('k' + i);
          run.unblip('k' + i);
        }
      }
    }
    st.down = down;
    return down >= st.total ? true : undefined;
  },
  progress(run, st) {
    return (st.down || 0) + '/' + st.total;
  },
  end(run, st) {
    if (st.list) st.list.forEach((e, i) => {
      run.unmark('k' + i);
      run.unblip('k' + i);
    });
  },
  bot(run, st) {
    const e = st.list && st.list.find((x) => !isDown(x));
    if (!e) return;
    if (G.combat && G.combat.dealDamage) G.combat.dealDamage(e, 5000, { type: 'melee', instigator: G.player, source: G.player, zone: 'head' });
    if (!isDown(e) && e.kill) e.kill({ instigator: G.player });
  },
};

// ---- destroy objects / vehicles ----------------------------------------------------------------------
OBJ.destroy = Object.assign({}, OBJ.kill, {
  text(run, st, step) {
    return (step.label || '標的') + 'を破壊しろ';
  },
  bot(run, st) {
    const e = st.list && st.list.find((x) => !isDown(x));
    if (!e) return;
    if (e.type === 'vehicle' && e.explode) e.explode({ instigator: G.player });
    else if (G.destruction && G.destruction.break) G.destruction.break(e, { type: 'explosion', instigator: G.player, point: e.pos });
    if (!isDown(e) && G.combat) G.combat.dealDamage(e, 1e5, { type: 'explosion', instigator: G.player, source: G.player });
  },
});

// ---- survive / defend waves ---------------------------------------------------------------------------
// {waves: [{n, at: spec, radius, preset, weapon, health, vehicle}], defend: key, duration, label}
OBJ.survive = {
  text(run, st, step) {
    return step.label || (step.defend ? '守り抜け' : '生き残れ');
  },
  start(run, st, step) {
    st.wave = -1;
    st.list = [];
    st.total = step.waves ? step.waves.length : 0;
    st.gap = 0;
    if (step.defend) {
      const d = entityOf(run, step.defend);
      if (d) run.mark('defend', { entity: d, icon: 'shield', color: ICON_COL.friend, label: '', beam: false });
    }
    OBJ.survive.nextWave(run, st, step);
  },
  nextWave(run, st, step) {
    st.wave++;
    if (!step.waves || st.wave >= step.waves.length) return;
    const w = step.waves[st.wave];
    const at = resolve(run, w.at || step.at) || playerRef();
    const list = run.enemies('wave' + st.wave, w.n || 3, at, { radius: w.radius || 14, preset: w.preset, weapon: w.weapon, health: w.health, skill: w.skill, faction: w.faction, archetype: w.archetype });
    st.list.forEach((e, i) => run.unmark('w' + i));
    st.list = list;
    list.forEach((e, i) => run.mark('w' + i, { entity: e, icon: 'target', color: ICON_COL.enemy, label: '', distance: false }));
    if (G.ui && G.ui.notify && st.total > 1) G.ui.notify('第' + (st.wave + 1) + '波 接近!', { type: 'bad', icon: 'warning', duration: 2.5 });
    if (step.target) {
      const tgt = entityOf(run, step.target);
      if (tgt) list.forEach((e) => safe(() => e.attack(tgt), 'waveAttack'));
    }
  },
  update(run, st, dt) {
    const step = st.step;
    if (step.defend) {
      const d = entityOf(run, step.defend);
      if (!d || isDown(d)) return step.failText || '守るべき相手がやられた';
    }
    let alive = 0;
    for (let i = 0; i < st.list.length; i++) {
      const e = st.list[i];
      if (isDown(e) || e._despawned) run.unmark('w' + i);
      else alive++;
    }
    st.alive = alive;
    if (alive === 0) {
      st.gap += dt;
      if (st.wave + 1 < st.total) {
        if (st.gap > (step.gap || 2.5)) {
          st.gap = 0;
          OBJ.survive.nextWave(run, st, step);
        }
        return undefined;
      }
      if (!step.duration || st.t >= step.duration) return true;
    }
    if (step.duration > 0 && st.t >= step.duration && st.wave + 1 >= st.total) return true;
    return undefined;
  },
  progress(run, st, step) {
    const w = st.total > 1 ? '第' + Math.min(st.total, st.wave + 1) + '/' + st.total + '波 ・ ' : '';
    const left = step.duration > 0 ? ' ・ ' + fmtTime(step.duration - st.t) : '';
    return w + '残り ' + (st.alive || 0) + '人' + left;
  },
  end(run, st) {
    run.unmark('defend');
    if (st.list) st.list.forEach((e, i) => run.unmark('w' + i));
  },
  bot(run, st) {
    for (const e of st.list) if (!isDown(e) && G.combat) G.combat.dealDamage(e, 5000, { type: 'melee', instigator: G.player, source: G.player });
    if (st.step.duration > 0 && st.wave + 1 >= st.total) st.t = Math.max(st.t, st.step.duration);
  },
};

// ---- escort -------------------------------------------------------------------------------------------
// {target: key (AI vehicle or NPC), dest, radius, dist (max separation), time}
OBJ.escort = {
  text(run, st, step) {
    return (step.label || '仲間') + 'を護衛しろ';
  },
  start(run, st, step) {
    const t = entityOf(run, step.target);
    if (t) {
      run.mark('escort', { entity: t, icon: 'shield', color: ICON_COL.friend, label: step.label || '', beam: false });
      run.blip('escort', { entity: t, icon: 'shield', color: ICON_COL.friend, big: true });
    }
    const dest = resolve(run, step.dest);
    if (dest) run.dest(dest, { label: step.destLabel || '', radius: step.radius || 20 });
    st.far = 0;
  },
  update(run, st, dt) {
    const step = st.step;
    const t = entityOf(run, step.target);
    if (!t || isDown(t)) return step.failText || '護衛対象がやられた';
    const dest = resolve(run, step.dest);
    if (dest && d2(t.pos, dest) < (step.radius || 20)) return true;
    const d = d2(t.pos, playerRef());
    st.d = d;
    if (d > (step.dist || 140)) {
      st.far += dt;
      if (st.far > (step.time || 12)) return '護衛対象から離れすぎた';
    } else st.far = 0;
    return undefined;
  },
  progress(run, st, step) {
    const t = entityOf(run, step.target);
    const dest = resolve(run, step.dest);
    const hp = t && t.type === 'vehicle' ? ' ・ 耐久 ' + Math.round(vehHealth(t) * 100) + '%' : '';
    return (t && dest ? '残り ' + Math.round(d2(t.pos, dest)) + 'm' : '') + hp + (st.far > 0.5 ? ' ・ 離れすぎ!' : '');
  },
  end(run) {
    run.unmark('escort');
    run.unblip('escort');
    run.dest(null);
  },
  bot(run, st, step) {
    const t = entityOf(run, step.target);
    const dest = resolve(run, step.dest);
    if (!t || !dest) return;
    if (G.chunks) G.chunks.ensureLoadedAround(dest.x, dest.z);
    if (typeof t.setTransform === 'function') t.setTransform(dest.x + 3, groundY(dest.x + 3, dest.z) + 0.5, dest.z, 0);
    else if (t.pos) t.pos.set(dest.x + 2, groundY(dest.x + 2, dest.z), dest.z);
    botMove(dest.x - 10, dest.z - 10);
  },
};

// ---- lose the police / reach a wanted level ------------------------------------------------------------
OBJ.losecops = {
  text() {
    return '警察を振り切れ';
  },
  start(run, st, step) {
    if (step.level > 0 && G.police && G.police.level < step.level) G.police.setLevel(step.level);
  },
  update(run, st) {
    return st.t > 1 && (!G.police || G.police.level === 0) ? true : undefined;
  },
  progress() {
    const P = G.police;
    if (!P) return '';
    if (P.state === 'search' && P.cooldownLeft > 0) return '捜索中 ' + Math.ceil(P.cooldownLeft) + '秒';
    return '手配度 ' + P.level;
  },
  bot() {
    if (G.police) G.police.clear();
  },
};

OBJ.wanted = {
  text(run, st, step) {
    return '手配度を ' + (step.level || 1) + ' まで上げろ';
  },
  update(run, st) {
    return G.police && G.police.level >= (st.step.level || 1) ? true : undefined;
  },
  progress() {
    return '手配度 ' + (G.police ? G.police.level : 0);
  },
  bot(run, st, step) {
    if (G.police) G.police.setLevel(step.level || 1);
  },
};

// ---- photograph a subject ----------------------------------------------------------------------------
// {target: key, range, label} — tap the subject (phone camera) or shoot it in photo mode
OBJ.photo = {
  text(run, st, step) {
    return (step.label || '標的') + 'を撮影しろ(タップで撮影)';
  },
  start(run, st, step) {
    const t = entityOf(run, step.target);
    if (t) run.mark('photo', { entity: t, icon: 'camera', color: '#FFD23F', label: step.label || '', beam: false });
    st.shot = false;
    st.offTap = G.events.on('tap:world', (e) => {
      const tt = entityOf(run, step.target);
      if (!tt || !e) return;
      const near = e.entity === tt || (e.point && d2(e.point, tt.pos) < 4);
      if (!near) return;
      if (d2(tt.pos, G.player.pos) > (step.range || 45)) {
        if (G.ui) G.ui.notify('遠すぎて写らない', { type: 'bad', icon: 'camera', duration: 2 });
        return;
      }
      st.shot = true;
      if (G.audio) G.audio.play('shutter', { volume: 0.8 });
      if (G.fx && G.fx.flash) G.fx.flash(0xffffff, 0.5);
    });
    st.offShot = G.events.on('photo:shot', (e) => {
      const tt = entityOf(run, step.target);
      if (!tt || !e || !Array.isArray(e.subjects)) return;
      if (e.subjects.some((s) => s && (s.entity === tt || (s.entity && d2(s.entity.pos || s.entity, tt.pos) < 4)))) st.shot = true;
    });
  },
  update(run, st) {
    const t = entityOf(run, st.step.target);
    if (!t || (t.alive === false && !st.step.dead)) return st.step.failText || '撮影対象がいなくなった';
    return st.shot ? true : undefined;
  },
  progress(run, st, step) {
    const t = entityOf(run, step.target);
    const d = t ? d2(t.pos, G.player.pos) : 0;
    return d > (step.range || 45) ? '近づこう ' + Math.round(d) + 'm' : '射程内: 標的をタップ';
  },
  end(run, st) {
    run.unmark('photo');
    if (st.offTap) st.offTap();
    if (st.offShot) st.offShot();
  },
  bot(run, st, step) {
    const t = entityOf(run, step.target);
    if (!t) return;
    const P = G.player;
    if (P.vehicle) P.exitVehicle({ instant: true });
    botMove(t.pos.x + 12, t.pos.z + 12);
    G.events.emit('tap:world', { point: t.pos, entity: t, screen: { x: 195, y: 400 } });
  },
};
// ---- race (checkpoints + optional rivals) ------------------------------------------------------------
// {checkpoints: fn(run) → [{x,y,z}], rivals: [{id, skill}], laps, place (must finish ≤ place), radius, rings}
OBJ.race = {
  text(run, st, step) {
    return step.label || 'チェックポイントを通過しろ';
  },
  start(run, st, step) {
    const cps = typeof step.checkpoints === 'function' ? safe(step.checkpoints, 'checkpoints', run) || [] : run.pos[step.checkpoints] || step.checkpoints || [];
    st.cps = cps;
    st.i = 0;
    st.place = 1;
    st.rivals = [];
    st.rings = [];
    if (step.rings) {
      for (let i = 0; i < cps.length; i++) {
        const c = cps[i];
        const n = cps[i + 1] || c;
        const yaw = Math.atan2(n.x - c.x, n.z - c.z) || (i > 0 ? Math.atan2(c.x - cps[i - 1].x, c.z - cps[i - 1].z) : 0);
        const ring = makeRing(c, yaw, step.ringRadius || 10, { next: i === 0 });
        st.rings.push(ring);
        run.track('ring' + i, ring, 'mesh');
      }
    }
    if (step.rivals && G.traffic && G.traffic.spawnRacer && cps.length) {
      const grid = resolve(run, step.grid);
      step.rivals.forEach((rv, k) => {
        const ro = { color: rv.color, occupants: true };
        if (grid) {
          const gy = Number(grid.yaw) || 0;
          const gx = grid.x - Math.sin(gy) * 10 * (k + 1);
          const gz = grid.z - Math.cos(gy) * 10 * (k + 1);
          ro.pos = { x: gx, y: groundY(gx, gz) + 0.4, z: gz };
          ro.yaw = gy;
        }
        const racer = safe(() => G.traffic.spawnRacer(rv.id || 'sports', cps, rv.skill || 0.6, ro), 'spawnRacer');
        if (racer && racer.vehicle) {
          st.rivals.push(racer);
          run.track('rival' + k, racer.vehicle, 'ai');
          run.blip('rival' + k, { entity: racer.vehicle, icon: 'car', color: ICON_COL.enemy });
        }
      });
    }
    OBJ.race.show(run, st, step);
  },
  show(run, st, step) {
    const c = st.cps[st.i];
    if (!c) return;
    run.dest(c, { label: st.i === st.cps.length - 1 ? 'ゴール' : 'CP ' + (st.i + 1), radius: step.radius || 12, icon: st.i === st.cps.length - 1 ? 'flag' : 'checkered' });
    const n = st.cps[st.i + 1];
    if (n) run.mark('cpnext', { pos: n, icon: 'checkered', color: '#2DE2E6', label: '', beam: false, distance: false });
    else run.unmark('cpnext');
    st.rings.forEach((r, k) => r.setNext(k === st.i));
  },
  update(run, st) {
    const step = st.step;
    const c = st.cps[st.i];
    if (!c) return true;
    const ref = playerRef();
    const r = step.radius || 12;
    const hit = step.rings ? ref && Math.hypot(ref.x - c.x, ref.y - c.y, ref.z - c.z) < (step.ringRadius || 10) * 1.15 : inside(ref, c, r, 14);
    if (hit) {
      if (step.in && modeHint(run, step.in)) return undefined;
      st.i++;
      if (G.audio) G.audio.play('ui_tap', { volume: 0.7, pitch: 1.4 });
      if (st.rings[st.i - 1]) st.rings[st.i - 1].group.visible = false;
      if (st.i >= st.cps.length) {
        // finishing place
        let place = 1;
        for (const rv of st.rivals) if (rv.finished || (rv.progress && rv.progress().finished)) place++;
        run.vars.place = place;
        if (step.place && place > step.place) return place + '位でゴール… ' + step.place + '位以内が条件だ';
        return true;
      }
      OBJ.race.show(run, st, step);
    }
    // live place estimate
    if (st.rivals.length) {
      let place = 1;
      const mine = st.i + (ref && c ? 1 - Math.min(1, d2(ref, c) / 400) : 0);
      for (const rv of st.rivals) {
        const p = rv.progress ? safe(rv.progress, 'racerProgress') : null;
        if (rv.finished || (p && (p.finished || p.checkpoint + (p.fraction || 0) > mine))) place++;
      }
      st.place = place;
    }
    return undefined;
  },
  progress(run, st) {
    const pl = st.rivals.length ? st.place + '位 ・ ' : '';
    return pl + 'CP ' + Math.min(st.cps.length, st.i + 1) + '/' + st.cps.length;
  },
  end(run, st) {
    run.dest(null);
    run.unmark('cpnext');
    if (st.rivals) st.rivals.forEach((rv, k) => run.unblip('rival' + k));
  },
  bot(run, st, step) {
    const c = st.cps[st.i];
    if (!c) return;
    const n = st.cps[st.i + 1];
    const yaw = n ? Math.atan2(n.x - c.x, n.z - c.z) : undefined;
    if (step.rings) botMove(c.x, c.z, { y: c.y, yaw });
    else moveBotTo(run, c, step, { yaw });
  },
};
OBJ.rings = Object.assign({}, OBJ.race, {
  text(run, st, step) {
    return step.label || 'リングをくぐれ';
  },
});

// ---- hold position ------------------------------------------------------------------------------------
// {target, radius, duration, in, stop, label}
OBJ.hold = {
  text(run, st, step) {
    return step.label || 'この場所で待機しろ';
  },
  start(run, st, step) {
    st.pos = resolve(run, step.target);
    st.held = 0;
    if (st.pos) run.dest(st.pos, { label: '', radius: step.radius || 6, icon: step.icon || 'flag' });
  },
  update(run, st, dt) {
    const step = st.step;
    const pos = resolve(run, step.target) || st.pos;
    const ok = inside(playerRef(), pos, step.radius || 6, 10) && !modeHint(run, step.in) && !(step.stop > 0 && playerSpeed() > step.stop);
    if (ok) st.held += dt;
    else if (step.reset !== false) st.held = Math.max(0, st.held - dt * 2);
    return st.held >= (step.duration || 5) ? true : undefined;
  },
  progress(run, st, step) {
    const pos = st.pos;
    if (st.held <= 0 && pos) return Math.round(d2(pos, playerRef())) + 'm';
    return Math.round((st.held / (step.duration || 5)) * 100) + '%';
  },
  end(run) {
    run.dest(null);
  },
  bot(run, st, step) {
    if (st.pos) moveBotTo(run, st.pos, step);
  },
};

// ---- choice --------------------------------------------------------------------------------------------
// {key, who, prompt, choices: [{label, sub}]} → run.vars[key] = index
OBJ.choice = {
  start(run, st, step) {
    st.done = false;
    run.waiting = true;
    const { CHARS } = run.sys;
    const c = CHARS[step.who] || null;
    const p = G.ui && G.ui.dialog ? G.ui.dialog({ speaker: c ? c.name : '', portrait: c ? c.portrait : '', color: c ? c.color : '#FFD23F', text: step.prompt || 'どうする?', choices: step.choices.map((x) => ({ label: x.label, sub: x.sub, icon: x.icon })) }) : Promise.resolve(0);
    run.sys._dialogOpen = true;
    Promise.resolve(p).then((idx) => {
      run.sys._dialogOpen = false;
      run.waiting = false;
      let i = Number(idx);
      if (!(i >= 0)) i = Number.isFinite(run.botChoice) ? run.botChoice : 0;
      run.vars[step.key || 'choice'] = i;
      st.done = true;
    });
  },
  update(run, st) {
    return st.done ? true : undefined;
  },
};

// ---- tutorial steps: phone, map, look, shop, save -------------------------------------------------------
OBJ.phone = {
  text() {
    return 'スマホを開こう(右上のスマホボタン)';
  },
  start(run, st) {
    st.seen = false;
  },
  update(run, st) {
    if (G.phone && G.phone.isOpen) st.seen = true;
    return st.seen && !(G.phone && G.phone.isOpen) ? true : st.seen && st.step.closeNotNeeded ? true : undefined;
  },
  progress(run, st) {
    return st.seen ? 'スマホを閉じよう' : '';
  },
  bot() {
    if (G.phone && G.phone.isOpen) G.phone.close();
    else if (G.phone) G.phone.open();
  },
};

/** the full map is open (G.minimap.isOpen is a getter; a method form is accepted too) */
function mapOpen() {
  const M = G.minimap;
  if (!M) return false;
  const o = M.isOpen;
  return typeof o === 'function' ? !!o.call(M) : !!o;
}

/** the map step's target (a place with `poi` from content poiSpot) → {x, z, name, poi} | null */
function mapGoal(run, step) {
  if (!step || !step.target) return null;
  const pos = resolve(run, step.target);
  if (!pos) return null;
  const raw = typeof step.target === 'string' ? run.pos[step.target] : null;
  const poi = raw && raw.poi ? raw.poi : null;
  const name = (raw && raw.name) || (poi && poi.name) || step.label || '';
  return { x: poi && Number.isFinite(poi.x) ? poi.x : pos.x, z: poi && Number.isFinite(poi.z) ? poi.z : pos.z, name, poi };
}

const MAP_GOAL_BLIP = 'mis_mapgoal';

/** full-map view framing the player and the goal ({focus, zoom px/m, select}) */
function mapFrame(goal) {
  const P = playerRef();
  const o = { focus: { x: goal.x, z: goal.z } };
  if (goal.poi && goal.poi.id !== undefined) o.select = goal.poi.id;
  if (P) {
    const d = Math.hypot(goal.x - P.x, goal.z - P.z);
    o.focus = { x: (goal.x + P.x) / 2, z: (goal.z + P.z) / 2 };
    const W = (G.renderer && G.renderer.width) || 390;
    const H = (G.renderer && G.renderer.height) || 844;
    let z = (Math.min(W, H * 0.55) * 0.62) / Math.max(120, d);
    if (Number.isInteger(z)) z += 0.001; // an integer is a zoom level preset, not px/m
    o.zoom = Math.max(0.05, Math.min(1.2, z));
  }
  return o;
}

OBJ.map = {
  text(run, st) {
    const name = st && st.goal && st.goal.name;
    return name ? '地図を開いて' + name + 'にピンを立てよう(左上のレーダーをタップ)' : '地図を開いてピンを立てよう(左上のレーダーをタップ)';
  },
  start(run, st, step) {
    st.ok = false;
    st.goal = mapGoal(run, step);
    st.wrong = false;
    const goal = st.goal;
    const radius = Math.max(60, (step && step.radius) || 0);
    const fn = (w) => {
      if (!w || !Number.isFinite(w.x)) return;
      // with a target only a pin at it (or its route: the map card's ここへ向かう) counts
      if (goal && Math.hypot(w.x - goal.x, w.z - goal.z) > radius) {
        st.wrong = true; // said once the map closes (toasts are hidden under the map)
        return;
      }
      st.ok = true;
      st.wrong = false;
    };
    st.off = G.events.on('ui:waypoint', fn);
    if (!goal) return;
    // the target blinks on the radar and the map, and the map opens framed on it (its card selected)
    const MM = G.ui && G.ui.minimap;
    if (MM && MM.addBlip) safe(() => MM.addBlip({ id: MAP_GOAL_BLIP, pos: { x: goal.x, z: goal.z }, icon: 'cart', color: '#FFD23F', label: goal.name || '', big: true, blink: true, edge: true }), 'mapGoalBlip');
    const M = G.minimap;
    if (M && typeof M.open === 'function') {
      const orig = M.open;
      const wrapped = function (opts) {
        return orig.call(this, opts || mapFrame(goal));
      };
      st.mapOpen = { M, orig, wrapped, own: Object.prototype.hasOwnProperty.call(M, 'open') };
      M.open = wrapped;
    }
  },
  update(run, st) {
    if (!st.ok) {
      if (st.wrong && !mapOpen()) {
        st.wrong = false;
        const g = st.goal;
        if (G.ui && G.ui.notify) safe(() => G.ui.notify('そこじゃない! 光っている' + ((g && g.name) || '目的地') + 'にピンを立てよう', { type: 'bad', icon: 'pin', duration: 3 }), 'mapMiss');
      }
      return undefined;
    }
    return mapOpen() ? undefined : true;
  },
  progress(run, st) {
    return st.ok ? '地図を閉じよう' : '';
  },
  end(run, st) {
    if (typeof st.off === 'function') st.off();
    st.off = null;
    const w = st.mapOpen;
    st.mapOpen = null;
    if (w && w.M.open === w.wrapped) {
      if (w.own) w.M.open = w.orig;
      else delete w.M.open;
    }
    if (st.goal && G.ui && G.ui.minimap && G.ui.minimap.removeBlip) safe(() => G.ui.minimap.removeBlip(MAP_GOAL_BLIP), 'mapGoalBlipOff');
  },
  bot(run, st, step) {
    if (mapOpen()) {
      G.minimap.close();
      return;
    }
    const g = st.goal || mapGoal(run, step);
    const pos = g || resolve(run, step.target) || playerRef();
    if (G.ui && G.ui.minimap && G.ui.minimap.setWaypoint) G.ui.minimap.setWaypoint(pos.x, pos.z);
  },
};

OBJ.look = {
  text() {
    return '画面をドラッグして周りを見回そう';
  },
  start(run, st) {
    st.prev = G.cameraRig ? G.cameraRig.yaw : 0;
    st.acc = 0;
  },
  update(run, st) {
    const R = G.cameraRig;
    if (!R) return true;
    let d = R.yaw - st.prev;
    st.prev = R.yaw;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    st.acc += Math.abs(d);
    return st.acc >= (st.step.amount || 2.4) ? true : undefined;
  },
  progress(run, st, step) {
    return Math.min(100, Math.round((st.acc / (step.amount || 2.4)) * 100)) + '%';
  },
  bot() {
    if (G.cameraRig) G.cameraRig.yaw += 0.7;
  },
};

/** shop items of `type` as a flat array (items | items(poi) | tabs[].items) or null */
function shopItems(type, poi) {
  const S = G.shops;
  const def = S && S.get ? S.get(type) : null;
  let items = def && def.items;
  if (typeof items === 'function') items = safe(items, 'shopItems', poi || null);
  if (!Array.isArray(items) && def && Array.isArray(def.tabs)) items = def.tabs.flatMap((t) => (t && Array.isArray(t.items) ? t.items : []));
  return Array.isArray(items) ? items : null;
}

/** cheapest buyable item of shop `type` at `poi`, priced as the counter shows it (¥, 0 = unknown) */
function cheapestPrice(type, poi) {
  const items = shopItems(type, poi);
  if (!items) return 0;
  const E = G.economy;
  let min = Infinity;
  for (const it of items) {
    if (!it || !(it.price > 0) || it.disabled || it.owned) continue;
    let p = it.price;
    if (E && typeof E.price === 'function') p = Number(safe(() => E.price(it.price, { poi: poi && typeof poi === 'object' ? poi : null }), 'shopPrice')) || it.price;
    // no POI known: allow for the dearest district (wealth ×1.3, reputation +15 %)
    if (!poi) p = Math.ceil(p * 1.5);
    if (p < min) min = p;
  }
  return Number.isFinite(min) ? min : 0;
}

/**
 * step.pocketMoney (true | {who, text, reason}): when the player cannot afford the cheapest item of
 * the target shop, the giver tops the wallet up (difference + margin, at least ¥500) — once per step.
 */
function pocketMoney(run, st, step) {
  const pm = step.pocketMoney;
  const E = G.economy;
  if (!pm || st.pmDone || !E || typeof E.add !== 'function') return;
  if (!(st.pmMin > 0)) st.pmMin = cheapestPrice(step.shop || 'convenience_store', st.poi);
  const money = Number(E.money) || 0;
  if (!(st.pmMin > 0) || money >= st.pmMin) return;
  st.pmDone = true;
  const o = typeof pm === 'object' ? pm : {};
  const grant = Math.max(500, Math.ceil((st.pmMin - money + 100) / 100) * 100);
  safe(() => E.add(grant, o.reason || 'gift'), 'pocketMoney');
  const text = (o.text || '金がない? 今回はおごりだ。') + ' ¥' + grant.toLocaleString('ja-JP') + ' 渡しとくぜ';
  if (typeof run.say === 'function') run.say(o.who || (run.def && run.def.who) || '', text, 5);
  if (G.ui && G.ui.notify) safe(() => G.ui.notify((o.reason || 'おこづかい') + ' +¥' + grant.toLocaleString('ja-JP'), { type: 'good', icon: 'yen', duration: 4 }), 'pocketToast');
}

OBJ.shop = {
  text(run, st, step) {
    return step.label || 'お店で何か買おう';
  },
  start(run, st, step) {
    st.ok = false;
    st.fn = (e) => {
      if (!e) return;
      if (step.shop && e.shop !== step.shop) return;
      st.ok = true;
    };
    st.off = G.events.on('shop:purchase', st.fn);
    const pos = resolve(run, step.target);
    st.poi = pos && pos.poi && typeof pos.poi === 'object' ? pos.poi : null;
    st.pmDone = false;
    st.pmMin = 0;
    if (pos) run.dest(pos, { label: step.where || '', radius: 3, icon: 'cart' });
    pocketMoney(run, st, step);
  },
  update(run, st) {
    if (st.ok) return true;
    if (st.step.pocketMoney && !st.pmDone && G.economy && G.economy.money < st.pmMin) pocketMoney(run, st, st.step);
    return undefined;
  },
  end(run, st) {
    if (typeof st.off === 'function') st.off();
    st.off = null;
    run.dest(null);
  },
  bot(run, st, step) {
    const type = step.shop || 'convenience_store';
    const S = G.shops;
    let done = false;
    if (S && S.get) {
      const items = shopItems(type, null);
      const it = items ? items.find((x) => x && x.price > 0 && x.price < 2000) : null;
      if (it) {
        if (G.economy && G.economy.money < 5000) G.economy.add(5000, 'debug');
        done = !!S.buy(type, it.id, {});
      }
    }
    if (!done) G.events.emit('shop:purchase', { shop: type, item: 'debug', price: 0, poi: null });
  },
};

OBJ.save = {
  text() {
    return '家の前でセーブしよう';
  },
  start(run, st, step) {
    const pos = resolve(run, step.target);
    st.done = false;
    if (!pos) return;
    run.dest(pos, { label: 'セーブ', radius: 2.5, icon: 'save' });
    const ent = {
      type: 'marker',
      name: 'セーブ',
      pos: new THREE.Vector3(pos.x, pos.y + 1, pos.z),
      radius: 1,
      alive: true,
      dynamic: false,
      triggerRadius: 2.5,
      onEnter() {},
      getInteractions() {
        return [{ id: 'mis_save', label: 'セーブする', icon: 'save', priority: 9, action: () => OBJ.save.doSave(st) }];
      },
    };
    st.ent = ent;
    if (G.entities) G.entities.add(ent);
  },
  doSave(st) {
    if (G.save && G.save.now) safe(() => G.save.now(), 'saveNow');
    if (G.ui) G.ui.notify('セーブしました', { type: 'good', icon: 'save' });
    if (G.audio) G.audio.play('level_up', { volume: 0.5 });
    st.done = true;
  },
  update(run, st) {
    return st.done || !st.ent ? true : undefined;
  },
  progress(run, st) {
    const d = st.ent ? d2(st.ent.pos, G.player.pos) : 0;
    return d > 3 ? Math.round(d) + 'm' : '「セーブする」をタップ';
  },
  end(run, st) {
    run.dest(null);
    if (st.ent && G.entities) G.entities.remove(st.ent);
    st.ent = null;
  },
  bot(run, st) {
    const P = G.player;
    if (P.vehicle) P.exitVehicle({ instant: true });
    if (st.ent) {
      botMove(st.ent.pos.x + 1, st.ent.pos.z + 1);
      OBJ.save.doSave(st);
    }
  },
};

// ---- extinguish a fire (fire truck / water) -------------------------------------------------------------
// {fire: key, radius, label}
OBJ.extinguish = {
  text(run, st, step) {
    return step.label || '火を消せ';
  },
  start(run, st, step) {
    const f = entityOf(run, step.fire);
    st.pos = f ? f.pos : null;
    if (st.pos) run.dest(st.pos, { label: '火災', radius: 8, icon: 'fire', color: '#FF7A45' });
    st.jet = null;
    st.water = 0;
  },
  update(run, st, dt) {
    const step = st.step;
    const pos = st.pos;
    if (!pos) return true;
    const burning = G.fire && G.fire.at ? G.fire.at(pos, 9) : false;
    if (!burning && st.t > 1) return true;
    const P = G.player;
    const v = P && P.vehicle;
    const near = d2(playerRef(), pos) < (step.radius || 32);
    const ok = near && ((v && v.def && v.def.id === 'fire_truck' && Math.abs(Number(v.speed) || 0) < 4) || (!v && G.inventory && (G.inventory.current === 'fire_extinguisher' || G.inventory.current === 'water_gun')));
    st.hint = near ? (ok ? '放水中…' : '消防車を止めて放水しよう') : '';
    if (ok && v) {
      st.water += dt;
      if (G.fire && G.fire.extinguish) G.fire.extinguish(pos, 9, 0.6 * dt * 2.5);
      if (!st.jet && G.particles && G.particles.emitter) {
        st.jet = safe(() => G.particles.emitter('water_jet', { pos: v.pos.clone ? v.pos.clone() : v.pos, rate: 60 }), 'jet');
      }
      if (st.jet && st.jet.pos && st.jet.pos.set) {
        st.jet.pos.set(v.pos.x, v.pos.y + 3, v.pos.z);
        if (st.jet.dir && st.jet.dir.set) {
          const dx = pos.x - v.pos.x;
          const dz = pos.z - v.pos.z;
          const L = Math.hypot(dx, dz) || 1;
          st.jet.dir.set(dx / L, 0.35, dz / L);
        }
      }
      if (st.water > 12 && G.fire) G.fire.extinguish(pos, 10, 1);
    } else if (st.jet) {
      safe(() => st.jet.stop(), 'jetStop');
      st.jet = null;
    }
    return undefined;
  },
  progress(run, st) {
    return st.hint || (st.pos ? Math.round(d2(st.pos, playerRef())) + 'm' : '');
  },
  end(run, st) {
    run.dest(null);
    if (st.jet) safe(() => st.jet.stop(), 'jetStop');
    st.jet = null;
  },
  bot(run, st) {
    if (!st.pos) return;
    botMove(st.pos.x + 14, st.pos.z + 14);
  },
};

// ---- tow a vehicle -------------------------------------------------------------------------------------
// {car: key, dest, radius, label}
OBJ.tow = {
  text(run, st) {
    return st.hooked ? 'レッカー車で修理工場へ運べ' : '故障車にレッカー車を寄せろ';
  },
  start(run, st, step) {
    st.hooked = false;
    st.wait = 0;
    const car = entityOf(run, step.car);
    if (car) run.mark('tow', { entity: car, icon: 'car', color: ICON_COL.vehicle, label: '故障車', beam: true });
    if (car) run.blip('tow', { entity: car, icon: 'car', color: ICON_COL.vehicle, route: true, big: true });
  },
  update(run, st, dt) {
    const step = st.step;
    const car = entityOf(run, step.car);
    const P = G.player;
    const v = P && P.vehicle;
    if (!car) return '故障車がなくなった';
    if (!v || !v.def || v.def.id !== 'tow_truck') {
      st.hint = 'レッカー車に乗ろう';
      if (st.hooked) OBJ.tow.release(car);
      st.hooked = false;
      return undefined;
    }
    st.hint = '';
    if (!st.hooked) {
      if (d2(car.pos, v.pos) < 11 && Math.abs(Number(v.speed) || 0) < 1.5) {
        st.wait += dt;
        st.hint = 'フック中…';
        if (st.wait > 1.2) {
          st.hooked = true;
          if (car.setMode) safe(() => car.setMode('frozen'), 'towFreeze');
          if (G.audio) G.audio.play('hit_metal', { pos: car.pos, volume: 0.6 });
          run.unmark('tow');
          run.unblip('tow');
          const dest = resolve(run, step.dest);
          if (dest) run.dest(dest, { label: step.destLabel || '修理工場', radius: step.radius || 12 });
        }
      } else st.wait = 0;
      return undefined;
    }
    // carry behind the truck
    const yaw = Number(v.yaw) || 0;
    const bx = v.pos.x - Math.sin(yaw) * 7.2;
    const bz = v.pos.z - Math.cos(yaw) * 7.2;
    if (car.setTransform) safe(() => car.setTransform(bx, groundY(bx, bz) + 0.45, bz, yaw), 'towCarry');
    const dest = resolve(run, step.dest);
    if (dest && d2(v.pos, dest) < (step.radius || 12) && Math.abs(Number(v.speed) || 0) < 3) {
      OBJ.tow.release(car);
      return true;
    }
    return undefined;
  },
  release(car) {
    if (car && car.setMode) safe(() => car.setMode('physics'), 'towRelease');
  },
  progress(run, st, step) {
    if (st.hint) return st.hint;
    const dest = st.hooked ? resolve(run, step.dest) : null;
    return dest ? Math.round(d2(dest, playerRef())) + 'm' : '';
  },
  end(run, st) {
    run.unmark('tow');
    run.unblip('tow');
    run.dest(null);
  },
  bot(run, st, step) {
    const car = entityOf(run, step.car);
    if (!car) return;
    if (!st.hooked) {
      const yaw = Number(car.yaw) || 0;
      botMove(car.pos.x + Math.sin(yaw) * 8, car.pos.z + Math.cos(yaw) * 8, { yaw });
    } else {
      const dest = resolve(run, step.dest);
      if (dest) botMove(dest.x, dest.z);
    }
  },
};

// ---- lift cargo with the helicopter magnet ---------------------------------------------------------------
// {cargo: key, dest, radius, label, destLabel} — hook the cargo with the cargo magnet (special button),
// fly it to `dest` and set it down / release it there. Without a magnet API the hook is simulated
// (hover low over the cargo for 1.5 s).
function magnetOf(v) {
  return v && v.controller && v.controller.magnet ? v.controller.magnet : null;
}
OBJ.lift = {
  text(run, st, step) {
    return st.phase ? (step.destLabel || '目的地') + 'まで吊って運べ' : (step.label || '荷物') + 'をマグネットで吊り上げろ';
  },
  start(run, st, step) {
    st.phase = 0;
    st.sim = false;
    st.hold = 0;
    const c = entityOf(run, step.cargo);
    if (c) {
      run.mark('lift', { entity: c, icon: 'arrow_up', color: ICON_COL.vehicle, label: step.label || '', beam: true });
      run.blip('lift', { entity: c, icon: 'car', color: ICON_COL.vehicle, route: true, big: true });
    }
  },
  hooked(run, st, step) {
    st.phase = 1;
    run.unmark('lift');
    run.unblip('lift');
    const dest = resolve(run, step.dest);
    if (dest) run.dest(dest, { label: step.destLabel || '', radius: step.radius || 18, icon: 'flag' });
    if (G.ui) G.ui.notify('吊り上げた!', { type: 'good', icon: 'check', duration: 2 });
  },
  update(run, st, dt) {
    const step = st.step;
    const c = entityOf(run, step.cargo);
    if (!c || isDown(c)) return step.failText || '荷物が壊れてしまった';
    const P = G.player;
    const v = P && P.vehicle;
    const heli = vehClass(v) === 'heli';
    const m = heli ? magnetOf(v) : null;
    const dest = resolve(run, step.dest);
    const R = step.radius || 18;
    if (st.phase === 0) {
      if (!heli) {
        st.hint = 'ヘリに乗ろう';
        return undefined;
      }
      if (m && m.attached && m.target === c) {
        OBJ.lift.hooked(run, st, step);
        return undefined;
      }
      const dh = Math.hypot(v.pos.x - c.pos.x, v.pos.z - c.pos.z);
      const dy = v.pos.y - c.pos.y;
      st.hint = dh < 8 && dy < 20 ? '真上で「マグネット」ボタン' : Math.round(dh) + 'm';
      if (!m && dh < 7 && dy > 2 && dy < 18 && playerSpeed() < 5) {
        st.hold += dt;
        if (st.hold > 1.5) {
          st.sim = true;
          if (c.setMode) safe(() => c.setMode('frozen'), 'liftFreeze');
          OBJ.lift.hooked(run, st, step);
        }
      } else st.hold = 0;
      return undefined;
    }
    // carrying
    if (st.sim) {
      if (!heli) {
        if (c.setMode) safe(() => c.setMode('physics'), 'liftDrop');
        st.sim = false;
        st.phase = 0;
        return undefined;
      }
      const yaw = Number(v.yaw) || 0;
      if (c.setTransform) safe(() => c.setTransform(v.pos.x, v.pos.y - 7, v.pos.z, yaw), 'liftCarry');
      if (dest && Math.hypot(v.pos.x - dest.x, v.pos.z - dest.z) < R && v.pos.y - surfaceY(dest.x, dest.z) < 16 && playerSpeed() < 6) {
        if (c.setTransform) safe(() => c.setTransform(c.pos.x, surfaceY(c.pos.x, c.pos.z) + 0.6, c.pos.z, yaw), 'liftSet');
        if (c.setMode) safe(() => c.setMode('physics'), 'liftRelease');
        return true;
      }
      st.hint = '';
      return undefined;
    }
    const attached = m && m.attached && m.target === c;
    const near = dest && Math.hypot(c.pos.x - dest.x, c.pos.z - dest.z) < R;
    if (attached) {
      st.hint = near ? '「切り離す」で降ろそう' : '';
      if (near && c.pos.y - surfaceY(c.pos.x, c.pos.z) < 1.6) {
        safe(() => m.release(), 'liftAutoRelease');
        return true;
      }
      return undefined;
    }
    if (near && Math.abs(Number(c.speed) || 0) < 3) return true;
    // dropped somewhere else: hook it again
    st.phase = 0;
    run.dest(null);
    OBJ.lift.start(run, st, step);
    return undefined;
  },
  progress(run, st, step) {
    if (st.hint) return st.hint;
    const dest = resolve(run, step.dest);
    const c = entityOf(run, step.cargo);
    return st.phase && dest && c ? Math.round(d2(c.pos, dest)) + 'm' : '';
  },
  end(run, st) {
    run.unmark('lift');
    run.unblip('lift');
    run.dest(null);
  },
  bot(run, st, step) {
    const c = entityOf(run, step.cargo);
    const P = G.player;
    if (!c || !P) return;
    const v = P.vehicle;
    if (vehClass(v) !== 'heli') return;
    const m = magnetOf(v);
    if (st.phase === 0) {
      botMove(c.pos.x, c.pos.z, { y: c.pos.y + (c.height || 1.6) + 4 });
      if (m && m.attach) {
        safe(() => m.attach(), 'botAttach');
        if (!m.attached) st.sim = !!(st.tries = (st.tries || 0) + 1) && st.tries > 3;
      } else st.sim = true;
      if (st.sim) {
        if (c.setMode) safe(() => c.setMode('frozen'), 'liftFreeze');
        OBJ.lift.hooked(run, st, step);
      }
      return;
    }
    const dest = resolve(run, step.dest);
    if (!dest) return;
    if (m && m.attached) safe(() => m.release(), 'botRelease');
    botMove(dest.x + 6, dest.z + 6, { air: st.sim ? 10 : 25 });
    if (!st.sim && c.setTransform) safe(() => c.setTransform(dest.x, surfaceY(dest.x, dest.z) + 0.6, dest.z, 0), 'botPlace');
  },
};

// ---- police suspect (vigilante) --------------------------------------------------------------------------
OBJ.suspect = {
  text() {
    return '逃走車両を止めろ';
  },
  start(run, st) {
    st.down = false;
    st.sus = G.police && G.police.spawnSuspect ? safe(() => G.police.spawnSuspect({}), 'spawnSuspect') : null;
    st.fn = (e) => {
      if (e && (!st.sus || e.suspect === st.sus)) st.down = true;
    };
    st.off = G.events.on('police:suspectDown', st.fn);
    st.sv = st.sus ? st.sus.vehicle || st.sus.v || st.sus.entity : null;
    if (st.sv) run.mark('sus', { entity: st.sv, icon: 'target', color: ICON_COL.enemy, label: '容疑者', beam: false });
  },
  update(run, st) {
    if (st.down) return true;
    if (!st.sus) return st.t > 2 ? true : undefined;
    const v = st.sv;
    if (v && isDown(v)) return true;
    return undefined;
  },
  progress(run, st) {
    const v = st.sv;
    return v ? '距離 ' + Math.round(d2(v.pos, playerRef())) + 'm' : '';
  },
  end(run, st) {
    run.unmark('sus');
    if (typeof st.off === 'function') st.off();
    st.off = null;
  },
  bot(run, st) {
    const v = st.sv;
    if (v) {
      if (G.combat) G.combat.dealDamage(v, 1e5, { type: 'explosion', instigator: G.player, source: G.player });
      if (!isDown(v) && v.explode) v.explode({ instigator: G.player });
    } else st.down = true;
  },
};

// ---- custom ----------------------------------------------------------------------------------------------
// {start(run, st), update(run, st, dt) → true | reason, end(run, st), bot(run, st), text}
OBJ.custom = {
  start(run, st, step) {
    safe(step.onStart, 'customStart', run, st);
  },
  update(run, st, dt) {
    return safe(st.step.update, 'customUpdate', run, st, dt);
  },
  progress(run, st, step) {
    return step.progress ? safe(step.progress, 'customProgress', run, st) : '';
  },
  end(run, st, step) {
    safe(step.onEnd, 'customEnd', run, st);
  },
  bot(run, st, step) {
    safe(step.bot, 'customBot', run, st);
  },
};
