// MUGEN CITY — traffic stage 2: taxi rides (helper of the `transit` system).
//
// * Any AI taxi offers 「タクシーに乗る」 (its getInteractions is wrapped while it is ours), taxi
//   stands (taxi_stand POIs) offer 「タクシーを呼ぶ」, and the phone has a ムゲン交通 contact.
// * Boarding seats the player in the back; the destination comes from the map waypoint or a POI
//   list (G.ui.listPanel), then ふつう / 急いで (×1.5 fare, reckless driving) / スキップ (fade,
//   the taxi is moved near the destination and the clock advances).
// * The AI driver drives in `goto` mode; the meter charges by distance through G.economy.
// * The driver kicks the player out on threats (aiming / shooting in the cab, wanted ≥ 2, heavy
//   damage) and flees; a panicking driver flees with the player aboard.
//
// API (also G.transit.taxi): hail(v), call(pos?), ride, fareFor(m, hurry), skip(), hurry(),
// cancel(), open(dest?) — see docs/api/traffic.md.

import { G, reportError } from '../core/game.js';
import { ensureDriver } from './trf_occupants.js';

const BASE_FARE = 500;
const PER_M = 0.42;
const HURRY_K = 1.5;
const CALL_RANGE = 260;

const STAND_R = 140;

const meterEl = { root: null, dest: null, dist: null, fare: null, hurry: null, skip: null };

function fmtYen(n) {
  return '¥' + Math.round(n).toLocaleString('ja-JP');
}

function fmtDist(m) {
  return m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m / 10) * 10 + ' m';
}

function bubble(e, text, sec, style) {
  if (!e || !G.ui || !G.ui.speechBubble) return;
  try {
    G.ui.speechBubble(e, text, sec || 3, style ? { style } : undefined);
  } catch (_) {
    /* ui missing */
  }
}

function notify(text, opts) {
  if (G.ui && G.ui.notify) G.ui.notify(text, opts);
}

/** who speaks for a vehicle (its driver NPC, else the vehicle) */
function speaker(v) {
  return v && v.driver && v.driver.type !== 'player' && v.driver.pos ? v.driver : v;
}

function isTaxi(v) {
  return !!(v && v.def && (v.def.id === 'taxi' || (v.def.flags && v.def.flags.taxi)));
}

// shared wrapper installed on taxis: vphys interactions + 「タクシーに乗る」
function taxiInteractions(player) {
  const list = this._trfGI ? this._trfGI(player) : [];
  // only extend the vehicle's own reused array (never a shared empty constant)
  if (!list || list !== this._ia) return list;
  const T = Taxi;
  if (T.ride || !this.ai || this.wrecked || !player || player.vehicle) return list;
  if (this.driver && this.driver.type === 'player') return list;
  if (!this._trfHailIt) {
    const v = this;
    this._trfHailIt = { id: 'taxi_hail', label: 'タクシーに乗る', icon: 'taxi', priority: 7, action: () => T.hail(v) };
  }
  // the hail replaces 乗る / 奪う as the obvious choice (奪う stays available in the list)
  list.unshift(this._trfHailIt);
  return list;
}

// taxi stand entities (created near the player only)
function standInteractions() {
  if (!this._it) {
    const e = this;
    this._it = [{ id: 'taxi_call', label: 'タクシーを呼ぶ', icon: 'taxi', priority: 4, action: () => Taxi.call({ x: e.pos.x, z: e.pos.z }, e.poi) }];
  }
  this._it[0].enabled = !Taxi.ride && !Taxi.calling;
  return this._it;
}

export const Taxi = {
  /** active ride {vehicle, driver, dest {x, z, name}, hurry, meter (m), fare (¥), phase, t} | null */
  ride: null,
  /** a taxi on its way to a stand / the player {vehicle, pos, t} | null */
  calling: null,
  stands: [],
  baseFare: BASE_FARE,
  perMetre: PER_M,
  _wrapT: 0,
  _standT: 0,

  fareFor(m, hurry) {
    return Math.round((BASE_FARE + Math.max(0, m) * PER_M) * (hurry ? HURRY_K : 1) / 10) * 10;
  },

  init() {
    G.events.on('player:exitVehicle', (e) => {
      const r = this.ride;
      if (r && e && e.vehicle === r.vehicle) this._left();
    });
    G.events.on('vehicle:despawn', (e) => {
      const v = e && e.vehicle;
      if (this.ride && this.ride.vehicle === v) this._end('gone');
      if (this.calling && this.calling.vehicle === v) this.calling = null;
    });
    G.events.on('stimulus', (s) => {
      const r = this.ride;
      if (!r || !s || r.phase === 'kick') return;
      const p = G.player;
      if ((s.kind === 'aim' || s.kind === 'gunfire' || s.kind === 'melee') && s.source === p) this.kick('threat');
      else if ((s.kind === 'gunfire' || s.kind === 'explosion') && s.pos && Math.hypot(s.pos.x - r.vehicle.pos.x, s.pos.z - r.vehicle.pos.z) < 40 && r.phase === 'pick') this.kick('danger');
    });
    G.events.on('weapon:fire', (e) => {
      if (this.ride && e && e.shooter === G.player) this.kick('threat');
    });
    G.events.on('player:died', () => this.ride && this._end('died'));
    // phone contact (optional ui API)
    const ph = G.phone;
    if (ph && typeof ph.addContact === 'function') {
      try {
        ph.addContact({ id: 'taxi', name: 'ムゲン交通タクシー', icon: 'taxi', color: '#FFD23F', sub: '24時間配車', onCall: () => this.call(null, null, true) });
      } catch (err) {
        reportError(err, 'transit', 'taxi contact');
      }
    }
  },

  /** wrap an AI taxi so the player can hail it */
  adopt(v) {
    if (!v || v._trfGI || typeof v.getInteractions !== 'function') return;
    v._trfGI = v.getInteractions;
    v.getInteractions = taxiInteractions;
  },

  release(v) {
    if (!v || !v._trfGI) return;
    v.getInteractions = v._trfGI;
    delete v._trfGI;
  },

  /** hail(vehicle) — board an AI taxi as a passenger and pick a destination */
  hail(v) {
    const p = G.player;
    if (!v || !p || this.ride || p.vehicle || v.wrecked || !v.ai) return false;
    const d = v.ai;
    if (G.police && G.police.level >= 2) {
      bubble(speaker(v), 'お巡りに追われてる客はお断りだよ！', 3, 'angry');
      d.setMode('flee', p);
      return false;
    }
    // stop, show a face at the wheel, then sit in the back
    d.setMode('stop');
    v._trfKeep = true;
    try {
      ensureDriver(d);
    } catch (err) {
      reportError(err, 'transit', 'taxi driver');
    }
    let seat = -1;
    for (let i = v.seats.length - 1; i >= 1; i--) {
      if (!v.seats[i].occupant) {
        seat = i;
        break;
      }
    }
    if (seat < 0) {
      bubble(speaker(v), 'すみません、満席です', 2.5);
      d.setMode('taxi');
      return false;
    }
    if (!p.enterVehicle(v, seat, { passenger: true })) {
      d.setMode('taxi');
      return false;
    }
    if (this.calling && this.calling.vehicle === v) this.calling = null;
    this.ride = { vehicle: v, driver: d, dest: null, hurry: false, meter: 0, fare: 0, phase: 'pick', t: 0, lx: v.pos.x, lz: v.pos.z, est: 0, kickT: 0, persona: d.persona, panel: null, road: null };
    v._trfRide = true;
    bubble(speaker(v), 'いらっしゃいませ。どちらまで？', 3);
    if (G.audio) G.audio.play('door_close', { pos: v.pos, volume: 0.5 });
    // let the door animation start before the list opens
    this._openT = 0.6;
    G.events.emit('taxi:board', this.ride);
    return true;
  },

  /** destinations: waypoint + notable POIs sorted by distance */
  destinations() {
    const out = [];
    const v = this.ride ? this.ride.vehicle : G.player;
    const px = v ? v.pos.x : 0;
    const pz = v ? v.pos.z : 0;
    const mm = G.ui && G.ui.minimap;
    const wp = mm && mm.waypoint;
    if (wp && Number.isFinite(wp.x)) out.push({ x: wp.x, z: wp.z, name: 'ウェイポイント', icon: 'flag', cat: 'wp', d: Math.hypot(wp.x - px, wp.z - pz) });
    const W = G.world;
    const pois = W && W.pois ? W.pois : [];
    const WANT = {
      safehouse: ['拠点', 'home'], hospital: ['施設', 'hospital'], police_station: ['施設', 'police'], train_station: ['観光', 'train'], airport_terminal: ['観光', 'plane'],
      stadium: ['観光', 'stadium'], ferris_wheel: ['観光', 'ferris'], shrine: ['観光', 'torii'], temple: ['観光', 'pagoda'], onsen: ['観光', 'onsen'], beach: ['観光', 'beach'],
      marina: ['観光', 'boat'], pier: ['観光', 'pier'], casino: ['店', 'dice'], car_dealer: ['店', 'car'], mod_garage: ['店', 'wrench'], gun_shop: ['店', 'w_pistol'],
      clothing_shop: ['店', 'shirt'], hotel: ['施設', 'bed'], bar: ['店', 'glass'], restaurant: ['店', 'bowl'], arcade: ['店', 'gamepad'], viewpoint: ['観光', 'binoculars'],
      lighthouse: ['観光', 'lighthouse'], observatory: ['観光', 'telescope'], gym: ['店', 'dumbbell'], bank: ['施設', 'bank'],
    };
    for (let i = 0; i < pois.length; i++) {
      const p = pois[i];
      const w = WANT[p.type];
      if (!w || !Number.isFinite(p.x)) continue;
      const dd = Math.hypot(p.x - px, p.z - pz);
      if (dd < 120) continue;
      // reachable by road (not on islands without roads)
      if (G.roads && G.roads.nearestLane && !G.roads.nearestLane(p.x, p.z, 120)) continue;
      out.push({ x: p.x, z: p.z, name: p.name, icon: w[1], cat: w[0], d: dd, poi: p });
    }
    out.sort((a, b) => (a.cat === 'wp' ? -1 : b.cat === 'wp' ? 1 : a.d - b.d));
    return out;
  },

  /** opens the destination list (called after boarding) */
  open() {
    const r = this.ride;
    if (!r || !G.ui || !G.ui.listPanel) {
      // no list UI: go to the waypoint or cancel
      const ds = this.destinations();
      if (r && ds.length && ds[0].cat === 'wp') this.go(ds[0], false);
      else if (r) this.cancel();
      return;
    }
    const all = this.destinations();
    const mk = (cat) =>
      all
        .filter((d) => !cat || d.cat === cat || (cat === '主要' && (d.cat === 'wp' || d.cat === '観光' || d.cat === '拠点')))
        .slice(0, 40)
        .map((d, i) => ({
          id: 'd' + i + '_' + Math.round(d.x) + '_' + Math.round(d.z),
          label: d.name,
          sub: fmtDist(d.d * 1.25) + (d.cat === 'wp' ? ' ・ マップの目的地' : ''),
          icon: d.icon,
          price: this.fareFor(d.d * 1.25, false),
          action: () => {
            this._chosen = d;
          },
          detail: false,
        }));
    const tabs = [
      { id: '主要', label: '主要' },
      { id: '拠点', label: '拠点' },
      { id: '店', label: 'お店' },
      { id: '施設', label: '施設' },
      { id: '観光', label: '観光' },
    ];
    this._chosen = null;
    let handle = null;
    try {
      handle = G.ui.listPanel({
        title: 'どちらまで？',
        sub: '初乗り ' + fmtYen(BASE_FARE) + ' ・ 距離制',
        icon: 'taxi',
        items: mk('主要'),
        tabs,
        onTab: (tab) => mk(tab.id),
        closeOnSelect: true,
        actionLabel: '行く',
        onClose: () => {
          r.panel = null;
          const d = this._chosen;
          this._chosen = null;
          if (this.ride !== r || r.phase !== 'pick') return;
          if (d) this._askHow(d);
          else this.cancel();
        },
      });
    } catch (err) {
      reportError(err, 'transit', 'taxi list');
    }
    r.panel = handle;
    if (!handle) this.cancel();
  },

  _askHow(d) {
    const r = this.ride;
    if (!r) return;
    const est = d.d * 1.25;
    const choices = [
      { label: 'ふつうに', sub: '約 ' + fmtYen(this.fareFor(est, false)), icon: 'taxi', action: () => this.go(d, false) },
      { label: '急いで！', sub: '約 ' + fmtYen(this.fareFor(est, true)) + ' ・ 荒い運転', icon: 'speed', action: () => this.go(d, true) },
      { label: 'スキップ', sub: '約 ' + fmtYen(this.fareFor(est, false)) + ' ・ 到着まで早送り', icon: 'skip_next', action: () => this.go(d, false, true) },
    ];
    if (G.ui && G.ui.dialog) {
      try {
        const pr = G.ui.dialog({ title: d.name, speaker: '運転手', text: d.name + 'ですね。どう行きましょう？', icon: 'taxi', choices });
        if (pr && pr.then) {
          pr.then((i) => {
            if (this.ride === r && r.phase === 'pick' && (i === -1 || i === undefined)) this.go(d, false);
          });
        }
        return;
      } catch (err) {
        reportError(err, 'transit', 'taxi dialog');
      }
    }
    this.go(d, false);
  },

  /** go(dest {x, z, name}, hurry, skip) — start driving */
  go(dest, hurry, skip) {
    const r = this.ride;
    if (!r || !dest) return false;
    const v = r.vehicle;
    const d = v.ai;
    if (!d) return false;
    r.dest = { x: dest.x, z: dest.z, name: dest.name || '目的地' };
    r.phase = 'ride';
    if (r.panel && r.panel.close) {
      // chosen from elsewhere (script / phone): close the list without cancelling
      const pnl = r.panel;
      r.panel = null;
      try {
        pnl.close();
      } catch (_) {
        /* already closed */
      }
    }
    r.est = Math.hypot(dest.x - v.pos.x, dest.z - v.pos.z) * 1.25;
    // the driver heads for the kerb nearest the destination (the POI itself sits inside its lot:
    // driving straight at it would leave the road and hit the lot's trees / walls)
    r.road = this._roadPoint(v.pos.x, v.pos.z, r.dest);
    this.setHurry(hurry);
    d.setMode('goto');
    d.setDest(r.road.x, r.road.z, { onArrive: () => this._arrive() });
    bubble(speaker(v), hurry ? '飛ばしますよ、つかまって！' : 'かしこまりました。', 2.5);
    this._meter(true);
    if (G.ui && G.ui.objective) G.ui.objective('目的地: ' + r.dest.name, { sub: 'タクシー' });
    G.events.emit('taxi:start', r);
    if (skip) this.skip();
    return true;
  },

  setHurry(on) {
    const r = this.ride;
    if (!r) return;
    r.hurry = !!on;
    const d = r.vehicle.ai;
    if (!d) return;
    if (on) {
      d.setPersona('reckless');
      d.speedFactor = 1.45;
      d.aggression = 0.85;
    } else {
      d.setPersona(r.persona && r.persona !== 'reckless' ? r.persona : 'calm');
      d.speedFactor = 1;
      d.aggression = 0.3;
    }
    this._meterRefresh();
  },

  hurry() {
    const r = this.ride;
    if (!r || r.phase !== 'ride') return;
    this.setHurry(!r.hurry);
    bubble(speaker(r.vehicle), r.hurry ? '了解、飛ばします！' : '安全運転でいきます。', 2);
  },

  /** skip() — fade out, move the taxi near the destination, advance the clock, fade in */
  skip() {
    const r = this.ride;
    if (!r || r.phase !== 'ride' || r.skipping) return false;
    r.skipping = true;
    const fade = G.ui && G.ui.fade ? G.ui.fade(true, 0.6) : null;
    const doIt = () => {
      try {
        this._skipNow();
      } catch (err) {
        reportError(err, 'transit', 'taxi skip');
      }
      r.skipping = false;
      if (G.ui && G.ui.fade) G.ui.fade(false, 0.6);
    };
    if (fade && fade.then) fade.then(doIt, doIt);
    else doIt();
    return true;
  },

  _skipNow() {
    const r = this.ride;
    if (!r || !r.dest || this.ride !== r) return;
    const v = r.vehicle;
    const d = v.ai;
    const R = G.roads;
    if (!r.road) r.road = this._roadPoint(v.pos.x, v.pos.z, r.dest);
    const dx = r.road.x;
    const dz = r.road.z;
    let len = Math.hypot(dx - v.pos.x, dz - v.pos.z) * 1.3;
    let path = null;
    try {
      path = R && R.findPath ? R.findPath(v.pos.x, v.pos.z, dx, dz) : null;
    } catch (_) {
      path = null;
    }
    if (path && path.length > 0) len = path.length;
    // a lane point ~45 m before the kerb point, on the kerb point's own lane (never beyond the
    // junction before it: a red light there could hold the taxi for most of a minute)
    let px = NaN;
    let pz = NaN;
    let yaw = v.yaw;
    const nlEnd = R && R.nearestLane ? R.nearestLane(dx, dz, 12) : null;
    if (nlEnd && nlEnd.lane && Number.isFinite(nlEnd.s)) {
      const o = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
      R.lanePoint(nlEnd.lane, Math.max(1, Math.min(nlEnd.s - 45, nlEnd.lane.length - 1)), o);
      px = o.x;
      pz = o.z;
      yaw = Math.atan2(o.dx, o.dz);
    } else if (path && path.points && path.points.length > 2) {
      const pts = path.points;
      let acc = 0;
      let k = pts.length - 1;
      while (k > 0 && acc < 45) {
        acc += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z);
        k--;
      }
      px = pts[k].x;
      pz = pts[k].z;
      const nx = pts[Math.min(pts.length - 1, k + 1)];
      yaw = Math.atan2(nx.x - px, nx.z - pz);
    } else if (R && R.nearestLane) {
      const nl = R.nearestLane(dx, dz, 150);
      if (nl && nl.lane) {
        const s = Math.max(0, Math.min(nl.s - 40, nl.s));
        const o = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
        R.lanePoint(nl.lane, s, o);
        px = o.x;
        pz = o.z;
        yaw = Math.atan2(o.dx, o.dz);
      }
    }
    if (!Number.isFinite(px)) {
      px = dx;
      pz = dz;
    }
    if (G.chunks && G.chunks.ensureLoadedAround) {
      try {
        G.chunks.ensureLoadedAround(px, pz);
      } catch (_) {
        /* streaming catches up */
      }
    }
    // clear the spot, then move
    if (G.traffic && G.traffic.clearNear) G.traffic.clearNear({ x: px, z: pz }, 12);
    v.setTransform(px, NaN, pz, yaw);
    if (d) {
      d.acquire(40);
      d.setMode('goto');
      d.setDest(dx, dz, { onArrive: () => this._arrive() });
    }
    r.lx = px;
    r.lz = pz;
    r.meter = Math.max(r.meter, len);
    // the clock moves on by the time the drive would have taken (avg 11 m/s)
    const T = G.time;
    if (T && typeof T.setHour === 'function') {
      const hourSec = (T.dayLengthSec || 1440) / 24;
      const dh = len / 11 / hourSec;
      T.setHour((T.hour + Math.min(6, dh)) % 24);
    }
    G.events.emit('taxi:skip', r);
    this._meterRefresh();
  },

  /**
   * _roadPoint(fromX, fromZ, dest) → {x, z}: the point on the road network where the taxi stops
   * for `dest` — the end of the road route from (fromX, fromZ) (a lane point beside the lot),
   * else the nearest lane point, else the destination itself.
   */
  _roadPoint(fromX, fromZ, dest) {
    const R = G.roads;
    try {
      const path = R && R.findPath ? R.findPath(fromX, fromZ, dest.x, dest.z) : null;
      const pts = path && path.points;
      if (pts && pts.length) {
        const e = pts[pts.length - 1];
        if (Number.isFinite(e.x) && Math.hypot(e.x - dest.x, e.z - dest.z) < 160) return { x: e.x, z: e.z };
      }
      const nl = R && R.nearestLane ? R.nearestLane(dest.x, dest.z, 160) : null;
      if (nl && Number.isFinite(nl.x)) return { x: nl.x, z: nl.z };
    } catch (_) {
      /* no road data: head straight there */
    }
    return { x: dest.x, z: dest.z };
  },

  _arrive() {
    const r = this.ride;
    if (!r || r.phase !== 'ride') return;
    r.phase = 'arrived';
    r.t = 0;
    const v = r.vehicle;
    if (v.ai) v.ai.setMode('stop');
    v.setIndicator && v.setIndicator(2);
    const fare = Math.max(this.fareFor(r.meter, r.hurry), BASE_FARE);
    r.fare = fare;
    const E = G.economy;
    let paid = fare;
    if (E && E.canAfford && !E.canAfford(fare)) {
      paid = Math.max(0, E.money || 0);
      if (paid > 0) E.spend(paid, 'taxi');
      bubble(speaker(v), '足りないじゃないですか…今回だけですよ。', 3.5, 'angry');
    } else if (E && E.spend) {
      E.spend(fare, 'taxi');
      bubble(speaker(v), '着きましたよ。' + fmtYen(fare) + 'です。ありがとうございました！', 3.5);
    }
    r.paid = paid;
    if (G.stats && G.stats.inc) G.stats.inc('taxiRides', 1);
    notify('タクシー料金 ' + fmtYen(paid), { icon: 'taxi', type: 'money' });
    G.events.emit('taxi:arrive', r);
  },

  /** kick(reason) — the driver stops and throws the player out, then flees */
  kick(reason) {
    const r = this.ride;
    if (!r || r.phase === 'kick') return;
    const lines = { threat: 'ひっ…！降りてくれ！今すぐ！', wanted: '警察沙汰はごめんだ！降りてくれ！', damage: 'もう無理だ！降りてくれ！', danger: '危ない！ここで降りて！' };
    bubble(speaker(r.vehicle), lines[reason] || '降りてくれ！', 3, 'shout');
    r.phase = 'kick';
    r.kickReason = reason;
    r.t = 0;
    const d = r.vehicle.ai;
    if (d) d.setMode('stop');
    G.events.emit('taxi:kick', r);
  },

  cancel() {
    const r = this.ride;
    if (!r) return;
    r.phase = 'cancel';
    r.t = 0;
    bubble(speaker(r.vehicle), 'またのご利用を。', 2);
    const p = G.player;
    if (p && p.vehicle === r.vehicle) p.exitVehicle({});
    else this._end('cancel');
  },

  /** the player left the taxi (normally or not) */
  _left() {
    const r = this.ride;
    if (!r) return;
    if (r.phase === 'ride') {
      // jumped out mid-ride: charge the meter so far
      const fare = Math.max(BASE_FARE, this.fareFor(r.meter, r.hurry));
      const E = G.economy;
      if (E && E.spend) {
        if (E.canAfford && E.canAfford(fare)) {
          E.spend(fare, 'taxi');
          r.paid = fare;
        } else {
          bubble(speaker(r.vehicle), 'おい！料金！', 2.5, 'angry');
          if (G.police && G.police.reportCrime) G.police.reportCrime('robbery', r.vehicle.pos, { severity: 0.2, instigator: G.player });
        }
      }
    }
    this._end(r.phase === 'kick' ? 'kick' : r.phase === 'arrived' ? 'arrived' : 'left');
  },

  _end(why) {
    const r = this.ride;
    if (!r) return;
    this.ride = null;
    const v = r.vehicle;
    if (r.panel && r.panel.close) {
      try {
        r.panel.close();
      } catch (_) {
        /* closed */
      }
    }
    this._meter(false);
    if (G.ui && G.ui.objective) G.ui.objective(null);
    if (v) {
      v._trfRide = false;
      v._trfKeep = false;
      if (v.setIndicator) v.setIndicator(0);
      const d = v.ai;
      if (d && v.alive !== false) {
        d.speedFactor = 1;
        d.aggression = 0.3;
        if (why === 'kick' || why === 'threat') d.setMode('flee', G.player);
        else d.setMode('taxi');
        d.setPersona(r.persona || 'calm');
      }
    }
    G.events.emit('taxi:end', { ride: r, why });
  },

  /**
   * call(pos?, poi?, phone) — sends the nearest free taxi (or a new one from out of sight) to
   * pos (default: the player). Returns the vehicle or null.
   */
  call(pos, poi, phone) {
    const p = G.player;
    const at = pos || (p ? { x: p.pos.x, z: p.pos.z } : null);
    if (!at || this.ride) return null;
    if (this.calling && this.calling.vehicle && this.calling.vehicle.alive !== false) {
      notify('タクシーはもうすぐ到着します', { icon: 'taxi' });
      return this.calling.vehicle;
    }
    // pick-up point on the kerb lane
    const R = G.roads;
    let tx = at.x;
    let tz = at.z;
    const nl = R && R.nearestLane ? R.nearestLane(at.x, at.z, 60) : null;
    if (nl) {
      tx = nl.x;
      tz = nl.z;
    }
    let best = null;
    let bd = CALL_RANGE;
    const list = G.traffic ? G.traffic.list : [];
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!isTaxi(v) || !v.ai || v._trfRide || v.wrecked || v.ai.react) continue;
      const dd = Math.hypot(v.pos.x - tx, v.pos.z - tz);
      if (dd < bd) {
        bd = dd;
        best = v;
      }
    }
    if (!best && G.traffic && G.roads && G.roads.randomLaneNear) {
      for (let k = 0; k < 8 && !best; k++) {
        const c = G.roads.randomLaneNear(tx, tz, 110, 230);
        if (!c || !c.lane || c.lane.traffic === false || c.lane.type === 'expressway') continue;
        best = G.traffic.spawnAI('taxi', { lane: c.lane, s: c.s, mode: 'goto', dest: { x: tx, z: tz }, keep: true });
      }
    }
    if (!best) {
      notify('近くに空車のタクシーがいません', { icon: 'taxi', type: 'bad' });
      return null;
    }
    best._trfKeep = true;
    this.adopt(best);
    const d = best.ai;
    this.calling = { vehicle: best, pos: { x: tx, z: tz }, t: 0, waited: 0 };
    if (d) {
      d.setMode('goto');
      d.setDest(tx, tz, {
        onArrive: () => {
          if (!this.calling || this.calling.vehicle !== best) return;
          this.calling.arrived = true;
          best.setIndicator && best.setIndicator(2);
          bubble(speaker(best), 'お待たせしました！', 3);
          if (G.audio) G.audio.play('horn', { pos: best.pos, volume: 0.4 });
        },
      });
    }
    notify(phone ? 'ムゲン交通: すぐに一台向かわせます' : 'タクシーを呼んだ', { icon: 'taxi', type: 'good', sub: poi ? poi.name : undefined });
    if (G.ui && G.ui.marker && G.ui.marker.add) {
      try {
        G.ui.marker.add({ id: 'trf_taxi_call', entity: best, icon: 'taxi', color: '#FFD23F', label: 'タクシー', beam: false });
      } catch (_) {
        /* marker api */
      }
    }
    G.events.emit('taxi:call', this.calling);
    return best;
  },

  _clearCall() {
    if (G.ui && G.ui.marker && G.ui.marker.remove) G.ui.marker.remove('trf_taxi_call');
    const c = this.calling;
    this.calling = null;
    if (c && c.vehicle && !this.ride) {
      c.vehicle._trfKeep = false;
      if (c.vehicle.ai) c.vehicle.ai.setMode('taxi');
      if (c.vehicle.setIndicator) c.vehicle.setIndicator(0);
    }
  },

  update(dt) {
    // wrap ambient taxis (cheap scan twice a second)
    this._wrapT -= dt;
    if (this._wrapT <= 0) {
      this._wrapT = 0.5;
      const list = G.traffic ? G.traffic.list : [];
      for (let i = 0; i < list.length; i++) if (isTaxi(list[i]) && list[i].ai) this.adopt(list[i]);
      this._stands();
    }
    // a called taxi waits up to 60 s
    const c = this.calling;
    if (c) {
      c.t += dt;
      if (c.arrived) c.waited += dt;
      const v = c.vehicle;
      if (!v || v.alive === false || v.wrecked || !v.ai || c.waited > 60 || c.t > 150) this._clearCall();
    }
    const r = this.ride;
    if (!r) return;
    const v = r.vehicle;
    const p = G.player;
    r.t += dt;
    if (!v || v.alive === false || v.wrecked) {
      if (p && p.vehicle === v) p.exitVehicle({ eject: true });
      this._end('wrecked');
      return;
    }
    if (p && p.vehicle !== v && r.phase !== 'cancel') {
      this._left();
      return;
    }
    if (this._openT > 0 && r.phase === 'pick') {
      this._openT -= dt;
      if (this._openT <= 0) this.open();
    }
    // meter: distance actually driven
    const step = Math.hypot(v.pos.x - r.lx, v.pos.z - r.lz);
    if (step < 30) {
      if (r.phase === 'ride') r.meter += step;
    }
    r.lx = v.pos.x;
    r.lz = v.pos.z;
    const d = v.ai;
    if (r.phase === 'ride') {
      if (!d) {
        // the driver is gone (abandoned the car / killed): the ride is over
        this._end('noDriver');
        return;
      }
      if (G.police && G.police.level >= 2) this.kick('wanted');
      else if (v.health < v.maxHealth * 0.35) this.kick('damage');
      else if (d.react === 'abandoned') this._end('noDriver');
      this._meterTick();
    } else if (r.phase === 'arrived' || r.phase === 'kick') {
      // wait for the stop, then out
      if (Math.abs(v.speed) < 1.5 || r.t > 5) {
        if (r.t > (r.phase === 'arrived' ? 1.6 : 0.4) && p && p.vehicle === v) p.exitVehicle({});
      }
      if (r.t > 8) this._end(r.phase === 'kick' ? 'kick' : 'arrived');
    } else if (r.phase === 'cancel' && r.t > 3) this._end('cancel');
  },

  // ---- taxi stands -----------------------------------------------------------------------------

  _stands() {
    const W = G.world;
    const p = G.player;
    if (!W || !W.pois || !p || !G.entities) return;
    if (!this._standPois) this._standPois = W.pois.filter((q) => q.type === 'taxi_stand');
    const live = this.stands;
    for (let i = live.length - 1; i >= 0; i--) {
      const e = live[i];
      if (Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z) > STAND_R + 30) {
        G.entities.remove(e);
        live.splice(i, 1);
      }
    }
    for (let i = 0; i < this._standPois.length; i++) {
      const q = this._standPois[i];
      if (Math.hypot(q.x - p.pos.x, q.z - p.pos.z) > STAND_R) continue;
      if (live.some((e) => e.poi === q)) continue;
      const pos = p.pos.clone().set(q.x, Number.isFinite(q.y) ? q.y : 0, q.z);
      const e = { type: 'structure', name: q.name, pos, radius: 1.5, alive: true, dynamic: false, poi: q, getInteractions: standInteractions };
      G.entities.add(e);
      live.push(e);
    }
  },

  clear() {
    if (this.ride) {
      const p = G.player;
      if (p && p.vehicle === this.ride.vehicle) p.exitVehicle({ instant: true });
      this._end('clear');
    }
    if (this.calling) this._clearCall();
    for (const e of this.stands) if (G.entities) G.entities.remove(e);
    this.stands.length = 0;
  },

  // ---- meter UI ----------------------------------------------------------------------------------

  _meter(on) {
    const ui = G.ui;
    if (!on) {
      if (meterEl.root && meterEl.root.style.display !== 'none') {
        meterEl.root.style.display = 'none';
        if (G.hud && G.hud.relayout) G.hud.relayout();
      }
      return;
    }
    if (!ui || !ui.layer || typeof document === 'undefined') return;
    if (!meterEl.root) {
      const root = document.createElement('div');
      root.className = 'trf-meter';
      root.style.cssText =
        'position:absolute;right:calc(var(--sar,0px) + 12px);top:var(--mg-tr-b,calc(var(--sat,0px) + 104px));min-width:224px;max-width:min(72%,320px);box-sizing:border-box;padding:10px 12px 10px 14px;' +
        'border-radius:16px;background:var(--mg-glass,rgba(14,16,24,.72));backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);' +
        'border:1px solid var(--mg-line,rgba(255,255,255,.12));box-shadow:0 10px 30px rgba(0,0,0,.35);color:var(--mg-text,#fff);' +
        'font-family:var(--mg-font,system-ui,sans-serif);display:flex;align-items:center;gap:10px;pointer-events:auto;';
      const ico = document.createElement('div');
      ico.style.cssText = 'width:34px;height:34px;flex:0 0 34px;border-radius:10px;display:grid;place-items:center;background:#FFD23F;color:#111;';
      ico.innerHTML = ui.icon ? ui.icon('taxi', 22) : '';
      const mid = document.createElement('div');
      mid.style.cssText = 'flex:1 1 auto;min-width:0;line-height:1.25;';
      const dest = document.createElement('div');
      dest.style.cssText = 'font-size:13px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;flex-wrap:wrap;column-gap:8px;row-gap:0;align-items:baseline;font-size:12px;color:var(--mg-dim,#aab);white-space:nowrap;';
      const dist = document.createElement('span');
      const fare = document.createElement('span');
      fare.style.cssText = 'color:var(--mg-yellow,#FFD23F);font-weight:800;font-size:16px;font-family:var(--mg-num,inherit);letter-spacing:.02em;';
      row.appendChild(fare);
      row.appendChild(dist);
      mid.appendChild(dest);
      mid.appendChild(row);
      const btn = (label, icon, fn, color) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.style.cssText =
          'min-width:52px;min-height:44px;border-radius:12px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.06);color:' +
          (color || '#fff') +
          ';font:700 11px var(--mg-font,system-ui);white-space:nowrap;flex:none;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;padding:4px 6px;cursor:pointer;';
        b.innerHTML = (ui.icon ? ui.icon(icon, 18) : '') + '<span>' + label + '</span>';
        b.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        b.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (G.audio) G.audio.play('ui_tap');
          fn();
        });
        return b;
      };
      const hurry = btn('急いで', 'speed', () => this.hurry(), '#FF3D71');
      const skip = btn('スキップ', 'skip_next', () => this.skip(), '#2DE2E6');
      root.appendChild(ico);
      root.appendChild(mid);
      root.appendChild(hurry);
      root.appendChild(skip);
      ui.layer('hud').appendChild(root);
      Object.assign(meterEl, { root, dest, dist, fare, hurry, skip });
      // HUD layout model: stacked under the top-right cluster (money / wanted stars), above the
      // activity panels, and the objective flow moves below it
      if (G.hud && typeof G.hud.dock === 'function') G.hud.dock(root, { slot: 'right', order: 10 });
    }
    meterEl.root.style.display = 'flex';
    if (G.hud && G.hud.relayout) G.hud.relayout();
    this._meterRefresh();
  },

  _meterRefresh() {
    const r = this.ride;
    if (!r || !meterEl.root) return;
    meterEl.dest.textContent = (r.dest ? r.dest.name : '') + (r.hurry ? ' ・ 急ぎ' : '');
    meterEl.hurry.style.background = r.hurry ? 'rgba(255,61,113,.28)' : 'rgba(255,255,255,.06)';
    this._lastFare = -1;
    this._meterTick(true);
  },

  _meterTick(force) {
    const r = this.ride;
    if (!r || !meterEl.root || meterEl.root.style.display === 'none') return;
    const fare = Math.max(BASE_FARE, this.fareFor(r.meter, r.hurry));
    if (fare !== this._lastFare || force) {
      this._lastFare = fare;
      meterEl.fare.textContent = fmtYen(fare);
    }
    const v = r.vehicle;
    const left = r.dest ? Math.hypot(r.dest.x - v.pos.x, r.dest.z - v.pos.z) : 0;
    const k = Math.round(left / 50);
    if (k !== this._lastLeft || force) {
      this._lastLeft = k;
      meterEl.dist.textContent = 'あと ' + fmtDist(left);
    }
  },
};
