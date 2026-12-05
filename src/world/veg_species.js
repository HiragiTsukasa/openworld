// MUGEN CITY — vegetation species catalogue (data; helper of G.vegetation, module `veg`).
//
// kind: 'tree'  → near 3D (trunk + leaf-card crown) / mid (simplified) / far (impostor card),
//                 trunk collider inside the physics ring, instance data from LOD ≤ 1 chunks;
//       'plant' → shrubs, ground cover, crops, beach / water plants (LOD 0 chunks, one LOD,
//                 dithered fade at `fade` m);
//       'rock'  → rock material (wet / snow aware), near + mid geometry, collider when big.
// Fields: jp (UI name), h (typical height m of the unit model), col {r, h} trunk collider
// (radius / height m, scaled with the instance) or null (passable), brk: breakable by heavy
// vehicles / explosions (impulse threshold in kN·s-ish units), fuel 0..1 (flammable),
// fruit: inventory item id when harvestable (収穫), variants, shadow (casts shadows near).

export const SPECIES = [
  // ---- trees -------------------------------------------------------------------------------
  { id: 'broad', jp: '広葉樹', kind: 'tree', h: 11, col: { r: 0.34, h: 4 }, brk: 0, fuel: 0.7, variants: 2, shadow: true },
  { id: 'birch', jp: 'シラカバ', kind: 'tree', h: 12, col: { r: 0.2, h: 4 }, brk: 26, fuel: 0.75, variants: 1, shadow: true },
  { id: 'sakura', jp: '桜', kind: 'tree', h: 7.5, col: { r: 0.3, h: 2.6 }, brk: 0, fuel: 0.6, variants: 2, shadow: true },
  { id: 'maple', jp: 'モミジ', kind: 'tree', h: 8, col: { r: 0.22, h: 3 }, brk: 24, fuel: 0.65, variants: 2, shadow: true },
  { id: 'cedar', jp: 'スギ', kind: 'tree', h: 20, col: { r: 0.36, h: 5 }, brk: 0, fuel: 0.9, variants: 2, shadow: true },
  { id: 'pine', jp: 'マツ', kind: 'tree', h: 10, col: { r: 0.28, h: 3.5 }, brk: 0, fuel: 0.95, variants: 2, shadow: true },
  { id: 'palm', jp: 'ヤシ', kind: 'tree', h: 10, col: { r: 0.22, h: 4 }, brk: 30, fuel: 0.5, variants: 2, shadow: true, fruit: 'coconut' },
  { id: 'bamboo', jp: '竹', kind: 'tree', h: 11, col: { r: 0.32, h: 4 }, brk: 14, fuel: 0.8, variants: 1, shadow: true },
  { id: 'cactus', jp: 'サボテン', kind: 'tree', h: 4.5, col: { r: 0.3, h: 3 }, brk: 8, fuel: 0.15, variants: 2, shadow: true },
  { id: 'dead', jp: '枯れ木', kind: 'tree', h: 8, col: { r: 0.24, h: 3.5 }, brk: 12, fuel: 1, variants: 2, shadow: true },
  { id: 'willow', jp: 'ヤナギ', kind: 'tree', h: 8, col: { r: 0.36, h: 2.8 }, brk: 0, fuel: 0.5, variants: 1, shadow: true },
  { id: 'fruit', jp: '柿の木', kind: 'tree', h: 5.5, col: { r: 0.18, h: 2.2 }, brk: 18, fuel: 0.6, variants: 2, shadow: true, fruit: 'kaki' },
  { id: 'street', jp: 'イチョウ', kind: 'tree', h: 9, col: { r: 0.24, h: 3.5 }, brk: 28, fuel: 0.6, variants: 1, shadow: true },
  { id: 'stump', jp: '切り株', kind: 'tree', h: 0.6, col: { r: 0.3, h: 0.6 }, brk: 0, fuel: 0.3, variants: 1, shadow: true },
  // ---- plants ------------------------------------------------------------------------------
  { id: 'bush', jp: '茂み', kind: 'plant', h: 1.2, col: null, fuel: 0.7, variants: 1, fade: 110, shadow: true, rustle: 0.9 },
  { id: 'azalea', jp: 'ツツジ', kind: 'plant', h: 1, col: null, fuel: 0.6, variants: 2, fade: 100, shadow: true, rustle: 0.8 },
  { id: 'hedge', jp: '生け垣', kind: 'plant', h: 1.1, col: null, fuel: 0.7, variants: 1, fade: 130, shadow: true, rustle: 1.1 },
  { id: 'fern', jp: 'シダ', kind: 'plant', h: 0.8, col: null, fuel: 0.6, variants: 1, fade: 60, rustle: 0.6 },
  { id: 'flowers', jp: '花', kind: 'plant', h: 0.5, col: null, fuel: 0.4, variants: 2, fade: 55 },
  { id: 'reeds', jp: 'アシ', kind: 'plant', h: 2, col: null, fuel: 0.8, variants: 1, fade: 90, rustle: 0.9 },
  { id: 'tallgrass', jp: '草むら', kind: 'plant', h: 0.8, col: null, fuel: 0.9, variants: 2, fade: 75, rustle: 0.5 },
  { id: 'dryshrub', jp: '枯れ草', kind: 'plant', h: 0.9, col: null, fuel: 1, variants: 1, fade: 80, rustle: 0.6 },
  { id: 'rice', jp: '稲', kind: 'plant', h: 0.8, col: null, fuel: 0.5, variants: 1, fade: 85, fruit: 'rice' },
  { id: 'veg', jp: 'キャベツ', kind: 'plant', h: 0.45, col: null, fuel: 0.2, variants: 1, fade: 60, fruit: 'cabbage' },
  { id: 'corn', jp: 'トウモロコシ', kind: 'plant', h: 2.2, col: null, fuel: 0.6, variants: 1, fade: 95, fruit: 'corn', rustle: 0.8 },
  { id: 'lotus', jp: 'ハス', kind: 'plant', h: 0.2, col: null, fuel: 0, variants: 2, fade: 70, water: true },
  { id: 'seaweed', jp: '海藻', kind: 'plant', h: 2.4, col: null, fuel: 0, variants: 1, fade: 45, water: true },
  { id: 'barrel', jp: 'タルサボテン', kind: 'plant', h: 0.6, col: null, fuel: 0.1, variants: 1, fade: 70, shadow: true },
  { id: 'shells', jp: '貝殻', kind: 'plant', h: 0.05, col: null, fuel: 0, variants: 1, fade: 26 },
  { id: 'drift', jp: '流木', kind: 'plant', h: 0.3, col: null, fuel: 0.8, variants: 1, fade: 70, shadow: true },
  // ---- rocks -------------------------------------------------------------------------------
  { id: 'rock', jp: '岩', kind: 'rock', h: 0.6, col: null, fuel: 0, variants: 2, fade: 120, shadow: true },
  { id: 'boulder', jp: '大岩', kind: 'rock', h: 2.5, col: { r: 0.85, h: 1 }, fuel: 0, variants: 2, fade: 300, shadow: true },
];

export const SP = {};
SPECIES.forEach((s, i) => {
  s.index = i;
  SP[s.id] = s;
});

/** packed species/variant code stored in instance data: species * 8 + variant */
export const pack = (sp, v) => sp * 8 + v;
export const spOf = (code) => code >> 3;
export const varOf = (code) => code & 7;
