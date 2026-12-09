// MUGEN CITY — world events: sky, nature and festivals (module `missions`, stage 2).
//
//   ufo_sighting    UFO目撃 — desert / farmland nights: lights in the sky; get close and it flees
//                   towards a farm field (where the secret UFO waits on such nights)
//   meteor_shower   流星群 — clear nights: streaks across the sky (one shared line pool)
//   meteor_strike   隕石落下 — a fireball comes down nearby: crater, smoke, a sellable meteorite
//   festival        夏祭り — old-town nights: lantern strings, stalls, a crowd, fireworks
//   beach_fireworks 花火大会 — beach nights: fireworks over the sea, a crowd on the sand
//   power_cut       停電 — the district goes dark for a while (night)
//   earthquake      地震 — a small tremor: shaking camera, rumble, startled pedestrians
//   whale           クジラ — whales surface and breach off the coast (photograph them)
//   treasure_rumour 宝の噂 — a rumour marks a dive site whose chests are worth double

import * as THREE from 'three';
import { G } from '../core/game.js';
import { safe, groundY, yen, toast, sfx, pay, reward, pick, particles, news, makeGlow, colored, merge, mat, CORAL, CYAN, GOLD } from './act_util.js';
import { memory } from './we_memory.js';

const P = () => G.player;
const dist2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
/** power cut: switch a district's street / building lights (props + buildings own them) */
function districtLights(id, on) {
  safe(() => G.props && typeof G.props.setDistrictLights === 'function' && G.props.setDistrictLights(id, on), 'propLights');
  safe(() => G.buildings && typeof G.buildings.setDistrictLights === 'function' && G.buildings.setDistrictLights(id, on), 'bldLights');
}

function openSpot(minR, maxR, flatOk) {
  const p = P().pos;
  for (let i = 0; i < 24; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = minR + Math.random() * (maxR - minR);
    const x = p.x + Math.sin(a) * r;
    const z = p.z + Math.cos(a) * r;
    if (G.world.isWater(x, z)) continue;
    if (!flatOk && G.roads && G.roads.isOnRoad && G.roads.isOnRoad(x, z)) continue;
    return { x, z, y: groundY(x, z) };
  }
  return null;
}

function seaPoint(minR, maxR) {
  const p = P().pos;
  const W = G.world;
  for (let i = 0; i < 40; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = minR + Math.random() * (maxR - minR);
    const x = p.x + Math.sin(a) * r;
    const z = p.z + Math.cos(a) * r;
    if (!W.isWater(x, z)) continue;
    const lvl = W.waterLevelAt(x, z);
    if (!Number.isFinite(lvl) || lvl - W.heightAt(x, z) < 8) continue;
    return { x, z, y: lvl };
  }
  return null;
}

function launchFw(at, o) {
  const T = G.sandbox && G.sandbox.toys && G.sandbox.toys.fireworks;
  if (!T || !T.launch) return false;
  return !!safe(() => T.launch({ x: at.x, y: at.y, z: at.z }, Object.assign({ dir: { x: (Math.random() - 0.5) * 0.15, y: 1, z: (Math.random() - 0.5) * 0.15 }, speed: 34 + Math.random() * 8, fuse: 1.7 + Math.random() * 0.5, style: pick(['peony', 'chrys', 'ring', 'willow', 'heart', 'double', 'strobe']), color: pick([0xff3d71, 0x2de2e6, 0xffd23f, 0x9b5cff, 0xffffff, 0x7cff6b]) }, o || {})), 'fw');
}

// ---- UFO ----------------------------------------------------------------------------------------------------------
let ufoGeo = null;
function ufoMesh() {
  if (!ufoGeo) {
    ufoGeo = merge([
      colored(new THREE.SphereGeometry(6, 24, 8), 0x9aa3b5, mat(0, 0, 0, 0, 0, 0, 1, 0.22, 1)),
      colored(new THREE.SphereGeometry(2.4, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), 0x7fe9ff, mat(0, 0.9, 0)),
    ]);
  }
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.8, roughness: 0.3, emissive: 0x1a3550 });
  const g = new THREE.Group();
  g.add(new THREE.Mesh(ufoGeo, m));
  const lights = [];
  for (let i = 0; i < 8; i++) {
    const s = makeGlow(i % 2 ? CYAN : CORAL, 3.2, 0.95);
    const a = (i / 8) * Math.PI * 2;
    s.position.set(Math.sin(a) * 5.6, 0, Math.cos(a) * 5.6);
    g.add(s);
    lights.push(s);
  }
  const beamMat = new THREE.MeshBasicMaterial({ color: 0x9ff3ff, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const beam = new THREE.Mesh(new THREE.ConeGeometry(9, 60, 20, 1, true), beamMat);
  beam.position.y = -30;
  beam.visible = false;
  g.add(beam);
  g.userData.lights = lights;
  g.userData.beam = beam;
  g.userData.dispose = () => {
    m.dispose();
    beamMat.dispose();
    beam.geometry.dispose();
    for (const s of lights) if (s.userData.dispose) s.userData.dispose();
  };
  return g;
}

// ---- meteor streak pool --------------------------------------------------------------------------------------------
function streakPool(ev, n) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(n * 6);
  const col = new Float32Array(n * 6);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const lines = new THREE.LineSegments(geo, m);
  lines.frustumCulled = false;
  lines.renderOrder = 4;
  lines.userData.dispose = () => {
    geo.dispose();
    m.dispose();
  };
  ev.s.add(lines);
  const st = [];
  for (let i = 0; i < n; i++) st.push({ t: 0, life: 0, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, len: 0 });
  return { lines, pos, col, st, geo };
}

// ---- whale -----------------------------------------------------------------------------------------------------------
let whaleGeo = null;
function whaleMesh() {
  if (!whaleGeo) {
    // humpback: tapered lathe body (head +z), pale grooved belly, long pectoral fins, flukes
    const prof = [[0, -8.6], [0.35, -8], [0.9, -6], [1.45, -3.5], [1.8, -1], [1.9, 1.5], [1.75, 4], [1.3, 6], [0.7, 7.4], [0, 8]];
    const body = new THREE.LatheGeometry(prof.map((q) => new THREE.Vector2(q[0], q[1])), 20);
    body.rotateX(Math.PI / 2);
    body.scale(1, 0.82, 1);
    const DARK = 0x26323f;
    const parts = [
      colored(body, DARK),
      colored(new THREE.SphereGeometry(1, 14, 8), 0xe2e6ea, mat(0, -0.62, 1.4, 0, 0, 0, 1.5, 1.0, 5.8)),
      colored(new THREE.BoxGeometry(0.22, 0.5, 1.0), DARK, mat(0, 1.45, -3.6, -0.35, 0, 0)),
    ];
    for (const sd of [-1, 1]) {
      parts.push(colored(new THREE.BoxGeometry(3.8, 0.16, 0.85), 0x3a4756, mat(sd * 3.2, -0.85, 3.1, 0, sd * 0.55, sd * -0.32)));
      parts.push(colored(new THREE.BoxGeometry(2.7, 0.16, 1.25), DARK, mat(sd * 1.25, 0.05, -8.9, 0, sd * -0.38, 0)));
    }
    whaleGeo = merge(parts);
  }
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
  const mesh = new THREE.Mesh(whaleGeo, m);
  mesh.userData.dispose = () => m.dispose();
  return mesh;
}

// ---- lantern strings -----------------------------------------------------------------------------------------------
function lanterns(ev, cx, cy, cz, half, yaw) {
  const N = 4 * 11;
  // 提灯: a ribbed paper body (instance-tinted) between dark lacquered caps
  const body = new THREE.SphereGeometry(0.3, 12, 9);
  body.scale(1, 1.32, 1);
  const geo = merge([
    colored(body, 0xffffff),
    colored(new THREE.CylinderGeometry(0.17, 0.19, 0.1, 10), 0x050302, mat(0, 0.4, 0, 0, 0, 0)),
    colored(new THREE.CylinderGeometry(0.19, 0.17, 0.1, 10), 0x050302, mat(0, -0.4, 0, 0, 0, 0)),
  ]);
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, fog: false });
  const im = new THREE.InstancedMesh(geo, m, N);
  const o = new THREE.Object3D();
  const c = new THREE.Color();
  const corners = [[-half, -half], [half, -half], [half, half], [-half, half]];
  const rope = [];
  const ca = Math.cos(yaw);
  const sa = Math.sin(yaw);
  let k = 0;
  for (let s = 0; s < 4; s++) {
    const a = corners[s];
    const b = corners[(s + 1) % 4];
    for (let i = 0; i < 11; i++) {
      const t = (i + 0.5) / 11;
      const lx = a[0] + (b[0] - a[0]) * t;
      const lz = a[1] + (b[1] - a[1]) * t;
      const x = cx + lx * ca + lz * sa;
      const z = cz - lx * sa + lz * ca;
      const sag = Math.sin(t * Math.PI) * 1.1;
      o.position.set(x, Math.max(cy, groundY(x, z)) + 4.6 - sag, z);
      o.updateMatrix();
      im.setMatrixAt(k, o.matrix);
      im.setColorAt(k, c.setHex(i % 3 === 1 ? 0xfff1d6 : 0xff4030).multiplyScalar(1.35));
      rope.push(x, Math.max(cy, groundY(x, z)) + 5.0 - sag, z);
      k++;
    }
  }
  im.instanceMatrix.needsUpdate = true;
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  im.frustumCulled = false;
  im.userData.dispose = () => {
    geo.dispose();
    m.dispose();
  };
  ev.s.add(im);
  // the rope the lanterns hang from (10 spans per side)
  const seg = [];
  for (let sd = 0; sd < 4; sd++) {
    for (let i = 0; i < 10; i++) {
      const a = (sd * 11 + i) * 3;
      seg.push(rope[a], rope[a + 1], rope[a + 2], rope[a + 3], rope[a + 4], rope[a + 5]);
    }
  }
  const rg = new THREE.BufferGeometry();
  rg.setAttribute('position', new THREE.Float32BufferAttribute(seg, 3));
  const rm = new THREE.LineBasicMaterial({ color: 0x1a1410 });
  const rl = new THREE.LineSegments(rg, rm);
  rl.frustumCulled = false;
  rl.userData.dispose = () => {
    rg.dispose();
    rm.dispose();
  };
  ev.s.add(rl);
  // posts at the corners
  const pg = new THREE.CylinderGeometry(0.12, 0.14, 5, 8);
  const pm = new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.9 });
  const posts = new THREE.InstancedMesh(pg, pm, 4);
  for (let s = 0; s < 4; s++) {
    const x = cx + corners[s][0] * ca + corners[s][1] * sa;
    const z = cz - corners[s][0] * sa + corners[s][1] * ca;
    o.position.set(x, groundY(x, z) + 2.5, z);
    o.updateMatrix();
    posts.setMatrixAt(s, o.matrix);
  }
  posts.instanceMatrix.needsUpdate = true;
  posts.userData.dispose = () => {
    pg.dispose();
    pm.dispose();
  };
  ev.s.add(posts);
  const light = new THREE.PointLight(0xff7a4a, 40, 30, 1.5);
  light.position.set(cx, cy + 5, cz);
  ev.s.add(light);
  return im;
}

function crowd(ev, cx, cz, r, n, arch, face) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const rr = r * (0.3 + Math.random() * 0.7);
    const x = cx + Math.sin(a) * rr;
    const z = cz + Math.cos(a) * rr;
    if (G.world.isWater(x, z)) continue;
    const yaw = face ? Math.atan2(face.x - x, face.z - z) : Math.random() * 6.28;
    const npc = ev.s.npc({ pos: { x, y: NaN, z }, yaw, archetype: pick(arch), behavior: i % 3 === 0 ? 'wander' : 'scripted' });
    if (npc) out.push(npc);
  }
  return out;
}

function cheer(list) {
  for (const n of list) if (n && n.character && n.character.playOneShot && Math.random() < 0.35) safe(() => n.character.playOneShot(pick(['cheer', 'wave', 'point'])), 'cheer');
}

const night = (c) => c.night;

export const SKY_EVENTS = [
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'ufo_sighting', name: 'UFO目撃', cat: 'mystery', weight: 1, cooldown: 1800, life: 160, radius: 900, calm: true,
    when: (c) => night(c) && /desert|canyon|farmland|village|rural/.test(c.type) && !c.rain,
    start(ev) {
      const p = P().pos;
      const a = Math.random() * Math.PI * 2;
      const u = ev.s.add(ufoMesh());
      u.position.set(p.x + Math.sin(a) * 260, groundY(p.x, p.z) + 110, p.z + Math.cos(a) * 260);
      const farms = G.world.pois.filter((f) => f.type === 'farm');
      // the landed secret UFO (vspecial) waits in a field by the first farm (by id): lead the player
      // there when it is within reach, else to the nearest farm
      // (the vehicles module names the site itself when it can: G.vehicles.ufoSecretSite())
      let farm = null;
      const site = safe(() => (G.vehicles && typeof G.vehicles.ufoSecretSite === 'function' ? G.vehicles.ufoSecretSite() : null), 'ufoSite');
      if (site && Number.isFinite(site.x) && Number.isFinite(site.z)) farm = { x: site.x, z: site.z, id: site.id || 'ufo_site' };
      if (!farm) farm = farms.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)))[0] || null;
      if (farm && dist2(farm, p) > 2600) farm = null;
      if (!farm) for (const f of farms) if (!farm || dist2(f, p) < dist2(farm, p)) farm = f;
      ev.pos = { x: p.x, y: 0, z: p.z };
      ev.data = { u, farm, phase: 'hover', base: u.position.clone(), seen: false, sfxT: 0 };
      ev.s.marker({ id: 'we_ufo', follow: u, pos: u.position, icon: 'ufo', color: CYAN, label: '未確認飛行物体', beam: false, distance: true });
      toast('夜空に奇妙な光が浮かんでいる…', 'info', 'ufo');
      return true;
    },
    update(ev, dt) {
      const d = ev.data;
      const u = d.u;
      const p = P().pos;
      u.rotation.y += dt * 1.4;
      const ls = u.userData.lights;
      for (let i = 0; i < ls.length; i++) ls[i].material.opacity = 0.5 + 0.5 * Math.sin(ev.t * 6 + i);
      if (d.phase === 'hover') {
        u.position.x = d.base.x + Math.sin(ev.t * 0.7) * 30;
        u.position.z = d.base.z + Math.cos(ev.t * 0.5) * 24;
        u.position.y = d.base.y + Math.sin(ev.t * 1.3) * 6;
        u.userData.beam.visible = Math.sin(ev.t * 0.4) > 0.6;
        if (Math.hypot(u.position.x - p.x, u.position.z - p.z) < 150 || ev.t > 90) {
          d.phase = 'flee';
          sfx('whoosh', { volume: 0.7, pitch: 0.5 });
          if (d.farm) {
            ev.s.blip({ id: 'we_ufo_site', pos: { x: d.farm.x, y: 0, z: d.farm.z }, icon: 'ufo', color: CYAN, label: 'UFOが降りた畑?', radius: 160 });
            toast('UFOは農村の方へ飛び去った… 畑に何かある?', 'info', 'ufo');
          }
        }
      } else if (d.phase === 'flee') {
        const tx = d.farm ? d.farm.x : u.position.x + 2000;
        const tz = d.farm ? d.farm.z : u.position.z;
        const dx = tx - u.position.x;
        const dz = tz - u.position.z;
        const l = Math.hypot(dx, dz) || 1;
        const sp = Math.min(l, 90 * dt);
        u.position.x += (dx / l) * sp;
        u.position.z += (dz / l) * sp;
        const gy = groundY(u.position.x, u.position.z);
        u.position.y += (gy + (l < 60 ? 15 : 90) - u.position.y) * Math.min(1, dt * 0.8);
        u.userData.beam.visible = l < 60;
        if (l < 5) {
          particles('electric', u.position, { count: 30 });
          sfx('ui_success', { volume: 0.4, pitch: 0.4 });
          news('ufo', '夜空に謎の発光体、農村の住民「畑に降りていった」', 'gossip');
          return 'landed';
        }
      }
      return undefined;
    },
    bot(ev) {
      // skip ahead: the UFO is spotted and arrives over its landing field
      const d = ev.data;
      if (d.phase === 'hover') ev.t = Math.max(ev.t, 90.5);
      else if (d.farm) d.u.position.set(d.farm.x + 3, d.u.position.y, d.farm.z);
    },
  },
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'meteor_shower', name: '流星群', cat: 'sky', weight: 1.4, cooldown: 1500, life: 55, radius: 99999, calm: true,
    when: (c) => night(c) && !c.rain,
    start(ev) {
      ev.data = { pool: streakPool(ev, 18), spawnT: 0, k: 0 };
      toast('流星群が夜空を流れている', 'info', 'meteor');
      news('meteors', '今夜は流星群が見頃、街の明かりを離れて空を見上げよう', 'weather');
      return true;
    },
    update(ev, dt) {
      const d = ev.data;
      const pl = d.pool;
      const cam = G.camera;
      const c = cam ? cam.position : P().pos;
      d.spawnT -= dt;
      if (d.spawnT <= 0) {
        d.spawnT = 0.25 + Math.random() * 0.7;
        const s = pl.st[d.k++ % pl.st.length];
        const a = Math.random() * Math.PI * 2;
        s.x = c.x + Math.sin(a) * 600;
        s.z = c.z + Math.cos(a) * 600;
        s.y = c.y + 380 + Math.random() * 220;
        const b = a + Math.PI * (0.5 + Math.random());
        s.dx = Math.sin(b) * 420;
        s.dz = Math.cos(b) * 420;
        s.dy = -160 - Math.random() * 120;
        s.t = 0;
        s.life = 0.5 + Math.random() * 0.7;
        s.len = 0.09 + Math.random() * 0.06;
      }
      for (let i = 0; i < pl.st.length; i++) {
        const s = pl.st[i];
        const o = i * 6;
        if (s.t >= s.life) {
          pl.col.fill(0, o, o + 6);
          continue;
        }
        s.t += dt;
        const k = Math.min(1, s.t / s.life);
        const fade = Math.sin(k * Math.PI);
        pl.pos[o] = s.x + s.dx * k;
        pl.pos[o + 1] = s.y + s.dy * k;
        pl.pos[o + 2] = s.z + s.dz * k;
        pl.pos[o + 3] = pl.pos[o] - s.dx * s.len;
        pl.pos[o + 4] = pl.pos[o + 1] - s.dy * s.len;
        pl.pos[o + 5] = pl.pos[o + 2] - s.dz * s.len;
        pl.col[o] = pl.col[o + 1] = pl.col[o + 2] = 1.6 * fade;
        pl.col[o + 3] = 0.2 * fade;
        pl.col[o + 4] = 0.5 * fade;
        pl.col[o + 5] = 0.9 * fade;
      }
      pl.geo.attributes.position.needsUpdate = true;
      pl.geo.attributes.color.needsUpdate = true;
      return undefined;
    },
    stop(ev, reason) {
      if (reason === 'timeout' && Math.random() < 0.35 && G.worldEvents) G.worldEvents.rumour('meteor_strike', 6);
    },
  },
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'meteor_strike', name: '隕石落下', cat: 'sky', weight: 0.6, cooldown: 2400, life: 140, radius: 700,
    when: (c) => !c.rain && !c.mission,
    start(ev, opts) {
      const at = (opts && opts.pos) || openSpot(150, 300);
      if (!at) return false;
      at.y = groundY(at.x, at.z);
      const a = Math.random() * Math.PI * 2;
      const from = { x: at.x + Math.sin(a) * 500, y: at.y + 420, z: at.z + Math.cos(a) * 500 };
      const g = new THREE.Group();
      const core = makeGlow(0xffd08a, 14, 1);
      const halo = makeGlow(0xff5a1a, 34, 0.7);
      g.add(core, halo);
      g.position.set(from.x, from.y, from.z);
      g.userData.dispose = () => {
        if (core.userData.dispose) core.userData.dispose();
        if (halo.userData.dispose) halo.userData.dispose();
      };
      ev.s.add(g);
      const trail = ev.s.emitter('fire', { follow: g, rate: 60, scale: 3 });
      const smoke = ev.s.emitter('smoke_black', { follow: g, rate: 20, scale: 3 });
      ev.pos = { x: at.x, y: at.y, z: at.z };
      ev.data = { at, from, g, trail, smoke, phase: 'fall', fallT: 4.2, rock: null, got: false };
      sfx('whoosh', { volume: 0.9, pitch: 0.35 });
      toast('空から火の玉が! 隕石だ!', 'bad', 'meteor');
      return true;
    },
    update(ev, dt) {
      const d = ev.data;
      if (d.phase === 'fall') {
        const k = Math.min(1, ev.t / d.fallT);
        const e = k * k;
        d.g.position.set(d.from.x + (d.at.x - d.from.x) * e, d.from.y + (d.at.y - d.from.y) * e, d.from.z + (d.at.z - d.from.z) * e);
        if (k >= 1) impact(ev);
      } else if (!d.got && d.rock && dist2(P().pos, d.at) < 3.2 && !P().vehicle) pickRock(ev);
      if (d.phase === 'down' && ev.t - d.hitT > 90) return 'cooled';
      return undefined;
    },
    bot(ev) {
      const d = ev.data;
      if (d.phase === 'fall') {
        ev.t = d.fallT;
        impact(ev);
      } else pickRock(ev);
    },
  },
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'festival', name: '夏祭り', cat: 'festival', weight: 2.5, cooldown: 2400, life: 600, radius: 380, calm: true,
    when: (c) => (c.type === 'oldtown' || c.type === 'onsen') && c.hour >= 18 && c.hour < 23 && !c.rain,
    start(ev) {
      const p = P().pos;
      const W = G.world;
      let poi = null;
      for (const q of W.pois) {
        if (q.type !== 'shrine' && q.type !== 'temple') continue;
        if (!poi || dist2(q, p) < dist2(poi, p)) poi = q;
      }
      let cx = p.x;
      let cz = p.z;
      if (poi && dist2(poi, p) < 450) {
        cx = poi.x + Math.sin(poi.yaw || 0) * 24;
        cz = poi.z + Math.cos(poi.yaw || 0) * 24;
      } else {
        const q = G.roads && G.roads.randomSidewalkNear ? G.roads.randomSidewalkNear(p.x, p.z, 15, 40) : null;
        if (q) {
          cx = q.x;
          cz = q.z;
        }
      }
      const cy = groundY(cx, cz);
      const yaw = poi ? poi.yaw || 0 : 0;
      lanterns(ev, cx, cy, cz, 11, yaw);
      const S = G.npcs && G.npcs.scenes;
      const scenes = [];
      if (S && S.start) {
        const prevMax = S.max;
        S.max = Math.max(S.max || 2, 4);
        ev.s.defer(() => {
          S.max = prevMax;
        });
        for (let i = 0; i < 2; i++) {
          const sc = safe(() => S.start('stall', { x: cx + (i ? 7 : -7), z: cz + 8, yaw: yaw + Math.PI, forced: true, near: true }), 'stall');
          if (sc) scenes.push(sc);
        }
        ev.s.defer(() => {
          for (const sc of scenes) if (sc.state !== 'dispersed' && sc.disperse) safe(() => sc.disperse('festival'), 'disp');
        });
      }
      const people = crowd(ev, cx, cz, 10, 12, ['civilian', 'student', 'elderly', 'tourist', 'nightlife'], null);
      // launch site: an open spot 70–110 m away
      let fw = null;
      for (let i = 0; i < 20 && !fw; i++) {
        const a = Math.random() * Math.PI * 2;
        const x = cx + Math.sin(a) * (70 + Math.random() * 40);
        const z = cz + Math.cos(a) * (70 + Math.random() * 40);
        fw = { x, y: groundY(x, z) + 1, z };
      }
      ev.pos = { x: cx, y: cy, z: cz };
      ev.data = { cx, cz, fw, people, scenes, fwT: 3, cheerT: 2, shells: 0 };
      ev.s.blip({ id: 'we_fest', pos: ev.pos, icon: 'lantern', color: CORAL, label: '夏祭り' });
      toast('旧市街で夏祭りが始まった! 屋台と花火', 'good', 'lantern');
      news('festival', '旧市街で夏祭り、屋台がずらり。夜には花火も', 'entertainment');
      return true;
    },
    update(ev, dt) {
      const d = ev.data;
      d.fwT -= dt;
      if (d.fwT <= 0 && d.fw) {
        d.fwT = 1.6 + Math.random() * 2.8;
        const burst = Math.random() < 0.2 ? 3 : 1;
        for (let i = 0; i < burst; i++) if (launchFw({ x: d.fw.x + (i - 1) * 6, y: d.fw.y, z: d.fw.z })) d.shells++;
      }
      d.cheerT -= dt;
      if (d.cheerT <= 0) {
        d.cheerT = 3 + Math.random() * 3;
        cheer(d.people);
      }
      const h = G.time ? G.time.hour : 20;
      if (h >= 23.5 || (h > 5 && h < 17)) return 'over';
      return undefined;
    },
    stop(ev) {
      if (ev.data && ev.data.shells > 10) memory.addHero(ev.pos, 0.02, 'festival');
    },
  },
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'beach_fireworks', name: '花火大会', cat: 'festival', weight: 2, cooldown: 2400, life: 420, radius: 700, calm: true,
    when: (c) => /resort|coast|beach|fishing/.test(c.type) && c.hour >= 19.5 && c.hour < 22.5 && !c.rain,
    start(ev) {
      const sea = seaPoint(110, 260);
      if (!sea) return false;
      const p = P().pos;
      const people = crowd(ev, p.x + (sea.x - p.x) * 0.15, p.z + (sea.z - p.z) * 0.15, 14, 10, ['beach', 'civilian', 'student', 'tourist'], sea);
      ev.pos = { x: p.x, y: 0, z: p.z };
      ev.data = { sea, people, fwT: 2, cheerT: 3, shells: 0, finale: false };
      toast('海上花火大会が始まった!', 'good', 'lantern');
      news('hanabi', '今夜は海上花火大会、浜辺は見物客でにぎわう', 'entertainment');
      return true;
    },
    update(ev, dt) {
      const d = ev.data;
      d.fwT -= dt;
      const fin = ev.t > 300;
      if (d.fwT <= 0) {
        d.fwT = fin ? 0.4 + Math.random() * 0.4 : 1.2 + Math.random() * 2.2;
        const n = fin ? 2 : Math.random() < 0.25 ? 3 : 1;
        for (let i = 0; i < n; i++) if (launchFw({ x: d.sea.x + (Math.random() - 0.5) * 50, y: d.sea.y + 1, z: d.sea.z + (Math.random() - 0.5) * 50 }, { speed: 40 + Math.random() * 10 })) d.shells++;
      }
      d.cheerT -= dt;
      if (d.cheerT <= 0) {
        d.cheerT = 2.5 + Math.random() * 3;
        cheer(d.people);
      }
      if (ev.t > 340) return 'over';
      return undefined;
    },
  },
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'power_cut', name: '停電', cat: 'city', weight: 1, cooldown: 2400, life: 100, radius: 500, calm: true,
    when: (c) => night(c) && c.urban,
    start(ev) {
      const post = G.renderer && G.renderer.post;
      const prev = post && post.get ? safe(() => post.get('exposure'), 'exp') : 1;
      ev.pos = { x: P().pos.x, y: 0, z: P().pos.z };
      ev.data = { post, prev: Number.isFinite(prev) ? prev : 1, k: 0, dist: G.world.districtAt ? G.world.districtAt(ev.pos.x, ev.pos.z) : null };
      ev.s.defer(() => post && post.set && safe(() => post.set('exposure', ev.data.prev), 'expBack'));
      // the district's street lights, signs and windows really go out (restored at the end, on
      // abort and on debug:resetState by the props / buildings modules themselves)
      const did = ev.data.dist && ev.data.dist.id !== undefined ? ev.data.dist.id : null;
      if (did !== null) {
        districtLights(did, false);
        ev.data.lightsOff = did;
        ev.s.defer(() => districtLights(did, true));
      }
      sfx('ui_error', { volume: 0.5, pitch: 0.5 });
      toast('停電だ! 地区一帯の明かりが消えた', 'bad', 'warning');
      news('blackout', (ev.data.dist ? ev.data.dist.name : '市内') + 'で大規模停電、復旧作業中', 'general');
      return true;
    },
    update(ev, dt) {
      const d = ev.data;
      const here = G.world.districtAt ? G.world.districtAt(P().pos.x, P().pos.z) : null;
      const inside = !d.dist || (here && here.id === d.dist.id);
      const want = inside ? (ev.t < 85 ? 0.72 : 1) : 1;
      if (ev.t >= 85 && d.lightsOff !== undefined && d.lightsOff !== null) {
        districtLights(d.lightsOff, true);
        d.lightsOff = null;
      }
      d.k += (want - d.k - (1 - 1)) * Math.min(1, dt * 1.5);
      const v = d.prev * (want < 1 ? 1 - (1 - want) * Math.min(1, ev.t / 1.5) : 1);
      if (d.post && d.post.set) safe(() => d.post.set('exposure', v), 'exp');
      if (ev.t > 88) {
        toast('電気が復旧した', 'good', 'warning');
        return 'restored';
      }
      return undefined;
    },
  },
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'earthquake', name: '地震', cat: 'disaster', weight: 0.8, cooldown: 3000, life: 14, radius: 99999,
    when: (c) => !c.mission,
    start(ev) {
      ev.pos = { x: P().pos.x, y: 0, z: P().pos.z };
      ev.data = { k: 0, shakeT: 0, mag: 3 + Math.floor(Math.random() * 2) };
      sfx('explosion', { volume: 0.35, pitch: 0.25 });
      if (G.events) G.events.emit('stimulus', { kind: 'explosion', pos: P().pos, radius: 180, intensity: 0.35, source: null });
      toast('地震だ! 揺れている', 'bad', 'warning');
      return true;
    },
    update(ev, dt) {
      const d = ev.data;
      d.shakeT -= dt;
      const amp = ev.t < 2 ? ev.t / 2 : Math.max(0, 1 - (ev.t - 2) / 8);
      if (d.shakeT <= 0 && amp > 0.02) {
        d.shakeT = 0.35;
        if (G.cameraRig && G.cameraRig.shake) safe(() => G.cameraRig.shake(0.18 + amp * 0.42, 0.45), 'shake');
        if (G.input && G.input.vibrate && Math.random() < 0.3) safe(() => G.input.vibrate(40), 'vib');
      }
      if (ev.t > 10.5) {
        news('quake', '震度' + d.mag + 'の地震、被害の報告なし。津波の心配はありません', 'general');
        return 'over';
      }
      return undefined;
    },
  },
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'whale', name: 'クジラ', cat: 'nature', weight: 1.5, cooldown: 1500, life: 150, radius: 700, calm: true,
    when: (c) => c.hour >= 6 && c.hour < 18.5 && /coast|resort|fishing|port|island|beach/.test(c.type),
    start(ev) {
      const sea = seaPoint(90, 220);
      if (!sea) return false;
      const w = ev.s.add(whaleMesh());
      w.position.set(sea.x, sea.y - 4, sea.z);
      const yaw = Math.random() * 6.28;
      w.rotation.y = yaw;
      ev.pos = { x: sea.x, y: sea.y, z: sea.z };
      ev.data = { w, sea, yaw, cyc: 0, breach: false, photo: false };
      ev.s.blip({ id: 'we_whale', follow: w, pos: w.position, icon: 'whale', color: CYAN, label: 'クジラ' });
      ev.s.on('photo:shot', () => {
        if (ev.data.photo) return;
        if (dist2(P().pos, ev.data.w.position) < 320) {
          ev.data.photo = true;
          const money = pay(reward(0.8, 0), 'whale_photo');
          toast('クジラの写真が撮れた!', 'money', 'camera', '+' + yen(money));
        }
      });
      toast('沖でクジラが潮を吹いている!', 'good', 'whale');
      return true;
    },
    update(ev, dt) {
      const d = ev.data;
      const w = d.w;
      d.cyc += dt;
      const T = 9;
      const ph = (d.cyc % T) / T;
      w.position.x += Math.sin(d.yaw) * dt * 2.5;
      w.position.z += Math.cos(d.yaw) * dt * 2.5;
      const breach = !d.breach && d.cyc > T * 2 && ph < 0.02;
      if (breach) d.breach = true;
      const isBreach = d.breach && d.cyc < T * 3;
      if (isBreach) {
        const k = ph;
        w.position.y = d.sea.y - 4 + Math.sin(k * Math.PI) * 12;
        w.rotation.x = -0.9 + k * 1.8;
        if (ph > 0.9 && !d.splashed) {
          d.splashed = true;
          particles('splash', { x: w.position.x, y: d.sea.y, z: w.position.z }, { count: 40, scale: 3 });
          sfx('splash', { pos: w.position, volume: 1, pitch: 0.5 });
        }
      } else {
        w.position.y = d.sea.y - 1.2 + (ph < 0.4 ? Math.sin((ph / 0.4) * Math.PI) * 1.6 : -2.4);
        w.rotation.x = ph < 0.4 ? -0.15 + (ph / 0.4) * 0.3 : 0;
        if (ph > 0.12 && ph < 0.14) particles('spray', { x: w.position.x, y: d.sea.y + 1.5, z: w.position.z }, { count: 16, scale: 2 });
      }
      ev.pos.x = w.position.x;
      ev.pos.z = w.position.z;
      return undefined;
    },
  },
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'treasure_rumour', name: '宝の噂', cat: 'mystery', weight: 1, cooldown: 1800, life: 600, radius: 99999, calm: true,
    when: () => {
      const m = G.activities && G.activities.parts && G.activities.parts.minis;
      return !!(m && m.sites && m.sites.dives && m.sites.dives.length);
    },
    start(ev) {
      const m = G.activities.parts.minis;
      const dives = m.sites.dives;
      if (!dives.length) return false;
      let site = dives[0];
      for (const s of dives) if (dist2(s, P().pos) < dist2(site, P().pos)) site = s;
      site.bonus = true;
      ev.pos = { x: P().pos.x, y: 0, z: P().pos.z };
      ev.data = { site };
      ev.s.blip({ id: 'we_treasure', pos: { x: site.x, y: 0, z: site.z }, icon: 'chest', color: GOLD, label: '沈没船の噂', radius: 60 });
      ev.s.on('activity:start', (e) => {
        if (e && e.activity && e.activity.site === site) ev.end('found');
      });
      toast('沖に沈没船が眠っているという噂… (宝箱の価値が倍)', 'good', 'chest');
      news('treasure', '漁師の間で沈没船の噂、沖合で金色の箱を見たとの証言', 'gossip');
      return true;
    },
    update() {
      return undefined;
    },
    stop(ev, reason) {
      if (reason !== 'found' && ev.data && ev.data.site) ev.data.site.bonus = false;
    },
  },
];

function impact(ev) {
  const d = ev.data;
  d.phase = 'down';
  d.hitT = ev.t;
  d.g.visible = false;
  if (d.trail && d.trail.stop) safe(() => d.trail.stop(), 'trail');
  if (d.smoke && d.smoke.stop) safe(() => d.smoke.stop(), 'smoke');
  const at = d.at;
  if (G.combat && G.combat.explode) safe(() => G.combat.explode({ x: at.x, y: at.y + 0.5, z: at.z }, { radius: 12, damage: 160, force: 12000, size: 2.2, fire: true }), 'boom');
  else particles('explosion', at, { count: 1, scale: 3 });
  if (G.decals && G.decals.add) safe(() => G.decals.add('scorch', { x: at.x, y: at.y, z: at.z }, { x: 0, y: 1, z: 0 }, 13, { life: 900 }), 'crater');
  if (G.cameraRig && G.cameraRig.shake) safe(() => G.cameraRig.shake(0.7, 1.2), 'shake');
  ev.s.emitter('smoke_column', { pos: { x: at.x, y: at.y + 2, z: at.z }, rate: 5, scale: 2.5 });
  // the meteorite: a glowing rock to pick up
  const g = new THREE.Group();
  const rockM = new THREE.MeshStandardMaterial({ color: 0x3a2e2a, roughness: 0.6, metalness: 0.5, emissive: 0xff4a10, emissiveIntensity: 0.6 });
  const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.7, 0), rockM);
  rock.position.y = 0.5;
  const glow = makeGlow(0xff7a2a, 4, 0.8);
  glow.position.y = 0.7;
  g.add(rock, glow);
  g.position.set(at.x, at.y, at.z);
  g.userData.dispose = () => {
    rock.geometry.dispose();
    rockM.dispose();
    if (glow.userData.dispose) glow.userData.dispose();
  };
  ev.s.add(g);
  d.rock = g;
  ev.s.marker({ id: 'we_meteorite', pos: { x: at.x, y: at.y + 1.5, z: at.z }, icon: 'meteor', color: GOLD, label: '隕石', beam: true, distance: true });
  ev.s.blip({ id: 'we_meteor', pos: at, icon: 'meteor', color: GOLD, label: '隕石の落下地点' });
  news('meteor', '隕石が落下、クレーターから煙。けが人なし', 'general');
}

function pickRock(ev) {
  const d = ev.data;
  if (d.got || !d.rock) return;
  d.got = true;
  d.rock.visible = false;
  ev.s.unmark('we_meteorite');
  if (G.inventory && G.inventory.give) safe(() => G.inventory.give('meteorite', 1), 'give');
  toast('隕石のかけらを拾った! 質屋で高く売れる', 'good', 'meteor');
  ev.end('picked');
}

/** items the sky events hand out */
export function registerSkyItems() {
  if (G.inventory && G.inventory.registerItem) safe(() => G.inventory.registerItem({ id: 'meteorite', name: '隕石のかけら', icon: 'meteor', stack: 10, price: 0, sell: 25000, category: 'collect', desc: '空から落ちてきた石。まだほんのり温かい。質屋で高く売れる。' }), 'meteorite');
}
