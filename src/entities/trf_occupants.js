// MUGEN CITY — traffic helper: drivers / passengers of AI vehicles.
//
// Occupants are real NPCs (G.npcs.spawn({inVehicle, seat, preset, …}) / npc.enterVehicle) created
// only for AI vehicles near the camera (aiDrivers.occupantRadius) and released again when they
// drive away, so far traffic costs no characters. When the NPC module is unavailable a plain
// seated character (G.characters) is used instead. NPCs that got out (arguments, panic, carjacks)
// become "orphans": left to the NPC module, despawned by us once far away and out of sight.

import { G, reportError } from '../core/game.js';

const orphans = [];
let lastSpawnT = -1;
let liveCount = 0;
let seedN = 7001;

const PRESET_BY_DEF = {
  police: 'police', police_suv: 'police', swat_van: 'swat', ambulance: 'medic', fire_truck: 'firefighter',
  garbage_truck: 'worker', box_truck: 'worker', tow_truck: 'worker', kei_truck: 'farmer', tractor: 'farmer',
  forklift: 'worker', semi: 'worker', van: 'worker', bus: 'worker', limo: 'business_m', taxi: 'civilian_old',
  motorcycle: 'biker', dirt_bike: 'biker', sports: 'night', supercar: 'civilian_rich',
};

export function presetFor(v) {
  const def = v.def;
  const fixed = PRESET_BY_DEF[def.id];
  if (fixed) return fixed;
  const chars = G.characters;
  if (chars && chars.presetFor) {
    try {
      const dist = G.world && G.world.districtAt ? G.world.districtAt(v.pos.x, v.pos.z) : null;
      const p = chars.presetFor({ district: dist, wealth: dist ? dist.wealth : 0.5, hour: G.time ? G.time.hour : 12, biome: dist ? dist.biome : null }, (v.seed || 1) >>> 0);
      if (p) return p;
    } catch (_) {
      /* fall back */
    }
  }
  return 'civilian';
}

function npcSeated(npc, v) {
  return npc && (npc.vehicle === v || (v.seatOf && v.seatOf(npc) >= 0));
}

/**
 * seatOccupant(v, seat, preset, seed) → entity seated in the vehicle (NPC or fallback character)
 * or null. The caller owns it (despawnOccupant to remove).
 */
export function seatOccupant(v, seat, preset, seed) {
  if (!v || !v.seats || !v.seats[seat] || v.seats[seat].occupant) return null;
  const npcs = G.npcs;
  const fx = Math.sin(v.yaw);
  const fz = Math.cos(v.yaw);
  const pos = { x: v.pos.x - fz * 2.2 + fx * 0.5, y: v.pos.y, z: v.pos.z + fx * 2.2 + fz * 0.5 };
  if (npcs && typeof npcs.spawn === 'function') {
    let npc = null;
    try {
      npc = npcs.spawn({ pos, yaw: v.yaw, preset, seed, inVehicle: v, seat, behavior: 'drive', ambient: false, traffic: true, faction: preset === 'police' || preset === 'swat' ? 'police' : preset === 'medic' ? 'medic' : preset === 'firefighter' ? 'fire' : 'civilian' });
    } catch (err) {
      reportError(err, 'traffic', 'npc spawn');
      npc = null;
    }
    if (npc) {
      if (!npcSeated(npc, v)) {
        let ok = false;
        try {
          if (typeof npc.enterVehicle === 'function') ok = npc.enterVehicle(v, seat) !== false && npcSeated(npc, v);
        } catch (_) {
          ok = false;
        }
        if (!ok && v.enter) ok = v.enter(npc, seat, { instant: true }) && npcSeated(npc, v);
        if (!ok) {
          try {
            npcs.despawn(npc);
          } catch (_) {
            /* ignore */
          }
          return null;
        }
      }
      npc._traffic = true;
      liveCount++;
      return npc;
    }
  }
  // fallback: plain seated character
  const chars = G.characters;
  const create = chars && (chars.create || chars.createCharacter);
  if (typeof create !== 'function') return null;
  let ch = null;
  try {
    ch = create.call(chars, { preset, seed });
  } catch (err) {
    reportError(err, 'traffic', 'character');
    return null;
  }
  if (!ch || !ch.group) return null;
  const e = { type: 'npc', fallback: true, character: ch, pos: v.pos, alive: true, radius: 0.3, yaw: v.yaw, vehicle: v, _traffic: true };
  if (!v.enter(e, seat, { instant: true })) {
    ch.dispose && ch.dispose();
    return null;
  }
  liveCount++;
  return e;
}

/** removes an occupant we created (still seated or not) */
export function despawnOccupant(e) {
  if (!e) return;
  const v = e.vehicle;
  try {
    if (v && v.seatOf && v.seatOf(e) >= 0) {
      if (typeof e.exitVehicle === 'function' && !e.fallback) e.exitVehicle({ instant: true });
      if (v.seatOf(e) >= 0) v.exit(e, { instant: true });
    }
  } catch (_) {
    /* vehicle gone */
  }
  if (e.fallback) {
    e.alive = false;
    try {
      const g = e.character.group;
      if (g && g.parent) g.parent.remove(g);
      e.character.dispose && e.character.dispose();
    } catch (_) {
      /* ignore */
    }
  } else if (G.npcs && G.npcs.despawn) {
    try {
      G.npcs.despawn(e);
    } catch (_) {
      /* ignore */
    }
  }
}

/**
 * exitDriver(d) → the AI vehicle's driver standing next to it (an NPC; spawned on the spot if the
 * vehicle had no visible driver), or null.
 */
export function exitDriver(d) {
  const v = d.vehicle;
  let npc = v.driver && v.driver.type !== 'player' ? v.driver : null;
  if (!npc && d.distCam < 90) {
    npc = seatOccupant(v, 0, presetFor(v), (v.seed || 1) + 17);
    if (npc) track(d, npc);
  }
  if (!npc || npc.fallback) return null;
  try {
    if (typeof npc.exitVehicle === 'function') npc.exitVehicle({});
    else v.exit(npc, {});
  } catch (err) {
    reportError(err, 'traffic', 'exitDriver');
  }
  if (v.seatOf(npc) >= 0) v.exit(npc, {});
  if (v.seatOf(npc) >= 0) return null;
  return npc;
}

/**
 * ensureDriver(d) → the visible driver of an AI vehicle (seats one now when there is none, even
 * over the occupant cap: taxis / buses the player rides need a face at the wheel).
 */
export function ensureDriver(d) {
  const v = d && d.vehicle;
  if (!v || !v.seats || !v.seats[0]) return null;
  if (v.driver) return v.driver.type === 'player' ? null : v.driver;
  const npc = seatOccupant(v, 0, d.preset || presetFor(v), ((v.seed || 1) ^ 0x5bd1) >>> 0);
  if (npc) track(d, npc);
  return npc;
}

/** seatExtra(d, seat, preset, seed) → a passenger NPC seated and owned by the driver's occupants */
export function seatExtra(d, seat, preset, seed) {
  const v = d && d.vehicle;
  if (!v) return null;
  const npc = seatOccupant(v, seat, preset || presetFor({ def: { id: 'x' }, pos: v.pos, seed }), seed >>> 0);
  if (npc) track(d, npc);
  return npc;
}

/** returnDriver(d, npc) → true when the NPC is back in the driver seat */
export function returnDriver(d, npc) {
  const v = d.vehicle;
  if (!npc || npc.alive === false || v.wrecked) return false;
  if (v.driver && v.driver !== npc) return false;
  try {
    if (typeof npc.enterVehicle === 'function') npc.enterVehicle(v, 0);
    if (v.seatOf(npc) < 0) v.enter(npc, 0, {});
  } catch (_) {
    return false;
  }
  return v.seatOf(npc) === 0;
}

function track(d, npc) {
  if (!d.occ) d.occ = { list: [] };
  if (d.occ.list.indexOf(npc) < 0) d.occ.list.push(npc);
}

/** per frame for each driver: create occupants near the camera, release them far away */
export function occupantsTick(d, dt) {
  const v = d.vehicle;
  if (!d.active || !v || !v.seats || d.opts.occupants === false) return;
  const aid = G.aiDrivers;
  const rIn = aid ? aid.occupantRadius : 55;
  const occ = d.occ || (d.occ = { list: [] });
  // forget occupants that left the vehicle (now orphans)
  for (let i = occ.list.length - 1; i >= 0; i--) {
    const e = occ.list[i];
    if (!e || e.alive === false || v.seatOf(e) < 0) {
      occ.list.splice(i, 1);
      if (e && e.alive !== false && !e.fallback) orphans.push(e);
      else if (e && e.fallback) despawnOccupant(e);
    }
  }
  if (d.react) return;
  const job = v.service;
  if (job && (job.phase === 'onscene' || job.phase === 'return')) return;
  const dc = d.distCam;
  if (dc > rIn * 1.6) {
    if (occ.list.length) releaseOccupants(d, true);
    return;
  }
  if (dc > rIn || v.driver || v.wrecked) return;
  const tNow = G.time ? G.time.now : 0;
  const cap = aid ? aid.maxOccupants : 10;
  if (liveCount >= cap || tNow - lastSpawnT < 0.3) return;
  lastSpawnT = tNow;
  const npc = seatOccupant(v, 0, d.preset || presetFor(v), ((v.seed || 1) ^ 0x5bd1) >>> 0);
  if (!npc) {
    // NPC module refused (cap?): try again later
    lastSpawnT = tNow + 1.5;
    return;
  }
  track(d, npc);
  // passengers: buses / taxis / family cars close to the camera
  const id = v.def.id;
  let extra = 0;
  if (dc < 40) {
    if (id === 'bus') extra = 1 + ((v.seed >>> 3) % 3);
    else if (id === 'taxi') extra = (v.seed & 1) ? 1 : 0;
    else if (id === 'minivan' || id === 'wagon') extra = (v.seed % 3) === 0 ? 1 : 0;
    else if (d.emergency || v.def.flags.emergency) extra = v.seats.length > 1 ? 1 : 0;
  }
  for (let k = 0; k < extra && liveCount < cap; k++) {
    const seat = v.freeSeat ? v.freeSeat(true) : k + 1;
    if (seat === null || seat === undefined || seat < 1) break;
    const p = seatOccupant(v, seat, d.emergency || v.def.flags.emergency ? presetFor(v) : presetFor({ def: { id: 'x' }, pos: v.pos, seed: (v.seed + k * 31) >>> 0 }), ((v.seed || 1) + 97 * (k + 1)) >>> 0);
    if (!p) break;
    track(d, p);
  }
  void dt;
  seedN++;
}

/** releaseOccupants(d, seatedOnly) — removes the occupants we created for a driver */
export function releaseOccupants(d, seatedOnly) {
  const occ = d.occ;
  if (!occ || !occ.list.length) return;
  const v = d.vehicle;
  for (let i = occ.list.length - 1; i >= 0; i--) {
    const e = occ.list[i];
    const seated = v && v.seatOf && v.seatOf(e) >= 0;
    if (seated) {
      // the player stole the car with this NPC still inside? (carjack ejects the driver itself)
      if (G.player && v.driver === G.player && seatedOnly !== true) continue;
      despawnOccupant(e);
    } else if (e && e.alive !== false && !e.fallback) orphans.push(e);
    occ.list.splice(i, 1);
  }
}

/** once per frame: despawn orphaned NPCs that are far away and unseen */
export function occupantsGlobalTick(drivers) {
  let n0 = 0;
  for (let i = 0; i < drivers.length; i++) if (drivers[i].occ) n0 += drivers[i].occ.list.length;
  liveCount = n0;
  if (!orphans.length) return;
  const pp = G.player && G.player.pos;
  const aid = G.aiDrivers;
  for (let i = orphans.length - 1; i >= 0; i--) {
    const n = orphans[i];
    if (!n || n.alive === false && !n.pos) {
      orphans.splice(i, 1);
      continue;
    }
    if (n.vehicle) {
      // back in some vehicle: someone else owns it now
      orphans.splice(i, 1);
      continue;
    }
    const far = !pp || Math.hypot(n.pos.x - pp.x, n.pos.z - pp.z) > 120;
    if (far && !(aid && aid._visible(n.pos, 1))) {
      orphans.splice(i, 1);
      if (G.npcs && G.npcs.despawn) {
        try {
          G.npcs.despawn(n);
        } catch (_) {
          /* ignore */
        }
      }
    }
  }
}

export function occupantStats() {
  return { live: liveCount, orphans: orphans.length };
}

export function clearOrphans() {
  for (let i = orphans.length - 1; i >= 0; i--) {
    const n = orphans[i];
    if (G.npcs && G.npcs.despawn && n) {
      try {
        G.npcs.despawn(n);
      } catch (_) {
        /* ignore */
      }
    }
  }
  orphans.length = 0;
}
