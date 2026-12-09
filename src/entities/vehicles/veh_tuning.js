// MUGEN CITY — wheeled vehicle tuning derived from VEHICLE_DEFS (module vphys). Pure data helper.
//
// deriveTuning(def, model, nRayWheels) → a plain object used by car.js / bike.js. Everything is
// derived from the §10.1 definition (mass, dims, maxSpeed, accel, braking, grip, driveType,
// engine, gears, flags) plus a small per-kind table. Units: metres, seconds, kg, m/s, rad.
//
// Drive model: constant force (m·accel) below the "knee" speed, constant power above it, aero
// drag + rolling resistance sized so the net force reaches zero exactly at def.maxSpeed. The
// automatic gearbox only shapes the force (torque curve, shift pauses) and produces rpm.

import { CONFIG } from '../../core/config.js';

const G_ACC = Math.abs(CONFIG.GRAVITY || -14.7);

/** engine character per `def.engine` kind: idle / redline rpm, curve shape, shift time */
const ENGINES = {
  kei: { idle: 900, red: 7200, peak: 0.62, shift: 0.24 },
  i4: { idle: 800, red: 6600, peak: 0.6, shift: 0.22 },
  i4turbo: { idle: 850, red: 7200, peak: 0.55, shift: 0.14 },
  v6: { idle: 750, red: 6900, peak: 0.6, shift: 0.18 },
  v8: { idle: 700, red: 6400, peak: 0.5, shift: 0.16 },
  v12: { idle: 900, red: 8600, peak: 0.66, shift: 0.1 },
  diesel: { idle: 750, red: 4300, peak: 0.42, shift: 0.3 },
  truck: { idle: 600, red: 2600, peak: 0.45, shift: 0.42 },
  bus: { idle: 600, red: 2500, peak: 0.45, shift: 0.45 },
  electric: { idle: 0, red: 12000, peak: 0.2, shift: 0, cvt: true },
  moto: { idle: 1200, red: 11500, peak: 0.7, shift: 0.08 },
  single: { idle: 1300, red: 9200, peak: 0.6, shift: 0.1 },
  scooter: { idle: 1500, red: 8200, peak: 0.6, shift: 0, cvt: true },
  kart: { idle: 1800, red: 9500, peak: 0.6, shift: 0, cvt: true },
  tractor: { idle: 700, red: 2300, peak: 0.4, shift: 0.5 },
  hover: { idle: 0, red: 10000, peak: 0.3, shift: 0, cvt: true },
  none: { idle: 0, red: 110, peak: 0.5, shift: 0, cvt: true }, // bicycle: "rpm" = pedal cadence
};

/**
 * Per-kind chassis character. f = suspension natural frequency (Hz), zc / zr = damping ratios
 * (bump / rebound), bump = compression travel above static (m), mu = grip scale, steer = lock
 * (rad), steerRate (rad/s), df = downforce at top speed (fraction of weight), roll = anti-roll,
 * air = air control (rad/s²), hb = rear grip with the handbrake, fb = front grip bias (< 1 =
 * understeer), rb = rear grip bias, pow = power-oversteer, drift = drift allowance (yaw-rate
 * limit beyond the grip limit), assist = countersteer assist.
 */
const KINDS = {
  car: { f: 1.55, zc: 0.32, zr: 0.5, bump: 0.13, mu: 0.86, steer: 0.6, steerRate: 3.2, df: 0.16, roll: 7, air: 2.2, hb: 0.42, fb: 1, rb: 1, pow: 0.05, drift: 0.45, assist: 0.55 },
  sports: { f: 2.0, zc: 0.38, zr: 0.58, bump: 0.09, mu: 0.88, steer: 0.58, steerRate: 3.8, df: 0.38, roll: 10, air: 2.4, hb: 0.36, fb: 1.02, rb: 0.97, pow: 0.22, drift: 0.85, assist: 0.7 },
  muscle: { f: 1.7, zc: 0.32, zr: 0.5, bump: 0.11, mu: 0.88, steer: 0.58, steerRate: 3.4, df: 0.22, roll: 8, air: 2.2, hb: 0.36, fb: 1, rb: 0.96, pow: 0.24, drift: 0.95, assist: 0.7 },
  suv: { f: 1.35, zc: 0.32, zr: 0.5, bump: 0.16, mu: 0.84, steer: 0.6, steerRate: 3.0, df: 0.1, roll: 9, air: 2.0, hb: 0.48, fb: 0.94, rb: 1, pow: 0, drift: 0.3, assist: 0.5 },
  van: { f: 1.35, zc: 0.32, zr: 0.52, bump: 0.13, mu: 0.8, steer: 0.62, steerRate: 2.8, df: 0.06, roll: 10, air: 1.6, hb: 0.52, fb: 0.86, rb: 1.04, pow: 0, drift: 0.12, assist: 0.45 },
  offroad: { f: 1.15, zc: 0.3, zr: 0.45, bump: 0.24, mu: 0.84, steer: 0.62, steerRate: 3.0, df: 0.06, roll: 7, air: 2.4, hb: 0.45, fb: 0.96, rb: 1, pow: 0.05, drift: 0.5, assist: 0.55 },
  truck: { f: 1.25, zc: 0.34, zr: 0.52, bump: 0.15, mu: 0.76, steer: 0.58, steerRate: 2.0, df: 0.03, roll: 9, air: 1.0, hb: 0.55, fb: 0.9, rb: 1.04, pow: 0, drift: 0.12, assist: 0.4 },
  bus: { f: 1.2, zc: 0.34, zr: 0.52, bump: 0.14, mu: 0.74, steer: 0.64, steerRate: 1.9, df: 0.02, roll: 10, air: 0.8, hb: 0.6, fb: 0.9, rb: 1.04, pow: 0, drift: 0.1, assist: 0.4 },
  monster: { f: 0.9, zc: 0.28, zr: 0.38, bump: 0.42, mu: 0.84, steer: 0.55, steerRate: 2.6, df: 0.04, roll: 4, air: 3.0, hb: 0.5, fb: 1, rb: 1, pow: 0.1, drift: 0.5, assist: 0.5 },
  kart: { f: 3.0, zc: 0.4, zr: 0.6, bump: 0.035, mu: 0.98, steer: 0.5, steerRate: 4.5, df: 0.2, roll: 12, air: 2.0, hb: 0.4, fb: 1.02, rb: 0.98, pow: 0.15, drift: 0.8, assist: 0.6 },
  buggy: { f: 1.3, zc: 0.3, zr: 0.46, bump: 0.22, mu: 0.86, steer: 0.6, steerRate: 3.6, df: 0.06, roll: 6, air: 3.0, hb: 0.4, fb: 1, rb: 0.96, pow: 0.2, drift: 0.85, assist: 0.6 },
  utility: { f: 1.4, zc: 0.35, zr: 0.55, bump: 0.1, mu: 0.8, steer: 0.65, steerRate: 2.4, df: 0, roll: 10, air: 1, hb: 0.6, fb: 1, rb: 1, pow: 0, drift: 0.1, assist: 0.4 },
  bike: { f: 1.8, zc: 0.36, zr: 0.55, bump: 0.12, mu: 0.88, steer: 0.5, steerRate: 4.0, df: 0.08, roll: 0, air: 2.6, hb: 0.72, fb: 1, rb: 1, pow: 0, drift: 0.35, assist: 0.5 },
  bicycle: { f: 2.0, zc: 0.36, zr: 0.55, bump: 0.08, mu: 0.86, steer: 0.55, steerRate: 4.0, df: 0, roll: 0, air: 2.0, hb: 0.75, fb: 1, rb: 1, pow: 0, drift: 0.3, assist: 0.5 },
};

/** kindOf(def) → key of KINDS */
export function tuningKind(def) {
  const f = def.flags || {};
  const id = def.id;
  if (def.class === 'bicycle') return 'bicycle';
  if (def.class === 'bike') return 'bike';
  if (f.monster) return 'monster';
  if (id === 'go_kart' || f.body === 'kart') return 'kart';
  if (id === 'buggy' || f.body === 'buggy') return 'buggy';
  if (id === 'forklift' || id === 'tractor') return 'utility';
  if (def.class === 'bus') return 'bus';
  if (def.class === 'truck' && def.mass > 2600) return 'truck';
  if (id === 'muscle' || f.body === 'muscle') return 'muscle';
  if (f.nitro || id === 'police' || def.maxSpeed > 62) return 'sports';
  if (f.offroad) return def.class === 'truck' ? 'offroad' : f.body === 'offroad' ? 'offroad' : 'suv';
  if (f.slidingDoors || f.body === 'van' || f.body === 'minivan' || def.dims.height > 1.8 || def.class === 'truck') return 'van';
  if (f.body === 'suv' || f.body === 'police_suv') return 'suv';
  return 'car';
}

/** gear count actually used (CVT engines → 1) */
function gearCount(def, eng) {
  if (eng.cvt) return 1;
  const n = def.gears | 0;
  return n >= 1 ? Math.min(12, n) : 5;
}

/**
 * deriveTuning(def, model, nRay) → tuning. `nRay` = number of raycast wheels (bikes use two per
 * model wheel).
 */
export function deriveTuning(def, model, nRay) {
  const flags = def.flags || {};
  const kindKey = tuningKind(def);
  const K = KINDS[kindKey];
  const eng = ENGINES[def.engine] || ENGINES.i4;
  const d = def.dims;
  const n = Math.max(1, nRay | 0);
  const mass = Math.max(10, def.mass);
  const vmax = Math.max(4, def.maxSpeed);
  const accel = Math.max(0.5, def.accel);

  // ---- suspension ----------------------------------------------------------------------------
  const omega = 2 * Math.PI * K.f;
  const stiffness = (omega * omega) / n; // Rapier: force = stiffness · Δx · chassisMass
  const sag = G_ACC / (omega * omega); // static compression
  const dampC = (2 * K.zc * omega) / n;
  const dampR = (2 * K.zr * omega) / n;
  const bump = flags.monster ? K.bump : Math.min(K.bump, Math.max(0.03, d.groundClearance * 0.9 + 0.02));

  // ---- centre of mass ------------------------------------------------------------------------
  let comY;
  if (flags.comY !== undefined) comY = flags.comY;
  else if (kindKey === 'bike' || kindKey === 'bicycle') comY = 0.12;
  else if (kindKey === 'monster') comY = d.groundClearance * 0.9;
  else comY = d.groundClearance + (d.height - d.groundClearance) * (kindKey === 'kart' ? 0.12 : 0.15);

  // ---- engine / drag ---------------------------------------------------------------------------
  const knee = vmax * (kindKey === 'truck' || kindKey === 'bus' ? 0.34 : kindKey === 'bicycle' ? 0.35 : 0.4);
  const power = accel * knee; // W per kg of chassis
  const rollRes = kindKey === 'bicycle' ? 0.06 : 0.1; // m/s² rolling resistance (flat)
  // net zero at vmax: power / vmax = drag·vmax² + rollRes
  const drag = Math.max(0, (power / vmax - rollRes) / (vmax * vmax));
  const gears = gearCount(def, eng);
  const gearTop = new Float32Array(gears);
  for (let i = 0; i < gears; i++) gearTop[i] = vmax * 1.07 * Math.pow((i + 1) / gears, gears > 1 ? 0.72 : 1);

  const tune = {
    kind: kindKey,
    mass,
    g: G_ACC,
    vmax,
    accel,
    knee,
    power,
    drag,
    rollRes,
    braking: Math.max(2, def.braking || 8),
    reverseMax: Math.min(kindKey === 'bicycle' ? 3 : 12, vmax * 0.32),
    // engine
    idleRpm: eng.idle,
    redline: eng.red,
    peak: eng.peak,
    shiftTime: eng.shift,
    cvt: !!eng.cvt,
    gears,
    gearTop,
    driveType: def.driveType || 'rwd',
    nitro: !!flags.nitro,
    backfire: def.engine === 'v8' || def.engine === 'v12' || def.engine === 'i4turbo' || def.engine === 'moto',
    electric: def.engine === 'electric' || def.engine === 'hover',
    silent: !!flags.silent || def.engine === 'none',
    // suspension
    stiffness,
    sag,
    dampC,
    dampR,
    bump,
    comY,
    maxSuspForce: (mass * G_ACC * 9) / n,
    // grip / handling
    mu: K.mu * (def.grip || 1),
    frontBias: K.fb,
    rearBias: K.rb,
    handbrakeGrip: K.hb,
    powerOversteer: K.pow,
    driftAllowance: K.drift,
    assist: K.assist,
    steerLock: K.steer * (flags.rearSteer ? 1.45 : 1),
    steerRate: K.steerRate,
    downforce: (K.df * G_ACC) / (vmax * vmax), // m/s² per (m/s)²
    antiRoll: K.roll,
    airControl: K.air,
    offroad: !!flags.offroad || kindKey === 'monster' || kindKey === 'buggy',
    wheelie: !!flags.wheelie,
    // share of the slope's pull the engine gets back in low gears (arcade: hills never stop a car)
    gradeAssist: kindKey === 'offroad' || kindKey === 'monster' || kindKey === 'buggy' || kindKey === 'suv' || flags.offroad ? 0.92 : kindKey === 'truck' || kindKey === 'bus' || kindKey === 'van' ? 0.72 : 0.62,
    // crawl gear: share of the slope's pull given back below crawlSpeed (m/s; fades out by
    // 1.6×) — 1 = a slope costs no acceleration when pulling away (bicycles pedal for real)
    gradeCrawl: kindKey === 'bicycle' ? 0 : 1,
    crawlSpeed: Math.max(3.5, Math.min(6, vmax * 0.16)),
  };
  return tune;
}

/**
 * torqueCurve(x, peak) → force multiplier for normalised rpm x (0 idle .. 1 redline); ~1 on
 * average over the useful band, 0 above the limiter.
 */
export function torqueCurve(x, peak) {
  if (x > 1.02) return 0;
  const p = peak || 0.6;
  const t = x < p ? 0.8 + 0.22 * (x / p) : 1.02 - 0.16 * ((x - p) / Math.max(0.1, 1 - p)) * ((x - p) / Math.max(0.1, 1 - p));
  return t;
}

export { ENGINES, KINDS };
