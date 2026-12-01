// MUGEN CITY — weapon definitions + player weapon handling (G.weapons, ARCHITECTURE §11).
//
// FOUNDATION STUB — to be replaced by the `combat` module (keep the API). Data for every weapon
// id of the contract and the minimal on-foot loop: attack button → melee swing or shot through
// `G.combat`, weaponNext / weaponPrev → `G.inventory`.

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';

function w(id, name, type, o) {
  return Object.assign({ id, name, type, damage: 10, range: 2, rate: 2, auto: false, spread: 0, pellets: 1, ammo: 0, sound: 'punch', anim: 'punch', aim: 'aim1h', icon: 'weapon' }, o);
}

/**
 * WEAPON_DEFS[id] = {id, name (JP), type: 'melee'|'gun'|'launcher'|'thrown'|'spray'|'special',
 * damage, range (m), rate (uses / s), auto, spread (rad), pellets, ammo (rounds given with the
 * weapon; 0 = unlimited), sound, anim (one-shot), aim (aim state), explosive?: {radius, damage}}
 */
export const WEAPON_DEFS = {
  fist: w('fist', '素手', 'melee', { damage: 12, range: 1.7, rate: 2.2, icon: 'attack' }),
  bat: w('bat', 'バット', 'melee', { damage: 28, range: 2.1, rate: 1.5 }),
  knife: w('knife', 'ナイフ', 'melee', { damage: 35, range: 1.7, rate: 2.4 }),
  katana: w('katana', '日本刀', 'melee', { damage: 60, range: 2.3, rate: 1.6 }),
  pistol: w('pistol', 'ピストル', 'gun', { damage: 22, range: 80, rate: 3.5, spread: 0.012, ammo: 60, sound: 'gun_pistol', anim: 'shoot' }),
  smg: w('smg', 'サブマシンガン', 'gun', { damage: 14, range: 70, rate: 11, auto: true, spread: 0.03, ammo: 180, sound: 'gun_smg', anim: 'shoot' }),
  shotgun: w('shotgun', 'ショットガン', 'gun', { damage: 12, range: 30, rate: 1.1, spread: 0.09, pellets: 8, ammo: 32, sound: 'gun_shotgun', anim: 'shoot', aim: 'aim2h' }),
  rifle: w('rifle', 'アサルトライフル', 'gun', { damage: 26, range: 140, rate: 8.5, auto: true, spread: 0.016, ammo: 180, sound: 'gun_rifle', anim: 'shoot', aim: 'aim2h' }),
  sniper: w('sniper', 'スナイパーライフル', 'gun', { damage: 130, range: 400, rate: 0.7, spread: 0.001, ammo: 20, sound: 'gun_sniper', anim: 'shoot', aim: 'aim2h' }),
  minigun: w('minigun', 'ミニガン', 'gun', { damage: 18, range: 110, rate: 28, auto: true, spread: 0.04, ammo: 600, sound: 'gun_minigun', anim: 'shoot', aim: 'aim2h' }),
  rpg: w('rpg', 'ロケットランチャー', 'launcher', { damage: 220, range: 180, rate: 0.5, ammo: 6, sound: 'rocket', anim: 'shoot', aim: 'aim2h', explosive: { radius: 8, damage: 220 } }),
  grenade: w('grenade', 'グレネード', 'thrown', { damage: 160, range: 16, rate: 0.8, ammo: 6, sound: 'whoosh', anim: 'throw', explosive: { radius: 7, damage: 160 } }),
  molotov: w('molotov', '火炎瓶', 'thrown', { damage: 30, range: 14, rate: 0.8, ammo: 6, sound: 'whoosh', anim: 'throw', fire: true }),
  flamethrower: w('flamethrower', '火炎放射器', 'spray', { damage: 9, range: 9, rate: 12, auto: true, ammo: 400, sound: 'flame', anim: 'shoot', aim: 'aim2h', fire: true }),
  taser: w('taser', 'テーザー銃', 'gun', { damage: 6, range: 9, rate: 0.8, ammo: 12, sound: 'taser', anim: 'shoot', stun: true }),
  gravity_gun: w('gravity_gun', 'グラビティガン', 'special', { damage: 0, range: 25, rate: 2, sound: 'whoosh', anim: 'shoot', aim: 'aim2h' }),
  paint_gun: w('paint_gun', 'ペイントガン', 'gun', { damage: 1, range: 40, rate: 6, auto: true, spread: 0.03, ammo: 200, sound: 'whoosh', anim: 'shoot', paint: true }),
  water_gun: w('water_gun', '水鉄砲', 'spray', { damage: 0, range: 10, rate: 12, auto: true, ammo: 400, sound: 'whoosh', anim: 'shoot', water: true }),
  fire_extinguisher: w('fire_extinguisher', '消火器', 'spray', { damage: 0, range: 7, rate: 12, auto: true, ammo: 300, sound: 'whoosh', anim: 'shoot', aim: 'aim2h', extinguish: true }),
};

export const WEAPON_IDS = Object.keys(WEAPON_DEFS);

const _origin = new THREE.Vector3();
const _dir = new THREE.Vector3();
let cooldown = 0;

export const weapons = registerSystem({
  name: 'weapons',
  order: 76.5,
  stub: true,

  /** weapon definitions by id / id list */
  defs: WEAPON_DEFS,
  ids: WEAPON_IDS,

  /**
   * get(id) → weapon definition or null.
   * @param {string} id
   */
  get(id) {
    return WEAPON_DEFS[id] || null;
  },

  /**
   * use(shooter = G.player) → true when the shooter's current weapon was used (melee swing or
   * shot along the aim direction). Consumes ammo for the player.
   * @param {object} [shooter]
   * @returns {boolean}
   */
  use(shooter) {
    const s = shooter || G.player;
    if (!s || !s.pos || !G.combat) return false;
    const isPlayer = s === G.player;
    const inv = isPlayer ? G.inventory : null;
    const id = (inv && inv.current) || s.weapon || 'fist';
    const def = WEAPON_DEFS[id] || WEAPON_DEFS.fist;
    if (def.type !== 'melee' && def.ammo > 0 && inv && !inv.useAmmo(id, 1)) {
      if (G.audio) G.audio.play('empty', { pos: s.pos });
      return false;
    }
    if (s.character) s.character.playOneShot(def.anim);
    if (def.type === 'melee') {
      G.combat.melee(s, { range: def.range, damage: def.damage, weapon: id });
      return true;
    }
    const yaw = s.yaw || 0;
    _origin.set(s.pos.x, s.pos.y + 1.45, s.pos.z);
    if (isPlayer && s.aiming && G.cameraRig) G.cameraRig.getForward(_dir);
    else {
      _dir.set(Math.sin(yaw), 0, Math.cos(yaw));
      const target = G.combat.lockOnTarget(s, { range: Math.min(def.range, 45) });
      if (target) _dir.set(target.pos.x - _origin.x, target.pos.y + (target.height || 1.6) * 0.6 - _origin.y, target.pos.z - _origin.z).normalize();
    }
    G.combat.fire(s, id, _origin, _dir, { spread: def.spread });
    if (isPlayer && G.cameraRig) G.cameraRig.kick(Math.min(0.05, def.damage * 0.0006));
    return true;
  },

  fixedUpdate(dt) {
    if (cooldown > 0) cooldown -= dt;
    const p = G.player;
    const input = G.input;
    if (!p || p.state !== 'foot' || p.controlEnabled === false || !G.inventory) return;
    if (input.btn('weaponNext').pressed) G.inventory.next();
    if (input.btn('weaponPrev').pressed) G.inventory.prev();
    if (p.carrying) return; // the attack button throws the carried object (interaction.js)
    const def = WEAPON_DEFS[G.inventory.current] || WEAPON_DEFS.fist;
    const b = input.btn('attack');
    if ((b.pressed || (def.auto && b.down)) && cooldown <= 0) {
      cooldown = 1 / Math.max(0.2, def.rate);
      this.use(p);
    }
  },
});

export default weapons;
