// MUGEN CITY — traffic stage 2: system `transit` (order 72.5, G.transit). Owns the public
// transport and the ambient air / sea traffic:
//
//   G.transit.taxi  — taxi rides (trf_taxi.js)
//   G.transit.bus   — bus lines, stops, boarding (trf_bus.js)
//   G.transit.rail  — ムゲン環状線 monorail (trf_rail.js)
//   G.transit.air   — scheduled flights, parked aircraft, helicopters, light planes (trf_air.js)
//   G.transit.sea   — boat lanes, ferry (trf_sea.js)
//
// Ambient rail / air / sea run outside test mode; tests call G.transit.setAmbient(true).
// Imported by traffic.js (no manifest line needed).

import { G, registerSystem, reportError } from '../core/game.js';
import { NavLights } from './trf_tutil.js';
import { Taxi } from './trf_taxi.js';
import { Bus } from './trf_bus.js';
import { Rail } from './trf_rail.js';
import { Air } from './trf_air.js';
import { Sea } from './trf_sea.js';

function safe(fn, what) {
  try {
    fn();
  } catch (err) {
    reportError(err, 'transit', what);
  }
}

export const transit = registerSystem({
  name: 'transit',
  order: 72.5,
  taxi: Taxi,
  bus: Bus,
  rail: Rail,
  air: Air,
  sea: Sea,
  navLights: NavLights,
  ambient: true,

  /** setAmbient(on) — trains, flights, helicopters, boats and the ferry */
  setAmbient(on) {
    this.ambient = !!on;
    safe(() => Rail.setEnabled(on), 'rail enable');
    safe(() => Air.setEnabled(on), 'air enable');
    safe(() => Sea.setEnabled(on), 'sea enable');
  },

  init() {
    this.ambient = !(G.flags && G.flags.test);
    safe(() => Taxi.init(), 'taxi init');
    safe(() => Air.init && Air.init(), 'air init');
    safe(() => Sea.init && Sea.init(), 'sea init');
    G.events.on('player:teleport', () => safe(() => this._jump(), 'jump'));
    if (G.debug && G.debug.register) G.debug.register('transit', () => this.stats());
  },

  start() {
    if (this.ambient) this.setAmbient(true);
  },

  _jump() {
    // nothing kept per position yet (trains / flights are global); hooks for subsystems
    if (Sea.onJump) Sea.onJump();
  },

  fixedUpdate(dt) {
    safe(() => Rail.fixedUpdate(dt), 'rail fixed');
    safe(() => Air.fixedUpdate(dt), 'air fixed');
    safe(() => Sea.fixedUpdate && Sea.fixedUpdate(dt), 'sea fixed');
  },

  update(dt) {
    safe(() => Taxi.update(dt), 'taxi');
    safe(() => Bus.update(dt), 'bus');
    safe(() => Rail.update(dt), 'rail');
    safe(() => Air.update(dt), 'air');
    safe(() => Sea.update(dt), 'sea');
    safe(() => NavLights.update(), 'navlights');
  },

  /** clear() — removes everything this system spawned (lines / tracks stay built) */
  clear() {
    safe(() => Taxi.clear(), 'taxi clear');
    safe(() => Bus.clear(), 'bus clear');
    safe(() => Rail.clear(), 'rail clear');
    safe(() => Air.clear(), 'air clear');
    safe(() => Sea.clear(), 'sea clear');
  },

  stats() {
    return {
      ambient: this.ambient,
      taxi: { ride: Taxi.ride ? Taxi.ride.phase : null, calling: !!Taxi.calling, stands: Taxi.stands.length },
      bus: Bus.stats(),
      rail: Rail.stats(),
      air: Air.stats ? Air.stats() : null,
      sea: Sea.stats ? Sea.stats() : null,
      navLights: NavLights.stats(),
    };
  },
});

export default transit;
