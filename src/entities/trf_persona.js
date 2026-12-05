// MUGEN CITY — traffic helper: driver personalities (data).
//
// Every AI driver carries one preset (see docs/api/traffic.md). Units: speeds as factors of the
// speed limit, accelerations m/s², times s, distances m. Probabilities 0..1.

export const PERSONAS = {
  calm: {
    speed: 0.97, T: 1.4, s0: 2.4, a: 1.7, b: 2.2, lat: 2.6, gap: 4.2, patience: 9, overtake: 0.25,
    honk: 0.3, yellow: 0.35, red: 0, handsUp: 0.75, hitRun: 0.12, argue: 0.45, rage: 0.08, weight: 44,
  },
  hurried: {
    speed: 1.12, T: 1.0, s0: 1.9, a: 2.4, b: 2.8, lat: 3.3, gap: 3.2, patience: 5, overtake: 0.7,
    honk: 0.75, yellow: 0.7, red: 0, handsUp: 0.45, hitRun: 0.3, argue: 0.6, rage: 0.25, weight: 20,
  },
  timid: {
    speed: 0.86, T: 2.0, s0: 3.2, a: 1.3, b: 1.8, lat: 2.1, gap: 5.6, patience: 16, overtake: 0.05,
    honk: 0.06, yellow: 0.1, red: 0, handsUp: 0.92, hitRun: 0.08, argue: 0.15, rage: 0, weight: 12,
  },
  reckless: {
    speed: 1.28, T: 0.75, s0: 1.4, a: 3.2, b: 3.4, lat: 4.4, gap: 2.4, patience: 3, overtake: 1,
    honk: 0.95, yellow: 1, red: 0.12, handsUp: 0.2, hitRun: 0.65, argue: 0.7, rage: 0.6, weight: 10,
  },
  elderly: {
    speed: 0.78, T: 2.2, s0: 3.6, a: 1.0, b: 1.6, lat: 1.9, gap: 6.2, patience: 22, overtake: 0,
    honk: 0.1, yellow: 0.05, red: 0, handsUp: 0.9, hitRun: 0.05, argue: 0.35, rage: 0, weight: 14,
  },
  /** professional drivers (police, ambulances, fire trucks, missions) */
  pro: {
    speed: 1.05, T: 1.0, s0: 2.0, a: 2.6, b: 3.2, lat: 3.6, gap: 3.0, patience: 4, overtake: 0.8,
    honk: 0.4, yellow: 0.6, red: 0, handsUp: 0.3, hitRun: 0, argue: 0, rage: 0, weight: 0,
  },
  /** racers: at the grip limit */
  racer: {
    speed: 1.6, T: 0.6, s0: 1.2, a: 4, b: 5, lat: 7.5, gap: 1.8, patience: 2, overtake: 1,
    honk: 0.5, yellow: 1, red: 1, handsUp: 0, hitRun: 1, argue: 0, rage: 0.3, weight: 0,
  },
};

export const PERSONA_IDS = Object.keys(PERSONAS);
const AMBIENT = ['calm', 'hurried', 'timid', 'reckless', 'elderly'];

/**
 * pickPersona(random, ctx) → persona id for ambient traffic. ctx: {hour, district} — more
 * elderly drivers in villages / old town, more reckless ones at night and in the neon district.
 */
export function pickPersona(random, ctx) {
  const r = typeof random === 'function' ? random : Math.random;
  const c = ctx || {};
  const h = typeof c.hour === 'number' ? c.hour : 12;
  const dt = c.district ? c.district.type || c.district : '';
  let total = 0;
  const w = _w;
  for (let i = 0; i < AMBIENT.length; i++) {
    let x = PERSONAS[AMBIENT[i]].weight;
    const id = AMBIENT[i];
    if (id === 'elderly' && (dt === 'village' || dt === 'oldtown' || dt === 'onsen' || dt === 'fishing' || dt === 'farmland' || dt === 'rural')) x *= 2.6;
    if (id === 'reckless' && (h >= 22 || h < 4)) x *= 2.2;
    if (id === 'reckless' && dt === 'entertainment') x *= 1.6;
    if (id === 'hurried' && ((h >= 7 && h < 9.5) || (h >= 17 && h < 19))) x *= 1.8;
    w[i] = x;
    total += x;
  }
  let k = r() * total;
  for (let i = 0; i < AMBIENT.length; i++) {
    k -= w[i];
    if (k <= 0) return AMBIENT[i];
  }
  return 'calm';
}
const _w = [0, 0, 0, 0, 0];

export function personaOf(id) {
  return PERSONAS[id] || PERSONAS.calm;
}
