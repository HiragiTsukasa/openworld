// MUGEN CITY — wanted system (G.police, ARCHITECTURE §15).
//
// FOUNDATION STUB — to be replaced by the `police` module (keep the API). Working wanted level
// (0..6) with `wanted:change {level, prev}` events: crimes of the player add heat, the level
// follows the heat, and without new crimes it goes pursuit → search → clear. No responders yet.

import * as THREE from 'three';
import { G, registerSystem } from '../core/game.js';

/** heat added per crime type (level n needs LEVEL_HEAT[n]) */
const CRIME_HEAT = {
  assault: 0.6, murder: 1.6, copAssault: 1.6, copKill: 2.6, gunfire: 0.7, carjack: 1.0, vehicleTheft: 0.6, hitAndRun: 0.8,
  propertyDamage: 0.3, explosion: 1.8, robbery: 1.6, trespass: 0.4, recklessDriving: 0.25, arson: 1.2, aircraftViolation: 2.2,
};
const LEVEL_HEAT = [0, 1, 2.2, 4, 6.5, 10, 15];
const PURSUIT_SEC = 14;
const SEARCH_SEC = 18;

const wantedEvent = { level: 0, prev: 0 };
const crimeEvent = { type: '', pos: null, severity: 1, victim: null, instigator: null };
const lastSeen = new THREE.Vector3();
let heat = 0;
let quiet = 0;
const warned = new Set();

function levelForHeat(h) {
  let level = 0;
  for (let i = 1; i < LEVEL_HEAT.length; i++) if (h >= LEVEL_HEAT[i]) level = i;
  return level;
}

export const police = registerSystem({
  name: 'police',
  order: 74,
  stub: true,

  /** wanted level 0..6 */
  level: 0,
  /** 'none' | 'pursuit' | 'search' */
  state: 'none',
  /** crime types → heat table (read only) */
  crimeTypes: Object.keys(CRIME_HEAT),
  /** responders in the field (none in the stub) */
  units: [],

  /**
   * reportCrime(type, pos, {severity=1, victim, instigator}) → wanted level afterwards. Emits
   * `crime {type, pos, severity, victim, instigator}`; crimes of the player (instigator omitted
   * or the player) raise the wanted level.
   * @param {string} type
   * @param {{x:number,y:number,z:number}} [pos]
   * @param {{severity?: number, victim?: object, instigator?: object}} [opts]
   * @returns {number}
   */
  reportCrime(type, pos, opts) {
    const o = opts || {};
    let base = CRIME_HEAT[type];
    if (base === undefined) {
      if (!warned.has(type)) {
        warned.add(type);
        console.warn('[MUGEN] police.reportCrime: unknown crime type "' + type + '"');
      }
      base = 0.5;
    }
    const severity = o.severity > 0 ? o.severity : 1;
    const p = pos || (G.player && G.player.pos) || null;
    crimeEvent.type = type;
    crimeEvent.pos = p;
    crimeEvent.severity = severity;
    crimeEvent.victim = o.victim || null;
    crimeEvent.instigator = o.instigator || G.player || null;
    G.events.emit('crime', crimeEvent);
    const byPlayer = !o.instigator || o.instigator === G.player;
    if (!byPlayer) return this.level;
    if (G.sandbox && G.sandbox.cheats && G.sandbox.cheats.noWanted) return this.level;
    heat = Math.min(LEVEL_HEAT[6] + 2, Math.max(heat, LEVEL_HEAT[this.level]) + base * severity);
    quiet = 0;
    if (p) lastSeen.set(p.x, p.y || 0, p.z);
    const level = Math.max(this.level, levelForHeat(heat));
    this._apply(level);
    if (this.level > 0) this._setState('pursuit');
    return this.level;
  },

  /**
   * setLevel(n) — sets the wanted level directly (0..6). Emits `wanted:change` when it changed.
   * @param {number} n
   */
  setLevel(n) {
    const level = Math.max(0, Math.min(6, Math.round(Number(n) || 0)));
    heat = LEVEL_HEAT[level];
    quiet = 0;
    this._apply(level);
    this._setState(level > 0 ? 'pursuit' : 'none');
  },

  /** clear() — wanted level 0, no search. */
  clear() {
    this.setLevel(0);
  },

  /**
   * bribe() → true when the player paid the bribe (¥2,000 per star) and the level was cleared.
   * @returns {boolean}
   */
  bribe() {
    if (this.level <= 0) return false;
    const cost = this.level * 2000;
    if (G.economy && !G.economy.spend(cost, 'bribe')) return false;
    this.clear();
    return true;
  },

  /**
   * isCop(entity) → true for police / army entities (faction based).
   * @param {object} entity
   * @returns {boolean}
   */
  isCop(entity) {
    return !!entity && (entity.faction === 'police' || entity.faction === 'army');
  },

  /** lastSeen → Vector3 where the player was last seen committing a crime. */
  lastSeen,

  _apply(level) {
    if (level === this.level) return;
    const prev = this.level;
    this.level = level;
    wantedEvent.level = level;
    wantedEvent.prev = prev;
    G.events.emit('wanted:change', wantedEvent);
    if (G.audio) G.audio.play(level > prev ? 'wanted_up' : level === 0 ? 'wanted_clear' : 'ui_notify');
    if (level === 0 && prev > 0 && G.ui && G.ready) G.ui.notify('手配が解除された', { type: 'good', icon: 'star' });
  },

  _setState(state) {
    if (state === this.state) return;
    this.state = state;
    const mm = G.ui && G.ui.minimap;
    if (!mm) return;
    if (state === 'search') mm.setSearchArea(lastSeen.x, lastSeen.z, 70 + this.level * 25);
    else mm.setSearchArea(null);
  },

  init() {
    G.events.on('game:new', () => this.clear());
    G.events.on('player:busted', () => this.clear());
  },

  fixedUpdate(dt) {
    if (this.level <= 0) return;
    quiet += dt;
    if (this.state === 'pursuit' && quiet > PURSUIT_SEC) this._setState('search');
    else if (this.state === 'search' && quiet > PURSUIT_SEC + SEARCH_SEC + this.level * 6) this.clear();
  },
});

export default police;
