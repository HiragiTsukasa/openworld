// MUGEN CITY — economy module helpers (no system): formatting, POI / district lookups, small
// geometry helpers shared by economy.js, shops.js and the eco_* files.

import { G } from '../core/game.js';

/** yen(n) → '¥12,345' */
export function yen(n) {
  const v = Math.round(Number(n) || 0);
  return (v < 0 ? '-¥' : '¥') + Math.abs(v).toLocaleString('ja-JP');
}

/** signed yen: '+¥1,200' / '-¥300' */
export function yenSigned(n) {
  const v = Math.round(Number(n) || 0);
  return (v >= 0 ? '+' : '') + yen(v);
}

/** round a price to a "nice" value (10 / 100 / 1000 steps by size) */
export function nice(v) {
  const n = Math.max(0, Number(v) || 0);
  if (n < 1000) return Math.round(n / 10) * 10;
  if (n < 100000) return Math.round(n / 100) * 100;
  if (n < 10000000) return Math.round(n / 1000) * 1000;
  return Math.round(n / 100000) * 100000;
}

/** districtOf(poi | {x, z}) → district object | null */
export function districtOf(p) {
  const W = G.world;
  if (!W || !p) return null;
  if (p.district && Array.isArray(W.districts)) {
    const id = typeof p.district === 'object' ? p.district.id : p.district;
    for (let i = 0; i < W.districts.length; i++) if (W.districts[i].id === id) return W.districts[i];
  }
  if (typeof W.districtAt === 'function' && Number.isFinite(p.x)) return W.districtAt(p.x, p.z);
  return null;
}

/** wealthOf(poi) → 0..1 (0.5 when unknown) */
export function wealthOf(p) {
  const d = districtOf(p);
  return d && Number.isFinite(d.wealth) ? d.wealth : 0.5;
}

/** poisOf(type) → array (never null) */
export function poisOf(type) {
  const W = G.world;
  if (!W || !Array.isArray(W.pois)) return [];
  if (typeof W.poisOfType === 'function') {
    const r = W.poisOfType(type);
    if (Array.isArray(r)) return r;
  }
  return W.pois.filter((p) => p.type === type);
}

/** poiById(id) → poi | null */
export function poiById(id) {
  const W = G.world;
  if (!W || !Array.isArray(W.pois) || id === undefined || id === null) return null;
  for (let i = 0; i < W.pois.length; i++) if (W.pois[i].id === id) return W.pois[i];
  return null;
}

/** ground height (walkable surface) at x, z */
export function groundY(x, z) {
  const W = G.world;
  if (!W) return 0;
  const y = typeof W.groundAt === 'function' ? W.groundAt(x, z) : W.heightAt ? W.heightAt(x, z) : 0;
  return Number.isFinite(y) ? y : 0;
}

/** entrance point in front of a POI (POIs stand 1.5 m inside their lot's front edge, facing the street) */
export function entranceOf(poi, ahead = 2.2, out) {
  const o = out || {};
  const yaw = Number.isFinite(poi.yaw) ? poi.yaw : 0;
  o.x = poi.x + Math.sin(yaw) * ahead;
  o.z = poi.z + Math.cos(yaw) * ahead;
  o.y = groundY(o.x, o.z);
  o.yaw = yaw;
  return o;
}

/** player position or null */
export function playerPos() {
  const p = G.player;
  return p && p.pos ? p.pos : null;
}

/** squared horizontal distance */
export function dist2(ax, az, bx, bz) {
  const dx = ax - bx;
  const dz = az - bz;
  return dx * dx + dz * dz;
}

/** gameHours() → monotonic game clock in hours (day · 24 + hour) */
export function gameHours() {
  const t = G.time;
  if (!t) return 0;
  return (Number(t.day) || 0) * 24 + (Number(t.hour) || 0);
}

/**
 * ecoHint(id, text, opts) → bool: one-time tutorial hint (G.ui.hint) unless economy hints are off
 * (`G.economy.world.hints`, false under ?test=1 so queued cards never cover other scenarios).
 */
export function ecoHint(id, text, opts) {
  const w = G.economy && G.economy.world;
  if (w && w.hints === false) return false;
  return G.ui && G.ui.hint ? G.ui.hint(id, text, opts) : false;
}

/** notify shortcut */
export function toast(text, type, icon, sub) {
  if (G.ui && G.ui.notify) G.ui.notify(text, { type: type || 'info', icon: icon || 'info', sub });
}

/** sound shortcut */
export function sfx(name, opts) {
  if (G.audio && G.audio.play) G.audio.play(name, opts || { volume: 0.7 });
}

/** float text at a world position */
export function floatAt(pos, text, kind, color) {
  if (G.ui && G.ui.floatText && pos) G.ui.floatText(pos, text, { kind: kind || 'money', color });
}

/** reputation of the district at a position (-1..1), 0 when the npc layer is missing */
export function repAt(p) {
  const N = G.npcs;
  if (!N || typeof N.reputation !== 'function' || !p) return 0;
  try {
    const v = N.reputation(p.district ? p.district : { x: p.x, z: p.z });
    return Number.isFinite(v) ? v : 0;
  } catch (_) {
    return 0;
  }
}

/** isNight-ish shop hours helper: open(hour, [from, to]) handles ranges across midnight */
export function isOpenAt(hour, hours) {
  if (!hours) return true;
  const [a, b] = hours;
  if (a === b) return true;
  return a < b ? hour >= a && hour < b : hour >= a || hour < b;
}

/** "10:00〜22:00" */
export function hoursLabel(hours) {
  if (!hours) return '24時間営業';
  const f = (h) => String(Math.floor(h)).padStart(2, '0') + ':' + (h % 1 ? '30' : '00');
  return f(hours[0]) + '〜' + f(hours[1] % 24 || (hours[1] === 24 ? 24 : 0));
}

/** randInt(a, b) inclusive */
export function randInt(a, b) {
  return a + Math.floor(Math.random() * (b - a + 1));
}
