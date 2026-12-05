// MUGEN CITY — player combat hooks (module `player`, helper of player.js). The combat module
// owns weapons, damage and projectiles; the player owns the *input side*:
// * aiming state (`G.player.aiming`): aim button held, or tapped once on touch (sticky aim,
//   tap again to stop); over-shoulder camera + strafing; character aim layers + params.
// * lock-on: `G.player.aimTarget` — tapped target or the best target in the aim cone
//   (G.combat.lockOnTarget), validated every tick; the camera's aim assist pulls towards it.
// * trigger: when `G.weapons.handlesInput === false` the player reads the attack button and
//   calls `G.weapons.use(player)` (or G.combat.melee / fire directly); otherwise the weapons
//   module reads it itself (default, foundation stub). Melee attacks turn to face a nearby
//   target first. Drive-by lives in player_vehicle.js.
// * recoil: `weapon:fire` of the player → character.recoil(); camera kick when the player fired.
// * 'aim' stimulus while pointing a weapon at people.

import { G } from '../core/game.js';
import { S, T, emitStimulus, currentWeaponDef, wrap, clamp, angleTo } from './player_shared.js';

let cooldown = 0;
let upperShown = null;
let aimToggle = false;
let ignoreRelease = false;
const params = { aimPitch: 0, aimYaw: 0, move: { x: 0, y: 0 } };
const lockOpts = { range: 45, angle: 0.42 };
const meleeOpts = { range: 3, angle: 0.95 };

function living(e) {
  return !!e && e.alive !== false && e.pos && (e.type === 'npc' || e.type === 'animal');
}

/** setLockTarget(entity | null) */
export function setLockTarget(p, e) {
  p.aimTarget = e && e.pos && e.alive !== false ? e : null;
  S.lockManual = !!p.aimTarget;
}

/** fixed tick: aiming state, lock-on validation, melee facing, player-driven trigger */
export function combatTick(p, dt) {
  if (cooldown > 0) cooldown -= dt;
  const input = G.input;
  const onFoot = p.state === 'foot';
  const can = p.controlEnabled && S.inputBlock <= 0 && onFoot && !p.carrying && !S.sitting;
  // ---- aim button: hold, or tap for sticky aim (touch) ---------------------------------------
  const ab = input.btn('aim');
  if (ab.pressed) {
    if (aimToggle) {
      aimToggle = false;
      ignoreRelease = true;
    }
  }
  if (ab.released) {
    if (!ignoreRelease && ab.heldTime < 0.22 && G.input.isTouch) aimToggle = true;
    ignoreRelease = false;
  }
  const wasAiming = p.aiming;
  if (!onFoot) {
    if (p.state !== 'vehicle') p.aiming = false;
    aimToggle = false;
  } else p.aiming = can && (ab.down || aimToggle);
  if (!can) aimToggle = false;

  // ---- lock-on ------------------------------------------------------------------------------
  const t = p.aimTarget;
  if (t) {
    const d = t.pos ? Math.hypot(t.pos.x - p.pos.x, t.pos.z - p.pos.z) : Infinity;
    if (t.alive === false || d > 60 || (!p.aiming && !S.lockManual && p.state !== 'vehicle')) {
      p.aimTarget = null;
      S.lockManual = false;
    }
  }
  if (p.aiming && !wasAiming && !p.aimTarget && G.combat && G.combat.lockOnTarget) {
    const c = G.combat.lockOnTarget(p, lockOpts);
    if (living(c)) p.aimTarget = c;
  }
  if (!p.aiming && wasAiming && !S.lockManual) p.aimTarget = null;

  const def = currentWeaponDef();
  const melee = def.type === 'melee';
  // ---- pointing a weapon at people -------------------------------------------------------------
  if (p.aiming && !melee) {
    S.aimStimTimer -= dt;
    if (S.aimStimTimer <= 0) {
      S.aimStimTimer = 0.6;
      const tgt = p.aimTarget && living(p.aimTarget) ? p.aimTarget : G.combat && G.combat.lockOnTarget ? G.combat.lockOnTarget(p, lockOpts) : null;
      if (living(tgt)) emitStimulus('aim', tgt.pos, 12, 0.75, { target: tgt });
    }
  }
  if (!onFoot || !can) return;
  // ---- attack ------------------------------------------------------------------------------------
  const b = input.btn('attack');
  if (b.pressed && melee) faceMeleeTarget(p);
  const ownTrigger = G.weapons ? G.weapons.handlesInput === false : true;
  if (!ownTrigger) return;
  if (input.btn('weaponNext').pressed && G.inventory && G.inventory.next) G.inventory.next();
  if (input.btn('weaponPrev').pressed && G.inventory && G.inventory.prev) G.inventory.prev();
  if ((b.pressed || (def.auto && b.down)) && cooldown <= 0) {
    cooldown = 1 / Math.max(0.2, def.rate || 2);
    fire(p, def);
  }
}

/** turn towards the closest target in front before a punch / swing lands */
function faceMeleeTarget(p) {
  if (!G.combat || !G.combat.lockOnTarget) return;
  const e = G.combat.lockOnTarget(p, meleeOpts);
  if (!living(e)) return;
  const yaw = Math.atan2(e.pos.x - p.pos.x, e.pos.z - p.pos.z);
  if (Math.abs(wrap(yaw - p.yaw)) < 1.2) p.yaw = angleTo(p.yaw, yaw, 1.2);
}

function fire(p, def) {
  const W = G.weapons;
  if (W && typeof W.use === 'function') {
    if (W.use(p) && def.type !== 'melee') kickFor(def);
    return;
  }
  const C = G.combat;
  if (!C) return;
  if (def.type === 'melee') {
    if (p.character) p.character.playOneShot('punch');
    C.melee(p, { range: def.range, damage: def.damage, weapon: def.id });
    return;
  }
  const inv = G.inventory;
  if (def.ammo > 0 && inv && inv.useAmmo && !inv.useAmmo(def.id, 1)) {
    if (G.audio) G.audio.play('empty', { pos: p.pos });
    return;
  }
  getAim(p, T.v1, T.v2);
  C.fire(p, def.id, T.v1, T.v2, { spread: def.spread });
  kickFor(def);
}

function kickFor(def) {
  if (G.cameraRig && G.cameraRig.kick) G.cameraRig.kick(Math.min(0.06, (def.damage || 10) * 0.0007 + 0.004));
}

/**
 * getAim(p, origin, dir) — where the player's shots come from and go: from the chest along the
 * camera ray (aiming), at the lock-on target, or straight ahead.
 */
export function getAim(p, origin, dir) {
  const sc = p.scale || 1;
  origin.set(p.pos.x, p.pos.y + 1.45 * sc, p.pos.z);
  const t = p.aimTarget;
  if (p.aiming && G.cameraRig && G.camera) {
    // converge on what the crosshair sees
    G.cameraRig.getForward(dir);
    const cam = G.camera.position;
    T.v3.copy(cam).addScaledVector(dir, 200);
    const hit = G.physics.raycast(cam, dir, 200, { excludeBody: p.body });
    if (hit) T.v3.copy(hit.point);
    dir.copy(T.v3).sub(origin);
    if (dir.lengthSq() < 1e-6) dir.set(Math.sin(p.yaw), 0, Math.cos(p.yaw));
    dir.normalize();
  } else if (t && t.pos) {
    dir.set(t.pos.x - origin.x, t.pos.y + (t.height || 1.6) * 0.6 - origin.y, t.pos.z - origin.z).normalize();
  } else dir.set(Math.sin(p.yaw), 0, Math.cos(p.yaw));
  return dir;
}

/** per-frame character aim layers / params */
export function combatVisual(p) {
  const ch = p.character;
  if (!ch || !ch.setUpper) return;
  if (p.state === 'vehicle') {
    upperShown = S.driveBy > 0 ? 'driveby' : null;
    return;
  }
  const def = currentWeaponDef();
  let want = null;
  if (p.aiming && p.state === 'foot') want = def.type === 'melee' ? null : def.aim === 'aim2h' ? 'aim2h' : 'aim1h';
  else if (p.carrying && p.state === 'foot') want = 'carry';
  if (want !== upperShown) {
    upperShown = want;
    ch.setUpper(want, 1);
  }
  if (p.aiming && p.state === 'foot') {
    const rig = G.cameraRig;
    params.aimPitch = rig ? clamp(rig.pitch, -1.1, 1.1) : 0;
    params.aimYaw = rig ? clamp(wrap(rig.yaw - p.yaw), -1.2, 1.2) : 0;
    // local strafe direction (+x right, +y forward)
    const vx = p.velocity.x;
    const vz = p.velocity.z;
    const hs = Math.hypot(vx, vz);
    if (hs > 0.3) {
      const fx = Math.sin(p.yaw);
      const fz = Math.cos(p.yaw);
      params.move.x = (vx * -fz + vz * fx) / hs;
      params.move.y = (vx * fx + vz * fz) / hs;
    } else {
      params.move.x = 0;
      params.move.y = 0;
    }
    ch.setParams(params);
  }
}

/** `weapon:fire` listener: recoil of the player's own shots */
export function onWeaponFire(e) {
  const p = G.player;
  if (!e || e.shooter !== p || !p.character) return;
  const defs = G.weapons && G.weapons.defs;
  const def = defs && defs[e.weapon];
  const dmg = def ? def.damage * (def.pellets || 1) : 20;
  if (p.character.recoil) p.character.recoil(clamp(dmg / 40, 0.3, 1.6));
  if (G.fx && G.fx.shake && dmg > 60) G.fx.shake(0.12);
}

export function resetCombat() {
  aimToggle = false;
  ignoreRelease = false;
  cooldown = 0;
}
