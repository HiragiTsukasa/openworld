// MUGEN CITY — parachute (module `player`, helper of player.js). Built-in 'parachute' state:
// deploy while falling far when `G.inventory.has('parachute')` (jump button, or automatically
// at a safe height), steerable descent (stick: turn / speed up / flare), landing (roll when
// fast), water landing → swim, cut away with crouch. Procedural ram-air canopy (one mesh +
// risers), reused between jumps.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { C, S, T, setAnim, damp, clamp, angleTo, waterAt } from './player_shared.js';
import { sweep, readStick } from './player_move.js';

let canopy = null; // {group, mesh, lines, open, state}
let labelShown = false;
let aglCache = 999;
let aglTimer = 0;
const castOpts = { groups: 0, excludeBody: null };

function buildCanopy() {
  const SPAN = 16;
  const CH = 6;
  const span = 6.6;
  const chord = 2.5;
  const arcR = 7.5;
  const half = 0.5 * (span / arcR);
  const pos = [];
  const col = [];
  const idx = [];
  const cA = new THREE.Color(0xff3d71);
  const cB = new THREE.Color(0xf4f4f6);
  const cC = new THREE.Color(0x2de2e6);
  const tmp = new THREE.Color();
  // top surface (cambered) then bottom surface (flatter), both arched across the span
  for (let s = 0; s < 2; s++) {
    for (let i = 0; i <= SPAN; i++) {
      const a = -half + (i / SPAN) * 2 * half;
      const cell = Math.min(SPAN - 1, i) % 4;
      tmp.copy(cell === 0 ? cA : cell === 2 ? cC : cB);
      for (let j = 0; j <= CH; j++) {
        const u = j / CH; // 0 = leading edge (front, +z)
        const camber = s === 0 ? Math.sin(Math.PI * Math.pow(u, 0.7)) * 0.34 : Math.sin(Math.PI * u) * 0.06;
        const r = arcR + camber;
        pos.push(Math.sin(a) * r, Math.cos(a) * r - arcR, chord * 0.5 - u * chord);
        const shade = s === 0 ? 1 : 0.72;
        col.push(tmp.r * shade, tmp.g * shade, tmp.b * shade);
      }
    }
  }
  const row = CH + 1;
  const surf = (SPAN + 1) * row;
  for (let s = 0; s < 2; s++) {
    for (let i = 0; i < SPAN; i++) {
      for (let j = 0; j < CH; j++) {
        const a = s * surf + i * row + j;
        const b = a + row;
        if (s === 0) idx.push(a, a + 1, b, b, a + 1, b + 1);
        else idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
  }
  // end ribs
  for (const i of [0, SPAN]) {
    for (let j = 0; j < CH; j++) {
      const a = i * row + j;
      const b = surf + i * row + j;
      if (i === 0) idx.push(a, b, a + 1, a + 1, b, b + 1);
      else idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.position.set(0, 4.1, -0.35);
  // risers: from the bottom surface to the harness at the shoulders
  const lp = [];
  for (let i = 0; i <= SPAN; i += 2) {
    const a = -half + (i / SPAN) * 2 * half;
    for (const u of [0.15, 0.6]) {
      const x = Math.sin(a) * arcR;
      const y = Math.cos(a) * arcR - arcR + 4.1;
      const z = chord * 0.5 - u * chord - 0.35;
      lp.push(x, y, z, x > 0 ? 0.18 : -0.18, 0, 0);
    }
  }
  const lgeo = new THREE.BufferGeometry();
  lgeo.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
  const lines = new THREE.LineSegments(lgeo, new THREE.LineBasicMaterial({ color: 0x2a2d36, transparent: true, opacity: 0.75 }));
  const group = new THREE.Group();
  group.name = 'player_parachute';
  group.add(mesh);
  group.add(lines);
  group.visible = false;
  return { group, mesh, lines, open: 0, closing: 0, bank: 0 };
}

function showCanopy(p) {
  if (!canopy) canopy = buildCanopy();
  if (!canopy.group.parent) G.scene.add(canopy.group);
  canopy.group.visible = true;
  canopy.open = 0;
  canopy.closing = 0;
  canopy.bank = 0;
  canopy.group.scale.setScalar(0.05 * p.scale);
}

/** height above ground / water below the feet (cached, a ray every few ticks) */
function agl(p, dt) {
  aglTimer -= dt;
  if (aglTimer > 0) return aglCache - (S.vy < 0 ? -S.vy * (0.1 - aglTimer) : 0);
  aglTimer = 0.1;
  const P = G.physics;
  castOpts.groups = P.GROUPS.TERRAIN | P.GROUPS.STATIC | P.GROUPS.VEHICLE;
  castOpts.excludeBody = p.body;
  const hit = P.raycast(p.pos, { x: 0, y: -1, z: 0 }, 600, castOpts);
  let h = hit ? hit.distance : 600;
  const g = G.world && G.world.heightAt ? G.world.heightAt(p.pos.x, p.pos.z) : NaN;
  if (Number.isFinite(g)) h = Math.min(h, p.pos.y - g);
  const wl = waterAt(p.pos.x, p.pos.z);
  if (Number.isFinite(wl)) h = Math.min(h, p.pos.y - wl);
  aglCache = h;
  return h;
}

function setJumpLabel(on) {
  if (on === labelShown) return;
  labelShown = on;
  G.input.setActionLabel('jump', on ? { label: 'パラシュート', icon: 'parachute' } : null);
}

/**
 * checkParachute(p, dt) → true when the parachute opened (state changed). Called by the foot
 * state while falling fast. Shows the jump button as 「パラシュート」 when one is available.
 */
export function checkParachute(p, dt) {
  const inv = G.inventory;
  const has = !!(inv && inv.has && inv.has('parachute'));
  if (!has) {
    setJumpLabel(false);
    return false;
  }
  const h = agl(p, dt);
  const ok = h > 14 * p.scale;
  setJumpLabel(ok);
  if (!ok || !p.controlEnabled) return false;
  const auto = h < 55 && S.vy < -22 && p.autoParachute !== false;
  if (G.input.btn('jump').pressed || auto) {
    p.setState('parachute');
    return true;
  }
  return false;
}

/** clears the 「パラシュート」 label (landing, state changes) */
export function parachuteLabelOff() {
  setJumpLabel(false);
}

export const parachuteState = {
  canInterrupt: true,
  enter(p) {
    setJumpLabel(false);
    const inv = G.inventory;
    if (inv && inv.remove) inv.remove('parachute', 1);
    showCanopy(p);
    if (G.audio) G.audio.play('parachute', { pos: p.pos });
    setAnim('parachute', 0.2);
    S.chuteSpeed = Math.hypot(S.vx, S.vz);
    S.chuteT = 0;
  },
  exit(p, next) {
    if (canopy) canopy.closing = 0.001;
    if (next !== 'swim' && next !== 'ragdoll' && next !== 'dead') {
      /* landed */
    }
    void p;
  },
  fixedUpdate(p, dt) {
    const input = G.input;
    const can = p.controlEnabled;
    S.chuteT += dt;
    readStick(p);
    const sx = can ? S.stickX : 0;
    const sy = can ? S.stickY : 0;
    // cut away
    if (can && input.btn('crouch').pressed) {
      p.setState('foot');
      S.airTime = 0.5;
      return;
    }
    const open = clamp(S.chuteT / 0.9, 0, 1);
    // steer: turn with x, speed / sink with y (pull back = flare)
    const turn = sx * 1.25;
    p.yaw += turn * dt;
    S.chuteTurn = turn;
    const fwd = 8 + sy * 3.2;
    const sink = 4.6 + sy * 1.4 - (sy < 0 ? -sy * 0.6 : 0);
    S.chuteSpeed = damp(S.chuteSpeed, fwd, 1.2 * open + 0.3, dt);
    const tx = Math.sin(p.yaw) * S.chuteSpeed;
    const tz = Math.cos(p.yaw) * S.chuteSpeed;
    S.vx = damp(S.vx, tx, 1.5 * open + 0.4, dt);
    S.vz = damp(S.vz, tz, 1.5 * open + 0.4, dt);
    S.vy = damp(S.vy, -sink * (p.abilities.moonGravity ? 0.4 : 1), 2.2 * open + 0.6, dt);
    sweep(p, S.vx * dt, S.vy * dt, S.vz * dt, dt);
    const wl = waterAt(p.pos.x, p.pos.z);
    if (Number.isFinite(wl) && wl - p.pos.y > C.SWIM_ENTER * p.scale * 0.6) {
      p.setState('swim', { splash: 4 });
      return;
    }
    if (p.grounded) {
      const hs = Math.hypot(S.vx, S.vz);
      p.setState('foot');
      S.speed = Math.min(hs, C.RUN);
      if (p.character) p.character.playOneShot(hs > 7 ? 'landRoll' : 'land', { duration: hs > 7 ? 0.8 : 0.4 });
      if (G.audio) G.audio.play('land', { pos: p.pos, volume: 0.6 });
    }
  },
  update(p, dt) {
    void dt;
  },
};

/** per-frame canopy placement (also animates the collapse after landing) */
export function parachuteVisual(p, dt) {
  if (!canopy || !canopy.group.visible) return;
  const g = canopy.group;
  const ch = p.character;
  if (canopy.closing > 0) {
    canopy.closing += dt;
    const k = 1 - canopy.closing / 0.7;
    if (k <= 0) {
      g.visible = false;
      if (g.parent) g.parent.remove(g);
      return;
    }
    g.scale.y = Math.max(0.02, g.scale.y * (1 - dt * 4));
    g.position.y -= dt * 2.5;
    return;
  }
  canopy.open = Math.min(1, canopy.open + dt / 0.7);
  const o = canopy.open;
  const s = p.scale * (0.05 + 0.95 * (1 - Math.pow(1 - o, 3)));
  g.scale.set(s, s * (0.4 + 0.6 * o), s);
  const base = ch ? ch.group.position : p.renderPos;
  g.position.set(base.x, base.y + 1.45 * p.scale, base.z);
  canopy.bank = damp(canopy.bank, -(S.chuteTurn || 0) * 0.28, 3, dt);
  g.rotation.set(-0.12, p.yaw, canopy.bank, 'YXZ');
}

/** removes the canopy at once (respawn, teleport) */
export function hideParachute() {
  if (!canopy) return;
  canopy.group.visible = false;
  if (canopy.group.parent) canopy.group.parent.remove(canopy.group);
}

void T;
void angleTo;
