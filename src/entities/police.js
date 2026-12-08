// MUGEN CITY — wanted system and law-enforcement response (G.police, ARCHITECTURE §15).
//
// police.js      system: public API, heat → wanted level 0..6, sight aggregation, pursuit /
//                search / cool-down, recognition (vehicle changes, resprays, hiding), episodes,
//                flavour (radio, news, stats), debug helpers.
// pol_crime.js   crime detection from events + reportCrime, incidents, witnesses (cops see at
//                once, civilians phone it in via the npc module, unseen crimes go unnoticed).
// pol_units.js   response director: cruisers, SWAT vans, APCs, tanks, helicopters, foot officers,
//                spawn out of sight, caps by quality, stand-down, wrecks, NPC-crime responses.
// pol_officer.js officer AI on foot (arrest at low levels, lethal force at high levels).
// pol_roadblock.js roadblocks + spike strips + level-6 walls on the predicted route.
// pol_shared.js  tables + shared state.
//
// See docs/api/police.md.

import * as THREE from 'three';
import { G, registerSystem, reportError } from '../core/game.js';
import { S, CRIME_HEAT, CRIME_FLOOR, LEVEL_HEAT, MAX_HEAT, COOLDOWN, BRIBE_FEE, CRIME_LABEL, levelForHeat, radio, d2, rnd, playerBody, isPoliceVehicle, resetStats, caps, isNight } from './pol_shared.js';
import { registerCrime, crimeTick, crimeInit, crimeReset, copSees } from './pol_crime.js';
import { officersTick, countOnFoot, spawnOfficer, removeOfficer } from './pol_officer.js';
import { unitsTick, unitsReset, standDownAll, adoptPatrol, npcResponse, spawnUnit, unitCounts, unitsSee, relocateUnits, suspectsList, spawnSuspect } from './pol_units.js';
import { roadblocksTick, roadblocksReset, placeRoadblock } from './pol_roadblock.js';

const wantedEvent = { level: 0, prev: 0 };
const stateEvent = { state: 'none', prev: 'none' };
const escapeEvent = { level: 0, time: 0 };
const _pp = new THREE.Vector3();
const PURSUIT_GRACE = 2.5; // s unseen before the police switch to searching
let lastPlayerX = NaN;
let lastPlayerZ = NaN;
let sightT = 0;
let ambientT = 0;
let searchDrawT = 0;
let wasCop = false;
let lastVehicle = null;
let paintT = 0;
let newsT = -999;

/** the player's visibility factor right now and why (indoors, bush, cloak, dive) */
function computeVisibility() {
  const P = G.player;
  S.hidden = '';
  S.vis = 1;
  if (!P || !P.pos) return;
  const v = P.vehicle;
  if (v && v.cloaked) {
    S.vis = 0;
    S.hidden = 'cloak';
    return;
  }
  const I = G.interiors;
  if (I && I.current) {
    S.vis = 0.22;
    S.hidden = 'indoors';
    return;
  }
  if (!v) {
    if (P.state === 'swim' && P.pos.y < (G.world && G.world.waterLevelAt ? G.world.waterLevelAt(P.pos.x, P.pos.z) : 0) - 1.2) {
      S.vis = 0.3;
      S.hidden = 'dive';
      return;
    }
    let cover = 0;
    try {
      cover = G.vegetation && G.vegetation.densityAt ? G.vegetation.densityAt(P.pos.x, P.pos.z) : 0;
    } catch (_) {
      cover = 0;
    }
    const biome = G.world && G.world.biomeAt ? G.world.biomeAt(P.pos.x, P.pos.z) : '';
    if (biome === 'urban' || biome === 'industrial') cover *= 0.3;
    if (P.crouching) cover = cover * 1.4 + 0.15;
    if (cover > 0.35) {
      S.vis = Math.max(0.3, 1 - cover * 0.8);
      S.hidden = 'bush';
    } else if (P.crouching) S.vis = 0.8;
  }
}

/** set state none / pursuit / search (minimap circle, events) */
function setState(st) {
  if (st === S.state) return;
  stateEvent.prev = S.state;
  stateEvent.state = st;
  S.state = st;
  police.state = st;
  const mm = G.ui && G.ui.minimap;
  if (st !== 'search') {
    S.search.active = false;
    if (mm && mm.setSearchArea) mm.setSearchArea(null);
  }
  G.events.emit('police:state', stateEvent);
}

function startSearch(x, z) {
  const sa = S.search;
  sa.active = true;
  sa.x = x;
  sa.z = z;
  sa.r = 55 + S.level * 18;
  sa.t = 0;
  S.unseen = 0;
  setState('search');
  drawSearch(true);
}

function drawSearch(force) {
  const mm = G.ui && G.ui.minimap;
  if (!mm || !mm.setSearchArea || !S.search.active) return;
  searchDrawT -= 1;
  if (!force && searchDrawT > 0) return;
  searchDrawT = 15;
  try {
    mm.setSearchArea(S.search.x, S.search.z, S.search.r);
  } catch (_) {
    /* ui unavailable */
  }
}

/** the player escaped: level → 0 */
function escaped() {
  const lvl = S.level;
  const dur = G.time.game - S.episodeStart;
  S.stats.escapes++;
  if (G.stats) {
    try {
      if (G.stats.inc) G.stats.inc('police_escapes', 1);
      if (G.stats.max) G.stats.max('wanted_max_escaped', lvl);
    } catch (_) {
      /* stats unavailable */
    }
  }
  radio('clear', S.lastKnown.x, S.lastKnown.z, null, true);
  if (G.ui && G.ui.notify && G.ready) G.ui.notify('警察を振り切った', { type: 'good', icon: 'star', sub: '手配レベル ' + lvl + ' から逃げ切った' });
  if (S.episodeMax >= 4 && G.news && G.news.post && G.time.game - newsT > 60) {
    newsT = G.time.game;
    G.news.post('警察、' + (S.episodeMax >= 5 ? '防衛隊まで投入した' : '大規模な') + '追跡の末に容疑者を見失う。市民に注意呼びかけ', 'crime');
  }
  escapeEvent.level = lvl;
  escapeEvent.time = dur;
  G.events.emit('police:escape', escapeEvent);
  police.clear();
}

export const police = registerSystem({
  name: 'police',
  order: 74,

  /** wanted level 0..6 (read; change with setLevel / clear / reportCrime) */
  level: 0,
  /** 'none' | 'pursuit' | 'search' */
  state: 'none',
  /** crime types (read only) */
  crimeTypes: Object.keys(CRIME_HEAT),
  /** crime labels in Japanese */
  crimeLabels: CRIME_LABEL,
  /** unit records in the field (read only): {id, kind, def, v, crew[], role, state, standing, ...} */
  units: S.units,
  /** officer records (read only): {npc, kind, mode, sees, unit, ...} */
  officers: S.officers,
  /** roadblock records (read only) */
  roadblocks: S.roadblocks,
  /** where the police last saw the player (Vector3, live) */
  lastKnown: S.lastKnown,
  /** alias of lastKnown (foundation stub name) */
  lastSeen: S.lastKnown,
  /** search area {x, z, r, active} (live) */
  search: S.search,

  /** accumulated heat (read only) */
  get heat() {
    return S.heat;
  },
  /** a unit sees the player right now */
  get sees() {
    return S.seen;
  },
  /** seconds of cool-down left before the level clears (search state), else 0 */
  get cooldownLeft() {
    if (S.state !== 'search') return 0;
    return Math.max(0, (COOLDOWN[S.level] || 20) - S.unseen);
  },
  /** setLocked level or null */
  get locked() {
    return S.locked;
  },
  /** the player is driving a police vehicle with no wanted level (vigilante hook) */
  get playerIsCop() {
    const P = G.player;
    const v = P && P.vehicle;
    return !!(v && v.driver === P && isPoliceVehicle(v) && S.level === 0);
  },
  /** why the player is hard to see right now: '' | 'indoors' | 'bush' | 'cloak' | 'dive' */
  get hidden() {
    return S.hidden;
  },

  /**
   * reportCrime(type, pos, {severity=1, victim, instigator, witness, direct, floor}) → wanted level.
   * Registers an incident and emits `crime` (once per incident). The player's crimes raise the
   * level only when the police know: a cop sees it (instant), a witness phones it in (`witness`
   * set: that NPC's report), an alarm, or a direct report (no `instigator`, or `direct: true`).
   * Crimes of NPCs (instigator = an NPC) bring a patrol. `floor` = minimum level once known.
   * @param {string} type
   * @param {{x:number,y:number,z:number}} [pos]
   * @param {{severity?:number, victim?:object, instigator?:object, witness?:object, direct?:boolean, floor?:number}} [opts]
   * @returns {number}
   */
  reportCrime(type, pos, opts) {
    try {
      registerCrime(type, pos, opts);
    } catch (err) {
      reportError(err, 'police', 'reportCrime');
    }
    return this.level;
  },

  /**
   * setLevel(n) — sets the wanted level directly (0..6); the police know where the player is.
   * Emits `wanted:change` when it changed. Ignored while a lock is set (see setLocked).
   * @param {number} n
   */
  setLevel(n) {
    const level = Math.max(0, Math.min(6, Math.round(Number(n) || 0)));
    if (S.locked !== null && level !== S.locked) return;
    S.heat = LEVEL_HEAT[level];
    S.unseen = 0;
    if (level > 0) {
      this._seenNow();
      this._apply(level);
      setState('pursuit');
    } else this.clear();
  },

  /** clear() — wanted level 0; units stand down and leave (despawn out of sight). */
  clear() {
    if (S.locked !== null && S.locked > 0) return;
    S.heat = 0;
    S.unseen = 0;
    S.seenVehicle = null;
    S.recog = 1;
    this._apply(0);
    setState('none');
    standDownAll();
    crimeReset();
  },

  /** reset() — clear() + every unit, officer and roadblock removed at once (teleports, tests, new game) */
  reset() {
    const lock = S.locked;
    S.locked = null;
    this.clear();
    S.locked = lock;
    unitsReset(true);
    roadblocksReset();
    for (let i = S.officers.length - 1; i >= 0; i--) removeOfficer(S.officers[i]);
  },

  /**
   * setLocked(level | null) — sandbox: hold the wanted level at `level` (0..6), or release the lock.
   * @param {number|null} level
   */
  setLocked(level) {
    if (level === null || level === undefined || level === false) {
      S.locked = null;
      return;
    }
    const l = Math.max(0, Math.min(6, Math.round(Number(level) || 0)));
    S.locked = null;
    if (l === 0) this.clear();
    else this.setLevel(l);
    S.locked = l;
  },

  /** setIgnorePlayer(b) — sandbox: crimes of the player are not counted (units already out stay) */
  setIgnorePlayer(b) {
    S.ignore = !!b;
    if (S.ignore) this.clear();
  },
  get ignorePlayer() {
    return S.ignore;
  },

  /** bribeFee() → ¥ to clear the current level (0 when not wanted) */
  bribeFee() {
    return BRIBE_FEE[S.level] || 0;
  },

  /**
   * bribe() → true when the player paid (fee by level, see bribeFee) and the level was cleared.
   * Refused while a cop is looking right at the player in pursuit at level ≥ 4.
   * @returns {boolean}
   */
  bribe() {
    if (S.level <= 0 || S.locked !== null) return false;
    if (S.level >= 4 && S.seen) {
      if (G.ui && G.ui.notify) G.ui.notify('追跡中は口利きできない', { type: 'bad', icon: 'star' });
      return false;
    }
    const fee = this.bribeFee();
    if (G.economy && typeof G.economy.spend === 'function' && !G.economy.spend(fee, 'bribe')) {
      if (G.ui && G.ui.notify) G.ui.notify('お金が足りない (¥' + fee.toLocaleString() + ')', { type: 'bad', icon: 'money' });
      return false;
    }
    S.stats.bribes++;
    G.events.emit('police:bribe', { fee, level: S.level });
    this.clear();
    if (G.ui && G.ui.notify) G.ui.notify('裏から手を回した。手配が取り消された', { type: 'good', icon: 'star', sub: '¥' + fee.toLocaleString() });
    return true;
  },

  /**
   * isCop(entity) → police / army people, police units' vehicles; the player while driving a
   * police vehicle with no wanted level (vigilante).
   * @param {object} entity
   * @returns {boolean}
   */
  isCop(entity) {
    if (!entity) return false;
    if (entity === G.player) return this.playerIsCop;
    if (entity.faction === 'police' || entity.faction === 'army' || entity._pol) return true;
    return entity.type === 'vehicle' && !!entity._polUnit;
  },

  /**
   * suspects() → [{entity, crime, pos, t, vehicle}] NPCs / vehicles the police want (NPC crimes,
   * fleeing suspects from spawnSuspect) — for the vigilante (取り締まり) missions. Reused array.
   */
  suspects() {
    return suspectsList();
  },

  /**
   * spawnSuspect({def, pos, kind}) → suspect record | null: a fleeing car with an armed gang
   * driver near the player (vigilante missions). Emits police:suspectDown {suspect, how} when
   * stopped (driver arrested / killed, car wrecked).
   */
  spawnSuspect(opts) {
    try {
      return spawnSuspect(opts || {});
    } catch (err) {
      reportError(err, 'police', 'spawnSuspect');
      return null;
    }
  },

  /**
   * spawnUnit(kind, opts) → unit | null — 'car' | 'police' | 'police_suv' | 'swat_van' | 'apc' |
   * 'tank' | 'heli' | 'attack' | 'foot' | 'roadblock'; opts {pos, yaw, role, level, crew}.
   * Sandbox / missions / tests. Units follow the current level (stand down at level 0 unless
   * `role: 'scripted'`).
   */
  spawnUnit(kind, opts) {
    try {
      if (kind === 'roadblock') return placeRoadblock(opts || {});
      return spawnUnit(kind, opts || {});
    } catch (err) {
      reportError(err, 'police', 'spawnUnit');
      return null;
    }
  },

  /** spawnOfficer(kind = 'officer', {pos, yaw, guard}) → officer record (debug / missions) */
  spawnOfficer(kind, opts) {
    return spawnOfficer(kind || 'officer', opts || {});
  },

  /** stats() → telemetry (spawned per kind, peaks, escapes, arrests, first response per level …) */
  stats() {
    const c = unitCounts();
    return {
      level: S.level, state: S.state, heat: Math.round(S.heat * 100) / 100, seen: S.seen, vis: S.vis, recog: S.recog, hidden: S.hidden,
      units: S.units.length, officers: S.officers.length, onFoot: countOnFoot(), veh: c.veh, air: c.air, block: c.block, roadblocks: S.roadblocks.length,
      caps: caps(), incidents: S.incidents.length, search: S.search.active ? { x: Math.round(S.search.x), z: Math.round(S.search.z), r: Math.round(S.search.r) } : null,
      unseen: Math.round(S.unseen * 10) / 10, cooldown: COOLDOWN[S.level] || 0, episode: S.episode,
      ...S.stats,
    };
  },

  // ---- internal hooks (pol_* files call these through G.police) --------------------------------

  /** a crime became known: heat, level, state */
  _know(type, severity, by, pos, floor) {
    if (S.ignore || (G.sandbox && G.sandbox.cheats && G.sandbox.cheats.noWanted)) return;
    const base = CRIME_HEAT[type] === undefined ? 0.5 : CRIME_HEAT[type];
    const wasWanted = S.level > 0;
    S.heat = Math.min(MAX_HEAT, Math.max(S.heat, LEVEL_HEAT[S.level]) + base * severity);
    let level = Math.max(S.level, levelForHeat(S.heat));
    if (severity >= 0.5) level = Math.max(level, CRIME_FLOOR[type] || 1);
    if (floor > 0) level = Math.max(level, floor);
    level = Math.min(6, level);
    if (S.locked !== null) level = S.locked;
    const P = G.player;
    if (by === 'cop' || by === 'direct' || by === 'guard') {
      this._seenNow();
      if (level > 0) setState('pursuit');
    } else if (pos) {
      // a phone call / alarm: the police know where it happened, not where the player is now
      if (!wasWanted || S.state !== 'pursuit') {
        S.lastKnown.set(pos.x, pos.y || 0, pos.z);
        S.lastVel.set(0, 0, 0);
        S.seenT = G.time.game - PURSUIT_GRACE;
        if (level > 0) startSearch(pos.x, pos.z);
      }
    }
    if (!wasWanted && level > 0) {
      S.episode++;
      S.episodeStart = G.time.game;
      S.episodeMax = 0;
      S.copsDown = 0;
      radio(by === 'cop' ? 'seen' : 'call', pos ? pos.x : P.pos.x, pos ? pos.z : P.pos.z, type, true);
    }
    this._apply(level);
  },

  /** the police see the player now */
  _seenNow() {
    const P = G.player;
    if (!P || !P.pos) return;
    S.seenT = G.time.game;
    S.lastKnown.copy(P.pos);
    const v = P.vehicle;
    const vel = v && v.velocity ? v.velocity : P.velocity;
    if (vel) S.lastVel.set(vel.x, 0, vel.z);
    S.seenVehicle = v || null;
    S.recog = 1;
    S.unseen = 0;
  },

  /** an NPC crime: officers near deal with it, else a patrol is sent */
  _npcCrime(inc, how) {
    try {
      npcResponse(inc, how);
    } catch (err) {
      reportError(err, 'police', 'npcResponse');
    }
  },

  /** an ambient patrol car saw the player: it joins the pursuit */
  _adoptPatrol(v) {
    try {
      adoptPatrol(v);
    } catch (err) {
      reportError(err, 'police', 'adoptPatrol');
    }
  },

  /** a vehicle got a new paint job: the police no longer recognise it */
  _respray(v) {
    if (S.level > 0 && v && v === S.seenVehicle && !S.seen) {
      S.recog = 0.45;
      S.seenVehicle = null;
      S.unseen += (COOLDOWN[S.level] || 20) * 0.35;
      if (G.ui && G.ui.notify) G.ui.notify('塗装を変えた。警察の目をごまかせそうだ', { type: 'good', icon: 'car' });
    }
  },

  _apply(level) {
    if (level === this.level) {
      S.level = level;
      return;
    }
    const prev = this.level;
    this.level = level;
    S.level = level;
    if (level > S.episodeMax) S.episodeMax = level;
    if (level > S.stats.maxLevel) S.stats.maxLevel = level;
    if (level > prev) {
      for (let l = prev + 1; l <= level; l++) {
        S.levelT[l] = G.time.game;
        S.responded[l] = false;
      }
    }
    wantedEvent.level = level;
    wantedEvent.prev = prev;
    G.events.emit('wanted:change', wantedEvent);
    if (G.audio) G.audio.play(level > prev ? 'wanted_up' : level === 0 ? 'wanted_clear' : 'ui_notify');
    if (level > prev && G.stats && G.stats.max) {
      try {
        G.stats.max('wanted_max', level);
      } catch (_) {
        /* stats unavailable */
      }
    }
    const P = G.player;
    const px = P && P.pos ? P.pos.x : 0;
    const pz = P && P.pos ? P.pos.z : 0;
    if (level > prev && prev > 0) {
      if (level === 3) radio('pursuit', px, pz, null, true);
      else if (level === 4) radio('swat', px, pz, null, true);
      else if (level === 5) radio('army', px, pz, null, true);
      else if (level === 6) radio('tank', px, pz, null, true);
    }
    if (level >= 4 && level > prev && G.news && G.news.post && G.time.game - newsT > 45) {
      newsT = G.time.game;
      G.news.post(level >= 6 ? '【速報】市街地に戦車が出動。前代未聞の追跡劇が続く' : level === 5 ? '【速報】防衛隊が出動、装甲車が市内を走行中' : '【速報】' + (G.world && G.world.districtAt && P ? ((G.world.districtAt(px, pz) || {}).name || '市内') : '市内') + 'で大規模なカーチェイス。特殊部隊も出動', 'crime');
    }
    if (level === 0 && prev > 0 && G.ui && G.ready && !this._quiet) G.ui.notify('手配が解除された', { type: 'good', icon: 'star' });
  },

  init() {
    crimeInit();
    // the fixer on the phone: the in-game way to bribe (optional ui API)
    const ph = G.phone;
    if (ph && typeof ph.addContact === 'function') {
      try {
        ph.addContact({
          id: 'fixer',
          name: '裏の弁護士 ゴトウ',
          icon: 'shield',
          color: '#2DE2E6',
          sub: '手配のもみ消し (手配度に応じて)',
          onCall: () => {
            const say = (t) => G.ui && G.ui.subtitle && G.ui.subtitle(t, { speaker: 'ゴトウ', duration: 3.2 });
            if (S.level <= 0) say('「今は何も困ってないだろう? 用がある時にかけてこい」');
            else if (S.locked !== null) say('「この件は大きすぎる。俺には無理だ」');
            else if (S.level >= 4 && S.seen) say('「追われてる最中じゃ手が出せん。まず撒いてこい」');
            else {
              const fee = this.bribeFee();
              if (this.bribe()) say('「¥' + fee.toLocaleString() + ' で話はつけた。しばらく大人しくしてろ」');
              else say('「¥' + fee.toLocaleString() + ' 用意してから電話しろ」');
            }
          },
        });
      } catch (err) {
        reportError(err, 'police', 'phone contact');
      }
    }
    G.events.on('game:new', () => this.reset());
    G.events.on('debug:resetState', () => {
      S.locked = null;
      S.ignore = false;
      S.blind = false;
      this.reset();
      resetStats();
    });
    G.events.on('player:busted', () => this.clear());
    G.events.on('player:died', () => {
      if (S.level > 0 && G.stats && G.stats.inc) G.stats.inc('police_deaths', 1);
      this.clear();
    });
    G.events.on('player:enterVehicle', (e) => {
      // a different car, unseen: the police are looking for the old one
      const v = e && e.vehicle;
      if (S.level > 0 && !S.seen && v && S.seenVehicle !== v && S.state === 'search') {
        S.recog = Math.min(S.recog, 0.6);
        S.unseen += (COOLDOWN[S.level] || 20) * 0.15;
      }
    });
    G.events.on('player:exitVehicle', () => {
      if (S.level > 0 && !S.seen && S.seenVehicle) S.recog = Math.min(S.recog, 0.8);
    });
    G.events.on('shop:respray', (e) => this._respray(e && e.vehicle));
    G.events.on('fasttravel:request', (e) => {
      if (e && S.level > 0 && !e.handled) {
        e.handled = true;
        if (G.ui && G.ui.notify) G.ui.notify('手配中はファストトラベルできない', { type: 'bad', icon: 'star' });
      }
    });
    if (G.debug && G.debug.register) {
      G.debug.register('policeStats', () => this.stats());
      G.debug.register('policeBlind', (b) => {
        S.blind = b !== false;
        return S.blind;
      });
      G.debug.register('policeInfo', () => ({
        level: S.level, state: S.state, heat: S.heat, seen: S.seen,
        units: S.units.map((u) => ({ id: u.id, kind: u.kind, def: u.def, state: u.state, standing: !!u.standing, dist: u.v && G.player ? Math.round(Math.hypot(u.v.pos.x - G.player.pos.x, u.v.pos.z - G.player.pos.z)) : -1, crew: u.crew.length })),
        officers: S.officers.map((o) => ({ kind: o.kind, mode: o.mode, sees: o.sees, alive: o.alive, seated: !!(o.npc && o.npc.vehicle) })),
        roadblocks: S.roadblocks.length,
      }));
      G.debug.register('policeRoadblock', (opts) => placeRoadblock(opts || {}));
    }
  },

  fixedUpdate(dt) {
    const P = G.player;
    S.t += dt;
    if (S.lineT > 0) S.lineT -= dt;
    if (S.megaT > 0) S.megaT -= dt;
    // teleport detection (player jumped far): units far behind go away at once
    if (P && P.pos) {
      if (Number.isFinite(lastPlayerX) && d2(lastPlayerX, lastPlayerZ, P.pos.x, P.pos.z) > 250 * 250) {
        try {
          relocateUnits();
        } catch (err) {
          reportError(err, 'police', 'relocate');
        }
      }
      lastPlayerX = P.pos.x;
      lastPlayerZ = P.pos.z;
    }
    // locked level holds
    if (S.locked !== null && S.level !== S.locked) {
      const l = S.locked;
      S.locked = null;
      if (l === 0) this.clear();
      else this.setLevel(l);
      S.locked = l;
    }
    try {
      crimeTick(dt);
    } catch (err) {
      reportError(err, 'police', 'crimeTick');
    }
    // player-as-cop (vigilante) edge
    const cop = this.playerIsCop;
    if (cop !== wasCop) {
      wasCop = cop;
      G.events.emit('police:vigilante', { on: cop });
      if (cop && G.ui && G.ui.hint) G.ui.hint('police_vigilante', 'パトカーに乗った。不審車両を追跡して取り締まろう (取り締まりモード)');
    }
    // sight + pursuit / search
    sightT -= dt;
    if (sightT <= 0) {
      sightT = 0.1;
      computeVisibility();
      if (S.level > 0) this._sight(0.1);
    }
    try {
      officersTick(dt);
    } catch (err) {
      reportError(err, 'police', 'officers');
    }
    try {
      unitsTick(dt);
    } catch (err) {
      reportError(err, 'police', 'units');
    }
    try {
      roadblocksTick(dt);
    } catch (err) {
      reportError(err, 'police', 'roadblocks');
    }
  },

  /** sight aggregation + pursuit / search / cool-down (10 Hz while wanted) */
  _sight(dt) {
    const P = G.player;
    if (!P || !P.pos || P.state === 'dead' || P.state === 'busted') {
      S.seen = false;
      return;
    }
    let seen = false;
    if (!S.blind && S.vis > 0) {
      for (let i = 0; i < S.officers.length && !seen; i++) {
        const o = S.officers[i];
        if (o.alive && o.sees && G.time.game - o.seeT < 0.6) {
          seen = true;
          S.spotter = o;
        }
      }
      if (!seen && unitsSee()) seen = true;
      if (!seen) {
        ambientT -= dt;
        if (ambientT <= 0) {
          ambientT = 0.5;
          const eye = copSees(P.pos.x, P.pos.y, P.pos.z, false);
          if (eye) {
            seen = true;
            if (eye.kind === 'patrol') adoptPatrol(eye.eye);
          }
        }
      }
    }
    // a responder right next to the player always notices (indoors / bushes only help at range)
    if (!seen && !S.blind && S.vis > 0) {
      for (let i = 0; i < S.officers.length; i++) {
        const o = S.officers[i];
        if (o.active && d2(o.npc.pos.x, o.npc.pos.z, P.pos.x, P.pos.z) < 3.5 * 3.5) {
          seen = true;
          break;
        }
      }
    }
    const was = S.seen;
    S.seen = seen;
    const now = G.time.game;
    if (seen) {
      this._seenNow();
      if (S.state !== 'pursuit') {
        if (S.state === 'search') radio('spotted', P.pos.x, P.pos.z, null, false);
        setState('pursuit');
      }
      // first response telemetry: a unit has eyes on the player
      for (let l = 1; l <= S.level; l++) {
        if (!S.responded[l]) {
          S.responded[l] = true;
          S.stats.firstResponse[l] = Math.round((now - S.levelT[l]) * 10) / 10;
        }
      }
      return;
    }
    if (was && !seen) S.seenT = now;
    if (S.state === 'pursuit' && now - S.seenT > PURSUIT_GRACE) {
      // lost: search around where the player was heading
      const lead = Math.min(2.5, Math.hypot(S.lastVel.x, S.lastVel.z) * 0.12);
      _pp.set(S.lastKnown.x + S.lastVel.x * lead, 0, S.lastKnown.z + S.lastVel.z * lead);
      startSearch(_pp.x, _pp.z);
      radio('lost', _pp.x, _pp.z, null, false);
    }
    if (S.state !== 'search') return;
    const sa = S.search;
    sa.t += dt;
    sa.r = Math.min(240 + S.level * 35, sa.r + (2.4 + S.level * 0.6) * dt);
    drawSearch(false);
    // cool-down: faster outside the search area, slower inside; hiding helps
    const inside = d2(P.pos.x, P.pos.z, sa.x, sa.z) < sa.r * sa.r;
    let rate = inside ? 0.65 : 1.5;
    if (S.hidden === 'indoors' || S.hidden === 'bush') rate *= 1.4;
    if (S.recog < 1) rate *= 1.25;
    if (isNight()) rate *= 1.1;
    // the first responders are still on their way: the trail does not go cold that fast
    if (now - (S.levelT[S.level] || 0) < 12) rate *= 0.5;
    S.unseen += dt * rate;
    if (S.locked === null && S.unseen >= (COOLDOWN[S.level] || 20)) escaped();
  },

  update(dt) {
    void dt;
    // respray at a paint shop (until the economy module emits vehicle:respray itself)
    const P = G.player;
    const v = P && P.vehicle;
    if (v !== lastVehicle) {
      lastVehicle = v;
      paintT = 0;
    }
    if (S.level > 0 && v && !S.seen && v === S.seenVehicle && Math.abs(v.speed || 0) < 1 && G.world && G.world.nearestPoi) {
      paintT += dt;
      if (paintT > 2.5) {
        paintT = -30;
        const poi = G.world.nearestPoi(v.pos.x, v.pos.z, 'paint_shop');
        if (poi && d2(poi.x, poi.z, v.pos.x, v.pos.z) < 18 * 18) this._respray(v);
      }
    } else if (paintT > 0) paintT = 0;
    void rnd;
    void playerBody;
  },
});

export default police;
