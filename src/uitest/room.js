// MUGEN CITY — UI test room (UIテストルーム): system `uitest` (G.uitest).
//
// Built only into `node build.mjs --uitest` (dist/uitest.html) and reachable in the dev build as
// dist/dev.html#uitest (src/main.js imports this module behind build-time constants). It turns the
// real game into a plain test area for comparing touch UIs by feel:
//   * boots straight into play at a quiet seaside apron of the port (ムゲン港): no title, no new
//     game flow, no hint cards, no story / mission / job prompts, no saving (the real save game is
//     never read or written);
//   * no police or wanted level, no traffic, pedestrians, animals or world events; daytime, clear;
//   * stations a short walk apart (stations.js): 車 (car + bicycle), 銃 (pistol, rifle, targets),
//     格闘 (bat, sparring partners), 店 (vending machine, money given), 水 (shore + boat), ヘリ
//     (helicopter on a pad), ガジェット (jetpack stand), 夜 (night toggle);
//   * the room's top bar (topbar.js) and the UI switcher with the concept skins (skins.js).
//
// API (also used by tools/uitest/run.mjs):
//   G.uitest.goto(placeId)        teleport to a station (on foot) and bring back missing props
//   G.uitest.reset()              every prop back, ammo / health / money refilled, on foot at the start
//   G.uitest.setNight(on), night  night ↔ day (21:30 / 11:00, the clock stands still)
//   G.uitest.setSkin(id), skin    'now' | 'A' | 'B' | 'C' | 'D'
//   G.uitest.state()              the skin state snapshot (state.js)
//   G.uitest.props()              what the stations hold right now (stations.count())
//   G.uitest.where(name)          {x, y, z} of a station piece (car bicycle boat heli pistol rifle bat
//                                 vending stand pad npc0..2 target0..2, or a 場所 id)
//   G.uitest.places               [{id, n, label, name, x, z, yaw}]

import { G, registerSystem, reportError } from '../core/game.js';
import { injectCSS } from '../ui/theme.js';
import { createStations, START, PLACES } from './stations.js';
import { createSkinManager } from './skins.js';
import { createTopBar } from './topbar.js';
import './skin_A.js';
import './skin_B.js';
import './skin_C.js';
import './skin_D.js';

const DAY_HOUR = 11;
const NIGHT_HOUR = 21.5;
const MONEY = 50000;
/** reserve rounds given on refill (not infinite: reloading must stay testable) */
const RESERVE = { pistol: 120, rifle: 240 };

const QUIET_CSS = `
#ui .mis-jobchip{display:none!important}
`;

function guard(what, fn) {
  try {
    return fn();
  } catch (err) {
    reportError(err, 'uitest', what);
    return undefined;
  }
}

function groundY(x, z) {
  const y = G.world && G.world.groundAt ? G.world.groundAt(x, z) : 0;
  return Number.isFinite(y) ? y : 0;
}

/** the world without its living background: no traffic, people, animals, police or events */
function quiet() {
  guard('quiet:traffic', () => G.traffic && G.traffic.setAmbient && G.traffic.setAmbient(false));
  guard('quiet:transit', () => G.transit && G.transit.setAmbient && G.transit.setAmbient(false));
  if (G.npcs) G.npcs.ambient = false;
  if (G.animals) G.animals.ambient = false;
  guard('quiet:police', () => G.police && G.police.setIgnorePlayer && G.police.setIgnorePlayer(true));
  if (G.worldEvents) {
    G.worldEvents.enabled = false;
    if (G.worldEvents.director) G.worldEvents.director.enabled = false;
  }
  if (G.activities) G.activities.spots = false;
  if (G.economy && G.economy.world) G.economy.world.hints = false;
  const sb = G.sandbox;
  if (sb && sb.cheats) {
    if (!sb.cheats.noWanted) sb.setCheat('noWanted', true);
    if (!sb.cheats.invisible) sb.setCheat('invisible', true);
    if (!sb.cheats.invincible) sb.setCheat('invincible', true);
  }
  if (G.police && G.police.wanted > 0 && G.police.clear) guard('quiet:wanted', () => G.police.clear());
}

const room = registerSystem({
  name: 'uitest',
  order: 99.5,
  runWhenPaused: true,

  places: PLACES,
  startSpot: START,
  stations: null,
  skins: null,
  bar: null,
  night: false,
  ready: false,
  _quietT: 0,

  init() {
    // the world starts in the room (player start, the start view the loading screen streams)
    if (G.world) G.world.spawnPoint = { x: START.x, y: groundY(START.x, START.z), z: START.z, yaw: START.yaw };
    // no save game: never read, never written (the real game's save stays untouched)
    if (G.save) {
      G.save.enabled = false;
      G.save.load = () => false;
      G.save.now = () => false;
      G.save.hasSave = () => false;
    }
    // no tutorial / hint cards, no starter car beside the spawn point
    if (G.ui) G.ui.hint = () => false;
    if (G.traffic) G.traffic.spawnStarter = () => null;
    // no mission givers, job depots ('仕事: …' rings and pins) or story autostart in the room:
    // the missions system's world tick is what places them
    if (G.missions) G.missions.update = () => {};
    injectCSS('uitest-quiet', QUIET_CSS);
    this.stations = createStations();
    G.events.on('game:ready', () => this._ready());
    // district banners (and the new-game welcome banner) would cover the HUD under test
    const holdBanners = () => guard('banners', () => G.ui && G.ui.holdAreaBanners && G.ui.holdAreaBanners('uitest', true));
    holdBanners();
    G.events.on('game:start', holdBanners);
  },

  start() {
    quiet();
    this._setHour(DAY_HOUR);
    guard('weather', () => {
      if (G.weather && G.weather.set) G.weather.set('clear', { instant: true, hold: 1e6 });
    });
  },

  _ready() {
    if (this.ready) return;
    this.ready = true;
    quiet();
    guard('stations', () => this.stations.spawnAll());
    this._refill();
    this.skins = createSkinManager();
    this.bar = createTopBar({ skins: this.skins, room: this });
    guard('skin', () => this.skins.restore());
  },

  update(dt) {
    if (!this.ready) return;
    const paused = G.time && G.time.paused;
    if (!paused) {
      guard('stations.update', () => this.stations.update(dt));
      this._radioOff();
      // other systems may switch things back on (settings, missions): keep the room quiet
      if ((this._quietT -= dt) <= 0) {
        this._quietT = 2;
        quiet();
        if (G.player && G.player.health < G.player.maxHealth * 0.5 && G.player.heal) G.player.heal(G.player.maxHealth);
        this._topUp();
      }
    }
    if (this.skins) this.skins.update(dt);
  },

  /**
   * Every vehicle in the room starts with its radio off: getting in never tunes a station, so the
   * HUD's station popup (it sits on top of the bottom controls, mid-screen with a concept skin)
   * does not cover the UI under test each time. The radio button still works while driving; a
   * vehicle left with the radio on starts quiet again next time.
   */
  _radioOff() {
    const list = G.vehicles && G.vehicles.list;
    if (!list) return;
    const pv = G.player ? G.player.vehicle : null;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (v !== pv && v.radioStation !== -1) v.radioStation = -1;
    }
  },

  _setHour(h) {
    guard('time', () => {
      if (G.sky && G.sky.setHour) G.sky.setHour(h);
      else if (G.time) G.time.setHour(h);
      if (G.time) G.time.dayLengthSec = 1e12;
    });
  },

  _refill() {
    guard('refill', () => {
      if (G.economy && G.economy.set) G.economy.set(MONEY, 'debug');
      const inv = G.inventory;
      if (inv && inv.weapons) {
        for (const id of inv.weapons) {
          if (id === 'fist') continue;
          const def = G.weapons && G.weapons.get ? G.weapons.get(id) : null;
          if (!def || !(def.ammo > 0)) continue;
          inv.addAmmo(id, RESERVE[id] || def.maxAmmo || def.ammo);
          inv.fillMag(id);
        }
      }
      if (inv && inv.has && inv.give && !inv.has('parachute')) inv.give('parachute', 1);
      const p = G.player;
      if (p) {
        if (p.heal) p.heal(p.maxHealth);
        else p.health = p.maxHealth;
        p.stamina = 1;
        p.oxygen = 1;
      }
      if (G.gadgets) G.gadgets.fuel = 1;
    });
  },

  /** the reserve of a picked-up gun never runs dry (the magazine and reloading stay real) */
  _topUp() {
    guard('topup', () => {
      const inv = G.inventory;
      if (!inv || !inv.weapons) return;
      for (const id of inv.weapons) {
        const def = G.weapons && G.weapons.get ? G.weapons.get(id) : null;
        if (!def || !(def.ammo > 0)) continue;
        const want = RESERVE[id] || def.maxAmmo || def.ammo;
        const have = inv.reserve(id);
        if (Number.isFinite(have) && have < want / 2) inv.addAmmo(id, want - have);
      }
      // a parachute is always carried (the game opens it with jump only when one is in the
      // inventory; opening it uses it up): heli → bail → parachute stays testable in every UI
      if (inv.has && inv.give && !inv.has('parachute')) inv.give('parachute', 1);
    });
  },

  /** goto(placeId) — teleport to a station on foot; missing props come back first */
  goto(id) {
    const pl = PLACES.find((p) => p.id === id);
    if (!pl) return false;
    const p = G.player;
    // out of any vehicle first: a vehicle the player was driving is then free, and brought back
    // like any other one driven off and left
    guard('goto.exit', () => {
      if (p && p.vehicle && p.exitVehicle) p.exitVehicle({ instant: true });
    });
    guard('goto.respawn', () => this.stations.respawnMissing());
    if (p) {
      guard('goto.teleport', () => {
        if (p.vehicle && p.exitVehicle) p.exitVehicle({ instant: true });
        p.teleport(pl.x, NaN, pl.z, pl.yaw);
        if (G.cameraRig && G.cameraRig.snap) G.cameraRig.snap();
      });
    }
    if (pl.night) this.setNight(true);
    this._refill();
    if (G.interaction && G.interaction.refresh) G.interaction.refresh();
    return true;
  },

  /** reset() — everything back: props, ammo, health, money; on foot at the start, by day */
  reset() {
    const p = G.player;
    guard('reset.player', () => {
      if (p && p.vehicle && p.exitVehicle) p.exitVehicle({ instant: true });
      if (p && (p.state === 'dead' || p.state === 'busted' || p.state === 'ragdoll') && p.respawn) p.respawn(null);
      if (G.gadgets && G.gadgets.current && G.gadgets.active && G.gadgets._deactivate) G.gadgets._deactivate();
    });
    guard('reset.respawn', () => this.stations.respawnMissing());
    if (p) {
      guard('reset.teleport', () => {
        p.teleport(START.x, NaN, START.z, START.yaw);
        if (p.state !== 'foot' && p.setState) p.setState('foot');
        if (G.cameraRig && G.cameraRig.snap) G.cameraRig.snap();
      });
    }
    this.setNight(false);
    this._refill();
    quiet();
    if (G.interaction && G.interaction.refresh) G.interaction.refresh();
    return true;
  },

  /** setNight(on) — night (21:30) or day (11:00); the clock stands still either way */
  setNight(on) {
    this.night = !!on;
    this._setHour(this.night ? NIGHT_HOUR : DAY_HOUR);
    if (this.bar) this.bar.syncNight();
    return this.night;
  },

  setSkin(id) {
    return this.skins ? this.skins.set(id) : false;
  },
  get skin() {
    return this.skins ? this.skins.current : 'now';
  },
  /** state() → the skin state snapshot (see state.js) */
  state() {
    return this.skins ? this.skins.state() : null;
  },
  /** where(name) → {x, y, z} of a station piece (see stations.where) */
  where(name) {
    return this.stations ? this.stations.where(name) : null;
  },
  /** props() → what the stations hold right now */
  props() {
    return this.stations ? this.stations.count() : null;
  },
});

export default room;
