// MUGEN CITY — photo mode (G.photo, ARCHITECTURE §16; module `sandbox`).
//
// Enter from the phone 「カメラ」 app, the pause menu 「フォトモード」 or the creative app. The world
// freezes (or runs at 6 % speed), HUD / touch controls / player input go away and the camera is the
// rig's detached 'photo' camera (drag = look, stick = move, ▲▼ = rise / sink, 80 m leash around
// the player). Tabs: カメラ (FOV, roll, bokeh depth of field, focus + AF / tap-to-focus),
// フィルター (8 grades through G.renderer.post, exposure, vignette), ポーズ (poses, expressions,
// look at the camera, hide the player), 装飾 (frames, stickers, date stamp), 環境 (time of day,
// weather, freeze / slow). Selfie mode orbits the camera around the player's face. Capture renders a
// fresh frame, composes frame / stickers / date onto it and shows it as an <img> (long-press to
// save — no downloads); the last shots stay in memory as a gallery, 3 thumbnails in the save.
// Everything (time scale, pause, HUD, touch controls, camera mode, input context, post values,
// hour, weather, player pose / visibility / control) is restored exactly on exit.
//
//   G.photo.enter(opts) → bool, exit(), toggle(), active, look, setLook(partial), setFilter(id),
//   setPose(id), addSticker(id, x, y), editSticker(i, {scale, rot, x, y}), removeSticker(i),
//   clearStickers(), focusAt(screenX, screenY), shoot() → count | 0, capture() → shot | null, gallery,
//   lastShot, count, subjectsInFrame(opts) → [{entity, poi, type, kind, name, dist, coverage, screen, centered}]
//   G.photo.replay (instant replay, pho_replay.js), setAutoCinema(on), autoCinema
// Events: `photo:enter {}`, `photo:exit {}`, `photo:shot {count, shot, subjects}`.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { ui } from '../ui/theme.js';
import { FILTERS, FRAMES, STICKERS, filterById, drawDecor, dateText } from './pho_art.js';
import { dof } from './pho_dof.js';
import { buildUI, POSES, EXPRESSIONS } from './pho_ui.js';
import { replay, director } from './pho_replay.js';

const POST_KEYS = ['exposure', 'saturation', 'contrast', 'tint', 'vignette', 'grain', 'sharpen', 'bloomStrength', 'bloomThreshold'];
const SLIDER_KEYS = { fov: 1, roll: 1, dof: 1, focus: 1, exposure: 1, vignette: 1, hour: 1 };
const LEASH = 80;
const MAX_GALLERY = 10;
const MAX_STICKERS = 8;
const POI_SIZE = { stadium: 90, ferris_wheel: 45, airport_terminal: 80, lighthouse: 18, radio_tower: 40, observatory: 25, dam: 70, temple: 22, shrine: 14, military_base: 120, prison: 60, train_station: 40, hotel: 30, casino: 30, pier: 40, marina: 40, hospital: 30 };
const SUBJECT_TYPES = { npc: 1, animal: 1, vehicle: 1, player: 1, prop: 1, structure: 1, pickup: 1, toy: 1 };

const DEFAULT_LOOK = () => ({
  filter: 'none',
  exposure: 0,
  vignette: null,
  fov: 60,
  roll: 0,
  dof: 0,
  focus: 10,
  af: true,
  pose: 'none',
  expr: 'auto',
  lookCam: true,
  hidePlayer: false,
  frame: 'none',
  stickers: [],
  date: false,
  grid: false,
  hour: null,
  weather: null,
  timeMode: 'freeze',
  selfie: false,
});

const S = {
  ui: null,
  restoreInput: null,
  prevMode: 'follow',
  rigYaw: 0,
  rigPitch: 0,
  rigFov: 60,
  wasPaused: false,
  slow: null,
  freeSpeed: 10,
  hud: true,
  touchRelease: null, // G.touch.hide token while photo mode is up
  ctrl: true,
  interact: null,
  alwaysUpdate: false,
  post: {},
  hour: 12,
  weather: null,
  wetness: null,
  hourApplied: null,
  hourT: 0,
  weatherApplied: null,
  posed: false,
  expr: false,
  anchor: new THREE.Vector3(),
  selfie: { yaw: 0, el: 0.12, dist: 1.15, sx: 0, sy: 0 },
  fy: 0,
  fp: 0,
  afT: 0,
  pauseHooked: false,
};

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _h = new THREE.Vector3();
const _e = new THREE.Euler();
const _sc = { x: 0, y: 0, z: 0, visible: false };
const _ents = [];
const castOpts = { groups: undefined, excludeBody: null };

function wrap(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function canPose(p) {
  return !!(p && p.character && !p.vehicle && p.state === 'foot');
}

function districtName() {
  const p = G.player;
  try {
    const d = p && G.world && G.world.districtAt ? G.world.districtAt(p.pos.x, p.pos.z) : null;
    return d && d.name ? d.name : '無限島';
  } catch (_) {
    return '無限島';
  }
}

export const photo = registerSystem({
  name: 'photo',
  order: 90,
  runWhenPaused: true,

  /** true while photo mode is on */
  active: false,
  /** photos taken this session (+ saved count) */
  count: 0,
  /** current settings (read-only; change through setLook) */
  look: DEFAULT_LOOK(),
  /** in-memory gallery [{id, url, thumb, w, h, time, filter, frame, mean, std, subjects}] (oldest first) */
  gallery: [],
  /** thumbnails restored from the save (data URLs) */
  savedThumbs: [],
  lastShot: null,
  maxGallery: MAX_GALLERY,
  maxStickers: MAX_STICKERS,
  filters: FILTERS,
  frames: FRAMES,
  stickers: STICKERS,
  poses: POSES,
  expressions: EXPRESSIONS,
  replay,
  director,
  _vert: 0,
  _sel: -1,

  // ---- enter / exit ------------------------------------------------------------------------------

  /** enter(opts {selfie}) → true when photo mode started */
  enter(opts) {
    if (this.active) return false;
    const rig = G.cameraRig;
    const p = G.player;
    if (!rig || !G.renderer || !G.input) return false;
    if (p && (p.state === 'dead' || p.state === 'busted')) return false;
    if (G.menus && G.menus.titleShown) return false;
    try {
      if (replay.playing) replay.stop();
      if (ui.panelOpen) ui.closePanel();
      this.active = true;
      S.prevMode = rig.mode;
      S.rigYaw = rig.yaw;
      S.rigPitch = rig.pitch;
      S.rigFov = rig.fov;
      S.wasPaused = G.time.paused;
      S.restoreInput = G.input.pushContext('photo');
      rig.setMode('photo');
      const f = rig.free;
      S.freeSpeed = f.speed;
      f.speed = 5;
      f.roll = 0;
      S.anchor.copy(p ? p.pos : f.pos);
      S.hud = !(G.hud && G.hud.visible === false);
      if (G.hud && G.hud.setVisible) G.hud.setVisible(false);
      // own reentrant hide token: never undoes (or is undone by) a cinematic / the death screen
      if (S.touchRelease) S.touchRelease();
      S.touchRelease = G.touch && typeof G.touch.hide === 'function' ? G.touch.hide('photo') : null;
      S.ctrl = !(p && p.controlEnabled === false);
      if (p && p.setControlEnabled) p.setControlEnabled(false);
      S.interact = G.interaction && typeof G.interaction.enabled === 'boolean' ? G.interaction.enabled : null;
      if (S.interact !== null) G.interaction.enabled = false;
      const ch = p && p.character;
      S.alwaysUpdate = ch ? !!ch.alwaysUpdate : false;
      if (ch) ch.alwaysUpdate = true;
      const post = G.renderer.post;
      for (const k of POST_KEYS) S.post[k] = post && post.get ? post.get(k) : undefined;
      S.hour = G.time.hour;
      S.weather = G.weather ? G.weather.current : null;
      S.wetness = G.weather && Number.isFinite(G.weather.wetness) ? G.weather.wetness : null;
      S.hourApplied = null;
      S.weatherApplied = null;
      S.posed = false;
      S.expr = false;
      this._sel = -1;
      this._vert = 0;
      // per-session resets (filter / frame / stickers are remembered)
      const L = this.look;
      L.pose = 'none';
      L.expr = 'auto';
      L.hidePlayer = false;
      L.hour = null;
      L.weather = null;
      L.selfie = false;
      L.timeMode = 'freeze';
      L.fov = Math.round(Number.isFinite(f.fov) ? Math.max(14, Math.min(110, f.fov)) : 60);
      L.roll = 0;
      this._applyTime();
      this._applyGrade();
      if (L.dof > 0.01) dof.set({ amount: L.dof, focus: L.focus });
      S.ui = buildUI(this);
      ui.layer('top').appendChild(S.ui.root);
      if (opts && opts.selfie) this.setLook({ selfie: true });
      if (opts && opts.gallery && this.gallery.length && S.ui.showGallery) S.ui.showGallery();
      G.events.emit('photo:enter', {});
      // name the real move control: photo mode's own 「移動」 stick on the left (touch) or WASD
      const touchUI = !!(G.input && G.input.isTouch) || !!(G.touch && G.touch.enabled);
      const moveTxt = touchUI ? '左の「移動」スティックで移動' : 'WASDキーで移動';
      if (G.ui && G.ui.hint) G.ui.hint('photo_intro', 'ドラッグで向きを変え、' + moveTxt + '。下のタブでフィルター・ポーズ・装飾を選んでシャッター!', { title: 'フォトモード', icon: 'camera', context: 'photo', while: () => !!(G.photo && G.photo.active) });
      return true;
    } catch (err) {
      reportError(err, 'photo', 'enter');
      this.exit();
      return false;
    }
  },

  /** exit() — leaves photo mode and restores everything it changed */
  exit() {
    if (!this.active) return;
    this.active = false;
    // the intro hint belongs to photo mode: never left queued / visible over the gameplay HUD
    try {
      if (G.ui && G.ui.clearHints) G.ui.clearHints('photo');
    } catch (err) {
      reportError(err, 'photo', 'exit:hints');
    }
    const p = G.player;
    const ch = p && p.character;
    const safe = (fn, what) => {
      try {
        fn();
      } catch (err) {
        reportError(err, 'photo', 'exit:' + what);
      }
    };
    safe(() => {
      if (S.ui) S.ui.destroy();
      S.ui = null;
    }, 'ui');
    safe(() => dof.enable(false), 'dof');
    safe(() => {
      const post = G.renderer && G.renderer.post;
      if (post) for (const k of POST_KEYS) if (S.post[k] !== undefined) post.set(k, S.post[k]);
    }, 'post');
    safe(() => {
      if (ch) {
        if (ch.setIK) ch.setIK('handR', null, 0);
        if (S.posed) {
          if (ch.setUpper) ch.setUpper(null);
          ch.setState('idle', { fade: 0.2 });
        }
        if (S.expr && ch.setExpression) ch.setExpression(null);
        ch.setParams({ lookAt: null });
        ch.setVisible(true);
        ch.alwaysUpdate = S.alwaysUpdate;
      }
      S.posed = false;
      S.expr = false;
    }, 'player');
    safe(() => {
      if (S.hourApplied !== null) {
        if (G.sky && G.sky.setHour) G.sky.setHour(S.hour);
        else G.time.setHour(S.hour);
      }
      if (S.weatherApplied !== null && G.weather && S.weather) {
        G.weather.set(S.weather, { instant: true });
        if (S.wetness !== null) G.weather.wetness = S.wetness;
      }
      if (G.materials && G.materials.setOverride) G.materials.setOverride('wetness', null);
    }, 'env');
    safe(() => {
      if (S.slow) S.slow();
      S.slow = null;
      if (!S.wasPaused && G.time.paused) G.setPaused(false);
      else if (S.wasPaused && !G.time.paused) G.setPaused(true);
    }, 'time');
    safe(() => {
      G.input.feedMove(0, 0);
      if (S.restoreInput) S.restoreInput();
      S.restoreInput = null;
    }, 'input');
    safe(() => {
      const rig = G.cameraRig;
      const f = rig.free;
      f.speed = S.freeSpeed;
      f.roll = 0;
      const pm = S.prevMode;
      const mode = p && p.vehicle ? 'vehicle' : pm === 'photo' || pm === 'free' || pm === 'cinematic' || pm === 'aim' ? 'follow' : pm;
      rig.setMode(mode);
      // the orbit and lens exactly as they were (no zoom ease-back after the shot)
      if (mode === pm) {
        rig.yaw = S.rigYaw;
        rig.pitch = S.rigPitch;
      }
      if (Number.isFinite(S.rigFov)) rig.fov = S.rigFov;
    }, 'camera');
    safe(() => {
      if (G.hud && G.hud.setVisible) G.hud.setVisible(S.hud);
      if (S.touchRelease) S.touchRelease();
      S.touchRelease = null;
      if (p && p.setControlEnabled) p.setControlEnabled(S.ctrl);
      if (S.interact !== null && G.interaction) G.interaction.enabled = S.interact;
    }, 'hud');
    this._vert = 0;
    G.events.emit('photo:exit', {});
  },

  /** toggle() */
  toggle() {
    if (this.active) this.exit();
    else this.enter();
  },

  // ---- settings ------------------------------------------------------------------------------------

  /** setLook(partial) — changes settings (see `look`) and applies them */
  setLook(partial) {
    if (!partial) return;
    const L = this.look;
    const p = G.player;
    let panel = false;
    for (const k in partial) {
      if (!(k in L)) continue;
      const v = partial[k];
      if (!SLIDER_KEYS[k]) panel = true;
      switch (k) {
        case 'filter':
          L.filter = filterById(v).id;
          L.vignette = null;
          break;
        case 'exposure':
          L.exposure = Math.max(-2, Math.min(2, Number(v) || 0));
          break;
        case 'vignette':
          L.vignette = v === null ? null : Math.max(0, Math.min(1, Number(v) || 0));
          break;
        case 'fov':
          L.fov = Math.max(14, Math.min(110, Number(v) || 60));
          break;
        case 'roll':
          L.roll = Math.max(-45, Math.min(45, Number(v) || 0));
          break;
        case 'dof':
          L.dof = Math.max(0, Math.min(1, Number(v) || 0));
          break;
        case 'focus':
          L.focus = Math.max(0.3, Math.min(2000, Number(v) || 10));
          break;
        case 'stickers':
          if (Array.isArray(v)) L.stickers = v.slice(0, MAX_STICKERS);
          break;
        case 'hour':
          L.hour = v === null || v === undefined ? null : ((Number(v) % 24) + 24) % 24;
          S.hourT = 0;
          break;
        case 'pose':
          L.pose = POSES.some((x) => x.id === v) ? v : 'none';
          break;
        case 'expr':
          L.expr = EXPRESSIONS.some((x) => x.id === v) ? v : 'auto';
          break;
        case 'frame':
          L.frame = FRAMES.some((x) => x.id === v) ? v : 'none';
          break;
        case 'timeMode':
          L.timeMode = v === 'slow' ? 'slow' : 'freeze';
          break;
        default:
          L[k] = typeof DEFAULT_LOOK()[k] === 'boolean' ? !!v : v;
      }
    }
    if (!this.active) return;
    try {
      if ('filter' in partial || 'exposure' in partial || 'vignette' in partial) this._applyGrade();
      if ('dof' in partial || 'focus' in partial) {
        if (L.dof > 0.01) dof.set({ amount: L.dof, focus: L.focus });
        else dof.amount = 0;
      }
      if ('pose' in partial) this._applyPose();
      if ('expr' in partial) {
        const ch = p && p.character;
        if (ch && ch.setExpression) {
          ch.setExpression(L.expr === 'auto' ? null : L.expr, 3600);
          S.expr = L.expr !== 'auto';
        }
      }
      if ('hidePlayer' in partial && p && p.character) p.character.setVisible(!L.hidePlayer);
      if ('timeMode' in partial) this._applyTime();
      if ('weather' in partial) this._applyWeather();
      if ('selfie' in partial) this._applySelfie();
      if (S.ui) {
        if (panel) S.ui.refresh();
        else if ('frame' in partial || 'date' in partial || 'stickers' in partial) S.ui.redrawDecor();
      }
    } catch (err) {
      reportError(err, 'photo', 'setLook');
    }
  },

  setFilter(id) {
    this.setLook({ filter: id });
  },
  setPose(id) {
    this.setLook({ pose: id });
  },

  /** addSticker(id, x?, y?) → index | -1 (max 8) */
  addSticker(id, x, y) {
    if (!STICKERS.some((s) => s.id === id)) return -1;
    const L = this.look;
    if (L.stickers.length >= MAX_STICKERS) {
      if (G.ui) G.ui.notify('ステッカーは' + MAX_STICKERS + '枚までです', { icon: 'sparkle', type: 'bad', duration: 1.6 });
      return -1;
    }
    const n = L.stickers.length;
    L.stickers.push({ id, x: Number.isFinite(x) ? x : 0.5 + ((n % 3) - 1) * 0.18, y: Number.isFinite(y) ? y : 0.32 + Math.floor(n / 3) * 0.1, size: id === 'logo' || id === 'bubble' ? 0.34 : 0.24, rot: (Math.random() - 0.5) * 0.3 });
    this._sel = L.stickers.length - 1;
    if (S.ui) S.ui.refresh();
    return this._sel;
  },

  /** editSticker(i, {scale, rot, x, y}) */
  editSticker(i, o) {
    const s = this.look.stickers[i];
    if (!s || !o) return false;
    if (Number.isFinite(o.scale)) s.size = Math.max(0.08, Math.min(0.8, s.size * o.scale));
    if (Number.isFinite(o.rot)) s.rot = (s.rot || 0) + o.rot;
    if (Number.isFinite(o.x)) s.x = Math.max(0, Math.min(1, o.x));
    if (Number.isFinite(o.y)) s.y = Math.max(0, Math.min(1, o.y));
    if (S.ui) S.ui.redrawDecor();
    return true;
  },

  removeSticker(i) {
    const L = this.look;
    if (!(i >= 0 && i < L.stickers.length)) return false;
    L.stickers.splice(i, 1);
    this._sel = -1;
    if (S.ui) S.ui.refresh();
    return true;
  },

  clearStickers() {
    this.look.stickers.length = 0;
    this._sel = -1;
    if (S.ui) S.ui.refresh();
  },

  /** focusAt(x, y) — tap-to-focus at frame CSS px (sets manual focus) → distance | null */
  focusAt(x, y) {
    const cam = G.camera;
    const R = G.renderer;
    if (!cam || !R || !G.physics || !G.physics.raycast) return null;
    cam.updateMatrixWorld();
    _v.setFromMatrixPosition(cam.matrixWorld);
    _v2.set((x / R.width) * 2 - 1, -(y / R.height) * 2 + 1, 0.5).unproject(cam).sub(_v).normalize();
    const d = this._depthAlong(_v, _v2);
    this.setLook({ focus: d, af: false });
    if (S.ui) S.ui.focusMark(x, y);
    return d;
  },

  /** view depth of the first hit along dir from origin (sky = 400 m) */
  _depthAlong(origin, dir) {
    castOpts.groups = undefined;
    castOpts.excludeBody = null;
    const hit = G.physics.raycast(origin, dir, 600, castOpts);
    let dist = hit ? hit.distance : 400;
    if (G.entities && G.entities.raycast) {
      const eh = G.entities.raycast(origin, dir, dist, (e) => e && (e.type === 'npc' || e.type === 'animal' || e.type === 'player'), 1.2);
      if (eh && eh.distance < dist) dist = eh.distance;
    }
    G.camera.getWorldDirection(_h);
    return Math.max(0.3, dist * Math.max(0.2, _h.dot(dir)));
  },

  _gradeValue(key) {
    const f = filterById(this.look.filter).post;
    return key in f ? f[key] : S.post[key] !== undefined ? S.post[key] : key === 'vignette' ? 0.22 : 1;
  },

  _applyGrade() {
    const post = G.renderer && G.renderer.post;
    if (!post) return;
    const L = this.look;
    for (const k of POST_KEYS) {
      let v = this._gradeValue(k);
      if (v === undefined) continue;
      if (k === 'exposure') v = v * Math.pow(2, L.exposure);
      if (k === 'vignette' && L.vignette !== null) v = L.vignette;
      post.set(k, v);
    }
  },

  _applyTime() {
    if (this.look.timeMode === 'slow') {
      if (G.time.paused) G.setPaused(false);
      if (!S.slow) S.slow = G.time.pushScale(0.06);
    } else {
      if (S.slow) S.slow();
      S.slow = null;
      if (!G.time.paused) G.setPaused(true);
    }
  },

  _applyWeather() {
    const w = G.weather;
    if (!w || !w.set) return;
    const want = this.look.weather;
    if (want) {
      w.set(want, { instant: true });
      S.weatherApplied = want;
      if (G.materials && G.materials.setOverride) G.materials.setOverride('wetness', want === 'rain' || want === 'storm' ? 0.95 : want === 'snow' ? 0.3 : 0);
    } else if (S.weatherApplied !== null) {
      if (S.weather) w.set(S.weather, { instant: true });
      if (S.wetness !== null) w.wetness = S.wetness;
      S.weatherApplied = null;
      if (G.materials && G.materials.setOverride) G.materials.setOverride('wetness', null);
    }
  },

  _applyPose() {
    const p = G.player;
    const ch = p && p.character;
    if (!ch) return;
    if (S.posed) {
      if (ch.setUpper) ch.setUpper(null);
      ch.setState('idle', { fade: 0.25 });
      S.posed = false;
    }
    const def = POSES.find((x) => x.id === this.look.pose);
    if (!def || def.id === 'none' || !canPose(p)) return;
    if (def.state) ch.setState(def.state, { fade: 0.3 });
    else if (def.upper && ch.setUpper) ch.setUpper(def.upper, 1);
    S.posed = true;
  },

  _applySelfie() {
    const p = G.player;
    const ch = p && p.character;
    const L = this.look;
    if (L.selfie) {
      if (!ch) {
        L.selfie = false;
        return;
      }
      const sf = S.selfie;
      sf.yaw = p.yaw + 0.38;
      sf.el = 0.16;
      sf.dist = 1.35;
      sf.sx = sf.sy = 0;
      G.input.feedMove(0, 0);
      if (L.fov > 75 || L.fov < 40) L.fov = 62;
      const f = G.cameraRig.free;
      S.fy = f.yaw;
      S.fp = f.pitch;
    } else {
      if (ch && ch.setIK) ch.setIK('handR', null, 0);
      const f = G.cameraRig.free;
      f.pos.copy(G.camera.position);
    }
  },

  /** joystick from the UI: free-camera move, or selfie distance / orbit */
  _stick(x, y) {
    if (this.look.selfie) {
      S.selfie.sx = x;
      S.selfie.sy = y;
      G.input.feedMove(0, 0);
    } else G.input.feedMove(x, y);
  },

  _decorLook() {
    const L = this.look;
    return { frame: L.frame, stickers: L.stickers, date: L.date, caption: districtName(), sub: 'MUGEN CITY  ' + dateText().slice(1).replace(/ /g, '.'), number: this.count + 1, dateText: dateText() };
  },

  // ---- capture ---------------------------------------------------------------------------------------

  /** shoot() → photo count after the shot (0 = failed); the shot itself is lastShot */
  shoot() {
    return this.capture() ? this.count : 0;
  },

  /** capture() → shot {id, url, thumb, w, h, time, day, hour, filter, frame, mean, std, subjects} | null */
  capture() {
    const R = G.renderer;
    if (!R || !R.three) return null;
    try {
      const subjects = this.subjectsInFrame({ max: 12 });
      R.render(0);
      const src = R.three.domElement;
      const sw = src.width;
      const sh = src.height;
      if (!(sw > 0 && sh > 0)) return null;
      const k = Math.min(1, 1600 / Math.max(sw, sh));
      const w = Math.max(1, Math.round(sw * k));
      const h = Math.max(1, Math.round(sh * k));
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      const g = cv.getContext('2d');
      if (!g) return null;
      g.drawImage(src, 0, 0, w, h);
      if (this.active) drawDecor(g, w, h, this._decorLook());
      const url = cv.toDataURL('image/jpeg', 0.9);
      // brightness statistics (blank-frame detection for tests / missions)
      const sm = document.createElement('canvas');
      sm.width = 18;
      sm.height = 39;
      const sg = sm.getContext('2d');
      let mean = 0;
      let std = 0;
      if (sg) {
        sg.drawImage(cv, 0, 0, 18, 39);
        const d = sg.getImageData(0, 0, 18, 39).data;
        let s1 = 0;
        let s2 = 0;
        const n = d.length / 4;
        for (let i = 0; i < d.length; i += 4) {
          const l = d[i] * 0.2126 + d[i + 1] * 0.7152 + d[i + 2] * 0.0722;
          s1 += l;
          s2 += l * l;
        }
        mean = s1 / n;
        std = Math.sqrt(Math.max(0, s2 / n - mean * mean));
      }
      const tw = 108;
      const th = Math.round((tw * h) / w);
      const tc = document.createElement('canvas');
      tc.width = tw;
      tc.height = th;
      const tg = tc.getContext('2d');
      if (tg) tg.drawImage(cv, 0, 0, tw, th);
      const thumb = tg ? tc.toDataURL('image/jpeg', 0.72) : url;
      this.count++;
      const shot = {
        id: this.count,
        url,
        thumb,
        w,
        h,
        time: Date.now(),
        day: G.time.day,
        hour: G.time.hour,
        filter: this.look.filter,
        frame: this.look.frame,
        mean: Math.round(mean * 10) / 10,
        std: Math.round(std * 10) / 10,
        subjects: subjects.map((s) => ({ type: s.type, kind: s.kind, name: s.name, coverage: s.coverage, id: s.entity ? s.entity.id : s.poi ? s.poi.id : null })),
      };
      this.gallery.push(shot);
      while (this.gallery.length > MAX_GALLERY) this.gallery.shift();
      this.lastShot = shot;
      this.savedThumbs.push(thumb);
      while (this.savedThumbs.length > 3) this.savedThumbs.shift();
      if (G.audio) G.audio.play('shutter', { volume: 0.9 });
      if (G.input && G.input.vibrate) G.input.vibrate(18);
      if (G.stats && G.stats.inc) G.stats.inc('photos', 1);
      if (S.ui) {
        S.ui.flash();
        S.ui.setThumb(shot);
        S.ui.showReview(shot);
      } else if (G.fx && G.fx.flash) G.fx.flash(0xffffff, 0.5);
      G.events.emit('photo:shot', { count: this.count, shot, subjects });
      return shot;
    } catch (err) {
      reportError(err, 'photo', 'shoot');
      return null;
    }
  },

  // ---- photo detection -------------------------------------------------------------------------------

  /**
   * subjectsInFrame({range=160, minCoverage=0.0004, types, pois=true, occlusion=true, max}) →
   * [{entity|null, poi|null, type, kind, name, dist (m), coverage (0..1 of the frame),
   *   screen {x, y} (0..1), centered (inside the middle third)}], largest first.
   */
  subjectsInFrame(opts) {
    const o = opts || {};
    const cam = G.camera;
    const R = G.renderer;
    const out = [];
    if (!cam || !R || !R.worldToScreen) return out;
    try {
      cam.updateMatrixWorld();
      const camPos = _v2.setFromMatrixPosition(cam.matrixWorld).clone();
      const W = R.width || 390;
      const H = R.height || 844;
      const tanH = Math.tan(((cam.fov || 60) * Math.PI) / 360);
      const range = o.range > 0 ? o.range : 160;
      const minCov = Number.isFinite(o.minCoverage) ? o.minCoverage : 0.0004;
      const types = o.types || null;
      // inside a room the photo only shows that room: subjects elsewhere (the street through a
      // wall, neighbouring POIs) are not "in the frame"
      const IN = G.interiors;
      let room = null;
      try {
        room = IN && typeof IN.at === 'function' ? IN.at(camPos) : null;
      } catch (_) {
        room = null;
      }
      const add = (entity, poi, type, kind, name, x, y, z, radius) => {
        if (types && types.indexOf(type) < 0) return;
        _v.set(x, y, z);
        R.worldToScreen(_v, _sc);
        if (_sc.z > 1) return;
        // the subject's centre must be inside the frame (a big disc only grazing the edge is not "in" it)
        if (_sc.x < 0 || _sc.x > W || _sc.y < 0 || _sc.y > H) return;
        const dist = camPos.distanceTo(_v);
        if (dist < 0.2) return;
        const rpx = (radius / (dist * tanH)) * (H / 2);
        const x0 = Math.max(0, _sc.x - rpx);
        const x1 = Math.min(W, _sc.x + rpx);
        const y0 = Math.max(0, _sc.y - rpx);
        const y1 = Math.min(H, _sc.y + rpx);
        if (x1 <= x0 || y1 <= y0) return;
        const cov = Math.min(1, ((x1 - x0) * (y1 - y0) * 0.785) / (W * H));
        if (cov < minCov) return;
        const sx = _sc.x / W;
        const sy = _sc.y / H;
        out.push({ entity, poi, type, kind, name, dist: Math.round(dist * 10) / 10, coverage: Math.round(cov * 10000) / 10000, screen: { x: sx, y: sy }, centered: Math.abs(sx - 0.5) < 0.1667 && Math.abs(sy - 0.5) < 0.1667, _r: radius, _p: new THREE.Vector3(x, y, z) });
      };
      if (G.entities && G.entities.query) {
        _ents.length = 0;
        G.entities.query(camPos, range, (e) => !!(e && SUBJECT_TYPES[e.type] && e.pos), _ents);
        for (const e of _ents) {
          if (e.type === 'player' && (this.look.hidePlayer && this.active)) continue;
          if (e.alive === false && e.type !== 'vehicle') continue;
          if (room && IN.at(e.pos) !== room) continue;
          const t = e.type;
          const person = t === 'npc' || t === 'player';
          const r = person ? 0.95 * (e.scale || 1) : t === 'vehicle' ? Math.max(1.4, (e.def && e.def.dims ? e.def.dims.length * 0.5 : e.radius || 2)) : Math.max(0.3, e.radius || 0.5);
          const cy = e.pos.y + (person ? 0.9 * (e.scale || 1) : t === 'animal' ? Math.min(1, r * 0.6) : t === 'vehicle' ? 0.2 : 0);
          const kind = t === 'vehicle' ? (e.def && e.def.id) || 'vehicle' : t === 'animal' ? e.kind || e.species || 'animal' : t === 'npc' ? e.preset || 'npc' : e.kind || t;
          const name = t === 'vehicle' ? (e.def && e.def.name) || '乗り物' : t === 'player' ? 'あなた' : e.name || e.jp || (t === 'npc' ? '通行人' : t === 'animal' ? '動物' : kind);
          add(e, null, t, kind, name, e.pos.x, cy, e.pos.z, r);
        }
        _ents.length = 0;
      }
      if (o.pois !== false && G.world && G.world.poisNear) {
        const list = G.world.poisNear(camPos.x, camPos.z, 900) || [];
        for (const poi of list) {
          if (room && room.poi !== poi && !(room.poi && poi.id !== undefined && room.poi.id === poi.id)) continue;
          const size = POI_SIZE[poi.type] || 8;
          if (Math.hypot(poi.x - camPos.x, poi.z - camPos.z) < size * 1.6) continue;
          const py = Number.isFinite(poi.y) ? poi.y : G.world.heightAt ? G.world.heightAt(poi.x, poi.z) : 0;
          add(null, poi, 'poi', poi.type, poi.name || poi.type, poi.x, py + size * 0.4, poi.z, size);
        }
      }
      out.sort((a, b) => b.coverage - a.coverage);
      // occlusion: a ray to the subject centre must not stop well before it
      if (o.occlusion !== false && G.physics && G.physics.raycast) {
        let n = 0;
        for (let i = 0; i < out.length && n < 24; i++) {
          const s = out[i];
          n++;
          _h.subVectors(s._p, camPos);
          const d = _h.length();
          _h.multiplyScalar(1 / d);
          castOpts.groups = G.physics.GROUPS ? G.physics.GROUPS.TERRAIN | G.physics.GROUPS.STATIC : 0;
          castOpts.excludeBody = null;
          const hit = G.physics.raycast(camPos, _h, Math.max(0, d - s._r * 0.9), castOpts);
          if (hit && (!s.entity || hit.entity !== s.entity)) s.occluded = true;
        }
        for (let i = out.length - 1; i >= 0; i--) if (out[i].occluded && !o.includeOccluded) out.splice(i, 1);
      }
      for (const s of out) {
        delete s._r;
        delete s._p;
      }
      if (o.max > 0 && out.length > o.max) out.length = o.max;
    } catch (err) {
      reportError(err, 'photo', 'subjects');
    }
    return out;
  },

  // ---- cinematic auto camera (driving) ---------------------------------------------------------------

  /** autoCinema → the cinematic driving camera is on */
  get autoCinema() {
    return director.enabled;
  },
  setAutoCinema(on) {
    director.enable(on);
    return director.enabled;
  },

  // ---- lifecycle ----------------------------------------------------------------------------------------

  init() {
    ui.registerPhoneApp({ id: 'camera', name: 'カメラ', icon: 'camera', order: 50, onOpen: () => this.enter() });
    G.save.register('photo', {
      save: () => ({ v: 1, count: this.count | 0, thumbs: this.savedThumbs.slice(-3), autoCinema: director.enabled }),
      load: (d) => {
        if (!d || typeof d !== 'object') return;
        this.count = Number.isFinite(d.count) && d.count >= 0 ? Math.min(1e7, d.count | 0) : 0;
        this.savedThumbs = Array.isArray(d.thumbs) ? d.thumbs.filter((t) => typeof t === 'string' && t.indexOf('data:image/jpeg;base64,') === 0 && t.length < 60000).slice(-3) : [];
        if (d.autoCinema === true) director.enable(true);
      },
    });
    G.events.on('tap:world', (hit) => {
      if (!this.active || !hit || !hit.screen) return;
      if (hit.origin && hit.dir && Number.isFinite(hit.distance) && hit.distance < 1e6) {
        G.camera.getWorldDirection(_h);
        const d = Math.max(0.3, hit.distance * Math.max(0.2, _h.dot(hit.dir)));
        this.setLook({ focus: d, af: false });
        if (S.ui) S.ui.focusMark(hit.screen.x, hit.screen.y);
      } else this.focusAt(hit.screen.x, hit.screen.y);
    });
    // 「フォトモード」 row in the pause menu (G.menus.addPauseRow; the menu closes first)
    if (G.menus && typeof G.menus.addPauseRow === 'function') {
      G.menus.addPauseRow({
        id: 'photo',
        icon: 'camera',
        label: 'フォトモード',
        sub: '時間を止めて撮影する',
        order: 22,
        when: () => !this.active,
        action: () => this.enter(),
      });
    }
    G.events.on('debug:resetState', () => {
      if (this.active) this.exit();
      replay.stop();
      director.enable(false);
    });
    G.events.on('game:new', () => {
      this.count = 0;
      this.savedThumbs = [];
      this.gallery.length = 0;
      this.lastShot = null;
    });
    G.events.on('player:died', () => {
      if (this.active) this.exit();
    });
    replay.init();
    director.init();
    if (G.debug && G.debug.register) G.debug.register('photoStats', () => this.stats());
  },

  update(dt) {
    const rdt = Math.min(0.1, G.time.realDt || dt || 0);
    if (!this.active) {
      replay.update(dt, rdt);
      director.update(dt, rdt);
      return;
    }
    const input = G.input;
    if (input.btn('pause').pressed || input.btn('phone').pressed) {
      if (S.ui && S.ui._over) S.ui.closeOverlay();
      else this.exit();
      return;
    }
    if (input.btn('interact').pressed) this.shoot();
    const p = G.player;
    if (p && p.alive === false) {
      this.exit();
      return;
    }
    const rig = G.cameraRig;
    const f = rig.free;
    const L = this.look;
    // telephoto: slower look
    if (L.fov < 55 && input.look) {
      const k = Math.max(0.25, L.fov / 60);
      input.look.dx *= k;
      input.look.dy *= k;
    }
    f.fov = L.fov;
    f.roll = (L.roll * Math.PI) / 180;
    if (!L.selfie) {
      if (this._vert) f.pos.y += this._vert * 4 * (input.btn('sprint').down ? 3 : 1) * rdt;
      // leash around the player
      _v.subVectors(f.pos, S.anchor);
      const d = _v.length();
      if (d > LEASH) f.pos.copy(S.anchor).addScaledVector(_v, LEASH / d);
    }
    // throttled time-of-day override
    if (L.hour !== null && L.hour !== S.hourApplied) {
      S.hourT -= rdt;
      if (S.hourT <= 0) {
        S.hourT = 0.2;
        if (G.sky && G.sky.setHour) G.sky.setHour(L.hour);
        else G.time.setHour(L.hour);
        S.hourApplied = L.hour;
      }
    } else if (L.hour === null && S.hourApplied !== null) {
      if (G.sky && G.sky.setHour) G.sky.setHour(S.hour);
      else G.time.setHour(S.hour);
      S.hourApplied = null;
    }
    // continuous AF on the screen centre (5 Hz)
    if (L.af && L.dof > 0.01) {
      S.afT -= rdt;
      if (S.afT <= 0 && G.camera && G.physics && G.physics.raycast) {
        S.afT = 0.2;
        G.camera.updateMatrixWorld();
        _v.setFromMatrixPosition(G.camera.matrixWorld);
        G.camera.getWorldDirection(_v2);
        L.focus = this._depthAlong(_v, _v2);
        dof.focus = L.focus;
      }
    }
    // an interaction menu must never open over photo mode
    if (ui.panelOpen) ui.closePanel();
    if (S.ui) S.ui.update(rdt);
  },

  lateUpdate(dt) {
    const rdt = Math.min(0.1, G.time.realDt || dt || 0);
    if (!this.active) {
      replay.lateUpdate(dt, rdt);
      director.lateUpdate(dt, rdt);
      return;
    }
    const p = G.player;
    const ch = p && p.character;
    const L = this.look;
    try {
      if (L.selfie && ch) this._selfieCam(ch, rdt);
      if (ch && ch.setParams) {
        if (L.lookCam && !L.hidePlayer) ch.setParams({ lookAt: G.camera });
        if (G.time.paused || L.lookCam || S.posed) ch.update(G.time.paused ? rdt : rdt * 0.5);
      }
    } catch (err) {
      reportError(err, 'photo', 'lateUpdate');
    }
  },

  /** selfie: the camera orbits the head at arm's length; drag = orbit, stick = distance / orbit */
  _selfieCam(ch, rdt) {
    const rig = G.cameraRig;
    const f = rig.free;
    const sf = S.selfie;
    const head = ch.bone ? ch.bone('head') : null;
    if (!head) return;
    head.getWorldPosition(_h);
    _h.y += 0.04;
    sf.yaw = wrap(sf.yaw + wrap(f.yaw - S.fy) + sf.sx * 1.6 * rdt);
    sf.el = Math.max(-0.5, Math.min(1.0, sf.el + (f.pitch - S.fp)));
    sf.dist = Math.max(0.65, Math.min(3.5, sf.dist - sf.sy * 1.4 * rdt));
    const ce = Math.cos(sf.el);
    _v.set(Math.sin(sf.yaw) * ce, Math.sin(sf.el), Math.cos(sf.yaw) * ce);
    f.pos.copy(_h).addScaledVector(_v, sf.dist);
    f.yaw = wrap(sf.yaw + Math.PI);
    f.pitch = sf.el;
    S.fy = f.yaw;
    S.fp = f.pitch;
    const cam = G.camera;
    cam.position.copy(f.pos);
    _e.set(-f.pitch, f.yaw + Math.PI, f.roll || 0, 'YXZ');
    cam.quaternion.setFromEuler(_e);
    if (Math.abs(cam.fov - f.fov) > 0.01) {
      cam.fov = f.fov;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
    // right hand holds the phone (reaches towards the camera)
    if (ch.setIK && sf.dist < 1.6) {
      _v2.copy(f.pos).addScaledVector(_v, -0.12);
      _v2.y -= 0.1;
      ch.setIK('handR', _v2, 0.9);
    } else if (ch.setIK) ch.setIK('handR', null, 0);
  },

  stats() {
    const f = G.cameraRig ? G.cameraRig.free : null;
    return {
      active: this.active,
      count: this.count,
      gallery: this.gallery.length,
      look: Object.assign({}, this.look, { stickers: this.look.stickers.length }),
      camMode: G.cameraRig ? G.cameraRig.mode : null,
      camPos: f ? [f.pos.x, f.pos.y, f.pos.z] : null,
      dof: { active: dof.active, amount: dof.amount, focus: dof.focus, frames: dof.frames },
      paused: G.time.paused,
      scale: G.time.scale,
      replay: replay.stats(),
      director: director.stats(),
    };
  },
});

export default photo;
