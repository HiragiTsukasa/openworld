// MUGEN CITY — buildings: shared constants and pure helpers (no system; imported by
// buildings.js and landmarks.js).
//
// LANDMARK_POI_TYPES: POI types whose lots are built by the `landmarks` module. The buildings
// module skips those lots entirely (ARCHITECTURE §22).

/** POI types built by `landmarks.js` — `buildings.js` never builds on these lots. */
export const LANDMARK_POI_TYPES = Object.freeze([
  'hospital', 'police_station', 'fire_station', 'gas_station', 'car_dealer', 'mod_garage', 'paint_shop',
  'convenience_store', 'gun_shop', 'clothing_shop', 'bank', 'casino', 'airport_terminal', 'hangar', 'helipad',
  'marina', 'boat_dock', 'train_station', 'stadium', 'shrine', 'temple', 'onsen', 'lighthouse', 'observatory',
  'radio_tower', 'military_base', 'prison', 'farm', 'lumber_mill', 'dam', 'ferris_wheel', 'pier', 'viewpoint',
  'stunt_jump', 'race_start', 'bus_stop', 'taxi_stand', 'parking',
]);

const LANDMARK_SET = new Set(LANDMARK_POI_TYPES);

/** isLandmarkLot(lot) → true when the lot belongs to the landmarks module. */
export function isLandmarkLot(lot) {
  return !!(lot && lot.poi && LANDMARK_SET.has(lot.poi.type));
}

// ------------------------------------------------------------------------------------------------
// facade catalogue (ARCHITECTURE §7 keys) + fallback metrics (used when a set has no meta yet)
// ------------------------------------------------------------------------------------------------

export const FACADE_KINDS = ['office', 'glass', 'apartment', 'house', 'shop', 'industrial', 'old'];
export const FACADE_COUNTS = { office: 4, glass: 3, apartment: 4, house: 4, shop: 4, industrial: 3, old: 2 };
/** fallback {bay, floor, bays, floors} per kind (one bay / one floor in metres) */
export const FACADE_DEFAULTS = {
  office: { bay: 3.0, floor: 3.4, bays: 4, floors: 4 },
  glass: { bay: 2.6, floor: 3.6, bays: 4, floors: 4 },
  apartment: { bay: 3.2, floor: 2.9, bays: 4, floors: 4 },
  house: { bay: 3.6, floor: 2.8, bays: 2, floors: 2 },
  shop: { bay: 4.0, floor: 3.4, bays: 2, floors: 2 },
  industrial: { bay: 5.0, floor: 5.0, bays: 4, floors: 2 },
  old: { bay: 2.7, floor: 2.9, bays: 3, floors: 2 },
};
/** rough average albedo per kind (until the real texture average is known) */
export const FACADE_AVG = {
  office: 0xa7a39b, glass: 0x45606e, apartment: 0xc6beb0, house: 0xd6ccb8, shop: 0xc4bcae, industrial: 0x8d8e89, old: 0x6d5641,
};
/** window look of the procedural far shader per kind: 1 punched, 2 curtain, 3 apartment, 4 house, 5 strip, 6 lattice */
export const FACADE_WINSTYLE = { office: 1, glass: 2, apartment: 3, house: 4, shop: 1, industrial: 5, old: 6 };

/** every facade key in a fixed order; the index is the facade id used by plans and shaders */
export const FACADE_KEYS = [];
for (const k of FACADE_KINDS) for (let i = 1; i <= FACADE_COUNTS[k]; i++) FACADE_KEYS.push('facade_' + k + '_' + i);
export const FACADE_INDEX = Object.fromEntries(FACADE_KEYS.map((k, i) => [k, i]));
export function facadeKind(index) {
  const key = FACADE_KEYS[index] || 'facade_office_1';
  return key.slice(7, key.lastIndexOf('_'));
}
/** facadeId(kind, variant 1..n) → index into FACADE_KEYS */
export function facadeId(kind, variant) {
  const n = FACADE_COUNTS[kind] || 1;
  const v = ((Math.max(1, variant | 0) - 1) % n) + 1;
  const i = FACADE_INDEX['facade_' + kind + '_' + v];
  return i === undefined ? 0 : i;
}

// ------------------------------------------------------------------------------------------------
// district styles
// ------------------------------------------------------------------------------------------------

/**
 * Architectural styles: downtown, neon, residential, hills, oldtown, industrial, port, beach,
 * campus, airport, fishing, onsen, desert, village, rural.
 */
const STYLE_RULES = [
  ['neon', /neon|ネオン|歓楽|entertain|nightlife|kabuki/],
  ['oldtown', /\bold\b|old.?town|旧市街|古都|historic/],
  ['hills', /hill|ヒルズ|高台|uptown/],
  ['onsen', /onsen|温泉|hot.?spring/],
  ['desert', /desert|砂漠|canyon|\bdust\b|dunes?\b/],
  ['fishing', /fish|漁|港町|harbou?r.?town/],
  ['airport', /airport|空港|airfield/],
  ['port', /\bport\b|港|container|dock|harbou?r/],
  ['campus', /univ|campus|大学|stadium|スタジアム|school/],
  ['beach', /beach|resort|浜|ビーチ|coast/],
  ['village', /village|農村|farm|rural.?town|里/],
  ['industrial', /industr|工業|factory|工場/],
  ['downtown', /downtown|central|セントラル|business|cbd|都心/],
  ['residential', /resid|住宅|suburb|town|町/],
];
const TYPE_STYLE = {
  downtown: 'downtown', commercial: 'downtown', business: 'downtown', neon: 'neon', entertainment: 'neon',
  residential: 'residential', suburb: 'residential', hills: 'hills', wealthy: 'hills', oldtown: 'oldtown', old: 'oldtown',
  industrial: 'industrial', port: 'port', beach: 'beach', resort: 'beach', campus: 'campus', university: 'campus',
  airport: 'airport', fishing: 'fishing', onsen: 'onsen', desert: 'desert', rural: 'rural', farm: 'village', village: 'village',
  town: 'residential',
};
const styleCache = new Map();

/** districtStyle(district|null) → style string (cached per district object). */
export function districtStyle(d) {
  if (!d) return 'rural';
  let s = styleCache.get(d);
  if (s) return s;
  const text = ((d.id || '') + ' ' + (d.name || '') + ' ' + (d.style || '')).toLowerCase();
  for (const [style, re] of STYLE_RULES) {
    if (re.test(text)) {
      s = style;
      break;
    }
  }
  if (!s) s = TYPE_STYLE[String(d.type || '').toLowerCase()] || null;
  if (!s) {
    // the type field may itself be descriptive
    const t = String(d.type || '').toLowerCase();
    for (const [style, re] of STYLE_RULES) {
      if (re.test(t)) {
        s = style;
        break;
      }
    }
  }
  if (!s) s = (d.density || 0) > 0.6 ? 'downtown' : (d.density || 0) > 0.25 ? 'residential' : 'rural';
  styleCache.set(d, s);
  return s;
}

// ------------------------------------------------------------------------------------------------
// colour helpers / palettes (sRGB hex → linear floats are converted by buildings.js)
// ------------------------------------------------------------------------------------------------

export const PALETTE = {
  concrete: [0xb9b5ad, 0xa9a59d, 0xc8c3b8, 0x9c9a95, 0xd2cdc2],
  concreteDark: [0x6f6d69, 0x7b7872, 0x5f5e5b],
  roofFlat: [0x8c8a86, 0x7f7d79, 0x969089, 0x6e6c69, 0x8a8f8c],
  plaster: [0xece6da, 0xe2d8c6, 0xd9dcd8, 0xf1ece2, 0xdccfba, 0xc9d3d2],
  tileRoof: [0x4a5560, 0x3c434b, 0x55524f, 0x6a4a3a, 0x8a4f35, 0x4b5a4c, 0x2f3338, 0x5e6670],
  oldRoof: [0x34383d, 0x2b2e33, 0x3f4247],
  metalRoof: [0x8b9496, 0x6f7f86, 0x9a8f7d, 0x7d5e4d, 0x5f7a6b, 0x4f6e8e],
  awning: [0xd2343c, 0x2f6fb0, 0x2f8a55, 0xe2a52b, 0xe8e3d7, 0x7a3e8e, 0xe0603a, 0x1f2f45],
  accent: [0xff3d71, 0x2de2e6, 0xffd23f, 0x9b6bff, 0x4dff8a, 0xff8a2d],
  wood: [0x5a3d28, 0x6b4a30, 0x4a3324, 0x7b5638],
  brick: [0x8e4f3a, 0x9a6145, 0x7a4636],
  sand: [0xd8c39a, 0xceb48a, 0xe0cfa8, 0xc4a77c],
  beach: [0xf2efe6, 0x9fd3d6, 0xf4c7a1, 0xc8e6c9, 0xf6e7a8, 0xa7c7e7],
  steel: [0x8d949a, 0x6c757c, 0xa3a9ad],
  rail: [0x3d4246, 0x4a5055],
};

const HUES = [[1, 1, 1], [1.04, 1.0, 0.94], [0.94, 0.99, 1.05], [0.97, 1.01, 0.96], [1.03, 0.99, 0.97], [0.98, 0.98, 1.0]];
// linear multipliers on the (mostly neutral) facade textures: beige, warm grey, brown tile,
// charcoal, cool white, sand… Japanese mid-rises are famously tiled in these tones.
const KIND_HUES = {
  office: [[1, 1, 1], [1.0, 0.88, 0.72], [0.74, 0.71, 0.66], [0.56, 0.4, 0.3], [0.4, 0.4, 0.43], [0.86, 0.9, 1.0], [0.95, 0.8, 0.62], [1, 1, 1]],
  glass: [[1.22, 1.04, 0.88], [0.72, 1.02, 0.9], [1.7, 1.12, 0.66], [0.55, 0.58, 0.63], [1.28, 1.24, 1.2], [1, 1, 1]],
  apartment: [[1, 1, 1], [1.02, 0.92, 0.8], [0.86, 0.78, 0.7], [0.62, 0.47, 0.36], [0.96, 0.97, 0.94], [0.88, 0.92, 0.98], [0.94, 0.86, 0.9]],
  shop: [[1, 1, 1], [1.02, 0.9, 0.76], [0.8, 0.78, 0.76], [0.66, 0.52, 0.42], [0.9, 0.95, 1.0]],
};
const kindOf = (fac) => {
  if (!(fac >= 0)) return '';
  const key = FACADE_KEYS[fac] || '';
  return key.slice(7, key.lastIndexOf('_'));
};
/** tintOf(part, buildingId) → cached linear RGB multiplier for facade albedo */
export function tintOf(p, id) {
  if (p.tc) return p.tc;
  const pal = KIND_HUES[kindOf(p.fac)];
  const k = Math.imul(id >>> 0, 0x9e3779b1) >>> 0;
  const h = pal ? pal[(k >>> 7) % pal.length] : HUES[(id >>> 0) % HUES.length];
  const t = p.tint || 1;
  p.tc = [t * h[0], t * h[1], t * h[2]];
  return p.tc;
}

/** craneMastX(part, lotW) → lot-frame x of a construction crane mast (beside the frame, else in it) */
export function craneMastX(p, lotW) {
  const x = p.x0 - 3.2;
  return x - 1.1 >= -lotW / 2 + 0.2 ? x : p.x0 + 2.0;
}
