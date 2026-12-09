// MUGEN CITY — POI presentation table (icon, colour, Japanese label, map category) shared by the
// radar, the full map and other UI. Pure data + helpers (no system).

import { G } from '../core/game.js';

/** Map filter categories, in chip order. */
export const POI_CATEGORIES = [
  { id: 'all', label: 'すべて', icon: 'map' },
  { id: 'base', label: '拠点', icon: 'home', color: '#3DDC97' },
  { id: 'shop', label: 'ショップ', icon: 'bag', color: '#2DE2E6' },
  { id: 'service', label: 'サービス', icon: 'medkit', color: '#7FB2FF' },
  { id: 'transport', label: '交通', icon: 'bus', color: '#B48CFF' },
  { id: 'sight', label: '観光', icon: 'binoculars', color: '#FFB547' },
  { id: 'activity', label: 'アクティビティ', icon: 'flag', color: '#FF3D71' },
];

/**
 * radar: 1 = shown (subject to the range / priority / collision rules), 0 = never on the radar,
 * 2 = only when near the player (RADAR_NEAR_M) and not yet found.
 * map: false = hidden by the full map's default 'all' filter (its category chip still shows it).
 */
const T = (icon, color, label, cat, prio, radar, map) => ({
  icon,
  color,
  label,
  cat,
  prio: prio == null ? 1 : prio,
  radar: radar == null ? 1 : radar,
  map: map !== false,
});

/** collectibles (radar: 2) show on the radar inside this distance (metres) */
export const RADAR_NEAR_M = 60;

/** POI type → {icon, color, label, cat, prio (higher wins when crowded), radar, map} */
export const POI_TYPES = {
  safehouse: T('home', '#3DDC97', 'セーフハウス', 'base', 5),
  hotel: T('bed', '#3DDC97', 'ホテル', 'base', 2),
  hospital: T('hospital', '#FF5B7F', '病院', 'service', 4),
  police_station: T('police', '#5C8DFF', '警察署', 'service', 3),
  fire_station: T('hydrant', '#FF7A45', '消防署', 'service', 2),
  gas_station: T('fuel', '#7FB2FF', 'ガソリンスタンド', 'service', 2),
  bank: T('bank', '#7FB2FF', '銀行', 'service', 2),
  atm: T('card', '#7FB2FF', 'ATM', 'service', 0, 0),
  parking: T('parking', '#7FB2FF', '駐車場', 'service', 0, 0, false),
  gun_shop: T('w_pistol', '#2DE2E6', '銃砲店', 'shop', 4),
  clothing_shop: T('shirt', '#2DE2E6', '洋服店', 'shop', 3),
  convenience_store: T('store', '#2DE2E6', 'コンビニ', 'shop', 2),
  restaurant: T('bowl', '#FFB547', '食堂', 'shop', 2),
  bar: T('glass', '#C77DFF', 'バー', 'shop', 1),
  car_dealer: T('car', '#2DE2E6', 'カーディーラー', 'shop', 3),
  mod_garage: T('wrench', '#2DE2E6', 'チューニング工房', 'shop', 4),
  paint_shop: T('spray', '#2DE2E6', '塗装工房', 'shop', 2),
  barber: T('scissors', '#2DE2E6', '理容室', 'shop', 1),
  pawn_shop: T('pawn', '#2DE2E6', '質屋', 'shop', 1),
  casino: T('dice', '#FF3D71', 'カジノ', 'activity', 3),
  gym: T('dumbbell', '#FF3D71', 'ジム', 'activity', 1),
  arcade: T('gamepad', '#FF3D71', 'ゲームセンター', 'activity', 2),
  stunt_jump: T('ramp', '#FF3D71', 'スタントジャンプ', 'activity', 1),
  race_start: T('checkered', '#FF3D71', 'レース', 'activity', 3),
  mission_giver: T('mission', '#FFD23F', '依頼人', 'activity', 5),
  collectible: T('gem', '#FFD23F', 'お宝', 'activity', 0, 2, false),
  airport_terminal: T('plane', '#B48CFF', '空港', 'transport', 4),
  hangar: T('hangar', '#B48CFF', '格納庫', 'transport', 2),
  helipad: T('helipad', '#B48CFF', 'ヘリポート', 'transport', 2),
  marina: T('anchor', '#B48CFF', 'マリーナ', 'transport', 3),
  boat_dock: T('boat', '#B48CFF', '船着き場', 'transport', 2),
  bus_stop: T('bus', '#B48CFF', 'バス停', 'transport', 0, 0, false),
  taxi_stand: T('taxi', '#B48CFF', 'タクシー乗り場', 'transport', 0, 0),
  train_station: T('train', '#B48CFF', '駅', 'transport', 3),
  stadium: T('stadium', '#FFB547', 'スタジアム', 'sight', 3),
  shrine: T('torii', '#FFB547', '神社', 'sight', 3),
  temple: T('pagoda', '#FFB547', '寺', 'sight', 3),
  onsen: T('onsen', '#FFB547', '温泉', 'sight', 3),
  lighthouse: T('lighthouse', '#FFB547', '灯台', 'sight', 3),
  observatory: T('telescope', '#FFB547', '天文台', 'sight', 3),
  radio_tower: T('antenna', '#FFB547', '電波塔', 'sight', 2),
  military_base: T('military', '#FF7A45', '軍事基地', 'sight', 3),
  prison: T('bars', '#FF7A45', '刑務所', 'sight', 2),
  farm: T('barn', '#FFB547', '農場', 'sight', 1),
  lumber_mill: T('tree', '#FFB547', '製材所', 'sight', 1),
  dam: T('dam', '#FFB547', 'ダム', 'sight', 2),
  ferris_wheel: T('ferris', '#FFB547', '観覧車', 'sight', 3),
  pier: T('pier', '#FFB547', '桟橋', 'sight', 2),
  viewpoint: T('binoculars', '#FFB547', '展望スポット', 'sight', 1),
};

const FALLBACK = T('pin', '#A3ABBF', '地点', 'sight', 0, 0);

/** poiStyle(type) → {icon, color, label, cat, prio, radar, map} (never null). */
export function poiStyle(type) {
  return POI_TYPES[type] || FALLBACK;
}

/** blip kind → map filter category (blips without a listed kind are shown by every filter only when they are the GPS target) */
export function blipCategory(kind) {
  if (!kind) return null;
  for (let i = 1; i < POI_CATEGORIES.length; i++) if (POI_CATEGORIES[i].id === kind) return kind;
  return null;
}

/** true when the POI is a collectible the player already found (G.activities collect part) */
export function poiFound(q) {
  try {
    const A = G.activities;
    const c = A && A.parts && A.parts.collect;
    const idx = q && q.data ? q.data.index : undefined;
    return !!(c && c.found && idx !== undefined && typeof c.found.has === 'function' && c.found.has(idx));
  } catch (_) {
    return false;
  }
}
