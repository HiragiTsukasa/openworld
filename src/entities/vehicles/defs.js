// MUGEN CITY — vehicle definitions (pure data, ARCHITECTURE §10.1).
//
// FOUNDATION PLACEHOLDER — the `vmodel` module owns this file later (keep ids and field names).
// Importing this module from anywhere is fine: it has no side effects and no dependencies.
//
// VEHICLE_DEFS[id] = { id, name (JP, fictional), class, dims:{length, width, height, wheelbase,
//   track, wheelRadius, groundClearance}, mass (kg), maxSpeed (m/s), accel (m/s²), braking (m/s²),
//   grip, driveType ('fwd'|'rwd'|'awd'), seats:[{x, y, z, role}], doors, price (¥), rarity (0..1,
//   1 = common), districts:[type...], colors:[hex...], flags:{...} }
//
// Model space: +Z forward, +X = the vehicle's LEFT, origin at ground centre. Right-hand drive:
// the driver sits at x < 0. Seat positions are the FLOOR point under the seat (see character.js).
// flags used by the foundation slice: body (model style), controller (overrides the class
// controller), emergency, siren, armored, amphibious, openTop, noDoors, wheels (visual count).

const KMH = 1 / 3.6;

const PAINT = {
  common: [0xf2f2f0, 0xc9ccd1, 0x23262e, 0x8d9299, 0x1d3f7a, 0xb3232b, 0x6b1f24, 0x2f5d3a, 0xd9c9a3],
  bright: [0xe0261c, 0xf2b90c, 0x1f6fd6, 0x19a05b, 0xf26a0c, 0xf2f2f0, 0x16161a, 0x7b2fbf],
  work: [0xf2f2f0, 0xd9d2c0, 0x2b5ea8, 0x9aa0a8, 0x3c6e47],
  military: [0x4b5a34, 0x5d5a44, 0x3d4435],
  boat: [0xf2f2f0, 0x1f4f8a, 0xc0392b, 0x16a3a3],
  air: [0xf2f2f0, 0xd43c2c, 0x1f4f8a, 0xf2b90c],
};

const ALL_DISTRICTS = ['urban', 'suburb', 'industrial', 'rural'];

/** seat rows for a cabin: rows = [[z, count], ...]; count 1 = driver only (centred when `centre`). */
function seatRows(width, floorY, rows, centre) {
  const seats = [];
  const side = width * 0.24;
  for (let r = 0; r < rows.length; r++) {
    const z = rows[r][0];
    const n = rows[r][1];
    if (n === 1) seats.push({ x: centre ? 0 : -side, y: floorY, z, role: seats.length === 0 ? 'driver' : 'passenger' });
    else {
      seats.push({ x: -side, y: floorY, z, role: seats.length === 0 ? 'driver' : 'passenger' });
      seats.push({ x: side, y: floorY, z, role: 'passenger' });
      if (n >= 3) seats.push({ x: 0, y: floorY, z, role: 'passenger' });
    }
  }
  return seats;
}

/**
 * def(id, name, cls, [length, width, height], mass, maxKmh, accel, o) — fills derived fields.
 * o: {wheelbase, track, wheelRadius, clearance, braking, grip, drive, seats, rows, centre, doors,
 *     price, rarity, districts, colors, flags}
 */
function def(id, name, cls, size, mass, maxKmh, accel, o) {
  o = o || {};
  const length = size[0];
  const width = size[1];
  const height = size[2];
  const wheelRadius = o.wheelRadius !== undefined ? o.wheelRadius : cls === 'truck' || cls === 'bus' ? 0.48 : 0.32;
  const groundClearance = o.clearance !== undefined ? o.clearance : wheelRadius * 0.6;
  const floorY = o.floorY !== undefined ? o.floorY : groundClearance + 0.06;
  const rows = o.rows || [[length * 0.04, 2], [-length * 0.16, 2]];
  const seats = o.seats || seatRows(width, floorY, rows, o.centre === true);
  return {
    id,
    name,
    class: cls,
    dims: {
      length,
      width,
      height,
      wheelbase: o.wheelbase !== undefined ? o.wheelbase : length * 0.6,
      track: o.track !== undefined ? o.track : width * 0.84,
      wheelRadius,
      groundClearance,
    },
    mass,
    maxSpeed: maxKmh * KMH,
    accel,
    braking: o.braking !== undefined ? o.braking : 9,
    grip: o.grip !== undefined ? o.grip : 1,
    driveType: o.drive || 'fwd',
    seats,
    doors: o.doors !== undefined ? o.doors : Math.min(4, seats.length),
    price: o.price !== undefined ? o.price : 1500000,
    rarity: o.rarity !== undefined ? o.rarity : 0.5,
    districts: o.districts || ALL_DISTRICTS,
    colors: o.colors || PAINT.common,
    flags: o.flags || {},
  };
}

const list = [
  // ---- cars -------------------------------------------------------------------------------
  def('compact', 'ホシノ ピコ', 'car', [3.75, 1.66, 1.5], 1050, 150, 3.6, { price: 1350000, rarity: 1, flags: { body: 'hatch' } }),
  def('sedan', 'ミヤビ ルミエ', 'car', [4.6, 1.78, 1.45], 1400, 180, 4.2, { price: 2600000, rarity: 1, flags: { body: 'sedan' } }),
  def('wagon', 'ホシノ ツアラ', 'car', [4.65, 1.78, 1.5], 1480, 175, 3.9, { price: 2800000, rarity: 0.8, flags: { body: 'wagon' } }),
  def('kei_car', 'コマメ ポッポ', 'car', [3.39, 1.47, 1.72], 880, 125, 2.9, { price: 1200000, rarity: 1, wheelRadius: 0.27, flags: { body: 'van' } }),
  def('kei_truck', 'コマメ ハコブ', 'truck', [3.39, 1.47, 1.78], 780, 115, 2.6, {
    price: 950000, rarity: 0.7, wheelRadius: 0.27, clearance: 0.19, drive: 'rwd', rows: [[0.3, 2]], colors: PAINT.work,
    districts: ['rural', 'industrial', 'suburb'], flags: { body: 'pickup' },
  }),
  def('sports', 'ライデン RZ', 'car', [4.3, 1.8, 1.27], 1300, 250, 6.4, {
    price: 5200000, rarity: 0.3, drive: 'rwd', grip: 1.2, braking: 11, clearance: 0.13, floorY: 0.08, rows: [[-0.1, 2]], colors: PAINT.bright, flags: { body: 'coupe' },
  }),
  def('supercar', 'ゼファロ ヴェント', 'car', [4.5, 1.98, 1.14], 1450, 330, 8.6, {
    price: 32000000, rarity: 0.05, drive: 'awd', grip: 1.35, braking: 12.5, clearance: 0.11, floorY: 0.01, rows: [[-0.05, 2]], colors: PAINT.bright,
    districts: ['urban'], flags: { body: 'wedge' },
  }),
  def('muscle', 'イワオ ゴウ', 'car', [4.85, 1.9, 1.35], 1650, 235, 6.0, {
    price: 4800000, rarity: 0.2, drive: 'rwd', grip: 0.95, floorY: 0.14, rows: [[-0.2, 2]], colors: PAINT.bright, flags: { body: 'coupe' },
  }),
  def('suv', 'ヤマト クロス', 'car', [4.7, 1.88, 1.72], 1850, 185, 4.1, {
    price: 3900000, rarity: 0.8, drive: 'awd', wheelRadius: 0.37, clearance: 0.23, flags: { body: 'suv' },
  }),
  def('offroad', 'ヤマト ガンテツ', 'car', [4.3, 1.86, 1.86], 1950, 160, 3.9, {
    price: 4400000, rarity: 0.35, drive: 'awd', wheelRadius: 0.42, clearance: 0.3, grip: 1.1, districts: ['rural', 'suburb'], flags: { body: 'suv', offroad: true },
  }),
  def('pickup', 'イワオ トラッカ', 'truck', [5.3, 1.9, 1.8], 2050, 170, 3.8, {
    price: 3600000, rarity: 0.5, drive: 'rwd', wheelRadius: 0.39, clearance: 0.27, rows: [[0.75, 2]], districts: ['rural', 'industrial', 'suburb'], flags: { body: 'pickup' },
  }),
  def('van', 'ホシノ キャリバン', 'car', [4.85, 1.88, 1.98], 1900, 155, 3.1, {
    price: 3100000, rarity: 0.7, drive: 'rwd', rows: [[1.2, 2], [0, 2]], colors: PAINT.work, flags: { body: 'van' },
  }),
  def('minivan', 'ミヤビ ダンラン', 'car', [4.8, 1.82, 1.82], 1750, 170, 3.5, {
    price: 3400000, rarity: 0.9, rows: [[1.0, 2], [-0.05, 2], [-1.0, 2]], flags: { body: 'van' },
  }),
  def('taxi', 'ムゲン交通タクシー', 'car', [4.6, 1.74, 1.52], 1420, 170, 3.9, {
    price: 2400000, rarity: 0.6, colors: [0xf2b90c, 0x1f6f4a, 0x16161a], districts: ['urban', 'suburb'], flags: { body: 'sedan', taxi: true, roofSign: 0xffe27a },
  }),
  def('police', '県警パトカー', 'car', [4.7, 1.8, 1.47], 1550, 225, 5.6, {
    price: 0, rarity: 0, drive: 'rwd', grip: 1.15, braking: 11, colors: [0xf2f2f0], flags: { body: 'sedan', emergency: 'police', siren: true, twoTone: 0x16161a },
  }),
  def('police_suv', '県警パトロールSUV', 'car', [4.8, 1.9, 1.76], 2000, 205, 5.0, {
    price: 0, rarity: 0, drive: 'awd', wheelRadius: 0.37, clearance: 0.23, colors: [0xf2f2f0], flags: { body: 'suv', emergency: 'police', siren: true, twoTone: 0x16161a },
  }),
  def('swat_van', '機動隊輸送車', 'truck', [6.2, 2.2, 2.6], 5200, 150, 3.0, {
    price: 0, rarity: 0, drive: 'rwd', clearance: 0.32, rows: [[2.0, 2], [0.4, 2], [-0.9, 2]], colors: [0x1d2c4d], flags: { body: 'box', emergency: 'police', siren: true, armored: true },
  }),
  def('ambulance', '救急車', 'truck', [5.6, 1.95, 2.5], 2900, 170, 3.6, {
    price: 0, rarity: 0, drive: 'rwd', wheelRadius: 0.36, clearance: 0.22, rows: [[1.7, 2], [-0.4, 2]], colors: [0xf2f2f0], flags: { body: 'box', emergency: 'medic', siren: true, stripe: 0xd43c2c },
  }),
  def('fire_truck', '消防車', 'truck', [7.6, 2.4, 3.0], 9800, 135, 2.5, {
    price: 0, rarity: 0, drive: 'rwd', clearance: 0.34, rows: [[2.8, 2], [1.7, 2]], colors: [0xc8201c], flags: { body: 'box', emergency: 'fire', siren: true, waterCannon: true },
  }),
  def('bus', '路線バス', 'bus', [10.5, 2.5, 3.05], 9500, 110, 1.9, {
    price: 18000000, rarity: 0.3, drive: 'rwd', clearance: 0.34, wheelbase: 5.6,
    rows: [[4.3, 1], [2.6, 2], [1.4, 2], [0.2, 2], [-1.0, 2], [-2.2, 2], [-3.4, 2]], doors: 2, colors: [0x2f8f5a, 0x2b5ea8, 0xd9d2c0], flags: { body: 'bus' },
  }),
  def('box_truck', '配送トラック', 'truck', [6.4, 2.2, 2.9], 4200, 125, 2.3, {
    price: 5400000, rarity: 0.5, drive: 'rwd', clearance: 0.32, rows: [[2.2, 2]], colors: PAINT.work, districts: ['urban', 'industrial', 'suburb'], flags: { body: 'box' },
  }),
  def('semi', '大型トレーラー', 'truck', [7.2, 2.5, 3.5], 8800, 120, 1.8, {
    price: 14000000, rarity: 0.25, drive: 'rwd', wheelRadius: 0.52, clearance: 0.36, wheelbase: 4.2, rows: [[2.3, 2]], colors: PAINT.bright,
    districts: ['industrial', 'rural'], flags: { body: 'semi', wheels: 6 },
  }),
  def('garbage_truck', 'ごみ収集車', 'truck', [6.0, 2.2, 2.7], 6200, 105, 2.0, {
    price: 7200000, rarity: 0.15, drive: 'rwd', clearance: 0.32, rows: [[2.0, 2]], colors: [0x4f9fd6, 0xf2f2f0], flags: { body: 'box' },
  }),
  def('tow_truck', 'レッカー車', 'truck', [6.1, 2.2, 2.4], 4600, 125, 2.4, {
    price: 6100000, rarity: 0.12, drive: 'rwd', clearance: 0.32, rows: [[0.7, 2]], colors: [0xf2b90c, 0xf2f2f0], flags: { body: 'pickup', hook: true },
  }),
  def('limo', 'ミヤビ リムジン', 'car', [6.9, 1.9, 1.48], 2400, 185, 3.4, {
    price: 16000000, rarity: 0.04, drive: 'rwd', wheelbase: 4.6, rows: [[0.9, 2], [-0.5, 2], [-1.7, 2]], colors: [0x16161a, 0xf2f2f0], districts: ['urban'], flags: { body: 'sedan' },
  }),
  def('monster_truck', 'モンスタートラック「鬼瓦」', 'truck', [5.2, 2.9, 3.3], 4300, 135, 4.6, {
    price: 21000000, rarity: 0.01, drive: 'awd', wheelRadius: 0.85, clearance: 1.0, track: 2.4, grip: 1.15, rows: [[0.5, 2]], colors: PAINT.bright, flags: { body: 'pickup', monster: true },
  }),
  def('buggy', 'サンドバギー', 'car', [3.3, 1.7, 1.5], 620, 140, 5.4, {
    price: 1800000, rarity: 0.1, drive: 'rwd', wheelRadius: 0.36, clearance: 0.3, grip: 1.1, rows: [[-0.1, 2]], colors: PAINT.bright, districts: ['rural'], flags: { body: 'buggy', openTop: true, noDoors: true },
  }),
  def('go_kart', 'ゴーカート', 'car', [1.9, 1.3, 0.75], 160, 95, 5.0, {
    price: 380000, rarity: 0.02, drive: 'rwd', wheelRadius: 0.14, clearance: 0.05, wheelbase: 1.25, track: 1.1, grip: 1.3, rows: [[-0.2, 1]], centre: true, floorY: 0.06,
    colors: PAINT.bright, flags: { body: 'kart', openTop: true, noDoors: true },
  }),
  def('tractor', 'トラクター', 'truck', [3.7, 1.95, 2.6], 3200, 42, 1.6, {
    price: 4200000, rarity: 0.15, drive: 'rwd', wheelRadius: 0.62, clearance: 0.45, wheelbase: 2.2, rows: [[-0.6, 1]], centre: true, floorY: 0.95,
    colors: [0xc8201c, 0x2f8f3a, 0x2b5ea8], districts: ['rural'], flags: { body: 'tractor', openTop: true, noDoors: true },
  }),
  def('forklift', 'フォークリフト', 'truck', [2.6, 1.2, 2.1], 2600, 26, 1.8, {
    price: 1600000, rarity: 0.1, drive: 'fwd', wheelRadius: 0.22, clearance: 0.12, wheelbase: 1.5, track: 1.0, rows: [[-0.3, 1]], centre: true, floorY: 0.4,
    colors: [0xf2b90c, 0xe07b20], districts: ['industrial'], flags: { body: 'forklift', openTop: true, noDoors: true, rearSteer: true },
  }),

  // ---- two-wheelers ---------------------------------------------------------------------------
  def('motorcycle', 'ライデン 400', 'bike', [2.1, 0.78, 1.15], 190, 205, 7.2, {
    price: 890000, rarity: 0.4, drive: 'rwd', wheelRadius: 0.31, clearance: 0.16, wheelbase: 1.42, braking: 10,
    seats: [{ x: 0, y: 0.22, z: -0.22, role: 'driver' }, { x: 0, y: 0.26, z: -0.62, role: 'passenger' }], doors: 0, colors: PAINT.bright, flags: { body: 'motorcycle', noDoors: true, openTop: true },
  }),
  def('scooter', 'コマメ スクーター', 'bike', [1.8, 0.68, 1.1], 105, 88, 3.6, {
    price: 240000, rarity: 0.8, drive: 'rwd', wheelRadius: 0.22, clearance: 0.12, wheelbase: 1.25,
    seats: [{ x: 0, y: 0.2, z: -0.3, role: 'driver' }], doors: 0, colors: PAINT.common, flags: { body: 'scooter', noDoors: true, openTop: true },
  }),
  def('dirt_bike', 'オフロードバイク', 'bike', [2.1, 0.82, 1.25], 115, 140, 6.4, {
    price: 620000, rarity: 0.15, drive: 'rwd', wheelRadius: 0.34, clearance: 0.3, wheelbase: 1.45, grip: 1.1,
    seats: [{ x: 0, y: 0.34, z: -0.2, role: 'driver' }], doors: 0, colors: PAINT.bright, districts: ['rural'], flags: { body: 'motorcycle', noDoors: true, openTop: true, offroad: true },
  }),
  def('bicycle', '自転車', 'bicycle', [1.75, 0.58, 1.05], 16, 34, 2.4, {
    price: 32000, rarity: 0.7, drive: 'rwd', wheelRadius: 0.34, clearance: 0.26, wheelbase: 1.08, braking: 6,
    seats: [{ x: 0, y: 0.38, z: -0.22, role: 'driver' }], doors: 0, colors: PAINT.bright, flags: { body: 'bicycle', noDoors: true, openTop: true, silent: true },
  }),

  // ---- boats ------------------------------------------------------------------------------------
  def('speedboat', 'スピードボート「飛魚」', 'boat', [7.2, 2.4, 1.7], 1700, 110, 5.2, {
    price: 9800000, rarity: 0.5, rows: [[-0.4, 2], [-1.6, 2]], floorY: 0.55, doors: 0, colors: PAINT.boat, districts: ['water'], flags: { body: 'speedboat', noDoors: true, openTop: true },
  }),
  def('jetski', '水上バイク', 'boat', [3.1, 1.2, 1.1], 320, 100, 6.5, {
    price: 1900000, rarity: 0.5, seats: [{ x: 0, y: 0.42, z: -0.3, role: 'driver' }, { x: 0, y: 0.44, z: -0.8, role: 'passenger' }], doors: 0, colors: PAINT.bright,
    districts: ['water'], flags: { body: 'jetski', noDoors: true, openTop: true, ride: true },
  }),
  def('fishing_boat', '漁船「大漁丸」', 'boat', [10.5, 3.2, 3.4], 7800, 44, 1.6, {
    price: 12000000, rarity: 0.5, rows: [[0.8, 1], [-2.0, 2]], centre: true, floorY: 1.0, doors: 0, colors: [0xf2f2f0, 0x2b6ea8], districts: ['water'], flags: { body: 'fishing', noDoors: true },
  }),
  def('yacht', 'クルーザー「白波」', 'boat', [17, 4.6, 5.2], 24000, 62, 1.9, {
    price: 180000000, rarity: 0.08, rows: [[2.5, 2], [0, 2], [-3.5, 2]], floorY: 2.6, doors: 0, colors: [0xf2f2f0], districts: ['water'], flags: { body: 'yacht', noDoors: true },
  }),

  // ---- aircraft ---------------------------------------------------------------------------------
  def('helicopter', 'ヘリコプター「はやぶさ」', 'heli', [10.2, 2.4, 3.2], 1900, 230, 6.0, {
    price: 85000000, rarity: 0.4, rows: [[1.1, 2], [-0.1, 2]], floorY: 0.55, doors: 2, colors: PAINT.air, districts: ['air'], flags: { body: 'heli' },
  }),
  def('police_heli', '県警ヘリ', 'heli', [10.2, 2.4, 3.2], 2000, 240, 6.4, {
    price: 0, rarity: 0, rows: [[1.1, 2], [-0.1, 2]], floorY: 0.55, doors: 2, colors: [0x1d3f7a], districts: ['air'], flags: { body: 'heli', emergency: 'police', searchlight: true },
  }),
  def('news_heli', '報道ヘリ', 'heli', [10.2, 2.4, 3.2], 1900, 225, 6.0, {
    price: 0, rarity: 0, rows: [[1.1, 2], [-0.1, 2]], floorY: 0.55, doors: 2, colors: [0xf2f2f0], districts: ['air'], flags: { body: 'heli', news: true, stripe: 0xd43c2c },
  }),
  def('prop_plane', 'プロペラ機「つばめ」', 'plane', [8.3, 10.8, 2.7], 1100, 260, 5.0, {
    price: 42000000, rarity: 0.4, wheelRadius: 0.22, clearance: 0.55, rows: [[0.4, 2], [-0.6, 2]], floorY: 0.75, doors: 2, colors: PAINT.air, districts: ['air'], flags: { body: 'prop', takeoff: 30 },
  }),
  def('jet', 'ビジネスジェット「流星」', 'plane', [15.5, 14.2, 4.6], 6800, 780, 9.0, {
    price: 980000000, rarity: 0.08, wheelRadius: 0.3, clearance: 0.9, rows: [[4.2, 2], [1.5, 2], [0.2, 2], [-1.1, 2]], floorY: 1.25, doors: 1, colors: [0xf2f2f0], districts: ['air'], flags: { body: 'jet', takeoff: 55 },
  }),
  def('seaplane', '水上飛行機「かもめ」', 'plane', [9.0, 11.4, 3.3], 1500, 240, 4.6, {
    price: 56000000, rarity: 0.15, wheelRadius: 0.2, clearance: 0.95, rows: [[0.5, 2], [-0.5, 2]], floorY: 1.2, doors: 2, colors: PAINT.air, districts: ['air', 'water'],
    flags: { body: 'prop', floats: true, amphibious: true, takeoff: 28 },
  }),

  // ---- military / special -------------------------------------------------------------------------
  def('tank', '戦車「鉄牛」', 'tank', [7.4, 3.4, 2.5], 44000, 62, 2.4, {
    price: 0, rarity: 0, clearance: 0.45, seats: [{ x: 0, y: 0.9, z: 0.6, role: 'driver' }, { x: 0, y: 1.2, z: -0.6, role: 'gunner' }], doors: 0, colors: PAINT.military,
    districts: ['military'], flags: { body: 'tank', armored: true, cannon: true, noDoors: true, hatch: true },
  }),
  def('apc', '装甲車「岩亀」', 'tank', [6.6, 2.8, 2.5], 14500, 95, 2.8, {
    price: 0, rarity: 0, wheelRadius: 0.55, clearance: 0.5, seats: [{ x: -0.5, y: 0.9, z: 1.6, role: 'driver' }, { x: 0.5, y: 0.9, z: 1.6, role: 'gunner' }, { x: -0.5, y: 0.9, z: -1.2, role: 'passenger' }, { x: 0.5, y: 0.9, z: -1.2, role: 'passenger' }],
    doors: 0, colors: PAINT.military, districts: ['military'], flags: { body: 'apc', armored: true, wheels: 8, noDoors: true, hatch: true, amphibious: true },
  }),
  def('hover_car', 'ホバーカー「未来」', 'special', [4.5, 1.95, 1.2], 1200, 280, 7.5, {
    price: 250000000, rarity: 0.01, clearance: 0.1, floorY: 0.03, rows: [[-0.05, 2]], colors: PAINT.bright, districts: ['urban'], flags: { body: 'hover', controller: 'heli', hover: true },
  }),
  def('ufo', 'UFO', 'special', [6.4, 6.4, 2.6], 2500, 420, 14, {
    price: 0, rarity: 0, clearance: 0.5, seats: [{ x: 0, y: 0.9, z: 0, role: 'driver' }], doors: 0, colors: [0xbfc6cf], districts: ['air'], flags: { body: 'ufo', controller: 'heli', hover: true, noDoors: true, tractorBeam: true },
  }),
];

/** @type {Record<string, object>} vehicle definitions by id */
export const VEHICLE_DEFS = {};
for (let i = 0; i < list.length; i++) VEHICLE_DEFS[list[i].id] = list[i];

/** Every vehicle id, in catalogue order. */
export const VEHICLE_IDS = list.map((d) => d.id);

/** Every vehicle class of ARCHITECTURE §10.1. */
export const VEHICLE_CLASSES = ['car', 'truck', 'bus', 'bike', 'bicycle', 'boat', 'heli', 'plane', 'tank', 'special'];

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

export default VEHICLE_DEFS;
