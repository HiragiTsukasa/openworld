// MUGEN CITY — ambient scenes: small scripted groups of pedestrians at POIs, sidewalks and open
// ground, chosen by place, hour and weather (npc files only; driven by npc.js).
//
//   busker        street musician + listeners who gather, clap and tip (music stimulus)
//   stall         food stall (yatai) with a vendor and a queue of customers; 「買う」 heals
//   construction  road works: cones, barrier, a hammering worker, a carrier and the foreman
//   taichi        tai-chi at dawn in parks: synchronised slow moves
//   football      kids passing a ball around (the player can kick it too)
//   beach         sunbathers on towels under a parasol + 2 vs 2 beach volleyball
//   anglers       fishermen at the water's edge who now and then land a fish
//   photog        photographers at viewpoints / landmarks
//   monks         a monk sweeping the temple grounds and one at prayer
//   wedding       shrine wedding procession (some days): priest, couple, red parasol, guests
//   karaoke       drunk stragglers singing their way home at night
//   skaters       skateboarders cruising and popping ollies on plazas
//   protest       placards, a megaphone and chants
//   mugging       a mugger robbing a victim in a side street — stop it (reputation +)
//   argument      two people arguing that escalates into a fight unless the player mediates
//   lost          a lost tourist walks up to the player and asks the way
//   celebrity     a celebrity with a bodyguard mobbed by filming fans
//
// Members are ordinary Npc entities (script-spawned) whose base behaviour is 'scene' (act 'scene',
// priority 1): any real reaction (flee, cower, fight, hands up…) pre-empts it, and a member
// leaving the scene for a serious reason disperses the whole group (they go back to wandering as
// ambient pedestrians). Scenes end when the player is far away; members are despawned out of view.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { S, T, rnd, chance, d2, pick, wrap } from './npc_shared.js';
import { setAct, resume, startFight, spawnCash, queueStimulus } from './npc_brain.js';
import { reputationAdd, isNight } from './npc_social.js';
import { sceneProp, setLanternGlow } from './npc_sceneprops.js';

const scenes = [];
const cooldown = new Map(); // kind → game time it may spawn again
const spotCd = new Map(); // poi id → game time
let nextId = 1;
let checkT = 2;
const STATIC_DOWN = { x: 0, y: -1, z: 0 };

function fmtYen(n) {
  return '¥' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function groundAt(x, z, ref) {
  const W = G.world;
  const y = W && W.groundAt ? W.groundAt(x, z, ref === undefined ? 1e4 : ref) : 0;
  return Number.isFinite(y) ? y : 0;
}
function isWater(x, z) {
  return !!(G.world && G.world.isWater && G.world.isWater(x, z));
}
function onRoad(x, z) {
  return !!(G.roads && G.roads.isOnRoad && G.roads.isOnRoad(x, z));
}
function notify(text, icon, type) {
  if (G.ui && G.ui.notify) G.ui.notify(text, { icon: icon || 'info', type: type || 'info' });
}
function camVisible(x, y, z) {
  const cam = G.camera;
  if (!cam) return false;
  T.v1.set(x, y + 1, z).project(cam);
  return T.v1.z < 1 && Math.abs(T.v1.x) < 1.1 && Math.abs(T.v1.y) < 1.1;
}

// ---------------------------------------------------------------------------------------------
// Scene
// ---------------------------------------------------------------------------------------------

class Scene {
  constructor(kind, def, x, z, yaw, o) {
    this.id = nextId++;
    this.kind = kind;
    this.def = def;
    this.name = def.name;
    this.x = x;
    this.z = z;
    this.y = groundAt(x, z);
    this.yaw = yaw || 0;
    this.fx = Math.sin(this.yaw);
    this.fz = Math.cos(this.yaw);
    this.members = [];
    this.props = [];
    this.active = true;
    this.state = 'on';
    this.t = 0;
    this.clock = 0;
    this.data = {};
    this.poi = (o && o.poi) || null;
    this.forced = !!(o && o.forced);
    /** staged by a world event (start opt `event`): members vanish out of view after it ends */
    this.event = !!(o && o.event);
    this.dur = def.dur ? rnd(def.dur[0], def.dur[1]) : 400;
  }

  /** world point from scene-local (right, forward) metres */
  at(r, f, out) {
    const o = out || T.v2;
    o.x = this.x + this.fz * r + this.fx * f;
    o.z = this.z - this.fx * r + this.fz * f;
    o.y = groundAt(o.x, o.z, this.y + 3);
    return o;
  }

  /** spawn a member with a role at local (r, f) facing yaw (scene-relative) */
  spawn(role, r, f, opts) {
    const p = this.at(r, f, { x: 0, y: 0, z: 0 });
    const o = Object.assign({ pos: { x: p.x, y: NaN, z: p.z }, yaw: wrap(this.yaw + ((opts && opts.dyaw) || 0)), behavior: 'idle', ambient: false }, opts || null);
    delete o.dyaw;
    if (o.appearance && o.appearance.outfit) {
      // outfits go through spawn's own outfit merge (archetype outfits would override them)
      o.outfit = Object.assign({}, o.outfit || null, o.appearance.outfit);
      o.appearance = Object.assign({}, o.appearance);
      delete o.appearance.outfit;
    }
    let n = null;
    try {
      n = G.npcs.spawn(o);
    } catch (err) {
      if (G.debug && G.debug.reportError) G.debug.reportError(err, 'npcs', 'sceneSpawn');
    }
    if (!n) return null;
    n.scene = this;
    n.sceneRole = role;
    n.sceneData = { r, f, t: rnd(0, 3), a: 0, k: 0 };
    n.base = 'scene';
    setAct(n, 'scene', 1, 0);
    this.members.push(n);
    return n;
  }

  /** set dressing at local (r, f) (+ yaw offset); y snaps to the ground */
  prop(kind, r, f, dyaw, variant) {
    const m = sceneProp(kind, variant);
    const p = this.at(r, f);
    m.position.set(p.x, p.y, p.z);
    m.rotation.y = this.yaw + (dyaw || 0);
    if (G.scene) G.scene.add(m);
    this.props.push(m);
    return m;
  }

  /** hand / body attachment that is removed with the scene */
  attach(n, kind, bone, variant) {
    const m = sceneProp(kind, variant);
    try {
      n.character.attach(m, bone || 'handR');
    } catch (_) {
      return null;
    }
    (n.sceneAttach || (n.sceneAttach = [])).push(m);
    return m;
  }

  detachAll(n) {
    if (!n.sceneAttach) return;
    for (const m of n.sceneAttach) {
      try {
        n.character.detach(m);
      } catch (_) {
        if (m.parent) m.parent.remove(m);
      }
    }
    n.sceneAttach = null;
  }

  /** tick of one member (from the 'scene' act) */
  tickMember(n, dt, think) {
    try {
      this.def.member(this, n, dt, think, n.sceneData);
    } catch (err) {
      if (G.debug && G.debug.reportError) G.debug.reportError(err, 'npcs', 'scene:' + this.kind);
      n.stop();
    }
  }

  /** a member was pre-empted by a reaction: serious ones break the scene up */
  onLeave(n, next) {
    if (!this.active) return;
    const serious = next === 'flee' || next === 'cower' || next === 'handsUp' || next === 'fight' || next === 'dive' || next === 'ragdoll' || next === 'burning' || next === 'riot';
    if (this.def.onLeave && this.def.onLeave(this, n, next, serious)) return;
    if (serious) this.disperse(next);
  }

  /**
   * break the scene up: members wander off as ambient pedestrians. Event crowds (scenes started
   * with `event: true`, e.g. the celebrity / performer world events) do not join the ambient
   * population: they walk off and are despawned as soon as they are out of view (`npc.vanish`).
   */
  disperse(reason) {
    if (!this.active) return;
    this.active = false;
    this.state = 'dispersed';
    const vanish = this.event || reason === 'event';
    let said = 0;
    for (const n of this.members) {
      this.detachAll(n);
      n.scene = null;
      n.sceneRole = null;
      if (vanish && !n.persistent && !n.hired) n.vanish = true;
      else n.ambient = true;
      if (!n.alive) continue;
      n.base = 'wander';
      if (n.act === 'scene') {
        resume(n);
        if (said < 2 && chance(0.6)) {
          n.say('dispersed', { force: true });
          said++;
        }
      }
      if (n.act === 'walk' && reason && reason !== 'end' && reason !== 'done') n.walkSpeed = Math.max(n.walkSpeed, 1.8);
    }
    if (this.def.onDisperse) this.def.onDisperse(this, reason);
    G.events.emit('npc:sceneEnd', { scene: this, reason: reason || 'dispersed' });
    this.releaseT = G.time.game;
  }

  /** remove props + members (members out of view are despawned, the others wander off) */
  dispose() {
    if (this.active) this.disperse('end');
    for (const m of this.props) if (m.parent) m.parent.remove(m);
    this.props.length = 0;
    for (const n of this.members) {
      if (!S.list.includes(n)) continue;
      if (!n.alive || !camVisible(n.pos.x, n.pos.y, n.pos.z) || n.pos.distanceToSquared(G.camera ? G.camera.position : n.pos) > 90 * 90) G.npcs.despawn(n);
    }
    this.members.length = 0;
    if (this.def.dispose) this.def.dispose(this);
  }

  alive() {
    let k = 0;
    for (const n of this.members) if (n.alive && n.scene === this) k++;
    return k;
  }

  /** scene-specific interactions of a member (投げ銭, 止める, 道を教える …) → pushed into out */
  items(n, out, player) {
    if (!this.active || !this.def.items) return;
    try {
      this.def.items(this, n, out, player);
    } catch (err) {
      if (G.debug && G.debug.reportError) G.debug.reportError(err, 'npcs', 'sceneItems:' + this.kind);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// member helpers
// ---------------------------------------------------------------------------------------------

/** walk (or run) to scene-local (r, f); returns remaining distance */
function goLocal(sc, n, r, f, speed, think, stop) {
  const p = sc.at(r, f, T.v3 || (T.v3 = new THREE.Vector3()));
  const d = n.navTo(p.x, p.z, speed, think, stop === undefined ? 0.3 : stop);
  if (d > (stop === undefined ? 0.3 : stop) + 0.15) {
    const sp = Math.hypot(n.velocity.x, n.velocity.z);
    n.setAnim(sp > 2.4 ? 'run' : 'walk', 0.25);
    n.state = sp > 2.4 ? 'run' : 'walk';
  }
  return d;
}
function hold(n, anim, faceYaw) {
  n.stop();
  n.state = 'idle';
  if (anim && n.anim !== anim) n.setAnim(anim, 0.35);
  if (Number.isFinite(faceYaw)) n.faceYaw = faceYaw;
}
function faceTo(n, x, z) {
  return Math.atan2(x - n.pos.x, z - n.pos.z);
}
function shot(n, name, dur) {
  if (n.camDist2 > 70 * 70) return;
  try {
    n.character.playOneShot(name, dur ? { duration: dur } : undefined);
  } catch (_) {
    /* busy */
  }
}
function sayNear(n, cat, p) {
  if (n.camDist2 < 40 * 40 && chance(p === undefined ? 1 : p)) n.say(cat, { force: true });
}
function heal(amount) {
  const P = G.player;
  if (!P) return;
  if (typeof P.heal === 'function') P.heal(amount);
  else if (Number.isFinite(P.health)) P.health = Math.min(P.maxHealth || 100, P.health + amount);
}
function pay(amount, reason) {
  const E = G.economy;
  if (!E || !E.spend || !E.spend(amount, reason)) {
    notify('お金が足りません(' + fmtYen(amount) + ')', 'wallet', 'bad');
    return false;
  }
  if (G.ui && G.ui.floatText && G.player) G.ui.floatText(G.player.pos, '-' + fmtYen(amount), { kind: 'money', color: '#FFD23F' });
  return true;
}
function playerNear(sc, r) {
  const P = G.player;
  return P && P.pos && d2(P.pos.x, P.pos.z, sc.x, sc.z) < r * r ? P : null;
}

// simple ball (football / volleyball): ballistic, ground bounce, own mesh
function makeBall(sc, kind, r, f) {
  const m = sc.prop(kind, r, f);
  const b = { mesh: m, pos: new THREE.Vector3().copy(m.position), vel: new THREE.Vector3(), r: 0.11, owner: null, flight: 0 };
  b.pos.y += b.r;
  m.position.copy(b.pos);
  return b;
}
function tickBall(b, dt, damp) {
  b.vel.y -= 9.8 * dt;
  b.pos.addScaledVector(b.vel, dt);
  const gy = groundAt(b.pos.x, b.pos.z, b.pos.y + 1) + b.r;
  if (b.pos.y < gy) {
    b.pos.y = gy;
    if (b.vel.y < -1) b.vel.y *= -0.45;
    else b.vel.y = 0;
    const k = Math.max(0, 1 - dt * (damp || 1.6));
    b.vel.x *= k;
    b.vel.z *= k;
  }
  b.mesh.position.copy(b.pos);
  const sp = Math.hypot(b.vel.x, b.vel.z);
  if (sp > 0.05) b.mesh.rotateOnAxis(T.up3 || (T.up3 = new THREE.Vector3(1, 0, 0)), (sp * dt) / b.r);
}
/** launch toward (x, z) with a flight time */
function lob(b, x, z, t, h) {
  const dx = x - b.pos.x;
  const dz = z - b.pos.z;
  b.vel.set(dx / t, (h || 0) / t + 4.9 * t, dz / t);
}

// ---------------------------------------------------------------------------------------------
// scene definitions
// ---------------------------------------------------------------------------------------------

const DEF = {};

// ---- busker -----------------------------------------------------------------------------------
DEF.busker = {
  name: 'ストリートミュージシャン',
  dur: [240, 420],
  where: 'sidewalk',
  when: (c) => c.hour >= 10 && c.hour < 22.5 && c.rain < 0.2 && (c.urban || c.style === 'oldtown' || c.style === 'beach'),
  weight: 1.2,
  setup(sc) {
    const m = sc.spawn('musician', 0, 0, { archetype: chance(0.5) ? 'student' : 'civilian', preset: chance(0.5) ? 'student' : 'civilian' });
    if (!m) return false;
    sc.attach(m, 'guitar', 'chest');
    const g = m.sceneAttach && m.sceneAttach[0];
    if (g) {
      g.position.set(-0.02, -0.12, 0.17);
      g.rotation.set(0, 0, 0.5);
    }
    sc.prop('case', 0.2, 1.0, 0.2);
    sc.data.tips = 0;
    const n = 2 + ((Math.random() * 2) | 0);
    for (let i = 0; i < n; i++) {
      const side = i % 2 ? 1 : -1;
      const r = side * (1.3 + (i >> 1) * 0.8);
      const L = sc.spawn('listener', r * 2.6, 4 + Math.random() * 3, { archetype: pick(['civilian', 'student', 'tourist', 'office']) });
      if (L) {
        L.sceneData.r = r;
        L.sceneData.f = 2.1 + Math.abs(r) * 0.2 + rnd(-0.2, 0.3);
      }
    }
    return true;
  },
  update(sc, dt) {
    sc.data.musicT = (sc.data.musicT || 0) - dt;
    if (sc.data.musicT <= 0) {
      sc.data.musicT = 4;
      const m = sc.members[0];
      if (m && m.alive && m.sceneRole === 'musician' && m.scene === sc) {
        if (G.npcs && G.npcs.emit) G.npcs.emit('music', m.pos, 14, 0.4, m);
        if (G.particles && m.camDist2 < 30 * 30) {
          T.v1.set(m.pos.x, m.pos.y + 1.9, m.pos.z);
          G.particles.emit('sparkle', T.v1, { count: 3, scale: 0.5 });
        }
      }
    }
  },
  member(sc, n, dt, think, d) {
    if (n.sceneRole === 'musician') {
      hold(n, 'idle', sc.yaw);
      if (n.upper !== 'carry') n.setUpper('carry');
      d.t -= dt;
      if (d.t <= 0) {
        d.t = rnd(4, 9);
        sayNear(n, 'busk', 0.7);
        if (n.camDist2 < 30 * 30 && G.audio) G.audio.play('voice_' + n.gender + '_happy', { pos: n.pos, volume: 0.45, pitch: n.voicePitch * 1.15 });
      }
      return;
    }
    const mus = sc.members[0];
    const dist = goLocal(sc, n, d.r, d.f, n.walkSpeed, think, 0.35);
    if (dist > 0.5) return;
    hold(n, 'idle', mus ? faceTo(n, mus.pos.x, mus.pos.z) : sc.yaw + Math.PI);
    d.t -= dt;
    if (d.t <= 0) {
      d.t = rnd(5, 11);
      if (chance(0.6)) {
        shot(n, 'cheer', 1.4);
        sayNear(n, 'listen', 0.5);
        if (n.camDist2 < 25 * 25 && G.audio) G.audio.play('voice_' + n.gender + '_cheer', { pos: n.pos, volume: 0.35, pitch: n.voicePitch });
      } else if (chance(0.4) && sc.data.tips < 6) {
        // drop a coin in the case
        shot(n, 'pickUp', 1);
        sc.data.tips++;
        if (G.audio && n.camDist2 < 20 * 20) G.audio.play('money', { pos: n.pos, volume: 0.3 });
      }
    }
  },
  items(sc, n, out) {
    if (n.sceneRole !== 'musician') return;
    if (!sc.data.tipDef) {
      sc.data.tipDef = {
        id: 'tip',
        label: '投げ銭 ¥100',
        icon: 'coin',
        priority: 3,
        action: () => {
          if (!pay(100, 'tip')) return;
          const m = sc.members[0];
          if (m && m.alive) {
            m.say('buskThanks', { force: true });
            shot(m, 'wave', 1.2);
          }
          if (G.audio && G.player) G.audio.play('money', { pos: G.player.pos, volume: 0.6 });
          reputationAdd(sc.poiDistrict || { x: sc.x, z: sc.z }, 0.02, 'tip');
          if (G.stats && G.stats.inc) G.stats.inc('buskersTipped', 1);
        },
      };
    }
    out.unshift(sc.data.tipDef);
  },
};

// ---- food stall ------------------------------------------------------------------------------------
DEF.stall = {
  name: '屋台',
  dur: [300, 600],
  where: 'poi',
  pois: ['pier', 'marina', 'boat_dock', 'park', 'shrine', 'temple', 'beach', 'plaza', 'station', 'train_station', 'onsen', 'festival'],
  when: (c) => c.hour >= 10.5 && c.hour < 22.5 && c.rain < 0.5,
  weight: 1.2,
  setup(sc) {
    sc.prop('stall', 0, 0);
    const v = sc.spawn('vendor', 0, -0.75, { preset: chance(0.6) ? 'festival' : 'chef', archetype: 'worker' });
    if (!v) return false;
    for (let i = 0; i < 2; i++) sc.spawn('customer', rnd(-6, 6), 7 + i * 3, { archetype: pick(['civilian', 'student', 'tourist', 'office', 'elderly']) });
    sc.data.serveT = rnd(6, 10);
    sc.data.nextT = 12;
    return true;
  },
  update(sc, dt) {
    setLanternGlow(G.sky && G.sky.nightFactor !== undefined ? G.sky.nightFactor : isNight() ? 1 : 0);
    // grill smoke
    sc.data.smokeT = (sc.data.smokeT || 0) - dt;
    if (sc.data.smokeT <= 0 && G.particles && playerNear(sc, 45)) {
      sc.data.smokeT = 0.5;
      const p = sc.at(-0.3, 0.1, T.v1);
      p.y += 1.15;
      G.particles.emit('smoke', p, { count: 1, scale: 0.25 });
    }
    // new customers drift in
    sc.data.nextT -= dt;
    if (sc.data.nextT <= 0) {
      sc.data.nextT = rnd(12, 22);
      let q = 0;
      for (const n of sc.members) if (n.sceneRole === 'customer' && n.scene === sc && n.alive) q++;
      if (q < 3 && !camVisible(sc.x, sc.y, sc.z + 12)) sc.spawn('customer', rnd(-8, 8), 10 + rnd(0, 4), { archetype: pick(['civilian', 'student', 'tourist', 'office']) });
    }
  },
  member(sc, n, dt, think, d) {
    if (n.sceneRole === 'vendor') {
      const dist = goLocal(sc, n, 0, -0.75, 1.2, think, 0.25);
      if (dist > 0.4) return;
      hold(n, 'idle', sc.yaw);
      d.t -= dt;
      if (d.t <= 0) {
        d.t = rnd(3, 6);
        if (chance(0.5)) shot(n, 'punch', 0.9);
        else sayNear(n, 'stall', 0.6);
      }
      return;
    }
    // customers queue in front of the counter
    let idx = 0;
    for (const o of sc.members) {
      if (o === n) break;
      if (o.sceneRole === 'customer' && o.scene === sc && o.alive && !o.sceneData.done) idx++;
    }
    if (d.done) return;
    const dist = goLocal(sc, n, 0.15 * (idx % 2 ? 1 : -1), 1.05 + idx * 0.85, n.walkSpeed, think, 0.3);
    if (dist > 0.45) return;
    hold(n, 'idle', sc.yaw + Math.PI);
    if (idx !== 0) return;
    d.a += dt;
    if (d.a > rnd(5, 9)) {
      // served: leave with food
      d.done = true;
      shot(n, 'pickUp', 1);
      sayNear(n, 'stallBuy', 0.6);
      n.hold('bag');
      n.scene = null;
      n.base = 'wander';
      n.ambient = true;
      const i = sc.members.indexOf(n);
      if (i >= 0) sc.members.splice(i, 1);
      resume(n);
    }
  },
  items(sc, n, out) {
    if (n.sceneRole !== 'vendor') return;
    if (!sc.data.buyDef) {
      sc.data.buyDef = {
        id: 'buyFood',
        label: 'たこ焼きを買う ¥500',
        icon: 'bowl',
        priority: 3,
        action: () => {
          if (!pay(500, 'food')) return;
          heal(30);
          const v = sc.members[0];
          if (v && v.alive) v.say('まいど!熱いから気をつけて!', { force: true });
          notify('たこ焼きを食べた!(体力回復)', 'bowl', 'good');
          if (G.stats && G.stats.inc) G.stats.inc('streetFood', 1);
        },
      };
    }
    out.unshift(sc.data.buyDef);
  },
};

// ---- construction -------------------------------------------------------------------------------------
DEF.construction = {
  name: '工事現場',
  dur: [300, 600],
  where: 'sidewalk',
  when: (c) => c.hour >= 8 && c.hour < 17.5 && c.rain < 0.4 && (c.urban || c.style === 'industrial'),
  weight: 0.9,
  setup(sc) {
    for (const [r, f] of [[-2.2, -1.6], [2.2, -1.6], [-2.6, 0.6], [2.6, 0.6], [-1.6, 2.2], [1.6, 2.2]]) sc.prop('cone', r, f);
    sc.prop('barrier', 0, 2.6);
    sc.prop('dirt', 0, 0);
    if (!sc.spawn('digger', -0.6, -0.3, { preset: 'worker', archetype: 'worker' })) return false;
    sc.spawn('carrier', 1.6, -0.8, { preset: 'worker', archetype: 'worker' });
    sc.spawn('foreman', 3.4, 2.6, { preset: 'worker', archetype: 'worker', dyaw: -2.2 });
    return true;
  },
  member(sc, n, dt, think, d) {
    if (n.sceneRole === 'digger') {
      if (goLocal(sc, n, -0.6, -0.3, 1.2, think, 0.25) > 0.4) return;
      hold(n, 'crouch', sc.yaw + 0.6);
      d.t -= dt;
      if (d.t <= 0) {
        d.t = rnd(0.9, 1.6);
        shot(n, 'punch', 0.6);
        if (G.audio && n.camDist2 < 22 * 22) G.audio.play('hit_metal', { pos: n.pos, volume: 0.25, pitch: rnd(0.9, 1.2) });
        if (G.particles && n.camDist2 < 30 * 30 && chance(0.5)) G.particles.emit('dust', sc.at(-0.2, 0.1, T.v1), { count: 3, scale: 0.6 });
      }
      return;
    }
    if (n.sceneRole === 'carrier') {
      // back and forth with a load
      if (n.upper !== 'carry') n.setUpper('carry');
      const tgt = d.k ? [1.8, -1.0] : [-1.8, 1.4];
      const dist = goLocal(sc, n, tgt[0], tgt[1], 1.0, think, 0.3);
      if (dist < 0.5) {
        hold(n, 'idle');
        d.a += dt;
        if (d.a > 2.5) {
          d.a = 0;
          d.k = d.k ? 0 : 1;
        }
      }
      return;
    }
    // foreman: watches, points, yells at honkers
    hold(n, 'idle', faceTo(n, sc.x, sc.z));
    d.t -= dt;
    if (d.t <= 0) {
      d.t = rnd(5, 10);
      if (chance(0.5)) shot(n, 'point', 1.4);
      sayNear(n, 'build', 0.6);
    }
  },
};

// ---- tai-chi at dawn -------------------------------------------------------------------------------------
const TAICHI_MOVES = [
  ['wave', 4.5],
  ['point', 4],
  ['cheer', 5],
  ['wave', 4],
];
DEF.taichi = {
  name: '太極拳',
  dur: [300, 500],
  where: 'park',
  when: (c) => c.hour >= 5.5 && c.hour < 8.8 && c.rain < 0.2 && (c.park || c.biome === 'park'),
  weight: 2,
  setup(sc) {
    if (!sc.spawn('leader', 0, 2.4, { preset: 'civilian_old', archetype: 'elderly', dyaw: Math.PI })) return false;
    const n = 4 + ((Math.random() * 3) | 0);
    for (let i = 0; i < n; i++) sc.spawn('student', (i % 3) * 1.6 - 1.6, -((i / 3) | 0) * 1.7, { preset: chance(0.7) ? 'civilian_old' : 'civilian', archetype: 'elderly' });
    sc.data.move = 0;
    sc.data.moveT = 2;
    return true;
  },
  update(sc, dt) {
    sc.data.moveT -= dt;
    if (sc.data.moveT > 0) return;
    const mv = TAICHI_MOVES[sc.data.move % TAICHI_MOVES.length];
    sc.data.move++;
    sc.data.moveT = mv[1] + 0.6;
    for (const n of sc.members) {
      if (n.scene !== sc || !n.alive || n.act !== 'scene' || n.sceneData.away) continue;
      shot(n, mv[0], mv[1]);
    }
    const L = sc.members[0];
    if (L && L.alive && chance(0.35)) sayNear(L, 'taichi', 1);
  },
  member(sc, n, dt, think, d) {
    const dist = goLocal(sc, n, d.r, d.f, n.walkSpeed, think, 0.3);
    d.away = dist > 0.45;
    if (d.away) return;
    hold(n, 'idle', n.sceneRole === 'leader' ? sc.yaw + Math.PI : sc.yaw);
  },
};

// ---- kids' football ------------------------------------------------------------------------------------
DEF.football = {
  name: '子供たちのサッカー',
  dur: [300, 500],
  where: 'park',
  when: (c) => c.hour >= 14.5 && c.hour < 18.5 && c.rain < 0.2 && (c.park || c.biome === 'park' || c.style === 'residential' || c.style === 'campus'),
  weight: 1.4,
  setup(sc) {
    const n = 4;
    for (let i = 0; i < n; i++) {
      const k = sc.spawn('kid', (i % 2 ? 1 : -1) * rnd(2, 4), (i < 2 ? -1 : 1) * rnd(2, 4), { preset: chance(0.5) ? 'student_m' : 'student_f', archetype: 'student', appearance: { height: rnd(1.3, 1.5) } });
      if (!k && i === 0) return false;
    }
    sc.data.ball = makeBall(sc, 'ball', 0, 0);
    sc.data.kickCd = 0;
    return true;
  },
  update(sc, dt) {
    const b = sc.data.ball;
    if (!b) return;
    tickBall(b, dt, 1.2);
    sc.data.kickCd -= dt;
    // keep it in the pitch (12 m) — roll back if it escapes
    const dx = b.pos.x - sc.x;
    const dz = b.pos.z - sc.z;
    if (dx * dx + dz * dz > 14 * 14 || isWater(b.pos.x, b.pos.z)) {
      b.pos.set(sc.x, groundAt(sc.x, sc.z) + 0.3, sc.z);
      b.vel.set(0, 2, 0);
    }
    // the player kicks it too
    const P = G.player;
    if (P && P.pos && !P.vehicle && d2(P.pos.x, P.pos.z, b.pos.x, b.pos.z) < 0.8 * 0.8 && Math.abs(P.pos.y - b.pos.y) < 1.5) {
      const vx = P.velocity ? P.velocity.x : 0;
      const vz = P.velocity ? P.velocity.z : 0;
      const sp = Math.hypot(vx, vz);
      if (sp > 0.8 && sc.data.kickCd <= 0) {
        b.vel.set(vx * 2.2, 2.2 + sp * 0.3, vz * 2.2);
        sc.data.kickCd = 0.6;
        sc.data.playerT = G.time.game;
        for (const k of sc.members) if (k.alive && k.scene === sc && chance(0.4)) sayNear(k, chance(0.5) ? 'football' : 'ずるい!', 1);
      }
    }
  },
  member(sc, n, dt, think, d) {
    const b = sc.data.ball;
    if (!b) return;
    // the nearest kid chases the ball, the others take positions around it
    let best = null;
    let bd = Infinity;
    for (const k of sc.members) {
      if (!k.alive || k.scene !== sc || k.act !== 'scene') continue;
      const dd = d2(k.pos.x, k.pos.z, b.pos.x, b.pos.z);
      if (dd < bd) {
        bd = dd;
        best = k;
      }
    }
    if (best === n) {
      const dist = n.navTo(b.pos.x, b.pos.z, 3.6, think, 0.35);
      n.setAnim(dist > 0.6 ? 'run' : 'idle', 0.2);
      n.state = dist > 0.6 ? 'run' : 'idle';
      if (dist < 0.7 && sc.data.kickCd <= 0 && Math.hypot(b.vel.x, b.vel.z) < 3) {
        // pass to another kid
        let to = null;
        for (const k of sc.members) if (k !== n && k.alive && k.scene === sc && (!to || chance(0.5))) to = k;
        const tx = to ? to.pos.x : sc.x + rnd(-6, 6);
        const tz = to ? to.pos.z : sc.z + rnd(-6, 6);
        lob(b, tx + rnd(-0.6, 0.6), tz + rnd(-0.6, 0.6), rnd(0.8, 1.3), 0);
        b.vel.y = chance(0.3) ? rnd(2, 4) : 1.2;
        sc.data.kickCd = 0.5;
        shot(n, 'kick', 0.6);
        if (chance(0.3)) sayNear(n, 'football', 1);
        if (G.audio && n.camDist2 < 20 * 20) G.audio.play('hit_body', { pos: b.pos, volume: 0.25, pitch: 1.6 });
      }
      return;
    }
    // support position: spread around the ball, inside the pitch
    const i = sc.members.indexOf(n);
    const a = i * 1.7 + G.time.game * 0.15;
    const tx = sc.x + (b.pos.x - sc.x) * 0.5 + Math.cos(a) * 4;
    const tz = sc.z + (b.pos.z - sc.z) * 0.5 + Math.sin(a) * 4;
    const dist = n.navTo(tx, tz, 2.6, think, 0.6);
    n.setAnim(dist > 0.9 ? (Math.hypot(n.velocity.x, n.velocity.z) > 2.2 ? 'run' : 'walk') : 'idle', 0.25);
    if (dist <= 0.9) n.faceYaw = faceTo(n, b.pos.x, b.pos.z);
  },
  dispose(sc) {
    sc.data.ball = null;
  },
};

// ---- beach: sunbathers + volleyball -------------------------------------------------------------------
DEF.beach = {
  name: 'ビーチ',
  dur: [400, 700],
  where: 'beach',
  when: (c) => c.hour >= 9.5 && c.hour < 17.5 && c.rain < 0.1 && c.biome === 'beach',
  weight: 3,
  setup(sc) {
    sc.prop('net', 0, 0);
    sc.prop('parasol', -7, 6);
    sc.prop('towel', -7.6, 5.2, 0.2);
    sc.prop('towel2', -6.4, 5.4, -0.1);
    const s1 = sc.spawn('sun', -7.6, 5.2, { archetype: 'beach', preset: 'beachgoer' });
    if (!s1) return false;
    sc.spawn('sun', -6.4, 5.4, { archetype: 'beach', preset: 'beachgoer' });
    const pos = [[-2.2, -3], [2, -3.4], [-2, 3.2], [2.3, 3]];
    for (const [r, f] of pos) sc.spawn('player', r, f, { archetype: 'beach', preset: 'beachgoer', dyaw: f < 0 ? 0 : Math.PI });
    sc.data.ball = makeBall(sc, 'vball', -2.2, -2.6);
    sc.data.serveT = 2;
    sc.data.hitter = null;
    return true;
  },
  update(sc, dt) {
    const b = sc.data.ball;
    if (!b) return;
    tickBall(b, dt, 3);
    const ps = [];
    for (const n of sc.members) if (n.sceneRole === 'player' && n.alive && n.scene === sc && n.act === 'scene') ps.push(n);
    if (ps.length < 2) return;
    sc.data.serveT -= dt;
    const grounded = b.pos.y - groundAt(b.pos.x, b.pos.z, b.pos.y + 1) < 0.2;
    if (sc.data.serveT <= 0 && (grounded || b.flight <= 0)) {
      // next hit: whoever is nearest hits it to someone on the other side of the net
      let from = null;
      let fd = Infinity;
      for (const n of ps) {
        const dd = d2(n.pos.x, n.pos.z, b.pos.x, b.pos.z);
        if (dd < fd) {
          fd = dd;
          from = n;
        }
      }
      const side = (from.pos.x - sc.x) * sc.fx + (from.pos.z - sc.z) * sc.fz > 0 ? 1 : -1;
      const others = ps.filter((n) => ((n.pos.x - sc.x) * sc.fx + (n.pos.z - sc.z) * sc.fz > 0 ? 1 : -1) !== side);
      const to = others.length ? pick(others) : pick(ps);
      if (grounded) {
        b.pos.set(from.pos.x, from.pos.y + 1.9, from.pos.z);
        if (chance(0.3)) sayNear(from, 'volley', 1);
      }
      const t = rnd(1.4, 1.9);
      lob(b, to.pos.x + rnd(-0.4, 0.4), to.pos.z + rnd(-0.4, 0.4), t, to.pos.y + 1.9 - b.pos.y);
      b.flight = t;
      sc.data.hitter = from;
      sc.data.target = to;
      shot(from, grounded ? 'throw' : 'cheer', 0.7);
      sc.data.serveT = t - 0.05;
      // now and then the ball is missed
      if (chance(0.15)) sc.data.serveT = t + 2.5;
    }
    if (b.flight > 0) b.flight -= dt;
  },
  member(sc, n, dt, think, d) {
    if (n.sceneRole === 'sun') {
      const dist = goLocal(sc, n, d.r, d.f, 1.1, think, 0.25);
      if (dist > 0.4) return;
      if (n.anim !== 'lie') {
        n.stop();
        n.setAnim('lie', 0.6);
        n.place(n.pos.x, NaN, n.pos.z, sc.yaw + (d.r < -7 ? 0.2 : -0.1));
      }
      n.state = 'idle';
      n.faceYaw = NaN;
      d.t -= dt;
      if (d.t <= 0) {
        d.t = rnd(20, 40);
        sayNear(n, 'sunbathe', 0.4);
      }
      return;
    }
    // volleyball player: move under the ball when targeted
    const b = sc.data.ball;
    let tx;
    let tz;
    if (b && sc.data.target === n && b.flight > 0) {
      tx = b.pos.x + b.vel.x * b.flight;
      tz = b.pos.z + b.vel.z * b.flight;
    } else {
      const p = sc.at(d.r, d.f, T.v1);
      tx = p.x;
      tz = p.z;
    }
    const dist = n.navTo(tx, tz, 3, think, 0.3);
    const sp = Math.hypot(n.velocity.x, n.velocity.z);
    n.setAnim(dist > 0.45 ? (sp > 2.2 ? 'run' : 'walk') : 'idle', 0.2);
    if (dist <= 0.45 && b) n.faceYaw = faceTo(n, b.pos.x, b.pos.z);
  },
  dispose(sc) {
    sc.data.ball = null;
  },
};

// ---- anglers -------------------------------------------------------------------------------------------------
DEF.anglers = {
  name: '釣り人',
  dur: [400, 800],
  where: 'shore',
  when: (c) => c.rain < 0.6 && (c.hour >= 4.5 && c.hour < 19.5),
  weight: 1.3,
  setup(sc) {
    const n = 1 + ((Math.random() * 2) | 0);
    for (let i = 0; i < n; i++) {
      const a = sc.spawn('angler', i * 2.4 - (n - 1) * 1.2, 0, { archetype: chance(0.5) ? 'elderly' : 'civilian', preset: chance(0.5) ? 'civilian_old' : 'civilian_m' });
      if (!a && i === 0) return false;
      if (a) a.hold('rod');
    }
    return true;
  },
  member(sc, n, dt, think, d) {
    if (goLocal(sc, n, d.r, d.f, n.walkSpeed, think, 0.3) > 0.45) return;
    hold(n, 'idle', sc.yaw);
    if (n.handKind !== 'rod') n.hold('rod');
    d.t -= dt;
    if (d.t <= 0) {
      d.t = rnd(14, 30);
      if (chance(0.45)) {
        // a catch!
        const tip = sc.at(d.r, 3.2, T.v1);
        const wl = G.world && G.world.waterLevelAt ? G.world.waterLevelAt(tip.x, tip.z) : tip.y;
        if (G.animals && G.animals.critters && G.animals.critters.jumpFish && n.camDist2 < 60 * 60) G.animals.critters.jumpFish(tip.x, Number.isFinite(wl) ? wl : tip.y, tip.z);
        shot(n, 'cheer', 1.4);
        sayNear(n, 'angler', 1);
      } else sayNear(n, 'fish', 0.5);
    }
  },
};

// ---- photographers ------------------------------------------------------------------------------------------
DEF.photog = {
  name: 'カメラマン',
  dur: [200, 400],
  where: 'poi',
  pois: ['viewpoint', 'observatory', 'lighthouse', 'landmark', 'tower', 'bridge', 'summit', 'castle', 'shrine', 'temple', 'beach'],
  when: (c) => c.rain < 0.3 && c.hour >= 6 && c.hour < 20,
  weight: 1,
  setup(sc) {
    const n = 1 + ((Math.random() * 2) | 0);
    for (let i = 0; i < n; i++) {
      const p = sc.spawn('photo', i * 1.8 - 0.9, 0, { archetype: 'tourist', preset: 'tourist', dyaw: rnd(-0.4, 0.4) });
      if (!p && i === 0) return false;
    }
    return true;
  },
  member(sc, n, dt, think, d) {
    if (goLocal(sc, n, d.r, d.f, n.walkSpeed, think, 0.3) > 0.45) return;
    hold(n, 'idle', sc.yaw + (d.k || 0));
    if (!n.filming) n.setFilming(true);
    d.t -= dt;
    if (d.t <= 0) {
      d.t = rnd(5, 12);
      d.k = rnd(-0.7, 0.7);
      sayNear(n, 'photog', 0.4);
      if (G.audio && n.camDist2 < 15 * 15) G.audio.play('shutter', { pos: n.pos, volume: 0.3 });
    }
  },
  onDisperse(sc) {
    for (const n of sc.members) if (n.alive) n.setFilming(false);
  },
};

// ---- monks ----------------------------------------------------------------------------------------------------
const MONK = { outfit: { top: { type: 'kimono', color: 0x2a2622 }, bottom: { type: 'robe', color: 0x2a2622 }, shoes: { type: 'sandals', color: 0x8a7a60 }, hat: null, glasses: null, bag: null }, hair: { style: 'bald', color: 0x222222 } };
DEF.monks = {
  name: 'お坊さん',
  dur: [400, 700],
  where: 'poi',
  pois: ['temple'],
  when: (c) => c.hour >= 6 && c.hour < 17,
  weight: 2.5,
  setup(sc) {
    const s = sc.spawn('sweeper', 2, 4, { preset: 'civilian_m', archetype: 'elderly', name: '僧侶', appearance: Object.assign({ age: 'adult' }, MONK) });
    if (!s) return false;
    sc.attach(s, 'broom', 'handR');
    sc.spawn('pray', 0, 2.2, { preset: 'civilian_m', archetype: 'elderly', name: '住職', appearance: Object.assign({ age: 'old' }, MONK), dyaw: 0 });
    return true;
  },
  member(sc, n, dt, think, d) {
    if (n.sceneRole === 'sweeper') {
      const tgt = d.k ? [4, 6] : [-3, 6.5];
      const dist = goLocal(sc, n, tgt[0], tgt[1], 0.45, think, 0.4);
      if (dist < 0.6) {
        d.a += dt;
        hold(n, 'idle');
        if (d.a > 6) {
          d.a = 0;
          d.k = d.k ? 0 : 1;
        }
      }
      d.t -= dt;
      if (d.t <= 0) {
        d.t = 1.4;
        shot(n, 'push', 1.1);
        if (G.particles && n.camDist2 < 25 * 25) G.particles.emit('leaf', n.pos, { count: 2, scale: 0.6 });
      }
      return;
    }
    if (goLocal(sc, n, d.r, d.f, 0.8, think, 0.3) > 0.45) return;
    hold(n, 'idle', sc.yaw + Math.PI);
    if (n.upper !== 'point') n.setUpper('point', 0.25);
    d.t -= dt;
    if (d.t <= 0) {
      d.t = rnd(10, 20);
      sayNear(n, 'monk', 0.5);
    }
  },
};

// ---- shrine wedding procession -----------------------------------------------------------------------------
const WED_WHITE = { outfit: { top: { type: 'kimono', color: 0xf8f6f0 }, bottom: { type: 'robe', color: 0xf8f6f0 }, shoes: { type: 'sandals', color: 0xf0f0f0 }, hat: null, glasses: null, bag: null } };
const WED_BLACK = { outfit: { top: { type: 'kimono', color: 0x141414 }, bottom: { type: 'robe', color: 0x4a4a58 }, shoes: { type: 'sandals', color: 0x222222 }, hat: null, glasses: null, bag: null } };
const PRIEST = { outfit: { top: { type: 'kimono', color: 0xf2f0e8 }, bottom: { type: 'robe', color: 0x6a3a8a }, shoes: { type: 'sandals', color: 0x222222 }, hat: { type: 'cap', color: 0x111111 }, glasses: null, bag: null } };
const GUEST = { outfit: { top: { type: 'suit', color: 0x16161a }, bottom: { type: 'slacks', color: 0x16161a } } };
DEF.wedding = {
  name: '神前式の行列',
  dur: [240, 360],
  where: 'poi',
  pois: ['shrine'],
  when: (c) => c.hour >= 10 && c.hour < 15 && c.rain < 0.3 && c.day % 3 === 0,
  weight: 4,
  setup(sc) {
    const line = [
      ['priest', 'civilian_m', PRIEST, '神主'],
      ['bride', 'civilian_f', WED_WHITE, '花嫁'],
      ['groom', 'civilian_m', WED_BLACK, '花婿'],
      ['guest', 'business', GUEST, null],
      ['guest', 'business', GUEST, null],
      ['guest', 'civilian_f', { outfit: { top: { type: 'kimono', color: 0x2a1a3a } } }, null],
      ['guest', 'business', GUEST, null],
    ];
    let k = 0;
    for (const [role, preset, look, name] of line) {
      const f = 16 - k * 1.5;
      const r = role === 'bride' ? -0.45 : role === 'groom' ? 0.45 : role === 'guest' ? (k % 2 ? 0.5 : -0.5) : 0;
      const n = sc.spawn(role, r, role === 'groom' ? 16 - 1.5 : f, { preset, archetype: 'civilian', name: name || undefined, appearance: look, dyaw: Math.PI });
      if (!n && k === 0) return false;
      if (n) n.sceneData.k = k;
      if (role !== 'groom') k++;
    }
    // red parasol held over the bride by an attendant
    const a = sc.spawn('parasol', -1.1, 16 - 1.5, { preset: 'civilian_f', archetype: 'civilian', appearance: { outfit: { top: { type: 'kimono', color: 0xb8202c } } }, dyaw: Math.PI });
    if (a) {
      a.hold('umbrella', 0xc8102e);
      a.sceneData.k = 1;
    }
    sc.data.s = 0;
    return true;
  },
  update(sc, dt) {
    // the line walks slowly to the shrine and back (0.5 m/s)
    sc.data.s += dt * 0.5 * (sc.data.dir || 1);
    if (sc.data.s > 12) sc.data.dir = -1;
    if (sc.data.s < 0) sc.data.dir = 1;
  },
  member(sc, n, dt, think, d) {
    const back = (sc.data.dir || 1) < 0;
    const f = 16 - d.k * 1.5 - sc.data.s;
    const r = n.sceneRole === 'parasol' ? -1.0 : n.sceneRole === 'bride' ? -0.45 : n.sceneRole === 'groom' ? 0.45 : n.sceneRole === 'guest' ? (d.k % 2 ? 0.55 : -0.55) : 0;
    const dist = goLocal(sc, n, r, f, 0.75, think, 0.25);
    if (dist < 0.35) hold(n, 'idle', sc.yaw + (back ? 0 : Math.PI));
    if (n.sceneRole === 'guest') {
      d.t -= dt;
      if (d.t <= 0) {
        d.t = rnd(15, 30);
        sayNear(n, 'wedding', 0.3);
      }
    }
  },
};

// ---- karaoke stragglers at night ------------------------------------------------------------------------------
DEF.karaoke = {
  name: '酔っぱらい',
  dur: [200, 360],
  where: 'sidewalk',
  when: (c) => (c.hour >= 22 || c.hour < 3.5) && (c.style === 'neon' || c.style === 'downtown' || c.type === 'entertainment' || c.style === 'oldtown'),
  weight: 2.5,
  setup(sc) {
    const n = 2 + ((Math.random() * 2) | 0);
    for (let i = 0; i < n; i++) {
      const m = sc.spawn('drunk', (i - 1) * 0.9, -i * 0.6, { archetype: 'drunk', preset: chance(0.5) ? 'business_m' : 'night', traits: { drunk: 1, aggr: 0.3 } });
      if (!m && i === 0) return false;
      if (m && i === 0) m.hold('can');
      if (m) m.sceneData.k = i;
    }
    sc.data.walkS = 0;
    return true;
  },
  member(sc, n, dt, think, d) {
    const L = sc.members[0];
    if (n === L) {
      const r = n.navWander(0.9, think);
      n.sway = Math.sin(G.time.game * 1.3 + n.seed) * 0.8;
      n.setAnim(r === 'wait' ? 'idle' : 'walk', 0.3);
      n.state = 'walk';
    } else {
      if (!L || !L.alive) return;
      const side = d.k % 2 ? 1 : -1;
      const fx = Math.sin(L.yaw);
      const fz = Math.cos(L.yaw);
      const tx = L.pos.x + fz * 0.8 * side - fx * 0.6 * d.k;
      const tz = L.pos.z - fx * 0.8 * side - fz * 0.6 * d.k;
      const dist = n.navTo(tx, tz, 1.2, think, 0.4);
      n.sway = Math.sin(G.time.game * 1.1 + n.seed) * 0.8;
      n.setAnim(dist > 0.5 ? 'walk' : 'idle', 0.3);
    }
    d.t -= dt;
    if (d.t <= 0) {
      d.t = rnd(3, 7);
      if (chance(0.6)) sayNear(n, 'karaoke', 1);
      if (chance(0.2)) shot(n, 'cheer', 1.6);
    }
  },
};

// ---- skateboarders ------------------------------------------------------------------------------------------
DEF.skaters = {
  name: 'スケーター',
  dur: [240, 420],
  where: 'sidewalk',
  when: (c) => c.hour >= 11 && c.hour < 20 && c.rain < 0.1 && (c.urban || c.park || c.style === 'campus' || c.style === 'beach'),
  weight: 1,
  setup(sc) {
    // they ride up and down the sidewalk (scene-local r runs along it)
    const n = 1 + ((Math.random() * 2) | 0);
    for (let i = 0; i < n; i++) {
      const s = sc.spawn('skater', -5 + i * 4, -0.5 + i * 0.9, { archetype: 'student', preset: 'student_m', dyaw: Math.PI / 2 });
      if (!s && i === 0) return false;
      if (s) {
        sc.attach(s, 'skateboard', 'root');
        s.sceneData.k = i % 2;
      }
    }
    return true;
  },
  member(sc, n, dt, think, d) {
    const r = d.k ? 7 : -7;
    const f = d.f + Math.sin(G.time.game * 0.4 + d.r) * 0.25;
    const p = sc.at(r, f, T.v1);
    const dist = n.navTo(p.x, p.z, 3.8, think, 0.6);
    n.setAnim('crouch', 0.3);
    n.state = 'run';
    if (dist < 0.9) {
      d.k = d.k ? 0 : 1;
      if (chance(0.5)) {
        shot(n, 'jump', 0.6);
        sayNear(n, 'skate', 0.4);
      }
    }
    d.t -= dt;
    if (d.t <= 0) {
      d.t = rnd(2.5, 5);
      shot(n, 'jump', 0.55);
      if (G.audio && n.camDist2 < 20 * 20) G.audio.play('hit_wood', { pos: n.pos, volume: 0.35, pitch: 1.4 });
    }
  },
};

// ---- protest ------------------------------------------------------------------------------------------------
DEF.protest = {
  name: 'デモ',
  dur: [240, 400],
  where: 'plaza',
  when: (c) => c.hour >= 11 && c.hour < 17.5 && c.rain < 0.4 && c.urban,
  weight: 0.7,
  setup(sc) {
    const lead = sc.spawn('leader', 0, 2.2, { archetype: 'civilian', preset: 'civilian_m', dyaw: Math.PI });
    if (!lead) return false;
    sc.attach(lead, 'megaphone', 'handR');
    const n = 5 + ((Math.random() * 3) | 0);
    for (let i = 0; i < n; i++) {
      const m = sc.spawn('marcher', ((i % 4) - 1.5) * 1.1 + rnd(-0.2, 0.2), -((i / 4) | 0) * 1.2 + rnd(-0.2, 0.2), { archetype: pick(['civilian', 'student', 'office', 'elderly']) });
      if (m && chance(0.75)) {
        sc.attach(m, 'placard', 'handR', (Math.random() * 4) | 0);
        const pl = m.sceneAttach && m.sceneAttach[m.sceneAttach.length - 1];
        if (pl) {
          pl.position.set(0, -0.35, 0.05);
          pl.rotation.set(-Math.PI / 2, 0, 0);
        }
      }
    }
    sc.data.chantT = 3;
    return true;
  },
  update(sc, dt) {
    sc.data.chantT -= dt;
    if (sc.data.chantT > 0) return;
    sc.data.chantT = rnd(4, 7);
    const L = sc.members[0];
    if (L && L.alive && L.scene === sc) {
      sayNear(L, 'protest', 1);
      if (G.npcs && G.npcs.emit) G.npcs.emit('music', L.pos, 10, 0.2, L);
    }
    let k = 0;
    for (const n of sc.members) {
      if (n === L || !n.alive || n.scene !== sc || n.act !== 'scene') continue;
      shot(n, 'cheer', 1.2);
      if (k++ < 2 && chance(0.4)) sayNear(n, 'protest', 1);
    }
  },
  member(sc, n, dt, think, d) {
    if (goLocal(sc, n, d.r, d.f, n.walkSpeed, think, 0.3) > 0.45) return;
    hold(n, 'idle', n.sceneRole === 'leader' ? sc.yaw + Math.PI : sc.yaw);
    if (n.sceneRole === 'marcher' && n.sceneAttach && n.upper !== 'carry') n.setUpper('carry');
  },
};

// ---- mugging in a side street ------------------------------------------------------------------------------
DEF.mugging = {
  name: '強盗',
  dur: [60, 80],
  where: 'alley',
  when: (c) => c.urban && (c.hour >= 19 || c.hour < 4 || chance(0.25)),
  weight: 0.8,
  setup(sc) {
    const m = sc.spawn('mugger', 0, 1.1, { archetype: 'gang', preset: chance(0.5) ? 'gang_a' : 'gang_b', faction: 'gang_a', weapon: chance(0.4) ? 'bat' : null, dyaw: Math.PI, name: '強盗' });
    if (!m) return false;
    m.villain = true;
    const v = sc.spawn('victim', 0, 0, { archetype: pick(['office', 'civilian', 'tourist', 'student']) });
    if (!v) return false;
    sc.data.t = 0;
    sc.data.helpT = 0;
    if (G.ui && G.ui.marker && G.ui.marker.add) {
      try {
        sc.data.marker = G.ui.marker.add({ id: 'scene_mug_' + sc.id, entity: v, icon: 'warning', label: '助けて!', color: '#FF3D71', maxDist: 60 });
      } catch (_) {
        sc.data.marker = null;
      }
    }
    return true;
  },
  update(sc, dt) {
    sc.data.t += dt;
    const m = sc.members[0];
    const v = sc.members[1];
    if (!m || !v) return;
    // the mugger was stopped (fled, beaten, killed) while the victim is fine → saved!
    const mOut = !m.alive || (m.scene !== sc && m.act !== 'fight') || m.act === 'flee' || m.act === 'cower' || m.act === 'handsUp' || m.state === 'ragdoll';
    if (mOut && v.alive && !sc.data.over) {
      sc.data.over = true;
      sc.data.saved = true;
      v.say('mugSaved', { force: true });
      shot(v, 'wave', 1.2);
      spawnCash(G.player ? G.player.pos : v.pos, 500 + ((Math.random() * 15) | 0) * 100);
      reputationAdd({ x: sc.x, z: sc.z }, 0.15, 'hero:mugging');
      notify('強盗を撃退した!(この地区での評判アップ)', 'heart', 'good');
      if (G.stats && G.stats.inc) G.stats.inc('muggingsStopped', 1);
      G.events.emit('npc:heroic', { kind: 'mugging', pos: v.pos, npc: v });
      sc.disperse('done');
      return;
    }
    // too late: the mugger takes the wallet and runs
    if (sc.data.t > 45 && !sc.data.over && m.alive && m.scene === sc && m.act !== 'fight') {
      sc.data.over = true;
      m.say('ちょろいもんだ', { force: true });
      v.say('mugLost', { force: true });
      sc.disperse('done');
      m.flee(v.pos, 10);
      return;
    }
    // shout for help when the player comes close
    const P = playerNear(sc, 16);
    if (P && !sc.data.asked && v.alive) {
      sc.data.asked = true;
      v.say('た、助けてください!', { force: true, style: 'shout' });
      queueStimulus('scream', v.pos, 18, 0.4, m);
    }
  },
  member(sc, n, dt, think, d) {
    const m = sc.members[0];
    const v = sc.members[1];
    if (n.sceneRole === 'mugger') {
      hold(n, 'idle', v ? faceTo(n, v.pos.x, v.pos.z) : sc.yaw);
      if (n.upper !== 'point') n.setUpper('point');
      d.t -= dt;
      if (d.t <= 0) {
        d.t = rnd(3, 6);
        sayNear(n, 'mugger', 1);
      }
      // aimed at by the player → bolts (or fights back if brave)
      const P = G.player;
      if (P && P.aiming && P.aimTarget === n) {
        if (n.traits.aggr > 0.75) startFight(n, P, 'retaliate');
        else n.flee(P, 10);
      }
      return;
    }
    hold(n, 'handsUp', m ? faceTo(n, m.pos.x, m.pos.z) : sc.yaw + Math.PI);
    d.t -= dt;
    if (d.t <= 0) {
      d.t = rnd(3, 6);
      sayNear(n, 'mugVictim', 1);
    }
  },
  onLeave(sc, n, next) {
    // the victim cowering / fleeing is part of the scene; the mugger bolting, fighting or going
    // down is the rescue, which update() scores — never break the scene up for either
    if (n.sceneRole === 'victim') return next !== 'ragdoll';
    return true;
  },
  onDisperse(sc) {
    if (sc.data.marker && G.ui && G.ui.marker && G.ui.marker.remove) {
      try {
        G.ui.marker.remove(sc.data.marker);
      } catch (_) {
        /* gone */
      }
    }
    sc.data.marker = null;
    for (const n of sc.members) if (n.upper === 'point' || n.upper === 'handsUp') n.setUpper(null);
  },
  items(sc, n, out, player) {
    if (n.sceneRole !== 'mugger' || sc.data.over) return;
    if (!sc.data.stopDef) {
      sc.data.stopDef = {
        id: 'stopMugger',
        label: 'やめろ!',
        icon: 'hand',
        priority: 5,
        action: () => {
          const m = sc.members[0];
          if (!m || !m.alive) return;
          const P = G.player;
          const armed = P && (P.aiming || (G.player.weapon && G.player.weapon !== 'fists'));
          if (armed || m.traits.brave < 0.5) {
            m.say('ちっ、覚えてろ!', { force: true });
            m.flee(P, 10);
          } else startFight(m, P, 'じゃまするな!');
        },
      };
    }
    void player;
    out.unshift(sc.data.stopDef);
  },
};

// ---- argument that escalates ----------------------------------------------------------------------------------
DEF.argument = {
  name: '口論',
  dur: [70, 90],
  where: 'sidewalk',
  when: (c) => c.urban || c.style === 'residential',
  weight: 1,
  setup(sc) {
    const a = sc.spawn('a', 0, 0, { archetype: pick(['office', 'civilian', 'nightlife', 'worker']), traits: { aggr: 0.75 } });
    const b = sc.spawn('b', 0, 1.2, { archetype: pick(['office', 'civilian', 'student', 'worker']), traits: { aggr: 0.65 }, dyaw: Math.PI });
    if (!a || !b) return false;
    sc.data.heat = 0;
    sc.data.limit = rnd(20, 32);
    return true;
  },
  update(sc, dt) {
    const [a, b] = sc.members;
    if (!a || !b || sc.data.over) return;
    sc.data.heat += dt;
    if (sc.data.heat > sc.data.limit && a.alive && b.alive) {
      sc.data.over = true;
      a.say('もう許さねえ!', { force: true, style: 'angry' });
      sc.disperse('fight');
      startFight(a, b, false);
      startFight(b, a, false);
      a.villain = b.villain = false;
    }
  },
  member(sc, n, dt, think, d) {
    const o = sc.members[0] === n ? sc.members[1] : sc.members[0];
    hold(n, 'talk', o ? faceTo(n, o.pos.x, o.pos.z) : sc.yaw);
    d.t -= dt;
    if (d.t <= 0) {
      d.t = rnd(2.2, 4.5) * (1 - Math.min(0.5, sc.data.heat / 60));
      if (chance(0.7)) n.say('argue', { force: n.camDist2 < 30 * 30, style: sc.data.heat > 12 ? 'angry' : undefined });
      if (chance(0.3)) shot(n, 'point', 1);
    }
  },
  items(sc, n, out) {
    if (sc.data.over) return;
    if (!sc.data.calmDef) {
      sc.data.calmDef = {
        id: 'mediate',
        label: '仲裁する',
        icon: 'users',
        priority: 5,
        action: () => {
          if (sc.data.over) return;
          sc.data.over = true;
          for (const m of sc.members) if (m.alive) m.say('argueCalm', { force: true });
          reputationAdd({ x: sc.x, z: sc.z }, 0.05, 'hero:mediate');
          notify('ケンカを仲裁した', 'users', 'good');
          if (G.stats && G.stats.inc) G.stats.inc('argumentsCalmed', 1);
          sc.disperse('done');
        },
      };
    }
    out.unshift(sc.data.calmDef);
  },
};

// ---- lost tourist ------------------------------------------------------------------------------------------------
DEF.lost = {
  name: '迷子の観光客',
  dur: [50, 70],
  where: 'player',
  when: (c) => c.hour >= 8 && c.hour < 20 && c.onFoot && (c.urban || c.style === 'oldtown' || c.style === 'beach'),
  weight: 0.7,
  setup(sc) {
    const t = sc.spawn('tourist', 0, 0, { archetype: 'tourist', preset: 'tourist' });
    if (!t) return false;
    return true;
  },
  member(sc, n, dt, think, d) {
    const P = G.player;
    if (!P || !P.pos) return;
    if (d.done) {
      // walks off toward the destination
      const dist = n.navTo(d.x, d.z, n.walkSpeed, think, 2);
      n.setAnim(dist > 2 ? 'walk' : 'idle', 0.3);
      if (dist < 2.5 || n.actT > 40) sc.disperse('done');
      return;
    }
    const dist = n.navTo(P.pos.x, P.pos.z, n.walkSpeed * 1.2, think, 1.6);
    if (dist > 1.8) {
      n.setAnim('walk', 0.3);
      n.state = 'walk';
      if (sc.t > 35) sc.disperse('done');
      return;
    }
    hold(n, 'idle', faceTo(n, P.pos.x, P.pos.z));
    if (!d.asked) {
      d.asked = true;
      n.say('lost', { force: true, duration: 3.5 });
      shot(n, 'wave', 1.2);
    }
    d.t -= dt;
    if (d.t <= 0) {
      d.t = rnd(6, 9);
      if (d.asked) n.say(chance(0.5) ? 'あの…道を教えてもらえませんか?' : 'lost', { force: true });
    }
    if (sc.t > 50) {
      n.say('…他の人に聞いてみます', { force: true });
      sc.disperse('done');
    }
  },
  items(sc, n, out) {
    if (!sc.data.dirDef) {
      sc.data.dirDef = {
        id: 'showWay',
        label: '道を教える',
        icon: 'route',
        priority: 5,
        action: async () => {
          const t = sc.members[0];
          if (!t || !t.alive || t.sceneData.done) return;
          const pois = G.world && G.world.pois ? G.world.pois.filter((p) => p.name && d2(p.x, p.z, t.pos.x, t.pos.z) < 900 * 900) : [];
          pois.sort((a, b) => d2(a.x, a.z, t.pos.x, t.pos.z) - d2(b.x, b.z, t.pos.x, t.pos.z));
          const want = pois.slice(0, 12);
          const dest = want.length ? pick(want) : null;
          let ok = true;
          if (dest && G.ui && typeof G.ui.dialog === 'function') {
            const wrong = pois.length > 3 ? pick(pois.slice(3)) : null;
            const choices = [{ label: 'あっちです(' + dest.name + ')', icon: 'route' }];
            if (wrong && wrong !== dest) choices.push({ label: wrong.name + 'の方…かな?', icon: 'route' });
            choices.push({ label: 'わかりません', icon: 'close' });
            let idx = -1;
            try {
              idx = await G.ui.dialog({ title: t.name, speaker: t.name, text: dest.name + 'に行きたいんですが…', choices });
            } catch (_) {
              idx = 0;
            }
            if (idx === choices.length - 1) {
              t.say('そうですか…ありがとう', { force: true });
              sc.disperse('done');
              return;
            }
            ok = idx === 0;
          }
          if (!t.alive) return;
          t.sceneData.done = true;
          const target = dest || { x: t.pos.x + rnd(-80, 80), z: t.pos.z + rnd(-80, 80) };
          t.sceneData.x = target.x;
          t.sceneData.z = target.z;
          t.say(ok ? 'lostThanks' : 'あっちですね!(…本当かな)', { force: true });
          shot(t, 'wave', 1.2);
          if (ok) {
            reputationAdd({ x: sc.x, z: sc.z }, 0.04, 'hero:directions');
            if (G.stats && G.stats.inc) G.stats.inc('touristsHelped', 1);
          }
        },
      };
    }
    out.unshift(sc.data.dirDef);
  },
};

// ---- celebrity mobbed by fans -------------------------------------------------------------------------------
DEF.celebrity = {
  name: '有名人',
  dur: [120, 220],
  where: 'sidewalk',
  when: (c) => c.hour >= 11 && c.hour < 21 && c.rain < 0.3 && (c.style === 'downtown' || c.style === 'neon' || c.type === 'entertainment'),
  weight: 0.6,
  setup(sc) {
    const c = sc.spawn('celeb', 0, 0, { archetype: 'rich', preset: 'civilian_rich', name: '人気タレント', appearance: { outfit: { glasses: { type: 'sunglasses', color: 0x111111 }, top: { type: 'leather', color: 0x101014 } } } });
    if (!c) return false;
    sc.spawn('guard', 0.9, -0.6, { archetype: 'guard', preset: 'business_m', name: 'ボディーガード', appearance: { outfit: { glasses: { type: 'sunglasses', color: 0x111111 }, top: { type: 'suit', color: 0x0c0c0e } } } });
    const n = 4 + ((Math.random() * 3) | 0);
    for (let i = 0; i < n; i++) sc.spawn('fan', rnd(-3, 3), rnd(1.5, 4), { archetype: pick(['student', 'civilian', 'tourist']), preset: chance(0.7) ? 'student_f' : 'civilian_f' });
    sc.data.signs = 0;
    return true;
  },
  member(sc, n, dt, think, d) {
    const c = sc.members[0];
    if (n.sceneRole === 'celeb') {
      const r = n.navWander(0.8, think);
      n.setAnim(r === 'wait' ? 'idle' : 'walk', 0.3);
      d.t -= dt;
      if (d.t <= 0) {
        d.t = rnd(5, 9);
        sayNear(n, 'celeb', 0.7);
        if (chance(0.5)) shot(n, 'wave', 1.2);
      }
      return;
    }
    if (!c || !c.alive) return;
    if (n.sceneRole === 'guard') {
      const fx = Math.sin(c.yaw);
      const fz = Math.cos(c.yaw);
      const dist = n.navTo(c.pos.x + fz * 0.8 - fx * 0.5, c.pos.z - fx * 0.8 - fz * 0.5, 2, think, 0.3);
      n.setAnim(dist > 0.4 ? 'walk' : 'idle', 0.3);
      if (dist <= 0.4) n.faceYaw = c.yaw;
      return;
    }
    // fans swarm around, filming
    const a = d.r * 1.3 + G.time.game * 0.2;
    const tx = c.pos.x + Math.cos(a) * (1.4 + (d.f % 1));
    const tz = c.pos.z + Math.sin(a) * (1.4 + (d.f % 1));
    const dist = n.navTo(tx, tz, 2.2, think, 0.4);
    n.setAnim(dist > 0.5 ? 'walk' : 'idle', 0.3);
    if (dist <= 0.5) n.faceYaw = faceTo(n, c.pos.x, c.pos.z);
    if (!n.filming && chance(0.6)) n.setFilming(true);
    d.t -= dt;
    if (d.t <= 0) {
      d.t = rnd(3, 7);
      sayNear(n, 'fan', 0.6);
    }
  },
  onDisperse(sc) {
    for (const n of sc.members) if (n.alive) n.setFilming(false);
  },
  items(sc, n, out) {
    if (n.sceneRole !== 'celeb') return;
    if (!sc.data.signDef) {
      sc.data.signDef = {
        id: 'autograph',
        label: 'サインをもらう',
        icon: 'heart',
        priority: 4,
        action: () => {
          const c = sc.members[0];
          if (!c || !c.alive) return;
          if (sc.data.signs++ > 0) {
            c.say('ごめんね、一人一枚まで!', { force: true });
            return;
          }
          c.say('はい、どうぞ!応援ありがとう!', { force: true });
          shot(c, 'point', 1);
          notify('有名人のサインをもらった!', 'heart', 'good');
          if (G.stats && G.stats.inc) G.stats.inc('autographs', 1);
        },
      };
    }
    out.unshift(sc.data.signDef);
  },
};

export const SCENE_DEFS = DEF;

// ---------------------------------------------------------------------------------------------
// placement
// ---------------------------------------------------------------------------------------------

function context(x, z) {
  const W = G.world;
  const d = W && W.districtAt ? W.districtAt(x, z) : null;
  const biome = W && W.biomeAt ? W.biomeAt(x, z) : 'urban';
  const style = d ? d.style : null;
  const P = G.player;
  return {
    hour: G.time.hour,
    day: G.time.day || 0,
    rain: G.weather ? G.weather.rainIntensity || 0 : 0,
    biome,
    style,
    type: d ? d.type : null,
    district: d,
    urban: style === 'downtown' || style === 'neon' || style === 'residential' || style === 'oldtown' || style === 'port' || style === 'campus' || biome === 'urban',
    park: biome === 'park',
    onFoot: !!(P && !P.vehicle && P.state === 'foot'),
  };
}

const POI_ALIASES = { festival: 'shrine' };
function poisFor(def, x, z, forced) {
  const W = G.world;
  if (!W || !W.poisNear) return null;
  const all = W.poisNear(x, z, 150);
  const out = [];
  for (const p of all) {
    const t = POI_ALIASES[p.type] || p.type;
    if (def.pois.indexOf(t) < 0 && def.pois.indexOf(p.type) < 0) continue;
    if (spotCd.get(p.id) > G.time.game) continue;
    const dd = d2(p.x, p.z, x, z);
    if (!forced && dd < 35 * 35) continue;
    out.push(p);
  }
  return out;
}

function clearDisc(x, z, r) {
  // no road, no water, gentle ground, nothing static in a disc of r
  if (isWater(x, z) || onRoad(x, z)) return false;
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    const px = x + Math.cos(a) * r;
    const pz = z + Math.sin(a) * r;
    if (isWater(px, pz)) return false;
  }
  const y0 = groundAt(x, z);
  if (Math.abs(groundAt(x + r, z) - y0) > r * 0.35 || Math.abs(groundAt(x, z + r) - y0) > r * 0.35) return false;
  if (G.physics && G.physics.raycast) {
    T.v1.set(x, y0 + 20, z);
    const hit = G.physics.raycast(T.v1, STATIC_DOWN, 25, { groups: G.physics.GROUPS.STATIC });
    if (hit && hit.point.y > y0 + 0.4) return false;
  }
  return true;
}

/** find a placement for a scene of `def` near (px, pz) → {x, z, yaw, poi} | null */
function place(def, px, pz, ctx, forced) {
  const P = G.player;
  const minR = forced ? 6 : 45;
  const maxR = forced ? 30 : 110;
  const W = G.world;
  switch (def.where) {
    case 'poi': {
      const list = poisFor(def, px, pz, forced);
      if (!list || !list.length) return null;
      const poi = pick(list);
      const fy = Number.isFinite(poi.yaw) ? poi.yaw : 0;
      for (let k = 0; k < 6; k++) {
        const d = 7 + k * 2;
        const a = fy + (k % 2 ? 0.5 : -0.5) * (k >> 1);
        const x = poi.x + Math.sin(a) * d;
        const z = poi.z + Math.cos(a) * d;
        if (clearDisc(x, z, 2.5)) return { x, z, yaw: Math.atan2(poi.x - x, poi.z - z) + Math.PI, poi };
      }
      return null;
    }
    case 'sidewalk':
    case 'alley': {
      if (!G.roads || !G.roads.randomSidewalkNear) return null;
      for (let k = 0; k < 8; k++) {
        const s = G.roads.randomSidewalkNear(px, pz, minR, maxR, Math);
        if (!s) continue;
        // face away from the road (back to the buildings) → listeners stand on the sidewalk
        let nx = -(s.dz || 0);
        let nz = s.dx || 1;
        if (onRoad(s.x + nx * 2.5, s.z + nz * 2.5)) {
          nx = -nx;
          nz = -nz;
        }
        const yaw = Math.atan2(-nx, -nz);
        if (def.where === 'alley' && W && W.districtAt) {
          const d = W.districtAt(s.x, s.z);
          if (d && d.density !== undefined && d.density < 0.3) continue;
        }
        if (!forced && camVisible(s.x, s.y || groundAt(s.x, s.z), s.z) && d2(s.x, s.z, px, pz) < 80 * 80) continue;
        return { x: s.x + nx * 0.4, z: s.z + nz * 0.4, yaw };
      }
      return null;
    }
    case 'player': {
      // spawns out of view behind the player, walks up
      if (!P || !P.pos || !G.roads || !G.roads.randomSidewalkNear) return null;
      for (let k = 0; k < 8; k++) {
        const s = G.roads.randomSidewalkNear(px, pz, forced ? 8 : 22, forced ? 16 : 40, Math);
        if (!s) continue;
        if (!forced && camVisible(s.x, s.y || groundAt(s.x, s.z), s.z)) continue;
        return { x: s.x, z: s.z, yaw: Math.atan2(px - s.x, pz - s.z) };
      }
      return null;
    }
    case 'beach':
    case 'park':
    case 'plaza': {
      const surfaceOk = (x, z) => {
        if (def.where === 'beach') return G.world && G.world.surfaceAt ? G.world.surfaceAt(x, z) === 'sand' : ctx.biome === 'beach';
        if (def.where === 'park') return !W || !W.biomeAt || W.biomeAt(x, z) === 'park' || ctx.style === 'residential' || ctx.style === 'campus';
        return true;
      };
      for (let k = 0; k < 14; k++) {
        const a = Math.random() * Math.PI * 2;
        const d = rnd(minR, maxR);
        const x = px + Math.sin(a) * d;
        const z = pz + Math.cos(a) * d;
        if (!surfaceOk(x, z)) continue;
        if (W && W.lotAt) {
          const lot = W.lotAt(x, z);
          if (lot && lot.zone !== 'park' && lot.zone !== 'plaza' && lot.zone !== 'parking') continue;
        }
        if (!clearDisc(x, z, def.where === 'beach' ? 7 : 5)) continue;
        if (!forced && camVisible(x, groundAt(x, z), z) && d2(x, z, px, pz) < 70 * 70) continue;
        let yaw = Math.random() * Math.PI * 2;
        if (def.where === 'beach' && W && W.isWater) {
          // net parallel to the shore: face the sea
          for (let j = 0; j < 8; j++) {
            const b = (j / 8) * Math.PI * 2;
            if (W.isWater(x + Math.sin(b) * 40, z + Math.cos(b) * 40)) {
              yaw = b + Math.PI / 2;
              break;
            }
          }
        }
        return { x, z, yaw };
      }
      return null;
    }
    case 'shore': {
      // a dry point with water 3 m in front
      const pois = W && W.poisNear ? W.poisNear(px, pz, 160) : [];
      const seeds = [];
      for (const p of pois) if (p.type === 'pier' || p.type === 'marina' || p.type === 'boat_dock' || p.type === 'harbor' || p.type === 'port') seeds.push(p);
      for (let k = 0; k < 12; k++) {
        const base = seeds.length && k < 6 ? pick(seeds) : { x: px, z: pz };
        const a = Math.random() * Math.PI * 2;
        const d = seeds.length && k < 6 ? rnd(2, 20) : rnd(forced ? 0 : minR * 0.5, maxR * 0.6);
        const x0 = base.x + Math.sin(a) * d;
        const z0 = base.z + Math.cos(a) * d;
        if (isWater(x0, z0)) continue;
        // march out in 8 directions to the waterline, then step back onto the bank
        const j0 = (Math.random() * 8) | 0;
        for (let jj = 0; jj < 8; jj++) {
          const b = (((j0 + jj) % 8) / 8) * Math.PI * 2;
          const fx = Math.sin(b);
          const fz = Math.cos(b);
          let t = -1;
          for (let s = 1; s <= 40; s += 1) {
            if (isWater(x0 + fx * s, z0 + fz * s)) {
              t = s;
              break;
            }
          }
          if (t < 0 || !isWater(x0 + fx * (t + 6), z0 + fz * (t + 6))) continue;
          const x = x0 + fx * Math.max(0, t - 1.6);
          const z = z0 + fz * Math.max(0, t - 1.6);
          if (isWater(x, z) || onRoad(x, z)) continue;
          if (!forced && camVisible(x, groundAt(x, z), z) && d2(x, z, px, pz) < 60 * 60) break;
          return { x, z, yaw: b };
        }
      }
      return null;
    }
    default:
      return null;
  }
}

/** start(kind, {x, z, yaw, poi, forced, near, event}) → Scene | null (event: crowd vanishes after it ends) */
export function startScene(kind, o) {
  const def = DEF[kind];
  if (!def || !G.npcs) return null;
  const P = G.player;
  const opt = o || {};
  let spot = null;
  if (Number.isFinite(opt.x) && Number.isFinite(opt.z)) spot = { x: opt.x, z: opt.z, yaw: Number.isFinite(opt.yaw) ? opt.yaw : 0, poi: opt.poi || null };
  else if (P && P.pos) spot = place(def, P.pos.x, P.pos.z, context(P.pos.x, P.pos.z), !!opt.forced || opt.near);
  if (!spot) return null;
  const sc = new Scene(kind, def, spot.x, spot.z, spot.yaw, { poi: spot.poi, forced: opt.forced, event: opt.event });
  let ok = false;
  try {
    ok = def.setup(sc) !== false;
  } catch (err) {
    if (G.debug && G.debug.reportError) G.debug.reportError(err, 'npcs', 'sceneSetup:' + kind);
    ok = false;
  }
  if (!ok) {
    sc.dispose();
    return null;
  }
  scenes.push(sc);
  if (spot.poi) spotCd.set(spot.poi.id, G.time.game + 600);
  cooldown.set(kind, G.time.game + (def.cooldown || 150));
  G.events.emit('npc:sceneStart', { scene: sc });
  return sc;
}

function pickKind(ctx) {
  const w = {};
  let tot = 0;
  const now = G.time.game;
  for (const k in DEF) {
    const def = DEF[k];
    if (cooldown.get(k) > now) continue;
    let ok = false;
    try {
      ok = def.when(ctx);
    } catch (_) {
      ok = false;
    }
    if (!ok) continue;
    if (scenes.some((s) => s.kind === k && s.active)) continue;
    w[k] = def.weight || 1;
    tot += w[k];
  }
  if (tot <= 0) return null;
  let r = Math.random() * tot;
  for (const k in w) if ((r -= w[k]) <= 0) return k;
  return null;
}

// ---------------------------------------------------------------------------------------------
// driver (called from npc.js)
// ---------------------------------------------------------------------------------------------

export const sceneState = { enabled: true, max: 2 };

export function scenesTick(dt) {
  const P = G.player;
  for (let i = scenes.length - 1; i >= 0; i--) {
    const sc = scenes[i];
    sc.t += dt;
    if (sc.active) {
      try {
        if (sc.def.update) sc.def.update(sc, dt);
      } catch (err) {
        if (G.debug && G.debug.reportError) G.debug.reportError(err, 'npcs', 'sceneUpdate:' + sc.kind);
        sc.disperse('error');
      }
      if (sc.active && sc.alive() === 0) sc.disperse('empty');
    }
    const far = !P || !P.pos || d2(P.pos.x, P.pos.z, sc.x, sc.z) > 170 * 170;
    const timeUp = sc.t > sc.dur && !camVisible(sc.x, sc.y, sc.z);
    const goneT = !sc.active && G.time.game - (sc.releaseT || 0) > 25 && !camVisible(sc.x, sc.y, sc.z);
    if (far || timeUp || goneT) {
      sc.dispose();
      scenes.splice(i, 1);
    }
  }
  checkT -= dt;
  if (checkT > 0 || !sceneState.enabled || !S.ambient || !P || !P.pos) return;
  checkT = rnd(4, 7);
  const lowQ = G.quality && G.quality.level === 'low';
  let active = 0;
  for (const sc of scenes) if (sc.active) active++;
  if (active >= (lowQ ? 1 : sceneState.max)) return;
  if (S.heat > 0.4) return; // nobody stages a show right after violence
  const ctx = context(P.pos.x, P.pos.z);
  const kind = pickKind(ctx);
  if (kind) startScene(kind, {});
}

export function scenesClear() {
  for (const sc of scenes) sc.dispose();
  scenes.length = 0;
  cooldown.clear();
  spotCd.clear();
}

export function scenesList() {
  return scenes;
}

export function scenesStats() {
  const byKind = {};
  for (const sc of scenes) byKind[sc.kind] = (byKind[sc.kind] || 0) + (sc.active ? 1 : 0);
  return { scenes: scenes.length, active: scenes.filter((s) => s.active).length, byKind };
}
