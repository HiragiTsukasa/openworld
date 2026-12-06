// MUGEN CITY — world pickups (module `combat`, helper of weapons.js): glowing, bobbing entities
// of type 'pickup' — お金 / 弾 / 武器 / 回復 / アーマー / アイテム. Money, ammo, health and armor
// are auto-collected by walking over them (interaction.js calls `collect(player)`), weapons and
// items offer 「拾う」 (and are auto-collected too unless `autoCollect: false`). Dropped pickups
// fall to the ground with a simple ballistic step, live for `life` seconds (persistent ones for
// ever) and are culled far from the camera. Dead NPCs killed by the player drop cash sometimes.

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';
import { createPickupModel } from './cmb_models.js';

const MAX = 48;
const list = [];
let scene = null;
let nextId = 1;
const _v = new THREE.Vector3();
const pickupEvent = { item: null };
const KIND_LABEL = { money: 'お金', ammo: '弾薬', weapon: '武器', health: '回復キット', armor: 'アーマー', item: 'アイテム' };
const KIND_ICON = { money: 'yen', ammo: 'reload', weapon: 'weapon', health: 'medkit', armor: 'shield', item: 'gem' };

function ensureScene() {
  if (scene) return scene;
  scene = G.scene || (G.renderer && G.renderer.scene) || null;
  return scene;
}
function groundAt(x, z, fallback) {
  const W = G.world;
  if (W && typeof W.groundAt === 'function') {
    const y = W.groundAt(x, z);
    if (Number.isFinite(y)) return y;
  }
  return fallback;
}
function weaponDef(id) {
  const W = G.weapons;
  return W && W.defs ? W.defs[id] || null : null;
}

class Pickup {
  constructor(kind, pos, o) {
    this.type = 'pickup';
    this.kind = kind;
    this.id = 0;
    this.pos = new THREE.Vector3(pos.x, Number.isFinite(pos.y) ? pos.y : groundAt(pos.x, pos.z, 0), pos.z);
    this.radius = 0.6;
    this.alive = true;
    this.dynamic = true;
    this.data = { amount: o.amount, weapon: o.weapon, ammo: o.ammo, item: o.item, count: o.count };
    this.name = o.label || labelFor(kind, this.data);
    this.icon = o.icon || (kind === 'weapon' && this.data.weapon ? (weaponDef(this.data.weapon) || {}).icon || 'weapon' : KIND_ICON[kind] || 'gem');
    this.autoCollect = o.autoCollect !== undefined ? !!o.autoCollect : true;
    this.pickupRadius = o.pickupRadius > 0 ? o.pickupRadius : kind === 'weapon' || kind === 'item' ? 1.1 : 1.2;
    this.persistent = !!o.persistent;
    this.life = o.life > 0 ? o.life : this.persistent ? Infinity : 120;
    this.t = 0;
    this.phase = Math.random() * Math.PI * 2;
    this.vel = o.velocity ? new THREE.Vector3(o.velocity.x || 0, o.velocity.y || 0, o.velocity.z || 0) : null;
    this.resting = !this.vel;
    this.model = null;
    this.onCollect = typeof o.onCollect === 'function' ? o.onCollect : null;
    this.pickupId = nextId++;
    this._interactions = null;
    this.visibleFar = true;
  }

  /** collect(player) → true when taken */
  collect(player) {
    if (!this.alive) return false;
    const p = player || G.player;
    const d = this.data;
    const inv = G.inventory;
    let text = '';
    let icon = this.icon;
    let type = 'good';
    let sound = 'pickup';
    try {
      switch (this.kind) {
        case 'money': {
          const n = Math.max(1, Math.round(d.amount || 100));
          if (G.economy && typeof G.economy.add === 'function') G.economy.add(n, 'pickup');
          text = '¥' + n.toLocaleString('ja-JP');
          type = 'money';
          sound = 'money';
          if (G.ui && G.ui.floatText) G.ui.floatText(this.pos, '+¥' + n.toLocaleString('ja-JP'), { kind: 'money' });
          emitPickup('money', n);
          break;
        }
        case 'ammo': {
          const wid = d.weapon || (inv && inv.current) || 'pistol';
          const def = weaponDef(wid);
          if (!def || !(def.ammo > 0)) return false;
          const n = Math.max(1, Math.round(d.amount || def.ammo));
          if (!inv) return false;
          if (typeof inv.reserve === 'function' && typeof inv.clip === 'function') {
            const before = inv.ammo(wid);
            inv.give('ammo_' + wid, n);
            if (inv.ammo(wid) <= before) return false; // full
          } else inv.give('ammo_' + wid, n);
          text = def.name + 'の弾 +' + n;
          icon = def.icon;
          break;
        }
        case 'weapon': {
          const wid = d.weapon;
          const def = weaponDef(wid);
          if (!def || !inv) return false;
          const owned = inv.has(wid);
          inv.give(wid, 1);
          if (d.ammo > 0 && typeof inv.addAmmo === 'function') inv.addAmmo(wid, d.ammo - (owned ? 0 : def.ammo));
          text = owned ? def.name + 'の弾を補充' : def.name + 'を手に入れた';
          icon = def.icon;
          if (!owned && (inv.current === 'fist' || inv.current === wid) && typeof inv.equip === 'function') inv.equip(wid);
          break;
        }
        case 'health': {
          if (!p || !(p.health < (p.maxHealth || 100))) return false;
          const n = Math.max(1, Math.round(d.amount || 50));
          if (typeof p.heal === 'function') p.heal(n);
          else p.health = Math.min(p.maxHealth || 100, p.health + n);
          text = '体力 +' + n;
          if (G.particles) G.particles.emit('heal', p.pos, { count: 12, scale: 1 });
          break;
        }
        case 'armor': {
          if (!p || (p.armor || 0) >= 100) return false;
          const n = Math.max(1, Math.round(d.amount || 50));
          if (typeof p.addArmor === 'function') p.addArmor(n);
          else p.armor = Math.min(100, (p.armor || 0) + n);
          text = 'アーマー +' + n;
          icon = 'shield';
          break;
        }
        default: {
          if (!inv || !d.item) return false;
          const n = Math.max(1, Math.round(d.count || 1));
          const before = inv.count(d.item);
          inv.give(d.item, n);
          if (inv.count(d.item) <= before) return false;
          const idef = inv.itemDefs ? inv.itemDefs[d.item] : null;
          text = (idef ? idef.name : d.item) + (n > 1 ? ' ×' + n : '');
          icon = idef && idef.icon ? idef.icon : 'gem';
        }
      }
    } catch (err) {
      reportError(err, 'pickups', 'collect');
      return false;
    }
    if (this.onCollect) {
      try {
        this.onCollect(this, p);
      } catch (err) {
        reportError(err, 'pickups', 'onCollect');
      }
    }
    if (G.audio) G.audio.play(sound, { pos: this.pos, volume: 0.8 });
    if (G.ui && G.ui.notify && text) G.ui.notify(text, { icon, type, duration: 1.8 });
    if (G.particles && this.kind !== 'money') G.particles.emit('spark', this.pos, { count: 8, scale: 0.6, color: 0x2de2e6 });
    remove(this);
    return true;
  }

  getInteractions() {
    if (this.autoCollect) return null;
    if (!this._interactions) {
      const self = this;
      this._interactions = [{ id: 'pickup', label: '拾う', icon: this.icon, priority: 6, range: 2.2, action: (pl) => self.collect(pl) }];
    }
    return this._interactions;
  }

  onTap() {
    const p = G.player;
    if (!p || !p.pos || p.pos.distanceTo(this.pos) > 2.6) return false;
    return this.collect(p);
  }
}

function labelFor(kind, d) {
  if (kind === 'weapon' && d.weapon) {
    const def = weaponDef(d.weapon);
    return def ? def.name : d.weapon;
  }
  if (kind === 'ammo' && d.weapon) {
    const def = weaponDef(d.weapon);
    return (def ? def.name : d.weapon) + 'の弾';
  }
  if (kind === 'money') return '¥' + Math.round(d.amount || 0).toLocaleString('ja-JP');
  return KIND_LABEL[kind] || 'アイテム';
}

function emitPickup(id, count) {
  pickupEvent.item = { id, count };
  G.events.emit('item:pickup', pickupEvent);
}

function remove(pk) {
  if (!pk.alive) return;
  pk.alive = false;
  try {
    G.entities.remove(pk);
  } catch (_) {
    /* not registered */
  }
  if (pk.model) {
    pk.model.dispose();
    pk.model = null;
  }
  const i = list.indexOf(pk);
  if (i >= 0) list.splice(i, 1);
}

export const pickups = {
  list,
  get count() {
    return list.length;
  },

  init() {
    G.events.on('death', (e) => {
      try {
        onDeath(e);
      } catch (err) {
        reportError(err, 'pickups', 'death');
      }
    });
    G.events.on('game:new', () => this.clear());
  },

  /**
   * spawn(kind, pos, opts) → Pickup. kinds money | ammo | weapon | health | armor | item.
   * opts: amount, weapon, ammo, item, count, label, icon, autoCollect, pickupRadius, persistent,
   * life, velocity, onCollect(pickup, player).
   */
  spawn(kind, pos, opts) {
    if (!pos) return null;
    const o = opts || {};
    const k = KIND_LABEL[kind] ? kind : 'item';
    while (list.length >= MAX) {
      let victim = null;
      for (let i = 0; i < list.length; i++) if (!list[i].persistent) {
        victim = list[i];
        break;
      }
      remove(victim || list[0]);
    }
    const pk = new Pickup(k, pos, o);
    if (k === 'weapon' && !weaponDef(pk.data.weapon)) return null;
    try {
      pk.model = createPickupModel(k, { weapon: pk.data.weapon, color: o.color });
      pk.model.group.position.copy(pk.pos);
      const sc = ensureScene();
      if (sc) sc.add(pk.model.group);
    } catch (err) {
      reportError(err, 'pickups', 'model');
      pk.model = null;
    }
    try {
      G.entities.add(pk);
    } catch (err) {
      reportError(err, 'pickups', 'entities.add');
    }
    list.push(pk);
    return pk;
  },

  /** remove(pickup) */
  remove(pk) {
    if (pk) remove(pk);
  },

  /** clear() */
  clear() {
    for (let i = list.length - 1; i >= 0; i--) remove(list[i]);
  },

  fixedUpdate(dt) {
    for (let i = list.length - 1; i >= 0; i--) {
      const pk = list[i];
      if (!pk.alive) continue;
      pk.t += dt;
      if (pk.t > pk.life) {
        remove(pk);
        continue;
      }
      if (!pk.resting && pk.vel) {
        pk.vel.y -= 14.7 * dt;
        pk.pos.addScaledVector(pk.vel, dt);
        const g = groundAt(pk.pos.x, pk.pos.z, pk.pos.y);
        if (pk.pos.y <= g) {
          pk.pos.y = g;
          if (pk.vel.y < -3) {
            pk.vel.y *= -0.3;
            pk.vel.x *= 0.5;
            pk.vel.z *= 0.5;
          } else {
            pk.resting = true;
            pk.vel = null;
          }
        }
      }
    }
  },

  update(dt) {
    if (!list.length) return;
    const cam = G.camera;
    const cx = cam ? cam.position.x : 0;
    const cz = cam ? cam.position.z : 0;
    const now = G.time.now;
    for (let i = 0; i < list.length; i++) {
      const pk = list[i];
      const m = pk.model;
      if (!pk.alive || !m) continue;
      const dx = pk.pos.x - cx;
      const dz = pk.pos.z - cz;
      const near = dx * dx + dz * dz < 150 * 150;
      if (near !== pk.visibleFar) {
        pk.visibleFar = near;
        m.group.visible = near;
      }
      if (!near) continue;
      m.group.position.copy(pk.pos);
      m.body.position.y = 0.55 + Math.sin(now * 2.1 + pk.phase) * 0.08;
      m.body.rotation.y += dt * 1.1;
      const s = 1 + Math.sin(now * 3 + pk.phase) * 0.08;
      m.ring.scale.set(s, s, 1);
      const left = pk.life - pk.t;
      if (left < 6) m.group.visible = Math.sin(now * 12) > -0.2;
    }
  },

  /** stats() */
  stats() {
    return { count: list.length, persistent: list.filter((p) => p.persistent).length };
  },
};

function onDeath(e) {
  const ent = e && e.entity;
  const info = e && e.info;
  if (!ent || ent.type !== 'npc' || !ent.pos) return;
  const byPlayer = !!(info && (info.instigator === G.player || info.source === G.player));
  if (!byPlayer) return;
  const r = Math.random();
  if (r < 0.42) {
    const wealth = G.world && G.world.districtAt ? (G.world.districtAt(ent.pos.x, ent.pos.z) || {}).wealth || 0.4 : 0.4;
    const amount = Math.round((80 + Math.random() * 400 + wealth * 900) / 10) * 10;
    pickups.spawn('money', { x: ent.pos.x + (Math.random() - 0.5) * 0.8, y: ent.pos.y + 0.5, z: ent.pos.z + (Math.random() - 0.5) * 0.8 }, { amount, velocity: { x: (Math.random() - 0.5) * 1.5, y: 1.8, z: (Math.random() - 0.5) * 1.5 }, life: 90 });
  }
  if (ent.weapon && ent.weapon !== 'fist' && !(G.weapons && G.weapons.attachedTo && G.weapons.attachedTo(ent)) && Math.random() < 0.5) {
    const def = weaponDef(ent.weapon);
    if (def && def.ammo > 0) pickups.spawn('ammo', { x: ent.pos.x, y: ent.pos.y + 0.5, z: ent.pos.z }, { weapon: ent.weapon, amount: Math.round(def.ammo * 0.3), velocity: { x: (Math.random() - 0.5) * 1.5, y: 1.5, z: (Math.random() - 0.5) * 1.5 }, life: 90 });
  }
}

export default pickups;
