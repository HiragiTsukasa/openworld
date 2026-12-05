// MUGEN CITY — character data: garment / hair / hat catalogs, palettes, CHARACTER_PRESETS and the
// appearance resolver (seed → full appearance). Pure data + helpers (no THREE, no G).
//
// Appearance (normalized, what getAppearance() returns):
//   {seed, preset, gender:'m'|'f', age:'young'|'adult'|'old', build:'slim'|'average'|'heavy'|'muscular',
//    height (m), skin (hex), face:{eyes, eyeColor, brows, nose, lips, beard, makeup, freckles, blush},
//    hair:{style, color}, outfit:{top, bottom, shoes, hat, glasses, mask, bag, headphones, gloves}}
// Each outfit slot is null or {type, color, color2, print} (top/bottom/shoes are never null).

import { RNG, hashString } from '../core/rng.js';

// ------------------------------------------------------------------------------------------------
// Catalogs (geometry hints are read by char_geo.js, the type name drives char_tex.js painting)
// ------------------------------------------------------------------------------------------------

/**
 * Tops. sleeve: sleeve end along the arm (m from the shoulder joint, 0 = sleeveless, 0.54 = wrist);
 * inf / sInf: torso / sleeve inflation (m); hem: hem height (m, 1.75 m reference); collar;
 * coat: lower hem height of a coat / robe skirt (0 = none); wide: kimono sleeves; vest: chest bulk;
 * dress: the top also covers the legs (bottom slot ignored except for the hem colour).
 */
export const TOPS = {
  none: { sleeve: 0, inf: 0, sInf: 0, hem: 1.6, collar: 'none' },
  tshirt: { sleeve: 0.15, inf: 0.006, sInf: 0.012, hem: 0.93, collar: 'crew' },
  longsleeve: { sleeve: 0.53, inf: 0.006, sInf: 0.006, hem: 0.93, collar: 'crew' },
  polo: { sleeve: 0.14, inf: 0.007, sInf: 0.012, hem: 0.93, collar: 'collar' },
  shirt: { sleeve: 0.53, inf: 0.007, sInf: 0.007, hem: 0.95, collar: 'collar' },
  shirt_short: { sleeve: 0.14, inf: 0.007, sInf: 0.013, hem: 0.93, collar: 'collar' },
  tank: { sleeve: 0, inf: 0.004, sInf: 0, hem: 0.93, collar: 'tank' },
  camisole: { sleeve: 0, inf: 0.003, sInf: 0, hem: 0.97, collar: 'tank' },
  hoodie: { sleeve: 0.53, inf: 0.016, sInf: 0.014, hem: 0.9, collar: 'hood' },
  sweater: { sleeve: 0.53, inf: 0.013, sInf: 0.012, hem: 0.91, collar: 'crew' },
  cardigan: { sleeve: 0.53, inf: 0.012, sInf: 0.011, hem: 0.9, collar: 'v', open: true },
  jacket: { sleeve: 0.53, inf: 0.02, sInf: 0.016, hem: 0.9, collar: 'collar', open: true },
  bomber: { sleeve: 0.53, inf: 0.022, sInf: 0.018, hem: 0.95, collar: 'crew', open: true },
  sukajan: { sleeve: 0.53, inf: 0.02, sInf: 0.017, hem: 0.95, collar: 'crew', open: true },
  leather: { sleeve: 0.53, inf: 0.02, sInf: 0.016, hem: 0.94, collar: 'collar', open: true },
  tracktop: { sleeve: 0.53, inf: 0.014, sInf: 0.013, hem: 0.92, collar: 'high' },
  blazer: { sleeve: 0.53, inf: 0.018, sInf: 0.014, hem: 0.86, collar: 'lapel' },
  suit: { sleeve: 0.53, inf: 0.018, sInf: 0.014, hem: 0.86, collar: 'lapel' },
  coat: { sleeve: 0.54, inf: 0.024, sInf: 0.018, hem: 0.9, collar: 'lapel', coat: 0.5 },
  kimono: { sleeve: 0.45, inf: 0.016, sInf: 0.02, hem: 0.9, collar: 'kimono', coat: 0.1, wide: 1 },
  yukata: { sleeve: 0.42, inf: 0.014, sInf: 0.02, hem: 0.9, collar: 'kimono', coat: 0.1, wide: 1 },
  happi: { sleeve: 0.3, inf: 0.016, sInf: 0.02, hem: 0.84, collar: 'kimono', wide: 0.7 },
  dress: { sleeve: 0.12, inf: 0.006, sInf: 0.012, hem: 0.95, collar: 'crew', coat: 0.55, dress: true },
  dress_long: { sleeve: 0, inf: 0.005, sInf: 0, hem: 0.95, collar: 'tank', coat: 0.16, dress: true },
  bikini: { sleeve: 0, inf: 0.001, sInf: 0, hem: 1.6, collar: 'none' },
  swimsuit: { sleeve: 0, inf: 0.002, sInf: 0, hem: 0.84, collar: 'tank' },
  rashguard: { sleeve: 0.53, inf: 0.003, sInf: 0.003, hem: 0.93, collar: 'high' },
  // uniforms
  police: { sleeve: 0.15, inf: 0.012, sInf: 0.012, hem: 0.95, collar: 'collar', vest: 0.012 },
  swat: { sleeve: 0.53, inf: 0.016, sInf: 0.015, hem: 0.92, collar: 'high', vest: 0.03 },
  soldier: { sleeve: 0.53, inf: 0.016, sInf: 0.016, hem: 0.9, collar: 'collar', vest: 0.022 },
  medic: { sleeve: 0.53, inf: 0.014, sInf: 0.013, hem: 0.9, collar: 'high' },
  firefighter: { sleeve: 0.54, inf: 0.03, sInf: 0.024, hem: 0.82, collar: 'high' },
  clerk: { sleeve: 0.15, inf: 0.01, sInf: 0.012, hem: 0.9, collar: 'collar', vest: 0.004 },
  worker: { sleeve: 0.53, inf: 0.014, sInf: 0.016, hem: 0.92, collar: 'collar', vest: 0.008 },
  chef: { sleeve: 0.53, inf: 0.016, sInf: 0.014, hem: 0.88, collar: 'high' },
  pilot: { sleeve: 0.15, inf: 0.008, sInf: 0.012, hem: 0.95, collar: 'collar' },
  gakuran: { sleeve: 0.53, inf: 0.016, sInf: 0.013, hem: 0.88, collar: 'stand' },
  sailor: { sleeve: 0.53, inf: 0.01, sInf: 0.01, hem: 0.95, collar: 'sailor' },
};

/**
 * Bottoms. len: leg coverage from the hip joint (m along the leg, 0.84 = ankle); inf: leg inflation;
 * flare: extra radius at the hem; skirt: skirt hem height (m) (0 = none); waist: waistband height.
 */
export const BOTTOMS = {
  jeans: { len: 0.84, inf: 0.006, flare: 0.004, waist: 0.99 },
  slacks: { len: 0.85, inf: 0.012, flare: 0.008, waist: 1.01 },
  chinos: { len: 0.84, inf: 0.01, flare: 0.004, waist: 0.99 },
  cargo: { len: 0.82, inf: 0.018, flare: 0.006, waist: 0.98 },
  sweatpants: { len: 0.83, inf: 0.016, flare: -0.006, waist: 1.0 },
  workpants: { len: 0.83, inf: 0.026, flare: -0.004, waist: 1.0 },
  shorts: { len: 0.3, inf: 0.014, flare: 0.012, waist: 0.98 },
  hotpants: { len: 0.13, inf: 0.004, flare: 0.004, waist: 0.97 },
  leggings: { len: 0.84, inf: 0.002, flare: 0, waist: 1.0 },
  skirt: { len: 0.06, inf: 0.002, flare: 0, waist: 1.02, skirt: 0.6 },
  skirt_long: { len: 0.06, inf: 0.002, flare: 0, waist: 1.03, skirt: 0.28 },
  pleated: { len: 0.06, inf: 0.002, flare: 0, waist: 1.03, skirt: 0.56 },
  trunks: { len: 0.2, inf: 0.01, flare: 0.012, waist: 0.95 },
  bikini: { len: 0.02, inf: 0.001, flare: 0, waist: 0.9 },
  robe: { len: 0.06, inf: 0.002, flare: 0, waist: 1.04 },
};

/** Shoes. shaft: boot shaft height (m above the ankle, 0 = low shoe). */
export const SHOES = {
  sneakers: { shaft: 0, bulk: 1.06 },
  runners: { shaft: 0, bulk: 1.04 },
  leather: { shaft: 0, bulk: 0.98, pointy: 1 },
  loafers: { shaft: 0, bulk: 0.98, pointy: 1 },
  pumps: { shaft: 0, bulk: 0.9, pointy: 1 },
  boots: { shaft: 0.16, bulk: 1.08 },
  workboots: { shaft: 0.12, bulk: 1.12 },
  rubberboots: { shaft: 0.3, bulk: 1.1 },
  sandals: { shaft: 0, bulk: 0.95, open: 1 },
  geta: { shaft: 0, bulk: 0.95, open: 1, geta: 1 },
  barefoot: { shaft: 0, bulk: 0.94, open: 2 },
};

/** Hair styles (hats are a separate slot). drop: m below the jaw line at the back / sides. */
export const HAIR_STYLES = {
  bald: {},
  buzz: {},
  short: { vol: 0.015 },
  sidepart: { vol: 0.017, fringe: 0.5, part: 1 },
  slick: { vol: 0.011, back: 1 },
  spiky: { vol: 0.016, spikes: 1 },
  mohawk: { vol: 0.004, mohawk: 1 },
  curly: { vol: 0.026, curly: 1 },
  afro: { vol: 0.05, curly: 1 },
  bob: { vol: 0.016, fringe: 1, drop: 0.05, side: 1 },
  long: { vol: 0.016, fringe: 0.35, drop: 0.3, side: 1 },
  hime: { vol: 0.015, fringe: 1, drop: 0.32, side: 1 },
  ponytail: { vol: 0.011, tail: 1 },
  bun: { vol: 0.011, bun: 1 },
  twintails: { vol: 0.012, fringe: 0.8, twin: 1 },
};

/** Hats / head gear. hides: covers the hair top (hair below the rim stays). */
export const HATS = {
  cap: {}, cap_back: {}, beanie: {}, bucket: {}, straw: {}, police_cap: {}, pilot_cap: {},
  hardhat: {}, helmet_mil: {}, helmet_fire: {}, helmet_swat: {}, helmet_moto: { full: 1 },
  chef: {}, hachimaki: { band: 1 },
};

export const GLASSES = { glasses: {}, round: {}, sunglasses: {}, goggles: {} };
export const MASKS = { surgical: {}, bandana: {}, fox: {}, balaclava: {} };
export const BAGS = { backpack: {}, shoulder: {}, briefcase: {}, handbag: {}, tote: {} };

export const HAIR_STYLE_NAMES = Object.keys(HAIR_STYLES);

// ------------------------------------------------------------------------------------------------
// Palettes
// ------------------------------------------------------------------------------------------------

export const SKIN_TONES = [0xf6d7c0, 0xf1c9a5, 0xeabd98, 0xe2ae86, 0xd59c74, 0xc4865f, 0xa96c4b, 0x8a5236, 0x6b3d27];
const SKIN_W = [3, 6, 7, 6, 4, 2, 1.2, 0.8, 0.5];
export const HAIR_COLORS = [0x15110e, 0x1d1510, 0x2a1d14, 0x3a2719, 0x4d3420, 0x6b4a2c, 0x8f6a42, 0xb08850, 0xd9b77a, 0x7a2f22, 0x9a9a9e, 0xd8d8d8];
const HAIR_W = [6, 6, 5, 3, 2, 1.2, 0.8, 0.5, 0.4, 0.4, 0, 0];
const DYED = [0xc94f7c, 0x3d6fd8, 0x9b59d0, 0xe8e0d0, 0x2fb8a8, 0xd84a2f];
const EYE_COLORS = [0x2a1a10, 0x3a2414, 0x4a2e18, 0x5a3c20, 0x3d4a2a, 0x3a5a7a, 0x5a7a9a];
const EYE_W = [6, 6, 4, 2, 0.6, 0.4, 0.3];

const PAL = {
  casual: [0xf2f0ea, 0x1d1f24, 0x2f4f7a, 0x8a2f35, 0x3f6b4f, 0xd8c8a8, 0x6c7380, 0xc98a3a, 0x37474f, 0x8e6fb0, 0xe8a0b4, 0x4a7fa8, 0xa83f2f, 0x5b6b3a, 0xf2d478],
  muted: [0x3c3f46, 0x5a5f69, 0x6e6658, 0x4a4238, 0x2d3542, 0x7a7466, 0x8c8676, 0x3e4a3e, 0x5d4a44, 0xb8b2a4],
  formal: [0x1a1c22, 0x23262e, 0x2c303a, 0x262b38, 0x353a46, 0x3d3a36, 0x4a4e58],
  shirt: [0xf4f4f2, 0xe8eef6, 0xdbe6f2, 0xf2ece0, 0xe9e4f0, 0xcfd8e6],
  bright: [0xff3d71, 0x2de2e6, 0xffd23f, 0xff8a3d, 0x47c96b, 0x4a8cff, 0xb06cff, 0xff6fa8, 0xffffff, 0x1fb5a8],
  night: [0x101114, 0x1b1c22, 0x2a1f3d, 0x3d1f2f, 0xff3d71, 0x2de2e6, 0x7d3cff, 0xe9e9ee, 0x5a0f1f],
  denim: [0x2b3f5e, 0x34507a, 0x23324c, 0x4a6488, 0x1c2433, 0x5f7a9e],
  pants: [0x23262e, 0x2f3238, 0x3c3a36, 0x6f6450, 0x8a7d64, 0x40464f, 0x2a3442, 0x1c1c1f, 0x4e4a3e],
  skirt: [0x23262e, 0x2c3e5a, 0x7a2f3a, 0xc9b79a, 0x3f5a46, 0x5a4a6a, 0xe8e2d4, 0x8c6a4a],
  sport: [0xff3d71, 0x2de2e6, 0x1d1f24, 0xf2f2f2, 0x2a5bd7, 0xffd23f, 0x2fae63, 0xe0402f],
  shoes: [0xf2f2f0, 0x1c1c1f, 0x2a3550, 0x7a2f22, 0x8c8c90, 0xe8e0d0],
  leather: [0x161412, 0x2a1d14, 0x3d2818, 0x1c1c1f],
  pastel: [0xf6c8d4, 0xc8e0f6, 0xf6eac0, 0xd4f0d8, 0xe0d4f6, 0xf2f2ea],
  yukata: [0x1f2f5a, 0xf2ece0, 0x3a2a4a, 0xc84a5a, 0x2f5a6a, 0xe8b8c8, 0x2a2a30, 0x6a8ab0],
  earth: [0x6b5a3a, 0x8a7a5a, 0x4a5a3a, 0x7a5a3a, 0x9a8a6a, 0x5a4a3a],
};

// ------------------------------------------------------------------------------------------------
// Presets
// ------------------------------------------------------------------------------------------------
// Values may be pools: an array is picked from by seed. A string top/bottom/... is the type, a
// number the colour; objects {type, color, color2, print} merge. `pal:<name>` picks a palette colour.
// `p` keys give probability of an optional slot (hat, glasses, bag ...).

const CASUAL_TOPS_M = ['tshirt', 'tshirt', 'tshirt', 'polo', 'shirt', 'shirt_short', 'hoodie', 'jacket', 'longsleeve', 'sweater', 'bomber'];
const CASUAL_TOPS_F = ['tshirt', 'tshirt', 'shirt', 'longsleeve', 'cardigan', 'sweater', 'camisole', 'hoodie', 'jacket', 'dress', 'blazer'];
const CASUAL_BOTTOMS_M = ['jeans', 'jeans', 'chinos', 'slacks', 'cargo', 'shorts', 'sweatpants'];
const CASUAL_BOTTOMS_F = ['jeans', 'skirt', 'skirt_long', 'pleated', 'slacks', 'shorts', 'leggings', 'jeans'];
const HAIR_M = ['short', 'short', 'sidepart', 'sidepart', 'slick', 'buzz', 'spiky', 'curly', 'short'];
const HAIR_F = ['long', 'long', 'bob', 'ponytail', 'hime', 'bun', 'long', 'bob', 'short', 'twintails', 'curly'];

export const CHARACTER_PRESETS = {
  player: {
    gender: 'm', age: 'young', build: 'average', height: 1.77, skin: 0xeabd98,
    face: { eyes: 1, eyeColor: 0x2a1a10, brows: 1, beard: 'none', nose: 1 },
    hair: { style: 'sidepart', color: 0x15110e },
    outfit: {
      top: { type: 'bomber', color: 0x16181d, color2: 0xff3d71, print: 3 },
      bottom: { type: 'jeans', color: 0x1f2533 },
      shoes: { type: 'sneakers', color: 0xf4f4f2, color2: 0xff3d71 },
      hat: null, glasses: null, bag: null,
    },
  },
  civilian: { mix: ['civilian_m', 'civilian_f'] },
  civilian_m: {
    gender: 'm', age: ['young', 'adult', 'adult', 'adult', 'old'],
    outfit: { top: { type: CASUAL_TOPS_M, color: 'pal:casual' }, bottom: { type: CASUAL_BOTTOMS_M, color: 'pal:denim|pants' }, shoes: { type: ['sneakers', 'sneakers', 'runners', 'leather', 'loafers', 'boots'], color: 'pal:shoes' } },
    p: { hat: 0.15, glasses: 0.18, bag: 0.25, headphones: 0.06, mask: 0.06 },
    hats: ['cap', 'cap', 'cap_back', 'beanie', 'bucket'], bags: ['backpack', 'shoulder', 'tote'],
  },
  civilian_f: {
    gender: 'f', age: ['young', 'adult', 'adult', 'adult', 'old'],
    outfit: { top: { type: CASUAL_TOPS_F, color: 'pal:casual|pastel' }, bottom: { type: CASUAL_BOTTOMS_F, color: 'pal:skirt|denim' }, shoes: { type: ['sneakers', 'pumps', 'loafers', 'boots', 'sneakers', 'sandals'], color: 'pal:shoes|leather' } },
    p: { hat: 0.1, glasses: 0.14, bag: 0.5, headphones: 0.05, mask: 0.08 },
    hats: ['cap', 'beanie', 'bucket', 'straw'], bags: ['handbag', 'shoulder', 'tote', 'backpack'],
  },
  civilian_rich: {
    age: ['adult', 'adult', 'old'],
    outfit: { top: { type: ['blazer', 'coat', 'polo', 'shirt', 'sweater', 'dress'], color: 'pal:formal|shirt|muted' }, bottom: { type: ['slacks', 'chinos', 'skirt_long', 'slacks'], color: 'pal:pants|formal' }, shoes: { type: ['leather', 'loafers', 'pumps'], color: 'pal:leather' } },
    p: { glasses: 0.25, bag: 0.4, hat: 0.06 }, glassesTypes: ['sunglasses', 'glasses'], bags: ['handbag', 'briefcase'], hats: ['straw'],
  },
  civilian_old: {
    age: 'old',
    outfit: { top: { type: ['cardigan', 'sweater', 'shirt', 'polo', 'jacket'], color: 'pal:muted|earth' }, bottom: { type: ['slacks', 'chinos', 'skirt_long'], color: 'pal:pants|muted' }, shoes: { type: ['loafers', 'leather', 'sneakers', 'sandals'], color: 'pal:leather|shoes' } },
    p: { hat: 0.35, glasses: 0.4, bag: 0.3 }, hats: ['bucket', 'straw', 'beanie'], bags: ['shoulder', 'tote'],
  },
  student: { mix: ['student_m', 'student_f'] },
  student_m: {
    gender: 'm', age: 'young', build: ['slim', 'average', 'slim'],
    hair: { style: ['short', 'sidepart', 'spiky', 'buzz', 'short'] },
    outfit: { top: { type: ['gakuran', 'gakuran', 'shirt'], color: 0x15171c }, bottom: { type: 'slacks', color: 0x15171c }, shoes: { type: ['sneakers', 'loafers'], color: 'pal:shoes' } },
    p: { bag: 0.7, headphones: 0.1 }, bags: ['backpack', 'shoulder'],
  },
  student_f: {
    gender: 'f', age: 'young', build: ['slim', 'average'],
    hair: { style: ['long', 'hime', 'ponytail', 'bob', 'twintails', 'long'] },
    outfit: { top: { type: 'sailor', color: 0xf4f4f2, color2: 0x1f2d52 }, bottom: { type: 'pleated', color: 0x1f2d52 }, shoes: { type: 'loafers', color: 0x2a1d14 } },
    p: { bag: 0.7 }, bags: ['shoulder', 'backpack'],
  },
  business: { mix: ['business_m', 'business_f'] },
  business_m: {
    gender: 'm', age: ['young', 'adult', 'adult', 'old'],
    hair: { style: ['slick', 'sidepart', 'short', 'sidepart'] },
    outfit: { top: { type: 'suit', color: 'pal:formal', color2: 'pal:bright|formal' }, bottom: { type: 'slacks', color: 'same' }, shoes: { type: 'leather', color: 'pal:leather' } },
    p: { bag: 0.55, glasses: 0.3 }, bags: ['briefcase', 'briefcase', 'shoulder'], glassesTypes: ['glasses', 'glasses', 'round'],
  },
  business_f: {
    gender: 'f', age: ['young', 'adult', 'adult'],
    hair: { style: ['bob', 'ponytail', 'bun', 'long', 'hime'] },
    outfit: { top: { type: 'blazer', color: 'pal:formal|muted', color2: 'pal:shirt' }, bottom: { type: ['skirt', 'slacks', 'skirt'], color: 'same' }, shoes: { type: 'pumps', color: 'pal:leather' } },
    p: { bag: 0.6, glasses: 0.2 }, bags: ['handbag', 'shoulder', 'briefcase'],
  },
  tourist: {
    age: ['young', 'adult', 'adult', 'old'], skin: 'any',
    outfit: { top: { type: ['tshirt', 'shirt_short', 'polo', 'tank', 'tshirt'], color: 'pal:bright|pastel' }, bottom: { type: ['shorts', 'shorts', 'cargo', 'chinos'], color: 'pal:earth|pants' }, shoes: { type: ['sneakers', 'sandals', 'runners'], color: 'pal:shoes' } },
    p: { hat: 0.6, glasses: 0.45, bag: 0.75 }, hats: ['straw', 'bucket', 'cap'], glassesTypes: ['sunglasses'], bags: ['backpack', 'backpack', 'shoulder'],
  },
  beachgoer: {
    age: ['young', 'young', 'adult'], build: ['slim', 'average', 'muscular', 'average', 'heavy'],
    outfit: { top: { m: ['none', 'none', 'tank', 'rashguard'], f: ['bikini', 'bikini', 'swimsuit', 'rashguard'], color: 'pal:bright' }, bottom: { m: 'trunks', f: ['bikini', 'bikini', 'hotpants'], color: 'pal:bright|sport' }, shoes: { type: ['sandals', 'barefoot', 'barefoot'], color: 'pal:bright' } },
    p: { hat: 0.3, glasses: 0.5 }, hats: ['straw', 'cap', 'bucket'], glassesTypes: ['sunglasses'],
  },
  night: {
    age: ['young', 'young', 'adult'],
    outfit: { top: { m: ['leather', 'bomber', 'shirt', 'tshirt', 'sukajan'], f: ['dress', 'dress_long', 'camisole', 'leather', 'blazer'], color: 'pal:night' }, bottom: { m: ['jeans', 'slacks'], f: ['skirt', 'leggings', 'hotpants', 'jeans'], color: 'pal:night|formal' }, shoes: { type: ['boots', 'leather', 'sneakers', 'pumps'], color: 'pal:leather|night' } },
    p: { glasses: 0.12, bag: 0.35, hat: 0.08 }, glassesTypes: ['sunglasses'], bags: ['handbag', 'shoulder'], hats: ['beanie', 'cap'],
  },
  festival: {
    age: ['young', 'young', 'adult', 'old'],
    outfit: { top: { type: ['yukata', 'yukata', 'happi', 'kimono'], color: 'pal:yukata', color2: 'pal:bright|yukata' }, bottom: { m: ['robe', 'shorts'], f: 'robe', color: 'pal:yukata' }, shoes: { type: 'geta', color: 0xd8b880 } },
    p: { mask: 0.25, hat: 0.18 }, masks: ['fox'], hats: ['hachimaki'],
  },
  jogger: {
    age: ['young', 'adult'], build: ['slim', 'average', 'muscular'],
    outfit: { top: { type: ['tshirt', 'tank', 'tracktop', 'rashguard'], color: 'pal:sport' }, bottom: { type: ['shorts', 'leggings', 'sweatpants'], color: 'pal:sport|formal' }, shoes: { type: 'runners', color: 'pal:sport' } },
    p: { headphones: 0.5, hat: 0.2 }, hats: ['cap'],
  },
  worker: {
    gender: ['m', 'm', 'm', 'f'], age: ['young', 'adult', 'adult', 'old'], build: ['average', 'muscular', 'heavy'],
    outfit: { top: { type: 'worker', color: ['pal:earth', 0x3a4a5a, 0x5a6a3a], color2: [0xff8a1d, 0xd8f020] }, bottom: { type: 'workpants', color: ['pal:earth', 0x3a4a5a] }, shoes: { type: 'workboots', color: 0x3a2a1c }, hat: { type: 'hardhat', color: [0xf2c41d, 0xf2f2f0, 0xe07b20] } },
    p: { gloves: 0.6, mask: 0.1 }, masks: ['surgical'],
  },
  clerk: {
    age: ['young', 'young', 'adult', 'old'],
    outfit: { top: { type: 'clerk', color: 0xf4f4f2, color2: ['pal:bright'] }, bottom: { type: ['slacks', 'chinos'], color: 'pal:formal' }, shoes: { type: ['sneakers', 'loafers'], color: 'pal:leather|shoes' } },
    p: { glasses: 0.2, mask: 0.15 }, masks: ['surgical'],
  },
  chef: {
    age: ['adult', 'old'], build: ['average', 'heavy'],
    outfit: { top: { type: 'chef', color: 0xf6f6f4 }, bottom: { type: 'chinos', color: [0x1c1c1f, 0x3a3a40], print: 1 }, shoes: { type: 'loafers', color: 0x111111 }, hat: { type: 'chef', color: 0xf8f8f6 } },
  },
  pilot: {
    age: ['adult', 'old'],
    outfit: { top: { type: 'pilot', color: 0xf4f6f8, color2: 0x1c2436 }, bottom: { type: 'slacks', color: 0x1c2436 }, shoes: { type: 'leather', color: 0x111111 }, hat: { type: 'pilot_cap', color: 0x1c2436 } },
    p: { glasses: 0.5 }, glassesTypes: ['sunglasses'],
  },
  biker: {
    gender: ['m', 'm', 'f'], age: ['young', 'adult'], build: ['average', 'muscular', 'heavy'],
    outfit: { top: { type: 'leather', color: [0x111111, 0x1c1c1f, 0x3a1f14] }, bottom: { type: 'jeans', color: 'pal:denim' }, shoes: { type: 'boots', color: 0x161412 }, hat: { type: 'helmet_moto', color: ['pal:night', 0x111111, 0xf2f2f0] } },
    p: { gloves: 0.8 },
  },
  farmer: {
    age: ['adult', 'old', 'old'],
    outfit: { top: { type: ['worker', 'shirt', 'longsleeve'], color: 'pal:earth|muted', color2: 'pal:earth' }, bottom: { type: 'workpants', color: 'pal:earth' }, shoes: { type: 'rubberboots', color: [0x1c1c1f, 0x2a3a2a, 0xffffff] }, hat: { type: 'straw', color: 0xd8c08a } },
    p: { gloves: 0.5 },
  },
  police: {
    gender: ['m', 'm', 'm', 'f'], age: ['young', 'adult', 'adult'], build: ['average', 'muscular', 'average'],
    hair: { m: ['short', 'buzz', 'sidepart'], f: ['bun', 'ponytail', 'bob'] },
    outfit: { top: { type: 'police', color: 0x8fb0d8, color2: 0x1b2742 }, bottom: { type: 'slacks', color: 0x1b2742 }, shoes: { type: 'leather', color: 0x0e0e10 }, hat: { type: 'police_cap', color: 0x1b2742 } },
  },
  swat: {
    gender: 'm', age: ['young', 'adult'], build: 'muscular',
    outfit: { top: { type: 'swat', color: 0x1e2126, color2: 0x2b2f36 }, bottom: { type: 'cargo', color: 0x1e2126 }, shoes: { type: 'boots', color: 0x0e0e10 }, hat: { type: 'helmet_swat', color: 0x1a1c20 }, glasses: { type: 'goggles' }, gloves: { color: 0x15161a }, mask: { type: 'balaclava', color: 0x141518 } },
  },
  soldier: {
    gender: ['m', 'm', 'm', 'f'], age: ['young', 'adult'], build: ['muscular', 'average'],
    hair: { m: ['buzz', 'short'], f: ['bun'] },
    outfit: { top: { type: 'soldier', color: 0x55603f, color2: 0x3a4230 }, bottom: { type: 'cargo', color: 0x55603f, print: 1 }, shoes: { type: 'boots', color: 0x2a2418 }, hat: { type: 'helmet_mil', color: 0x4b5536 }, gloves: { color: 0x3a3a30 } },
  },
  medic: {
    age: ['young', 'adult'],
    outfit: { top: { type: 'medic', color: 0xeef2f2, color2: 0x2fae8a }, bottom: { type: 'slacks', color: 0xeef2f2 }, shoes: { type: 'sneakers', color: 0xf4f4f2 } },
    p: { mask: 0.3 }, masks: ['surgical'],
  },
  firefighter: {
    gender: ['m', 'm', 'm', 'f'], age: ['young', 'adult'], build: ['muscular', 'average', 'heavy'],
    outfit: { top: { type: 'firefighter', color: 0x2a2e3a, color2: 0xe8e060 }, bottom: { type: 'workpants', color: 0x2a2e3a, print: 1 }, shoes: { type: 'boots', color: 0x111111 }, hat: { type: 'helmet_fire', color: 0xe8e6e0 }, gloves: { color: 0x3a3226 } },
  },
  gang_a: {
    gender: ['m', 'm', 'm', 'f'], age: 'young', build: ['average', 'muscular', 'slim'],
    hair: { m: ['mohawk', 'spiky', 'slick', 'buzz'], f: ['ponytail', 'long', 'bob'], color: ['dyed', 0x15110e, 0xd9b77a] },
    outfit: { top: { type: ['sukajan', 'sukajan', 'tank', 'leather'], color: [0x5a1f7a, 0x7b1fa2, 0x3a1450], color2: 0xffd23f }, bottom: { type: ['jeans', 'sweatpants', 'cargo'], color: [0x1c1c1f, 0x2a2238] }, shoes: { type: ['sneakers', 'boots'], color: [0xf2f2f0, 0x1c1c1f] } },
    p: { glasses: 0.5, mask: 0.25, hat: 0.2 }, glassesTypes: ['sunglasses'], masks: ['bandana'], hats: ['cap_back', 'beanie'],
  },
  gang_b: {
    gender: ['m', 'm', 'm', 'f'], age: 'young', build: ['average', 'heavy', 'muscular'],
    hair: { m: ['buzz', 'short', 'curly', 'spiky'], f: ['bun', 'twintails', 'ponytail'] },
    outfit: { top: { type: ['tracktop', 'tracktop', 'hoodie', 'tshirt'], color: [0x1e6b3a, 0x2e7d32, 0x184a2a], color2: 0xf2f2f0 }, bottom: { type: 'sweatpants', color: [0x1e6b3a, 0x1c1c1f] }, shoes: { type: 'sneakers', color: [0xf2f2f0, 0x1c1c1f] } },
    p: { glasses: 0.3, hat: 0.4, mask: 0.15 }, glassesTypes: ['sunglasses'], hats: ['cap', 'beanie', 'bucket'], masks: ['bandana'],
  },
};

/** Preset names usable for random civilians (npc module helper `presetFor`). */
export const CIVILIAN_PRESETS = ['civilian_m', 'civilian_f', 'business_m', 'business_f', 'tourist', 'student_m', 'student_f', 'civilian_old', 'civilian_rich', 'jogger', 'night', 'festival', 'beachgoer', 'clerk', 'worker'];

/**
 * presetFor({district, wealth, hour, biome, beach}, rng|seed) → preset name for an ambient civilian.
 * Weighted by district type, wealth (0..1), hour of day and biome.
 */
export function presetFor(ctx, rngOrSeed) {
  const c = ctx || {};
  const rng = rngOrSeed instanceof RNG ? rngOrSeed : new RNG(typeof rngOrSeed === 'number' ? rngOrSeed >>> 0 || 1 : (Math.random() * 1e9) | 0);
  const d = c.district || {};
  const type = String(d.type || d.id || c.type || '');
  const wealth = typeof c.wealth === 'number' ? c.wealth : typeof d.wealth === 'number' ? d.wealth : 0.5;
  const hour = typeof c.hour === 'number' ? c.hour : 12;
  const night = hour < 5 || hour >= 20;
  const school = hour >= 7 && hour < 18;
  const biome = c.biome || '';
  const w = {
    civilian_m: 10, civilian_f: 10, business_m: 3, business_f: 2, tourist: 1.5, student_m: school ? 2 : 0.4, student_f: school ? 2 : 0.4,
    civilian_old: 2.5, civilian_rich: wealth * 4, jogger: hour > 5 && hour < 9 ? 2 : 0.6, night: night ? 6 : 0.2, festival: 0.25,
    beachgoer: 0, clerk: 0.4, worker: 0.8,
  };
  if (/central|office|down|business/i.test(type)) { w.business_m += 9; w.business_f += 6; w.civilian_old *= 0.5; }
  if (/neon|entertain|night/i.test(type)) { w.night += night ? 10 : 3; w.tourist += 1; }
  if (/old|shrine|temple/i.test(type)) { w.civilian_old += 5; w.festival += 2.5; w.tourist += 2; }
  if (/resid|house/i.test(type)) { w.civilian_old += 3; w.student_m += 1; w.student_f += 1; }
  if (/hill|rich/i.test(type)) w.civilian_rich += 8;
  if (/indus|port/i.test(type)) { w.worker += 8; w.business_m *= 0.4; }
  if (/univ|stadium|campus/i.test(type)) { w.student_m += 4; w.student_f += 4; w.jogger += 2; }
  if (/beach|resort/i.test(type) || biome === 'beach' || c.beach) { w.beachgoer += 14; w.tourist += 5; w.business_m *= 0.2; w.business_f *= 0.2; }
  if (/farm|village|rural/i.test(type) || biome === 'farmland') { w.civilian_old += 4; w.worker += 2; }
  if (night) { w.student_m *= 0.3; w.student_f *= 0.3; w.civilian_old *= 0.4; w.beachgoer *= 0.3; }
  const names = Object.keys(w);
  const weights = names.map((k) => Math.max(0, w[k]));
  return names[rng.weighted(weights)];
}

// ------------------------------------------------------------------------------------------------
// Resolver
// ------------------------------------------------------------------------------------------------

function pickPool(rng, v) {
  return Array.isArray(v) ? v[Math.floor(rng.next() * v.length)] : v;
}

function palColor(rng, spec) {
  const names = String(spec).slice(4).split('|');
  const p = PAL[names[Math.floor(rng.next() * names.length)]] || PAL.casual;
  return p[Math.floor(rng.next() * p.length)];
}

/** colour value → hex number (accepts numbers, '#rrggbb', 'rgb()' is not supported → fallback). */
export function toHex(v, fallback) {
  if (typeof v === 'number' && v === v) return v >>> 0 & 0xffffff;
  if (typeof v === 'string' && /^#?[0-9a-f]{6}$/i.test(v)) return parseInt(v.replace('#', ''), 16);
  if (typeof v === 'string' && /^#[0-9a-f]{3}$/i.test(v)) {
    const s = v.slice(1);
    return parseInt(s[0] + s[0] + s[1] + s[1] + s[2] + s[2], 16);
  }
  return fallback;
}

const SLOT_CATALOG = { top: TOPS, bottom: BOTTOMS, shoes: SHOES, hat: HATS, glasses: GLASSES, mask: MASKS, bag: BAGS };
const OPTIONAL = ['hat', 'glasses', 'mask', 'bag', 'headphones', 'gloves'];

function resolveColor(rng, v, gender, sameAs) {
  v = pickPool(rng, v);
  if (v && typeof v === 'object' && !Array.isArray(v)) v = v[gender] !== undefined ? pickPool(rng, v[gender]) : undefined;
  if (v === 'same') return sameAs;
  if (typeof v === 'string' && v.startsWith('pal:')) return palColor(rng, v);
  return toHex(v, undefined);
}

/**
 * normalizeSlot(slot, value, prev, rng) → {type, color, color2, print} | null.
 * value: null/false → removed; true → default; string → type (or colour '#rrggbb'); number →
 * colour (type kept); object → merged.
 */
export function normalizeSlot(slot, value, prev, rng, gender) {
  const cat = SLOT_CATALOG[slot];
  if (value === undefined) return prev || null;
  if (value === null || value === false) {
    if (slot === 'top') return { type: gender === 'f' ? 'tank' : 'none', color: 0xf2f2f0 };
    if (slot === 'bottom') return { type: 'trunks', color: 0x23262e };
    if (slot === 'shoes') return { type: 'barefoot', color: 0xe2ae86 };
    return null;
  }
  const out = prev ? Object.assign({}, prev) : { type: null, color: undefined };
  if (value === true) {
    if (!out.type) out.type = cat ? Object.keys(cat)[0] : 'on';
  } else if (typeof value === 'number') {
    out.color = value & 0xffffff;
  } else if (typeof value === 'string') {
    if (cat && cat[value]) out.type = value;
    else if (toHex(value, -1) >= 0) out.color = toHex(value, 0);
    else if (cat) out.type = out.type || Object.keys(cat)[0];
    else out.type = value;
  } else if (typeof value === 'object') {
    if (value.type !== undefined && (!cat || cat[value.type])) out.type = value.type;
    if (value.color !== undefined) {
      const c = rng ? resolveColor(rng, value.color, gender, out.color) : toHex(value.color, out.color);
      if (c !== undefined) out.color = c;
    }
    if (value.color2 !== undefined) {
      const c = rng ? resolveColor(rng, value.color2, gender, out.color) : toHex(value.color2, out.color2);
      if (c !== undefined) out.color2 = c;
    }
    if (value.print !== undefined) out.print = value.print | 0;
  }
  if (!out.type) out.type = cat ? Object.keys(cat)[0] : 'on';
  if (cat && !cat[out.type]) out.type = Object.keys(cat)[0];
  if (out.color === undefined) out.color = DEFAULT_COLORS[slot] !== undefined ? DEFAULT_COLORS[slot] : 0x2a2d34;
  return out;
}

const DEFAULT_COLORS = { top: 0xe8e6e0, bottom: 0x2a3442, shoes: 0x1c1c1f, hat: 0x23262e, glasses: 0x15161a, mask: 0xf2f2f0, bag: 0x2a2d34, headphones: 0x1c1c1f, gloves: 0x1c1c1f };

const BUILDS = ['slim', 'average', 'heavy', 'muscular'];

/** build value (name or stub-style number) → build name. */
export function toBuild(v) {
  if (typeof v === 'string' && BUILDS.includes(v)) return v;
  if (typeof v === 'number' && v === v) return v < 0.93 ? 'slim' : v > 1.18 ? 'heavy' : v > 1.07 ? 'muscular' : 'average';
  return null;
}

function presetObj(name, rng) {
  let p = typeof name === 'string' ? CHARACTER_PRESETS[name] : name && typeof name === 'object' ? name : null;
  let guard = 0;
  while (p && p.mix && guard++ < 4) p = CHARACTER_PRESETS[pickPool(rng, p.mix)] || null;
  return p;
}

/**
 * resolveAppearance(opts) → normalized appearance (see file header). Deterministic for a given
 * seed + options. opts: {seed, preset, gender, age, build, height, skin, face, hair, outfit}.
 */
export function resolveAppearance(opts) {
  const o = opts || {};
  const seed = o.seed !== undefined && o.seed !== null ? (typeof o.seed === 'string' ? hashString(o.seed) : o.seed >>> 0) : (Math.random() * 0xffffffff) >>> 0;
  const rng = new RNG(seed || 1);
  const pr = presetObj(o.preset, rng) || {};
  const get = (k) => (o[k] !== undefined ? o[k] : pr[k] !== undefined ? pickPool(rng, pr[k]) : undefined);
  const gender = get('gender') === 'f' || get('gender') === 'm' ? get('gender') : rng.chance(0.5) ? 'm' : 'f';
  const age = ['young', 'adult', 'old'].includes(get('age')) ? get('age') : pickPool(rng, ['young', 'adult', 'adult', 'adult', 'old']);
  const build = toBuild(get('build')) || pickPool(rng, gender === 'm' ? ['slim', 'average', 'average', 'average', 'heavy', 'muscular'] : ['slim', 'slim', 'average', 'average', 'average', 'heavy']);
  let height = Number(get('height'));
  if (!(height > 1.3 && height < 2.3)) height = gender === 'm' ? rng.gauss(1.72, 0.055) : rng.gauss(1.59, 0.05);
  if (age === 'old') height -= 0.03;
  height = Math.max(1.48, Math.min(1.95, height));
  let skin = get('skin');
  skin = skin === 'any' || skin === undefined ? SKIN_TONES[rng.weighted(skin === 'any' ? [2, 3, 3, 3, 3, 3, 3, 3, 3] : SKIN_W)] : toHex(skin, 0xe2ae86);

  // face
  const face = {
    eyes: rng.int(4),
    eyeColor: EYE_COLORS[rng.weighted(EYE_W)],
    brows: rng.int(4),
    nose: rng.int(3),
    lips: rng.int(3),
    beard: 'none',
    makeup: gender === 'f' ? rng.range(0.2, 1) : 0,
    freckles: rng.chance(0.08),
    blush: rng.range(0, 1),
    mole: rng.chance(0.12) ? rng.int(4) : -1,
  };
  if (gender === 'm' && age !== 'young') face.beard = pickPool(rng, ['none', 'none', 'none', 'stubble', 'stubble', 'mustache', 'goatee', 'full']);
  else if (gender === 'm') face.beard = rng.chance(0.12) ? 'stubble' : 'none';
  if (pr.face) Object.assign(face, pr.face);
  if (o.face) Object.assign(face, o.face);

  // hair
  const hp = pr.hair || {};
  let style = o.hair && o.hair.style !== undefined ? o.hair.style : hp[gender] !== undefined ? pickPool(rng, hp[gender]) : hp.style !== undefined ? pickPool(rng, hp.style) : pickPool(rng, gender === 'm' ? HAIR_M : HAIR_F);
  if (age === 'old' && gender === 'm' && !(o.hair && o.hair.style) && !hp.style && rng.chance(0.3)) style = 'bald';
  if (!HAIR_STYLES[style]) style = 'short';
  let hc = o.hair && o.hair.color !== undefined ? o.hair.color : hp.color !== undefined ? pickPool(rng, hp.color) : undefined;
  if (hc === 'dyed') hc = DYED[rng.int(DYED.length)];
  let hairColor = toHex(hc, -1);
  if (hairColor < 0) {
    hairColor = HAIR_COLORS[rng.weighted(HAIR_W)];
    if (age === 'old') hairColor = rng.chance(0.5) ? 0x9a9a9e : rng.chance(0.5) ? 0xd8d8d8 : 0x5a5650;
    else if (age === 'young' && rng.chance(0.12)) hairColor = DYED[rng.int(DYED.length)];
    else if (skin < 0xc00000 && rng.chance(0.3)) hairColor = 0x120e0c;
  }

  // outfit
  const outfit = { top: null, bottom: null, shoes: null, hat: null, glasses: null, mask: null, bag: null, headphones: null, gloves: null };
  const po = pr.outfit || {};
  const genderPick = (v) => (v && typeof v === 'object' && !Array.isArray(v) && (v.m !== undefined || v.f !== undefined) && v.type === undefined ? pickPool(rng, v[gender]) : undefined);
  for (const slot of ['top', 'bottom', 'shoes', 'hat', 'glasses', 'mask', 'bag', 'headphones', 'gloves']) {
    let spec = po[slot];
    if (spec === undefined) continue;
    if (spec === null) {
      outfit[slot] = null;
      continue;
    }
    if (typeof spec === 'string' || typeof spec === 'number' || Array.isArray(spec)) spec = { type: spec };
    const s = {};
    const gType = genderPick(spec);
    s.type = gType !== undefined ? gType : spec.type !== undefined ? pickPool(rng, spec.type) : undefined;
    if (typeof s.type === 'number') {
      s.color = s.type;
      s.type = undefined;
    }
    if (spec.color !== undefined) s.color = spec.color;
    if (spec.color2 !== undefined) s.color2 = spec.color2;
    if (spec.print !== undefined) s.print = spec.print;
    if (slot === 'bottom' && spec.color === 'same' && outfit.top) s.color = outfit.top.color;
    outfit[slot] = normalizeSlot(slot, s.type === undefined && s.color === undefined ? true : s, null, rng, gender);
    if (slot === 'bottom' && spec.color === 'same' && outfit.top) outfit.bottom.color = outfit.top.color;
  }
  // defaults for missing base slots
  if (!outfit.top) outfit.top = normalizeSlot('top', { type: pickPool(rng, gender === 'm' ? CASUAL_TOPS_M : CASUAL_TOPS_F), color: 'pal:casual' }, null, rng, gender);
  if (!outfit.bottom) outfit.bottom = normalizeSlot('bottom', { type: pickPool(rng, gender === 'm' ? CASUAL_BOTTOMS_M : CASUAL_BOTTOMS_F), color: 'pal:denim|pants' }, null, rng, gender);
  if (!outfit.shoes) outfit.shoes = normalizeSlot('shoes', { type: 'sneakers', color: 'pal:shoes' }, null, rng, gender);
  if (outfit.top.color2 === undefined) outfit.top.color2 = palColor(rng, 'pal:bright|casual');
  if (outfit.top.print === undefined) outfit.top.print = rng.int(12);
  if (outfit.bottom.color2 === undefined) outfit.bottom.color2 = palColor(rng, 'pal:sport|shirt');
  if (outfit.shoes.color2 === undefined) outfit.shoes.color2 = palColor(rng, 'pal:bright|shoes');
  // optional slots by probability
  const p = pr.p || {};
  const lists = { hat: pr.hats || ['cap', 'beanie', 'bucket'], glasses: pr.glassesTypes || ['glasses', 'glasses', 'round', 'sunglasses'], mask: pr.masks || ['surgical'], bag: pr.bags || ['backpack', 'shoulder'], headphones: ['on'], gloves: ['on'] };
  for (const slot of OPTIONAL) {
    if (po[slot] !== undefined) continue;
    if (p[slot] && rng.next() < p[slot]) {
      const color = slot === 'glasses' ? pickPool(rng, [0x15161a, 0x15161a, 0x5a3a24, 0x9a9aa0]) : slot === 'mask' ? pickPool(rng, [0xf4f4f2, 0xf4f4f2, 0x1c1c1f, 0xe8d8e0]) : palColor(rng, 'pal:casual|muted');
      outfit[slot] = normalizeSlot(slot, { type: pickPool(rng, lists[slot]), color }, null, rng, gender);
    }
  }
  // explicit outfit overrides from opts
  if (o.outfit) {
    for (const k of Object.keys(o.outfit)) if (k in outfit) outfit[k] = normalizeSlot(k, o.outfit[k], outfit[k], null, gender);
  }
  if (outfit.mask && outfit.mask.type === 'fox') outfit.mask.color = 0xf6f2ea;
  return {
    seed,
    preset: typeof o.preset === 'string' ? o.preset : null,
    gender,
    age,
    build,
    height,
    skin,
    face,
    hair: { style, color: hairColor },
    outfit,
  };
}

/** deep copy of an appearance (plain data). */
export function cloneAppearance(a) {
  const outfit = {};
  for (const k of Object.keys(a.outfit)) outfit[k] = a.outfit[k] ? Object.assign({}, a.outfit[k]) : null;
  return {
    seed: a.seed, preset: a.preset, gender: a.gender, age: a.age, build: a.build, height: a.height, skin: a.skin,
    face: Object.assign({}, a.face), hair: Object.assign({}, a.hair), outfit,
  };
}

/** geometry cache key (shape-relevant fields only). */
export function shapeKey(a, lod) {
  const o = a.outfit;
  return [
    lod, a.gender, a.build, a.age === 'old' ? 'o' : '', o.top.type, o.bottom.type, o.shoes.type, a.hair.style,
    o.hat ? o.hat.type : '-', o.glasses ? o.glasses.type : '-', o.mask && o.mask.type === 'fox' ? 'fox' : '-', o.bag ? o.bag.type : '-', o.headphones ? 'hp' : '-', o.gloves ? 'g' : '-',
  ].join('|');
}

/** texture cache key (everything painted). */
export function paintKey(a, size) {
  return size + '|' + JSON.stringify([a.seed, a.gender, a.age, a.build, a.skin, a.face, a.hair, a.outfit]);
}
