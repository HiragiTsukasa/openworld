// MUGEN CITY — traffic helper: AI driver reactions to stimuli, crashes and the player.
//
//   gunfire / explosion / scream → panic (flee at speed, running reds; bail out when boxed in)
//   siren behind / oncoming      → pull over to the curb and stop until it passed
//   aim at the driver            → hands up (stop, beg) or floor it (persona.handsUp)
//   player on the bonnet / roof  → brake-check (hard brake, lunge, swerve)
//   crash                        → stop with hazards, then hit-and-run / get out and argue / go on
//   honk (from the player)       → move on if dawdling, or honk back annoyed (honking chains)
//   crash / fire / corpse nearby → rubbernecking (slow down)
// Called by aidriver.js; all state lives on the driver (`react`, `reactT`, `reactData`).

import { G } from '../core/game.js';
import { exitDriver, returnDriver } from './trf_occupants.js';

const SCARED = ['うわっ!', '撃たないで!', '助けて!', 'やめてくれ!', 'ひいっ!'];
const SORRY = ['っと、失礼。', 'すみません、ちょっと当たりました。', 'あぶなっ…大丈夫ですか？'];
const ANGRY = ['どこ見て運転してんだ!', 'ふざけるな!', '弁償しろよ!', '危ないだろ!', '保険会社に電話するぞ!', 'おい、降りてこい!'];
const ANNOYED = ['うるさいな!', '急かすなよ!', 'はいはい…', 'しつこいぞ!'];
const HANDSUP = ['撃たないで!', '車ならあげるから!', 'お願い、やめて…', '何でも持っていって!'];
const BONNET = ['降りろ!', '何してるんだ!', '落ちても知らないぞ!'];

const LABELS = { panic: '逃走', crash: '事故', argue: '口論', handsUp: '降参', brakeCheck: '急ブレーキ', abandoned: '放棄', angry: '激怒', rubber: '徐行' };

export function reactLabel(k) {
  return LABELS[k] || k || '';
}

function pick(a) {
  return a[(Math.random() * a.length) | 0];
}

function say(d, text, sec) {
  const ui = G.ui;
  if (!ui || !ui.speechBubble || d.distCam > 60) return;
  const who = d.vehicle && d.vehicle.driver && d.vehicle.driver.type !== 'player' ? d.vehicle.driver : d.vehicle;
  try {
    ui.speechBubble(who, text, sec || 2.5);
  } catch (_) {
    /* ui problem */
  }
}

function npcSay(npc, text, sec) {
  if (!npc) return;
  try {
    if (G.ui && G.ui.speechBubble) G.ui.speechBubble(npc, text, sec || 2.5);
    else if (npc.say) npc.say(text);
  } catch (_) {
    /* ignore */
  }
}

function calmMode(d) {
  const m = d.mode;
  return m === 'cruise' || m === 'goto' || m === 'taxi' || m === 'bus' || m === 'park' || m === 'stop' || m === 'escort' || m === 'follow';
}

function setReact(d, kind, t, data) {
  d.react = kind;
  d.reactT = t;
  d.reactData = data || null;
  d.thinkT = 0;
}

/** called for every 'stimulus' event */
export function onStimulus(drivers, s) {
  if (!s || !s.pos || !drivers.length) return;
  const kind = s.kind;
  const scale = (G.aiDrivers && G.aiDrivers.reactScale) || 1;
  const r = (s.radius || 30) * scale;
  const src = s.source;
  for (let i = 0; i < drivers.length; i++) {
    const d = drivers[i];
    const v = d.vehicle;
    if (!d.active || !v || !v.pos) continue;
    const dx = v.pos.x - s.pos.x;
    const dz = v.pos.z - s.pos.z;
    const dist2 = dx * dx + dz * dz;
    if (dist2 > r * r) continue;
    const dist = Math.sqrt(dist2);
    const pro = d.persona === 'pro' || d.persona === 'racer';
    switch (kind) {
      case 'gunfire':
      case 'explosion':
      case 'scream':
        if (pro || !calmMode(d) && d.mode !== 'flee') break;
        if (kind === 'scream' && (s.intensity || 0) < 0.5) break;
        if (d.react === 'handsUp' || d.react === 'abandoned' || d.react === 'argue') break;
        if (d.lod === 'physics' && dist < 22 && Math.abs(v.speed) < 1.5 && d.leadGap < 6 && Math.random() < 0.5) {
          // boxed in close to the danger: bail out on foot
          setReact(d, 'abandoned', 999, { why: 'panic', from: src && src.pos ? src : null, x: s.pos.x, z: s.pos.z });
          break;
        }
        if (d.react === 'crash' || d.react === 'brakeCheck') d.react = null;
        d.panic(src && src.pos && src !== v ? src : s.pos, 18 + Math.random() * 16);
        if (Math.random() < 0.35) v.honk(0.6);
        if (dist < 40 && Math.random() < 0.4) say(d, pick(SCARED), 2);
        break;
      case 'siren': {
        if (d.emergency || pro || src === v || !calmMode(d)) break;
        const sv = src && src.type === 'vehicle' ? src : src && src.vehicle ? src.vehicle : null;
        if (!sv || sv === v) break;
        const fx = Math.sin(v.yaw);
        const fz = Math.cos(v.yaw);
        const along = -(dx * fx + dz * fz); // > 0: the siren is ahead of us
        const sfx = Math.sin(sv.yaw);
        const sfz = Math.cos(sv.yaw);
        const sameDir = fx * sfx + fz * sfz > 0.3;
        // only on the emergency vehicle's road (not a parallel street behind the buildings)
        const off = Math.abs(dx * sfz - dz * sfx);
        if (off > 10) break;
        if ((sameDir && along < 6 && dist < 70) || (!sameDir && along > 0 && dist < 45)) {
          d.pullOver(sameDir ? 5 : 3, sv);
          // a queue in front of it: the car right ahead of the siren also gives way by easing
          // to the kerb (aidriver creeps there before stopping)
          if (sameDir && d.lcCool > 0.5 && d.cur && d.cur.lane && d.cur.lane.left !== null) d.lcCool = 0.5;
        }
        break;
      }
      case 'honk': {
        if (!src || src === v || src === v.driver) break;
        const fromPlayer = src === G.player || src.type === 'player' || (G.player && src === G.player.vehicle) || (src.driver && src.driver === G.player);
        const sp = src.pos;
        if (!sp) break;
        const fx = Math.sin(v.yaw);
        const fz = Math.cos(v.yaw);
        const behind = (sp.x - v.pos.x) * fx + (sp.z - v.pos.z) * fz < -2;
        if (!behind || dist > 25) break;
        if (d.stopPoint && d.stopHeld > 1) d.stopHeld = d.stopWait; // taxi / bus: hurry up
        if (d.pullT > 0 && fromPlayer) d.pullT = Math.min(d.pullT, 0.5);
        const speed = Math.abs(v.speed);
        if (speed < 1 && d.honkT <= 0 && Math.random() < d.P.honk * (fromPlayer ? 0.8 : 0.35)) {
          // honking chain: honk back / forward with a small delay
          d.honkT = 3 + Math.random() * 3;
          d._honkBack = 0.4 + Math.random() * 0.6;
          if (fromPlayer && Math.random() < 0.5) say(d, pick(ANNOYED), 2);
        }
        break;
      }
      case 'aim': {
        if (pro || d.react === 'abandoned') break;
        if (!src || (src !== G.player && src.type !== 'player')) break;
        if (dist > 14) break;
        if (d.react === 'handsUp') {
          d.reactT = 6;
          break;
        }
        if (Math.abs(v.speed) < 5 && Math.random() < d.P.handsUp) {
          setReact(d, 'handsUp', 6, { from: src });
          say(d, pick(HANDSUP), 3);
        } else {
          d.react = null;
          d.panic(src, 25);
          v.honk(0.4);
        }
        break;
      }
      case 'jumpOnCar':
        if (dist < 5 && !pro && d.react !== 'brakeCheck') startBrakeCheck(d);
        break;
      case 'crash':
      case 'fire':
      case 'corpse':
        if (pro || d.react) break;
        if (dist < 40 && calmMode(d)) d.rubberT = 5 + Math.random() * 4;
        break;
      default:
        break;
    }
  }
}

function startBrakeCheck(d) {
  setReact(d, 'brakeCheck', 0.9, { phase: 0, n: 0, side: Math.random() < 0.5 ? -1 : 1 });
  say(d, pick(BONNET), 2);
}

/** called for vehicle:collision on an AI vehicle */
export function onCollision(d, e) {
  const dv = e.dv || 0;
  const other = e.other;
  const v = d.vehicle;
  if (!v || d.persona === 'pro' || d.persona === 'racer' || d.mode === 'pursue' || d.mode === 'ram' || d.mode === 'race') return;
  const pv = G.player ? G.player.vehicle : null;
  const byPlayer = other && (other === G.player || (pv && other === pv));
  if (dv < 2.5) {
    if (byPlayer && d.honkT <= 0 && Math.random() < 0.5 + d.P.honk * 0.5) {
      v.honk(0.5);
      d.honkT = 2.5;
    }
    return;
  }
  if (d.react === 'abandoned' || d.react === 'argue' || d.react === 'crash' || d.react === 'handsUp') return;
  if (d.mode === 'flee' && Math.random() < 0.7) return; // keep fleeing
  setReact(d, 'crash', 2.2 + Math.random() * 1.5, { other: other || null, atFault: e.zone === 'front', byPlayer: !!byPlayer, dv });
  if (Math.random() < 0.6) v.honk(0.8);
}

/** startArgue(d, other) — the driver gets out and argues with `other` (staged accidents) */
export function startArgue(d, other) {
  if (!d) return;
  setReact(d, 'argue', 45, { other, phase: 0, t: 0, npc: null, rage: false, wait: true });
}

/** road rage: the driver gets out to confront `target` (a character blocking the road) */
export function startRage(d, target) {
  if (d.react) return;
  setReact(d, 'angry', 14, { other: target, phase: 0, t: 0, npc: null, rage: true });
}

/** per tick (fixed rate) reaction state machine */
export function reactTick(d, dt) {
  const v = d.vehicle;
  if (d.rubberT > 0) d.rubberT -= dt;
  if (d._honkBack > 0) {
    d._honkBack -= dt;
    if (d._honkBack <= 0) v.honk(0.35 + Math.random() * 0.4);
  }
  // player riding on the vehicle (bonnet / roof)
  const p = G.player;
  if (p && !p.vehicle && d.lod === 'physics' && d.react !== 'brakeCheck' && d.distP < 4 && d.persona !== 'pro' && Math.abs(v.speed) > 0.5) {
    const dx = p.pos.x - v.pos.x;
    const dz = p.pos.z - v.pos.z;
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    const along = dx * fx + dz * fz;
    const lat = dx * fz - dz * fx;
    if (Math.abs(along) < d.halfLen && Math.abs(lat) < d.halfW + 0.2 && p.pos.y > v.pos.y + 0.75) startBrakeCheck(d);
  }
  const k = d.react;
  if (!k) return;
  d.reactT -= dt;
  const data = d.reactData;
  switch (k) {
    case 'crash':
      if (d.reactT > 0) return;
      decideAfterCrash(d, data);
      return;
    case 'handsUp':
      if (d.reactT > 0) return;
      d.react = null;
      if (v.driver && v.driver.type !== 'player') d.panic(data && data.from ? data.from : v.pos, 20);
      return;
    case 'brakeCheck': {
      if (d.reactT > 0) {
        if (data.phase === 1) d.latGoal = data.side * 1.2;
        return;
      }
      if (data.phase === 0) {
        data.phase = 1;
        d.reactT = 1.2;
        d.latRate = 3;
      } else {
        data.n++;
        data.side = -data.side;
        if (data.n >= 2) {
          d.react = null;
          d.latGoal = 0;
          d.latRate = 1.2;
          return;
        }
        data.phase = 0;
        d.reactT = 0.8;
        d.latGoal = 0;
      }
      return;
    }
    case 'argue':
    case 'angry':
      argueTick(d, data, dt);
      return;
    case 'abandoned':
      abandonTick(d, data, dt);
      return;
    default:
      if (d.reactT <= 0) d.react = null;
  }
}

function decideAfterCrash(d, data) {
  const v = d.vehicle;
  const P = d.P;
  const other = data && data.other;
  d.react = null;
  // the player rides along (taxi / bus passenger): the driver mutters and drives on
  const pl = G.player;
  if (pl && pl.vehicle === v && v.driver !== pl) {
    if (Math.random() < 0.7) say(d, pick(SORRY), 2.2);
    return;
  }
  if (data && data.atFault && Math.random() < P.hitRun) {
    // hit-and-run
    d.panic(other && other.pos ? other : v.pos, 15 + Math.random() * 10);
    return;
  }
  const canArgue = d.lod === 'physics' && d.distCam < 70 && other && other.pos && (other.type === 'vehicle' || other.type === 'player');
  if (canArgue && Math.random() < P.argue) {
    setReact(d, 'argue', 22, { other, phase: 0, t: 0, npc: null, rage: !!(data.byPlayer && Math.random() < P.rage) });
    return;
  }
  // shake it off
  if (Math.random() < 0.5) say(d, pick(ANGRY), 2.2);
}

function argueTick(d, data, dt) {
  const v = d.vehicle;
  data.t += dt;
  if (data.phase === 0) {
    // staged scenes wait until someone can see them
    if (data.wait && d.distCam > 85 && data.t < 120) {
      d.reactT = Math.max(d.reactT, 30);
      return;
    }
    const npc = exitDriver(d);
    if (!npc) {
      d.react = null;
      return;
    }
    data.npc = npc;
    data.phase = 1;
    data.say = 0.6;
    return;
  }
  const npc = data.npc;
  if (!npc || npc.alive === false || (npc.vehicle && npc.vehicle !== v)) {
    // the driver died / left with someone else: car abandoned
    setReact(d, 'abandoned', 999, { why: 'driverGone' });
    return;
  }
  if (npc.vehicle === v) {
    // back in the seat
    d.react = null;
    return;
  }
  const other = data.other;
  const tp = other && other.pos ? other.pos : v.pos;
  if (data.phase === 1) {
    // walk to the other party, shout
    if (data.rage && other && other.type === 'player' && npc.attack) {
      try {
        npc.attack(G.player);
      } catch (_) {
        /* npc api */
      }
      data.rage = false;
    } else if (!data.walking && npc.setBehavior) {
      data.walking = true;
      try {
        npc.setBehavior('goto', { target: { x: tp.x, y: tp.y, z: tp.z }, stopDistance: 2.2, speed: 1.4 });
      } catch (_) {
        /* npc api */
      }
    }
    data.say -= dt;
    if (data.say <= 0) {
      data.say = 2.6 + Math.random() * 1.5;
      npcSay(npc, pick(ANGRY), 2.4);
      if (npc.character && npc.character.setExpression) npc.character.setExpression('angry', 3);
    }
    if (data.t > 10 + Math.random() * 0.2 || d.reactT < 8) {
      data.phase = 2;
      data.walking = false;
    }
    return;
  }
  // phase 2: back to the car
  const dist = Math.hypot(npc.pos.x - v.pos.x, npc.pos.z - v.pos.z);
  if (dist < d.halfLen + 2.2 || data.t > 26) {
    if (!returnDriver(d, npc)) setReact(d, 'abandoned', 999, { why: 'driverGone' });
    else d.react = null;
    return;
  }
  if (!data.walking && npc.setBehavior) {
    data.walking = true;
    try {
      npc.setBehavior('goto', { target: v.pos, stopDistance: 1.2, speed: 1.6 });
    } catch (_) {
      /* npc api */
    }
  }
}

function abandonTick(d, data, dt) {
  const v = d.vehicle;
  if (!data.done) {
    data.done = true;
    const npc = exitDriver(d);
    if (npc) {
      try {
        if (data.why === 'panic' && npc.flee) npc.flee(data.from || { pos: { x: data.x, y: v.pos.y, z: data.z } });
      } catch (_) {
        /* npc api */
      }
      npcSay(npc, pick(SCARED), 2);
    }
    v.setIndicator && v.setIndicator(2);
    if (G.events) G.events.emit('traffic:abandoned', { driver: d, vehicle: v });
  }
  void dt;
}
