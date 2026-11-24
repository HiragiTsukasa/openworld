// MUGEN CITY — economy (G.economy, ARCHITECTURE §16).
//
// FOUNDATION STUB — to be replaced by the `economy` module (keep the API). Working wallet:
// money with `money:change {money, delta, reason}` events, persisted in the save game.

import { G, registerSystem } from '../core/game.js';

const START_MONEY = 5000;
const changeEvent = { money: 0, delta: 0, reason: '' };

function emit(self, delta, reason) {
  changeEvent.money = self.money;
  changeEvent.delta = delta;
  changeEvent.reason = reason || '';
  G.events.emit('money:change', changeEvent);
}

export const economy = registerSystem({
  name: 'economy',
  order: 80,
  stub: true,

  /** current money in yen (integer, never negative) */
  money: START_MONEY,
  startMoney: START_MONEY,

  /**
   * add(n, reason?) → new balance. Adds (or with a negative n removes, clamped at 0) money.
   * @param {number} n
   * @param {string} [reason]
   * @returns {number}
   */
  add(n, reason) {
    const v = Math.round(Number(n) || 0);
    if (v === 0) return this.money;
    const before = this.money;
    this.money = Math.max(0, before + v);
    emit(this, this.money - before, reason);
    return this.money;
  },

  /**
   * spend(n, reason?) → true when the player could afford it (money is deducted).
   * @param {number} n
   * @param {string} [reason]
   * @returns {boolean}
   */
  spend(n, reason) {
    const v = Math.round(Number(n) || 0);
    if (v < 0) return false;
    if (v > this.money) return false;
    if (v === 0) return true;
    this.money -= v;
    emit(this, -v, reason);
    return true;
  },

  /**
   * canAfford(n) → boolean.
   * @param {number} n
   * @returns {boolean}
   */
  canAfford(n) {
    return (Number(n) || 0) <= this.money;
  },

  /**
   * set(n, reason?) — sets the balance directly (cheats, new game).
   * @param {number} n
   * @param {string} [reason]
   */
  set(n, reason) {
    const v = Math.max(0, Math.round(Number(n) || 0));
    const delta = v - this.money;
    if (delta === 0) return;
    this.money = v;
    emit(this, delta, reason || 'set');
  },

  init() {
    G.save.register('economy', {
      save: () => ({ money: this.money }),
      load: (d) => {
        if (d && Number.isFinite(d.money)) this.set(d.money, 'load');
      },
    });
    G.events.on('game:new', () => this.set(START_MONEY, 'new'));
  },
});

export default economy;
