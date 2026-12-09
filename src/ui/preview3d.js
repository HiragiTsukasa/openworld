// MUGEN CITY — 3D preview studio for panels (G.ui.preview3D, helper of menus.js; ARCHITECTURE §22).
//
// preview3D(object3d | null, {yaw, pitch, spin, distance, height, bg}) shows `object3d` on a
// turntable in a small studio scene rendered through the normal pipeline
// (`G.renderer.setOverride`) — the world is not drawn meanwhile, so a shop / garage / wardrobe
// with a preview is cheaper than the game. The model is framed in the screen area above the open
// sheet panel (or above `opts.area` = an element whose top edge is the bottom of the view).
// The caller keeps ownership of the object (it is re-parented while shown and put back where it
// was on `preview3D(null)`); the preview clears itself when the panel closes.
// `bindPreviewDrag(element)` makes an element rotate the model with a horizontal drag.

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';
import { ui } from './theme.js';

const S = {
  scene: null,
  camera: null,
  pivot: null,
  holder: null,
  floor: null,
  ring: null,
  shadow: null,
  object: null,
  prevParent: null,
  opts: null,
  hudWas: true,
  yaw: 0,
  spinVel: 0,
  dragging: false,
  radius: 1,
  height: 1,
  frameCheck: 0,
  viewTop: 0,
  viewH: 1,
  areaEl: null,
  w: 0,
  h: 0,
};
const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _center = new THREE.Vector3();

function gradientTexture(stops, w, h, radial) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  const g = radial ? ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2) : ctx.createLinearGradient(0, 0, 0, h);
  for (const [o, col] of stops) g.addColorStop(o, col);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const _mb = new THREE.Box3();
/**
 * modelBox(obj, out) — bounds of what the model visibly is: visible meshes only, skipping glow /
 * beam / light-cone helpers (transparent + no depth write + additive or faint) and anything tagged
 * userData.noBounds / previewIgnore, so the camera fits the real body (a tiny kart is not framed
 * as if its invisible headlight cones were part of it).
 */
function modelBox(obj, out) {
  out.makeEmpty();
  obj.updateMatrixWorld(true);
  obj.traverseVisible((c) => {
    if (!c.isMesh || !c.geometry) return;
    const ud = c.userData;
    if (ud && (ud.noBounds || ud.previewIgnore)) return;
    const m = Array.isArray(c.material) ? c.material[0] : c.material;
    if (m && m.transparent && m.depthWrite === false && (m.blending === THREE.AdditiveBlending || m.opacity < 0.6)) return;
    if (c.isInstancedMesh) _mb.setFromObject(c);
    else {
      if (!c.geometry.boundingBox) c.geometry.computeBoundingBox();
      if (!c.geometry.boundingBox) return;
      _mb.copy(c.geometry.boundingBox).applyMatrix4(c.matrixWorld);
    }
    if (!_mb.isEmpty() && Number.isFinite(_mb.min.x + _mb.max.x + _mb.min.y + _mb.max.y)) out.union(_mb);
  });
  if (out.isEmpty()) out.setFromObject(obj);
  return out;
}

function ensureScene() {
  if (S.scene) return;
  const scene = new THREE.Scene();
  scene.name = 'ui-preview';
  // backdrop: deep navy fading to a warm coral horizon (screen-space background quad)
  scene.background = gradientTexture(
    [
      [0, '#070a16'],
      [0.45, '#121a33'],
      [0.72, '#2a1838'],
      [0.86, '#3a1630'],
      [1, '#0a0b14'],
    ],
    4,
    256,
    false
  );
  const cam = new THREE.PerspectiveCamera(34, 1, 0.05, 200);
  const pivot = new THREE.Group();
  const holder = new THREE.Group();
  pivot.add(holder);
  scene.add(pivot);
  // floor: glossy dark disc that fades into the backdrop
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x1a2033,
    roughness: 0.32,
    metalness: 0.1,
    transparent: true,
    alphaMap: gradientTexture(
      [
        [0, '#ffffff'],
        [0.55, '#bbbbbb'],
        [1, '#000000'],
      ],
      128,
      128,
      true
    ),
    depthWrite: false,
  });
  const floor = new THREE.Mesh(new THREE.CircleGeometry(1, 64), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.renderOrder = -2;
  scene.add(floor);
  // soft contact shadow
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      depthWrite: false,
      opacity: 0.75,
      alphaMap: gradientTexture(
        [
          [0, '#ffffff'],
          [0.45, '#888888'],
          [1, '#000000'],
        ],
        64,
        64,
        true
      ),
    })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.004;
  shadow.renderOrder = -1;
  scene.add(shadow);
  // neon turntable ring (emissive > 1 blooms)
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.985, 1, 96), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x2de2e6).multiplyScalar(2.2), transparent: true, opacity: 0.9, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.008;
  scene.add(ring);
  // studio lights: warm key, cool fill, coral rim
  scene.add(new THREE.HemisphereLight(0xc8dcff, 0x2a2030, 0.9));
  const key = new THREE.DirectionalLight(0xfff1de, 2.4);
  key.position.set(3, 5, 4);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0x6fe9ff, 0.9);
  fill.position.set(-5, 2, 2);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xff4d7e, 2.0);
  rim.position.set(-2, 3, -5);
  scene.add(rim);
  S.scene = scene;
  S.camera = cam;
  S.pivot = pivot;
  S.holder = holder;
  S.floor = floor;
  S.shadow = shadow;
  S.ring = ring;
}

function detach() {
  const o = S.object;
  if (!o) return;
  if (o.parent) o.parent.remove(o);
  if (S.prevParent) S.prevParent.add(o);
  S.object = null;
  S.prevParent = null;
}

/** where the model may be drawn: from the frame top to the top of the open panel (CSS px) */
function measureArea() {
  const r = G.renderer;
  const H = (r && r.height) || 844;
  let bottom = H;
  try {
    const frame = r && r.frame ? r.frame.getBoundingClientRect() : { top: 0 };
    const node = S.areaEl || ui.panelContainer;
    if (node && node.getBoundingClientRect) {
      const rr = node.getBoundingClientRect();
      if (rr.height > 0) bottom = Math.max(H * 0.28, Math.min(H, rr.top - frame.top));
    }
  } catch (_) {
    /* keep full height */
  }
  const top = Math.min(bottom - 40, ui.safeInsets ? ui.safeInsets().top + 54 : 54);
  S.viewTop = Math.max(0, top);
  S.viewH = Math.max(60, bottom - S.viewTop);
}

function frameCamera() {
  const r = G.renderer;
  const W = (r && r.width) || 390;
  const H = (r && r.height) || 844;
  const cam = S.camera;
  const o = S.opts || {};
  // the camera "sees" only the free area: shift the projection centre into it
  const frac = S.viewH / H;
  const vfov = (cam.fov * Math.PI) / 180;
  const tanHalf = Math.tan(vfov / 2) * frac;
  const aspectArea = W / S.viewH;
  const fitR = S.radius * 0.92;
  const distV = fitR / tanHalf;
  const distH = fitR / (tanHalf * aspectArea);
  const dist = Number.isFinite(o.distance) ? o.distance : Math.max(distV, distH) * 1.02;
  const pitch = Number.isFinite(o.pitch) ? o.pitch : 0.2;
  const ty = Number.isFinite(o.height) ? o.height : S.height * 0.46;
  cam.position.set(0, ty + Math.sin(pitch) * dist, Math.cos(pitch) * dist);
  cam.lookAt(0, ty, 0);
  cam.aspect = W / H;
  const centerY = S.viewTop + S.viewH / 2;
  cam.setViewOffset(W, H, 0, H / 2 - centerY, W, H);
  cam.updateProjectionMatrix();
  cam.far = Math.max(50, dist * 6);
  S.w = W;
  S.h = H;
}

/**
 * preview3D(object3d | null, opts?) → true when a model is shown. opts: {yaw (start angle, rad,
 * default 0.6 = front three-quarter), pitch (rad, 0.2), spin (rad/s, 0.35; 0 = static), distance
 * (m, auto-fit), height (look-at height, m), area (element: the view ends at its top edge)}.
 * @param {THREE.Object3D|null} obj
 * @param {object} [opts]
 * @returns {boolean}
 */
export function preview3D(obj, opts) {
  try {
    detach();
    if (!obj || !obj.isObject3D) {
      clearPreview();
      return false;
    }
    ensureScene();
    const o = opts || {};
    S.opts = o;
    S.areaEl = o.area || null;
    S.prevParent = obj.parent || null;
    S.object = obj;
    S.holder.add(obj);
    S.holder.position.set(0, 0, 0);
    S.holder.updateMatrixWorld(true);
    S.pivot.rotation.y = 0;
    S.pivot.updateMatrixWorld(true);
    modelBox(obj, _box);
    if (_box.isEmpty()) _box.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
    _box.getSize(_size);
    _box.getCenter(_center);
    // stand the model on the floor, centred on the turntable
    S.holder.position.set(-_center.x, -_box.min.y, -_center.z);
    S.radius = Math.max(0.25, 0.5 * Math.sqrt(_size.x * _size.x + _size.y * _size.y + _size.z * _size.z));
    S.height = Math.max(0.2, _size.y);
    const foot = Math.max(_size.x, _size.z);
    S.floor.scale.setScalar(Math.max(2.2, foot * 1.6));
    S.ring.scale.setScalar(Math.max(0.6, foot * 0.62));
    S.shadow.scale.set(_size.x * 1.35 + 0.2, _size.z * 1.35 + 0.2, 1);
    S.yaw = Number.isFinite(o.yaw) ? o.yaw : 0.6;
    S.spinVel = 0;
    S.pivot.rotation.y = S.yaw;
    const r = G.renderer;
    if (r && r.getDefaultEnvironment) {
      try {
        S.scene.environment = r.getDefaultEnvironment();
      } catch (err) {
        reportError(err, 'ui', 'preview3D.env');
      }
    }
    measureArea();
    frameCamera();
    if (!previewState.active) {
      S.hudWas = G.hud ? G.hud.visible !== false : true;
      if (G.hud && G.hud.setVisible) G.hud.setVisible(false);
    }
    if (r && r.setOverride) r.setOverride(S.scene, S.camera);
    previewState.active = true;
    previewState.object = obj;
    return true;
  } catch (err) {
    reportError(err, 'ui', 'preview3D');
    clearPreview();
    return false;
  }
}

function clearPreview() {
  detach();
  if (!previewState.active) return;
  previewState.active = false;
  previewState.object = null;
  S.areaEl = null;
  const r = G.renderer;
  if (r && r.setOverride) r.setOverride(null, null);
  if (G.hud && G.hud.setVisible && S.hudWas) G.hud.setVisible(true);
}

/** public state: {active, object} */
export const previewState = { active: false, object: null };

/** per-frame (real dt): turntable spin, drag inertia, framing when the panel resizes */
export function tickPreview(rdt) {
  if (!previewState.active || !S.object) return;
  const o = S.opts || {};
  if (!S.dragging) {
    const auto = Number.isFinite(o.spin) ? o.spin : 0.35;
    S.spinVel += (auto - S.spinVel) * Math.min(1, rdt * 1.8);
    S.yaw += S.spinVel * rdt;
  }
  S.pivot.rotation.y = S.yaw;
  const r = G.renderer;
  const W = (r && r.width) || 0;
  const H = (r && r.height) || 0;
  if (--S.frameCheck <= 0 || W !== S.w || H !== S.h) {
    S.frameCheck = 12;
    measureArea();
    frameCamera();
  }
}

/**
 * bindPreviewDrag(element) — horizontal drag on `element` turns the preview model (with
 * inertia). Returns the element.
 * @param {HTMLElement} node
 */
export function bindPreviewDrag(node) {
  let pid = -1;
  let lastX = 0;
  let lastT = 0;
  node.style.touchAction = 'none';
  node.addEventListener('pointerdown', (e) => {
    if (!previewState.active) return;
    e.preventDefault();
    e.stopPropagation();
    pid = e.pointerId;
    lastX = e.clientX;
    lastT = performance.now();
    S.dragging = true;
    S.spinVel = 0;
    try {
      node.setPointerCapture(pid);
    } catch (_) {
      /* ignore */
    }
  });
  node.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pid) return;
    const dx = e.clientX - lastX;
    const now = performance.now();
    const dt = Math.max(1, now - lastT) / 1000;
    lastX = e.clientX;
    lastT = now;
    const d = dx * 0.012;
    S.yaw += d;
    S.spinVel = S.spinVel * 0.5 + (d / dt) * 0.5;
  });
  const end = (e) => {
    if (e.pointerId !== pid) return;
    pid = -1;
    S.dragging = false;
    S.spinVel = Math.max(-6, Math.min(6, S.spinVel));
  };
  node.addEventListener('pointerup', end);
  node.addEventListener('pointercancel', end);
  return node;
}

/** installs G.ui.preview3D and clears the preview whenever a panel closes */
export function initPreview() {
  ui.preview3D = preview3D;
  ui.previewState = previewState;
  G.events.on('ui:close', () => {
    if (previewState.active) preview3D(null);
  });
}
