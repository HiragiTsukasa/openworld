// MUGEN CITY — world events on the street (module `missions`, stage 2). Content of
// worldevents.js: every def gets a running `ev` with a Session (`ev.s`) that owns what it spawns.
//
//   purse_snatch   ひったくり — a thief bolts with a bag: knock him down → bag back, reward, hero
//   police_chase   カーチェイス — a getaway car with two cruisers on its tail: wreck it → bounty
//   gang_shootout  抗争 — two gang crews trade fire; police follow; stay clear or clean up
//   street_race    違法ストリートレース — a pack of racers blasts past: join and beat them to the end
//   cash_van       現金輸送車 — an armoured van on its round: stop it → cash bags (wanted ★3)
//   accident       交通事故 — two crashed cars + an injured pedestrian: first aid → ambulance
//   building_fire  ビル火災 — a shop burns, someone is trapped: rescue → fire brigade arrives
//   forest_fire    山火事 — dry, windy weather: a wildfire in the forest; the fire brigade comes
//   runaway_bus    暴走バス — brakes failed: get in and stop it
//   celebrity      有名人 — fans mob a star (npc scene `celebrity`)
//   performer      大道芸 — a street performer (npc scene `busker`)
//   lost_dog       迷い犬 — an owner asks for help; find the dog nearby
//   drunk_driver   飲酒運転 — a car weaving across lanes: stop it
//   prison_break   護送車襲撃 — near the prison: two convicts on the run; catch them

import { G } from '../core/game.js';
import { safe, groundY, yen, toast, sfx, pay, reward, pick, particles, news } from './act_util.js';
import { memory } from './we_memory.js';
import { race as racePart } from './act_race.js';

const P = () => G.player;
const dist2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

function lane(ev, minR, maxR) {
  const R = G.roads;
  const p = P().pos;
  return R && R.randomLaneNear ? safe(() => R.randomLaneNear(p.x, p.z, minR, maxR), 'lane') : null;
}
function walk(ev, minR, maxR) {
  const R = G.roads;
  const p = P().pos;
  const q = R && R.randomSidewalkNear ? safe(() => R.randomSidewalkNear(p.x, p.z, minR, maxR), 'walk') : null;
  if (q) return q;
  for (let i = 0; i < 10; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = minR + Math.random() * (maxR - minR);
    const x = p.x + Math.sin(a) * r;
    const z = p.z + Math.cos(a) * r;
    if (!G.world.isWater(x, z)) return { x, z, y: groundY(x, z) };
  }
  return null;
}
function npcDown(n) {
  return !n || n.alive === false || n.state === 'dead' || n.state === 'ragdoll' || n.state === 'injured' || n.health <= n.maxHealth * 0.45;
}
function car(ev, id, q, o) {
  const T = G.traffic;
  if (!T || !T.spawnAI || !q) return null;
  const v = safe(() => T.spawnAI(id, Object.assign({ lane: q.lane, s: q.s, keep: true }, o || {})), 'spawnAI:' + id);
  if (v) ev.s.adoptVehicle(v);
  return v;
}
function heroic(ev, text, minutes, risk) {
  const money = pay(reward(minutes, risk || 0.2), 'worldevent');
  memory.addHero(ev.pos, 0.12, ev.id);
  toast(text, 'money', 'star', '+' + yen(money));
  if (G.stats && G.stats.inc) safe(() => G.stats.inc('heroics', 1), 'stat');
  return money;
}
function label(ev, id, target, icon, text, color) {
  return ev.s.marker({ id: 'we_' + id, follow: target, pos: target.pos, icon, color: color || '#FF3D71', label: text, beam: false, distance: true, offsetY: 2.2 });
}
const urbanDay = (c) => c.urban && !c.rain && c.hour >= 8 && c.hour < 23;

export const STREET_EVENTS = [
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'purse_snatch', name: 'ひったくり', cat: 'crime', weight: 3, cooldown: 420, life: 100, radius: 260,
    when: (c) => urbanDay(c) && c.onFoot,
    start(ev) {
      const q = walk(ev, 25, 55);
      if (!q) return false;
      const victim = ev.s.npc({ pos: { x: q.x, y: NaN, z: q.z }, archetype: 'elderly', behavior: 'scripted' });
      const thief = ev.s.npc({ pos: { x: q.x + 1.5, y: NaN, z: q.z }, archetype: 'student', faction: 'gang_b', behavior: 'scripted', health: 60 });
      if (!victim || !thief) return false;
      ev.pos = { x: q.x, y: 0, z: q.z };
      ev.data = { victim, thief };
      if (thief.flee) safe(() => thief.flee(victim, 80), 'flee');
      if (victim.say) safe(() => victim.say('ひったくり! 誰か捕まえて!', { force: true, duration: 4 }), 'say');
      if (victim.cower) safe(() => victim.cower(6), 'cower');
      label(ev, 'thief', thief, 'run', 'ひったくり犯');
      toast('ひったくりだ! 犯人を止めろ', 'info', 'run');
      return true;
    },
    update(ev) {
      const d = ev.data;
      if (npcDown(d.thief)) {
        heroic(ev, 'バッグを取り返した!', 0.6);
        if (d.victim && d.victim.say) safe(() => d.victim.say('ありがとうございます!', { force: true }), 'thanks');
        return 'caught';
      }
      if (dist2(d.thief.pos, P().pos) > 170) return 'escaped';
      return undefined;
    },
    bot(ev) {
      const t = ev.data.thief;
      if (t && t.kill) safe(() => t.ragdoll ? t.ragdoll({ duration: 2 }) : t.kill({ instigator: G.player }), 'down');
      if (t) t.health = 1;
    },
  },
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'police_chase', name: 'カーチェイス', cat: 'crime', weight: 2, cooldown: 600, life: 110, radius: 480,
    when: (c) => c.urban && c.wanted === 0 && c.hour >= 6,
    start(ev) {
      const q = lane(ev, 110, 200);
      if (!q) return false;
      const get = car(ev, pick(['sports', 'muscle', 'sedan']), q, { mode: 'flee', target: G.player, persona: 'reckless', speedFactor: 1.25, aggression: 0.9 });
      if (!get) return false;
      const cops = [];
      for (let i = 0; i < 2; i++) {
        const qq = G.roads.randomLaneNear(q.x, q.z, 25, 60);
        const c = car(ev, 'police', qq, { mode: 'pursue', target: get, siren: true, persona: 'pro', aggression: 0.8 });
        if (c) cops.push(c);
      }
      ev.pos = { x: q.x, y: 0, z: q.z };
      ev.data = { get, cops };
      label(ev, 'getaway', get, 'car', '逃走車');
      if (G.audio && G.audio.play) safe(() => G.audio.play('siren', { pos: q, volume: 0.6 }), 'siren');
      return true;
    },
    update(ev) {
      const d = ev.data;
      const g = d.get;
      ev.pos.x = g.pos.x;
      ev.pos.z = g.pos.z;
      if (g.wrecked || g.health <= 0 || (g.health < g.maxHealth * 0.25 && Math.abs(g.speed || 0) < 1)) {
        if (dist2(g.pos, P().pos) < 90) heroic(ev, '逃走車を止めた! 報奨金', 1.2, 0.5);
        news('chase', '逃走車のカーチェイス、市内で終結。けが人なし', 'crime');
        return 'stopped';
      }
      return undefined;
    },
    bot(ev) {
      const g = ev.data.get;
      if (g && g.explode) safe(() => g.explode({}), 'explode');
    },
  },
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'gang_shootout', name: 'ギャング抗争', cat: 'crime', weight: 1.5, cooldown: 900, life: 90, radius: 300,
    when: (c) => /industrial|port|entertainment|oldtown|downtown/.test(c.type) && (c.night || c.hour > 16),
    start(ev) {
      const q = walk(ev, 50, 90);
      if (!q) return false;
      const a = [];
      const b = [];
      for (let i = 0; i < 3; i++) {
        const n1 = ev.s.npc({ pos: { x: q.x + i * 1.5, y: NaN, z: q.z - 7 }, archetype: 'gang', faction: 'gang_a', behavior: 'idle', weapon: 'pistol', health: 70 });
        const n2 = ev.s.npc({ pos: { x: q.x + i * 1.5, y: NaN, z: q.z + 7 }, archetype: 'gang', faction: 'gang_b', behavior: 'idle', weapon: i ? 'pistol' : 'bat', health: 70 });
        if (n1) a.push(n1);
        if (n2) b.push(n2);
      }
      if (!a.length || !b.length) return false;
      for (let i = 0; i < a.length; i++) if (a[i].attack) safe(() => a[i].attack(b[i % b.length]), 'atk');
      for (let i = 0; i < b.length; i++) if (b[i].attack) safe(() => b[i].attack(a[i % a.length]), 'atk');
      ev.pos = { x: q.x, y: 0, z: q.z };
      ev.data = { a, b, cops: false };
      memory.addHeat(ev.pos, 0.08, 'shootout');
      toast('近くで銃撃戦が起きている!', 'bad', 'skull');
      return true;
    },
    update(ev) {
      const d = ev.data;
      const up = (l) => l.filter((n) => n.alive !== false && n.state !== 'dead').length;
      if (!d.cops && ev.t > 8 && G.traffic && G.traffic.dispatch) {
        d.cops = true;
        safe(() => G.traffic.dispatch('police', ev.pos, { force: true }), 'dispatch');
      }
      if (up(d.a) === 0 || up(d.b) === 0) {
        news('shootout', '繁華街でギャング同士の銃撃戦、警察が捜査', 'crime');
        return 'over';
      }
      return undefined;
    },
    bot(ev) {
      for (const n of ev.data.a.concat(ev.data.b)) if (n.kill) safe(() => n.kill({ type: 'bullet' }), 'kill');
    },
  },
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'street_race', name: '違法ストリートレース', cat: 'race', weight: 2, cooldown: 700, life: 150, radius: 600,
    when: (c) => !c.onFoot && c.speed > 5 && (c.night || c.evening) && !c.activity,
    start(ev) {
      const p = P().pos;
      const v = P().vehicle;
      const yaw = v ? v.yaw || 0 : P().yaw || 0;
      // the road ahead (or whichever way the street runs when the car sits across it)
      let r0 = null;
      let ry = yaw;
      for (let k = 0; k < 4 && !r0 && racePart.followRoad; k++) {
        ry = yaw + [0, Math.PI, Math.PI / 2, -Math.PI / 2][k];
        r0 = safe(() => racePart.followRoad(p.x, p.z, ry, 1300, 60, 'straight', false), 'route');
      }
      const pts = r0 && r0.pts;
      if (!pts || pts.length < 6) return false;
      const route = pts.slice(1);
      const racers = [];
      for (let i = 0; i < 3; i++) {
        const bx = p.x - Math.sin(ry) * (45 + i * 10);
        const bz = p.z - Math.cos(ry) * (45 + i * 10);
        const nl = G.roads && G.roads.nearestLane ? G.roads.nearestLane(bx, bz, 25) : null;
        const sx = nl ? nl.x : bx;
        const sz = nl ? nl.z : bz;
        const r = G.traffic && G.traffic.spawnRacer ? safe(() => G.traffic.spawnRacer(pick(['sports', 'supercar', 'muscle', 'compact']), route, 0.55 + Math.random() * 0.3, { loops: 1, pos: { x: sx, y: groundY(sx, sz) + 0.5, z: sz }, yaw: ry, occupants: true }), 'racer') : null;
        if (r) {
          racers.push(r);
          ev.s.adoptVehicle(r.vehicle);
        }
      }
      if (!racers.length) return false;
      const end = route[route.length - 1];
      ev.pos = { x: p.x, y: 0, z: p.z };
      ev.data = { racers, end, joined: false, won: false };
      label(ev, 'race0', racers[0].vehicle, 'flag', 'ストリートレーサー', '#FFD23F');
      if (G.audio && G.audio.play) safe(() => G.audio.play('whoosh', { volume: 0.5 }), 'rev');
      return true;
    },
    update(ev) {
      const d = ev.data;
      const pl = P();
      const v = pl.vehicle;
      let lead = d.racers[0].vehicle;
      ev.pos.x = lead.pos.x;
      ev.pos.z = lead.pos.z;
      if (!d.joined && v) {
        for (const r of d.racers) if (dist2(r.vehicle.pos, v.pos) < 30 && ev.t > 2) d.joined = true;
        if (d.joined) {
          ev.s.dest({ x: d.end.x, y: groundY(d.end.x, d.end.z), z: d.end.z }, { label: 'ゴール', color: '#FFD23F' });
          toast('レースに乱入! 先にゴールしろ', 'info', 'flag');
        }
      }
      if (d.joined && v && dist2(v.pos, d.end) < 22) {
        let beaten = true;
        for (const r of d.racers) {
          const pr = r.progress ? r.progress() : null;
          if (pr && pr.finished) beaten = false;
        }
        if (beaten) {
          const money = pay(reward(2, 0.4), 'street_race');
          toast('ストリートレースに勝った!', 'money', 'flag', '+' + yen(money));
        } else toast('レーサーに先を越された…', 'info', 'flag');
        return 'finish';
      }
      let fin = 0;
      for (const r of d.racers) if ((r.progress && r.progress().finished) || r.vehicle.wrecked) fin++;
      if (fin === d.racers.length && !d.joined) return 'passed';
      return undefined;
    },
    stop(ev) {
      for (const r of (ev.data && ev.data.racers) || []) if (r.remove) safe(() => r.remove(), 'rm');
    },
    bot(ev) {
      const d = ev.data;
      d.joined = true;
      const v = P().vehicle;
      if (v && v.setTransform) safe(() => v.setTransform(d.end.x, groundY(d.end.x, d.end.z) + 0.6, d.end.z, v.yaw || 0), 'tp');
    },
  },
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'cash_van', name: '現金輸送車', cat: 'crime', weight: 1.2, cooldown: 900, life: 160, radius: 500,
    when: (c) => c.urban && c.hour >= 9 && c.hour < 18 && c.wanted === 0,
    start(ev) {
      const q = lane(ev, 90, 180);
      const v = car(ev, 'van', q, { mode: 'cruise', persona: 'calm', color: 0xc9ccd2 });
      if (!v) return false;
      if (v.setLivery) safe(() => v.setLivery({ c2: 0x2a3a5a }), 'livery');
      v.armoredCash = true;
      ev.pos = { x: q.x, y: 0, z: q.z };
      ev.data = { v, bags: [], robbed: false };
      label(ev, 'van', v, 'cash', '現金輸送車', '#FFD23F');
      ev.s.blip({ id: 'we_cashvan', follow: v, pos: v.pos, icon: 'cash', color: '#FFD23F', label: '現金輸送車' });
      toast('現金輸送車が近くを走っている…', 'info', 'cash');
      return true;
    },
    update(ev) {
      const d = ev.data;
      const v = d.v;
      ev.pos.x = v.pos.x;
      ev.pos.z = v.pos.z;
      if (!d.robbed && (v.wrecked || v.health < v.maxHealth * 0.4 || (P().vehicle !== v && v.driver == null && ev.t > 3))) {
        d.robbed = true;
        if (v.ai && v.ai.setMode) safe(() => v.ai.setMode('stop'), 'stop');
        for (let i = 0; i < 3; i++) {
          const pk = G.weapons && G.weapons.spawnPickup ? safe(() => G.weapons.spawnPickup('money', { x: v.pos.x + (i - 1) * 1.6, y: v.pos.y + 1, z: v.pos.z + 1.5 }, { amount: Math.round(reward(0.8, 0.8) / 100) * 100, name: '現金袋' }), 'cash') : null;
          if (!pk) pay(Math.round(reward(0.8, 0.8) / 100) * 100, 'cash_van');
        }
        particles('money', v.pos, { count: 30 });
        if (G.police && G.police.reportCrime) safe(() => G.police.reportCrime('robbery', v.pos, { instigator: G.player, severity: 3 }), 'crime');
        if (G.police && G.police.level < 3 && G.police.setLevel) safe(() => G.police.setLevel(3), 'lvl');
        memory.addHeat(ev.pos, 0.15, 'robbery');
        news('cashvan', '現金輸送車が襲われ現金が奪われる。警察は大規模な捜索', 'crime');
        toast('現金袋をばらまいた! 拾って逃げろ', 'bad', 'cash');
        ev.data.robT = ev.t;
      }
      if (d.robbed && ev.t - d.robT > 30) return 'robbed';
      return undefined;
    },
    bot(ev) {
      const v = ev.data.v;
      if (v) v.health = 1;
    },
  },
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'accident', name: '交通事故', cat: 'city', weight: 2, cooldown: 500, life: 150, radius: 300,
    when: (c) => c.urban,
    start(ev) {
      const q = lane(ev, 60, 130);
      if (!q) return false;
      const T = G.traffic;
      if (T && T.stageAccident) safe(() => T.stageAccident({ x: q.x, y: q.y, z: q.z }), 'stage');
      const w = walk(ev, 1, 2) || q;
      const hurt = ev.s.npc({ pos: { x: q.x + 4, y: NaN, z: q.z + 3 }, archetype: 'civilian', behavior: 'scripted', health: 30 });
      if (hurt && hurt.ragdoll) safe(() => hurt.ragdoll({ duration: 999 }), 'down');
      ev.pos = { x: q.x, y: 0, z: q.z };
      ev.data = { hurt, aided: false, w };
      if (hurt) {
        label(ev, 'hurt', hurt, 'medkit', 'けが人');
        hurt.getInteractions = () => (ev.data.aided ? [] : [{ id: 'we_aid', label: '応急手当', icon: 'medkit', priority: 8, range: 3, action: () => aid(ev) }]);
      }
      if (T && T.dispatch) safe(() => T.dispatch('ambulance', ev.pos, { target: hurt, delay: 12, force: true }), 'amb');
      toast('事故発生! けが人がいる', 'bad', 'medkit');
      return true;
    },
    update(ev) {
      if (ev.data.aided && ev.t - ev.data.aidT > 25) return 'treated';
      return undefined;
    },
    bot(ev) {
      aid(ev);
    },
  },
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'building_fire', name: 'ビル火災', cat: 'disaster', weight: 1.5, cooldown: 900, life: 160, radius: 320,
    when: (c) => c.urban && !c.rain,
    start(ev) {
      const W = G.world;
      const p = P().pos;
      const shops = W.pois.filter((x) => /convenience_store|restaurant|clothing_shop|bar|barber|pawn_shop/.test(x.type) && Math.hypot(x.x - p.x, x.z - p.z) > 45 && Math.hypot(x.x - p.x, x.z - p.z) < 170);
      if (!shops.length) return false;
      const poi = pick(shops);
      const L = G.landmarks;
      const sp = L && L.spots ? safe(() => L.spots(poi), 'spots') : null;
      const door = (sp && sp.door) || { x: poi.x, z: poi.z, yaw: poi.yaw || 0 };
      const y = groundY(door.x, door.z);
      const F = G.fire;
      const fires = [];
      for (let i = 0; i < 3; i++) {
        const fx = door.x - Math.sin(door.yaw || 0) * (2 + i * 1.5) + (i - 1) * 2;
        const fz = door.z - Math.cos(door.yaw || 0) * (2 + i * 1.5);
        const f = F && F.ignite ? safe(() => F.ignite({ x: fx, y: y + 0.2 + i * 1.2, z: fz }, { size: 2.2, duration: 120 }), 'ignite') : null;
        if (f) fires.push(f);
      }
      ev.s.emitter('smoke_black', { pos: { x: door.x - Math.sin(door.yaw || 0) * 3, y: y + 6, z: door.z - Math.cos(door.yaw || 0) * 3 }, rate: 10, scale: 2.2 });
      const trapped = ev.s.npc({ pos: { x: door.x + Math.sin(door.yaw || 0) * 1.2, y: NaN, z: door.z + Math.cos(door.yaw || 0) * 1.2 }, archetype: 'office', behavior: 'scripted' });
      if (trapped && trapped.cower) safe(() => trapped.cower(999), 'cower');
      ev.pos = { x: door.x, y, z: door.z };
      ev.data = { poi, door, fires, trapped, saved: false };
      if (trapped) label(ev, 'trapped', trapped, 'medkit', '助けて!');
      if (G.traffic && G.traffic.dispatch) safe(() => G.traffic.dispatch('fire', ev.pos, { force: true }), 'fireDispatch');
      toast((poi.name || '店') + 'で火災発生! 取り残された人がいる', 'bad', 'fire');
      news('fire', (poi.name || '市内の店舗') + 'で火災、消防が出動', 'general');
      return true;
    },
    update(ev) {
      const d = ev.data;
      if (!d.saved && d.trapped && dist2(P().pos, d.trapped.pos) < 3.2) {
        d.saved = true;
        if (d.trapped.setBehavior) safe(() => d.trapped.setBehavior('flee', { target: d.door }), 'flee');
        if (d.trapped.flee) safe(() => d.trapped.flee(d.door, 20), 'flee2');
        heroic(ev, '逃げ遅れた人を救出した!', 1.5, 0.3);
      }
      const burning = G.fire && G.fire.at ? G.fire.at(ev.pos, 9) : false;
      if (!burning && ev.t > 20) return 'out';
      return undefined;
    },
    stop(ev) {
      if (G.fire && G.fire.extinguish && ev.pos) safe(() => G.fire.extinguish(ev.pos, 14, 99), 'ext');
    },
    bot(ev) {
      const t = ev.data.trapped;
      if (t && P().teleport) P().teleport(t.pos.x + 1.5, NaN, t.pos.z, 0);
    },
  },
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'forest_fire', name: '山火事', cat: 'disaster', weight: 1, cooldown: 1500, life: 200, radius: 600,
    when: (c) => /forest|mountain|rural|canyon/.test(c.type) && !c.rain && c.hour >= 10 && c.hour < 19,
    start(ev) {
      const p = P().pos;
      let at = null;
      for (let i = 0; i < 16 && !at; i++) {
        const a = Math.random() * Math.PI * 2;
        const x = p.x + Math.sin(a) * (90 + Math.random() * 90);
        const z = p.z + Math.cos(a) * (90 + Math.random() * 90);
        if (!G.world.isWater(x, z) && (i > 10 || !G.fire || !G.fire.fuelAt || G.fire.fuelAt(x, z) > 0.1)) at = { x, z, y: groundY(x, z) };
      }
      if (!at) return false;
      for (let i = 0; i < 4; i++) if (G.fire && G.fire.ignite) safe(() => G.fire.ignite({ x: at.x + (i % 2) * 4, y: at.y, z: at.z + (i > 1 ? 4 : 0) }, { size: 2.5, duration: 160 }), 'ig');
      ev.s.emitter('smoke_column', { pos: { x: at.x, y: at.y + 8, z: at.z }, rate: 6, scale: 3 });
      ev.pos = at;
      ev.data = { at };
      if (G.traffic && G.traffic.dispatch) safe(() => G.traffic.dispatch('fire', at, { force: true }), 'fd');
      ev.s.blip({ id: 'we_ffire', pos: at, icon: 'fire', color: '#FF3D71', label: '山火事' });
      toast('山火事発生! 煙が上がっている', 'bad', 'fire');
      news('forestfire', '山林で火災、乾燥と強風で延焼のおそれ', 'weather');
      return true;
    },
    update(ev) {
      if (ev.t > 25 && G.fire && G.fire.at && !G.fire.at(ev.pos, 30)) return 'out';
      return undefined;
    },
    stop(ev) {
      if (G.fire && G.fire.extinguish && ev.pos) safe(() => G.fire.extinguish(ev.pos, 40, 99), 'ext');
    },
  },
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'runaway_bus', name: '暴走バス', cat: 'city', weight: 1, cooldown: 1100, life: 120, radius: 450,
    when: (c) => c.urban && c.hour >= 7 && c.hour < 22,
    start(ev) {
      const q = lane(ev, 90, 170);
      const bus = car(ev, 'bus', q, { mode: 'cruise', persona: 'reckless', speedFactor: 1.6, aggression: 1 });
      if (!bus) return false;
      if (bus.setHazards) safe(() => bus.setHazards(true), 'haz');
      ev.pos = { x: q.x, y: 0, z: q.z };
      ev.data = { bus, hornT: 0 };
      label(ev, 'bus', bus, 'bus', 'ブレーキ故障!');
      toast('ブレーキの壊れたバスが暴走中! 乗り込んで止めろ', 'bad', 'bus');
      return true;
    },
    update(ev, dt) {
      const d = ev.data;
      const b = d.bus;
      ev.pos.x = b.pos.x;
      ev.pos.z = b.pos.z;
      d.hornT -= dt;
      if (d.hornT <= 0 && b.horn) {
        d.hornT = 1.2;
        safe(() => b.horn(true), 'horn');
      }
      if (P().vehicle === b) {
        heroic(ev, 'バスを止めた! 乗客は無事', 1.4, 0.4);
        news('bus', '暴走バス、通りがかりの人物が乗り込み停止させる', 'traffic');
        return 'stopped';
      }
      if (b.wrecked) return 'crashed';
      return undefined;
    },
    stop(ev) {
      const b = ev.data && ev.data.bus;
      if (b && b.horn) safe(() => b.horn(false), 'hornOff');
    },
    bot(ev) {
      const b = ev.data.bus;
      if (b && P().enterVehicle) safe(() => P().enterVehicle(b, 0, { instant: true, force: true }), 'enter');
    },
  },
  // ---------------------------------------------------------------------------------------------------------
  sceneEvent('celebrity', '有名人', 'celebrity', (c) => /downtown|entertainment|resort/.test(c.type) && c.hour >= 11 && c.hour < 23 && !c.rain),
  sceneEvent('performer', '大道芸', 'busker', (c) => c.urban && c.hour >= 10 && c.hour < 22 && !c.rain),
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'lost_dog', name: '迷い犬', cat: 'city', weight: 1.5, cooldown: 700, life: 240, radius: 400, calm: true,
    when: (c) => c.onFoot && /residential|oldtown|hills|campus|village|rural/.test(c.type) && c.hour >= 7 && c.hour < 20,
    start(ev) {
      const p = P().pos;
      const owner = ev.s.npc({ pos: { x: p.x + 4, y: NaN, z: p.z + 3 }, archetype: 'student', behavior: 'scripted' });
      const q = walk(ev, 70, 140);
      if (!owner || !q || !G.animals || !G.animals.spawn) return false;
      const dog = safe(() => G.animals.spawn('dog', { pos: { x: q.x, y: NaN, z: q.z }, tame: true, home: { x: q.x, z: q.z, r: 10 } }), 'dog');
      if (!dog) return false;
      ev.s.defer(() => G.animals && G.animals.despawn && safe(() => G.animals.despawn(dog), 'dogRm'));
      if (owner.say) safe(() => owner.say('うちのポチを見ませんでしたか? この近くで逃げちゃって…', { force: true, duration: 5 }), 'say');
      ev.pos = { x: p.x, y: 0, z: p.z };
      ev.data = { owner, dog, found: false };
      const fz = { x: q.x + (Math.random() - 0.5) * 40, z: q.z + (Math.random() - 0.5) * 40 };
      ev.s.blip({ id: 'we_dog', pos: fz, icon: 'heart', color: '#2DE2E6', label: '迷い犬(このあたり)', radius: 45 });
      return true;
    },
    update(ev) {
      const d = ev.data;
      if (!d.found && dist2(P().pos, d.dog.pos) < 4) {
        d.found = true;
        particles('heal', d.dog.pos, { count: 12 });
        heroic(ev, 'ポチを見つけた! 飼い主に連絡した', 0.5);
        return 'found';
      }
      return undefined;
    },
    bot(ev) {
      const dg = ev.data.dog;
      if (dg && P().teleport) P().teleport(dg.pos.x + 1.5, NaN, dg.pos.z, 0);
    },
  },
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'drunk_driver', name: '飲酒運転', cat: 'crime', weight: 1.2, cooldown: 800, life: 120, radius: 450,
    when: (c) => c.night && c.urban,
    start(ev) {
      const q = lane(ev, 80, 160);
      const v = car(ev, pick(['sedan', 'compact', 'wagon']), q, { mode: 'cruise', persona: 'reckless', speedFactor: 1.3, aggression: 1 });
      if (!v) return false;
      ev.pos = { x: q.x, y: 0, z: q.z };
      ev.data = { v, w: 0 };
      label(ev, 'drunk', v, 'warning', '飲酒運転');
      return true;
    },
    update(ev, dt) {
      const d = ev.data;
      const v = d.v;
      ev.pos.x = v.pos.x;
      ev.pos.z = v.pos.z;
      d.w += dt;
      // weave: nudge sideways now and then
      if (v.push && Math.sin(d.w * 1.3) > 0.97 && Math.abs(v.speed || 0) > 6) safe(() => v.push({ x: Math.cos(v.yaw || 0) * (Math.random() < 0.5 ? 1 : -1), y: 0, z: -Math.sin(v.yaw || 0) }, 2.5), 'weave');
      if (v.wrecked || (v.health < v.maxHealth * 0.5 && Math.abs(v.speed || 0) < 1) || P().vehicle === v) {
        if (dist2(v.pos, P().pos) < 80) heroic(ev, '飲酒運転の車を止めた!', 0.8, 0.3);
        return 'stopped';
      }
      return undefined;
    },
    bot(ev) {
      const v = ev.data.v;
      if (v) {
        v.health = v.maxHealth * 0.3;
        if (v.velocity) v.velocity.set(0, 0, 0);
        v.speed = 0;
      }
    },
  },
  // ---------------------------------------------------------------------------------------------------------
  {
    id: 'prison_break', name: '護送車襲撃', cat: 'crime', weight: 2, cooldown: 1500, life: 150, radius: 450,
    when: (c) => {
      const pr = G.world.pois.find((p) => p.type === 'prison');
      return !!pr && Math.hypot(pr.x - c.pos.x, pr.z - c.pos.z) < 900;
    },
    start(ev) {
      const q = walk(ev, 50, 100);
      if (!q) return false;
      const qa = lane(ev, 50, 100);
      if (qa) {
        const van = car(ev, 'swat_van', qa, { mode: 'stop' });
        if (van && van.setLights) safe(() => van.setLights('on'), 'lights');
        if (van && van.ignite) safe(() => van.ignite({}), 'burn');
      }
      const cons = [];
      for (let i = 0; i < 2; i++) {
        const n = ev.s.npc({ pos: { x: q.x + i * 2, y: NaN, z: q.z }, archetype: 'gang', faction: 'gang_b', behavior: 'scripted', health: 60, outfit: { top: 'jumpsuit', color: 0xff7a1a } });
        if (!n) continue;
        if (n.flee) safe(() => n.flee(G.player, 90), 'flee');
        cons.push(n);
        label(ev, 'con' + i, n, 'run', '脱走犯');
      }
      if (!cons.length) return false;
      if (G.police && G.police.spawnUnit) safe(() => G.police.spawnUnit('police', { pos: { x: q.x + 40, y: NaN, z: q.z }, mode: 'pursue', target: cons[0] }), 'unit');
      ev.pos = { x: q.x, y: 0, z: q.z };
      ev.data = { cons };
      toast('護送車が襲われ、囚人が脱走した!', 'bad', 'run');
      news('prison', '護送中の囚人が脱走、付近の住民に注意呼びかけ', 'crime');
      return true;
    },
    update(ev) {
      const d = ev.data;
      let left = 0;
      for (const n of d.cons) {
        if (!n.caught && npcDown(n)) {
          n.caught = true;
          heroic(ev, '脱走犯を取り押さえた!', 0.8, 0.5);
        }
        if (!n.caught && dist2(n.pos, P().pos) < 200) left++;
      }
      if (!left) return 'over';
      return undefined;
    },
    bot(ev) {
      for (const n of ev.data.cons) n.health = 1;
    },
  },
];

function aid(ev) {
  const d = ev.data;
  if (d.aided) return;
  d.aided = true;
  d.aidT = ev.t;
  if (d.hurt) {
    particles('heal', d.hurt.pos, { count: 16 });
    if (d.hurt.revive) safe(() => d.hurt.revive(60), 'revive');
  }
  heroic(ev, '応急手当をした! 救急車が向かっている', 0.6, 0.1);
}

function sceneEvent(id, name, kind, when) {
  return {
    id, name, cat: 'social', weight: 2, cooldown: 600, life: 150, radius: 260, calm: true, when,
    start(ev) {
      const S = G.npcs && G.npcs.scenes;
      if (!S || !S.start) return false;
      const q = walk(ev, 20, 45);
      if (!q) return false;
      const sc = safe(() => S.start(kind, { x: q.x, z: q.z, yaw: Math.random() * 6.28, forced: true, near: true, event: true }), 'scene');
      if (!sc) return false;
      ev.pos = { x: q.x, y: 0, z: q.z };
      ev.data = { sc };
      ev.s.defer(() => {
        if (sc.state !== 'dispersed' && sc.disperse) safe(() => sc.disperse('event'), 'disperse');
      });
      return true;
    },
    update(ev) {
      const sc = ev.data.sc;
      const S = G.npcs && G.npcs.scenes;
      if (!sc || sc.state === 'dispersed' || (ev.t > 3 && S && S.list && S.list.indexOf(sc) < 0)) return 'ended';
      return undefined;
    },
  };
}
