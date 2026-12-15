// MUGEN CITY — UI test room: the stations (車・銃・格闘・店・水・ヘリ・ガジェット・夜).
//
// Everything here is the real game: real vehicles (G.vehicles), real pickups (G.weapons), real
// NPCs (G.npcs), the real vending machine prop (G.props). The room only adds what the world has
// no ready-made piece for: station signs, a helipad, target boards (static colliders whose
// takeDamage only flashes the board) and a jetpack stand (an interaction that equips the
// game's own jetpack gadget).
//
//   const st = createStations();
//   st.spawnAll();          every prop, once (after game:ready)
//   st.respawnMissing();    what was taken / broken / driven off and left behind comes back
//   st.update(dt);          keeps sparring partners standing, picked-up weapons coming back
//   st.list                 [{id, n, label, name, x, z, yaw}] (teleport spots, see PLACES)
//   st.count()              {vehicles, pickups, npcs, props, targets, ...} — what exists now

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';

// ------------------------------------------------------------------------------------------------
// layout — the open gravel apron of the port beach (ムゲン港), the sea to the east (+x)
// ------------------------------------------------------------------------------------------------

/** where the player starts (and リセット puts them): facing the sea */
export const START = { x: 2790, z: -205, yaw: Math.PI / 2 };

/** teleport spots of the 場所 list (yaw = facing; yaw 0 looks along +z, π/2 along +x) */
export const PLACES = [
  { id: 'start', n: 0, label: 'スタート', name: 'スタート地点', x: START.x, z: START.z, yaw: START.yaw },
  { id: 'car', n: 1, label: '車', name: '車・自転車', x: 2777, z: -219, yaw: -2.03 },
  { id: 'gun', n: 2, label: '銃', name: '銃・的', x: 2799, z: -215, yaw: Math.PI / 2 },
  { id: 'fight', n: 3, label: '格闘', name: '格闘（バット・スパーリング）', x: 2774.5, z: -180, yaw: 0 },
  { id: 'shop', n: 4, label: '店', name: '店（自販機）', x: 2763, z: -194, yaw: -Math.PI / 2 },
  { id: 'water', n: 5, label: '水', name: '水辺・ボート', x: 2846, z: -187, yaw: Math.PI / 2 },
  { id: 'heli', n: 6, label: 'ヘリ', name: 'ヘリ', x: 2793, z: -240, yaw: Math.PI },
  { id: 'gadget', n: 7, label: 'ガジェット', name: 'ガジェット（ジェットパック）', x: 2772, z: -204, yaw: -Math.PI / 2 },
  { id: 'night', n: 8, label: '夜', name: '夜（車のライト）', x: 2777, z: -219, yaw: -2.03, night: true },
];

// The views are portrait (about ±18° to the sides), so each station's props sit close together
// in front of its 場所 spot. The gun range fires east into the harbour wall (x ≈ 2840), away
// from the boat (north of it) and the other stations (west).
const CAR = { id: 'sedan', x: 2770, z: -227, yaw: Math.PI / 2 + 0.25 };
const BICYCLE = { id: 'bicycle', x: 2765, z: -220, yaw: Math.PI / 2 + 0.25 };
const BOAT = { id: 'speedboat', x: 2872, z: -186, yaw: Math.PI / 2 };
const HELI = { id: 'helicopter', x: 2793, z: -254, yaw: Math.PI / 2 };
const PAD = { x: 2793, z: -254, r: 7.5 };
const WEAPONS = [
  { weapon: 'pistol', x: 2804, z: -213 },
  { weapon: 'rifle', x: 2804, z: -217 },
  { weapon: 'bat', x: 2775.5, z: -175 },
];
const TARGETS = [
  { x: 2824, z: -209, yaw: -Math.PI / 2 },
  { x: 2827, z: -215, yaw: -Math.PI / 2 },
  { x: 2824, z: -221, yaw: -Math.PI / 2 },
];
const SPARRING = [
  { x: 2771, z: -167, preset: 'jogger' },
  { x: 2774.5, z: -165.5, preset: 'civilian_m' },
  { x: 2778, z: -167, preset: 'civilian_f' },
];
const VENDING = { x: 2757, z: -194, yaw: Math.PI / 2 };
const STAND = { x: 2766, z: -204, yaw: Math.PI / 2 };
const SIGNS = [
  { text: '1 車', x: 2776, z: -233 },
  { text: '2 銃', x: 2806, z: -223 },
  { text: '3 格闘', x: 2782, z: -172 },
  { text: '4 店', x: 2757, z: -199 },
  { text: '5 水', x: 2846, z: -181 },
  { text: '6 ヘリ', x: 2803, z: -246 },
  { text: '7 ガジェット', x: 2766, z: -209 },
];

/** a weapon pickup that was taken comes back once the player is this far from its spot */
const PICKUP_BACK_M = 6;
/**
 * 場所 / リセット bring every station vehicle back fresh unless it is parked on its spot: within
 * HOME_TOL m of it (the boat may drift a little on the swell), slower than HOME_SPEED m/s, its
 * base at most HOME_AGL m above the ground under it, upright and with HOME_HEALTH of its health
 */
const HOME_TOL = { car: 3, bicycle: 3, heli: 3, boat: 8 };
const HOME_SPEED = 0.6;
const HOME_AGL = 1.5;
const HOME_HEALTH = 0.98;

// ------------------------------------------------------------------------------------------------
// helpers
// ------------------------------------------------------------------------------------------------

function ground(x, z) {
  const w = G.world;
  const y = w && w.groundAt ? w.groundAt(x, z) : 0;
  return Number.isFinite(y) ? y : 0;
}

function seaLevel() {
  const w = G.world;
  if (w && w.waterLevelAt) {
    const y = w.waterLevelAt(BOAT.x, BOAT.z);
    if (Number.isFinite(y)) return y;
  }
  return 0;
}

function guard(what, fn) {
  try {
    return fn();
  } catch (err) {
    reportError(err, 'uitest', what);
    return null;
  }
}

function sceneOf() {
  return G.scene || (G.renderer && G.renderer.scene) || null;
}

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function alive(v) {
  return !!v && v.alive !== false && !v.destroyed && !v.removed;
}

function vehicleFree(v) {
  if (!v) return true;
  if (G.player && G.player.vehicle === v) return false;
  if (v.driver) return false;
  if (v.passengers && v.passengers.length) return false;
  return true;
}

function dist2(a, x, z) {
  const dx = a.x - x;
  const dz = a.z - z;
  return dx * dx + dz * dz;
}

// ------------------------------------------------------------------------------------------------
// custom pieces: sign, helipad, target board, jetpack stand
// ------------------------------------------------------------------------------------------------

const MAT = {};
function mats() {
  if (MAT.pole) return MAT;
  MAT.pole = new THREE.MeshStandardMaterial({ color: 0x9aa3b5, roughness: 0.5, metalness: 0.6 });
  MAT.dark = new THREE.MeshStandardMaterial({ color: 0x20242e, roughness: 0.8 });
  MAT.stand = new THREE.MeshStandardMaterial({ color: 0x2b3040, roughness: 0.6, metalness: 0.3 });
  MAT.glow = new THREE.MeshStandardMaterial({ color: 0x2de2e6, emissive: 0x2de2e6, emissiveIntensity: 1.2, roughness: 0.4 });
  return MAT;
}

function makeSign(text) {
  const m = mats();
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.4, 8), m.pole);
  pole.position.y = 1.2;
  g.add(pole);
  const tex = canvasTexture(512, 192, (c, w, h) => {
    c.fillStyle = '#14161f';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#ffb020';
    c.fillRect(0, 0, w, 14);
    c.fillRect(0, h - 14, w, 14);
    c.fillStyle = '#ffffff';
    c.font = '900 96px "Hiragino Sans","Noto Sans JP",system-ui,sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, w / 2, h / 2 + 4, w - 40);
  });
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.6), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, side: THREE.DoubleSide, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.35 }));
  panel.position.y = 2.25;
  g.add(panel);
  return g;
}

/**
 * the helipad: a square decal that follows the ground (the room is on a gentle slope, so a raised
 * disc would leave a ledge nobody can step onto); the ground's own collider carries the heli
 */
function makePad() {
  const tex = canvasTexture(512, 512, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    c.fillStyle = '#3a3f4a';
    c.beginPath();
    c.arc(w / 2, h / 2, w / 2 - 4, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#ffd23f';
    c.lineWidth = 18;
    c.beginPath();
    c.arc(w / 2, h / 2, w / 2 - 30, 0, Math.PI * 2);
    c.stroke();
    c.fillStyle = '#ffffff';
    c.font = '900 300px system-ui,sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('H', w / 2, h / 2 + 12);
  });
  const N = 24;
  const geo = new THREE.PlaneGeometry(PAD.r * 2, PAD.r * 2, N, N);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  let top = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const x = PAD.x + pos.getX(i);
    const z = PAD.z + pos.getZ(i);
    const y = ground(x, z) + 0.05;
    pos.setY(i, y);
    if (Math.hypot(pos.getX(i), pos.getZ(i)) <= PAD.r) top = Math.max(top, y);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(PAD.x, 0, PAD.z);
  mesh.receiveShadow = true;
  return { mesh, top };
}

/** a round target board on a post; `ent` is a static-collider entity that flashes when hit */
function makeTarget() {
  const m = mats();
  const g = new THREE.Group();
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.2, 0.12), m.pole);
  post.position.y = 0.6;
  g.add(post);
  const tex = canvasTexture(256, 256, (c, w, h) => {
    const rings = ['#ffffff', '#ff3d71', '#ffffff', '#ff3d71', '#ffd23f'];
    for (let i = 0; i < rings.length; i++) {
      c.fillStyle = rings[i];
      c.beginPath();
      c.arc(w / 2, h / 2, (w / 2) * (1 - i / rings.length), 0, Math.PI * 2);
      c.fill();
    }
  });
  const faceMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, emissive: 0x000000 });
  const hinge = new THREE.Group();
  hinge.position.y = 1.2;
  const face = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.06, 32), [m.dark, faceMat, faceMat]);
  face.rotation.x = Math.PI / 2;
  face.position.y = 0.5;
  hinge.add(face);
  g.add(hinge);
  return { group: g, hinge, faceMat };
}

function makeStand() {
  const m = mats();
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.65, 0.9, 20), m.stand);
  base.position.y = 0.45;
  g.add(base);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.035, 8, 32), m.glow);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.9;
  g.add(rim);
  // a stylised jetpack: two tanks and a back plate
  const pack = new THREE.Group();
  pack.position.y = 1.35;
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.55, 0.1), m.dark);
  pack.add(plate);
  for (const sx of [-0.13, 0.13]) {
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.55, 12), m.pole);
    tank.position.set(sx, 0, -0.12);
    pack.add(tank);
    const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.12, 10), m.glow);
    noz.position.set(sx, -0.33, -0.12);
    pack.add(noz);
  }
  g.add(pack);
  return { group: g, pack };
}

/**
 * A sparring partner takes every hit for real (damage, knock-down, ragdoll) but never holds a
 * grudge: no attacker is remembered, so after getting up it does not flee or call anyone; it
 * walks back to its spot and faces the player. Scripted NPCs skip the game's hit reaction, so a
 * hit that does not knock it down plays the game's own flinch.
 */
const SPAR_BUSY = { ragdoll: 1, getup: 1, injured: 1, dead: 1 };
function keepSparring(n, home, p) {
  n.lastAttacker = null;
  n.afterGetUp = null;
  if (n.mem) {
    n.mem.fear = 0;
    n.mem.anger = 0;
  }
  if (n.maxHealth > 0 && n.health < n.maxHealth * 0.5) n.health = n.maxHealth;
  if (n.uitestHp !== undefined && n.health < n.uitestHp - 0.5 && !SPAR_BUSY[n.state] && n.character && n.character.playOneShot) {
    n.character.playOneShot('hit');
  }
  n.uitestHp = n.health;
  if (SPAR_BUSY[n.state] || n.rag || n.vehicle) return;
  const far = dist2(n.pos, home.x, home.z) > 1.5 * 1.5;
  if (n.act === 'goto') return;
  if (far) {
    n.goTo({ x: home.x, z: home.z }, { stopDist: 0.4, path: false, onArrive: (m) => m.setBehavior('scripted') });
    return;
  }
  if (n.act !== 'scripted' || n.base !== 'scripted') n.setBehavior('scripted');
  if (p && !p.vehicle && dist2(n.pos, p.pos.x, p.pos.z) < 12 * 12 && !(n.lookT > 0.3)) n.lookAt(p, 2);
}

// ------------------------------------------------------------------------------------------------
// stations
// ------------------------------------------------------------------------------------------------

export function createStations() {
  const st = {
    list: PLACES,
    start: START,
    car: null,
    bicycle: null,
    boat: null,
    heli: null,
    pickups: new Map(), // weapon id → {def, pk, goneAt}
    npcs: [],
    vending: null,
    targets: [],
    stand: null,
    pad: null,
    signs: [],
    colliders: [],
    root: null,
    spawned: false,
  };

  // ---- static decor: signs, helipad, targets, stand (once) -------------------------------------
  function buildDecor() {
    const scene = sceneOf();
    if (!scene || st.root) return;
    const root = new THREE.Group();
    root.name = 'uitest-room';
    scene.add(root);
    st.root = root;
    for (const s of SIGNS) {
      const g = makeSign(s.text);
      g.position.set(s.x, ground(s.x, s.z), s.z);
      g.rotation.y = Math.atan2(START.x - s.x, START.z - s.z);
      root.add(g);
      st.signs.push(g);
    }
    // helipad: a decal on the ground (walk on, land on)
    const pad = makePad();
    root.add(pad.mesh);
    st.pad = { mesh: pad.mesh, top: pad.top };
    const R = G.physics && G.physics.RAPIER;
    for (const t of TARGETS) {
      const parts = makeTarget();
      const y = ground(t.x, t.z);
      parts.group.position.set(t.x, y, t.z);
      parts.group.rotation.y = t.yaw;
      root.add(parts.group);
      const ent = {
        type: 'target',
        name: '的',
        displayName: '的',
        pos: new THREE.Vector3(t.x, y + 1.7, t.z),
        radius: 0.6,
        alive: true,
        material: 'wood',
        hits: 0,
        flash: 0,
        swing: 0,
        parts,
        takeDamage(amount, info) {
          this.hits++;
          this.flash = 0.18;
          this.swing = Math.min(0.9, this.swing + 0.35);
          // a bullet hit is the only reaction: nothing breaks, nothing is counted against anyone
          return 0;
        },
      };
      if (R) {
        // the face (1 m disc ≈ box 1 × 1 × 0.1) at 1.7 m, plus the post
        const fy = y + 1.7;
        const c1 = G.physics.addStatic(R.ColliderDesc.cuboid(0.5, 0.5, 0.05), { pos: { x: t.x, y: fy, z: t.z }, rot: t.yaw, entity: ent });
        const c2 = G.physics.addStatic(R.ColliderDesc.cuboid(0.06, 0.6, 0.06), { pos: { x: t.x, y: y + 0.6, z: t.z }, rot: t.yaw, entity: ent });
        st.colliders.push(c1, c2);
      }
      st.targets.push(ent);
    }
    const stand = makeStand();
    stand.group.position.set(STAND.x, ground(STAND.x, STAND.z), STAND.z);
    stand.group.rotation.y = STAND.yaw;
    root.add(stand.group);
    const standEnt = {
      type: 'uitest_stand',
      name: 'ジェットパック',
      displayName: 'ジェットパック',
      pos: new THREE.Vector3(STAND.x, ground(STAND.x, STAND.z) + 1, STAND.z),
      radius: 0.7,
      alive: true,
      parts: stand,
      getInteractions() {
        const gd = G.gadgets;
        const on = gd && gd.current === 'jetpack';
        return [
          {
            id: 'uitest_jetpack',
            label: on ? 'ジェットパック装備中' : 'ジェットパックを装備',
            icon: 'jetpack',
            priority: 6,
            enabled: !on,
            action: () => {
              if (gd && gd.equip) gd.equip('jetpack', { grant: true });
            },
          },
        ];
      },
    };
    if (R) st.colliders.push(G.physics.addStatic(R.ColliderDesc.cylinder(0.45, 0.6), { pos: { x: STAND.x, y: standEnt.pos.y - 0.55, z: STAND.z }, entity: standEnt }));
    G.entities.add(standEnt);
    st.stand = standEnt;
  }

  // ---- spawners ---------------------------------------------------------------------------------
  function spawnVehicle(spec, extra) {
    if (!G.vehicles || !G.vehicles.spawn) return null;
    const o = Object.assign({ pos: { x: spec.x, z: spec.z }, yaw: spec.yaw, locked: false, persistent: true, engineOn: true }, extra || {});
    return guard('spawn:' + spec.id, () => G.vehicles.spawn(spec.id, o));
  }

  /**
   * A station vehicle counts as parked on its spot when it stands there, still, upright, on the
   * ground (an aircraft: not hovering) and undamaged; anything else — driven off and left,
   * jumped out of at speed, a heli abandoned in the air (it hovers at the bail height, then drops
   * and crash-lands), wrecked, flooded, upside down, scratched — is replaced by a fresh one.
   */
  function parkedHome(key, v, spec) {
    if (!v.pos) return false;
    if (v.wrecked || v.flooded || (Number.isFinite(v.engineHealth) && v.engineHealth <= 0)) return false;
    if (Number.isFinite(v.health) && v.maxHealth > 0 && v.health < v.maxHealth * HOME_HEALTH) return false;
    const tol = HOME_TOL[key] || 3;
    if (dist2(v.pos, spec.x, spec.z) > tol * tol) return false;
    if (Math.abs(v.speed || 0) > HOME_SPEED) return false;
    if (v.quat && Math.abs(v.quat.x) + Math.abs(v.quat.z) > 0.5) return false;
    if (key !== 'boat' && v.pos.y > ground(v.pos.x, v.pos.z) + HOME_AGL) return false;
    return true;
  }

  function placeVehicle(key, spec, extra) {
    const v = st[key];
    if (alive(v)) {
      if (!vehicleFree(v)) return v;
      if (parkedHome(key, v, spec)) return v;
      guard('despawn:' + spec.id, () => G.vehicles.despawn(v));
    }
    st[key] = spawnVehicle(spec, extra);
    return st[key];
  }

  function spawnPickup(def) {
    const rec = st.pickups.get(def.weapon) || { def, pk: null, goneAt: -1 };
    st.pickups.set(def.weapon, rec);
    if (rec.pk && rec.pk.alive) return rec.pk;
    const y = ground(def.x, def.z);
    rec.pk = guard('pickup:' + def.weapon, () => G.weapons.spawnPickup('weapon', { x: def.x, y, z: def.z }, { weapon: def.weapon, persistent: true, autoCollect: false }));
    rec.goneAt = -1;
    return rec.pk;
  }

  function spawnNpc(i) {
    const s = SPARRING[i];
    const old = st.npcs[i];
    if (old && old.alive !== false && !old.removed && G.npcs.list && G.npcs.list.indexOf(old) >= 0) {
      if (dist2(old.pos, s.x, s.z) < 15 * 15) return old;
      guard('npc:despawn', () => G.npcs.despawn(old));
    } else if (old && old.state === 'dead' && old.revive) {
      guard('npc:revive', () => old.revive(old.maxHealth || 100));
      return old;
    }
    const n = guard('npc:spawn', () =>
      G.npcs.spawn({
        pos: { x: s.x, y: NaN, z: s.z },
        yaw: Math.atan2(START.x - s.x, START.z - s.z),
        preset: s.preset,
        behavior: 'scripted',
        persistent: true,
        health: 120,
        name: 'スパーリング相手',
        traits: { brave: 1, aggr: 0, curious: 0, lawful: 0 },
      }),
    );
    if (n) n.uitestHome = { x: s.x, z: s.z };
    st.npcs[i] = n;
    return n;
  }

  function spawnVending() {
    const v = st.vending;
    if (v && v.alive !== false && !v.broken && v.rec && v.rec.state !== 2) return v;
    if (v) guard('vending:remove', () => G.props.remove(v));
    st.vending = guard('vending', () => G.props.spawn('vending_machine', { x: VENDING.x, y: NaN, z: VENDING.z }, VENDING.yaw));
    return st.vending;
  }

  // ---- public --------------------------------------------------------------------------------
  st.spawnAll = function spawnAll() {
    buildDecor();
    st.respawnMissing();
    st.spawned = true;
  };

  st.respawnMissing = function respawnMissing() {
    buildDecor();
    placeVehicle('car', CAR);
    placeVehicle('bicycle', BICYCLE, { engineOn: false });
    placeVehicle('heli', HELI, { engineOn: false });
    placeVehicle('boat', BOAT, { pos: { x: BOAT.x, y: seaLevel(), z: BOAT.z }, engineOn: false });
    for (const w of WEAPONS) spawnPickup(w);
    for (let i = 0; i < SPARRING.length; i++) spawnNpc(i);
    spawnVending();
  };

  st.update = function update(dt) {
    if (!st.spawned) return;
    const p = G.player;
    const now = G.time ? G.time.game : 0;
    // picked-up weapons come back behind the player's back
    st.pickups.forEach((rec) => {
      if (rec.pk && rec.pk.alive) return;
      if (rec.goneAt < 0) rec.goneAt = now;
      if (!p || dist2(p.pos, rec.def.x, rec.def.z) < PICKUP_BACK_M * PICKUP_BACK_M) return;
      if (now - rec.goneAt > 1.5) spawnPickup(rec.def);
    });
    // sparring partners: always healthy, back on their feet, facing the player
    for (let i = 0; i < st.npcs.length; i++) {
      const n = st.npcs[i];
      if (!n) continue;
      if (n.state === 'dead' || n.alive === false) {
        n.uitestDownAt = n.uitestDownAt || now;
        if (now - n.uitestDownAt > 3 && n.revive) {
          guard('npc:revive', () => n.revive(n.maxHealth || 120));
          n.uitestDownAt = 0;
        }
        continue;
      }
      n.uitestDownAt = 0;
      guard('npc:spar', () => keepSparring(n, SPARRING[i], p));
    }
    // target boards: flash + swing back
    for (const t of st.targets) {
      const parts = t.parts;
      if (t.flash > 0) {
        t.flash = Math.max(0, t.flash - dt);
        parts.faceMat.emissive.setRGB(t.flash * 5, t.flash * 4, t.flash * 1.5);
      }
      if (t.swing > 0.001) {
        t.swing *= Math.exp(-dt * 4);
        parts.hinge.rotation.x = -t.swing * 0.6 * Math.abs(Math.cos(now * 9));
      } else parts.hinge.rotation.x = 0;
    }
    if (st.stand && st.stand.parts) st.stand.parts.pack.rotation.y += dt * 0.8;
  };

  /**
   * where(name) → {x, y, z} of a station piece now, or null: car bicycle boat heli (the live
   * vehicle), pistol rifle bat (the pickup spot), vending, stand (jetpack), pad, npc0..2,
   * target0..2, or a 場所 id (start car gun fight … the teleport spot).
   */
  st.where = function where(name) {
    const at = (x, y, z) => ({ x: +x.toFixed(2), y: +(Number.isFinite(y) ? y : ground(x, z)).toFixed(2), z: +z.toFixed(2) });
    const veh = { car: 1, bicycle: 1, boat: 1, heli: 1 };
    if (veh[name] && alive(st[name])) return at(st[name].pos.x, st[name].pos.y, st[name].pos.z);
    const w = WEAPONS.find((d) => d.weapon === name);
    if (w) return at(w.x, NaN, w.z);
    if (name === 'vending') return st.vending && st.vending.pos ? at(st.vending.pos.x, st.vending.pos.y, st.vending.pos.z) : at(VENDING.x, NaN, VENDING.z);
    if (name === 'stand') return at(STAND.x, NaN, STAND.z);
    if (name === 'pad') return at(PAD.x, NaN, PAD.z);
    let m = /^npc(\d)$/.exec(name);
    if (m) {
      const n = st.npcs[+m[1]];
      return n ? at(n.pos.x, n.pos.y, n.pos.z) : null;
    }
    m = /^target(\d)$/.exec(name);
    if (m) {
      const t = st.targets[+m[1]];
      return t ? at(t.pos.x, t.pos.y, t.pos.z) : null;
    }
    const pl = PLACES.find((q) => q.id === name);
    return pl ? at(pl.x, NaN, pl.z) : null;
  };

  st.count = function count() {
    let pickups = 0;
    st.pickups.forEach((r) => {
      if (r.pk && r.pk.alive) pickups++;
    });
    let npcs = 0;
    for (const n of st.npcs) if (n && n.alive !== false && n.state !== 'dead') npcs++;
    return {
      car: alive(st.car) ? st.car.def.id : null,
      bicycle: alive(st.bicycle) ? st.bicycle.def.id : null,
      boat: alive(st.boat) ? st.boat.def.id : null,
      heli: alive(st.heli) ? st.heli.def.id : null,
      pickups,
      pickupIds: Array.from(st.pickups.keys()),
      npcs,
      vending: !!(st.vending && st.vending.alive !== false && !st.vending.broken),
      targets: st.targets.length,
      stand: !!st.stand,
      pad: !!st.pad,
      signs: st.signs.length,
    };
  };

  return st;
}

export const ROOM = { START, PLACES, CAR, BICYCLE, BOAT, HELI, PAD, WEAPONS, TARGETS, SPARRING, VENDING, STAND, SIGNS };
