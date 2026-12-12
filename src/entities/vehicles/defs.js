// MUGEN CITY — vehicle definitions (pure data, ARCHITECTURE §10.1). Owner: vmodel.
//
// Importing this module from anywhere is fine: no side effects, no dependencies.
//
// VEHICLE_DEFS[id] = {
//   id, name (JP, fictional "maker model"), maker, model, class, body (model style),
//   dims: {length, width, height, wheelbase, track, wheelRadius, groundClearance, overhangF}  (m)
//   mass (kg), maxSpeed (m/s), accel (m/s², 0→100-ish average), braking (m/s²), grip (1 = road car),
//   driveType ('fwd'|'rwd'|'awd'), engine (sound kind, see ENGINE_KINDS), gears, power (kW, info),
//   seats: [{x, y, z, role, h}]   y = FLOOR point under the seat (character origin), h = cushion height,
//   doors (count), axles: [{z, track, r, w, steer (1 front / -1 rear / 0), drive, dual}],
//   wheelCount (wheel units = model.wheels, a dual pair counts once), tyreCount (2, 3, 4, 6, 10 …), price (¥, 0 = not for sale), rarity (0..1, 1 = common),
//   districts: [tags], spawn: {traffic, parked, night, hours?: [from, to]}, colors: [hex], livery: {c2, c3},
//   flags: {...}
// }
//
// Model space: +Z forward, +X = the vehicle's LEFT, origin at ground centre. Right-hand drive:
// the driver sits at x < 0. Seat positions are the FLOOR point under the seat (character.js
// seated states put the hips 0.3 (drive) / 0.45 (sit) / 0.56 (ride) m above it).
//
// flags used by other modules: body, controller (overrides the class controller), emergency
// ('police'|'medic'|'fire'), siren, armored, amphibious, openTop, noDoors, ride, comY, wheels
// (legacy visual count) — plus taxi, cargo, convertible, nitro, offroad, kei / commercial (plate
// colour), rearSteer, hook, ladder, waterCannon, monster, beacon, trailer, hover, tractorBeam …

const KMH = 1 / 3.6;

/** Paint palettes (sRGB hex). */
export const PALETTES = {
  common: [0xf4f4f2, 0xe9e9e6, 0xc3c7cc, 0x9aa0a7, 0x5f656d, 0x23262c, 0x101114, 0x1d3f7a, 0x2a4f6e, 0x8e1c24, 0x5a1d25, 0x2f4f3a, 0xcfc3a5, 0x6b5a48],
  pastel: [0xf4f4f2, 0xe9dccb, 0xbfd8d2, 0xf2c6c2, 0xc9d7ea, 0xf3e2a0, 0x9fc7a8, 0xd9d9d6, 0x7b8a99],
  bright: [0xd8231c, 0xf2b90c, 0x1f6fd6, 0x15a05a, 0xf26a0c, 0xf4f4f2, 0x111114, 0x7b2fbf, 0x2de2e6, 0xff3d71, 0xb0b5bb],
  luxury: [0x0f1012, 0xf4f4f2, 0x2b2d31, 0x5a5f66, 0x1b2a44, 0x4a1820, 0xc8c2b4],
  work: [0xf4f4f2, 0xe3e1d8, 0xbfc3c8, 0x2b5ea8, 0x3c6e47, 0x8d9299],
  utility: [0xf4f4f2, 0x9aa0a7, 0x2b2d31, 0x6e7e4d, 0x8a3a20, 0x2a4f6e, 0xb9a27c],
  military: [0x4b5a34, 0x5d5a44, 0x3d4435],
  boat: [0xf4f4f2, 0x1f4f8a, 0xc0392b, 0x16a3a3, 0x111114],
  air: [0xf4f4f2, 0xd43c2c, 0x1f4f8a, 0xf2b90c],
};

/** Engine sound kinds (`def.engine`) for G.audio.engine(kind). */
export const ENGINE_KINDS = [
  'kei', 'i4', 'i4turbo', 'v6', 'v8', 'v12', 'diesel', 'truck', 'bus', 'electric', 'moto', 'single', 'scooter', 'kart',
  'tractor', 'none', 'outboard', 'jetski', 'marine', 'heli', 'prop', 'jet', 'tank', 'hover', 'ufo',
];

/** District / area tags used in `districts` (coarse + specific; match either a district type, id or biome). */
export const DISTRICT_TAGS = ['urban', 'central', 'neon', 'residential', 'hills', 'oldtown', 'industrial', 'port', 'beach', 'suburb', 'rural', 'farm', 'mountain', 'desert', 'airport', 'military', 'water', 'air'];

const CITY = ['urban', 'central', 'neon', 'residential', 'suburb', 'oldtown', 'beach'];
const EVERYWHERE = CITY.concat(['rural', 'industrial', 'hills']);

/** seats from rows: [[z, count, hp (cushion height)] …]; count 1 = driver only (centred if `centre`). */
function seatRows(rows, opts) {
  const o = opts || {};
  const seats = [];
  const side = o.side !== undefined ? o.side : 0.37;
  for (let r = 0; r < rows.length; r++) {
    const z = rows[r][0];
    const n = rows[r][1];
    const hp = rows[r][2];
    const push = (x, role) => seats.push({ x, y: Math.max(0, hp - (role === 'driver' ? 0.3 : 0.45)), z, role, h: hp });
    const first = seats.length === 0;
    if (n === 1) push(o.centre ? 0 : -side, first ? 'driver' : 'passenger');
    else {
      push(-side, first ? 'driver' : 'passenger');
      push(side, 'passenger');
      if (n >= 3) push(0, 'passenger');
    }
  }
  return seats;
}

/** axle(z, track, r, w, steer, drive, dual) */
function axle(z, track, r, w, steer, drive, dual) {
  return { z, track, r, w, steer: steer || 0, drive: !!drive, dual: !!dual };
}

/**
 * def(id, maker, model, cls, body, [length, width, height], mass, maxKmh, accel, o) — fills the
 * derived fields. o: {wheelbase, overhangF, track, wheelRadius, rearRadius, tyreW, clearance,
 * braking, grip, drive, engine, gears, power, seats | rows (+ seatSide, centre), doors, axles,
 * price, rarity, districts, spawn, colors, livery, flags, name}
 */
function def(id, maker, model, cls, body, size, mass, maxKmh, accel, o) {
  o = o || {};
  const length = size[0];
  const width = size[1];
  const height = size[2];
  const heavy = cls === 'truck' || cls === 'bus';
  const wheelRadius = o.wheelRadius !== undefined ? o.wheelRadius : heavy ? 0.48 : 0.32;
  const groundClearance = o.clearance !== undefined ? o.clearance : Math.round(wheelRadius * 0.5 * 100) / 100;
  const wheelbase = o.wheelbase !== undefined ? o.wheelbase : Math.round(length * 0.6 * 100) / 100;
  const overhangF = o.overhangF !== undefined ? o.overhangF : Math.round(((length - wheelbase) * 0.45) * 100) / 100;
  const track = o.track !== undefined ? o.track : Math.round(width * 0.85 * 100) / 100;
  const drive = o.drive || 'fwd';
  const fz = length / 2 - overhangF;
  const rz = fz - wheelbase;
  const tyreW = o.tyreW !== undefined ? o.tyreW : Math.max(0.12, Math.min(0.32, width * 0.12));
  const axles = o.axles || [
    axle(fz, track, wheelRadius, tyreW, 1, drive !== 'rwd'),
    axle(rz, track, o.rearRadius || wheelRadius, tyreW, o.rearSteer ? -1 : 0, drive !== 'fwd'),
  ];
  // wheelCount = wheel units (model.wheels; a dual-tyre pair is one unit), tyreCount = tyres
  let wheelCount = 0;
  let tyreCount = 0;
  for (let i = 0; i < axles.length; i++) {
    wheelCount += axles[i].track > 0 ? 2 : 1;
    tyreCount += axles[i].track > 0 ? (axles[i].dual ? 4 : 2) : 1;
  }
  const seats = o.seats || seatRows(o.rows || [[fz - wheelbase * 0.42, 2, groundClearance + 0.33], [rz + wheelbase * 0.12, 2, groundClearance + 0.36]], { side: o.seatSide, centre: o.centre });
  const flags = Object.assign({ body }, o.flags || {});
  return {
    id,
    name: o.name || maker + ' ' + model,
    maker,
    model,
    class: cls,
    body,
    dims: { length, width, height, wheelbase, track, wheelRadius, groundClearance, overhangF },
    mass,
    maxSpeed: maxKmh * KMH,
    accel,
    braking: o.braking !== undefined ? o.braking : heavy ? 6.5 : 9,
    grip: o.grip !== undefined ? o.grip : 1,
    driveType: drive,
    engine: o.engine || 'i4',
    gears: o.gears !== undefined ? o.gears : heavy ? 6 : 5,
    power: o.power || Math.round((mass * accel * maxKmh * KMH) / 2600),
    seats,
    doors: o.doors !== undefined ? o.doors : Math.min(4, seats.length),
    axles,
    wheelCount,
    tyreCount,
    price: o.price !== undefined ? o.price : 1500000,
    rarity: o.rarity !== undefined ? o.rarity : 0.5,
    districts: o.districts || EVERYWHERE,
    spawn: Object.assign({ traffic: 0.5, parked: 0.5, night: 1 }, o.spawn || {}),
    colors: o.colors || PALETTES.common,
    livery: o.livery || null,
    flags,
  };
}

const list = [
  // ---- passenger cars -------------------------------------------------------------------------
  def('compact', 'ホシノ', 'ピコ', 'car', 'hatch', [3.95, 1.7, 1.5], 1080, 175, 3.6, {
    wheelbase: 2.5, overhangF: 0.78, wheelRadius: 0.3, clearance: 0.14, engine: 'i4', price: 1650000, rarity: 1,
    spawn: { traffic: 1, parked: 1 }, colors: PALETTES.common.concat([0xd8231c, 0x2de2e6, 0xf2b90c]), districts: EVERYWHERE,
  }),
  def('sedan', 'ミヤビ', 'ルミエ', 'car', 'sedan', [4.72, 1.8, 1.45], 1460, 210, 4.3, {
    wheelbase: 2.8, overhangF: 0.88, wheelRadius: 0.33, clearance: 0.14, drive: 'rwd', engine: 'v6', gears: 6, price: 3450000, rarity: 1,
    spawn: { traffic: 1, parked: 0.9 }, colors: PALETTES.common.concat(PALETTES.luxury),
  }),
  def('wagon', 'ホシノ', 'ツアラ', 'car', 'wagon', [4.78, 1.8, 1.5], 1530, 200, 4.1, {
    wheelbase: 2.75, overhangF: 0.9, wheelRadius: 0.33, clearance: 0.15, drive: 'awd', engine: 'i4turbo', gears: 6, price: 3250000, rarity: 0.75,
    spawn: { traffic: 0.7, parked: 0.8 }, flags: { roofRails: true },
  }),
  def('kei_car', 'コマメ', 'ポッポ', 'car', 'kei', [3.395, 1.475, 1.75], 880, 135, 2.8, {
    wheelbase: 2.46, overhangF: 0.5, wheelRadius: 0.27, tyreW: 0.155, clearance: 0.15, engine: 'kei', gears: 4, price: 1480000, rarity: 1,
    rows: [[0.12, 2, 0.62], [-0.78, 2, 0.64]], seatSide: 0.32, doors: 4, spawn: { traffic: 1, parked: 1.2 },
    colors: PALETTES.pastel.concat([0xf4f4f2, 0x23262c]), livery: { c2: 0xf4f4f2 }, districts: EVERYWHERE, flags: { kei: true, slidingDoors: true },
  }),
  def('kei_truck', 'コマメ', 'ハコブ', 'truck', 'keitruck', [3.395, 1.475, 1.8], 760, 120, 2.6, {
    wheelbase: 1.9, overhangF: 0.62, wheelRadius: 0.26, tyreW: 0.145, clearance: 0.18, drive: 'rwd', engine: 'kei', gears: 5, price: 980000, rarity: 0.75,
    rows: [[0.98, 2, 0.78]], seatSide: 0.3, doors: 2, spawn: { traffic: 0.6, parked: 0.9, night: 0.4 },
    colors: [0xf4f4f2, 0xf4f4f2, 0xe3e1d8, 0xbfc3c8, 0x2b5ea8], districts: ['rural', 'farm', 'industrial', 'oldtown', 'residential', 'port'],
    flags: { kei: true, cargo: true, commercial: false },
  }),
  def('sports', 'ライデン', 'RZ', 'car', 'coupe', [4.35, 1.8, 1.28], 1290, 262, 6.4, {
    wheelbase: 2.55, overhangF: 0.86, wheelRadius: 0.34, tyreW: 0.25, clearance: 0.11, drive: 'rwd', engine: 'i4turbo', gears: 6, grip: 1.2, braking: 11,
    rows: [[-0.28, 2, 0.36]], seatSide: 0.36, doors: 2, price: 5200000, rarity: 0.3, spawn: { traffic: 0.35, parked: 0.4, night: 1.6 },
    colors: PALETTES.bright, districts: ['urban', 'central', 'neon', 'hills', 'beach', 'mountain'], flags: { nitro: true },
  }),
  def('supercar', 'ゼファロ', 'ヴェント', 'car', 'supercar', [4.55, 2.0, 1.13], 1450, 338, 8.8, {
    wheelbase: 2.65, overhangF: 0.98, wheelRadius: 0.35, rearRadius: 0.36, tyreW: 0.29, clearance: 0.1, drive: 'awd', engine: 'v12', gears: 7, grip: 1.35, braking: 12.5,
    rows: [[-0.2, 2, 0.3]], seatSide: 0.38, doors: 2, price: 38000000, rarity: 0.04, spawn: { traffic: 0.08, parked: 0.1, night: 2 },
    colors: [0xff3d71, 0xf2b90c, 0x2de2e6, 0x15a05a, 0xf26a0c, 0x111114, 0xf4f4f2, 0x7b2fbf], districts: ['central', 'neon', 'hills'], flags: { nitro: true, scissorDoors: true },
  }),
  def('muscle', 'イワオ', 'ゴウ', 'car', 'muscle', [4.9, 1.92, 1.36], 1690, 248, 6.1, {
    wheelbase: 2.86, overhangF: 0.9, wheelRadius: 0.35, tyreW: 0.27, clearance: 0.13, drive: 'rwd', engine: 'v8', gears: 6, grip: 0.95,
    rows: [[-0.25, 2, 0.38], [-1.05, 2, 0.36]], doors: 2, price: 6200000, rarity: 0.2, spawn: { traffic: 0.25, parked: 0.3, night: 1.5 },
    colors: [0x111114, 0xd8231c, 0xf2b90c, 0x1f6fd6, 0x2f4f3a, 0xf26a0c, 0xf4f4f2], livery: { c2: 0x111114 }, districts: ['urban', 'neon', 'suburb', 'industrial', 'desert'],
    flags: { nitro: true, racingStripes: true },
  }),
  def('suv', 'タケル', 'クロス', 'car', 'suv', [4.72, 1.88, 1.72], 1860, 198, 4.2, {
    wheelbase: 2.75, overhangF: 0.88, wheelRadius: 0.38, tyreW: 0.24, clearance: 0.21, drive: 'awd', engine: 'v6', gears: 6, price: 4300000, rarity: 0.8,
    rows: [[0.05, 2, 0.6], [-0.85, 2, 0.62]], spawn: { traffic: 0.8, parked: 0.8 }, colors: PALETTES.common.concat(PALETTES.luxury), flags: { roofRails: true },
  }),
  def('offroad', 'タケル', 'ガンテツ', 'car', 'offroad', [4.45, 1.9, 1.92], 2080, 168, 3.9, {
    wheelbase: 2.6, overhangF: 0.78, wheelRadius: 0.42, tyreW: 0.27, clearance: 0.27, drive: 'awd', engine: 'diesel', gears: 5, grip: 1.1,
    rows: [[0.0, 2, 0.74], [-0.92, 2, 0.76]], price: 5400000, rarity: 0.35, spawn: { traffic: 0.35, parked: 0.4 },
    colors: [0x6e7e4d, 0xf4f4f2, 0x111114, 0xb9a27c, 0x8a3a20, 0x2a4f6e, 0x5f656d], districts: ['rural', 'mountain', 'suburb', 'hills', 'farm', 'desert', 'beach'],
    flags: { offroad: true, spareWheel: true, snorkel: true },
  }),
  def('pickup', 'イワオ', 'トラッカ', 'truck', 'pickup', [5.32, 1.9, 1.82], 2080, 178, 3.8, {
    wheelbase: 3.1, overhangF: 0.92, wheelRadius: 0.4, tyreW: 0.26, clearance: 0.24, drive: 'awd', engine: 'diesel', gears: 6,
    rows: [[0.55, 2, 0.74], [-0.35, 2, 0.74]], price: 4400000, rarity: 0.5, spawn: { traffic: 0.5, parked: 0.6 },
    colors: PALETTES.utility, districts: ['rural', 'industrial', 'suburb', 'farm', 'desert', 'port', 'mountain'], flags: { cargo: true, offroad: true },
  }),
  def('van', 'ホシノ', 'キャリバン', 'car', 'van', [4.7, 1.7, 1.99], 1880, 150, 3.0, {
    wheelbase: 2.57, overhangF: 0.55, wheelRadius: 0.31, tyreW: 0.19, clearance: 0.17, drive: 'rwd', engine: 'diesel', gears: 5,
    rows: [[1.25, 2, 0.82], [0.1, 2, 0.8]], doors: 3, price: 3300000, rarity: 0.75, spawn: { traffic: 0.8, parked: 0.8, night: 0.5, hours: [5, 22] },
    colors: PALETTES.work, districts: ['urban', 'central', 'residential', 'industrial', 'suburb', 'oldtown', 'port'], flags: { cargo: true, slidingDoors: true, commercial: true },
  }),
  def('minivan', 'ミヤビ', 'ダンラン', 'car', 'minivan', [4.8, 1.82, 1.86], 1760, 178, 3.6, {
    wheelbase: 2.86, overhangF: 0.88, wheelRadius: 0.33, tyreW: 0.21, clearance: 0.16, engine: 'i4', gears: 6,
    rows: [[0.55, 2, 0.66], [-0.4, 2, 0.68], [-1.3, 2, 0.66]], doors: 4, price: 3900000, rarity: 0.85, spawn: { traffic: 0.9, parked: 1 },
    colors: PALETTES.common.concat(PALETTES.pastel.slice(0, 4)), flags: { slidingDoors: true },
  }),
  def('taxi', 'ミヤビ', 'コンフォ', 'car', 'taxi', [4.7, 1.7, 1.52], 1430, 175, 3.9, {
    name: 'ムゲン交通タクシー', wheelbase: 2.7, overhangF: 0.88, wheelRadius: 0.32, tyreW: 0.2, clearance: 0.15, drive: 'rwd', engine: 'i4', gears: 5,
    rows: [[0.05, 2, 0.48], [-0.82, 3, 0.5]], price: 2800000, rarity: 0.6, spawn: { traffic: 0.8, parked: 0.4, night: 1.6 },
    colors: [0xf2b90c, 0x1f5f3f, 0x111114, 0xf4f4f2, 0x2b5ea8], livery: { c2: 0xf4f4f2, c3: 0xff3d71 }, districts: ['urban', 'central', 'neon', 'oldtown', 'beach', 'airport'],
    flags: { taxi: true, roofSign: 0xfff1c4, commercial: true },
  }),
  def('police', 'ミヤビ', 'ルミエ パトロール', 'car', 'police', [4.9, 1.8, 1.48], 1580, 228, 5.6, {
    name: '無限県警 パトカー', wheelbase: 2.85, overhangF: 0.9, wheelRadius: 0.33, tyreW: 0.23, clearance: 0.14, drive: 'rwd', engine: 'v8', gears: 6, grip: 1.15, braking: 11,
    rows: [[0.05, 2, 0.48], [-0.85, 2, 0.5]], price: 0, rarity: 0, spawn: { traffic: 0.05, parked: 0.05 },
    colors: [0xf4f4f2], livery: { c2: 0x0e0f11, c3: 0xd8231c }, districts: CITY, flags: { emergency: 'police', siren: true, twoTone: 0x0e0f11 },
  }),
  def('police_suv', 'タケル', 'クロス パトロール', 'car', 'police_suv', [4.85, 1.9, 1.78], 2050, 208, 5.0, {
    name: '無限県警 パトロールSUV', wheelbase: 2.8, overhangF: 0.9, wheelRadius: 0.38, tyreW: 0.24, clearance: 0.21, drive: 'awd', engine: 'v8', gears: 6,
    rows: [[0.05, 2, 0.6], [-0.85, 2, 0.62]], price: 0, rarity: 0, spawn: { traffic: 0.03, parked: 0.03 },
    colors: [0xf4f4f2], livery: { c2: 0x0e0f11, c3: 0xd8231c }, districts: EVERYWHERE, flags: { emergency: 'police', siren: true, twoTone: 0x0e0f11, offroad: true },
  }),
  def('swat_van', 'オオクマ', 'ガード', 'truck', 'swat', [6.99, 2.3, 2.9], 7200, 125, 2.5, {
    name: '機動隊 輸送車', wheelbase: 3.85, overhangF: 1.15, wheelRadius: 0.44, tyreW: 0.24, clearance: 0.26, drive: 'rwd', engine: 'truck', gears: 6, braking: 7,
    rows: [[2.4, 2, 1.12], [1.1, 2, 1.1], [0.2, 2, 1.1], [-0.7, 2, 1.1], [-1.6, 2, 1.1]], seatSide: 0.55, doors: 2, price: 0, rarity: 0, spawn: { traffic: 0, parked: 0 },
    axles: [axle(2.35, 1.95, 0.44, 0.24, 1, false), axle(-1.5, 1.72, 0.44, 0.22, 0, true, true)],
    colors: [0x1d2c4d], livery: { c2: 0xe9e9e6, c3: 0xf2c40c }, districts: CITY, flags: { emergency: 'police', siren: true, armored: true },
  }),
  def('ambulance', 'ミヤビ', 'キュウメイ', 'truck', 'ambulance', [5.65, 1.89, 2.49], 3050, 170, 3.5, {
    name: '救急車', wheelbase: 3.11, overhangF: 0.72, wheelRadius: 0.34, tyreW: 0.21, clearance: 0.19, drive: 'rwd', engine: 'v6', gears: 5,
    rows: [[1.7, 2, 0.88], [-0.3, 2, 0.88], [-1.3, 1, 0.88]], seatSide: 0.4, doors: 4, price: 0, rarity: 0, spawn: { traffic: 0.03, parked: 0.03 },
    colors: [0xf4f4f2], livery: { c2: 0xd8231c, c3: 0xd8231c }, districts: EVERYWHERE, flags: { emergency: 'medic', siren: true, stripe: 0xd8231c },
  }),
  def('fire_truck', 'オオクマ', 'ヒケシ', 'truck', 'firetruck', [8.4, 2.49, 3.3], 12800, 125, 2.3, {
    name: '消防はしご車', wheelbase: 4.4, overhangF: 1.3, wheelRadius: 0.5, tyreW: 0.28, clearance: 0.3, drive: 'rwd', engine: 'truck', gears: 6, braking: 6,
    rows: [[2.95, 2, 1.32], [1.95, 2, 1.32]], seatSide: 0.55, doors: 4, price: 0, rarity: 0, spawn: { traffic: 0.01, parked: 0.01 },
    axles: [axle(2.9, 2.05, 0.5, 0.28, 1, false), axle(-1.5, 1.85, 0.5, 0.26, 0, true, true)],
    colors: [0xc8201c], livery: { c2: 0xe9e9e6, c3: 0xc9cdd3 }, districts: EVERYWHERE, flags: { emergency: 'fire', siren: true, waterCannon: true, ladder: true },
  }),
  def('bus', 'ツバサ', 'シティ', 'bus', 'bus', [10.5, 2.49, 3.05], 10200, 100, 1.7, {
    name: 'ムゲン市バス', wheelbase: 5.3, overhangF: 2.35, wheelRadius: 0.48, tyreW: 0.28, clearance: 0.3, drive: 'rwd', engine: 'bus', gears: 6, braking: 6,
    rows: [[4.0, 1, 1.05], [2.4, 2, 1.0], [1.4, 2, 1.0], [-0.2, 2, 1.25], [-1.1, 2, 1.25], [-2.0, 2, 1.25], [-2.9, 2, 1.25], [-3.8, 3, 1.3]], seatSide: 0.7,
    doors: 2, price: 22000000, rarity: 0.3, spawn: { traffic: 0.35, parked: 0.1, hours: [5.5, 23.5] },
    axles: [axle(2.9, 2.08, 0.48, 0.28, 1, false), axle(-2.4, 1.86, 0.48, 0.26, 0, true, true)],
    colors: [0x2f8f5a], livery: { c2: 0xf4f4f2, c3: 0x123a2a }, districts: CITY.concat(['airport']), flags: { routeDisplay: true },
  }),
  def('box_truck', 'オオクマ', 'ハヤテ', 'truck', 'boxtruck', [6.5, 2.2, 3.0], 5200, 118, 2.2, {
    name: 'オオクマ ハヤテ 配送車', wheelbase: 3.4, overhangF: 1.1, wheelRadius: 0.42, tyreW: 0.22, clearance: 0.24, drive: 'rwd', engine: 'truck', gears: 6, braking: 6.5,
    rows: [[2.3, 2, 1.15]], seatSide: 0.5, doors: 2, price: 5800000, rarity: 0.5, spawn: { traffic: 0.55, parked: 0.5, night: 0.4, hours: [4, 23] },
    axles: [axle(2.15, 1.8, 0.42, 0.22, 1, false), axle(-1.25, 1.62, 0.42, 0.2, 0, true, true)],
    colors: [0xf4f4f2, 0xe3e1d8, 0x2b5ea8, 0x3c6e47], livery: { c2: 0xdfe2e5, c3: 0x1f4fa8 }, districts: ['urban', 'central', 'industrial', 'suburb', 'port', 'residential'],
    flags: { cargo: true, commercial: true },
  }),
  def('semi', 'オオクマ', 'ギガント', 'truck', 'semi', [6.9, 2.49, 3.4], 9200, 118, 1.9, {
    name: 'オオクマ ギガント トラクター', wheelbase: 3.9, overhangF: 1.35, wheelRadius: 0.52, tyreW: 0.3, clearance: 0.32, drive: 'rwd', engine: 'truck', gears: 12, braking: 6,
    rows: [[2.3, 2, 1.45]], seatSide: 0.6, doors: 2, price: 16000000, rarity: 0.25, spawn: { traffic: 0.25, parked: 0.2, night: 1.2 },
    axles: [axle(2.1, 2.08, 0.52, 0.3, 1, false), axle(-1.2, 1.86, 0.52, 0.28, 0, true, true), axle(-2.55, 1.86, 0.52, 0.28, 0, true, true)],
    colors: [0xd8231c, 0xf4f4f2, 0x1f6fd6, 0x111114, 0xf2b90c, 0x15a05a], livery: { c2: 0xc9cdd3, c3: 0x111114 }, districts: ['industrial', 'port', 'rural', 'airport'],
    flags: { cargo: true, commercial: true, fifthWheel: true, wheels: 10 },
  }),
  def('garbage_truck', 'オオクマ', 'キレイ', 'truck', 'garbage', [6.1, 2.0, 2.7], 7400, 100, 1.9, {
    name: 'ごみ収集車', wheelbase: 3.35, overhangF: 1.0, wheelRadius: 0.42, tyreW: 0.22, clearance: 0.26, drive: 'rwd', engine: 'truck', gears: 6, braking: 6.5,
    rows: [[2.1, 2, 1.12]], seatSide: 0.46, doors: 2, price: 7600000, rarity: 0.15, spawn: { traffic: 0.2, parked: 0.15, night: 0.2, hours: [5, 14] },
    axles: [axle(2.05, 1.66, 0.42, 0.22, 1, false), axle(-1.3, 1.52, 0.42, 0.2, 0, true, true)],
    colors: [0x2f6fb8], livery: { c2: 0xf4f4f2, c3: 0x123a73 }, districts: CITY, flags: { cargo: true, beacon: true, commercial: true },
  }),
  def('tow_truck', 'オオクマ', 'ツナグ', 'truck', 'tow', [6.3, 2.1, 2.7], 5400, 125, 2.4, {
    name: 'レッカー車', wheelbase: 3.4, overhangF: 1.05, wheelRadius: 0.42, tyreW: 0.22, clearance: 0.26, drive: 'rwd', engine: 'truck', gears: 6, braking: 7,
    rows: [[2.1, 2, 1.12]], seatSide: 0.46, doors: 2, price: 6400000, rarity: 0.12, spawn: { traffic: 0.12, parked: 0.1 },
    axles: [axle(2.1, 1.74, 0.42, 0.22, 1, false), axle(-1.3, 1.6, 0.42, 0.2, 0, true, true)],
    colors: [0xf2b90c, 0xf4f4f2, 0xd8231c], livery: { c2: 0x111114, c3: 0x111114 }, districts: EVERYWHERE, flags: { hook: true, beacon: true, commercial: true },
  }),
  def('limo', 'ミヤビ', 'エンペラ', 'car', 'limo', [6.9, 1.9, 1.48], 2500, 190, 3.4, {
    name: 'ミヤビ エンペラ リムジン', wheelbase: 4.55, overhangF: 0.98, wheelRadius: 0.35, tyreW: 0.24, clearance: 0.14, drive: 'rwd', engine: 'v12', gears: 8,
    rows: [[1.05, 2, 0.48], [-0.6, 2, 0.5], [-1.75, 2, 0.5]], doors: 4, price: 18000000, rarity: 0.04, spawn: { traffic: 0.05, parked: 0.05, night: 2 },
    colors: [0x0f1012, 0xf4f4f2, 0x2b2d31], districts: ['central', 'neon', 'hills', 'airport'], flags: { luxury: true },
  }),
  def('monster_truck', 'オニガワラ', 'キング', 'truck', 'monster', [5.4, 3.0, 3.35], 4600, 140, 4.6, {
    name: 'モンスタートラック「鬼瓦」', wheelbase: 3.1, overhangF: 1.1, wheelRadius: 0.85, tyreW: 0.7, clearance: 1.05, track: 2.35, drive: 'awd', engine: 'v8', gears: 4, grip: 1.15,
    rows: [[0.45, 2, 2.0]], doors: 2, price: 21000000, rarity: 0.01, spawn: { traffic: 0, parked: 0.01 },
    colors: [0x15a05a, 0xd8231c, 0x111114, 0xf2b90c, 0x7b2fbf, 0x2de2e6], livery: { c2: 0x111114, c3: 0xff3d71 }, districts: ['desert', 'rural', 'industrial'],
    flags: { monster: true, offroad: true, nitro: true },
  }),
  def('buggy', 'スナアラシ', 'デューン', 'car', 'buggy', [3.45, 1.85, 1.55], 640, 145, 5.4, {
    name: 'サンドバギー', wheelbase: 2.35, overhangF: 0.5, wheelRadius: 0.37, rearRadius: 0.4, tyreW: 0.27, clearance: 0.3, track: 1.55, drive: 'rwd', engine: 'single', gears: 5, grip: 1.1,
    rows: [[-0.3, 2, 0.52]], seatSide: 0.34, doors: 0, price: 1900000, rarity: 0.1, spawn: { traffic: 0.05, parked: 0.15 },
    colors: [0xf26a0c, 0xf2b90c, 0x15a05a, 0xd8231c, 0x2de2e6], districts: ['desert', 'beach', 'rural'], flags: { openTop: true, noDoors: true, offroad: true },
  }),
  def('go_kart', 'チビスピード', 'K1', 'car', 'kart', [2.0, 1.35, 0.62], 165, 95, 5.2, {
    name: 'ゴーカート', wheelbase: 1.06, overhangF: 0.42, wheelRadius: 0.135, rearRadius: 0.14, tyreW: 0.13, clearance: 0.04, track: 1.12, drive: 'rwd', engine: 'kart', gears: 1, grip: 1.3,
    seats: [{ x: 0, y: 0.02, z: -0.2, role: 'driver', h: 0.14 }], doors: 0, price: 380000, rarity: 0.02, spawn: { traffic: 0, parked: 0.02 },
    colors: [0xff3d71, 0x2de2e6, 0xf2b90c, 0x15a05a, 0x1f6fd6], districts: ['beach', 'suburb', 'urban'], flags: { openTop: true, noDoors: true },
  }),
  def('tractor', 'ミノリ', 'T60', 'truck', 'tractor', [3.85, 1.95, 2.6], 3300, 40, 1.5, {
    name: 'ミノリ トラクター', wheelbase: 2.2, overhangF: 0.75, wheelRadius: 0.44, rearRadius: 0.74, tyreW: 0.26, clearance: 0.45, track: 1.55, drive: 'awd', engine: 'tractor', gears: 8, grip: 1.15, braking: 6,
    axles: [axle(0.98, 1.5, 0.44, 0.26, 1, true), axle(-1.22, 1.55, 0.74, 0.42, 0, true)],
    seats: [{ x: 0, y: 0.86, z: -0.85, role: 'driver', h: 1.16 }], doors: 1, price: 4600000, rarity: 0.15, spawn: { traffic: 0.05, parked: 0.3, night: 0.1, hours: [6, 19] },
    colors: [0xd8231c, 0x2f8f3a, 0x2b5ea8, 0xf26a0c], districts: ['farm', 'rural'], flags: { openTop: false, offroad: true },
  }),
  def('forklift', 'モチアゲ', 'FL25', 'truck', 'forklift', [3.05, 1.18, 2.15], 3700, 22, 1.6, {
    name: 'フォークリフト', wheelbase: 1.55, overhangF: 0.95, wheelRadius: 0.3, rearRadius: 0.24, tyreW: 0.2, clearance: 0.12, track: 0.98, drive: 'fwd', engine: 'diesel', gears: 2, braking: 6,
    axles: [axle(0.58, 0.96, 0.3, 0.2, 0, true), axle(-0.97, 0.92, 0.24, 0.17, -1, false)],
    seats: [{ x: 0, y: 0.6, z: -0.42, role: 'driver', h: 0.9 }], doors: 0, price: 2200000, rarity: 0.1, spawn: { traffic: 0, parked: 0.3, night: 0.1 },
    colors: [0xf2b90c, 0xf26a0c, 0xd8231c], districts: ['industrial', 'port'], flags: { openTop: true, noDoors: true, rearSteer: true, forks: true },
  }),

  // ---- two-wheelers -----------------------------------------------------------------------------
  def('motorcycle', 'カゼノ', 'CB-R 400', 'bike', 'motorcycle', [2.08, 0.76, 1.12], 192, 208, 7.2, {
    wheelbase: 1.42, overhangF: 0.32, wheelRadius: 0.3, tyreW: 0.16, clearance: 0.14, drive: 'rwd', engine: 'moto', gears: 6, braking: 10,
    axles: [axle(0.72, 0, 0.3, 0.12, 1, false), axle(-0.7, 0, 0.3, 0.16, 0, true)],
    seats: [{ x: 0, y: 0.24, z: -0.2, role: 'driver', h: 0.8 }, { x: 0, y: 0.3, z: -0.6, role: 'passenger', h: 0.86 }], doors: 0, price: 890000, rarity: 0.4,
    spawn: { traffic: 0.35, parked: 0.6, night: 1.3 }, colors: PALETTES.bright, districts: EVERYWHERE, flags: { noDoors: true, openTop: true, wheelie: true },
  }),
  def('scooter', 'コマメ', 'チョイノリ', 'bike', 'scooter', [1.78, 0.68, 1.12], 104, 82, 3.4, {
    name: 'コマメ チョイノリ 50', wheelbase: 1.24, overhangF: 0.3, wheelRadius: 0.24, tyreW: 0.11, clearance: 0.12, drive: 'rwd', engine: 'scooter', gears: 1, braking: 7,
    axles: [axle(0.62, 0, 0.24, 0.1, 1, false), axle(-0.62, 0, 0.24, 0.11, 0, true)],
    seats: [{ x: 0, y: 0.2, z: -0.25, role: 'driver', h: 0.76 }], doors: 0, price: 198000, rarity: 0.85, spawn: { traffic: 0.6, parked: 1.2 },
    colors: PALETTES.pastel.concat([0xd8231c, 0x111114]), livery: { c2: 0xf4f4f2 }, districts: CITY, flags: { noDoors: true, openTop: true, basket: false },
  }),
  def('dirt_bike', 'カゼノ', 'XR 250', 'bike', 'dirtbike', [2.15, 0.82, 1.24], 118, 138, 6.4, {
    name: 'カゼノ XR 250 オフロード', wheelbase: 1.45, overhangF: 0.34, wheelRadius: 0.36, rearRadius: 0.34, tyreW: 0.12, clearance: 0.3, drive: 'rwd', engine: 'single', gears: 6, grip: 1.1,
    axles: [axle(0.74, 0, 0.36, 0.09, 1, false), axle(-0.71, 0, 0.34, 0.12, 0, true)],
    seats: [{ x: 0, y: 0.36, z: -0.18, role: 'driver', h: 0.92 }], doors: 0, price: 640000, rarity: 0.15, spawn: { traffic: 0.08, parked: 0.2 },
    colors: [0xd8231c, 0xf2b90c, 0x15a05a, 0x1f6fd6, 0xf26a0c, 0xf4f4f2], districts: ['rural', 'mountain', 'desert', 'beach', 'farm'],
    flags: { noDoors: true, openTop: true, offroad: true, wheelie: true },
  }),
  def('bicycle', 'サクラ', 'ママチャリ', 'bicycle', 'bicycle', [1.8, 0.58, 1.08], 18, 32, 2.2, {
    name: 'サクラ ママチャリ', wheelbase: 1.12, overhangF: 0.34, wheelRadius: 0.33, tyreW: 0.045, clearance: 0.27, drive: 'rwd', engine: 'none', gears: 3, braking: 5.5,
    axles: [axle(0.56, 0, 0.33, 0.045, 1, false), axle(-0.56, 0, 0.33, 0.045, 0, true)],
    seats: [{ x: 0, y: 0.34, z: -0.24, role: 'driver', h: 0.9 }], doors: 0, price: 28000, rarity: 0.7, spawn: { traffic: 0.3, parked: 1.4 },
    colors: [0xf4f4f2, 0x111114, 0xd8231c, 0x9fc7a8, 0xc9d7ea, 0xf2c6c2, 0x7b8a99], districts: CITY.concat(['rural', 'farm']),
    // pedal power: no nitro, lights, radio or handbrake (the touch layout / HUD read these)
    flags: { noDoors: true, openTop: true, silent: true, basket: true, noBoost: true, noLights: true, noRadio: true, noHandbrake: true },
  }),

  // ---- boats (models: models_special.js) ----------------------------------------------------
  def('speedboat', 'ナミカゼ', 'トビウオ', 'boat', 'speedboat', [7.2, 2.4, 1.7], 1700, 110, 5.2, {
    name: 'スピードボート「飛魚」', axles: [], seats: [{ x: -0.45, y: 0.5, z: 0.1, role: 'driver', h: 1.12 }, { x: 0.45, y: 0.5, z: 0.05, role: 'passenger', h: 0.92 }, { x: -0.45, y: 0.5, z: -2.4, role: 'passenger', h: 0.98 }, { x: 0.45, y: 0.5, z: -2.4, role: 'passenger', h: 0.98 }], doors: 0, engine: 'outboard', price: 9800000, rarity: 0.5,
    colors: PALETTES.boat, districts: ['water'], spawn: { traffic: 0.4, parked: 0.6 }, flags: { noDoors: true, openTop: true },
  }),
  def('jetski', 'ナミカゼ', 'スプラッシュ', 'boat', 'jetski', [3.1, 1.2, 1.1], 320, 100, 6.5, {
    name: '水上バイク', axles: [], seats: [{ x: 0, y: 0.42, z: -0.3, role: 'driver', h: 0.98 }, { x: 0, y: 0.44, z: -0.8, role: 'passenger', h: 1.0 }], doors: 0, engine: 'jetski',
    price: 1900000, rarity: 0.5, colors: PALETTES.bright, districts: ['water'], spawn: { traffic: 0.3, parked: 0.4 }, flags: { noDoors: true, openTop: true, ride: true },
  }),
  def('fishing_boat', 'ハマ造船', 'タイリョウ', 'boat', 'fishing', [10.5, 3.2, 3.4], 7800, 44, 1.6, {
    name: '漁船「大漁丸」', axles: [], seats: [{ x: 0, y: 1.1, z: 0.7, role: 'driver', h: 1.1 }, { x: 0.95, y: 0.98, z: -2.2, role: 'passenger', h: 1.4 }, { x: -0.95, y: 0.98, z: -2.2, role: 'passenger', h: 1.4 }], doors: 0, engine: 'marine', price: 12000000, rarity: 0.5,
    colors: [0xf4f4f2, 0x2b6ea8], districts: ['water'], spawn: { traffic: 0.3, parked: 0.8 }, flags: { noDoors: true },
  }),
  def('yacht', 'ハマ造船', 'シラナミ', 'boat', 'yacht', [17, 4.6, 5.2], 24000, 62, 1.9, {
    name: 'クルーザー「白波」', axles: [],
    seats: [{ x: -0.5, y: 3.95, z: -0.2, role: 'driver', h: 4.55 }, { x: 0.75, y: 3.95, z: -0.1, role: 'passenger', h: 4.37 }, { x: -0.6, y: 3.95, z: -2.35, role: 'passenger', h: 4.4 }, { x: 0.6, y: 3.95, z: -2.35, role: 'passenger', h: 4.4 }, { x: -0.9, y: 1.15, z: -7.3, role: 'passenger', h: 1.67 }, { x: 0.9, y: 1.15, z: -7.3, role: 'passenger', h: 1.67 }], doors: 0, engine: 'marine', price: 180000000, rarity: 0.08,
    colors: [0xf4f4f2], districts: ['water'], spawn: { traffic: 0.1, parked: 0.3 }, flags: { noDoors: true, luxury: true },
  }),

  // ---- aircraft (models: models_special.js) -------------------------------------------------
  def('helicopter', 'ソラノ', 'ハヤブサ', 'heli', 'heli', [10.2, 2.4, 3.2], 1900, 230, 6.0, {
    name: 'ヘリコプター「はやぶさ」', axles: [], seats: [{ x: -0.38, y: 0.72, z: 1.55, role: 'driver', h: 1.1 }, { x: 0.38, y: 0.72, z: 1.55, role: 'passenger', h: 1.1 }, { x: -0.38, y: 0.72, z: 0.2, role: 'passenger', h: 1.12 }, { x: 0.38, y: 0.72, z: 0.2, role: 'passenger', h: 1.12 }], doors: 2, engine: 'heli', price: 85000000, rarity: 0.4, colors: PALETTES.air, districts: ['air'],
    spawn: { traffic: 0.2, parked: 0.5 }, flags: {},
  }),
  def('police_heli', 'ソラノ', 'ハヤブサ', 'heli', 'heli', [10.2, 2.4, 3.2], 2000, 240, 6.4, {
    name: '無限県警 ヘリ', axles: [], seats: [{ x: -0.38, y: 0.72, z: 1.55, role: 'driver', h: 1.1 }, { x: 0.38, y: 0.72, z: 1.55, role: 'passenger', h: 1.1 }, { x: -0.38, y: 0.72, z: 0.2, role: 'passenger', h: 1.12 }, { x: 0.38, y: 0.72, z: 0.2, role: 'passenger', h: 1.12 }], doors: 2, engine: 'heli', price: 0, rarity: 0, colors: [0x1d3f7a], livery: { c2: 0xf4f4f2 }, districts: ['air'],
    spawn: { traffic: 0, parked: 0 }, flags: { emergency: 'police', searchlight: true, siren: true },
  }),
  def('news_heli', 'ソラノ', 'ハヤブサ', 'heli', 'heli', [10.2, 2.4, 3.2], 1900, 225, 6.0, {
    name: '報道ヘリ', axles: [], seats: [{ x: -0.38, y: 0.72, z: 1.55, role: 'driver', h: 1.1 }, { x: 0.38, y: 0.72, z: 1.55, role: 'passenger', h: 1.1 }, { x: -0.38, y: 0.72, z: 0.2, role: 'passenger', h: 1.12 }, { x: 0.38, y: 0.72, z: 0.2, role: 'passenger', h: 1.12 }], doors: 2, engine: 'heli', price: 0, rarity: 0, colors: [0xf4f4f2], livery: { c2: 0xd43c2c }, districts: ['air'],
    spawn: { traffic: 0.05, parked: 0.1 }, flags: { news: true, stripe: 0xd43c2c },
  }),
  def('prop_plane', 'ソラノ', 'ツバメ', 'plane', 'prop', [8.3, 10.8, 2.7], 1100, 260, 5.0, {
    name: 'プロペラ機「つばめ」', wheelRadius: 0.24, clearance: 0.55, axles: [axle(2.85, 0, 0.22, 0.12, 1), axle(0.55, 2.7, 0.24, 0.14, 0)],
    seats: [{ x: -0.3, y: 0.8, z: 0.85, role: 'driver', h: 1.12 }, { x: 0.3, y: 0.8, z: 0.85, role: 'passenger', h: 1.12 }, { x: -0.3, y: 0.8, z: -0.3, role: 'passenger', h: 1.12 }, { x: 0.3, y: 0.8, z: -0.3, role: 'passenger', h: 1.12 }], doors: 2, engine: 'prop', price: 42000000, rarity: 0.4,
    colors: PALETTES.air, districts: ['air'], spawn: { traffic: 0.2, parked: 0.6 }, flags: { takeoff: 30 },
  }),
  def('jet', 'ソラノ', 'リュウセイ', 'plane', 'jet', [15.5, 14.2, 4.6], 6800, 780, 9.0, {
    name: 'ビジネスジェット「流星」', wheelRadius: 0.36, clearance: 0.9, axles: [axle(5.4, 0.26, 0.3, 0.12, 1), axle(-0.8, 3.2, 0.36, 0.2, 0)],
    seats: [{ x: -0.42, y: 1.28, z: 4.3, role: 'driver', h: 1.68 }, { x: 0.42, y: 1.28, z: 4.3, role: 'passenger', h: 1.68 }, { x: -0.45, y: 1.28, z: 2.4, role: 'passenger', h: 1.7 }, { x: 0.45, y: 1.28, z: 2.4, role: 'passenger', h: 1.7 }, { x: -0.45, y: 1.28, z: 0.9, role: 'passenger', h: 1.7 }, { x: 0.45, y: 1.28, z: 0.9, role: 'passenger', h: 1.7 }, { x: -0.45, y: 1.28, z: -0.6, role: 'passenger', h: 1.7 }, { x: 0.45, y: 1.28, z: -0.6, role: 'passenger', h: 1.7 }, { x: -0.45, y: 1.28, z: -2.1, role: 'passenger', h: 1.7 }, { x: 0.45, y: 1.28, z: -2.1, role: 'passenger', h: 1.7 }], doors: 1, engine: 'jet',
    price: 980000000, rarity: 0.08, colors: [0xf4f4f2], districts: ['air'], spawn: { traffic: 0.05, parked: 0.3 }, flags: { takeoff: 55 },
  }),
  def('seaplane', 'ソラノ', 'カモメ', 'plane', 'prop', [9.0, 11.4, 3.3], 1500, 240, 4.6, {
    name: '水上飛行機「かもめ」', wheelRadius: 0.2, clearance: 0.95, axles: [axle(2.3, 2.6, 0.2, 0.1, 1), axle(0.0, 2.6, 0.2, 0.1, 0)],
    seats: [{ x: -0.3, y: 1.16, z: 0.85, role: 'driver', h: 1.5 }, { x: 0.3, y: 1.16, z: 0.85, role: 'passenger', h: 1.5 }, { x: -0.3, y: 1.16, z: -0.3, role: 'passenger', h: 1.5 }, { x: 0.3, y: 1.16, z: -0.3, role: 'passenger', h: 1.5 }], doors: 2, engine: 'prop', price: 56000000, rarity: 0.15,
    colors: PALETTES.air, districts: ['air', 'water'], spawn: { traffic: 0.1, parked: 0.3 }, flags: { floats: true, amphibious: true, takeoff: 28 },
  }),

  // ---- military / special (models: models_special.js) ---------------------------------------
  def('tank', '陸上防衛隊', 'テツギュウ', 'tank', 'tank', [7.4, 3.4, 2.5], 44000, 62, 2.4, {
    name: '戦車「鉄牛」', clearance: 0.45, axles: [], seats: [{ x: 0, y: 0.72, z: 2.3, role: 'driver', h: 1.1 }, { x: 0, y: 1.25, z: -0.3, role: 'gunner', h: 1.65 }], doors: 0, engine: 'tank',
    price: 0, rarity: 0, colors: PALETTES.military, districts: ['military'], spawn: { traffic: 0, parked: 0.05 }, flags: { armored: true, cannon: true, noDoors: true, hatch: true },
  }),
  def('apc', '陸上防衛隊', 'イワガメ', 'tank', 'apc', [6.6, 2.8, 2.5], 14500, 95, 2.8, {
    name: '装甲車「岩亀」', wheelRadius: 0.55, clearance: 0.5,
    axles: [axle(2.1, 2.3, 0.55, 0.38, 1, true), axle(0.85, 2.3, 0.55, 0.38, 1, true), axle(-0.75, 2.3, 0.55, 0.38, 0, true), axle(-2.0, 2.3, 0.55, 0.38, 0, true)],
    seats: [{ x: -0.5, y: 1.0, z: 1.55, role: 'driver', h: 1.35 }, { x: 0, y: 1.0, z: 0.2, role: 'gunner', h: 1.62 }, { x: -0.5, y: 0.75, z: -1.3, role: 'passenger', h: 1.2 }, { x: 0.5, y: 0.75, z: -1.3, role: 'passenger', h: 1.2 },
      { x: -0.5, y: 0.75, z: -2.35, role: 'passenger', h: 1.2 }, { x: 0.5, y: 0.75, z: -2.35, role: 'passenger', h: 1.2 }],
    doors: 0, engine: 'tank', price: 0, rarity: 0, colors: PALETTES.military, districts: ['military'], spawn: { traffic: 0, parked: 0.05 },
    flags: { armored: true, wheels: 8, noDoors: true, hatch: true, amphibious: true },
  }),
  def('hover_car', 'ミライ技研', 'ミライ', 'special', 'hover', [4.5, 1.95, 1.35], 1200, 280, 7.5, {
    name: 'ホバーカー「未来」', clearance: 0.1, axles: [], seats: [{ x: -0.4, y: 0.35, z: -0.15, role: 'driver', h: 0.5 }, { x: 0.4, y: 0.35, z: -0.15, role: 'passenger', h: 0.5 }], doors: 2, engine: 'hover', price: 250000000, rarity: 0.01, colors: PALETTES.bright, districts: ['central', 'neon'],
    spawn: { traffic: 0, parked: 0.01 }, flags: { controller: 'heli', hover: true },
  }),
  def('ufo', '???', 'UFO', 'special', 'ufo', [6.4, 6.4, 2.9], 2500, 420, 14, {
    name: 'UFO', clearance: 0.5, axles: [], seats: [{ x: 0, y: 1.74, z: 0, role: 'driver', h: 1.95 }], doors: 1, engine: 'ufo', price: 0, rarity: 0, colors: [0xbfc6cf], districts: ['air'],
    spawn: { traffic: 0, parked: 0 }, flags: { controller: 'heli', hover: true, noDoors: true, tractorBeam: true },
  }),
];

/** Model-only definitions that are not spawnable as drivable vehicles on their own. */
const extra = [
  def('trailer', 'オオクマ', 'カーゴトレーラー', 'truck', 'trailer', [12.2, 2.49, 3.8], 6800, 100, 0.1, {
    name: 'カーゴトレーラー', wheelbase: 7.4, overhangF: 1.4, wheelRadius: 0.5, tyreW: 0.28, clearance: 0.35, drive: 'rwd', engine: 'none',
    axles: [axle(-3.75, 1.86, 0.5, 0.28, 0, false, true), axle(-5.05, 1.86, 0.5, 0.28, 0, false, true)],
    seats: [], doors: 2, price: 0, rarity: 0, spawn: { traffic: 0, parked: 0.1 }, colors: [0xdfe2e5, 0xf4f4f2, 0x2b5ea8, 0xd8231c], livery: { c2: 0xc9cdd3, c3: 0x1f4fa8 },
    districts: ['industrial', 'port'], flags: { trailer: true, cargo: true, kingpinZ: 4.9 },
  }),
];

/** @type {Record<string, object>} vehicle definitions by id */
export const VEHICLE_DEFS = {};
for (let i = 0; i < list.length; i++) VEHICLE_DEFS[list[i].id] = list[i];
for (let i = 0; i < extra.length; i++) VEHICLE_DEFS[extra[i].id] = extra[i];

/** Every drivable vehicle id, in catalogue order (ARCHITECTURE §10.1). */
export const VEHICLE_IDS = list.map((d) => d.id);

/** Model-only ids (trailers): createVehicleModel works, they are not in VEHICLE_IDS. */
export const EXTRA_IDS = extra.map((d) => d.id);

/** Every vehicle class of ARCHITECTURE §10.1. */
export const VEHICLE_CLASSES = ['car', 'truck', 'bus', 'bike', 'bicycle', 'boat', 'heli', 'plane', 'tank', 'special'];

/** Classes built by models_road.js. */
export const ROAD_CLASSES = ['car', 'truck', 'bus', 'bike', 'bicycle'];

/** Ids of every road vehicle (cars, trucks, buses, two-wheelers). */
export const ROAD_IDS = VEHICLE_IDS.filter((id) => ROAD_CLASSES.indexOf(VEHICLE_DEFS[id].class) >= 0);

/**
 * vehicleInputContext(def) → G.input context for driving this vehicle
 * ('car' | 'bike' | 'boat' | 'heli' | 'plane' | 'tank').
 * @param {object} d vehicle definition
 * @returns {string}
 */
export function vehicleInputContext(d) {
  const c = (d.flags && d.flags.controller) || d.class;
  if (c === 'bike' || c === 'bicycle') return 'bike';
  if (c === 'boat' || c === 'heli' || c === 'plane' || c === 'tank') return c;
  return 'car';
}

/**
 * vehicleControllerName(def) → name of the class controller that simulates this vehicle
 * ('car' | 'bike' | 'boat' | 'heli' | 'plane' | 'tank'): `flags.controller`, else by class.
 * @param {object} d vehicle definition
 * @returns {string}
 */
export function vehicleControllerName(d) {
  if (d.flags && d.flags.controller) return d.flags.controller;
  const c = d.class;
  if (c === 'bike' || c === 'bicycle') return 'bike';
  if (c === 'boat' || c === 'heli' || c === 'plane' || c === 'tank') return c;
  return 'car';
}

/**
 * vehicleColor(def, seed) → a paint colour from the definition's palette (deterministic).
 * @param {object} d
 * @param {number} seed
 * @returns {number}
 */
export function vehicleColor(d, seed) {
  const cols = d && d.colors && d.colors.length ? d.colors : PALETTES.common;
  return cols[((seed >>> 0) * 2654435761 >>> 0) % cols.length];
}

function hourIn(h, range) {
  if (!range) return true;
  const a = range[0];
  const b = range[1];
  return a <= b ? h >= a && h < b : h >= a || h < b;
}

/**
 * spawnWeight(def, {district, hour, purpose}) → relative weight (0 = never) for ambient spawning.
 * district: a tag or an object {id, type}; purpose: 'traffic' (default) | 'parked'.
 * @param {object} d
 * @param {{district?: string|object, hour?: number, purpose?: string}} [ctx]
 * @returns {number}
 */
export function spawnWeight(d, ctx) {
  const c = ctx || {};
  const sp = d.spawn || {};
  let w = c.purpose === 'parked' ? sp.parked || 0 : sp.traffic || 0;
  if (!(w > 0)) return 0;
  w *= 0.25 + 0.75 * (d.rarity || 0);
  const h = typeof c.hour === 'number' ? c.hour : 12;
  if (!hourIn(h, sp.hours)) return 0;
  if (h >= 20 || h < 5) w *= sp.night !== undefined ? sp.night : 1;
  const dist = c.district;
  if (dist && d.districts && d.districts.length) {
    const tags = typeof dist === 'string' ? [dist] : [dist.type, dist.id, dist.biome];
    let hit = false;
    for (let i = 0; i < tags.length; i++) if (tags[i] && d.districts.indexOf(tags[i]) >= 0) hit = true;
    if (!hit) w *= 0.12;
  }
  return w;
}

/**
 * pickVehicleId(random, ctx) → a weighted random id for ambient traffic / parking.
 * random: () => [0, 1) (Math.random or an RNG's next); ctx as spawnWeight plus
 * {classes: ['car', …]} to restrict the classes (default: road classes).
 * @param {() => number} random
 * @param {object} [ctx]
 * @returns {string}
 */
export function pickVehicleId(random, ctx) {
  const c = ctx || {};
  const classes = c.classes || ROAD_CLASSES;
  let total = 0;
  const ws = [];
  for (let i = 0; i < VEHICLE_IDS.length; i++) {
    const d = VEHICLE_DEFS[VEHICLE_IDS[i]];
    const w = classes.indexOf(d.class) >= 0 ? spawnWeight(d, c) : 0;
    ws.push(w);
    total += w;
  }
  if (!(total > 0)) return 'compact';
  let r = (typeof random === 'function' ? random() : Math.random()) * total;
  for (let i = 0; i < ws.length; i++) {
    r -= ws[i];
    if (r <= 0 && ws[i] > 0) return VEHICLE_IDS[i];
  }
  return 'compact';
}

export default VEHICLE_DEFS;
