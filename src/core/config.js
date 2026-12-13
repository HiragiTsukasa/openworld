// MUGEN CITY — global constants and quality presets.
// Pure data: safe to import from anywhere (no side effects, no dependencies).

/**
 * Global engine / world constants. Treat as read-only at runtime
 * (the only field changed at boot is WORLD_SEED when `?seed=N` is given).
 */
export const CONFIG = {
  TITLE: 'MUGEN CITY',
  VERSION: '0.1.0',

  // ---- persistence -------------------------------------------------------
  SAVE_KEY: 'mugencity.save.v1',
  SETTINGS_KEY: 'mugencity.settings.v1',
  AUTOSAVE_SEC: 60,

  // ---- world -------------------------------------------------------------
  WORLD_SEED: 20260417,
  WORLD_SIZE: 16384,
  WORLD_HALF: 8192,
  CHUNK: 256,
  CHUNKS_PER_SIDE: 64,
  SEA_LEVEL: 0,
  // soft world boundary (players / vehicles): pushed back inside the last WORLD_EDGE_ZONE m,
  // held at |x|, |z| = WORLD_LIMIT (inside the chunk grid, so streaming never runs out)
  WORLD_LIMIT: 8160,
  WORLD_EDGE_ZONE: 200,
  GRAVITY: -14.7,
  DRIVE_SIDE: 'left',

  // ---- simulation --------------------------------------------------------
  FIXED_DT: 1 / 60,
  MAX_FIXED_STEPS: 3,
  MAX_FRAME_DT: 0.1,
  DAY_LENGTH_SEC: 1440,
  START_HOUR: 8,
  ENTITY_CELL: 32,
  JOBS_BUDGET_MS: 3,
  JOBS_BUDGET_LOADING_MS: 12,

  // ---- streaming (defaults; quality presets override the radii) ----------
  LOD0_RADIUS: 320,
  LOD1_RADIUS: 1100,
  LOD2_RADIUS: 4500,
  PHYSICS_RADIUS: 200,

  // ---- population / budgets (mobile "high") ------------------------------
  NPC_CAP: 32,
  TRAFFIC_CAP: 24,
  MAX_DYNAMIC_BODIES: 160,
  MAX_REAL_LIGHTS: 6,
  MAX_DRAW_CALLS: 250,
  MAX_TRIANGLES: 600000,

  // ---- camera ------------------------------------------------------------
  CAMERA_FOV: 74,
  CAMERA_NEAR: 0.15,
  CAMERA_FAR: 9000,

  // ---- input -------------------------------------------------------------
  MOUSE_SENSITIVITY: 0.0022, // rad per CSS px (pointer lock)
  TOUCH_SENSITIVITY: 0.0052, // rad per CSS px (look drag)
  TAP_MAX_MS: 260,
  TAP_MAX_MOVE: 12,
  TAP_RANGE: 400,

  // ---- rendering layers --------------------------------------------------
  LAYER_DEFAULT: 0,
  LAYER_FX: 1,
  LAYER_UI3D: 2,
};

/** Ordered list of quality level ids (worst → best). */
export const QUALITY_LEVELS = ['low', 'medium', 'high', 'ultra'];

/**
 * Quality presets. Read through `G.quality.get(key)`; never import this table from gameplay code.
 * Keys are stable API — add new keys instead of renaming.
 */
export const QUALITY_PRESETS = {
  low: {
    maxPixelRatio: 1.0,
    minRenderScale: 0.55,
    shadowMapSize: 0,
    shadowDistance: 0,
    shadowSoft: false,
    bloom: true,
    bloomLevels: 3,
    msaa: 0,
    fxaa: false,
    anisotropy: 1,
    textureSize: 0.5,
    atlasSize: 0.5,
    nearTextureSize: 0.5,
    lodBias: 0.7,
    viewDistance: 2400,
    lod0Radius: 160,
    lod1Radius: 560,
    lod2Radius: 2400,
    physicsRadius: 160,
    npcCap: 12,
    trafficCap: 10,
    parkedCap: 12,
    animalCap: 4,
    particleCap: 600,
    decalCap: 64,
    debrisCap: 24,
    grassDensity: 0,
    vegetationDensity: 0.5,
    propDensity: 0.6,
    reflections: false,
    waterQuality: 0,
    cloudQuality: 0,
    dynamicLights: 2,
    envMapSize: 64,
  },
  medium: {
    maxPixelRatio: 1.5,
    minRenderScale: 0.6,
    shadowMapSize: 1024,
    shadowDistance: 60,
    shadowSoft: false,
    bloom: true,
    bloomLevels: 4,
    msaa: 0,
    fxaa: true,
    anisotropy: 2,
    textureSize: 1,
    atlasSize: 1,
    nearTextureSize: 1,
    lodBias: 0.85,
    viewDistance: 3800,
    lod0Radius: 240,
    lod1Radius: 760,
    lod2Radius: 3800,
    physicsRadius: 180,
    npcCap: 22,
    trafficCap: 16,
    parkedCap: 20,
    animalCap: 8,
    particleCap: 1500,
    decalCap: 128,
    debrisCap: 48,
    grassDensity: 0.4,
    vegetationDensity: 0.75,
    propDensity: 0.8,
    reflections: false,
    waterQuality: 1,
    cloudQuality: 1,
    dynamicLights: 4,
    envMapSize: 128,
  },
  high: {
    maxPixelRatio: 2.0,
    minRenderScale: 0.6,
    shadowMapSize: 2048,
    shadowDistance: 75,
    shadowSoft: true,
    bloom: true,
    bloomLevels: 5,
    msaa: 4,
    fxaa: false,
    anisotropy: 4,
    textureSize: 1,
    atlasSize: 1,
    nearTextureSize: 1,
    lodBias: 1,
    viewDistance: 5200,
    lod0Radius: 280,
    lod1Radius: 900,
    lod2Radius: 4500,
    physicsRadius: 200,
    npcCap: 32,
    trafficCap: 24,
    parkedCap: 28,
    animalCap: 12,
    particleCap: 3000,
    decalCap: 256,
    debrisCap: 80,
    grassDensity: 0.8,
    vegetationDensity: 1,
    propDensity: 1,
    reflections: true,
    waterQuality: 2,
    cloudQuality: 2,
    dynamicLights: 6,
    envMapSize: 256,
  },
  ultra: {
    maxPixelRatio: 2.5,
    minRenderScale: 0.7,
    shadowMapSize: 4096,
    shadowDistance: 170,
    shadowSoft: true,
    bloom: true,
    bloomLevels: 6,
    msaa: 4,
    fxaa: false,
    anisotropy: 8,
    textureSize: 1,
    atlasSize: 1,
    nearTextureSize: 1,
    lodBias: 1.3,
    viewDistance: 8000,
    lod0Radius: 400,
    lod1Radius: 1400,
    lod2Radius: 6000,
    physicsRadius: 220,
    npcCap: 48,
    trafficCap: 36,
    parkedCap: 40,
    animalCap: 16,
    particleCap: 6000,
    decalCap: 512,
    debrisCap: 140,
    grassDensity: 1,
    vegetationDensity: 1.2,
    propDensity: 1,
    reflections: true,
    waterQuality: 3,
    cloudQuality: 3,
    dynamicLights: 6,
    envMapSize: 256,
  },
};

/**
 * Touch profile (coarse-pointer devices: phones / tablets). Upper bounds applied on top of every
 * preset by `G.quality.get(key)` — also when the player picks 高 / 最高 by hand — so a phone never
 * runs desktop budgets: pixel ratio, shadow map, crowd / traffic caps and the streaming rings stay
 * at most at the medium values (shadow distance, streaming rings and prop density a little below,
 * tuned so that downtown at touch-medium stays within 170 draws / 700k triangles). A cap never
 * goes below the low preset value, so `low` is identical on every device. Desktop presets are
 * unchanged.
 */
export const TOUCH_CAPS = {
  maxPixelRatio: 1.5,
  shadowMapSize: 1024,
  shadowDistance: 28,
  npcCap: 22,
  trafficCap: 16,
  parkedCap: 20,
  viewDistance: 3000,
  lod0Radius: 180,
  lod1Radius: 600,
  lod2Radius: 3000,
  propDensity: 0.65,
  // phones: generated textures and every big shared atlas at half resolution (a quarter of the
  // generation time and of the texture memory). The road surface is the exception: it fills the
  // lower half of a phone screen from a metre away, so it follows `nearTextureSize` (not capped)
  textureSize: 0.5,
  atlasSize: 0.5,
};

const touchPresets = {};

/**
 * presetFor(level, touch) → effective preset table for a level: `QUALITY_PRESETS[level]` itself on
 * desktop, a cached copy with `TOUCH_CAPS` applied (never below the low preset) when `touch` is
 * true. Unknown level → undefined. Shared by `G.quality` and any module that must read a table.
 * @param {string} level
 * @param {boolean} touch
 * @returns {object|undefined}
 */
export function presetFor(level, touch) {
  const base = QUALITY_PRESETS[level];
  if (!base || !touch) return base;
  let p = touchPresets[level];
  if (!p) {
    p = Object.assign({}, base);
    const low = QUALITY_PRESETS.low;
    for (const k in TOUCH_CAPS) {
      const v = p[k];
      if (typeof v !== 'number') continue;
      const floor = typeof low[k] === 'number' ? low[k] : 0;
      p[k] = Math.min(v, Math.max(TOUCH_CAPS[k], floor));
    }
    touchPresets[level] = p;
  }
  return p;
}
