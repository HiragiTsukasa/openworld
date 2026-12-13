// MUGEN CITY — 無限島 macro design (pure data + macro field builders, no system).
//
// Everything here is hand-authored layout in world metres (+X east, +Z south, north = -Z):
// coastlines, offshore islands, mountain ridges, elevation / hill anchors, flat buildable zones,
// rivers, the lake, the desert canyon, biome regions, districts and named sites. The height
// synthesis (heightfield.js) turns these shapes plus noise into the global height grid.
//
// Coordinates were chosen so that downtown セントラル sits at the world origin on the south-east
// coastal plain, with the mountains 無限岳 (720 m) three kilometres north of it.

import { CONFIG } from '../core/config.js';
import { due } from './slice.js';

export const HALF = CONFIG.WORLD_HALF;

// ------------------------------------------------------------------------------------------------
// coastlines
// ------------------------------------------------------------------------------------------------

/** main island outline, clockwise from the north-west cape (control points, smoothed later) */
export const MAIN_COAST = [
  [-5500, -5500], [-4900, -6050], [-4100, -6250], [-3300, -6350], [-2500, -6450],
  // north fishing harbour bay (北港湾)
  [-2050, -6380], [-1880, -6120], [-1640, -5940], [-1330, -5960], [-1080, -6150], [-880, -6460],
  [-300, -6650], [400, -6520], [1100, -6260], [1800, -6060], [2500, -5800],
  // north-east wetland coast and cape
  [3000, -5520], [3600, -5380], [4200, -5060], [4700, -4600],
  // east coast with the east cape cliffs
  [5050, -4000], [5300, -3300], [5150, -2600], [4800, -1950], [4450, -1450],
  // ムゲン湾 (port bay)
  [3950, -1250], [3450, -1060], [3060, -760], [2860, -360], [2960, 60], [3300, 310],
  [3800, 420], [4400, 520],
  // airport promontory
  [5000, 720], [5360, 1250], [5260, 1900], [4800, 2350], [4100, 2560],
  // south coast: the long resort beach ムゲン浜
  [3300, 2660], [2500, 2720], [1600, 2790], [700, 2860], [-200, 2890], [-1100, 2860],
  [-2000, 2780], [-2600, 2820], [-3200, 2860], [-3900, 2720],
  // south-west cape + dune coast
  [-4500, 2500], [-5000, 2160], [-5350, 1660],
  // west coast
  [-5500, 1000], [-5460, 300], [-5560, -400], [-5800, -1100], [-6050, -1800], [-6150, -2600],
  [-6000, -3400], [-6060, -4200], [-5850, -4900],
];

/**
 * Offshore islands. `shape`: centre, radii, rotation and an outline wobble; outlines are built
 * deterministically from it. kind drives the height synthesis.
 */
export const ISLETS = [
  { id: 'homura', name: '焔島', kind: 'volcano', x: 1500, z: 6000, rx: 1250, rz: 1080, rot: 0.3, wobble: 0.12 },
  { id: 'kurogane', name: '鉄島', kind: 'military', x: 6700, z: -2700, rx: 980, rz: 560, rot: 0.35, wobble: 0.08 },
  { id: 'shirahi', name: '白灯島', kind: 'lighthouse', x: 5550, z: -820, rx: 260, rz: 200, rot: 0.6, wobble: 0.15 },
  { id: 'benten', name: '弁天島', kind: 'rock', x: 2500, z: 3500, rx: 160, rz: 120, rot: 0.2, wobble: 0.2 },
  { id: 'kitaiwa', name: '北岩', kind: 'rock', x: -4400, z: -6950, rx: 120, rz: 90, rot: 1.0, wobble: 0.25 },
  { id: 'nishiiwa', name: '西岩', kind: 'rock', x: -6750, z: -3000, rx: 140, rz: 100, rot: 0.4, wobble: 0.25 },
];

// ------------------------------------------------------------------------------------------------
// relief
// ------------------------------------------------------------------------------------------------

/** base elevation anchors [x, z, height, radius]: smooth Shepard interpolation, background 18 m */
export const BASE_ANCHORS = [
  // ムゲンシティ coastal plain (rises gently from the beach to the hills)
  [0, 0, 4, 1400], [0, 2250, 3, 900], [-1000, 1900, 4, 800], [1000, 1900, 4, 900], [2000, 1300, 5, 800],
  [1900, 500, 6, 900], [2500, -300, 5, 700], [-1200, 300, 10, 900], [300, -1000, 20, 700],
  [-300, -1600, 60, 650], [-1350, -900, 26, 700], [1200, -1150, 28, 750],
  // airport promontory
  [4000, 1400, 6, 1300], [4700, 1700, 7, 700],
  // east plains (farmland) and the north-east wetlands
  [3200, -2600, 32, 1400], [2300, -1900, 26, 900], [4300, -3300, 48, 900], [3100, -5050, 1.5, 750],
  [4100, -4400, 30, 700],
  // north coast lowlands + north river valley
  [-1500, -5750, 7, 700], [-2600, -5300, 34, 900], [500, -5950, 24, 900], [-1300, -5000, 60, 600],
  // west: desert plateau, desert town, dune coast
  [-4400, -300, 42, 1900], [-4000, 900, 28, 650], [-4900, 1600, 14, 800], [-5100, -2500, 60, 800],
  // the lake basin and the onsen valley
  [-2300, -2150, 178, 1050], [1500, -2650, 206, 650],
  // river 無限川 corridor and the south-west plain
  [-2700, -500, 40, 800], [-3200, 1700, 12, 900], [-2300, 1500, 10, 700],
  // west hills, north-west forest plateau
  [-3400, -1000, 80, 900], [-4700, -4700, 70, 1500], [-3600, -5600, 50, 800],
  // offshore islands
  [6700, -2700, 11, 1000], [5550, -820, 20, 300],
];

/** hill amplitude anchors [x, z, amplitude (m), radius]; background 26 m */
export const HILL_ANCHORS = [
  [500, 700, 2, 2300], [4000, 1400, 0, 1300], [2700, -300, 1, 800],
  [-300, -1500, 22, 700],
  [3200, -2600, 9, 1500], [3100, -5050, 0.5, 700],
  [-4400, -300, 10, 1700], [-4000, 900, 1, 500], [-4900, 1600, 3, 800],
  [-2300, -2150, 26, 1100], [1500, -2650, 6, 450],
  [-4700, -4700, 75, 1500], [-3400, -1000, 55, 900], [-1500, -5750, 3, 600], [-2600, -5300, 28, 800],
  [-3200, 1700, 10, 900], [-2300, 1400, 8, 700],
  [6700, -2700, 2, 1000],
];

/**
 * Mountain ridges: polylines of [x, z, crest height above base (m), half width (m)].
 * The envelope falls off with distance from the crest; noise sculpts spurs and valleys.
 */
export const RIDGES = [
  // 無限山脈 (main range, west → east, through 無限岳)
  [[-4700, -4350, 200, 1200], [-3800, -3950, 330, 1400], [-2900, -3550, 400, 1400], [-1900, -3330, 440, 1400],
    [-700, -2980, 560, 1650], [300, -3320, 470, 1550], [1300, -3720, 400, 1400], [2200, -4120, 320, 1250],
    [3000, -4420, 210, 1050]],
  // north spur towards the north cape
  [[-700, -3200, 480, 1300], [-600, -4300, 330, 1000], [-250, -5300, 170, 800]],
  // north-west spur (between the forest plateau and the north coast)
  [[-2900, -3600, 380, 1100], [-3500, -4800, 230, 900], [-3700, -5650, 110, 650]],
  // south-west spur (hills between the lake and the desert)
  [[-2900, -3500, 360, 1000], [-3300, -2500, 230, 850], [-3600, -1600, 110, 750]],
  // south-east spur (separates the onsen valley from the city hills)
  [[200, -3250, 430, 1100], [800, -2150, 220, 800], [1100, -1450, 90, 600]],
];

/** cones [x, z, height, radius, power, craterR, craterDepth, summitFlatR] */
export const CONES = [
  // 無限岳 summit (flat observatory summit ~110 m radius)
  [-700, -2970, 230, 1300, 1.6, 0, 0, 120],
  // 焔島 volcano with crater
  [1500, 6000, 470, 1180, 1.75, 230, 95, 0],
  // lighthouse island knoll
  [5550, -820, 22, 230, 1.5, 0, 0, 0],
];

/** absolute summit elevation of 無限岳 (the flat top) */
export const PEAK = { x: -700, z: -2970, y: 722, name: '無限岳' };

/**
 * Flat buildable zones: rounded rectangles {x, z, hw, hd, rot, h (null = follow the smooth base
 * elevation), blend (m), w (strength)}.
 */
export const FLATS = [
  { id: 'city', x: 450, z: 600, hw: 2200, hd: 1900, rot: 0, h: null, blend: 500, w: 0.88 },
  { id: 'port', x: 2650, z: -250, hw: 650, hd: 700, rot: 0.2, h: 4, blend: 250, w: 1 },
  { id: 'airport', x: 4000, z: 1420, hw: 1150, hd: 470, rot: 0, h: 6, blend: 300, w: 1 },
  { id: 'beach', x: 300, z: 2450, hw: 2400, hd: 330, rot: 0.02, h: null, blend: 200, w: 0.9 },
  { id: 'fishing', x: -1480, z: -5760, hw: 420, hd: 260, rot: 0.1, h: 6, blend: 200, w: 0.95 },
  { id: 'onsen', x: 1500, z: -2620, hw: 300, hd: 230, rot: -0.3, h: 206, blend: 180, w: 0.92 },
  { id: 'desert_town', x: -4000, z: 900, hw: 340, hd: 300, rot: 0.15, h: 28, blend: 220, w: 0.95 },
  { id: 'village', x: 3400, z: -2400, hw: 360, hd: 300, rot: -0.2, h: 30, blend: 250, w: 0.93 },
  { id: 'military', x: 6700, z: -2700, hw: 700, hd: 330, rot: 0.35, h: 10, blend: 160, w: 1 },
  { id: 'farm_east', x: 3000, z: -2900, hw: 1100, hd: 800, rot: -0.3, h: null, blend: 400, w: 0.6 },
];

/** coastal cliffs [x, z, radius, cliff top height] */
export const CLIFFS = [
  [-3800, -6300, 1700, 42], [-300, -6650, 650, 38], [5300, -3200, 900, 48], [-4550, 2450, 750, 34],
  [-6100, -3300, 900, 30], [6700, -2700, 1100, 9], [5550, -820, 320, 18], [1900, 6900, 900, 60],
];

/** beaches [x, z, radius, width (m of sand)] */
export const BEACHES = [
  [0, 2880, 2700, 130], [-5400, 1200, 1100, 110], [3500, -5350, 900, 80], [-1450, -5960, 320, 40],
  [1000, 5000, 700, 50], [4600, 2400, 600, 50],
];

/** desert, dune field, canyon */
export const DESERT = { x: -4400, z: -250, rx: 1350, rz: 2050, rot: 0.08, blend: 700 };
export const DUNES = { x: -4900, z: 1550, r: 950, blend: 450, wavelength: 95, height: 7 };
export const CANYON = {
  name: '赤岩峡谷',
  points: [[-3450, -2350], [-3700, -2000], [-4000, -1650], [-4350, -1350], [-4800, -1220], [-5300, -1170], [-5900, -1150]],
  depth: 62, floorHalf: 26, wallHalf: 120, terrace: 13,
};

/** blob regions [x, z, radius, strength] */
export const FORESTS = [
  [-1500, -4800, 2300, 1], [-4600, -4600, 1600, 1], [2000, -4700, 1200, 0.95], [-1200, -2300, 1300, 0.8],
  [1200, -2350, 950, 0.85], [-3400, -1000, 900, 0.7], [600, -5900, 700, 0.6], [4300, -3600, 600, 0.6],
  [-2600, -400, 600, 0.55], [1500, 6000, 700, 0.3],
];
export const FARMS = [
  [3100, -2700, 1300, 1], [2300, -1900, 700, 0.9], [-2600, -5300, 750, 0.9], [-3200, 1700, 800, 0.85],
  [4400, -3400, 500, 0.7],
];
export const WETLANDS = [[3100, -5080, 700, 1], [-2650, 2500, 350, 0.7], [-2000, -2800, 260, 0.6]];

// ------------------------------------------------------------------------------------------------
// water
// ------------------------------------------------------------------------------------------------

export const LAKE = {
  id: 'mugen_lake',
  name: 'ムゲン湖',
  level: 168,
  outline: [[-2980, -2520], [-2660, -2720], [-2240, -2680], [-1850, -2470], [-1660, -2160],
    [-1800, -1880], [-2050, -1790], [-2330, -1880], [-2620, -1920], [-2880, -2160]],
  depth: 16,
};

/** dam across the lake outlet (landmarks build the structure) */
export const DAM = { x: -2090, z: -1735, yaw: 0.12, width: 230, crest: 172, name: 'ムゲンダム' };

/** rivers: polyline source → mouth, widths in metres */
export const RIVERS = [
  { id: 'mugen_river', name: '無限川', from: 'lake', points: [[-2090, -1700], [-2200, -1300], [-2450, -800], [-2800, -300], [-3020, 300], [-3080, 1000], [-2900, 1700], [-2720, 2300], [-2640, 2950]], w0: 18, w1: 42, valley: 190 },
  { id: 'kita_river', name: '北川', points: [[-820, -4200], [-1000, -4700], [-1250, -5150], [-1480, -5550], [-1600, -6050]], w0: 9, w1: 22, valley: 150 },
  { id: 'higashi_river', name: '東川', points: [[620, -3150], [1100, -2950], [1600, -2860], [2200, -2760], [2800, -3050], [3200, -3700], [3330, -4500], [3300, -5300], [3280, -5700]], w0: 8, w1: 30, valley: 170 },
];

/** small ponds [x, z, radius] (level follows the local ground) */
export const PONDS = [[3000, -4950, 60], [3260, -5180, 45], [2880, -5220, 38], [-2560, 2420, 40], [-1950, -2800, 35], [3600, -2150, 30], [-2450, -5250, 28]];

// ------------------------------------------------------------------------------------------------
// districts
// ------------------------------------------------------------------------------------------------

/** the main city boundary (districts of ムゲンシティ apply inside) */
export const CITY_BOUNDS = [
  [-1950, -1900], [-600, -2050], [1300, -1750], [2300, -1250], [3300, -1300], [4500, -1200],
  [5500, 700], [5500, 2700], [3000, 2900], [-2350, 3000], [-2350, 1200], [-2150, -400],
];

/**
 * District table. City districts are Voronoi cells of their `seed` inside CITY_BOUNDS (weight =
 * size bias in metres); towns are discs; nature regions are Voronoi cells of their seeds over
 * the remaining land. Fields consumed downstream: id, name, type, style, wealth, density,
 * baseY (typical ground height), flatness (0..1), biome.
 */
export const DISTRICT_DEFS = [
  // ---- ムゲンシティ
  { id: 'central', name: 'セントラル', type: 'downtown', style: 'downtown', kind: 'city', seed: [0, -20], label: [-30, -300], weight: 120, wealth: 0.8, density: 1, baseY: 7, flatness: 0.95, biome: 'urban', color: '#8f97b8' },
  { id: 'neon', name: 'ネオン街', type: 'entertainment', style: 'neon', kind: 'city', seed: [720, 260], weight: 0, wealth: 0.55, density: 0.92, baseY: 6, flatness: 0.95, biome: 'urban', color: '#b88fb8' },
  { id: 'oldtown', name: '旧市街', type: 'oldtown', style: 'oldtown', kind: 'city', seed: [-760, -560], weight: 0, wealth: 0.5, density: 0.6, baseY: 14, flatness: 0.8, biome: 'urban', color: '#b8a08f' },
  { id: 'hills', name: 'ムゲンヒルズ', type: 'hills', style: 'hills', kind: 'city', seed: [-150, -1450], weight: 40, wealth: 0.95, density: 0.3, baseY: 60, flatness: 0.45, biome: 'suburb', color: '#a7b89a' },
  { id: 'res_west', name: '西住宅街', type: 'residential', style: 'residential', kind: 'city', seed: [-1450, 600], weight: 80, wealth: 0.5, density: 0.55, baseY: 9, flatness: 0.85, biome: 'suburb', color: '#c2b892' },
  { id: 'res_north', name: '北住宅街', type: 'residential', style: 'residential', kind: 'city', seed: [900, -1050], weight: 40, wealth: 0.6, density: 0.5, baseY: 24, flatness: 0.75, biome: 'suburb', color: '#bcb48e' },
  { id: 'res_south', name: '南住宅街', type: 'residential', style: 'residential', kind: 'city', seed: [500, 1350], weight: 60, wealth: 0.55, density: 0.6, baseY: 5, flatness: 0.9, biome: 'suburb', color: '#c6bc96' },
  { id: 'university', name: 'ムゲン大学', type: 'campus', style: 'campus', kind: 'city', seed: [-1450, -850], weight: 0, wealth: 0.6, density: 0.35, baseY: 26, flatness: 0.8, biome: 'suburb', color: '#9fb6a6' },
  { id: 'stadium', name: 'スタジアム地区', type: 'campus', style: 'campus', kind: 'city', seed: [1500, 450], weight: 0, wealth: 0.5, density: 0.4, baseY: 6, flatness: 0.95, biome: 'urban', color: '#9fb0be' },
  { id: 'industrial', name: '工業地帯', type: 'industrial', style: 'industrial', kind: 'city', seed: [2000, -650], weight: 30, wealth: 0.3, density: 0.45, baseY: 6, flatness: 0.95, biome: 'industrial', color: '#a49b90' },
  { id: 'port', name: 'ムゲン港', type: 'port', style: 'port', kind: 'city', seed: [2750, -350], weight: 0, wealth: 0.35, density: 0.4, baseY: 4, flatness: 1, biome: 'industrial', color: '#93a0a8' },
  { id: 'beach', name: 'ビーチリゾート', type: 'resort', style: 'beach', kind: 'city', seed: [-150, 2420], weight: 40, wealth: 0.75, density: 0.4, baseY: 3, flatness: 0.9, biome: 'beach', color: '#e3d3a0' },
  { id: 'airport', name: 'ムゲン空港', type: 'airport', style: 'airport', kind: 'city', seed: [4050, 1450], weight: 260, wealth: 0.6, density: 0.15, baseY: 6, flatness: 1, biome: 'airport', color: '#a8acb4' },
  { id: 'res_east', name: '東住宅街', type: 'residential', style: 'residential', kind: 'city', seed: [2300, 1550], weight: 40, wealth: 0.45, density: 0.55, baseY: 5, flatness: 0.9, biome: 'suburb', color: '#c0b690' },
  // ---- towns
  { id: 'fishing_town', name: '北の港町', type: 'fishing', style: 'fishing', kind: 'town', circle: [-1480, -5780, 520], wealth: 0.35, density: 0.35, baseY: 6, flatness: 0.9, biome: 'suburb', color: '#9db3c2' },
  { id: 'onsen_town', name: '山の温泉町', type: 'onsen', style: 'onsen', kind: 'town', circle: [1500, -2640, 400], wealth: 0.6, density: 0.4, baseY: 206, flatness: 0.85, biome: 'suburb', color: '#c2a49d' },
  { id: 'desert_town', name: '砂漠の町', type: 'desert', style: 'desert', kind: 'town', circle: [-4000, 900, 440], wealth: 0.25, density: 0.3, baseY: 28, flatness: 0.9, biome: 'desert', color: '#d6b98a' },
  { id: 'farm_village', name: '農村', type: 'village', style: 'village', kind: 'town', circle: [3400, -2400, 460], wealth: 0.3, density: 0.2, baseY: 30, flatness: 0.85, biome: 'farmland', color: '#b6c08a' },
  { id: 'military_base', name: '鉄島基地', type: 'military', style: 'industrial', kind: 'town', circle: [6700, -2700, 1000], wealth: 0.4, density: 0.15, baseY: 10, flatness: 1, biome: 'industrial', color: '#8e9a86' },
  // ---- named natural regions
  { id: 'mt_mugen', name: '無限岳', type: 'mountain', style: 'rural', kind: 'nature', seed: [-700, -3100], weight: 300, wealth: 0.2, density: 0, baseY: 450, flatness: 0.05, biome: 'mountain', color: '#8d8f86' },
  { id: 'east_range', name: '東山', type: 'mountain', style: 'rural', kind: 'nature', seed: [1800, -3900], weight: 0, wealth: 0.2, density: 0, baseY: 300, flatness: 0.1, biome: 'mountain', color: '#8f9488' },
  { id: 'west_range', name: '西山', type: 'mountain', style: 'rural', kind: 'nature', seed: [-3400, -3800], weight: 0, wealth: 0.2, density: 0, baseY: 300, flatness: 0.1, biome: 'mountain', color: '#8f9488' },
  { id: 'north_forest', name: '北の森', type: 'forest', style: 'rural', kind: 'nature', seed: [-1600, -4800], weight: 200, wealth: 0.2, density: 0.02, baseY: 150, flatness: 0.3, biome: 'forest', color: '#6f9a5c' },
  { id: 'nw_highland', name: '西の高原', type: 'forest', style: 'rural', kind: 'nature', seed: [-4700, -4700], weight: 200, wealth: 0.2, density: 0.02, baseY: 120, flatness: 0.3, biome: 'forest', color: '#759d5e' },
  { id: 'lake_district', name: 'ムゲン湖畔', type: 'lake', style: 'rural', kind: 'nature', seed: [-2300, -2150], label: [-2330, -1640], weight: 150, wealth: 0.5, density: 0.03, baseY: 175, flatness: 0.4, biome: 'forest', color: '#7aa476' },
  { id: 'west_desert', name: '西の砂漠', type: 'desert', style: 'desert', kind: 'nature', seed: [-4600, -300], weight: 400, wealth: 0.15, density: 0.01, baseY: 40, flatness: 0.4, biome: 'desert', color: '#d9c08f' },
  { id: 'canyon', name: '赤岩峡谷', type: 'canyon', style: 'desert', kind: 'nature', seed: [-4500, -1450], weight: 0, wealth: 0.15, density: 0, baseY: 20, flatness: 0.1, biome: 'desert', color: '#c99a72' },
  { id: 'east_plains', name: '東の平野', type: 'farmland', style: 'village', kind: 'nature', seed: [3200, -3100], weight: 250, wealth: 0.3, density: 0.04, baseY: 35, flatness: 0.7, biome: 'farmland', color: '#a9bc7a' },
  { id: 'wetland', name: '東湿原', type: 'wetland', style: 'rural', kind: 'nature', seed: [3100, -5100], weight: 50, wealth: 0.2, density: 0, baseY: 2, flatness: 0.9, biome: 'wetland', color: '#86a689' },
  { id: 'north_coast', name: '北海岸', type: 'coast', style: 'rural', kind: 'nature', seed: [700, -5900], weight: 0, wealth: 0.3, density: 0.02, baseY: 25, flatness: 0.5, biome: 'forest', color: '#7ea36a' },
  { id: 'river_valley', name: '無限川流域', type: 'farmland', style: 'village', kind: 'nature', seed: [-2900, 900], weight: 0, wealth: 0.3, density: 0.04, baseY: 15, flatness: 0.6, biome: 'farmland', color: '#a2ba7e' },
  { id: 'satoyama', name: '里山', type: 'rural', style: 'rural', kind: 'nature', seed: [-2600, -900], weight: 0, wealth: 0.3, density: 0.03, baseY: 60, flatness: 0.4, biome: 'forest', color: '#7fae62' },
  { id: 'homura_island', name: '焔島', type: 'volcano', style: 'rural', kind: 'island', islet: 'homura', wealth: 0.1, density: 0, baseY: 150, flatness: 0.1, biome: 'mountain', color: '#7d746c' },
  { id: 'shirahi_island', name: '白灯島', type: 'island', style: 'rural', kind: 'island', islet: 'shirahi', wealth: 0.2, density: 0, baseY: 15, flatness: 0.3, biome: 'beach', color: '#a9a89a' },
  { id: 'benten_island', name: '弁天島', type: 'island', style: 'rural', kind: 'island', islet: 'benten', wealth: 0.2, density: 0, baseY: 8, flatness: 0.3, biome: 'beach', color: '#a9a89a' },
  { id: 'rocks', name: '岩礁', type: 'island', style: 'rural', kind: 'island', islet: '*', wealth: 0.1, density: 0, baseY: 5, flatness: 0.1, biome: 'beach', color: '#9c9a90' },
];

/** named sites other modules may build on (landmarks, roads stage 2, missions) */
export const SITES = {
  peak: { x: PEAK.x, z: PEAK.z, name: '無限岳山頂' },
  observatory: { x: -660, z: -2990, name: '無限岳天文台' },
  radio_tower: { x: -760, z: -2930, name: '無限岳電波塔' },
  dam: { x: DAM.x, z: DAM.z, yaw: DAM.yaw, name: DAM.name },
  lighthouse: { x: 5550, z: -820, name: '白灯島灯台' },
  crater: { x: 1500, z: 6000, name: '焔島火口' },
  military_base: { x: 6700, z: -2700, name: '鉄島基地' },
  runway: { x: 4000, z: 1420, yaw: Math.PI / 2, length: 1800, width: 45, name: 'ムゲン空港 滑走路' },
  port: { x: 2900, z: -380, name: 'ムゲン港' },
  bridge: { ax: 4440, az: -1420, bx: 4380, bz: 560, name: 'ムゲン大橋' },
  fishing_harbor: { x: -1480, z: -5930, name: '北港' },
  onsen: { x: 1500, z: -2640, name: '山の温泉郷' },
  desert_town: { x: -4000, z: 900, name: '砂漠の町' },
  village: { x: 3400, z: -2400, name: '農村' },
  beach: { x: -100, z: 2700, name: 'ムゲン浜' },
  canyon_view: { x: -4300, z: -1550, name: '赤岩峡谷展望台' },
  shrine_benten: { x: 2500, z: 3500, name: '弁天島神社' },
};

// ------------------------------------------------------------------------------------------------
// geometry helpers
// ------------------------------------------------------------------------------------------------

/** closed Catmull-Rom resample of control points → [x0, z0, x1, z1, ...] (flat array) */
export function smoothClosed(ctrl, step) {
  const out = [];
  const n = ctrl.length;
  for (let i = 0; i < n; i++) {
    const p0 = ctrl[(i - 1 + n) % n];
    const p1 = ctrl[i];
    const p2 = ctrl[(i + 1) % n];
    const p3 = ctrl[(i + 2) % n];
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const k = Math.max(1, Math.ceil(len / step));
    for (let s = 0; s < k; s++) {
      const t = s / k;
      const t2 = t * t;
      const t3 = t2 * t;
      for (let c = 0; c < 2; c++) {
        out.push(0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3));
      }
    }
  }
  return out;
}

/** open Catmull-Rom resample → [{x, z, s}] with arc length s */
export function smoothOpen(ctrl, step) {
  const out = [];
  const n = ctrl.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = ctrl[Math.max(0, i - 1)];
    const p1 = ctrl[i];
    const p2 = ctrl[i + 1];
    const p3 = ctrl[Math.min(n - 1, i + 2)];
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const k = Math.max(1, Math.ceil(len / step));
    for (let s = 0; s < k; s++) {
      const t = s / k;
      const t2 = t * t;
      const t3 = t2 * t;
      const v = [0, 0];
      for (let c = 0; c < 2; c++) {
        v[c] = 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3);
      }
      out.push({ x: v[0], z: v[1], s: 0 });
    }
  }
  out.push({ x: ctrl[n - 1][0], z: ctrl[n - 1][1], s: 0 });
  let s = 0;
  for (let i = 1; i < out.length; i++) {
    s += Math.hypot(out[i].x - out[i - 1].x, out[i].z - out[i - 1].z);
    out[i].s = s;
  }
  return out;
}

/** islet outline (flat [x, z, ...]) from its ellipse + deterministic wobble */
export function isletOutline(I, noise) {
  const n = 72;
  const ctrl = [];
  const c = Math.cos(I.rot);
  const s = Math.sin(I.rot);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    // broad lobes + smaller headlands / coves
    const w = 1 + I.wobble * noise.fbm(Math.cos(a) * 1.3 + I.x * 0.001, Math.sin(a) * 1.3 + I.z * 0.001, 3) +
      I.wobble * 0.55 * noise.s(Math.cos(a) * 4.1 + I.z * 0.002, Math.sin(a) * 4.1 - I.x * 0.002);
    const lx = Math.cos(a) * I.rx * w;
    const lz = Math.sin(a) * I.rz * w;
    ctrl.push([I.x + lx * c - lz * s, I.z + lx * s + lz * c]);
  }
  return smoothClosed(ctrl, 40);
}

/** point in polygon for a flat [x, z, ...] array */
export function inFlatPoly(x, z, pts) {
  let inside = false;
  const n = pts.length >> 1;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pts[i * 2];
    const zi = pts[i * 2 + 1];
    const xj = pts[j * 2];
    const zj = pts[j * 2 + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** point in polygon for [[x, z], ...] */
export function inPoly(x, z, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0];
    const zi = pts[i][1];
    const xj = pts[j][0];
    const zj = pts[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Scanline rasterisation of closed flat polygons into a mask (grid n × n, spacing `step`,
 * origin -HALF). Cells whose centre lies inside get `value`.
 */
export function rasterPolys(mask, n, step, polys, value) {
  const xs = [];
  for (let iz = 0; iz < n; iz++) {
    const z = iz * step - HALF;
    xs.length = 0;
    for (let p = 0; p < polys.length; p++) {
      const pts = polys[p];
      const m = pts.length >> 1;
      for (let i = 0, j = m - 1; i < m; j = i++) {
        const zi = pts[i * 2 + 1];
        const zj = pts[j * 2 + 1];
        if (zi > z !== zj > z) {
          const xi = pts[i * 2];
          const xj = pts[j * 2];
          xs.push(xi + ((z - zi) * (xj - xi)) / (zj - zi));
        }
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      let i0 = Math.ceil((xs[k] + HALF) / step);
      let i1 = Math.floor((xs[k + 1] + HALF) / step);
      if (i0 < 0) i0 = 0;
      if (i1 > n - 1) i1 = n - 1;
      for (let ix = i0; ix <= i1; ix++) mask[iz * n + ix] = value;
    }
  }
}

/** 1D squared Euclidean distance transform (Felzenszwalb) */
function edt1d(f, n, d, v, zz) {
  let k = 0;
  v[0] = 0;
  zz[0] = -Infinity;
  zz[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= zz[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    zz[k] = s;
    zz[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (zz[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

/**
 * signedDistance(mask, n, step) → Float32Array signed distance in metres (+ inside the mask),
 * exact Euclidean distance between cell centres, ±half a cell at the boundary.
 */
export function signedDistance(mask, n, step) {
  const it = signedDistanceSliced(mask, n, step);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/** signedDistance as a generator (time-sliced loading): yields now and then, returns the field */
export function* signedDistanceSliced(mask, n, step) {
  const INF = 1e20;
  const out = new Float32Array(n * n);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const zz = new Float64Array(n + 1);
  const pass = function* (inside) {
    const g = new Float64Array(n * n);
    for (let i = 0; i < n * n; i++) g[i] = (mask[i] !== 0) === inside ? INF : 0;
    // columns
    for (let x = 0; x < n; x++) {
      if ((x & 15) === 0 && due()) yield;
      for (let y = 0; y < n; y++) f[y] = g[y * n + x];
      edt1d(f, n, d, v, zz);
      for (let y = 0; y < n; y++) g[y * n + x] = d[y];
    }
    // rows
    for (let y = 0; y < n; y++) {
      if ((y & 15) === 0 && due()) yield;
      for (let x = 0; x < n; x++) f[x] = g[y * n + x];
      edt1d(f, n, d, v, zz);
      for (let x = 0; x < n; x++) g[y * n + x] = d[x];
    }
    return g;
  };
  const dIn = yield* pass(true); // for inside cells: squared distance to the nearest outside cell
  const dOut = yield* pass(false);
  if (due()) yield;
  for (let i = 0; i < n * n; i++) {
    out[i] = mask[i] !== 0 ? (Math.sqrt(dIn[i]) - 0.5) * step : -(Math.sqrt(dOut[i]) - 0.5) * step;
  }
  return out;
}

/** distance from (x, z) to a polyline [{x, z}] → {d, i, t} (segment index + parameter) */
export function polyDistance(x, z, pts, out) {
  let best = Infinity;
  let bi = 0;
  let bt = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const l2 = ex * ex + ez * ez;
    let t = l2 > 0 ? ((x - a.x) * ex + (z - a.z) * ez) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = x - a.x - ex * t;
    const dz = z - a.z - ez * t;
    const d2 = dx * dx + dz * dz;
    if (d2 < best) {
      best = d2;
      bi = i;
      bt = t;
    }
  }
  out.d = Math.sqrt(best);
  out.i = bi;
  out.t = bt;
  return out;
}
