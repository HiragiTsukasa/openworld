// MUGEN CITY — radio stations (G.radio, ARCHITECTURE §17).
//
// FOUNDATION STUB — to be replaced by the `audio` module (keep the API). Station bookkeeping
// only (no music yet): the `radio` button cycles stations while the player drives.
//
//   G.radio.stations  [{id, name, genre}]      G.radio.current  station | null (off)
//   G.radio.setStation(i | null), G.radio.next(), G.radio.prev(), G.radio.index (-1 = off)

import { G, registerSystem } from '../core/game.js';

const STATIONS = [
  { id: 'mugen_fm', name: 'ムゲンFM', genre: 'シティポップ' },
  { id: 'neon_wave', name: 'ネオンウェーブ', genre: 'シンセウェーブ' },
  { id: 'umikaze', name: 'うみかぜラジオ', genre: 'チル' },
  { id: 'tekkotsu', name: 'テッコツロック', genre: 'ロック' },
  { id: 'yoake', name: 'よあけジャズ', genre: 'ジャズ' },
  { id: 'denpa808', name: 'デンパ808', genre: 'エレクトロ' },
];

export const radio = registerSystem({
  name: 'radio',
  order: 21,
  stub: true,

  stations: STATIONS,
  /** index of the playing station, -1 = off */
  index: -1,
  /** the playing station or null */
  current: null,

  /** setStation(i | null) — tunes to station i (wraps), null / -1 switches the radio off. */
  setStation(i) {
    const n = STATIONS.length;
    const idx = i === null || i === undefined || i < 0 || !Number.isFinite(i) ? -1 : ((i | 0) % n + n) % n;
    if (idx === this.index) return;
    this.index = idx;
    this.current = idx < 0 ? null : STATIONS[idx];
    G.events.emit('radio:change', { station: this.current, index: idx });
  },

  /** next() → the new station (null = off; "off" is one step of the cycle). */
  next() {
    this.setStation(this.index + 1 >= STATIONS.length ? null : this.index + 1);
    return this.current;
  },

  /** prev() → the new station (null = off). */
  prev() {
    this.setStation(this.index < 0 ? STATIONS.length - 1 : this.index - 1 < 0 ? null : this.index - 1);
    return this.current;
  },

  update() {
    const p = G.player;
    if (!p || !p.vehicle || p.seat !== 0 || !G.input.btn('radio').pressed) return;
    const s = this.next();
    if (G.ui) G.ui.notify(s ? 'ラジオ: ' + s.name + '(' + s.genre + ')' : 'ラジオ: オフ', { icon: 'radio', duration: 2 });
  },
});

export default radio;
