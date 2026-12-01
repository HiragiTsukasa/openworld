// MUGEN CITY — statistics & achievements (G.stats, ARCHITECTURE §16).
//
// FOUNDATION STUB — to be replaced by the `economy` module (keep the API). Working counters and
// an unlock set, persisted in the save game; a few counters are fed from canonical events.

import { G, registerSystem } from '../core/game.js';

const values = Object.create(null);
const unlocked = new Set();

export const stats = registerSystem({
  name: 'stats',
  order: 83,
  stub: true,

  /**
   * inc(key, n=1) → new value.
   * @param {string} key
   * @param {number} [n]
   * @returns {number}
   */
  inc(key, n = 1) {
    const v = (values[key] || 0) + (Number(n) || 0);
    values[key] = v;
    return v;
  },

  /**
   * get(key) → number (0 for unknown keys).
   * @param {string} key
   * @returns {number}
   */
  get(key) {
    return values[key] || 0;
  },

  /**
   * set(key, value) / max(key, value) — direct write / keep the larger value (records).
   */
  set(key, value) {
    values[key] = Number(value) || 0;
  },
  max(key, value) {
    const v = Number(value) || 0;
    if (!(values[key] >= v)) values[key] = v;
    return values[key];
  },

  /** all() → plain object copy of every counter. */
  all() {
    return Object.assign({}, values);
  },

  /**
   * unlock(achievementId, {title}?) → true when it was newly unlocked (shows a toast).
   * @param {string} id
   * @param {{title?: string}} [opts]
   * @returns {boolean}
   */
  unlock(id, opts) {
    if (!id || unlocked.has(id)) return false;
    unlocked.add(id);
    if (G.ui && G.ready) G.ui.notify('実績解除: ' + ((opts && opts.title) || id), { type: 'good', icon: 'trophy' });
    if (G.audio) G.audio.play('level_up');
    return true;
  },

  /** isUnlocked(id) → boolean; `achievements` → array of unlocked ids. */
  isUnlocked(id) {
    return unlocked.has(id);
  },
  get achievements() {
    return Array.from(unlocked);
  },

  init() {
    G.save.register('stats', {
      save: () => ({ values: Object.assign({}, values), unlocked: Array.from(unlocked) }),
      load: (d) => {
        if (!d) return;
        for (const k in values) delete values[k];
        if (d.values) for (const k in d.values) values[k] = Number(d.values[k]) || 0;
        unlocked.clear();
        if (Array.isArray(d.unlocked)) d.unlocked.forEach((id) => unlocked.add(id));
      },
    });
    const ev = G.events;
    ev.on('player:died', () => this.inc('deaths'));
    ev.on('player:busted', () => this.inc('busted'));
    ev.on('player:enterVehicle', () => this.inc('vehiclesEntered'));
    ev.on('vehicle:destroyed', () => this.inc('vehiclesDestroyed'));
    ev.on('explosion', () => this.inc('explosions'));
    ev.on('mission:complete', () => this.inc('missionsCompleted'));
    ev.on('money:change', (e) => {
      if (e.delta > 0 && e.reason !== 'load' && e.reason !== 'new') this.inc('moneyEarned', e.delta);
      else if (e.delta < 0) this.inc('moneySpent', -e.delta);
    });
    ev.on('death', (e) => {
      if (e.entity && e.entity.type === 'npc') this.inc('npcsDowned');
    });
    ev.on('game:new', () => {
      for (const k in values) delete values[k];
      unlocked.clear();
    });
  },

  fixedUpdate(dt) {
    const p = G.player;
    if (!p || !p.velocity) return;
    const sp = Math.hypot(p.velocity.x, p.velocity.z);
    if (sp < 0.2) return;
    if (p.state === 'vehicle') values.distanceDriven = (values.distanceDriven || 0) + sp * dt;
    else if (p.state === 'foot') values.distanceWalked = (values.distanceWalked || 0) + sp * dt;
  },
});

export default stats;
