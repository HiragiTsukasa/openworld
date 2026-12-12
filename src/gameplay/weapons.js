// MUGEN CITY — weapon definitions + the weapon handling system (G.weapons, ARCHITECTURE §11).
//
// `WEAPON_DEFS` holds tuned stats for every weapon id; `G.weapons` turns the player's trigger
// (`G.weapons.use(player)`, called by the player module because `handlesInput === false`) into
// melee swings, shots, projectiles, jets and gravity-gun grabs through `G.combat`, manages
// magazines / reloads / spin-up / charge / cook timers, attaches procedural weapon models to the
// hand bone (two-hand poses through character IK), owns the weapon wheel, the sniper scope
// overlay and world pickups (`cmb_pickups.js`). Helpers: `cmb_models.js` (models),
// `cmb_projectiles.js` (rockets, grenades, molotovs, sticky bombs), `cmb_special.js` (gravity gun,
// flame / water / foam jets), `cmb_pickups.js`.
//
// Weapon def fields (read by player / HUD / touch / NPCs — keep them stable):
//   id, name (JP), type 'melee'|'gun'|'launcher'|'thrown'|'spray'|'special', cls, damage, range (m),
//   rate (uses/s), auto, spread (rad, base half-cone), bloom (rad added per shot), pellets, ammo
//   (rounds given with the weapon), mag (magazine; 0 = belt / none), maxAmmo (reserve cap),
//   reloadTime (s), falloff {start, end, min}, headshot (×), impulse (N·s), knockdown (0..1),
//   penetrate (soft bodies), noise (stimulus radius m), price (¥), ammoPrice (¥ per `ammo`
//   pack), icon, sound, anim, aim 'aim1h'|'aim2h', two, heavy, tracer (every nth shot), casing,
//   zoomFov, autoAimCone (rad), projectile, explosive {radius, damage, force}, fuse (s), fire,
//   stun (s), paint, water, extinguish, arc (melee, rad), spinUp (s), speed (projectile m/s)

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { createWeaponModel, WEAPON_MODEL_IDS } from './cmb_models.js';
import { projectiles } from './cmb_projectiles.js';
import { gravity, jets } from './cmb_special.js';
import { pickups } from './cmb_pickups.js';

function w(id, name, type, o) {
  return Object.assign(
    {
      id, name, type, cls: type, damage: 10, range: 2, rate: 2, auto: false, spread: 0, bloom: 0, pellets: 1, ammo: 0, mag: 0, maxAmmo: 0, reloadTime: 0,
      falloff: null, headshot: 2.5, impulse: 60, knockdown: 0, penetrate: 0, noise: 0, price: 0, ammoPrice: 0, icon: 'w_' + id, sound: 'punch', anim: 'punch',
      aim: 'aim1h', two: false, heavy: false, tracer: 0, casing: false, zoomFov: 0, autoAimCone: 0.35, projectile: null, explosive: null, fuse: 0, fire: false,
      stun: 0, paint: false, water: false, extinguish: false, arc: 1.7, spinUp: 0, speed: 0,
    },
    o
  );
}

export const WEAPON_DEFS = {
  fist: w('fist', '素手', 'melee', { damage: 12, range: 1.7, rate: 2.6, arc: 1.6, impulse: 180, knockdown: 0.08, icon: 'w_fist', sound: 'punch', anim: 'punch', noise: 10 }),
  bat: w('bat', '金属バット', 'melee', { damage: 30, range: 2.2, rate: 1.6, arc: 2.0, impulse: 520, knockdown: 0.45, price: 2500, sound: 'hit_wood', anim: 'throw', noise: 14 }),
  knife: w('knife', 'ナイフ', 'melee', { damage: 36, range: 1.6, rate: 2.6, arc: 1.2, impulse: 120, knockdown: 0.05, price: 3500, sound: 'whoosh', anim: 'punch', noise: 6 }),
  katana: w('katana', '日本刀', 'melee', { damage: 68, range: 2.4, rate: 1.5, arc: 2.3, impulse: 420, knockdown: 0.6, price: 28000, sound: 'whoosh', anim: 'throw', two: true, noise: 10 }),
  pistol: w('pistol', 'ハンドガン', 'gun', { cls: 'pistol', damage: 24, range: 90, rate: 4.5, spread: 0.008, bloom: 0.01, mag: 12, ammo: 48, maxAmmo: 240, reloadTime: 1.3, falloff: { start: 35, end: 80, min: 0.5 }, headshot: 2.5, impulse: 60, noise: 70, price: 8000, ammoPrice: 600, sound: 'gun_pistol', anim: 'shoot', casing: true, autoAimCone: 0.35 }),
  smg: w('smg', 'サブマシンガン', 'gun', { cls: 'smg', damage: 15, range: 70, rate: 12, auto: true, spread: 0.016, bloom: 0.005, mag: 30, ammo: 120, maxAmmo: 480, reloadTime: 1.8, falloff: { start: 25, end: 60, min: 0.45 }, headshot: 2, impulse: 40, noise: 85, price: 18000, ammoPrice: 900, sound: 'gun_smg', anim: 'shoot', aim: 'aim2h', two: true, tracer: 3, casing: true, autoAimCone: 0.4 }),
  shotgun: w('shotgun', 'ショットガン', 'gun', { cls: 'shotgun', damage: 10, range: 32, rate: 1.2, spread: 0.045, pellets: 9, mag: 6, ammo: 24, maxAmmo: 96, reloadTime: 2.4, falloff: { start: 8, end: 28, min: 0.25 }, headshot: 1.5, impulse: 110, knockdown: 0.35, noise: 110, price: 22000, ammoPrice: 1200, sound: 'gun_shotgun', anim: 'shoot', aim: 'aim2h', two: true, casing: true, autoAimCone: 0.45 }),
  rifle: w('rifle', 'アサルトライフル', 'gun', { cls: 'rifle', damage: 28, range: 160, rate: 9, auto: true, spread: 0.007, bloom: 0.004, mag: 30, ammo: 120, maxAmmo: 540, reloadTime: 2.2, falloff: { start: 60, end: 140, min: 0.55 }, headshot: 2.2, impulse: 70, noise: 120, price: 45000, ammoPrice: 1500, sound: 'gun_rifle', anim: 'shoot', aim: 'aim2h', two: true, tracer: 2, casing: true, autoAimCone: 0.32 }),
  sniper: w('sniper', 'スナイパーライフル', 'gun', { cls: 'sniper', damage: 140, range: 450, rate: 0.8, spread: 0.0008, bloom: 0.02, mag: 5, ammo: 20, maxAmmo: 60, reloadTime: 3.0, headshot: 3, impulse: 400, knockdown: 1, penetrate: 1, noise: 240, price: 90000, ammoPrice: 2500, sound: 'gun_sniper', anim: 'shoot', aim: 'aim2h', two: true, casing: true, zoomFov: 26, autoAimCone: 0.12 }),
  minigun: w('minigun', 'ミニガン', 'gun', { cls: 'heavy', damage: 20, range: 120, rate: 30, auto: true, spread: 0.024, bloom: 0.002, mag: 0, ammo: 400, maxAmmo: 1500, falloff: { start: 50, end: 110, min: 0.5 }, headshot: 1.5, impulse: 60, knockdown: 0.03, noise: 160, price: 250000, ammoPrice: 6000, sound: 'gun_minigun', anim: 'shoot', aim: 'aim2h', two: true, heavy: true, tracer: 2, casing: true, spinUp: 0.7, autoAimCone: 0.45 }),
  rpg: w('rpg', 'ロケットランチャー', 'launcher', { cls: 'launcher', damage: 500, range: 220, rate: 0.6, mag: 1, ammo: 4, maxAmmo: 12, reloadTime: 2.8, explosive: { radius: 7.5, damage: 240, force: 10000 }, projectile: 'rocket', speed: 55, fire: true, noise: 300, price: 120000, ammoPrice: 15000, sound: 'rocket', anim: 'shoot', aim: 'aim2h', two: true, heavy: true, autoAimCone: 0.3 }),
  grenade: w('grenade', '手榴弾', 'thrown', { cls: 'thrown', damage: 170, range: 28, rate: 1.0, ammo: 5, maxAmmo: 20, explosive: { radius: 7, damage: 170, force: 8000 }, projectile: 'grenade', speed: 15, fuse: 3.6, noise: 220, price: 1500, ammoPrice: 1500, sound: 'whoosh', anim: 'throw' }),
  molotov: w('molotov', '火炎瓶', 'thrown', { cls: 'thrown', damage: 30, range: 24, rate: 1.0, ammo: 5, maxAmmo: 20, projectile: 'molotov', speed: 14, fire: true, noise: 40, price: 800, ammoPrice: 800, sound: 'whoosh', anim: 'throw' }),
  sticky_bomb: w('sticky_bomb', '粘着爆弾', 'thrown', { cls: 'thrown', damage: 180, range: 24, rate: 1.0, ammo: 3, maxAmmo: 10, explosive: { radius: 6.5, damage: 180, force: 9000 }, projectile: 'sticky', speed: 14, fuse: 4.5, noise: 220, price: 3000, ammoPrice: 3000, sound: 'whoosh', anim: 'throw', icon: 'w_grenade' }),
  flamethrower: w('flamethrower', '火炎放射器', 'spray', { cls: 'spray', damage: 6, range: 9, rate: 12, auto: true, ammo: 300, maxAmmo: 900, fire: true, noise: 60, price: 70000, ammoPrice: 5000, sound: 'flame', anim: 'shoot', aim: 'aim2h', two: true, heavy: true, autoAimCone: 0.5 }),
  taser: w('taser', 'テーザー銃', 'gun', { cls: 'pistol', damage: 5, range: 10, rate: 0.9, mag: 1, ammo: 10, maxAmmo: 40, reloadTime: 1.6, stun: 3.2, impulse: 20, noise: 15, price: 12000, ammoPrice: 1000, sound: 'taser', anim: 'shoot', autoAimCone: 0.4 }),
  gravity_gun: w('gravity_gun', 'グラビティガン', 'special', { cls: 'special', damage: 0, range: 24, rate: 2, noise: 10, price: 0, sound: 'whoosh', anim: 'shoot', aim: 'aim2h', two: true, autoAimCone: 0.3 }),
  paint_gun: w('paint_gun', 'ペイントガン', 'gun', { cls: 'pistol', damage: 1, range: 45, rate: 7, auto: true, spread: 0.014, mag: 40, ammo: 200, maxAmmo: 800, reloadTime: 1.5, paint: true, impulse: 15, noise: 25, price: 9000, ammoPrice: 500, sound: 'whoosh', anim: 'shoot', aim: 'aim2h', two: true, autoAimCone: 0.4 }),
  water_gun: w('water_gun', 'ウォーターガン', 'spray', { cls: 'spray', damage: 0, range: 12, rate: 12, auto: true, ammo: 400, maxAmmo: 1200, water: true, extinguish: true, impulse: 25, noise: 10, price: 3000, ammoPrice: 0, sound: 'spray', anim: 'shoot', aim: 'aim2h', two: true, autoAimCone: 0.5 }),
  fire_extinguisher: w('fire_extinguisher', '消火器', 'spray', { cls: 'spray', damage: 0, range: 7, rate: 12, auto: true, ammo: 240, maxAmmo: 480, extinguish: true, impulse: 10, noise: 12, price: 4000, ammoPrice: 1500, sound: 'spray', anim: 'shoot', aim: 'aim2h', two: true, autoAimCone: 0.5 }),
};
// short HUD names (weapon chip, touch wheel; at most 5 characters): full names stay in shops / menus
const SHORT = {
  bat: 'バット', smg: 'SMG', shotgun: 'ショットガン', rifle: 'ライフル', sniper: 'スナイパー', rpg: 'ロケラン', sticky_bomb: '粘着爆弾',
  flamethrower: '火炎放射', taser: 'テーザー', gravity_gun: 'グラビティ', paint_gun: 'ペイント', water_gun: '水鉄砲',
};
for (const k in WEAPON_DEFS) WEAPON_DEFS[k].shortName = SHORT[k] || WEAPON_DEFS[k].name;
export const WEAPON_IDS = Object.keys(WEAPON_DEFS);

/* ------------------------------------------- state ------------------------------------------- */

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);
const fireOpts = { spread: 0, fxOrigin: null, bloom: 0, charge: 0 };
const meleeOpts = { range: 0, arc: 0, damage: 0, impulse: 0, weapon: '', knockdown: 0, charged: 0, finisher: false };
const EMPTY_PRESS_GAP = 0.35;

const S = {
  cooldown: 0,
  bloom: 0,
  reloading: false,
  reloadT: 0,
  reloadId: '',
  spin: 0,
  charge: 0, // fist charge (s held after the jab)
  charging: false,
  cook: -1, // thrown weapon cook time (<0 idle)
  throwAt: -1, // pending throw release timer
  throwDef: null,
  swing: null, // pending melee hit {t, def, attacker, charged}
  swingTrail: null,
  swingTrailT: 0,
  lastFire: 0,
  emptyAt: -1000,
  combo: 0,
  comboT: 0,
  attackWas: false,
  // visuals
  model: null,
  modelId: '',
  modelOwner: null,
  shownId: '',
  ikOn: false,
  ikTarget: new THREE.Vector3(),
  flashT: 0,
  spinAngle: 0,
  sway: { x: 0, y: 0 },
  scope: null,
  scopeOn: false,
  scopeDist: 0,
  scopeT: 0,
  glowT: 0,
  hidden: false,
  wheel: null,
};
/** NPC weapon models: entity → {model, id, aiming} */
const attached = new Map();

function canUseInput(p) {
  return !!p && p.state === 'foot' && p.controlEnabled !== false && !p.carrying && !p.entering && G.input && G.input.context === 'foot';
}
function defOf(id) {
  return WEAPON_DEFS[id] || WEAPON_DEFS.fist;
}
function currentDef() {
  const inv = G.inventory;
  return defOf(inv && inv.current ? inv.current : 'fist');
}
function playerAim(p, origin, dir) {
  if (typeof p.getAim === 'function') {
    p.getAim(origin, dir);
    return;
  }
  const yaw = p.yaw || 0;
  origin.set(p.pos.x, p.pos.y + 1.45 * (p.scale || 1), p.pos.z);
  if (p.aiming && G.cameraRig) G.cameraRig.getForward(dir);
  else dir.set(Math.sin(yaw), 0, Math.cos(yaw));
}
function muzzleWorld(out) {
  const m = S.model;
  if (m && m.muzzle && m.group.parent) {
    m.muzzle.getWorldPosition(out);
    return out;
  }
  return null;
}
/**
 * launchOrigin(p, out) — where a shot leaves the weapon: the muzzle while the weapon is up, the
 * shoulder line while it still hangs at rest (the first hip shot would otherwise start at the
 * player's feet: a rocket fired from there hits the ground two steps ahead). Call after playerAim.
 */
function launchOrigin(p, out) {
  const mz = muzzleWorld(out);
  if (mz && mz.y > p.pos.y + 0.85 * (p.scale || 1)) return mz;
  out.copy(_origin).addScaledVector(_dir, 0.55);
  out.y -= 0.12;
  return out;
}
function playSound(name, pos, volume, pitch) {
  if (G.audio && G.audio.play) G.audio.play(name, { pos, volume: volume === undefined ? 1 : volume, pitch: pitch === undefined ? 1 : pitch });
}

/* ------------------------------------------ system ------------------------------------------- */

export const weapons = registerSystem({
  name: 'weapons',
  order: 76.5,

  /** weapon definitions by id / id list */
  defs: WEAPON_DEFS,
  ids: WEAPON_IDS,
  /** the player module reads the attack button and calls `use()` (ARCHITECTURE player notes) */
  handlesInput: false,
  /** sub systems (diagnostics / direct access) */
  projectiles,
  gravity,
  jets,
  pickups,

  /** get(id) → weapon definition or null */
  get(id) {
    return WEAPON_DEFS[id] || null;
  },

  /** current → def of the equipped weapon */
  get current() {
    return currentDef();
  },
  /** state read-outs for the HUD / tests */
  get reloading() {
    return S.reloading;
  },
  get reloadProgress() {
    const def = defOf(S.reloadId);
    return S.reloading && def.reloadTime > 0 ? 1 - S.reloadT / def.reloadTime : 0;
  },
  get spin() {
    return S.spin;
  },
  get cooking() {
    return S.cook >= 0 ? S.cook : 0;
  },
  get charge() {
    return S.charging ? S.charge : 0;
  },
  get bloom() {
    return S.bloom;
  },
  get holding() {
    return gravity.held;
  },
  get model() {
    return S.model;
  },
  get activeWheel() {
    return S.wheel;
  },
  get aimFov() {
    const def = currentDef();
    return def.zoomFov > 0 ? def.zoomFov : 0;
  },

  /**
   * use(shooter = G.player) → true when the shooter's current weapon was used this call. For the
   * player this handles magazines (auto reload when empty), spin-up, cook / charge starts and
   * cooldowns; shots go along `player.getAim`. NPCs (any entity with `pos`, `yaw`, optional
   * `weapon`, `aimTarget`) fire at their `aimTarget` (or straight ahead).
   * @param {object} [shooter]
   * @returns {boolean}
   */
  use(shooter) {
    const p = shooter || G.player;
    if (!p || !p.pos || !G.combat) return false;
    const isPlayer = p === G.player;
    const inv = isPlayer ? G.inventory : null;
    const id = isPlayer ? (inv && inv.current) || 'fist' : p.weapon || 'fist';
    const def = defOf(id);
    try {
      if (isPlayer) return usePlayer(p, def, inv);
      return useNpc(p, def);
    } catch (err) {
      reportError(err, 'weapons', 'use');
      return false;
    }
  },

  /**
   * reload(id = current) → true when a reload started (magazine not full, reserve available).
   * Equipped sticky bombs: detonates the planted ones instead.
   */
  reload(id) {
    const inv = G.inventory;
    if (!inv) return false;
    const wid = id || inv.current;
    const def = defOf(wid);
    if (def.projectile === 'sticky') return projectiles.detonate(G.player) > 0;
    if (!(def.mag > 0) || S.reloading) return false;
    if (typeof inv.needsReload === 'function' && !inv.needsReload(wid)) return false;
    if (typeof inv.reserve === 'function' && inv.reserve(wid) <= 0) return false;
    S.reloading = true;
    S.reloadId = wid;
    S.reloadT = def.reloadTime > 0 ? def.reloadTime : 1.5;
    S.cook = -1;
    const p = G.player;
    if (p && p.character && p.character.playOneShot) p.character.playOneShot('reload', { duration: S.reloadT * 0.9 });
    playSound('reload', p ? p.pos : null, 0.8);
    G.events.emit('weapon:reload', reloadEvent(wid, true));
    return true;
  },

  /** cancelReload() */
  cancelReload() {
    if (!S.reloading) return;
    S.reloading = false;
    G.events.emit('weapon:reload', reloadEvent(S.reloadId, false));
  },

  /**
   * openWheel() → wheel handle | null — radial weapon picker from the inventory (slow motion while
   * open, ammo badges, empty weapons dimmed).
   */
  openWheel() {
    const ui = G.ui;
    const inv = G.inventory;
    if (!ui || typeof ui.wheel !== 'function' || !inv) return null;
    if (ui.panelOpen || S.wheel) return null;
    const items = [];
    for (let i = 0; i < inv.weapons.length && items.length < 12; i++) {
      const id = inv.weapons[i];
      const def = defOf(id);
      const ammo = inv.ammo(id);
      const clip = typeof inv.clip === 'function' ? inv.clip(id) : null;
      items.push({
        id,
        label: def.name,
        icon: def.icon,
        badge: Number.isFinite(ammo) ? (Number.isFinite(clip) && clip !== null ? clip + '/' + Math.max(0, ammo - clip) : String(ammo)) : '',
        sub: def.type === 'melee' ? '近接' : def.type === 'thrown' ? '投擲' : def.type === 'spray' ? '噴射' : '',
        disabled: Number.isFinite(ammo) && ammo <= 0 && id !== 'fist',
      });
    }
    if (items.length < 2) {
      if (ui.notify) ui.notify('他の武器を持っていない', { icon: 'weapon', type: 'info', duration: 1.5 });
      return null;
    }
    const handle = ui.wheel({
      title: '武器',
      items,
      current: inv.current,
      slowmo: true,
      onSelect: (id) => {
        S.wheel = null;
        inv.equip(id);
      },
      onCancel: () => {
        S.wheel = null;
      },
    });
    S.wheel = handle || null;
    return handle;
  },

  /**
   * attachTo(entity, weaponId, {aiming, autoPose=true}) → handle {model, setAiming(b), dispose()} —
   * gives an NPC (anything with `.character`) a weapon model in its right hand. While `aiming`
   * (handle.aiming or entity.aiming) the barrel follows `entity.aimTarget` (else the entity's yaw),
   * two-handed weapons get the left-hand IK and, unless `autoPose: false`, the character's
   * 'aim1h' / 'aim2h' upper layer with aimPitch / aimYaw toward the target. `attachTo(entity, null)`
   * removes it.
   */
  attachTo(entity, weaponId, opts) {
    if (!entity || !entity.character) return null;
    const prev = attached.get(entity);
    if (prev) {
      if (prev.id === weaponId) {
        if (opts && opts.aiming !== undefined) prev.setAiming(!!opts.aiming);
        return prev;
      }
      prev.dispose();
    }
    if (!weaponId || weaponId === 'fist') return null;
    const model = createWeaponModel(weaponId);
    if (!model) return null;
    const def = defOf(weaponId);
    const rec = {
      model,
      id: weaponId,
      def,
      entity,
      aiming: !!(opts && opts.aiming),
      autoPose: !(opts && opts.autoPose === false),
      upper: null,
      setAiming(b) {
        rec.aiming = !!b;
      },
      dispose() {
        try {
          if (entity.character && entity.character.setIK) entity.character.setIK('handL', null);
          if (rec.upper && entity.character && entity.character.setUpper) entity.character.setUpper(null);
        } catch (_) {
          /* skeleton gone */
        }
        model.dispose();
        attached.delete(entity);
      },
    };
    try {
      entity.character.attach(model.group, 'handR');
    } catch (err) {
      reportError(err, 'weapons', 'attachTo');
      return null;
    }
    attached.set(entity, rec);
    return rec;
  },

  /** detachFrom(entity) */
  detachFrom(entity) {
    const rec = attached.get(entity);
    if (rec) rec.dispose();
  },

  /** attachedTo(entity) → handle | null */
  attachedTo(entity) {
    return attached.get(entity) || null;
  },

  /**
   * spawnPickup(kind, pos, opts) → pickup entity. kinds `money {amount}`, `ammo {weapon, amount}`,
   * `weapon {weapon, ammo}`, `health {amount}`, `armor {amount}`, `item {item, count}`. opts:
   * `persistent`, `life` (s), `autoCollect`, `velocity`. `pos.y` NaN → ground.
   */
  spawnPickup(kind, pos, opts) {
    return pickups.spawn(kind, pos, opts);
  },

  /** dropWeapon(entity, weaponId, ammo) → pickup — a weapon falling from a hand */
  dropWeapon(entity, weaponId, ammo) {
    if (!entity || !entity.pos || !weaponId || weaponId === 'fist') return null;
    return pickups.spawn('weapon', { x: entity.pos.x, y: entity.pos.y + 0.6, z: entity.pos.z }, { weapon: weaponId, ammo: ammo, velocity: { x: (Math.random() - 0.5) * 2, y: 2.5, z: (Math.random() - 0.5) * 2 }, life: 150 });
  },

  /**
   * showcaseGroup(ids?, {spacing, perRow, rotY}) → THREE.Group with every weapon model laid out in rows (for
   * `G.debug.showcase`); `group.userData.dispose()` cleans it up.
   */
  showcaseGroup(ids, opts) {
    const list = ids && ids.length ? ids : WEAPON_MODEL_IDS;
    const spacing = (opts && opts.spacing) || 0.5;
    const group = new THREE.Group();
    const models = [];
    const perRow = (opts && opts.perRow) || 5;
    const rotY = opts && typeof opts.rotY === 'number' ? opts.rotY : Math.PI / 2 + 0.25;
    for (let i = 0; i < list.length; i++) {
      const m = createWeaponModel(list[i]);
      if (!m) continue;
      const row = Math.floor(i / perRow);
      const col = i % perRow;
      m.group.position.set((col - (perRow - 1) / 2) * spacing * 2.2, 0.9 - row * spacing * 1.6, 0);
      m.group.rotation.set(0, rotY, 0.3);
      group.add(m.group);
      models.push(m);
    }
    group.userData.dispose = () => {
      for (const m of models) m.dispose();
    };
    return group;
  },

  /** stats() */
  stats() {
    return { attached: attached.size, projectiles: projectiles.count, pickups: pickups.count, holding: !!gravity.held, reloading: S.reloading, spin: S.spin, bloom: S.bloom, modelId: S.modelId };
  },

  /** clear() — drops held objects, projectiles, pickups and pending actions (tests) */
  clear() {
    gravity.drop(true);
    projectiles.clear();
    pickups.clear();
    jets.stop();
    S.cook = -1;
    S.throwAt = -1;
    S.swing = null;
    S.charging = false;
    S.charge = 0;
    S.spin = 0;
    S.bloom = 0;
    this.cancelReload();
    if (S.wheel && S.wheel.close) {
      try {
        S.wheel.close();
      } catch (_) {
        /* closed */
      }
    }
    S.wheel = null;
  },

  init() {
    G.events.on('weapon:change', () => {
      this.cancelReload();
      S.cook = -1;
      S.charging = false;
      S.spin = 0;
      S.bloom = 0;
      gravity.drop(false);
      jets.stop();
    });
    G.events.on('player:died', () => {
      gravity.drop(true);
      jets.stop();
      S.cook = -1;
      S.throwAt = -1;
    });
    G.events.on('player:state', (e) => {
      if (e && e.state !== 'foot') {
        gravity.drop(false);
        jets.stop();
        if (S.cook >= 0 && S.throwDef) releaseThrow(G.player, S.throwDef, true);
      }
    });
    G.events.on('game:new', () => this.clear());
    G.events.on('death', (e) => {
      const rec = e && e.entity ? attached.get(e.entity) : null;
      if (rec) {
        // dead NPCs drop their weapon (pickups.js may also drop ammo / cash)
        const ent = e.entity;
        rec.dispose();
        if (Math.random() < 0.75) this.dropWeapon(ent, rec.id, Math.round(defOf(rec.id).ammo * (0.2 + Math.random() * 0.4)));
      }
    });
    G.events.on('npc:despawn', (e) => {
      const rec = e && e.npc ? attached.get(e.npc) : null;
      if (rec) rec.dispose();
    });
    projectiles.init();
    gravity.init();
    jets.init();
    pickups.init();
    if (G.debug && G.debug.register) {
      G.debug.register('weaponStats', () => this.stats());
    }
  },

  start() {
    if (G.ui) G.ui.autoWeaponWheel = false;
    refreshModel();
  },

  fixedUpdate(dt) {
    const p = G.player;
    if (S.cooldown > 0) S.cooldown -= dt;
    if (S.bloom > 0) S.bloom = Math.max(0, S.bloom - dt * 0.09);
    if (S.comboT > 0) {
      S.comboT -= dt;
      if (S.comboT <= 0) S.combo = 0;
    }
    // reload timer
    if (S.reloading) {
      S.reloadT -= dt;
      if (S.reloadT <= 0) {
        S.reloading = false;
        const inv = G.inventory;
        if (inv && typeof inv.fillMag === 'function') inv.fillMag(S.reloadId);
        G.events.emit('weapon:reload', reloadEvent(S.reloadId, false));
      }
    }
    // pending melee hit
    if (S.swing) {
      S.swing.t -= dt;
      if (S.swing.t <= 0) {
        const sw = S.swing;
        S.swing = null;
        landSwing(sw);
      }
    }
    if (S.swingTrail) {
      S.swingTrailT -= dt;
      if (S.swingTrailT <= 0) {
        try {
          S.swingTrail.stop();
        } catch (_) {
          /* gone */
        }
        S.swingTrail = null;
      }
    }
    // pending throw release (hand reaches the release point)
    if (S.throwAt >= 0) {
      S.throwAt -= dt;
      if (S.throwAt <= 0) {
        S.throwAt = -1;
        launchThrown(p, S.throwDef, S.cook);
        S.cook = -1;
        S.throwDef = null;
      }
    }
    projectiles.fixedUpdate(dt);
    gravity.fixedUpdate(dt);
    jets.fixedUpdate(dt);
    pickups.fixedUpdate(dt);
    if (!p) return;
    const def = currentDef();
    const input = G.input;
    const can = canUseInput(p);
    const attack = can && input ? input.btn('attack') : null;
    const down = !!(attack && attack.down);
    // minigun spin
    if (def.spinUp > 0) {
      if (down && can && !S.reloading) S.spin = Math.min(1, S.spin + dt / def.spinUp);
      else S.spin = Math.max(0, S.spin - dt / (def.spinUp * 1.6));
    } else S.spin = 0;
    // fist charge: keep holding after the jab → heavy punch on release
    if (S.charging) {
      if (def.type !== 'melee' || !can) {
        S.charging = false;
        S.charge = 0;
      } else if (down) {
        S.charge = Math.min(1.6, S.charge + dt);
        if (S.charge > 0.35 && p.character && !p.character.busy && p.character.state !== 'point') p.character.setUpper && p.character.setUpper('point', Math.min(1, (S.charge - 0.35) * 4));
      } else {
        const charged = S.charge >= 0.45 ? Math.min(1, (S.charge - 0.45) / 0.8) : 0;
        S.charging = false;
        S.charge = 0;
        if (p.character && p.character.setUpper) p.character.setUpper(p.aiming && def.type !== 'melee' ? def.aim : null, 1);
        if (charged > 0) startSwing(p, def, charged);
      }
    }
    // cooking a thrown weapon: release throws, over-cooking explodes in the hand
    if (S.cook >= 0 && S.throwAt < 0) {
      S.cook += dt;
      if (!down || !can) releaseThrow(p, def, !can);
      else if (def.fuse > 0 && S.cook >= def.fuse) {
        S.cook = -1;
        S.throwDef = null;
        if (G.combat && def.explosive) {
          _v.set(p.pos.x, p.pos.y + 1.2, p.pos.z);
          G.combat.explode(_v, { radius: def.explosive.radius, damage: def.explosive.damage, force: def.explosive.force, instigator: p, source: null, fire: def.fire });
        }
      }
    }
    // gravity gun charge / release
    if (gravity.held && gravity.owner === p) {
      if (gravity.charging) {
        if (down) gravity.charge = Math.min(1, gravity.charge + dt / 1.2);
        else gravity.launch();
      }
      if (!can) gravity.drop(false);
    }
    // own buttons: reload, weapon wheel (next / prev belong to the player module)
    if (input && p.controlEnabled !== false && (p.state === 'foot' || p.state === 'vehicle')) {
      const ctx = input.context;
      if (ctx !== 'menu') {
        if (input.btn('reload').pressed && p.state === 'foot') this.reload();
        if (input.btn('weaponWheel').pressed && !S.wheel) this.openWheel();
      }
    }
    S.attackWas = down;
  },

  update(dt) {
    const p = G.player;
    projectiles.update(dt);
    gravity.update(dt);
    jets.update(dt);
    pickups.update(dt);
    updateAttached(dt);
    if (!p) return;
    refreshModel();
    updateModelPose(p, dt);
    updateScope(p, dt);
    if (S.flashT > 0) S.flashT -= dt;
  },

  onPause(paused) {
    if (paused) {
      S.attackWas = false;
    }
  },
});

/* ------------------------------------------ events ------------------------------------------- */

const _reloadEvent = { weapon: '', active: false };
function reloadEvent(id, active) {
  _reloadEvent.weapon = id;
  _reloadEvent.active = active;
  return _reloadEvent;
}

/* ---------------------------------------- player use ---------------------------------------- */

function usePlayer(p, def, inv) {
  if (!canUseInput(p) && p.state !== 'vehicle') return false;
  if (S.cooldown > 0) return false;
  if (S.reloading) return false;
  if (S.cook >= 0 || S.throwAt >= 0) return false;
  const id = def.id;
  // gravity gun: grab / charge-launch, no ammo
  if (def.id === 'gravity_gun') {
    S.cooldown = 0.12;
    if (gravity.held) {
      gravity.beginCharge();
      return true;
    }
    playerAim(p, _origin, _dir);
    const ok = gravity.grab(p, _origin, _dir, def.range);
    if (!ok) playSound('empty', p.pos, 0.5);
    return ok;
  }
  if (def.type === 'melee') {
    S.cooldown = 1 / Math.max(0.2, def.rate);
    startSwing(p, def, 0);
    if (def.id === 'fist' || def.id === 'knife') {
      S.charging = true;
      S.charge = 0;
    }
    return true;
  }
  // ammo
  if (def.ammo > 0 && inv) {
    const clip = typeof inv.clip === 'function' ? inv.clip(id) : null;
    if (def.mag > 0 && clip !== null && clip <= 0) {
      if (typeof inv.reserve === 'function' && inv.reserve(id) > 0) {
        weapons.reload(id);
        return false;
      }
      emptyClick(p);
      return false;
    }
    if (!(def.mag > 0) && inv.ammo(id) <= 0) {
      emptyClick(p);
      return false;
    }
  }
  if (def.spinUp > 0 && S.spin < 0.999) {
    if (S.spin <= 0.02) playSound('gun_minigun', p.pos, 0.25, 0.45);
    return false;
  }
  if (def.type === 'thrown') {
    // start cooking; the release in fixedUpdate throws
    S.cook = 0;
    S.throwDef = def;
    if (p.character && p.character.setUpper) p.character.setUpper('point', 1);
    return true;
  }
  if (!inv || inv.useAmmo(id, 1)) {
    S.cooldown = 1 / Math.max(0.2, def.rate);
    if (def.type === 'spray') return jetTick(p, def);
    shoot(p, def, inv);
    return true;
  }
  emptyClick(p);
  return false;
}

function emptyClick(p) {
  if (G.time.now - S.emptyAt < EMPTY_PRESS_GAP) return;
  S.emptyAt = G.time.now;
  playSound('empty', p.pos, 0.7);
  const inv = G.inventory;
  if (G.ui && G.ui.notify && inv && inv.ammo(inv.current) <= 0) G.ui.notify('弾切れ', { icon: 'reload', type: 'bad', duration: 1.2 });
}

function shoot(p, def, inv) {
  playerAim(p, _origin, _dir);
  const now = G.time.now;
  const moving = p.velocity ? Math.min(1, Math.hypot(p.velocity.x, p.velocity.z) / 6) : 0;
  const crouch = G.input && G.input.btn('crouch').down ? 0.6 : 1;
  const hip = p.aiming ? 1 : 1.8;
  fireOpts.spread = (def.spread + S.bloom + moving * 0.012) * hip * crouch;
  fireOpts.fxOrigin = launchOrigin(p, _v);
  fireOpts.bloom = S.bloom;
  fireOpts.charge = 0;
  if (def.type === 'launcher') {
    const o = fireOpts.fxOrigin || _origin;
    projectiles.launch(def.projectile || 'rocket', { owner: p, instigator: p, origin: o, dir: _dir, speed: def.speed || 55, def, weapon: def.id });
    playSound(def.sound, p.pos, 1);
    if (G.fx && G.fx.muzzleFlash) G.fx.muzzleFlash(o, _dir, 1.4, { light: true });
    if (G.particles) G.particles.emit('smoke', o, { dir: _dir, count: 6, scale: 0.8 });
    emitFire(def, p, _origin, _dir, def.noise, 2);
    if (S.model && S.model.rocket) S.model.rocket.visible = false;
  } else {
    G.combat.fire(p, def.id, _origin, _dir, fireOpts);
  }
  S.bloom = Math.min(0.06, S.bloom + def.bloom);
  S.lastFire = now;
  S.flashT = 0.08;
  if (def.spinUp > 0 && S.model && S.model.spin) S.spinAngle += 0.6;
}

function emitFire(def, shooter, origin, dir, noise, severity) {
  // launchers emit their own weapon:fire / stimulus / crime (combat.fire does it for guns)
  const C = G.combat;
  if (C && typeof C.announceShot === 'function') C.announceShot(shooter, def.id, origin, dir, noise, severity);
}

function jetTick(p, def) {
  playerAim(p, _origin, _dir);
  const o = launchOrigin(p, _v);
  return jets.tick(p, def, o, _dir, _origin);
}

/* ------------------------------------------- melee ------------------------------------------- */

function startSwing(p, def, charged) {
  const ch = p.character;
  const heavy = charged > 0;
  const windup = def.id === 'fist' ? (heavy ? 0.16 : 0.1) : def.id === 'knife' ? 0.1 : 0.2;
  if (ch && ch.playOneShot) {
    if (heavy) ch.playOneShot('kick', { duration: 0.5 });
    else if (def.id === 'fist') {
      S.combo = (S.combo + 1) % 3;
      S.comboT = 1.2;
      ch.playOneShot(S.combo === 0 ? 'kick' : 'punch', { duration: S.combo === 0 ? 0.5 : 0.36 });
    } else ch.playOneShot(def.anim, { duration: def.id === 'knife' ? 0.32 : 0.55 });
  }
  S.swing = { t: windup, def, attacker: p, charged: heavy ? charged : 0 };
  if (def.id === 'katana' && S.model && S.model.tip && G.fx && G.fx.trail) {
    try {
      S.swingTrail = G.fx.trail({ object: S.model.tip, style: 'light', color: 0xe8fbff, width: 0.08, life: 0.22 });
      S.swingTrailT = 0.45;
    } catch (_) {
      S.swingTrail = null;
    }
  }
  playSound(def.id === 'fist' ? 'whoosh' : 'whoosh', p.pos, def.id === 'fist' ? 0.35 : 0.6, def.id === 'katana' ? 1.3 : 1);
}

function landSwing(sw) {
  const def = sw.def;
  const p = sw.attacker;
  if (!p || !p.pos || !G.combat) return;
  const charged = sw.charged;
  meleeOpts.range = def.range + (charged ? 0.3 : 0);
  meleeOpts.arc = def.arc;
  meleeOpts.damage = def.damage * (1 + charged * 1.6) * (S.combo === 0 && def.id === 'fist' ? 1.5 : 1);
  meleeOpts.impulse = def.impulse * (1 + charged * 2.2);
  meleeOpts.weapon = def.id;
  meleeOpts.knockdown = charged > 0 ? 1 : def.knockdown + (S.combo === 0 && def.id === 'fist' ? 0.5 : 0);
  meleeOpts.charged = charged;
  meleeOpts.finisher = true;
  G.combat.melee(p, meleeOpts);
}

/* ------------------------------------------- thrown ------------------------------------------ */

function releaseThrow(p, def, forced) {
  if (S.cook < 0 || S.throwAt >= 0) return;
  if (!def || !def.projectile) {
    S.cook = -1;
    return;
  }
  const ch = p && p.character;
  if (ch && ch.setUpper) ch.setUpper(null, 1);
  if (forced) {
    launchThrown(p, def, S.cook);
    S.cook = -1;
    S.throwDef = null;
    return;
  }
  if (ch && ch.playOneShot) ch.playOneShot('throw', { duration: 0.5 });
  S.throwDef = def;
  S.throwAt = 0.17;
}

function launchThrown(p, def, cook) {
  if (!p || !def) return;
  const inv = G.inventory;
  if (inv && !inv.useAmmo(def.id, 1)) {
    emptyClick(p);
    return;
  }
  playerAim(p, _origin, _dir);
  const hand = S.model && S.model.group.parent ? S.model.group.getWorldPosition(_v) : _v.set(p.pos.x, p.pos.y + 1.5, p.pos.z);
  // start a little in front so the body is not hit
  _v2.copy(_dir);
  _v2.y += 0.22;
  _v2.normalize();
  hand.addScaledVector(_v2, 0.35);
  const cookT = Math.max(0, cook || 0);
  const speed = def.speed + Math.min(1, cookT) * 7;
  const fuse = def.fuse > 0 ? Math.max(0.25, def.fuse - cookT) : 0;
  projectiles.launch(def.projectile, { owner: p, instigator: p, origin: hand, dir: _v2, speed, def, weapon: def.id, fuse, velocity: p.velocity });
  playSound('throw', p.pos, 0.7);
  S.cooldown = 1 / Math.max(0.3, def.rate);
  emitFire(def, p, hand, _v2, 0, 0);
  S.lastFire = G.time.now;
}

/* -------------------------------------------- NPC use ---------------------------------------- */

function useNpc(npc, def) {
  const C = G.combat;
  const t = npc.aimTarget && npc.aimTarget.pos ? npc.aimTarget : null;
  if (def.type === 'melee') {
    meleeOpts.range = def.range;
    meleeOpts.arc = def.arc;
    meleeOpts.damage = def.damage;
    meleeOpts.impulse = def.impulse;
    meleeOpts.weapon = def.id;
    meleeOpts.knockdown = def.knockdown;
    meleeOpts.charged = 0;
    meleeOpts.finisher = false;
    if (npc.character && npc.character.playOneShot) npc.character.playOneShot(def.anim === 'throw' ? 'throw' : 'punch', { duration: 0.4 });
    return C.melee(npc, meleeOpts).length >= 0;
  }
  const yaw = npc.yaw || 0;
  _origin.set(npc.pos.x, npc.pos.y + (npc.height || 1.75) * 0.82, npc.pos.z);
  if (t) {
    if (typeof C.aimFor === 'function') C.aimFor(npc, t, def.id, _dir, npc.aimOpts || null);
    else _dir.set(t.pos.x - _origin.x, t.pos.y + (t.height || 1.6) * 0.6 - _origin.y, t.pos.z - _origin.z).normalize();
  } else _dir.set(Math.sin(yaw), 0, Math.cos(yaw));
  const rec = attached.get(npc);
  fireOpts.fxOrigin = rec && rec.model.muzzle && rec.model.group.parent ? rec.model.muzzle.getWorldPosition(_v) : null;
  fireOpts.spread = def.spread * 1.3;
  fireOpts.bloom = 0;
  fireOpts.charge = 0;
  if (def.type === 'launcher') {
    projectiles.launch(def.projectile || 'rocket', { owner: npc, instigator: npc, origin: fireOpts.fxOrigin || _origin, dir: _dir, speed: def.speed || 55, def, weapon: def.id, target: t });
    playSound(def.sound, npc.pos, 1);
    emitFire(def, npc, _origin, _dir, def.noise, 2);
    return true;
  }
  if (def.type === 'thrown') {
    _v2.copy(_dir);
    _v2.y += 0.25;
    _v2.normalize();
    projectiles.launch(def.projectile, { owner: npc, instigator: npc, origin: _origin, dir: _v2, speed: def.speed, def, weapon: def.id, fuse: def.fuse });
    if (npc.character && npc.character.playOneShot) npc.character.playOneShot('throw', { duration: 0.5 });
    return true;
  }
  if (def.type === 'spray') return jets.tick(npc, def, fireOpts.fxOrigin || _origin, _dir, _origin);
  if (npc.character && npc.character.recoil) npc.character.recoil(0.6);
  C.fire(npc, def.id, _origin, _dir, fireOpts);
  return true;
}

/* ------------------------------------------- visuals ----------------------------------------- */

const REST_ROT = {
  // local rotation (euler) of the model in the hand frame when not aiming — tuned by screenshot
  melee: [0, 0, 0],
  gun: [0, 0, 0],
};

function refreshModel() {
  const p = G.player;
  const inv = G.inventory;
  const id = inv && inv.current ? inv.current : 'fist';
  const owner = p && p.character ? p.character : null;
  if (S.modelId === id && S.modelOwner === owner) return;
  if (S.model) {
    try {
      if (S.modelOwner && S.modelOwner.setIK) S.modelOwner.setIK('handL', null);
    } catch (_) {
      /* gone */
    }
    S.model.dispose();
    S.model = null;
    S.ikOn = false;
  }
  S.modelId = id;
  S.modelOwner = owner;
  if (!owner || id === 'fist') return;
  const m = createWeaponModel(id);
  if (!m) return;
  try {
    owner.attach(m.group, 'handR');
  } catch (err) {
    reportError(err, 'weapons', 'attach');
    return;
  }
  S.model = m;
  if (m.rocket) m.rocket.visible = true;
}

/** support-hand reach of the character rig (upper arm + forearm + palm, minus a little slack) */
const IK_REACH = 0.58;
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();

/**
 * gripTarget(ch, model, out) — world-space left-hand target: the model's fore-grip marker, slid back
 * along the weapon toward the trigger hand when the fore grip is beyond the support arm's reach
 * (long guns held by short rigs, torso turned away), so the hand stays on the gun instead of
 * stretching toward a point it cannot reach.
 */
function gripTarget(ch, m, out) {
  m.gripL.getWorldPosition(out);
  const sh = ch && ch.bone ? ch.bone('upperArmL') : null;
  if (!sh || sh === ch.bone('root')) return out;
  sh.getWorldPosition(_v3);
  if (out.distanceToSquared(_v3) <= IK_REACH * IK_REACH) return out;
  m.group.getWorldPosition(_v4);
  const L = _v.subVectors(out, _v4).length();
  if (L < 1e-3) return out;
  _v.multiplyScalar(1 / L);
  // |_v4 + axis·t − shoulder| = REACH → largest root t within [0.06, L]
  _v2.subVectors(_v4, _v3);
  const b = _v2.dot(_v);
  const c = _v2.lengthSq() - IK_REACH * IK_REACH;
  const disc = b * b - c;
  let t = disc >= 0 ? -b + Math.sqrt(disc) : 0.06;
  t = Math.max(0.06, Math.min(L, t));
  return out.copy(_v4).addScaledVector(_v, t);
}

function updateModelPose(p, dt) {
  const m = S.model;
  if (!m) return;
  const def = currentDef();
  const ch = p.character;
  const st = p.state;
  const hidden = !ch || st === 'swim' || st === 'climb' || st === 'ragdoll' || st === 'dead' || st === 'busted' || st === 'parachute' || st === 'cutscene' || p.carrying || (st === 'vehicle' && !p.aiming) || (st !== 'foot' && st !== 'vehicle');
  if (hidden !== S.hidden) {
    S.hidden = hidden;
    m.group.visible = !hidden;
  }
  if (hidden) {
    if (S.ikOn) {
      S.ikOn = false;
      if (ch && ch.setIK) ch.setIK('handL', null);
    }
    return;
  }
  const now = G.time.now;
  const active = p.aiming || now - S.lastFire < 0.6 || S.cook >= 0 || S.swing || (gravity.held && gravity.owner === p);
  const bone = m.group.parent;
  if (!bone) return;
  // orientation: while active the barrel follows the aim direction in world space
  if (active && def.type !== 'melee' && def.type !== 'thrown') {
    playerAim(p, _origin, _dir);
    if (st === 'vehicle' && G.cameraRig) G.cameraRig.getForward(_dir);
    bone.getWorldQuaternion(_q);
    _m.lookAt(_v.set(0, 0, 0), _v2.copy(_dir).negate(), UP);
    _q2.setFromRotationMatrix(_m);
    _q.invert().multiply(_q2);
    m.group.quaternion.slerp(_q, Math.min(1, dt * 18));
  } else {
    const rest = REST_ROT[def.type === 'melee' ? 'melee' : 'gun'];
    _q.setFromEuler(new THREE.Euler(rest[0], rest[1], rest[2]));
    m.group.quaternion.slerp(_q, Math.min(1, dt * 12));
  }
  // left-hand IK on the fore grip while a two-handed weapon is aimed / fired
  const wantIK = !!(m.gripL && (def.two || m.two) && active && st === 'foot' && !S.swing && S.cook < 0);
  if (wantIK !== S.ikOn && ch && ch.setIK) {
    S.ikOn = wantIK;
    ch.setIK('handL', wantIK ? S.ikTarget : null, 1);
  }
  if (S.ikOn) gripTarget(ch, m, S.ikTarget);
  // rotating barrels, glow pulse, rocket visibility
  if (m.spin) {
    S.spinAngle += S.spin * 42 * dt;
    m.spin.rotation.z = S.spinAngle;
  }
  if (m.glowMats) {
    S.glowT += dt;
    const held = gravity.held && gravity.owner === p;
    const k = held ? 3 + Math.sin(S.glowT * 9) * 1.2 + gravity.charge * 3 : 2.2 + Math.sin(S.glowT * 2.5) * 0.4;
    for (const mt of m.glowMats) mt.emissiveIntensity = k;
  }
  if (m.rocket) {
    const inv = G.inventory;
    const clip = inv && typeof inv.clip === 'function' ? inv.clip(def.id) : 1;
    const vis = !(clip !== null && clip <= 0) && !S.reloading;
    if (m.rocket.visible !== vis) m.rocket.visible = vis;
  }
  if (m.flame) m.flame.visible = S.cook >= 0 || def.id === 'flamethrower';
}

function updateAttached(dt) {
  if (!attached.size) return;
  for (const rec of attached.values()) {
    const e = rec.entity;
    const m = rec.model;
    if (!e || e.alive === false || !e.character || !m.group.parent) continue;
    const vis = !(e.state === 'vehicle' || e.state === 'ragdoll' || e.state === 'dead');
    if (m.group.visible !== vis) m.group.visible = vis;
    if (!vis) continue;
    const aiming = !!(rec.aiming || e.aiming);
    if (aiming) {
      const t = e.aimTarget && e.aimTarget.pos ? e.aimTarget : null;
      m.group.getWorldPosition(_origin);
      if (t) _dir.set(t.pos.x - _origin.x, t.pos.y + (t.height || 1.6) * 0.6 - _origin.y, t.pos.z - _origin.z).normalize();
      else _dir.set(Math.sin(e.yaw || 0), 0, Math.cos(e.yaw || 0));
      m.group.parent.getWorldQuaternion(_q);
      _m.lookAt(_v.set(0, 0, 0), _v2.copy(_dir).negate(), UP);
      _q2.setFromRotationMatrix(_m);
      _q.invert().multiply(_q2);
      m.group.quaternion.slerp(_q, Math.min(1, dt * 14));
      if (m.gripL && rec.def.two && e.character.setIK) {
        if (!rec.ikTarget) rec.ikTarget = new THREE.Vector3();
        gripTarget(e.character, m, rec.ikTarget);
        if (!rec.ik) {
          rec.ik = true;
          e.character.setIK('handL', rec.ikTarget, 1);
        }
      }
      // upper-body aim layer + aim angles (the npc module may own these: autoPose false)
      if (rec.autoPose && e.character.setUpper) {
        const want = rec.def.type === 'melee' || rec.def.type === 'thrown' ? null : rec.def.aim === 'aim2h' || rec.def.two ? 'aim2h' : 'aim1h';
        if (want !== rec.upper) {
          rec.upper = want;
          e.character.setUpper(want, 1);
        }
        if (want && e.character.setParams) {
          let yawD = Math.atan2(_dir.x, _dir.z) - (e.yaw || 0);
          yawD = Math.atan2(Math.sin(yawD), Math.cos(yawD));
          e.character.setParams({ aimPitch: -Math.asin(Math.max(-1, Math.min(1, _dir.y))), aimYaw: Math.max(-1.2, Math.min(1.2, yawD)) });
        }
      }
    } else {
      m.group.quaternion.slerp(_q.identity(), Math.min(1, dt * 10));
      if (rec.ik && e.character.setIK) {
        rec.ik = false;
        e.character.setIK('handL', null);
      }
      if (rec.upper) {
        rec.upper = null;
        if (e.character.setUpper) e.character.setUpper(null);
        if (e.character.setParams) e.character.setParams({ aimPitch: 0, aimYaw: 0 });
      }
    }
    if (m.spin) m.spin.rotation.z += (aiming ? 30 : 0) * dt;
  }
}

/* ------------------------------------------- scope ------------------------------------------- */

const SCOPE_CSS =
  '.cmb-scope{position:absolute;inset:0;pointer-events:none;opacity:0;transition:opacity .18s ease;--r:42vmin}' +
  '.cmb-scope.on{opacity:1}' +
  '.cmb-scope .vg{position:absolute;inset:0;background:radial-gradient(circle at 50% 46%,transparent calc(var(--r) - 2px),rgba(4,8,12,.94) calc(var(--r) + 6px))}' +
  '.cmb-scope .ring{position:absolute;left:50%;top:46%;width:calc(var(--r)*2);height:calc(var(--r)*2);margin:calc(var(--r)*-1) 0 0 calc(var(--r)*-1);border-radius:50%;border:2px solid rgba(45,226,230,.55);box-shadow:0 0 0 6px rgba(0,0,0,.35),inset 0 0 40px rgba(45,226,230,.12)}' +
  '.cmb-scope .h,.cmb-scope .v{position:absolute;background:rgba(240,250,255,.85)}' +
  '.cmb-scope .h{left:calc(50% - var(--r));top:46%;width:calc(var(--r)*2);height:1px}' +
  '.cmb-scope .v{left:50%;top:calc(46% - var(--r));width:1px;height:calc(var(--r)*2)}' +
  '.cmb-scope .c{position:absolute;left:50%;top:46%;width:10px;height:10px;margin:-5px 0 0 -5px;border-radius:50%;border:1.5px solid #FF3D71}' +
  '.cmb-scope .t{position:absolute;left:50%;width:1px;height:8px;margin-left:-.5px;background:rgba(240,250,255,.7)}' +
  '.cmb-scope .txt{position:absolute;left:50%;top:calc(46% + var(--r) - 34px);transform:translateX(-50%);font:700 13px var(--mg-num,ui-monospace,monospace);color:#2DE2E6;letter-spacing:.08em;text-shadow:0 0 8px rgba(45,226,230,.6)}' +
  '.cmb-scope .zm{position:absolute;left:50%;top:calc(46% - var(--r) + 18px);transform:translateX(-50%);font:700 12px var(--mg-font,sans-serif);color:rgba(240,250,255,.8);letter-spacing:.2em}';

function ensureScope() {
  if (S.scope !== null) return S.scope;
  S.scope = false;
  const ui = G.ui;
  if (!ui || typeof ui.layer !== 'function' || typeof document === 'undefined') return false;
  try {
    if (!document.getElementById('cmb-scope-css')) {
      const st = document.createElement('style');
      st.id = 'cmb-scope-css';
      st.textContent = SCOPE_CSS;
      document.head.appendChild(st);
    }
    const layer = ui.layer('hud');
    const root = document.createElement('div');
    root.className = 'cmb-scope';
    let ticks = '';
    for (let i = 1; i <= 4; i++) ticks += '<div class="t" style="top:calc(46% + ' + i * 7 + 'vmin)"></div><div class="t" style="top:calc(46% - ' + (i * 7 + 0.8) + 'vmin)"></div>';
    root.innerHTML = '<div class="vg"></div><div class="ring"></div><div class="h"></div><div class="v"></div>' + ticks + '<div class="c"></div><div class="zm">ZOOM ×2.8</div><div class="txt">--- m</div>';
    layer.appendChild(root);
    S.scope = { root, txt: root.querySelector('.txt') };
  } catch (err) {
    reportError(err, 'weapons', 'scope');
    S.scope = false;
  }
  return S.scope;
}

function updateScope(p, dt) {
  const def = currentDef();
  const want = !!(def.zoomFov > 0 && p.aiming && p.state === 'foot' && !(G.ui && G.ui.panelOpen));
  if (want !== S.scopeOn) {
    S.scopeOn = want;
    const sc = ensureScope();
    if (sc) sc.root.classList.toggle('on', want);
    if (want) playSound('camera_zoom', null, 0.4);
  }
  if (!want) return;
  // breath sway (steadier while crouching)
  const rig = G.cameraRig;
  if (rig && Number.isFinite(rig.yaw) && Number.isFinite(rig.pitch) && dt > 0) {
    const t = G.time.now;
    const crouch = G.input && G.input.btn('crouch').down ? 0.35 : 1;
    const amp = 0.0045 * crouch;
    const sx = Math.sin(t * 1.7) * amp + Math.sin(t * 2.9 + 1.3) * amp * 0.5;
    const sy = Math.sin(t * 1.1 + 0.7) * amp * 0.8;
    rig.yaw += (sx - S.sway.x);
    rig.pitch += (sy - S.sway.y);
    S.sway.x = sx;
    S.sway.y = sy;
  }
  S.scopeT -= dt;
  if (S.scopeT <= 0 && S.scope) {
    S.scopeT = 0.12;
    let d = 0;
    if (G.camera && rig && G.physics) {
      rig.getForward(_dir);
      const hit = G.physics.raycast(G.camera.position, _dir, 600, { excludeBody: p.body });
      d = hit ? hit.distance : 0;
    }
    if (d !== S.scopeDist) {
      S.scopeDist = d;
      S.scope.txt.textContent = d > 0 ? Math.round(d) + ' m' : '--- m';
    }
  }
}

export default weapons;
