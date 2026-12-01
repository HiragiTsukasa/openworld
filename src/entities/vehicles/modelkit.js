// MUGEN CITY — shared helpers for the placeholder vehicle models (not a system).
//
// FOUNDATION PLACEHOLDER — used by models_road.js / models_special.js; the `vmodel` /
// `vspecial-model` modules may keep, replace or delete it.
//
// A builder produces a BLUEPRINT (shared geometries + layout data, cached per vehicle id) and
// `instantiate()` turns it into the model object of ARCHITECTURE §10.1 (own meshes, shared
// geometry / materials). Model space: +Z forward, +X = vehicle left, origin at ground centre.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { G } from '../../core/game.js';

const TRIM_COLOR = 0x1b1c20;
const GLASS_OPTS = { color: 0x7f93a6, opacity: 0.55 };

// ------------------------------------------------------------------------------------------------
// Geometry helpers
// ------------------------------------------------------------------------------------------------

/**
 * merge(list) → one non-indexed BufferGeometry (position / normal / uv) or null for an empty
 * list. Input geometries are disposed.
 * @param {THREE.BufferGeometry[]} list
 * @returns {THREE.BufferGeometry|null}
 */
export function merge(list) {
  const parts = [];
  for (let i = 0; i < list.length; i++) {
    let g = list[i];
    if (!g) continue;
    if (g.index) {
      const n = g.toNonIndexed();
      g.dispose();
      g = n;
    }
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    }
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((g.attributes.position.count | 0) * 2), 2));
    parts.push(g);
  }
  if (parts.length === 0) return null;
  if (parts.length === 1) return parts[0];
  const out = mergeGeometries(parts, false);
  for (let i = 0; i < parts.length; i++) parts[i].dispose();
  return out;
}

/** box(w, h, d, x, y, z, yaw?) → BoxGeometry centred at (x, y, z). */
export function box(w, h, d, x = 0, y = 0, z = 0, yaw = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (yaw) g.rotateY(yaw);
  g.translate(x, y, z);
  return g;
}

/** cyl(r0, r1, len, axis, x, y, z, seg) → cylinder along 'x' | 'y' | 'z' centred at (x, y, z). */
export function cyl(r0, r1, len, axis, x = 0, y = 0, z = 0, seg = 12) {
  const g = new THREE.CylinderGeometry(r0, r1, len, seg);
  if (axis === 'x') g.rotateZ(-Math.PI / 2);
  else if (axis === 'z') g.rotateX(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

/** ellipsoid(rx, ry, rz, x, y, z) → scaled sphere. */
export function ellipsoid(rx, ry, rz, x = 0, y = 0, z = 0, ws = 14, hs = 10) {
  const g = new THREE.SphereGeometry(1, ws, hs);
  g.scale(rx, ry, rz);
  g.translate(x, y, z);
  return g;
}

/**
 * sideProfile(points, width, bevel) → geometry of a closed side silhouette `points` = [[z, y],
 * ...] extruded across the vehicle (total `width`, centred on x = 0) with rounded edges.
 */
export function sideProfile(points, width, bevel = 0.05) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], points[i][1]);
  shape.closePath();
  const b = Math.min(bevel, width * 0.2);
  const depth = Math.max(0.01, width - b * 2);
  const g = new THREE.ExtrudeGeometry(shape, { depth, steps: 1, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 2, curveSegments: 4 });
  g.rotateY(-Math.PI / 2); // shape x → world z, extrusion → world -x
  g.translate(depth / 2, 0, 0);
  return g;
}

/**
 * topProfile(points, y0, height, bevel) → geometry of a closed top-view outline `points` =
 * [[x, z], ...] extruded upwards from y0 (hulls, decks).
 */
export function topProfile(points, y0, height, bevel = 0.05) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], -points[0][1]);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], -points[i][1]);
  shape.closePath();
  const b = Math.min(bevel, height * 0.3);
  const depth = Math.max(0.01, height - b * 2);
  const g = new THREE.ExtrudeGeometry(shape, { depth, steps: 1, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 2, curveSegments: 4 });
  g.rotateX(-Math.PI / 2); // shape y → world -z, extrusion → world +y
  g.translate(0, y0 + b, 0);
  return g;
}

let wheelGeo = null;
/** Unit wheel (radius 1, width 1, axle along X) with vertex colours: dark tyre, light hub. */
function unitWheel() {
  if (wheelGeo) return wheelGeo;
  const paint = (g, r, gr, b) => {
    const n = g.attributes.position.count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      c[i * 3] = r;
      c[i * 3 + 1] = gr;
      c[i * 3 + 2] = b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  };
  const tyre = paint(new THREE.CylinderGeometry(1, 1, 1, 18).rotateZ(Math.PI / 2).toNonIndexed(), 0.035, 0.035, 0.04);
  const hub = paint(new THREE.CylinderGeometry(0.6, 0.6, 1.04, 10).rotateZ(Math.PI / 2).toNonIndexed(), 0.55, 0.57, 0.6);
  const spoke = paint(new THREE.BoxGeometry(1.06, 0.2, 1.0).toNonIndexed(), 0.2, 0.2, 0.22);
  wheelGeo = mergeGeometries([tyre, hub, spoke], false);
  return wheelGeo;
}

// ------------------------------------------------------------------------------------------------
// Materials (all shared / cached by G.materials)
// ------------------------------------------------------------------------------------------------

const M = {
  paint: (color) => G.materials.get('car_paint', { color }),
  flat: (color) => G.materials.solid(color, { roughness: 0.55, metalness: 0.1 }),
  trim: () => G.materials.solid(TRIM_COLOR, { roughness: 0.6, metalness: 0.2 }),
  metal: () => G.materials.solid(0x8d939c, { roughness: 0.35, metalness: 0.85 }),
  glass: () => G.materials.get('glass', GLASS_OPTS),
  wheel: () => G.materials.solid(0xffffff, { vertexColors: true, roughness: 0.75 }),
  dark: () => G.materials.solid(0x14151a, { roughness: 0.7 }),
};

const LIGHT_MATS = {
  head: [() => G.materials.solid(0xcdd5de, { roughness: 0.25, metalness: 0.3 }), () => G.materials.glow(0xfff1cf, 5)],
  tail: [() => G.materials.solid(0x5c0d0d, { roughness: 0.35 }), () => G.materials.glow(0xff2a1a, 1.5), () => G.materials.glow(0xff2a1a, 5)],
  reverse: [() => G.materials.solid(0xb9bec6, { roughness: 0.3 }), () => G.materials.glow(0xffffff, 3.5)],
  indL: [() => G.materials.solid(0x8a5a12, { roughness: 0.4 }), () => G.materials.glow(0xffa51f, 4)],
  indR: [() => G.materials.solid(0x8a5a12, { roughness: 0.4 }), () => G.materials.glow(0xffa51f, 4)],
  sirenA: [() => G.materials.solid(0x5a1212, { roughness: 0.3 }), () => G.materials.glow(0xff2222, 7)],
  sirenB: [() => G.materials.solid(0x101f5a, { roughness: 0.3 }), () => G.materials.glow(0x2a5cff, 7)],
  sign: [() => G.materials.solid(0x8a7a3a, { roughness: 0.4 }), () => G.materials.glow(0xffe27a, 2.5)],
  glow: [() => G.materials.glow(0x36e0ff, 3), () => G.materials.glow(0x36e0ff, 6)],
};

// ------------------------------------------------------------------------------------------------
// Blueprint → model
// ------------------------------------------------------------------------------------------------

/**
 * newBlueprint(def) → empty blueprint. Builders fill:
 *   paint[], second[] (+ secondColor), trim[], metal[], glass[]   geometry lists (static body)
 *   lights: {head, tail, reverse, indL, indR, sirenA, sirenB, sign, glow}  geometry lists
 *   wheels: [{x, y, z, radius, width, front, left, steer?}]
 *   parts: [{name, parent?, pos:[x,y,z], mat:'paint'|'trim'|'metal'|'second'|'glass', geo:[]}]
 *          named moving parts (rotor, tailRotor, propeller, turret, barrel, hook ...)
 *   doors: [{x, y, z, side}], seats (default def.seats), exhausts, headlightPos, enginePos,
 *   colliders: [{shape, half, offset}]
 */
export function newBlueprint(def) {
  return {
    def,
    paint: [],
    second: [],
    secondColor: 0xe8e8e8,
    trim: [],
    metal: [],
    glass: [],
    lights: { head: [], tail: [], reverse: [], indL: [], indR: [], sirenA: [], sirenB: [], sign: [], glow: [] },
    wheels: [],
    parts: [],
    doors: [],
    seats: def.seats,
    exhausts: [],
    headlightPos: [],
    enginePos: [0, def.dims.height * 0.4, def.dims.length * 0.3],
    colliders: [],
    geo: null,
  };
}

/** Bakes the geometry lists of a blueprint (called once per vehicle id). */
function bake(bp) {
  if (bp.geo) return bp.geo;
  const geo = { paint: merge(bp.paint), second: merge(bp.second), trim: merge(bp.trim), metal: merge(bp.metal), glass: merge(bp.glass), lights: {}, parts: [], lod1: null };
  for (const k in bp.lights) geo.lights[k] = merge(bp.lights[k]);
  for (let i = 0; i < bp.parts.length; i++) geo.parts.push(merge(bp.parts[i].geo));
  bp.paint = bp.second = bp.trim = bp.metal = bp.glass = null;
  bp.geo = geo;
  return geo;
}

function lod1Dark(bp) {
  // static low-detail companion mesh: trim + glass + lights + wheels as one dark geometry
  const geo = bp.geo;
  if (geo.lod1) return geo.lod1;
  const list = [];
  const push = (g) => {
    if (g) list.push(g.clone());
  };
  push(geo.trim);
  push(geo.metal);
  push(geo.glass);
  for (let i = 0; i < bp.wheels.length; i++) {
    const w = bp.wheels[i];
    list.push(cyl(w.radius, w.radius, w.width, 'x', w.x, w.y, w.z, 10));
  }
  geo.lod1 = merge(list);
  return geo.lod1;
}

/**
 * instantiate(bp, {color, seed, lod}) → vehicle model (ARCHITECTURE §10.1).
 * @param {object} bp blueprint from newBlueprint() filled by a builder
 * @param {{color?: number, seed?: number, lod?: number}} [opts]
 */
export function instantiate(bp, opts) {
  const o = opts || {};
  const def = bp.def;
  const geo = bake(bp);
  const lod = o.lod | 0;
  const seed = o.seed !== undefined ? o.seed >>> 0 : (Math.random() * 0xffffffff) >>> 0;
  let color = o.color !== undefined && o.color !== null ? o.color : def.colors[seed % def.colors.length];

  const group = new THREE.Group();
  group.name = 'vehicle:' + def.id;
  const add = (geometry, material, shadow) => {
    if (!geometry) return null;
    const m = new THREE.Mesh(geometry, material);
    m.castShadow = shadow !== false;
    m.receiveShadow = true;
    group.add(m);
    return m;
  };

  const body = add(geo.paint, M.paint(color));
  const second = add(geo.second, M.flat(bp.secondColor));
  const glassMeshes = [];
  const lightMeshes = {};
  const parts = { body, glass: glassMeshes, second };
  const wheels = [];
  const paintMeshes = body ? [body] : [];

  if (lod === 0) {
    parts.trim = add(geo.trim, M.trim());
    parts.metal = add(geo.metal, M.metal());
    const glass = add(geo.glass, M.glass(), false);
    if (glass) {
      glass.renderOrder = 2;
      glassMeshes.push(glass);
    }
    for (const k in geo.lights) {
      if (!geo.lights[k]) continue;
      lightMeshes[k] = add(geo.lights[k], LIGHT_MATS[k][0](), false);
    }
  } else {
    parts.trim = add(lod1Dark(bp), M.dark());
  }

  const wheelMat = M.wheel();
  const unit = unitWheel();
  for (let i = 0; i < bp.wheels.length; i++) {
    const w = bp.wheels[i];
    const pivot = new THREE.Object3D();
    pivot.position.set(w.x, w.y, w.z);
    group.add(pivot);
    let spin;
    if (lod === 0) {
      spin = new THREE.Mesh(unit, wheelMat);
      spin.scale.set(w.width, w.radius, w.radius);
      spin.castShadow = true;
    } else {
      spin = new THREE.Object3D();
    }
    pivot.add(spin);
    wheels.push({ pivot, spin, radius: w.radius, width: w.width, pos: { x: w.x, y: w.y, z: w.z }, front: !!w.front, left: w.x > 0, steer: w.steer !== undefined ? w.steer : !!w.front, popped: false });
  }

  // named moving parts
  const partNodes = {};
  for (let i = 0; i < bp.parts.length; i++) {
    const p = bp.parts[i];
    const node = new THREE.Group();
    node.name = p.name;
    node.position.set(p.pos[0], p.pos[1], p.pos[2]);
    if (geo.parts[i]) {
      const material = p.mat === 'trim' ? M.trim() : p.mat === 'metal' ? M.metal() : p.mat === 'glass' ? M.glass() : p.mat === 'second' ? M.flat(bp.secondColor) : M.paint(color);
      const m = new THREE.Mesh(geo.parts[i], material);
      m.castShadow = true;
      node.add(m);
      if (!p.mat || p.mat === 'paint') paintMeshes.push(m);
    }
    (p.parent && partNodes[p.parent] ? partNodes[p.parent] : group).add(node);
    partNodes[p.name] = node;
    parts[p.name] = node;
  }

  const doors = [];
  for (let i = 0; i < bp.doors.length; i++) {
    const d = bp.doors[i];
    const pivot = new THREE.Object3D();
    pivot.position.set(d.x, d.y, d.z);
    group.add(pivot);
    const door = { pivot, side: d.side, _open: 0 };
    Object.defineProperty(door, 'open', {
      get() {
        return door._open;
      },
      set(v) {
        door._open = v < 0 ? 0 : v > 1 ? 1 : v;
        pivot.rotation.y = door._open * 1.1 * (d.side === 'left' ? -1 : 1);
      },
    });
    doors.push(door);
  }

  const lights = { head: false, tail: false, brake: false, reverse: false, indL: false, indR: false, siren: false, interior: false };
  const damage = { front: 0, rear: 0, left: 0, right: 0, roof: 0 };
  let dirt = 0;
  let disposed = false;

  function setLight(key, level) {
    const mesh = lightMeshes[key];
    if (!mesh) return;
    const mats = LIGHT_MATS[key];
    mesh.material = mats[Math.min(level, mats.length - 1)]();
  }

  const model = {
    group,
    def,
    wheels,
    doors,
    parts,
    seats: bp.seats.map((s) => ({ pos: new THREE.Vector3(s.x, s.y, s.z), role: s.role })),
    exhausts: bp.exhausts.map((e) => new THREE.Vector3(e[0], e[1], e[2])),
    headlightPos: bp.headlightPos.map((e) => new THREE.Vector3(e[0], e[1], e[2])),
    enginePos: new THREE.Vector3(bp.enginePos[0], bp.enginePos[1], bp.enginePos[2]),
    colliders: bp.colliders,
    /** current light state (read-only) */
    lights,
    /** accumulated damage per zone 0..1 (read-only) */
    damage,
    lod,

    /**
     * setLights({head, tail, brake, reverse, indL, indR, siren, interior}) — merges into the
     * current state. `siren`: false | true | number (phase: fraction < 0.5 = red, else blue).
     */
    setLights(state) {
      if (!state) return;
      for (const k in state) if (k in lights) lights[k] = state[k];
      setLight('head', lights.head ? 1 : 0);
      setLight('tail', lights.brake ? 2 : lights.tail ? 1 : 0);
      setLight('reverse', lights.reverse ? 1 : 0);
      setLight('indL', lights.indL ? 1 : 0);
      setLight('indR', lights.indR ? 1 : 0);
      const s = lights.siren;
      const phase = typeof s === 'number' ? s - Math.floor(s) : 0;
      setLight('sirenA', s === true || (typeof s === 'number' && s > 0 && phase < 0.5) ? 1 : 0);
      setLight('sirenB', s === true || (typeof s === 'number' && s > 0 && phase >= 0.5) ? 1 : 0);
      setLight('sign', lights.tail || lights.head ? 1 : 0);
      setLight('glow', lights.head ? 1 : 0);
    },

    /** setDamage(zone, amount) — zone: front|rear|left|right|roof|all, amount 0..1 (placeholder: recorded, body darkens). */
    setDamage(zone, amount) {
      const a = amount < 0 ? 0 : amount > 1 ? 1 : amount;
      if (zone === 'all') for (const k in damage) damage[k] = a;
      else if (zone in damage) damage[zone] = a;
      let total = 0;
      for (const k in damage) total += damage[k];
      if (total === 0) for (let i = 0; i < glassMeshes.length; i++) glassMeshes[i].visible = true; // repaired
      const wreck = total / 5 > 0.85;
      if (wreck !== model.burnt) {
        model.burnt = wreck;
        const material = wreck ? G.materials.solid(0x1a1714, { roughness: 0.95 }) : M.paint(color);
        for (let i = 0; i < paintMeshes.length; i++) paintMeshes[i].material = material;
      }
    },
    burnt: false,

    /** setColor(hex) — repaints the body. */
    setColor(hex) {
      color = hex;
      model.color = hex;
      if (model.burnt) return;
      const material = M.paint(color);
      for (let i = 0; i < paintMeshes.length; i++) paintMeshes[i].material = material;
    },
    color,

    /** setDirt(0..1) — placeholder: recorded only. */
    setDirt(v) {
      dirt = v < 0 ? 0 : v > 1 ? 1 : v;
      model.dirt = dirt;
    },
    dirt: 0,

    /** breakGlass(which) — 'all' or an index; hides the glass mesh. */
    breakGlass(which) {
      for (let i = 0; i < glassMeshes.length; i++) if (which === 'all' || which === undefined || which === i) glassMeshes[i].visible = false;
    },

    /** popTire(i) — flattens wheel i. */
    popTire(i) {
      const w = wheels[i];
      if (!w || w.popped) return;
      w.popped = true;
      w.spin.scale.y *= 0.82;
      w.spin.scale.z *= 0.82;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      if (group.parent) group.parent.remove(group);
    },
  };
  return model;
}

/** addWheel(bp, x, z, radius, width, front, steer?) — wheel centre at height `radius`. */
export function addWheel(bp, x, z, radius, width, front, steer) {
  bp.wheels.push({ x, y: radius, z, radius, width, front: !!front, steer });
}

/** boxCollider(bp, hx, hy, hz, x, y, z) */
export function boxCollider(bp, hx, hy, hz, x, y, z) {
  bp.colliders.push({ shape: 'box', half: [hx, hy, hz], offset: [x, y, z] });
}

export { M as KIT_MATERIALS };
