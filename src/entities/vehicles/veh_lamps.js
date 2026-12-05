// MUGEN CITY — vehicle lamps, doors, horn / siren / engine audio and HUD telemetry (module vphys).
// Helper of vehicle.js (per-frame, no allocations):
//   env {dark, rainy}            shared night / bad-weather flags (vehicle.js refreshes them)
//   updateDoors(v, dt)           door swing animation (model door.open 0..1)
//   updateLights(v, dt)          head / tail / brake / reverse / indicators / hazards / siren
//   updateAudio(v, dt)           horn timer, siren stimulus, engine sound update payload
//   updateTelemetry(v)           v.telemetry for the HUD (speed, gear, rpm, altitude, heading ...)

import { G } from '../../core/game.js';
import { KMH, emitStimulus, playSound, clamp01 } from './veh_common.js';

/** shared per-frame environment (night / bad weather) */
export const env = { dark: false, rainy: false, t: 0 };

const lightState = { head: false, tail: false, brake: false, reverse: false, indL: false, indR: false, siren: false, interior: false };
const GEAR_NAMES = ['N', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];
const engineState = { rpm: 0, rpmAbs: 0, load: 0, speed: 0, gear: 1, throttle: 0, boost: false, damage: 0 };

export function updateDoors(v, dt) {
  const ds = v._doors;
  for (let i = 0; i < ds.length; i++) {
    const d = ds[i];
    if (d.target === 0 && d.t === 0) continue;
    if (d.target === 1) {
      d.t = Math.min(1, d.t + dt * 3.2);
      if (d.t >= 1) {
        d.hold -= dt;
        if (d.hold <= 0) d.target = 0;
      }
    } else {
      d.t = Math.max(0, d.t - dt * 2.8);
      if (d.t === 0) playSound('door_close', v.pos, 0.5);
    }
    try {
      d.door.open = d.t * d.t * (3 - 2 * d.t);
    } catch (_) {
      /* ignore */
    }
  }
}

export function updateLights(v, dt) {
  const model = v.model;
  const L = lightState;
  const ctl = v.controller;
  const alive = !v.wrecked;
  const running = alive && v.engineOn;
  L.head = alive && (v.lightsMode === 'on' || (v.lightsMode === 'auto' && running && (env.dark || env.rainy)));
  L.tail = L.head;
  const braking = ctl.braking !== undefined ? !!ctl.braking : v.controls.brake > 0.05 && v.speed > 0.4;
  L.brake = running && braking;
  L.reverse = running && (ctl.reversing !== undefined ? !!ctl.reversing : v.speed < -0.4 && !!v.driver);
  let ind = v.indicator;
  if (v.alarmActive || (alive && !running && !!v.driver) || (v.flooded && !v.wrecked)) ind = 2;
  L.interior = alive && env.dark && doorsOpen(v);
  let bits = (L.head ? 1 : 0) | (L.brake ? 2 : 0) | (L.reverse ? 4 : 0) | (L.interior ? 8 : 0) | (ind === -1 ? 16 : ind === 1 ? 32 : ind === 2 ? 48 : 0) | (v.sirenOn ? 64 : 0);
  const blinking = ind !== 0 || v.sirenOn;
  if (bits === v._lightBits && !blinking) return;
  v._lightBits = bits;
  if (ind !== 0) v._indPhase += dt * 1.5;
  if (v.sirenOn) v._sirenPhase += dt * 2.6;
  L.indL = ind === -1 || ind === 2 ? v._indPhase + 0.001 : false;
  L.indR = ind === 1 || ind === 2 ? v._indPhase + 0.001 : false;
  L.siren = v.sirenOn ? v._sirenPhase + 0.001 : false;
  try {
    model.setLights(L);
  } catch (_) {
    /* model without lights */
  }
}

export function doorsOpen(v) {
  const ds = v._doors;
  for (let i = 0; i < ds.length; i++) if (ds[i].t > 0.05) return true;
  return false;
}

export function updateAudio(v, dt) {
  if (v._hornT > 0) {
    v._hornT -= dt;
    if (v._hornT <= 0) v.horn(false);
  }
  if (v._hornSound && v._hornSound.setPos) v._hornSound.setPos(v.pos);
  if (v.sirenOn) {
    if (v._sirenSound && v._sirenSound.setPos) v._sirenSound.setPos(v.pos);
    v._sirenPulse -= dt;
    if (v._sirenPulse <= 0) {
      v._sirenPulse = 1.5;
      emitStimulus('siren', v.pos, 70, 0.7, v.driver || v);
    }
  }
  if (v._alarmSound && v._alarmSound.setPos) v._alarmSound.setPos(v.pos);
  const es = v.engineSound;
  if (es) {
    const ctl = v.controller;
    const rpm = ctl.rpm !== undefined ? ctl.rpm : clamp01(0.15 + (Math.abs(v.speed) / Math.max(1, v.def.maxSpeed)) * 0.85);
    engineState.rpm = rpm;
    engineState.rpmAbs = ctl.rpmAbs !== undefined ? ctl.rpmAbs : rpm * 6000;
    engineState.load = ctl.load !== undefined ? ctl.load : clamp01(Math.abs(v.controls.throttle));
    engineState.speed = v.speed;
    engineState.gear = ctl.gear !== undefined ? ctl.gear : 1;
    engineState.throttle = v.controls.throttle;
    engineState.boost = !!ctl.boosting;
    engineState.damage = 1 - v.engineHealth / 100;
    try {
      es.update(engineState);
      if (es.setPos) es.setPos(v.pos);
    } catch (_) {
      /* audio problem */
    }
  }
}

export function updateTelemetry(v) {
  const t = v.telemetry;
  const ctl = v.controller;
  t.speed = v.speed;
  t.kmh = Math.abs(v.speed) * KMH;
  const gi = ctl.gear !== undefined ? ctl.gear : v.speed < -0.3 ? -1 : Math.abs(v.speed) < 0.3 ? 0 : 1;
  t.gearIndex = gi;
  t.gear = gi < 0 ? 'R' : gi === 0 ? 'N' : GEAR_NAMES[Math.min(gi, 12)];
  t.rpm = ctl.rpm !== undefined ? ctl.rpm : 0;
  t.rpmAbs = ctl.rpmAbs !== undefined ? ctl.rpmAbs : 0;
  t.throttle = v.controls.throttle;
  t.boost = ctl.boost !== undefined ? ctl.boost : 0;
  t.boosting = !!ctl.boosting;
  t.health = v.health / v.maxHealth;
  t.engine = v.engineHealth / 100;
  t.altitude = v.pos.y;
  const gy = G.world && G.world.heightAt ? G.world.heightAt(v.pos.x, v.pos.z) : 0;
  t.agl = v.pos.y - Math.max(Number.isFinite(gy) ? gy : 0, 0);
  let h = (-v.yaw * 180) / Math.PI + 180; // yaw 0 faces +Z (south) → heading 180
  h %= 360;
  t.heading = h < 0 ? h + 360 : h;
  t.drift = ctl.slip !== undefined ? ctl.slip : v.slipAngle;
  t.airborne = ctl.airborne !== undefined ? !!ctl.airborne : !v.grounded;
}
