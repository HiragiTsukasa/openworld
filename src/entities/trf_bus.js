// MUGEN CITY — traffic stage 2: bus lines (helper of the `transit` system).
//
// Lines are chained from the city's bus_stop POIs (loops of 4–7 stops, 250–1100 m apart). Every
// AI bus (ambient or spawned here) is adopted onto the line whose stop is nearest ahead and drives
// stop to stop in `goto` mode: it pulls in on the kerb lane, opens the kerb-side doors, waiting
// passengers walk to the front door and board (they then sit inside as NPC occupants), someone
// may alight from the rear door, the doors close and it leaves for the next stop.
// While a bus dwells the player can board for a flat fare (「バスに乗る ¥220」) and ride as a
// passenger (announcements as subtitles); the bus can still be stolen through vphys' 奪う.
//
// API (G.transit.bus): lines, buses, fare, build(), adopt(v), spawn(lineIdx?, stopIdx?),
// managed(v), clear().

import { G, reportError } from '../core/game.js';
import { ensureDriver, seatExtra } from './trf_occupants.js';

const FARE = 220;
const WALK_SPEED = 1.35;
const MAX_WALKERS = 6;

const _lp = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };

function bubble(e, text, sec) {
  if (e && G.ui && G.ui.speechBubble) G.ui.speechBubble(e, text, sec || 3);
}

function playerOn(v) {
  return !!(G.player && G.player.vehicle === v);
}

function busInteractions(player) {
  const list = this._trfGI ? this._trfGI(player) : [];
  if (!list || list !== this._ia) return list;
  const b = this._trfBus;
  if (!b || b.phase !== 'dwell' || !player || player.vehicle || this.wrecked) return list;
  if (this.freeSeat && this.freeSeat(true) < 0) return list;
  if (!this._trfBoardIt) {
    const v = this;
    this._trfBoardIt = { id: 'bus_board', label: 'バスに乗る ¥' + FARE, icon: 'bus', priority: 7, action: () => Bus.board(v) };
  }
  this._trfBoardIt.enabled = !G.economy || !G.economy.canAfford || G.economy.canAfford(FARE);
  list.unshift(this._trfBoardIt);
  return list;
}

export const Bus = {
  lines: [],
  /** managed buses {vehicle, line, idx, phase 'drive'|'dwell'|'leave', t, dwell, boarded} */
  buses: [],
  fare: FARE,
  walkers: [],
  built: false,
  _spawnT: 6,

  /** build() — chains bus_stop POIs into loop lines (lazy, once) */
  build() {
    if (this.built) return this.lines;
    const W = G.world;
    const R = G.roads;
    if (!W || !W.pois || !R || !R.nearestLane) return this.lines;
    this.built = true;
    const stops = [];
    for (const p of W.pois) {
      if (p.type !== 'bus_stop' || !Number.isFinite(p.x)) continue;
      const nl = R.nearestLane(p.x, p.z, 22);
      if (!nl || !nl.lane || nl.lane.traffic === false || nl.lane.type === 'expressway') continue;
      const s = Math.max(4, Math.min(nl.lane.length - 4, nl.s));
      R.lanePoint(nl.lane, s, _lp);
      stops.push({ poi: p, name: String(p.name || 'バス停').replace(/^バス停\s*/, ''), x: p.x, y: Number.isFinite(p.y) ? p.y : _lp.y, z: p.z, ax: _lp.x, ay: _lp.y, az: _lp.z, yaw: Math.atan2(_lp.dx, _lp.dz), lane: nl.lane, s, waiting: null, lastBus: -1e9 });
    }
    // greedy chains
    const used = new Uint8Array(stops.length);
    stops.sort((a, b) => a.x + a.z * 0.37 - (b.x + b.z * 0.37));
    let no = 1;
    const COLORS = ['#2DE2E6', '#FF3D71', '#FFD23F', '#7CFF6B', '#B68CFF', '#FF9F43'];
    for (let i = 0; i < stops.length; i++) {
      if (used[i]) continue;
      const chain = [i];
      used[i] = 1;
      let cur = i;
      while (chain.length < 7) {
        let best = -1;
        let bs = Infinity;
        for (let j = 0; j < stops.length; j++) {
          if (used[j]) continue;
          const d = Math.hypot(stops[j].x - stops[cur].x, stops[j].z - stops[cur].z);
          if (d < 220 || d > 1100) continue;
          const score = Math.abs(d - 520);
          if (score < bs) {
            bs = score;
            best = j;
          }
        }
        if (best < 0) break;
        used[best] = 1;
        chain.push(best);
        cur = best;
      }
      if (chain.length < 3) continue;
      const st = chain.map((k) => stops[k]);
      const line = { id: 'bus' + no, no, name: no + '系統 ' + st[0].name + '・' + st[st.length - 1].name + ' 循環', color: COLORS[(no - 1) % COLORS.length], stops: st };
      for (const s of st) s.line = line;
      this.lines.push(line);
      no++;
    }
    return this.lines;
  },

  managed(v) {
    for (let i = 0; i < this.buses.length; i++) if (this.buses[i].vehicle === v) return this.buses[i];
    return null;
  },

  /** adopt(vehicle) — puts an AI bus on the line whose stop is nearest ahead */
  adopt(v, lineHint, idxHint) {
    if (!v || !v.ai || this.managed(v)) return null;
    this.build();
    let line = lineHint || null;
    let idx = idxHint >= 0 ? idxHint : -1;
    if (!line) {
      const fx = Math.sin(v.yaw);
      const fz = Math.cos(v.yaw);
      let bd = 900;
      for (const ln of this.lines) {
        for (let k = 0; k < ln.stops.length; k++) {
          const s = ln.stops[k];
          const dx = s.ax - v.pos.x;
          const dz = s.az - v.pos.z;
          const d = Math.hypot(dx, dz);
          const ahead = (dx * fx + dz * fz) / (d || 1);
          const score = d * (ahead > 0.2 ? 1 : 2.5);
          if (d > 25 && score < bd) {
            bd = score;
            line = ln;
            idx = k;
          }
        }
      }
    }
    if (!line) return null;
    if (idx < 0) idx = 0;
    const b = { vehicle: v, line, idx, phase: 'drive', t: 0, dwell: 0, boarded: 0, alighted: 0, routeT: 0 };
    this.buses.push(b);
    v._trfBus = b;
    if (!v._trfGI && typeof v.getInteractions === 'function') {
      v._trfGI = v.getInteractions;
      v.getInteractions = busInteractions;
    }
    this._goNext(b);
    return b;
  },

  /** spawn(lineIdx?, stopIdx?) → vehicle: a bus out of sight upstream of a stop of the line */
  spawn(lineIdx, stopIdx, opts) {
    this.build();
    if (!this.lines.length || !G.traffic) return null;
    const line = this.lines[(lineIdx | 0) % this.lines.length];
    const k = stopIdx >= 0 ? stopIdx % line.stops.length : 0;
    const st = line.stops[k];
    const R = G.roads;
    // walk back along the approach lane to start ~80 m before the stop
    let lane = st.lane;
    let s = st.s - (opts && opts.back > 0 ? opts.back : 80);
    while (s < 5 && lane && lane.prev && lane.prev.length) {
      const pl = R.lanes ? R.lanes[lane.prev[0]] : null;
      if (!pl) break;
      lane = pl;
      s += pl.length;
    }
    s = Math.max(3, Math.min(lane.length - 3, s));
    const v = G.traffic.spawnAI('bus', { lane, s, mode: 'goto', rail: !(opts && opts.physics), keep: !!(opts && opts.keep), speed: 6 });
    if (!v) return null;
    return this.adopt(v, line, k) ? v : v;
  },

  _goNext(b) {
    const v = b.vehicle;
    const d = v.ai;
    if (!d) return;
    const st = b.line.stops[b.idx];
    b.phase = 'drive';
    b.t = 0;
    d.setMode('goto');
    d.setDest(st.ax, st.az, { onArrive: () => this._arrive(b) });
    if (playerOn(v) && G.ui && G.ui.subtitle) G.ui.subtitle('次は ' + st.name + '、' + st.name + 'です。', { speaker: b.line.no + '系統', duration: 4 });
  },

  _arrive(b) {
    if (b.phase !== 'drive') return;
    const v = b.vehicle;
    b.phase = 'dwell';
    b.t = 0;
    b.dwell = 7 + Math.random() * 3;
    b.boarded = 0;
    b.alighted = 0;
    const st = b.line.stops[b.idx];
    st.lastBus = G.time ? G.time.now : 0;
    if (v.ai) v.ai.setMode('stop');
    if (v.setIndicator) v.setIndicator(-1);
    this._doors(v, b.dwell + 2);
    if (G.audio) G.audio.play('door_open', { pos: v.pos, volume: 0.6, pitch: 0.8 });
    if (playerOn(v) && G.ui && G.ui.subtitle) G.ui.subtitle(st.name + 'です。お降りの方はお忘れ物のないように。', { speaker: b.line.no + '系統', duration: 4 });
    // passengers on the kerb board, someone gets off
    this._alight(b);
    G.events.emit('bus:stop', { bus: b, vehicle: v, stop: st });
  },

  _doors(v, hold) {
    const ds = v.model && v.model.doors ? v.model.doors : [];
    let any = false;
    for (let i = 0; i < ds.length; i++) {
      if (ds[i].side === 'left' || ds[i].side === undefined) {
        v.openDoor(i, hold);
        any = true;
      }
    }
    if (!any) for (let i = 0; i < ds.length; i++) v.openDoor(i, hold);
  },

  /** board(vehicle) — the player pays the flat fare and takes a seat */
  board(v) {
    const b = v && v._trfBus;
    const p = G.player;
    if (!b || !p || p.vehicle) return false;
    const E = G.economy;
    if (E && E.spend && !E.spend(FARE, 'bus')) {
      if (G.ui) G.ui.notify('お金が足りません', { type: 'bad', icon: 'yen' });
      return false;
    }
    try {
      ensureDriver(v.ai);
    } catch (_) {
      /* no driver model */
    }
    const seat = v.freeSeat ? v.freeSeat(true) : 1;
    if (seat < 0 || !p.enterVehicle(v, seat, { passenger: true })) {
      if (E && E.add) E.add(FARE, 'refund');
      return false;
    }
    b.dwell = Math.max(b.dwell, b.t + 3);
    if (G.ui && G.ui.notify) G.ui.notify(b.line.name, { icon: 'bus', sub: '運賃 ¥' + FARE, type: 'money' });
    if (G.stats && G.stats.inc) G.stats.inc('busRides', 1);
    G.events.emit('bus:board', { bus: b, vehicle: v });
    return true;
  },

  update(dt) {
    this.build();
    for (let i = this.buses.length - 1; i >= 0; i--) {
      const b = this.buses[i];
      const v = b.vehicle;
      if (!v || v.alive === false || !v.body || !v.ai || v.wrecked || (v.driver && v.driver.type === 'player')) {
        this._drop(i);
        continue;
      }
      b.t += dt;
      if (b.phase === 'drive') {
        // a stale route (blocked / lost): re-request now and then
        if (b.t > 240) this._next(b);
        else if (v.ai.mode !== 'goto' && !v.ai.react && v.ai.mode !== 'flee') this._goNext(b);
      } else if (b.phase === 'dwell') {
        this._board(b, dt);
        if (b.t > b.dwell && !this._walkersBusy(b) && !(G.player && G.player.entering)) {
          b.phase = 'leave';
          b.t = 0;
          if (v.setIndicator) v.setIndicator(1);
          if (G.audio) G.audio.play('door_close', { pos: v.pos, volume: 0.6, pitch: 0.8 });
          if (playerOn(v) && G.ui && G.ui.subtitle) G.ui.subtitle('発車します。ご注意ください。', { speaker: b.line.no + '系統', duration: 3 });
        }
      } else if (b.phase === 'leave') {
        if (b.t > 1.4) {
          if (v.setIndicator) v.setIndicator(0);
          this._next(b);
        }
      }
    }
    this._walkTick(dt);
    // keep a bus coming to the stops around the player
    this._spawnT -= dt;
    if (this._spawnT <= 0) {
      this._spawnT = 14;
      this._feed();
    }
  },

  _next(b) {
    b.idx = (b.idx + 1) % b.line.stops.length;
    this._goNext(b);
  },

  _drop(i) {
    const b = this.buses[i];
    this.buses.splice(i, 1);
    const v = b.vehicle;
    if (v) {
      v._trfBus = null;
      if (v._trfGI) {
        v.getInteractions = v._trfGI;
        delete v._trfGI;
      }
    }
    for (const w of this.walkers) if (w.bus === b) w.bus = null;
  },

  _feed() {
    if (!G.traffic || !G.traffic.ambient || !this.lines.length) return;
    const p = G.player;
    if (!p || p.vehicle) return;
    let near = null;
    let nd = 90;
    for (const ln of this.lines) {
      for (const st of ln.stops) {
        const d = Math.hypot(st.x - p.pos.x, st.z - p.pos.z);
        if (d < nd) {
          nd = d;
          near = st;
        }
      }
    }
    if (!near) return;
    for (const b of this.buses) {
      if (b.line === near.line && Math.hypot(b.vehicle.pos.x - near.x, b.vehicle.pos.z - near.z) < 600) return;
    }
    if (G.time && G.time.now - near.lastBus < 60) return;
    const k = near.line.stops.indexOf(near);
    this.spawn(this.lines.indexOf(near.line), k, { back: 180 });
  },

  // ---- passengers ------------------------------------------------------------------------------

  _waiting(st, b) {
    if (st.waiting) return st.waiting;
    const n = (Math.random() * 3.2) | 0;
    st.waiting = [];
    const v = b.vehicle;
    // kerb direction: from the lane point to the stop
    const kx = st.x - st.ax;
    const kz = st.z - st.az;
    const kl = Math.hypot(kx, kz) || 1;
    for (let i = 0; i < n && this.walkers.length < MAX_WALKERS; i++) {
      const along = (i - 1) * 1.1;
      const x = st.x + Math.sin(st.yaw) * along - (kx / kl) * 0.2;
      const z = st.z + Math.cos(st.yaw) * along - (kz / kl) * 0.2;
      const w = this._walker(x, st.y, z, Math.atan2(-kx, -kz), (st.poi.id || 1) * 13 + i);
      if (!w) break;
      w.kind = 'wait';
      w.stop = st;
      st.waiting.push(w);
    }
    void v;
    return st.waiting;
  },

  _board(b, dt) {
    const v = b.vehicle;
    const st = b.line.stops[b.idx];
    const camD = G.camera ? Math.hypot(G.camera.position.x - v.pos.x, G.camera.position.z - v.pos.z) : 0;
    if (camD > 110) return;
    const list = b.t < 0.3 ? this._waiting(st, b) : st.waiting || [];
    // front door (model +X = vehicle left = kerb side)
    const L = v.def.dims ? v.def.dims.length : 10;
    const W = v.def.dims ? v.def.dims.width : 2.5;
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    const lx = fz; // left vector (+X model) = (cos yaw, -sin yaw)
    const lz = -fx;
    const doorX = v.pos.x + fx * (L * 0.5 - 1.3) + lx * (W * 0.5 + 0.45);
    const doorZ = v.pos.z + fz * (L * 0.5 - 1.3) + lz * (W * 0.5 + 0.45);
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      if (w.kind !== 'wait' && w.kind !== 'board') continue;
      if (w.kind === 'wait' && b.t > 0.8 + i * 1.3) {
        w.kind = 'board';
        w.bus = b;
      }
      if (w.kind === 'board') {
        w.tx = doorX;
        w.tz = doorZ;
        if (Math.hypot(w.x - doorX, w.z - doorZ) < 0.5) {
          // stepped in: becomes a seated passenger near the camera
          w.kind = 'gone';
          b.boarded++;
          const seat = v.freeSeat ? v.freeSeat(true) : -1;
          if (seat > 0 && v.ai) {
            try {
              seatExtra(v.ai, seat, w.preset, w.seed);
            } catch (err) {
              reportError(err, 'transit', 'bus seat');
            }
          }
        }
      }
    }
    void dt;
  },

  _alight(b) {
    const v = b.vehicle;
    const d = v.ai;
    if (!d || !d.occ || !d.occ.list || Math.random() < 0.35) return;
    const camD = G.camera ? Math.hypot(G.camera.position.x - v.pos.x, G.camera.position.z - v.pos.z) : 0;
    if (camD > 90) return;
    // a seated passenger (not the driver) steps out of the rear door and walks off
    for (const e of d.occ.list) {
      const seat = v.seatOf ? v.seatOf(e) : -1;
      if (seat <= 0) continue;
      const L = v.def.dims ? v.def.dims.length : 10;
      const W = v.def.dims ? v.def.dims.width : 2.5;
      const fx = Math.sin(v.yaw);
      const fz = Math.cos(v.yaw);
      const x = v.pos.x - fx * (L * 0.1) + fz * (W * 0.5 + 0.4);
      const z = v.pos.z - fz * (L * 0.1) - fx * (W * 0.5 + 0.4);
      const preset = e.preset || (e.character && e.character.preset) || 'civilian';
      try {
        if (typeof e.exitVehicle === 'function' && !e.fallback) e.exitVehicle({ instant: true });
        if (v.seatOf(e) >= 0) v.exit(e, { instant: true });
        if (G.npcs && G.npcs.despawn && !e.fallback) G.npcs.despawn(e);
        else if (e.fallback && e.character) {
          e.alive = false;
          if (e.character.group.parent) e.character.group.parent.remove(e.character.group);
          e.character.dispose && e.character.dispose();
        }
      } catch (_) {
        /* occupant already gone */
      }
      const w = this._walker(x, v.pos.y, z, v.yaw + Math.PI / 2, (v.seed || 3) + 71, typeof preset === 'string' ? preset : 'civilian');
      if (w) {
        w.kind = 'leave';
        w.tx = x + fz * 5 + fx * 3;
        w.tz = z - fx * 5 + fz * 3;
        w.life = 9;
        b.alighted++;
      }
      break;
    }
  },

  _walkersBusy(b) {
    for (const w of this.walkers) if (w.bus === b && w.kind === 'board') return true;
    return false;
  },

  _walker(x, y, z, yaw, seed, preset) {
    const C = G.characters;
    if (!C || !C.create || !G.scene || this.walkers.length >= MAX_WALKERS) return null;
    let pr = preset;
    if (!pr && C.presetFor) {
      try {
        const dist = G.world && G.world.districtAt ? G.world.districtAt(x, z) : null;
        pr = C.presetFor({ district: dist, wealth: dist ? dist.wealth : 0.5, hour: G.time ? G.time.hour : 12 }, seed >>> 0);
      } catch (_) {
        pr = 'civilian';
      }
    }
    let ch = null;
    try {
      ch = C.create({ preset: pr || 'civilian', seed: seed >>> 0 });
    } catch (err) {
      reportError(err, 'transit', 'bus walker');
      return null;
    }
    if (!ch || !ch.group) return null;
    const gy = G.world && G.world.groundAt ? G.world.groundAt(x, z, y + 1) : y;
    ch.group.position.set(x, Number.isFinite(gy) ? gy : y, z);
    ch.group.rotation.y = yaw;
    ch.setState('idle');
    G.scene.add(ch.group);
    const w = { ch, x, z, y: ch.group.position.y, yaw, tx: x, tz: z, kind: 'wait', life: 120, bus: null, preset: pr, seed };
    this.walkers.push(w);
    return w;
  },

  _walkTick(dt) {
    const ws = this.walkers;
    for (let i = ws.length - 1; i >= 0; i--) {
      const w = ws[i];
      w.life -= dt;
      const far = G.camera ? Math.hypot(G.camera.position.x - w.x, G.camera.position.z - w.z) > 160 : false;
      if (w.kind === 'gone' || w.life <= 0 || far) {
        this._freeWalker(i);
        continue;
      }
      const dx = w.tx - w.x;
      const dz = w.tz - w.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.08) {
        const sp = Math.min(d / Math.max(dt, 1e-3), WALK_SPEED);
        w.x += (dx / d) * sp * dt;
        w.z += (dz / d) * sp * dt;
        let dy = Math.atan2(dx, dz) - w.yaw;
        dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        w.yaw += dy * Math.min(1, dt * 8);
        if (w.ch.state !== 'walk') w.ch.setState('walk');
        w.ch.setParams && w.ch.setParams({ speed: sp });
      } else if (w.ch.state !== 'idle') w.ch.setState('idle');
      const gy = G.world && G.world.groundAt ? G.world.groundAt(w.x, w.z, w.y + 1) : w.y;
      if (Number.isFinite(gy)) w.y = gy;
      w.ch.group.position.set(w.x, w.y, w.z);
      w.ch.group.rotation.y = w.yaw;
      w.ch.update(dt);
    }
  },

  _freeWalker(i) {
    const w = this.walkers[i];
    this.walkers.splice(i, 1);
    if (w.stop && w.stop.waiting) {
      const k = w.stop.waiting.indexOf(w);
      if (k >= 0) w.stop.waiting.splice(k, 1);
      if (!w.stop.waiting.length) w.stop.waiting = null;
    }
    try {
      if (w.ch.group.parent) w.ch.group.parent.remove(w.ch.group);
      w.ch.dispose && w.ch.dispose();
    } catch (_) {
      /* disposed */
    }
  },

  clear() {
    for (let i = this.buses.length - 1; i >= 0; i--) this._drop(i);
    for (let i = this.walkers.length - 1; i >= 0; i--) this._freeWalker(i);
    for (const ln of this.lines) for (const st of ln.stops) st.waiting = null;
  },

  stats() {
    let dwell = 0;
    for (const b of this.buses) if (b.phase === 'dwell') dwell++;
    return { lines: this.lines.length, buses: this.buses.length, dwell, walkers: this.walkers.length };
  },
};
