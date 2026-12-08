// MUGEN CITY — sandbox chaos effects (module `sandbox`). Each effect is spectacular but bounded:
// a capped number of entities / bodies, a fixed duration, and a stop() that removes everything
// it created. Effects run through `chaos.start(id, opts)`; `chaos.active` lists running ones.
//
//   meteor        one big meteor at the crosshair point
//   meteors       a shower of 10 meteors around the crosshair (8 s)
//   vehicleRain   14 vehicles fall from the sky around the player (despawned after 35 s)
//   ufo           3 UFOs hover over the player: tractor beams + death rays (50 s)
//   zombies       nearby people turn into shambling attackers, bites spread it (≤ 16, 75 s)
//   kaiju         a 20 m giant stomps toward the player (3000 hp, 90 s)
//   quake         earthquake: shake, impulses, falling street furniture, alarms (14 s)
//   chain         every vehicle / explosive barrel within 140 m blows up in sequence (≤ 18)
//   antigrav      anti-gravity bubble at the crosshair: bodies, cars and people float (16 s)

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _imp = { x: 0, y: 0, z: 0 };
const _near = [];
const UP = new THREE.Vector3(0, 1, 0);
const DOWN = { x: 0, y: -1, z: 0 };
const castOpts = { groups: 0, excludeBody: null };

function rnd(a, b) {
  return a + Math.random() * (b - a);
}
function ground(x, z) {
  return G.world ? G.world.groundAt(x, z) : 0;
}
function notify(text, icon, type) {
  if (G.ui && G.ui.notify) G.ui.notify(text, { icon, type: type || 'info', duration: 3 });
}

/** aimPoint(out, maxDist) → point under the screen-centre ray (or ahead of the player on the ground) */
export function aimPoint(out, maxDist) {
  const cam = G.camera;
  const pl = G.player;
  out.set(pl ? pl.pos.x : 0, 0, pl ? pl.pos.z : 0);
  if (!cam || !G.physics || !G.physics.world) return out;
  cam.updateMatrixWorld();
  _v.setFromMatrixPosition(cam.matrixWorld);
  _v2.set(0, 0.08, 0.5).unproject(cam).sub(_v).normalize();
  castOpts.groups = G.physics.GROUPS.TERRAIN | G.physics.GROUPS.STATIC | G.physics.GROUPS.VEHICLE;
  castOpts.excludeBody = pl && pl.body ? pl.body : null;
  const hit = G.physics.raycast(_v, _v2, maxDist || 400, castOpts);
  if (hit) return out.copy(hit.point);
  const l = Math.hypot(_v2.x, _v2.z) || 1;
  out.x += (_v2.x / l) * 40;
  out.z += (_v2.z / l) * 40;
  out.y = ground(out.x, out.z);
  return out;
}

// ---- shared visuals --------------------------------------------------------------------------------

let meteorGeo = null;
let meteorMat = null;
function meteorMesh() {
  if (!meteorGeo) {
    meteorGeo = new THREE.IcosahedronGeometry(1.7, 2);
    const p = meteorGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(p, i);
      const n = 1 + 0.22 * Math.sin(_v.x * 3.1 + _v.y * 1.7) * Math.cos(_v.z * 2.3 - _v.x);
      _v.multiplyScalar(n);
      p.setXYZ(i, _v.x, _v.y, _v.z);
    }
    meteorGeo.computeVertexNormals();
    meteorMat = new THREE.MeshStandardMaterial({ color: 0x3a2a22, roughness: 0.9, emissive: 0xff5a1f, emissiveIntensity: 3.2 });
  }
  const m = new THREE.Mesh(meteorGeo, meteorMat);
  m.castShadow = false;
  return m;
}

let bubbleMat = null;
function bubbleMaterial() {
  if (bubbleMat) return bubbleMat;
  bubbleMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uAlpha: { value: 1 } },
    vertexShader: 'varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vec4 wp = modelMatrix * vec4(position,1.0); vP = position; vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - wp.xyz); gl_Position = projectionMatrix * viewMatrix * wp; }',
    fragmentShader: 'uniform float uTime; uniform float uAlpha; varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ float f = pow(1.0 - abs(dot(normalize(vN), vV)), 2.6); float bands = 0.5 + 0.5 * sin(vP.y * 1.4 - uTime * 2.5 + sin(vP.x * 0.7 + uTime) * 1.5); vec3 c = mix(vec3(0.18,0.88,0.9), vec3(0.6,0.4,1.0), bands) * (0.35 + 2.4 * f); gl_FragColor = vec4(c, (0.06 + 0.7 * f) * uAlpha); }',
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  return bubbleMat;
}

// ---- effects ---------------------------------------------------------------------------------------

function launchMeteor(st, target, size) {
  const m = meteorMesh();
  m.scale.setScalar(size);
  const ang = rnd(0, Math.PI * 2);
  const from = new THREE.Vector3(target.x + Math.cos(ang) * 150, target.y + 260, target.z + Math.sin(ang) * 150);
  m.position.copy(from);
  if (G.scene) G.scene.add(m);
  const rec = { mesh: m, from, to: target.clone(), t: 0, dur: rnd(1.5, 2.1), size, trail: null, fire: null };
  try {
    if (G.fx && G.fx.trail) rec.trail = G.fx.trail({ object: m, style: 'rocket', width: 2.4 * size, life: 1.4 });
    if (G.particles) rec.fire = G.particles.emitter('fire', { follow: m, rate: 60, scale: 2.6 * size });
  } catch (err) {
    reportError(err, 'sandbox', 'meteor.fx');
  }
  if (G.audio) G.audio.play('whoosh', { pos: target, volume: 1, pitch: 0.4 });
  st.meteors.push(rec);
}

function tickMeteors(st, dt) {
  for (let i = st.meteors.length - 1; i >= 0; i--) {
    const r = st.meteors[i];
    r.t += dt;
    const k = Math.min(1, r.t / r.dur);
    r.mesh.position.lerpVectors(r.from, r.to, k * k);
    r.mesh.rotation.x += dt * 3;
    r.mesh.rotation.y += dt * 2;
    if (k >= 1) {
      impactMeteor(r);
      st.meteors.splice(i, 1);
    }
  }
}

function impactMeteor(r) {
  const pos = r.to;
  if (r.mesh.parent) r.mesh.parent.remove(r.mesh);
  if (r.trail && r.trail.stop) r.trail.stop();
  if (r.fire && r.fire.stop) r.fire.stop();
  const s = r.size;
  if (G.combat && G.combat.explode) G.combat.explode(pos, { radius: 15 * s, damage: 420 * s, force: 20000 * s, fire: true, size: 3 * s, instigator: G.player || null });
  else if (G.fx) G.fx.explosion(pos, 3 * s);
  if (G.decals) G.decals.add('scorch', pos, UP, 12 * s);
  if (G.destruction && G.destruction.spawnDebris) G.destruction.spawnDebris(pos, 'concrete', 14, 9000 * s, { spread: 1.2 });
  if (G.particles) G.particles.emit('dirt', pos, { count: 40, scale: 3 * s });
  if (G.fx && G.fx.shake) G.fx.shake(1.1 * s, pos);
}

function disposeMeteors(st) {
  for (const r of st.meteors) {
    if (r.mesh.parent) r.mesh.parent.remove(r.mesh);
    if (r.trail && r.trail.stop) r.trail.stop();
    if (r.fire && r.fire.stop) r.fire.stop();
  }
  st.meteors.length = 0;
}

const EFFECTS = {
  meteor: {
    name: '隕石落下',
    sub: '照準の位置に巨大隕石',
    icon: 'meteor',
    start(st, o) {
      st.meteors = [];
      const target = o && o.pos ? new THREE.Vector3(o.pos.x, Number.isFinite(o.pos.y) ? o.pos.y : ground(o.pos.x, o.pos.z), o.pos.z) : aimPoint(new THREE.Vector3(), 500);
      launchMeteor(st, target, 1.25);
      st.dur = 4;
    },
    tick(st, dt) {
      tickMeteors(st, dt);
      return st.meteors.length > 0 || st.t < 0.2;
    },
    stop: disposeMeteors,
  },

  meteors: {
    name: '流星群',
    sub: '照準の周りに10個の隕石',
    icon: 'meteor',
    start(st, o) {
      st.meteors = [];
      st.center = o && o.pos ? new THREE.Vector3(o.pos.x, 0, o.pos.z) : aimPoint(new THREE.Vector3(), 500);
      st.left = 10;
      st.next = 0;
      st.dur = 14;
      if (G.news && G.news.post) G.news.post('無限島上空に流星群、各地で落下を確認', 'event');
    },
    tick(st, dt) {
      st.next -= dt;
      if (st.left > 0 && st.next <= 0) {
        st.left--;
        st.next = rnd(0.4, 1.0);
        const a = rnd(0, Math.PI * 2);
        const d = rnd(6, 60);
        const x = st.center.x + Math.cos(a) * d;
        const z = st.center.z + Math.sin(a) * d;
        launchMeteor(st, new THREE.Vector3(x, ground(x, z), z), rnd(0.55, 1.0));
      }
      tickMeteors(st, dt);
      return st.left > 0 || st.meteors.length > 0;
    },
    stop: disposeMeteors,
  },

  vehicleRain: {
    name: '車の雨',
    sub: '空から14台の車が降ってくる',
    icon: 'car',
    start(st) {
      st.list = [];
      st.left = 14;
      st.next = 0;
      st.dur = 35;
      const pool = (G.vehicles && G.vehicles.ids) || [];
      st.pool = pool.filter((id) => {
        const d = G.vehicles.defs && G.vehicles.defs[id];
        return d && (d.class === 'car' || d.class === 'truck' || d.class === 'bike') && d.mass < 9000 && id !== 'forklift';
      });
    },
    tick(st, dt) {
      st.next -= dt;
      const pl = G.player;
      if (st.left > 0 && st.next <= 0 && pl && G.vehicles && st.pool.length) {
        st.left--;
        st.next = 0.34;
        const a = rnd(0, Math.PI * 2);
        const d = rnd(8, 36);
        const x = pl.pos.x + Math.cos(a) * d;
        const z = pl.pos.z + Math.sin(a) * d;
        const id = st.pool[(Math.random() * st.pool.length) | 0];
        try {
          const v = G.vehicles.spawn(id, { pos: { x, y: ground(x, z) + rnd(38, 62), z }, yaw: rnd(-Math.PI, Math.PI) });
          if (v) {
            st.list.push(v);
            if (v.body) {
              _imp.x = rnd(-3, 3);
              _imp.y = -10;
              _imp.z = rnd(-3, 3);
              v.body.setLinvel(_imp, true);
              _imp.x = rnd(-1.5, 1.5);
              _imp.y = rnd(-1, 1);
              _imp.z = rnd(-1.5, 1.5);
              v.body.setAngvel(_imp, true);
            }
          }
        } catch (err) {
          reportError(err, 'sandbox', 'vehicleRain');
        }
      }
      return true;
    },
    stop(st) {
      for (const v of st.list) {
        if (!v || !G.vehicles || G.vehicles.list.indexOf(v) < 0) continue;
        if (G.player && G.player.vehicle === v) continue;
        if (G.particles) G.particles.emit('smoke', v.pos, { count: 6, scale: 2 });
        G.vehicles.despawn(v);
      }
      st.list.length = 0;
    },
  },

  ufo: {
    name: 'UFO襲来',
    sub: '3機のUFOがビームで街をさらう',
    icon: 'ufo',
    start(st) {
      st.list = [];
      st.dur = 50;
      st.retarget = 0;
      const pl = G.player;
      if (!pl || !G.vehicles) return;
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + rnd(-0.3, 0.3);
        const x = pl.pos.x + Math.cos(a) * 70;
        const z = pl.pos.z + Math.sin(a) * 70;
        try {
          const v = G.vehicles.spawn('ufo', { pos: { x, y: ground(x, z) + 55, z }, yaw: a + Math.PI, persistent: true });
          if (!v) continue;
          v.sbxInvader = true;
          st.list.push({ v, beam: i !== 1, ray: 0, target: null, phase: rnd(0, 6) });
        } catch (err) {
          reportError(err, 'sandbox', 'ufo.spawn');
        }
      }
      if (G.news && G.news.post) G.news.post('未確認飛行物体の編隊が市街地に飛来、住民がさらわれる被害', 'event');
      if (G.audio) G.audio.play('alarm', { volume: 0.5 });
    },
    tick(st, dt) {
      const pl = G.player;
      st.retarget -= dt;
      const re = st.retarget <= 0;
      if (re) st.retarget = 3.5;
      const leaving = st.t > st.dur - 6;
      for (const u of st.list) {
        const v = u.v;
        if (!v || v.wrecked || !v.alive) continue;
        const ap = v.autopilot;
        try {
          if (re && pl && ap) {
            if (leaving) ap.flyTo({ x: v.pos.x + 40, z: v.pos.z }, 320, 60);
            else {
              u.phase += 1.3;
              const r = 22 + 14 * Math.sin(u.phase);
              ap.hoverAt({ x: pl.pos.x + Math.cos(u.phase) * r, z: pl.pos.z + Math.sin(u.phase) * r }, 26 + 6 * Math.sin(u.phase * 0.7));
            }
          }
          const beam = v.controller && v.controller.beam;
          if (beam && re) {
            if (u.beam && !leaving && Math.random() < 0.7) beam.engage && beam.engage();
            else if (beam.release) beam.release();
          }
          // death ray bursts at things near the player
          u.ray -= dt;
          if (re && !leaving && Math.random() < 0.6) {
            u.target = null;
            if (G.entities) {
              G.entities.query(pl.pos, 45, (e) => (e.type === 'vehicle' || e.type === 'npc') && e.alive !== false && e !== v && !e.sbxInvader, _near);
              if (_near.length) u.target = _near[(Math.random() * _near.length) | 0];
            }
            // the player is a rare target (one ship at a time, short bursts) so the show lasts
            if (!u.target && Math.random() < 0.12 && !st.list.some((o) => o !== u && o.target === pl)) u.target = pl;
            u.ray = u.target === pl ? 0.7 : 1.6;
          }
          if (u.ray > 0 && u.target && v.weapons && v.weapons[0]) {
            if (v.weaponSet && v.weaponSet.setAimTarget) v.weaponSet.setAimTarget(u.target);
            v.weapons[0].fire(u.target);
          } else if (v.weapons && v.weapons[0] && v.weapons[0].stop && u.ray <= 0 && u.ray > -dt * 1.5) v.weapons[0].stop();
        } catch (err) {
          reportError(err, 'sandbox', 'ufo.tick');
        }
      }
      return st.list.length > 0;
    },
    stop(st) {
      for (const u of st.list) {
        const v = u.v;
        if (!v || !G.vehicles || G.vehicles.list.indexOf(v) < 0) continue;
        try {
          if (v.controller && v.controller.beam && v.controller.beam.release) v.controller.beam.release();
          if (v.weaponSet && v.weaponSet.stopAll) v.weaponSet.stopAll();
        } catch (_) {
          /* ignore */
        }
        if (G.player && G.player.vehicle === v) continue; // the player stole one: keep it
        if (G.particles) G.particles.emit('electric', v.pos, { count: 20, scale: 3 });
        G.vehicles.despawn(v);
      }
      st.list.length = 0;
    },
  },

  zombies: {
    name: 'ゾンビ発生',
    sub: '人々がゾンビ化し、噛まれると感染',
    icon: 'zombie',
    start(st) {
      st.list = [];
      st.spawned = [];
      st.pending = [];
      st.dur = 75;
      st.spawnT = 0;
      st.think = 0;
      const pl = G.player;
      if (!pl || !G.npcs) return;
      const near = G.npcs.query ? G.npcs.query(pl.pos, 70, [], (n) => n.alive && !n.vehicle && !n.hired) : [];
      for (let i = 0; i < near.length && st.list.length < 10; i++) zombify(st, near[i]);
      if (G.news && G.news.post) G.news.post('謎の感染症が拡大中、外出を控えるよう呼びかけ', 'event');
      if (G.audio) G.audio.play('scream_f', { pos: pl.pos, volume: 0.8 });
    },
    tick(st, dt) {
      const pl = G.player;
      if (!pl || !G.npcs) return false;
      // top up with fresh shamblers from the edges
      st.spawnT -= dt;
      if (st.spawnT <= 0 && st.list.length < 14 && st.t < st.dur - 10) {
        st.spawnT = 1.6;
        const a = rnd(0, Math.PI * 2);
        const d = rnd(22, 42);
        const x = pl.pos.x + Math.cos(a) * d;
        const z = pl.pos.z + Math.sin(a) * d;
        if (!(G.world && G.world.isWater(x, z))) {
          const presets = ['civilian_m', 'civilian_f', 'business_m', 'student_f', 'worker', 'tourist', 'night', 'clerk'];
          try {
            const n = G.npcs.spawn({ pos: { x, y: NaN, z }, yaw: Math.atan2(pl.pos.x - x, pl.pos.z - z), preset: presets[(Math.random() * presets.length) | 0], behavior: 'scripted', persistent: true, appearance: { skin: 0x8da27c } });
            if (n) {
              st.spawned.push(n);
              zombify(st, n, true);
            }
          } catch (err) {
            reportError(err, 'sandbox', 'zombie.spawn');
          }
        }
      }
      for (let i = st.pending.length - 1; i >= 0; i--) {
        const q = st.pending[i];
        q.t -= dt;
        if (q.t > 0) continue;
        st.pending.splice(i, 1);
        if (!q.n.alive && q.n.revive) q.n.revive(60);
        if (q.n.alive && st.list.length < 16) zombify(st, q.n, false);
      }
      st.think -= dt;
      const think = st.think <= 0;
      if (think) st.think = 0.45;
      for (let i = st.list.length - 1; i >= 0; i--) {
        const z = st.list[i];
        const n = z.n;
        if (!n || G.npcs.list.indexOf(n) < 0) {
          st.list.splice(i, 1);
          continue;
        }
        if (!n.alive) continue;
        z.cool -= dt;
        if (!think) continue;
        // target: the player when close, else the nearest living non-zombie
        let tgt = null;
        const dp = n.pos.distanceTo(pl.pos);
        if (dp < 45 && pl.alive !== false) tgt = pl;
        else if (G.npcs.nearest) tgt = G.npcs.nearest(n.pos, 28, (o) => o !== n && o.alive && !o.sbxZombie && !o.vehicle);
        if (!tgt) continue;
        const d = n.pos.distanceTo(tgt.pos);
        if (d < 1.7) {
          if (z.cool <= 0) {
            z.cool = 1.3;
            if (n.lookAt) n.lookAt(tgt, 1);
            if (n.character && n.character.playOneShot) n.character.playOneShot('punch', { duration: 0.6 });
            if (G.combat && G.combat.melee) G.combat.melee(n, { range: 1.9, arc: 1.8, damage: tgt === pl ? 9 : 22, impulse: 120 });
            if (tgt !== pl && tgt.health !== undefined && tgt.health < 35 && st.list.length < 16) {
              // bitten: turns a moment later
              if (st.pending.length < 8) st.pending.push({ n: tgt, t: 2.4 });
            }
          }
        } else if (n.goTo) {
          n.goTo(tgt.pos, { run: false, stopDist: 1.1 });
          if (Math.random() < 0.06 && G.audio) G.audio.play(Math.random() < 0.5 ? 'voice_m_pain' : 'voice_f_pain', { pos: n.pos, pitch: 0.5, volume: 0.7 });
        }
      }
      return true;
    },
    stop(st) {
      st.pending.length = 0;
      for (const z of st.list) {
        const n = z.n;
        if (!n || !G.npcs || G.npcs.list.indexOf(n) < 0) continue;
        if (G.particles) G.particles.emit('smoke', n.pos, { count: 5, scale: 1.2, color: 0x7f9a6a });
        G.npcs.despawn(n);
      }
      for (const n of st.spawned) if (G.npcs && G.npcs.list.indexOf(n) >= 0) G.npcs.despawn(n);
      st.list.length = 0;
      st.spawned.length = 0;
    },
  },

  kaiju: {
    name: '巨人出現',
    sub: '20mの巨人が街を踏み荒らす',
    icon: 'kaiju',
    start(st) {
      st.dur = 90;
      const pl = G.player;
      if (!pl || !G.characters || !G.characters.create) return;
      const a = rnd(0, Math.PI * 2);
      const x = pl.pos.x + Math.cos(a) * 75;
      const z = pl.pos.z + Math.sin(a) * 75;
      st.k = makeKaiju(x, z);
      if (G.news && G.news.post) G.news.post('身長20mの巨人が出現、市街地を移動中', 'event');
    },
    tick(st, dt) {
      if (!st.k) return false;
      return tickKaiju(st.k, dt, st.t > st.dur - 8);
    },
    stop(st) {
      if (st.k) disposeKaiju(st.k);
      st.k = null;
    },
  },

  quake: {
    name: '大地震',
    sub: '14秒間の激しい揺れ',
    icon: 'quake',
    start(st) {
      st.dur = 14;
      st.pulse = 0;
      st.shake = 0;
      if (G.audio) G.audio.play('explosion_big', { volume: 0.5, pitch: 0.25 });
      if (G.news && G.news.post) G.news.post('無限島で強い地震、震度6強を観測', 'event');
    },
    tick(st, dt) {
      const pl = G.player;
      if (!pl) return false;
      const k = Math.sin(Math.min(1, st.t / st.dur) * Math.PI);
      st.shake -= dt;
      if (st.shake <= 0) {
        st.shake = 0.12;
        if (G.fx && G.fx.shake) G.fx.shake(0.22 * k + 0.04);
      }
      st.pulse -= dt;
      if (st.pulse <= 0) {
        st.pulse = rnd(0.35, 0.7);
        const gy = ground(pl.pos.x, pl.pos.z);
        _v.set(pl.pos.x + rnd(-20, 20), gy - 5, pl.pos.z + rnd(-20, 20));
        if (G.physics && G.physics.applyExplosion) G.physics.applyExplosion(_v, 55, 900 * k);
        const x = pl.pos.x + rnd(-35, 35);
        const z = pl.pos.z + rnd(-35, 35);
        _v.set(x, ground(x, z), z);
        if (G.particles) G.particles.emit('dust', _v, { count: 14, scale: 3 * k + 0.5 });
        if (Math.random() < 0.45 * k && G.props && G.props.breakAll) G.props.breakAll(_v, 3, { type: 'crush', instigator: null });
        if (Math.random() < 0.3 * k && G.decals) G.decals.add('crack', _v, UP, rnd(2, 5));
        if (G.audio && Math.random() < 0.5) G.audio.play(Math.random() < 0.5 ? 'explosion_big' : 'thunder', { pos: _v, volume: 0.35 * k + 0.1, pitch: 0.3 });
        // people: scream, cower, some fall over
        if (G.npcs && G.npcs.query) {
          const near = G.npcs.query(pl.pos, 50, _near, (n) => n.alive && !n.vehicle);
          for (let i = 0; i < near.length; i++) {
            const n = near[i];
            if (Math.random() < 0.25 * k && n.ragdoll) n.ragdoll({ impulse: { x: rnd(-60, 60), y: 30, z: rnd(-60, 60) }, duration: 1.4 });
            else if (Math.random() < 0.3 && n.cower) n.cower(3);
          }
        }
        if (G.vehicles && G.vehicles.inRadius && Math.random() < 0.4) {
          G.vehicles.inRadius(pl.pos, 60, _near);
          for (let i = 0; i < _near.length; i++) if (!_near[i].driver && _near[i].alarm && _near[i].triggerAlarm && Math.random() < 0.3) _near[i].triggerAlarm(null);
        }
        if (G.events) G.events.emit('stimulus', { kind: 'explosion', pos: pl.pos, radius: 80, intensity: 0.4 * k, source: null });
      }
      return true;
    },
    stop() {},
  },

  chain: {
    name: '連鎖大爆発',
    sub: '周囲の車と爆発物がすべて爆発',
    icon: 'chain',
    start(st) {
      st.queue = [];
      st.next = 0.3;
      st.dur = 20;
      const pl = G.player;
      if (!pl) return;
      if (G.vehicles && G.vehicles.inRadius) {
        const vs = G.vehicles.inRadius(pl.pos, 140, []);
        for (const v of vs) if (v !== pl.vehicle && !v.wrecked && v.alive !== false) st.queue.push(v);
      }
      if (G.props && G.props.query) {
        for (const k of ['explosive_barrel', 'gas_canister']) {
          const ps = G.props.query(pl.pos, 100, k) || [];
          for (const p of ps) if (!p.broken) st.queue.push(p);
        }
      }
      st.queue.sort((a, b) => a.pos.distanceToSquared(pl.pos) - b.pos.distanceToSquared(pl.pos));
      // nearest first but never right on top of the player
      st.queue = st.queue.filter((e) => e.pos.distanceTo(pl.pos) > 7).slice(0, 18);
      if (!st.queue.length) notify('近くに爆発できるものがありません', 'chain', 'bad');
    },
    tick(st, dt) {
      st.next -= dt;
      if (st.next > 0) return st.queue.length > 0;
      st.next = rnd(0.18, 0.32);
      const e = st.queue.shift();
      if (!e) return false;
      try {
        if (e.type === 'vehicle' && e.explode) e.explode({ instigator: G.player || null, type: 'explosion' });
        else if (G.combat && G.combat.dealDamage) G.combat.dealDamage(e, 1e4, { type: 'explosion', instigator: G.player || null, point: e.pos });
      } catch (err) {
        reportError(err, 'sandbox', 'chain');
      }
      return st.queue.length > 0;
    },
    stop(st) {
      st.queue.length = 0;
    },
  },

  antigrav: {
    name: '反重力バブル',
    sub: '照準の位置で何もかもが浮かぶ',
    icon: 'antigrav',
    start(st, o) {
      st.dur = 16;
      st.R = 16;
      st.center = o && o.pos ? new THREE.Vector3(o.pos.x, 0, o.pos.z) : aimPoint(new THREE.Vector3(), 300);
      st.center.y = (Number.isFinite(st.center.y) ? st.center.y : ground(st.center.x, st.center.z)) + 2;
      st.held = [];
      st.bodies = new Set();
      st.mat = bubbleMaterial();
      st.mesh = new THREE.Mesh(new THREE.SphereGeometry(st.R, 40, 24), st.mat);
      st.mesh.position.copy(st.center);
      st.mesh.renderOrder = 6;
      st.mesh.scale.setScalar(0.01);
      if (G.scene) G.scene.add(st.mesh);
      st.hum = G.audio && G.audio.engine ? G.audio.engine('ufo') : null;
      if (st.hum && st.hum.setPos) st.hum.setPos(st.center);
      st.scan = 0;
      if (G.audio) G.audio.play('bubble', { pos: st.center, volume: 1, pitch: 0.5 });
    },
    tick(st, dt) {
      const R = st.R;
      const c = st.center;
      const grow = Math.min(1, st.t / 0.8) * Math.min(1, (st.dur - st.t) / 0.8);
      st.mesh.scale.setScalar(Math.max(0.01, grow));
      st.mat.uniforms.uTime.value = G.time.now;
      st.mat.uniforms.uAlpha.value = grow;
      if (st.hum && st.hum.update) st.hum.update({ rpm: 0.5, load: 0.4, speed: 0 });
      const gs = G.physics ? G.physics.gravityScale : 1;
      // bodies: counter gravity + a gentle lift and swirl
      st.bodies.clear();
      if (G.physics && G.physics.overlapSphere) {
        G.physics.overlapSphere(c, R * grow, (col) => {
          const b = col.parent();
          if (b && b.isDynamic() && st.bodies.size < 48 && !st.bodies.has(b)) st.bodies.add(b);
        });
      }
      st.bodies.forEach((b) => {
        const m = b.mass();
        const t = b.translation();
        const dx = t.x - c.x;
        const dz = t.z - c.z;
        const top = c.y + R * 0.55 - t.y;
        const lift = (-(-14.7 * gs) * 1.0 + Math.max(-4, Math.min(4, top)) * 0.9) * m * dt;
        _imp.x = (-dz * 0.08 - dx * 0.02) * m * dt;
        _imp.y = lift;
        _imp.z = (dx * 0.08 - dz * 0.02) * m * dt;
        b.applyImpulse(_imp, true);
        const lv = b.linvel();
        if (lv.y > 6) {
          _imp.x = lv.x * 0.98;
          _imp.y = 6;
          _imp.z = lv.z * 0.98;
          b.setLinvel(_imp, true);
        }
        if (Math.random() < 0.02) {
          _imp.x = rnd(-0.6, 0.6);
          _imp.y = rnd(-0.6, 0.6);
          _imp.z = rnd(-0.6, 0.6);
          b.applyTorqueImpulse(_imp, true);
        }
      });
      // people and animals: ragdoll + held floating
      st.scan -= dt;
      if (st.scan <= 0 && G.entities) {
        st.scan = 0.5;
        G.entities.query(c, R * grow, (e) => (e.type === 'npc' || e.type === 'animal') && e.alive !== false && !e.vehicle, _near);
        for (let i = 0; i < _near.length && st.held.length < 12; i++) {
          const e = _near[i];
          if (st.held.indexOf(e) >= 0) continue;
          st.held.push(e);
          if (e.ragdoll) e.ragdoll({ impulse: { x: 0, y: 40, z: 0 }, duration: 3 });
          if (e.say && Math.random() < 0.5) e.say('うわああ!', { force: true, duration: 2 });
        }
      }
      for (const e of st.held) {
        if (!e.pos || e.alive === false) continue;
        const want = c.y + R * 0.3 + Math.sin(G.time.now + e.pos.x) * 1.5;
        e.pos.y += Math.max(-2, Math.min(2.5, (want - e.pos.y) * 0.8)) * dt;
        if (e.ragdoll && Math.random() < dt * 0.8) e.ragdoll({ duration: 3 });
      }
      // the player on foot floats too
      const pl = G.player;
      if (pl && !pl.vehicle && pl.pos.distanceTo(c) < R * grow && pl.motion && pl.state === 'foot') {
        const m = pl.motion;
        m.vy = Math.min(5, m.vy + (14.7 * gs + (c.y + 4 - pl.pos.y) * 1.2) * dt);
        if ('fallSpeed' in m) m.fallSpeed = 0;
        if ('fallStartY' in m) m.fallStartY = pl.pos.y;
        pl.grounded = false;
      }
      if (G.particles && Math.random() < 0.3) {
        _v.set(c.x + rnd(-R, R) * 0.7, c.y + rnd(-R, R) * 0.4, c.z + rnd(-R, R) * 0.7);
        G.particles.emit('electric', _v, { count: 2, scale: 0.8, color: 0x2de2e6 });
      }
      return true;
    },
    stop(st) {
      if (st.mesh) {
        if (st.mesh.parent) st.mesh.parent.remove(st.mesh);
        st.mesh.geometry.dispose();
        st.mesh = null;
      }
      if (st.hum && st.hum.stop) st.hum.stop();
      st.hum = null;
      st.held.length = 0;
      st.bodies.clear();
    },
  },
};

// ---- zombies ------------------------------------------------------------------------------------------

function zombify(st, n, skinDone) {
  if (!n || n.sbxZombie || !n.alive) return;
  n.sbxZombie = true;
  try {
    if (n.vehicle && n.exitVehicle) n.exitVehicle({ instant: true });
    if (n.setBehavior) n.setBehavior('scripted', { react: false, noRagdoll: false });
    if (!skinDone && n.character && n.character.setAppearance) n.character.setAppearance({ skin: 0x8da27c });
    n.displayName = 'ゾンビ';
    if (n.say) n.say('ウゥ…', { force: true, duration: 1.6 });
  } catch (err) {
    reportError(err, 'sandbox', 'zombify');
  }
  st.list.push({ n, cool: rnd(0, 1) });
}

// ---- kaiju --------------------------------------------------------------------------------------------

const KAIJU_SCALE = 11;

function makeKaiju(x, z) {
  const ch = G.characters.create({ preset: 'soldier', seed: 4242, build: 'muscular', height: 1.85, skin: 0x6b7a5a, hair: { style: 'mohawk', color: 0x1a1a1a }, lod: 0 });
  ch.group.scale.setScalar(KAIJU_SCALE);
  ch.group.traverse((o) => {
    if (o.isMesh || o.isSkinnedMesh) {
      o.castShadow = true;
      o.frustumCulled = false;
    }
  });
  const y = ground(x, z);
  ch.group.position.set(x, y, z);
  if (G.scene) G.scene.add(ch.group);
  ch.setState('walk');
  const k = {
    type: 'structure',
    kind: 'kaiju',
    name: '巨人',
    displayName: '巨人',
    pos: new THREE.Vector3(x, y, z),
    velocity: new THREE.Vector3(),
    yaw: 0,
    radius: 4 * (KAIJU_SCALE / 11),
    alive: true,
    health: 3000,
    maxHealth: 3000,
    sandbox: true,
    ch,
    body: null,
    step: 0,
    attack: 4,
    roar: 2,
    deadT: 0,
    takeDamage(amount, info) {
      if (!this.alive) return 0;
      const a = Math.max(0, Number(amount) || 0) * (info && info.type === 'explosion' ? 1.4 : 1);
      this.health -= a;
      if (this.health <= 0) {
        this.health = 0;
        this.alive = false;
        this.ch.setState('die');
        if (G.audio) G.audio.play('scream_m', { pos: this.pos, pitch: 0.3, volume: 1 });
        if (G.events) G.events.emit('death', { entity: this, info: info || {} });
        if (G.ui && G.ui.banner) G.ui.banner('巨人撃破', '街は救われた', { style: 'pass', duration: 3 });
      }
      return a;
    },
  };
  const P = G.physics;
  if (P && P.addBody && P.RAPIER) {
    k.body = P.addBody({ type: 'kinematic', pos: { x, y: y + 9, z }, colliders: [P.RAPIER.ColliderDesc.capsule(6.5, 2.6)], entity: k, groups: P.GROUPS.STATIC });
  }
  if (G.entities) G.entities.add(k);
  if (G.audio) G.audio.play('scream_m', { pos: k.pos, pitch: 0.3, volume: 1 });
  return k;
}

function tickKaiju(k, dt, leaving) {
  const pl = G.player;
  const ch = k.ch;
  if (!k.alive) {
    k.deadT += dt;
    ch.update(dt);
    if (k.deadT > 1.2 && k.deadT - dt <= 1.2) {
      if (G.fx && G.fx.shake) G.fx.shake(1.2, k.pos);
      if (G.particles) G.particles.emit('dust', k.pos, { count: 50, scale: 8 });
      if (G.audio) G.audio.play('explosion_big', { pos: k.pos, pitch: 0.4 });
    }
    return k.deadT < 9;
  }
  // walk toward the player (or away when leaving), stop ~16 m short
  let tx = pl ? pl.pos.x : k.pos.x;
  let tz = pl ? pl.pos.z : k.pos.z;
  if (leaving) {
    tx = k.pos.x + Math.sin(k.yaw) * 100;
    tz = k.pos.z + Math.cos(k.yaw) * 100;
  }
  const dx = tx - k.pos.x;
  const dz = tz - k.pos.z;
  const d = Math.hypot(dx, dz);
  const want = Math.atan2(dx, dz);
  let dy = want - k.yaw;
  while (dy > Math.PI) dy -= Math.PI * 2;
  while (dy < -Math.PI) dy += Math.PI * 2;
  k.yaw += Math.max(-0.8 * dt, Math.min(0.8 * dt, dy));
  const moving = leaving || d > 16;
  const speed = moving ? 4.2 : 0;
  k.velocity.set(Math.sin(k.yaw) * speed, 0, Math.cos(k.yaw) * speed);
  k.pos.x += k.velocity.x * dt;
  k.pos.z += k.velocity.z * dt;
  const gy = ground(k.pos.x, k.pos.z);
  k.pos.y += (gy - k.pos.y) * Math.min(1, dt * 4);
  ch.group.position.copy(k.pos);
  ch.group.rotation.y = k.yaw;
  ch.setState(moving ? 'walk' : 'idle');
  ch.setParams({ speed: speed / KAIJU_SCALE * 1.6 });
  ch.update(dt);
  if (k.body) k.body.setNextKinematicTranslation({ x: k.pos.x, y: k.pos.y + 9, z: k.pos.z });
  // footsteps: shake + dust + crush
  if (moving) {
    k.step -= dt;
    if (k.step <= 0) {
      k.step = 0.95;
      const side = Math.random() < 0.5 ? -1 : 1;
      _v.set(k.pos.x + Math.cos(k.yaw) * 1.6 * side, k.pos.y, k.pos.z - Math.sin(k.yaw) * 1.6 * side);
      if (G.fx && G.fx.shake) G.fx.shake(0.35, _v);
      if (G.particles) G.particles.emit('dust', _v, { count: 14, scale: 3.2 });
      if (G.audio) G.audio.play('explosion', { pos: _v, pitch: 0.35, volume: 0.6 });
      if (G.props && G.props.breakAll) G.props.breakAll(_v, 5, { type: 'crush' });
      if (G.vehicles && G.vehicles.inRadius) {
        G.vehicles.inRadius(_v, 5, _near);
        for (let i = 0; i < _near.length; i++) if (_near[i].takeDamage) _near[i].takeDamage(400, { type: 'crush', source: k, point: _v });
      }
    }
  }
  // attacks: stomp shockwave or a kick that launches a car
  k.attack -= dt;
  if (k.attack <= 0 && pl && d < 40) {
    k.attack = rnd(3.5, 5.5);
    if (G.vehicles && Math.random() < 0.55) {
      const v = G.vehicles.nearest ? G.vehicles.nearest(k.pos, 22, (x) => x !== pl.vehicle) : null;
      if (v && v.body) {
        ch.playOneShot('kick', { duration: 1.2 });
        _imp.x = (v.pos.x - k.pos.x) * 0.8 * v.body.mass();
        _imp.y = 14 * v.body.mass();
        _imp.z = (v.pos.z - k.pos.z) * 0.8 * v.body.mass();
        v.body.applyImpulse(_imp, true);
        if (G.audio) G.audio.play('crash_big', { pos: v.pos });
        return true;
      }
    }
    ch.playOneShot('punch', { duration: 1.1 });
    _v.set(k.pos.x + Math.sin(k.yaw) * 8, k.pos.y, k.pos.z + Math.cos(k.yaw) * 8);
    if (G.combat && G.combat.explode) G.combat.explode(_v, { radius: 10, damage: 70, force: 9000, instigator: null, source: k, size: 1.4, los: false });
  }
  k.roar -= dt;
  if (k.roar <= 0) {
    k.roar = rnd(7, 12);
    if (G.audio) G.audio.play('scream_m', { pos: k.pos, pitch: 0.28, volume: 1 });
    if (G.events) G.events.emit('stimulus', { kind: 'scream', pos: k.pos, radius: 120, intensity: 1, source: k });
  }
  return true;
}

function disposeKaiju(k) {
  if (G.entities) G.entities.remove(k);
  if (k.body && G.physics) G.physics.remove(k.body);
  k.body = null;
  if (k.ch) {
    if (k.ch.group.parent) k.ch.group.parent.remove(k.ch.group);
    if (k.ch.dispose) k.ch.dispose();
  }
  k.alive = false;
}

// ---- manager --------------------------------------------------------------------------------------

export const chaos = {
  effects: EFFECTS,
  ids: Object.keys(EFFECTS),
  /** running effects: [{id, t, dur, ...state}] */
  active: [],

  start(id, opts) {
    const def = EFFECTS[id];
    if (!def) return null;
    // one instance per effect: restart replaces it
    this.stop(id);
    const st = { id, t: 0, dur: 30, def };
    try {
      def.start(st, opts || null);
    } catch (err) {
      reportError(err, 'sandbox', 'chaos.start:' + id);
      try {
        def.stop(st);
      } catch (_) {
        /* ignore */
      }
      return null;
    }
    this.active.push(st);
    G.events.emit('sandbox:chaos', { id, active: true });
    return st;
  },

  stop(id) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const st = this.active[i];
      if (id && st.id !== id) continue;
      this.active.splice(i, 1);
      try {
        st.def.stop(st);
      } catch (err) {
        reportError(err, 'sandbox', 'chaos.stop:' + st.id);
      }
      G.events.emit('sandbox:chaos', { id: st.id, active: false });
    }
  },

  isActive(id) {
    for (const st of this.active) if (st.id === id) return true;
    return false;
  },

  update(dt) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const st = this.active[i];
      st.t += dt;
      let keep = true;
      try {
        keep = st.def.tick(st, dt) !== false && st.t < st.dur;
      } catch (err) {
        reportError(err, 'sandbox', 'chaos.tick:' + st.id);
        keep = false;
      }
      if (!keep) {
        const k = this.active.indexOf(st);
        if (k >= 0) this.active.splice(k, 1);
        try {
          st.def.stop(st);
        } catch (err) {
          reportError(err, 'sandbox', 'chaos.stop:' + st.id);
        }
        G.events.emit('sandbox:chaos', { id: st.id, active: false });
      }
    }
  },

  /** entity counts per running effect (tests) */
  stats() {
    const out = {};
    for (const st of this.active) {
      out[st.id] = {
        t: +st.t.toFixed(2),
        list: st.list ? st.list.length : 0,
        meteors: st.meteors ? st.meteors.length : 0,
        queue: st.queue ? st.queue.length : 0,
        held: st.held ? st.held.length : 0,
        bodies: st.bodies ? st.bodies.size : 0,
        kaiju: !!st.k,
      };
    }
    return out;
  },
};
