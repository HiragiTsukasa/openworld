// MUGEN CITY — props: catalogue (pure data, no system).
//
// DEFS[kind] = {
//   jp           display name (interaction menus, debug)
//   mode         'anchor' fixed collider until hit hard → dynamic ("breaks away")
//                'light'  render-only far away, sleeping dynamic body near the player
//                'static' fixed collider forever (containers, walls, shelters); never moves
//   mass (kg), hp, mat ('metal'|'wood'|'concrete'|'glass'|'plastic'), size ('big'|'small')
//   col(v)       collider list [{b:[hx,hy,hz]|c:[halfHeight, r]|s:r, o:[x,y,z]}] (model frame)
//   brk          break mode: 'topple' (becomes dynamic) | 'shatter' (gone + debris) | 'explode'
//   variants     number of model variants (v = 0..variants-1; road_sign plates use 100+)
//   flammable, interact (key handled in props.js), lamp (has a 'lamp' range → dark when broken),
//   breakDv      vehicle Δv (m/s) that breaks an anchored prop from a contact (default 5)
//   base         share of the mass put in the first collider (a heavy foot keeps tall light props upright)
//   breakAs      'topple' | 'shatter' — a `brk: 'none'` static kind that still breaks at 0 hp
//                (registered with G.destruction.registerBreakable)
//   glass        [[x, y, z, w, h, nx, nz]] panes (model frame, outward normal) registered with
//                G.destruction.registerGlass near the player; one break clears the prop's glass
// }

const box = (hx, hy, hz, x = 0, y = hy, z = 0) => ({ b: [hx, hy, hz], o: [x, y, z] });
const cyl = (hh, r, x = 0, y = hh, z = 0) => ({ c: [hh, r], o: [x, y, z] });

export const DEFS = {
  street_light: { jp: '街灯', mode: 'anchor', mass: 160, hp: 60, mat: 'metal', size: 'big', brk: 'topple', variants: 2, lamp: true, col: (v) => (v === 1 ? [cyl(2.1, 0.12), box(0.2, 0.35, 0.2, 0, 3.95, 0)] : [cyl(4.15, 0.13), box(0.15, 0.1, 0.5, 0, 8.25, 1.6)]) },
  traffic_light: { jp: '信号機', mode: 'anchor', mass: 230, hp: 80, mat: 'metal', size: 'big', brk: 'topple', variants: 2, col: (v) => [cyl(2.95, 0.14), box(1.7, 0.28, 0.16, (v === 1 ? -1 : 1) * 2.0, 5.1, 0)] },
  road_sign: { jp: '標識', mode: 'anchor', mass: 25, hp: 35, mat: 'metal', size: 'small', brk: 'topple', variants: 12, col: () => [cyl(1.45, 0.05), box(0.36, 0.3, 0.05, 0, 2.75, 0.02)] },
  utility_pole: { jp: '電柱', mode: 'anchor', mass: 900, hp: 220, mat: 'concrete', size: 'big', brk: 'topple', variants: 4, breakDv: 9, col: () => [cyl(5.4, 0.17), box(0.8, 0.08, 0.08, 0, 10.4, 0)] },
  vending_machine: { jp: '自動販売機', mode: 'anchor', mass: 380, hp: 140, mat: 'metal', size: 'big', brk: 'topple', variants: 4, interact: 'vending', breakDv: 7, col: () => [box(0.5, 0.93, 0.37)] },
  post_box: { jp: 'ポスト', mode: 'anchor', mass: 120, hp: 90, mat: 'metal', size: 'small', brk: 'topple', variants: 1, interact: 'post', col: () => [cyl(0.62, 0.25)] },
  bench: { jp: 'ベンチ', mode: 'anchor', mass: 60, hp: 50, mat: 'wood', size: 'small', brk: 'topple', variants: 2, interact: 'bench', flammable: true, col: (v) => [box(v === 1 ? 0.7 : 0.9, 0.24, 0.3, 0, 0.24, -0.06), box(v === 1 ? 0.7 : 0.9, 0.2, 0.05, 0, 0.75, -0.36)] },
  trash_bin: { jp: 'ゴミ箱', mode: 'light', mass: 18, hp: 30, mat: 'metal', size: 'small', brk: 'topple', variants: 3, interact: 'bin', col: (v) => (v === 1 ? [box(0.25, 0.43, 0.19)] : [cyl(0.45, 0.26)]) },
  garbage_bags: { jp: 'ゴミ袋', mode: 'light', mass: 12, hp: 15, mat: 'plastic', size: 'small', brk: 'shatter', variants: 3, flammable: true, interact: 'bin', col: () => [box(0.55, 0.3, 0.5)] },
  hydrant: { jp: '消火栓', mode: 'anchor', mass: 150, hp: 70, mat: 'metal', size: 'small', brk: 'topple', variants: 2, interact: 'hydrant', breakDv: 4, col: () => [cyl(0.42, 0.16)] },
  hydrant_sign: { jp: '消火栓標識', mode: 'anchor', mass: 20, hp: 30, mat: 'metal', size: 'small', brk: 'topple', variants: 1, col: () => [cyl(1.2, 0.05), box(0.13, 0.3, 0.03, 0, 1.9, 0.02)] },
  bollard: { jp: '車止め', mode: 'anchor', mass: 70, hp: 60, mat: 'metal', size: 'small', brk: 'topple', variants: 3, col: (v) => (v === 2 ? [box(0.58, 0.4, 0.05)] : [cyl(0.42, v === 1 ? 0.16 : 0.07)]) },
  guard_rail: { jp: 'ガードレール', mode: 'anchor', mass: 90, hp: 70, mat: 'metal', size: 'small', brk: 'topple', variants: 2, col: (v) => (v === 1 ? [box(2.0, 0.36, 0.08)] : [box(1.5, 0.43, 0.05)]) },
  traffic_cone: { jp: 'カラーコーン', mode: 'light', mass: 3, hp: 20, mat: 'plastic', size: 'small', brk: 'topple', variants: 1, col: () => [{ c: [0.33, 0.12], o: [0, 0.35, 0], cone: 0.17 }] },
  barrier: { jp: 'バリケード', mode: 'light', mass: 14, hp: 30, mat: 'plastic', size: 'small', brk: 'topple', variants: 3, col: (v) => (v === 2 ? [box(1.0, 0.4, 0.3)] : v === 1 ? [box(0.6, 0.41, 0.21)] : [box(0.62, 0.52, 0.25)]) },
  construction_fence: { jp: '工事フェンス', mode: 'anchor', mass: 45, hp: 40, mat: 'metal', size: 'big', brk: 'topple', variants: 2, breakDv: 3, col: () => [box(0.98, 1.0, 0.12)] },
  bus_shelter: { jp: 'バス停', mode: 'static', mass: 900, hp: 400, mat: 'metal', size: 'big', brk: 'none', glass: [[0, 1.35, -0.55, 3.1, 1.9, 0, 1]], variants: 1, interact: 'shelter', col: () => [box(1.76, 0.06, 0.75, 0, 2.47, -0.05), box(1.6, 1.2, 0.04, 0, 1.2, -0.55), box(0.04, 1.25, 0.04, -2.1, 1.25, 0.6)] },
  phone_booth: { jp: '電話ボックス', mode: 'static', mass: 500, hp: 200, mat: 'glass', size: 'big', brk: 'none', glass: [[0.45, 1.15, 0, 0.9, 1.9, 1, 0], [-0.45, 1.15, 0, 0.9, 1.9, -1, 0], [0, 1.15, 0.45, 0.9, 1.9, 0, 1], [0, 1.15, -0.45, 0.9, 1.9, 0, -1]], variants: 1, interact: 'phone', col: () => [box(0.48, 0.06, 0.48, 0, 2.3, 0), box(0.04, 1.1, 0.48, 0.46, 1.1, 0), box(0.04, 1.1, 0.48, -0.46, 1.1, 0), box(0.48, 1.1, 0.04, 0, 1.1, -0.46)] },
  bicycle: { jp: '自転車', mode: 'light', mass: 16, hp: 30, mat: 'metal', size: 'small', brk: 'topple', variants: 6, interact: 'bicycle', col: () => [box(0.12, 0.45, 0.82, 0, 0.5, 0)] },
  bicycle_rack: { jp: '駐輪ラック', mode: 'static', mass: 80, hp: 200, mat: 'metal', size: 'small', brk: 'none', breakAs: 'topple', variants: 1, col: () => [box(1.5, 0.16, 0.12, 0, 0.16, 0)] },
  planter: { jp: 'プランター', mode: 'anchor', mass: 300, hp: 120, mat: 'concrete', size: 'small', brk: 'shatter', variants: 2, breakDv: 7, col: (v) => (v === 1 ? [cyl(0.3, 0.42)] : [box(0.7, 0.3, 0.28)]) },
  parking_meter: { jp: 'パーキングメーター', mode: 'anchor', mass: 40, hp: 50, mat: 'metal', size: 'small', brk: 'topple', variants: 1, col: () => [cyl(0.7, 0.07), box(0.14, 0.21, 0.1, 0, 1.21, 0)] },
  a_board: { jp: '立て看板', mode: 'light', mass: 7, hp: 15, mat: 'wood', size: 'small', brk: 'topple', variants: 4, flammable: true, col: () => [box(0.32, 0.5, 0.22)] },
  newspaper_stand: { jp: '新聞スタンド', mode: 'anchor', mass: 45, hp: 40, mat: 'metal', size: 'small', brk: 'topple', variants: 1, interact: 'news', col: () => [box(0.46, 0.58, 0.24)] },
  crate: { jp: '木箱', mode: 'light', mass: 22, hp: 25, mat: 'wood', size: 'small', brk: 'shatter', variants: 2, flammable: true, col: (v) => [box(v === 1 ? 0.3 : 0.4, v === 1 ? 0.3 : 0.4, v === 1 ? 0.3 : 0.4)] },
  pallet: { jp: 'パレット', mode: 'light', mass: 20, hp: 20, mat: 'wood', size: 'small', brk: 'shatter', variants: 3, flammable: true, col: (v) => [box(0.6, 0.07 + (v % 3) * 0.073, 0.5)] },
  barrel: { jp: 'ドラム缶', mode: 'light', mass: 35, hp: 60, mat: 'metal', size: 'small', brk: 'topple', variants: 4, col: () => [cyl(0.44, 0.29)] },
  explosive_barrel: { jp: '危険物ドラム缶', mode: 'light', mass: 38, hp: 25, mat: 'metal', size: 'small', brk: 'explode', variants: 1, explode: { radius: 7, damage: 140, force: 9000, size: 1.1, fire: true }, col: () => [cyl(0.44, 0.29)] },
  gas_canister: { jp: 'ガスボンベ', mode: 'light', mass: 30, hp: 18, mat: 'metal', size: 'small', brk: 'explode', variants: 2, explode: { radius: 5, damage: 100, force: 6000, size: 0.7, fire: true }, col: () => [cyl(0.58, 0.17)] },
  container: { jp: 'コンテナ', mode: 'static', mass: 4000, hp: 5000, mat: 'metal', size: 'big', brk: 'none', variants: 8, col: (v) => [box(1.22, 1.295, v >= 4 ? 6.095 : 3.03)] },
  dumpster: { jp: '大型ゴミ箱', mode: 'light', mass: 220, hp: 150, mat: 'metal', size: 'small', brk: 'topple', variants: 2, interact: 'bin', col: () => [box(0.9, 0.55, 0.58, 0, 0.6, 0)] },
  ac_unit: { jp: '室外機', mode: 'light', mass: 38, hp: 40, mat: 'metal', size: 'small', brk: 'topple', variants: 1, col: () => [box(0.4, 0.33, 0.15)] },
  picnic_table: { jp: 'ピクニックテーブル', mode: 'anchor', mass: 90, hp: 60, mat: 'wood', size: 'small', brk: 'topple', variants: 1, interact: 'bench', flammable: true, col: () => [box(0.9, 0.38, 0.8)] },
  swing: { jp: 'ブランコ', mode: 'static', mass: 300, hp: 300, mat: 'metal', size: 'big', brk: 'none', breakAs: 'topple', variants: 1, interact: 'bench', col: () => [box(0.06, 1.15, 0.8, -1.4, 1.15, 0), box(0.06, 1.15, 0.8, 1.4, 1.15, 0), box(1.5, 0.06, 0.06, 0, 2.3, 0)] },
  slide: { jp: 'すべり台', mode: 'static', mass: 300, hp: 300, mat: 'metal', size: 'big', brk: 'none', breakAs: 'topple', variants: 1, col: () => [box(0.35, 0.9, 0.35, 0, 0.9, -0.7), box(0.3, 0.45, 1.1, 0, 0.7, 0.8)] },
  drinking_fountain: { jp: '水飲み場', mode: 'static', mass: 300, hp: 300, mat: 'concrete', size: 'small', brk: 'none', breakAs: 'shatter', variants: 1, interact: 'drink', col: () => [cyl(0.48, 0.3)] },
  beach_umbrella: { jp: 'パラソル', mode: 'light', mass: 6, hp: 15, mat: 'plastic', size: 'small', brk: 'topple', variants: 4, flammable: true, base: 0.85, col: () => [cyl(0.06, 0.26), cyl(1.1, 0.05, 0, 1.1, 0), { c: [0.15, 1.2], o: [0, 2.1, 0] }] },
  sunbed: { jp: 'ビーチチェア', mode: 'light', mass: 9, hp: 20, mat: 'plastic', size: 'small', brk: 'topple', variants: 1, interact: 'bench', col: () => [box(0.31, 0.2, 0.75, 0, 0.32, 0)] },
  beach_ball: { jp: 'ビーチボール', mode: 'light', mass: 0.4, hp: 5, mat: 'plastic', size: 'small', brk: 'shatter', variants: 1, ball: true, col: () => [{ s: 0.2, o: [0, 0.2, 0] }] },
  buoy: { jp: 'ブイ', mode: 'static', mass: 200, hp: 300, mat: 'plastic', size: 'small', brk: 'none', variants: 2, lamp: true, col: () => [{ s: 0.45, o: [0, 0.25, 0] }] },
  hay_bale: { jp: '干し草ロール', mode: 'light', mass: 180, hp: 50, mat: 'wood', size: 'small', brk: 'topple', variants: 2, flammable: true, col: () => [{ c: [0.6, 0.62], o: [0, 0.62, 0], axis: 'x' }] },
  scarecrow: { jp: 'かかし', mode: 'anchor', mass: 12, hp: 20, mat: 'wood', size: 'small', brk: 'topple', variants: 1, flammable: true, col: () => [cyl(0.95, 0.06), box(0.7, 0.1, 0.1, 0, 1.35, 0)] },
  stone_lantern: { jp: '石灯籠', mode: 'anchor', mass: 400, hp: 160, mat: 'concrete', size: 'small', brk: 'shatter', variants: 1, lamp: true, breakDv: 7, col: () => [cyl(0.85, 0.3)] },
  lantern_post: { jp: '提灯', mode: 'anchor', mass: 30, hp: 30, mat: 'wood', size: 'small', brk: 'topple', variants: 1, lamp: true, flammable: true, col: () => [box(0.07, 1.35, 0.07)] },
  small_torii: { jp: '鳥居', mode: 'static', mass: 600, hp: 600, mat: 'wood', size: 'big', brk: 'none', breakAs: 'topple', variants: 1, col: () => [cyl(1.15, 0.1, -0.85), cyl(1.15, 0.1, 0.85), box(1.3, 0.2, 0.12, 0, 2.25, 0)] },
  billboard: { jp: '看板', mode: 'static', mass: 3000, hp: 900, mat: 'metal', size: 'big', brk: 'none', breakAs: 'topple', variants: 4, col: () => [cyl(3.1, 0.28), box(3.1, 1.6, 0.12, 0, 7.0, 0)] },
  fountain: { jp: '噴水', mode: 'static', mass: 9000, hp: 9000, mat: 'concrete', size: 'big', brk: 'none', variants: 2, interact: 'drink', col: (v) => [cyl(0.3, v === 1 ? 2.2 : 3.1), cyl(0.9, 0.35, 0, 1.2, 0)] },
  flag: { jp: '旗', mode: 'anchor', mass: 60, hp: 50, mat: 'metal', size: 'big', brk: 'topple', variants: 3, col: () => [cyl(4.0, 0.06), cyl(0.12, 0.2)] },
  nobori: { jp: 'のぼり旗', mode: 'light', mass: 5, hp: 10, mat: 'plastic', size: 'small', brk: 'topple', variants: 6, flammable: true, base: 0.85, col: () => [cyl(0.06, 0.18), cyl(1.6, 0.04), box(0.22, 0.9, 0.02, 0.23, 2.15, 0)] },
  fence: { jp: 'フェンス', mode: 'static', mass: 400, hp: 400, mat: 'concrete', size: 'small', brk: 'none', breakAs: 'shatter', variants: 4, col: (v) => [box(1.25, v === 1 ? 0.63 : v === 2 ? 0.5 : 0.92, v === 2 ? 0.35 : 0.08)] },
  atm: { jp: 'ATM', mode: 'anchor', mass: 500, hp: 160, mat: 'metal', size: 'small', brk: 'topple', variants: 1, interact: 'atm', breakDv: 8, col: () => [box(0.48, 0.95, 0.4)] },
  curve_mirror: { jp: 'カーブミラー', mode: 'anchor', mass: 30, hp: 30, mat: 'metal', size: 'small', brk: 'topple', variants: 1, col: () => [cyl(1.5, 0.05), box(0.4, 0.4, 0.05, 0, 3.0, 0.2)] },
  signal_box: { jp: '信号制御機', mode: 'anchor', mass: 120, hp: 80, mat: 'metal', size: 'small', brk: 'topple', variants: 1, col: () => [box(0.33, 0.57, 0.23)] },
  beer_crate: { jp: 'ビールケース', mode: 'light', mass: 8, hp: 15, mat: 'plastic', size: 'small', brk: 'shatter', variants: 6, col: (v) => [box(0.23, 0.15 * (1 + (v % 3)), 0.17)] },
  plastic_chair: { jp: '椅子', mode: 'light', mass: 3, hp: 10, mat: 'plastic', size: 'small', brk: 'topple', variants: 2, interact: 'bench', col: () => [box(0.22, 0.45, 0.22)] },
  cardboard: { jp: '段ボール', mode: 'light', mass: 3, hp: 8, mat: 'wood', size: 'small', brk: 'shatter', variants: 3, flammable: true, col: (v) => {
    const s = [0.5, 0.42, 0.6][v % 3];
    return [box(s / 2, s * 0.35, s * 0.4)];
  } },
  tire_stack: { jp: 'タイヤ', mode: 'light', mass: 40, hp: 60, mat: 'plastic', size: 'small', brk: 'topple', variants: 3, flammable: true, col: (v) => [cyl(0.11 * (2 + (v % 3)), 0.32)] },
  can: { jp: '缶ジュース', mode: 'light', mass: 0.35, hp: 3, mat: 'metal', size: 'small', brk: 'shatter', variants: 4, spawnOnly: true, col: () => [cyl(0.061, 0.034)] },
  cash: { jp: '現金', mode: 'light', mass: 0.2, hp: 1, mat: 'plastic', size: 'small', brk: 'none', variants: 1, spawnOnly: true, pickup: true, col: () => [box(0.08, 0.03, 0.04)] },
};

/** ordered kind list (index = kind id inside chunk records) */
export const KIND_LIST = Object.keys(DEFS);
export const KIND_ID = Object.fromEntries(KIND_LIST.map((k, i) => [k, i]));

for (const k of KIND_LIST) {
  const d = DEFS[k];
  d.kind = k;
  d.id = KIND_ID[k];
  d.carryable = d.mode === 'light' && d.mass <= 40;
  if (!d.breakDv) d.breakDv = 5;
}
