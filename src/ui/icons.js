// MUGEN CITY — inline SVG icon set (24×24, 2 px round strokes, `currentColor`).
//
// Pure data + helpers (no system). `ui/theme.js` re-exports ICONS / icon(); canvas code (minimap,
// full map) draws the same shapes through iconPath(name) → Path2D.
// Categories: actions, weapons (w_*), vehicles, POI types, weather, UI. No emoji anywhere.

function burst(n, r1, r2, cx = 12, cy = 12) {
  let d = '';
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 ? r2 : r1;
    const a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2;
    d += (i ? 'L' : 'M') + (cx + Math.cos(a) * r).toFixed(1) + ' ' + (cy + Math.sin(a) * r).toFixed(1);
  }
  return '<path d="' + d + 'z"/>';
}

const CLOUD_HI = '<path d="M7 15a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.4 1.5A3.8 3.8 0 0 1 17.5 15z"/>';
const CAR = '<path d="M3 17v-4l2.2-5.2A2 2 0 0 1 7 6.5h10a2 2 0 0 1 1.8 1.3L21 13v4"/><path d="M3 13h18"/><path d="M5 17v2h3v-2M16 17v2h3v-2M3 17h18"/><circle cx="7" cy="15" r=".6"/><circle cx="17" cy="15" r=".6"/>';
const NOTES = '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>';
const HAND = '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11"/><path d="M11 10.5V4a1.5 1.5 0 0 1 3 0v6.5"/><path d="M14 10.5V5.5a1.5 1.5 0 0 1 3 0V13"/><path d="M17 11.5a1.5 1.5 0 0 1 3 0V15a7 7 0 0 1-7 7h-1a6 6 0 0 1-4.9-2.5L4 15.6a1.6 1.6 0 0 1 2.4-2.1L8 15"/>';
const FIST = '<path d="M7 11V7.5a1.75 1.75 0 0 1 3.5 0V6.5a1.75 1.75 0 0 1 3.5 0v1a1.75 1.75 0 0 1 3.5 0V14a6 6 0 0 1-6 6h-.5a6 6 0 0 1-5.2-3L4.3 14.2A1.6 1.6 0 0 1 7 12.6z"/><path d="M10.5 7.5V11M14 7.5V11"/>';
const ANCHOR = '<circle cx="12" cy="5" r="2"/><path d="M12 7v14M8 10.5h8"/><path d="M4.5 13.5a7.5 7.5 0 0 0 15 0"/><path d="M3 15l1.5-1.5L6 15M18 15l1.5-1.5L21 15"/>';
const PISTOL = '<path d="M3 7h16v4.5h-8.5L9.5 13l-1 6.5H4.5l1.5-8H3z"/><path d="M11 11.5v2a1.5 1.5 0 0 1-1.5 1.5"/>';
const HOME = '<path d="M3.5 11.5L12 4l8.5 7.5"/><path d="M6 10v10h12V10"/><path d="M10 20v-5.5h4V20"/>';
const PLANE = '<path d="M10.5 3.5c0-1 3-1 3 0V9l7.5 4.5v2L13.5 13v5l2.5 2v1.5l-4-1-4 1V20l2.5-2v-5L3 15.5v-2L10.5 9z"/>';
const STORE = '<path d="M3 9l1.5-5h15L21 9"/><path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/><path d="M5 11.5V21h14v-9.5M10 21v-5h4v5"/>';
const BUS = '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M3 11h18M8 4v7M16 4v7"/><path d="M6 18v2M18 18v2"/>';
const TRAIN = '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 10h14"/><circle cx="9" cy="13.5" r=".8"/><circle cx="15" cy="13.5" r=".8"/><path d="M8 17l-2 4M16 17l2 4"/>';

/** Inner SVG markup per icon name. */
export const ICONS = {
  // ---- actions -------------------------------------------------------------------------------
  attack: FIST,
  punch: FIST,
  jump: '<path d="M6 13l6-6 6 6"/><path d="M6 19l6-6 6 6"/>',
  sprint: '<path d="M5 6l6 6-6 6"/><path d="M13 6l6 6-6 6"/>',
  crouch: '<path d="M6 5l6 6 6-6"/><path d="M6 11l6 6 6-6"/><path d="M5 21h14"/>',
  aim: '<circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/><circle cx="12" cy="12" r="1"/>',
  interact: '<path d="M9 11.5V5a2 2 0 0 1 4 0v5.5"/><path d="M13 10.5a2 2 0 0 1 4 0V12a2 2 0 0 1 3.5 1.3V16a6 6 0 0 1-6 6h-1.4a6 6 0 0 1-5-2.7L5.2 15.4a1.6 1.6 0 0 1 2.6-1.9L9 15"/>',
  hand: HAND,
  wave: HAND + '<path d="M3.5 8a5 5 0 0 1 1.8-3.2M20.5 5a5 5 0 0 1 1.2 3.4"/>',
  push: '<rect x="13" y="6" width="8" height="12" rx="1.5"/><path d="M3 12h7.5M7.5 8.5L11 12l-3.5 3.5"/>',
  throw: '<circle cx="6" cy="17.5" r="2.5"/><path d="M8.2 15.2C10.5 9 15 5.5 20 5"/><path d="M16.5 3.2L20 5l-1.6 3.6"/>',
  sit: '<path d="M7 3.5v9h10"/><path d="M7 12.5V21M17 12.5V21M7 16.5h10"/>',
  swim: '<circle cx="16" cy="6" r="2"/><path d="M4 12.5l5-3.5 4 3 4-2.5"/><path d="M2 17c2 0 2-1.5 4-1.5s2 1.5 4 1.5 2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5"/>',
  climb: '<path d="M7 3v18M17 3v18M7 7h10M7 12h10M7 17h10"/>',
  dance: '<circle cx="12" cy="4.5" r="2"/><path d="M12 7v6l-3 8M12 13l3 8M6 9.5l6-1.5 5-3"/>',
  run: '<circle cx="14.5" cy="4.5" r="2"/><path d="M8 21l3-6 3 2.5V21M6.5 11l3-3.5h4l3 4 3 .5M11 15l2-7"/>',
  key: '<circle cx="7.5" cy="15.5" r="4"/><path d="M10.5 12.5L20 3M16 7l3 3M18 5l2.5 2.5"/>',
  door: '<path d="M5 21V4.5A1.5 1.5 0 0 1 6.5 3h11A1.5 1.5 0 0 1 19 4.5V21"/><path d="M3 21h18"/><circle cx="15" cy="12.5" r="1"/>',
  drop: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 20h14"/>',
  car_enter: CAR + '<path d="M12 1.5v3.5M10 3.5l2 2 2-2"/>',
  enter: '<path d="M14 4h5v16h-5"/><path d="M9 8l4 4-4 4M4 12h9"/>',
  exit: '<path d="M10 4H5v16h5"/><path d="M14 8l4 4-4 4M9 12h9"/>',
  reload: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 3.5V9h-5.5"/>',
  weapon: PISTOL,
  emote: '<circle cx="12" cy="12" r="9"/><path d="M8 14a4.5 4.5 0 0 0 8 0"/><path d="M9 9.3v.9M15 9.3v.9"/>',
  gadget: '<path d="M12 2.5c3 2.2 4.8 5.8 4.8 9.5l-1.8 4H9l-1.8-4c0-3.7 1.8-7.3 4.8-9.5z"/><circle cx="12" cy="9.5" r="1.6"/><path d="M9.5 16l-1.5 5M14.5 16l1.5 5M12 16v5.5"/>',
  parachute: '<path d="M3 10.5a9 7 0 0 1 18 0z"/><path d="M3 10.5l8 8.5M21 10.5l-8 8.5M8.5 10.5l3 8.5M15.5 10.5l-3 8.5"/><rect x="10.5" y="18.5" width="3" height="3" rx=".6"/>',
  jetpack: '<rect x="5.5" y="3.5" width="5" height="12" rx="2.5"/><rect x="13.5" y="3.5" width="5" height="12" rx="2.5"/><path d="M10.5 7.5h3"/><path d="M8 18.5v2.5M16 18.5v2.5"/>',
  grapple: '<path d="M12 2.5v11"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0"/><path d="M5.5 11.5L4 9.5M18.5 11.5L20 9.5M12 18v3.5"/>',
  glider: '<path d="M2 11l10-5 10 5-10 2.5z"/><path d="M12 13.5v5M9 21h6"/>',
  spawn: '<path d="M12 2.5l8.5 4.75v9.5L12 21.5l-8.5-4.75v-9.5z"/><path d="M3.5 7.25L12 12l8.5-4.75M12 12v9.5"/>',
  magic: '<path d="M11 3l1.8 5.2L18 10l-5.2 1.8L11 17l-1.8-5.2L4 10l5.2-1.8z"/><path d="M19 14.5l.8 2.2 2.2.8-2.2.8L19 20.5l-.8-2.2-2.2-.8 2.2-.8z"/>',
  explosion: burst(10, 10, 4.6),
  bomb: '<circle cx="10.5" cy="14" r="7"/><path d="M15.5 9l2-2M17.5 5.5c1-1.5 3-1.5 4 0"/>',
  handbrake: '<circle cx="12" cy="12" r="8"/><path d="M10 16.5v-9h3a2.6 2.6 0 0 1 0 5.2h-3"/><path d="M2.5 8a10 10 0 0 0 0 8M21.5 8a10 10 0 0 1 0 8"/>',
  horn: '<path d="M4 10v4h3l6 4.5v-13L7 10z"/><path d="M16.5 9a4.2 4.2 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11"/>',
  lights: '<path d="M10 5a7 7 0 0 0 0 14h1V5z"/><path d="M14.5 7.5h6M14.5 12h7M14.5 16.5h6"/>',
  radio: NOTES,
  music: NOTES,
  camera: '<path d="M4 8h3l1.8-3h6.4L17 8h3v11H4z"/><circle cx="12" cy="13.2" r="3.5"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M10.8 18.5h2.4"/>',
  map: '<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/>',
  pause: '<path d="M8.5 5v14M15.5 5v14"/>',
  play: '<path d="M7 4.5l12.5 7.5L7 19.5z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  skip_next: '<path d="M5 5l10 7-10 7zM19 5v14"/>',
  skip_prev: '<path d="M19 5L9 12l10 7zM5 5v14"/>',
  gas: '<path d="M9 3.5h6l1.5 14a3 3 0 0 1-3 3.5h-3a3 3 0 0 1-3-3.5z"/><path d="M9.5 8h5M9 12h6M8.7 16h6.6"/>',
  brake: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3"/><path d="M12 3.5v5.5M12 15v5.5M3.5 12H9M15 12h5.5"/>',
  steer: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="M3.5 10.5l6.5 1M20.5 10.5l-6.5 1M12 14v7"/>',
  speed: '<path d="M4.5 17a8.5 8.5 0 1 1 15 0"/><path d="M12 13l4-4.5"/><circle cx="12" cy="13" r="1.2"/>',
  nitro: '<rect x="8" y="7" width="8" height="14" rx="3"/><path d="M10 7V4h4v3"/><path d="M12.8 10.5l-2 3.5h2.5l-2 3.5"/>',
  engine: '<path d="M4 10h3l2-2h5l2 2h2v2h2v-2h1v6h-1v-2h-2v3h-3l-2 2H9l-2-2H4z"/>',
  siren: '<path d="M6 18v-6a6 6 0 0 1 12 0v6"/><path d="M4 21h16v-3H4z"/><path d="M12 2.5V4M4.5 5.5l1 1M19.5 5.5l-1 1M2 11h1.5M20.5 11H22"/>',
  rotate_left: '<path d="M4 12a8 8 0 1 0 2.6-5.9"/><path d="M4 3.5V9h5.5"/>',
  rotate_right: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 3.5V9h-5.5"/>',
  yaw_left: '<path d="M19 15a8 5 0 0 1-15-1.5"/><path d="M7 10.5l-3 3 3.5 2"/><path d="M12 4v6"/>',
  yaw_right: '<path d="M5 15a8 5 0 0 0 15-1.5"/><path d="M17 10.5l3 3-3.5 2"/><path d="M12 4v6"/>',
  zoom_in: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5l5 5M10.5 8v5M8 10.5h5"/>',
  zoom_out: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5l5 5M8 10.5h5"/>',

  // ---- weapons -------------------------------------------------------------------------------
  w_fist: FIST,
  w_bat: '<path d="M5.4 17.4L15.3 5.3a2.4 2.4 0 0 1 3.4 3.4L6.6 18.6z"/><path d="M3.5 20.5l2.4-2.4"/>',
  w_knife: '<rect x="3" y="12.5" width="6" height="3.5" rx="1.2"/><path d="M9 11v6.5"/><path d="M9 12.5h8c2 0 3.5 1.2 4 2.8-1 .5-2.2.7-3.5.7H9z"/>',
  w_katana: '<path d="M3 21l3.5-3.5"/><path d="M4.5 15.5l4 4"/><path d="M7.6 16.4L18.5 5.5C19.7 4.3 21 3.6 21.6 3.4c-.2.6-.9 1.9-2.1 3.1L8.6 17.4"/>',
  w_pistol: PISTOL,
  w_smg: '<path d="M2.5 9h15v4H11l-1 1.5H8l-.5 5h-3l1-5.5H2.5z"/><path d="M17.5 10h4M11 13v5h2.5"/>',
  w_shotgun: '<path d="M22 9H8.5L2.5 12v2.5l5-1.5H22z"/><path d="M11 13v2.5h4V13"/>',
  w_rifle: '<path d="M2 12l4-2h16v2.5h-7l-1 1.5h-2l-.5 4.5h-3l.5-4.5L6 14l-4 1.5z"/><path d="M14 10V8h3v2"/>',
  w_sniper: '<path d="M2 13l3.5-1.5H22v2H12l-1.5 3.5H8l.8-3.5L5.5 14 2 15.5z"/><rect x="10" y="7.5" width="7" height="2.5" rx="1.2"/><path d="M12 10v1.5M15 10v1.5"/>',
  w_minigun: '<rect x="3" y="8" width="8" height="8" rx="2"/><path d="M11 9.5h10M11 12h10M11 14.5h10"/><path d="M21 8.5v7"/><path d="M6 16v4h3"/>',
  w_rpg: '<path d="M2 10.5h14v3H2z"/><path d="M16 9.5l3-1.5 3 4-3 4-3-1.5z"/><path d="M6 13.5v4h2.5M10 13.5v3"/>',
  w_grenade: '<circle cx="11" cy="14.5" r="6.5"/><path d="M9.5 8.1V5.5h3v2.6M12.5 6h2.5"/><circle cx="17" cy="6" r="1.8"/>',
  w_molotov: '<path d="M10 9V5h4v4l2.5 3v8.5a1.5 1.5 0 0 1-1.5 1.5H9a1.5 1.5 0 0 1-1.5-1.5V12z"/><path d="M12 5c-1.5-1.5 0-3 0-3s2.5 1.2 1 3"/><path d="M7.5 15h9"/>',
  w_flamethrower: '<path d="M2 10.5h11v4H2z"/><path d="M13 11.5h4"/><path d="M17 9.5c2.5 0 5 1.2 5 2.5s-2.5 2.5-5 2.5c.9-1.6.9-3.4 0-5z"/><circle cx="6" cy="18.5" r="2.5"/>',
  w_taser: '<path d="M3 9h13l3 2v2h-5.5l-1 1.5H10l-.5 4.5H6l.5-4.5H3z"/><path d="M19 12h2M20.5 8.5L22 7M20.5 15.5L22 17"/>',
  w_gravity_gun: '<path d="M2.5 10h9l2 2-2 2h-9z"/><circle cx="18.5" cy="12" r="2.5"/><path d="M18.5 6.5a5.5 5.5 0 0 1 0 11M18.5 17.5a5.5 5.5 0 0 1 0-11"/>',
  w_paint_gun: '<path d="M3 9h10v4H7.5L7 19H4l.5-6H3z"/><path d="M13 10h2"/><path d="M19 7c1.5 2 2.5 3.3 2.5 4.5a2.5 2.5 0 0 1-5 0c0-1.2 1-2.5 2.5-4.5z"/>',
  w_water_gun: '<path d="M3 9h10v4H7.5L7 19H4l.5-6H3z"/><path d="M13 10h2"/><path d="M17 8.5h2.5M18 11h4M17 13.5h2.5"/>',
  w_fire_extinguisher: '<rect x="8" y="8" width="7" height="13" rx="3"/><path d="M10 8V5h3v3M13 5.5h3.5L19 8M10 5.5H7"/>',

  // ---- vehicles ------------------------------------------------------------------------------
  car: CAR,
  police_car: CAR + '<path d="M9.5 4.5h5M12 4.5V3"/>',
  taxi: CAR + '<rect x="9.5" y="3" width="5" height="2.5" rx=".8"/>',
  truck: '<path d="M2 16V6h11v10M13 9h4.5l3.5 3.5V16"/><path d="M2 16h19"/><circle cx="6" cy="17.5" r="2"/><circle cx="17" cy="17.5" r="2"/>',
  kei_truck: '<path d="M2.5 15.5V11h10V6.5h5L21 11v4.5"/><path d="M12.5 11H21M2.5 15.5h18.5"/><circle cx="6.5" cy="17" r="1.8"/><circle cx="17" cy="17" r="1.8"/>',
  van: '<path d="M2 16V7a1 1 0 0 1 1-1h12l5 5v5z"/><path d="M2 11h18M10 6v5"/><circle cx="6.5" cy="17" r="2"/><circle cx="16" cy="17" r="2"/>',
  bus: BUS,
  scooter: '<circle cx="5.5" cy="17" r="2.5"/><circle cx="18.5" cy="17" r="2.5"/><path d="M8 17h7.5l1.5-9h2.5M5.5 17L8 12h6"/>',
  bike: '<circle cx="5.5" cy="16" r="3.5"/><circle cx="18.5" cy="16" r="3.5"/><path d="M5.5 16l4-7h5l4 7M9.5 9l3 7M14 6.5h2.5l2 9.5M8 9h3"/>',
  boat: '<path d="M3 14.5h18l-2.5 5h-13z"/><path d="M12 14.5V3.5l6 8H12M12 5.5L7.5 11.5H12"/>',
  heli: '<path d="M3 5.5h14M10 5.5V9"/><path d="M4 9h9a5 5 0 0 1 5 5v1.5H9.5L4 12z"/><path d="M4 9v3M8 18.5h9M11 15.5v3M15 15.5v3M18 12.5l3.5-1.5"/>',
  plane: PLANE,
  tank: '<path d="M3 14h18l-2 5H5z"/><path d="M6 14v-3h10v3M16 11.5l6-1.5"/><circle cx="7.5" cy="16.5" r=".5"/><circle cx="12" cy="16.5" r=".5"/><circle cx="16.5" cy="16.5" r=".5"/>',
  train: TRAIN,
  anchor: ANCHOR,

  // ---- POI / places --------------------------------------------------------------------------
  home: HOME,
  safehouse: HOME,
  hospital: '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="M12 7.5v9M7.5 12h9"/>',
  medkit: '<rect x="3" y="6.5" width="18" height="14" rx="2"/><path d="M9 6.5V4h6v2.5M12 10.5v6M9 13.5h6"/>',
  police: '<path d="M12 2.5l7.5 3v6c0 4.5-3.2 8-7.5 10-4.3-2-7.5-5.5-7.5-10v-6z"/><path d="M12 7.5l1.3 2.7 3 .4-2.2 2 .6 3L12 14.2l-2.7 1.4.6-3-2.2-2 3-.4z"/>',
  hydrant: '<path d="M8 21V9a4 4 0 0 1 8 0v12"/><path d="M6 21h12M5 12h3M16 12h3M7 8.5h10"/><circle cx="12" cy="13" r="1.5"/>',
  shirt: '<path d="M8.5 3.5L4 6l-1.5 5 3.5 1v8.5h12V12l3.5-1L20 6l-4.5-2.5a3.5 3.5 0 0 1-7 0z"/>',
  store: STORE,
  shop: STORE,
  bowl: '<path d="M3 11h18a9 9 0 0 1-18 0z"/><path d="M8 20.5h8"/><path d="M13 9l7-6.5M16 9l5.5-4.5"/>',
  glass: '<path d="M4 4h16l-8 9z"/><path d="M12 13v7.5M8 20.5h8"/><path d="M15 4l2.5-2"/>',
  coffee: '<path d="M4 8h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M17 9.5h1.5a2.5 2.5 0 0 1 0 5H17M8 2.5c-.8 1 .8 2 0 3M12 2.5c-.8 1 .8 2 0 3"/>',
  vending: '<rect x="5" y="2.5" width="14" height="19" rx="1.5"/><path d="M8 6h5v8H8zM16 6.5v2M16 11v1M8 17.5h8"/>',
  tag: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  spray: '<rect x="7" y="9" width="8" height="12.5" rx="2"/><path d="M9 9V6.5h4V9M11 6.5V4h3"/><path d="M17.5 4h.01M20 3h.01M20 6h.01M18 7.5h.01"/>',
  scissors: '<circle cx="6" cy="18" r="2.8"/><circle cx="18" cy="18" r="2.8"/><path d="M8 16L17.5 3.5M16 16L6.5 3.5"/>',
  bank: '<path d="M3 9.5L12 4l9 5.5z"/><path d="M5 10v7M9.5 10v7M14.5 10v7M19 10v7M3 20.5h18M4 17.5h16"/>',
  card: '<rect x="2.5" y="5.5" width="19" height="13" rx="2"/><path d="M2.5 9.5h19M6 15h4"/>',
  dice: '<rect x="3.5" y="3.5" width="17" height="17" rx="3.5"/><circle cx="8.5" cy="8.5" r="1"/><circle cx="15.5" cy="15.5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="15.5" cy="8.5" r="1"/><circle cx="8.5" cy="15.5" r="1"/>',
  dumbbell: '<path d="M6.5 7v10M17.5 7v10M3.5 9.5v5M20.5 9.5v5M6.5 12h11"/>',
  pawn: '<circle cx="7" cy="16" r="3"/><circle cx="17" cy="16" r="3"/><circle cx="12" cy="8" r="3"/><path d="M12 2.5V5"/>',
  gamepad: '<path d="M7 7h10a5 5 0 0 1 4.9 6l-.7 3.4a2.5 2.5 0 0 1-4.3 1.1L14.5 15h-5l-2.4 2.5a2.5 2.5 0 0 1-4.3-1.1L2.1 13A5 5 0 0 1 7 7z"/><path d="M7.5 10v4M5.5 12h4"/><path d="M15.5 11h.01M18 13h.01"/>',
  bed: '<path d="M3 19V5M3 15h18v4M21 15v-3.5a2.5 2.5 0 0 0-2.5-2.5H11v6"/><circle cx="7" cy="11.5" r="2"/>',
  hangar: '<path d="M2.5 20.5V11a9.5 7 0 0 1 19 0v9.5"/><path d="M7 20.5v-6h10v6"/>',
  helipad: '<circle cx="12" cy="12" r="9"/><path d="M9 7.5v9M15 7.5v9M9 12h6"/>',
  stadium: '<ellipse cx="12" cy="9" rx="9" ry="4"/><path d="M3 9v6c0 2.2 4 4 9 4s9-1.8 9-4V9"/><path d="M8 12.5v6M16 12.5v6"/>',
  torii: '<path d="M2.5 5c3 1 16 1 19 0"/><path d="M4 8.5h16M6.5 5.8V21M17.5 5.8V21M12 5.8v2.7"/>',
  pagoda: '<path d="M12 2.5V5"/><path d="M5 9l7-4 7 4z"/><path d="M7 9v3.5h10V9"/><path d="M4 16.5l3-4h10l3 4z"/><path d="M6 16.5V21h12v-4.5M10.5 21v-3h3v3"/>',
  onsen: '<path d="M3.5 15.5a8.5 5 0 0 0 17 0z"/><path d="M8 11.5c-1.2-1.5 1.2-2.5 0-4.5M12 11.5c-1.2-1.5 1.2-2.5 0-4.5M16 11.5c-1.2-1.5 1.2-2.5 0-4.5"/>',
  lighthouse: '<path d="M9 21l1.2-12h3.6L15 21z"/><path d="M8 9h8M10 9V6.5h4V9M12 6.5V4.5M6 21h12"/><path d="M4.5 5L8 6.5M19.5 5L16 6.5"/>',
  telescope: '<path d="M4 13.5l12-6.5 2 3.5-12 6.5z"/><path d="M16 7l1.5-1 3 5-1.5 1"/><path d="M10 14.5l-3 6.5M11 13.5l3 7.5"/>',
  antenna: '<path d="M12 8L7 21M12 8l5 13M8.5 17h7M10 13h4"/><circle cx="12" cy="6" r="1.5"/><path d="M8 3a6 6 0 0 0 0 6.5M16 3a6 6 0 0 1 0 6.5"/>',
  military: '<circle cx="12" cy="12" r="9"/><path d="M12 6.5l1.6 3.4 3.7.5-2.7 2.5.7 3.7L12 14.8l-3.3 1.8.7-3.7-2.7-2.5 3.7-.5z"/>',
  bars: '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M8 3.5v17M12 3.5v17M16 3.5v17"/>',
  barn: '<path d="M3 10.5L12 4l9 6.5V21H3z"/><path d="M8 21v-7h8v7M8 14l8 7M16 14l-8 7"/>',
  tree: '<path d="M12 2.5l6 8h-3l4 5.5H5l4-5.5H6z"/><path d="M12 16v5.5"/>',
  dam: '<path d="M3 5h4l3 15H3"/><path d="M13 10c2 0 2 1.2 4 1.2s2-1.2 4-1.2M12 14.5c2 0 2.5 1.2 4.5 1.2s2-1.2 4.5-1.2M11 19c2 0 3 1.2 5 1.2s2.5-1.2 5-1.2"/>',
  ferris: '<circle cx="12" cy="10" r="7"/><path d="M12 3v14M5 10h14"/><path d="M9 21l3-11 3 11M7 21h10"/>',
  pier: '<path d="M2 9h20M5 9v8M12 9v8M19 9v8"/><path d="M2 19c2 0 2-1.2 4-1.2s2 1.2 4 1.2 2-1.2 4-1.2 2 1.2 4 1.2 2-1.2 4-1.2"/>',
  binoculars: '<circle cx="6.5" cy="15.5" r="3.5"/><circle cx="17.5" cy="15.5" r="3.5"/><path d="M10 15.5h4M4 13l2-7.5h3l1 10M20 13l-2-7.5h-3l-1 10"/>',
  ramp: '<path d="M2.5 20.5h19v-11z"/><path d="M4 9.5l4.5-4.5M5.5 5h3v3"/>',
  checkered: '<path d="M5 21V3.5"/><path d="M5 4h14v9H5"/><path d="M5 8.5h14M9.7 4v9M14.3 4v9"/>',
  mission: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6.5M12 16.8v.2"/>',
  gem: '<path d="M6 3.5h12l3.5 5L12 21 2.5 8.5z"/><path d="M2.5 8.5h19M9.5 3.5l-2 5L12 21l4.5-12.5-2-5"/>',
  parking: '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="M9.5 17V7h3.5a3 3 0 0 1 0 6H9.5"/>',
  mountain: '<path d="M2.5 19.5L9 8l4 6 2.5-3.5 6 9z"/><path d="M7.5 10.6L9 12l1.3-1.6"/>',
  beach: '<path d="M3 11a9 9 0 0 1 18 0z"/><path d="M12 11v10M12 2v0"/><path d="M7 21h10"/>',
  pin: '<path d="M12 21.5s7-6.3 7-11.5a7 7 0 0 0-14 0c0 5.2 7 11.5 7 11.5z"/><circle cx="12" cy="10" r="2.5"/>',
  flag: '<path d="M5.5 21V3.5"/><path d="M5.5 4.5h12l-2.5 4 2.5 4h-12"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 5.5H4.5V7A3.5 3.5 0 0 0 8 10.5M16 5.5h3.5V7a3.5 3.5 0 0 1-3.5 3.5M12 13v4M8.5 20h7M9.5 17h5"/>',
  medal: '<circle cx="12" cy="15" r="5.5"/><path d="M8.5 10.5L5.5 3h4l2.5 5M15.5 10.5L18.5 3h-4L12 8"/>',
  crown: '<path d="M3.5 18.5L2.5 7l5 4.5L12 4l4.5 7.5 5-4.5-1 11.5z"/><path d="M4 21h16"/>',

  // ---- weather / time ------------------------------------------------------------------------
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>',
  cloud: '<path d="M7 19a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.4 1.5A3.8 3.8 0 0 1 17.5 19z"/>',
  cloud_sun: '<path d="M7.8 6.3A4 4 0 0 1 14.6 8"/><path d="M9 1.8v1.4M3 7.8h1.4M4.6 3.4l1 1"/><path d="M7.5 20a3.8 3.8 0 0 1-.5-7.6 5 5 0 0 1 9.6 1.2 3.2 3.2 0 0 1 .4 6.4z"/>',
  cloud_moon: '<path d="M14 7.5A4.5 4.5 0 0 1 8 3.3a4.5 4.5 0 0 0 1.4 7.6"/><path d="M7.5 20a3.8 3.8 0 0 1-.5-7.6 5 5 0 0 1 9.6 1.2 3.2 3.2 0 0 1 .4 6.4z"/>',
  rain: CLOUD_HI + '<path d="M8 18l-1 2.5M12 18l-1 2.5M16 18l-1 2.5"/>',
  storm: CLOUD_HI + '<path d="M12.5 13.5l-2.5 4h3.5l-2 4"/>',
  fog: '<path d="M6.5 11a4 4 0 0 1 .2-7.9 5.5 5.5 0 0 1 10.4 1.4A3.3 3.3 0 0 1 17 11"/><path d="M3 14.5h18M5 18h14M8 21.5h8"/>',
  snow: '<path d="M12 2.5v19M3.8 7.2l16.4 9.6M3.8 16.8l16.4-9.6"/><path d="M9.5 3.8L12 5.6l2.5-1.8M9.5 20.2L12 18.4l2.5 1.8"/>',
  wind: '<path d="M3 8.5h11a2.5 2.5 0 1 0-2.5-2.5M3 12.5h15a3 3 0 1 1-3 3M3 16.5h7"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  timer: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 13.5V9.5M9.5 2.5h5M18.5 6.5l1.5-1.5"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',

  // ---- status / economy ----------------------------------------------------------------------
  heart: '<path d="M12 20.5C5 15.5 3 12 3 8.8A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 9 1.8c0 3.2-2 6.7-9 11.7z"/>',
  shield: '<path d="M12 3l8 3v5.5c0 4.7-3.2 8-8 9.5-4.8-1.5-8-4.8-8-9.5V6z"/>',
  bubbles: '<circle cx="8" cy="15" r="4"/><circle cx="16" cy="8" r="3"/><circle cx="17.5" cy="16.5" r="1.8"/>',
  star: '<path d="M12 3l2.7 5.7 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 3 1.2-6.2L3 9.5l6.3-.8z"/>',
  yen: '<path d="M6 4l6 8 6-8M12 12v8M7 12h10M7 16h10"/>',
  coin: '<circle cx="12" cy="12" r="8.5"/><path d="M8.8 7.5L12 11.5l3.2-4M12 11.5v5M9.2 12.8h5.6M9.2 15.3h5.6"/>',
  cash: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 9v6M18 9v6"/>',
  wallet: '<path d="M4 7.5h15a1.5 1.5 0 0 1 1.5 1.5v10A1.5 1.5 0 0 1 19 20.5H5A1.5 1.5 0 0 1 3.5 19V6A2.5 2.5 0 0 1 6 3.5h11v4"/><path d="M16 14h.01"/>',
  gift: '<rect x="3.5" y="8" width="17" height="4" rx="1"/><path d="M5 12v8.5h14V12M12 8v12.5"/><path d="M12 8C10 4 7 4 7 6s3 2 5 2c2 0 5 0 5-2s-3-2-5 2z"/>',
  cart: '<path d="M3 4h2.5l2.2 10.5h10.3L20 7H6.5"/><circle cx="9" cy="19" r="1.5"/><circle cx="17" cy="19" r="1.5"/>',
  bag: '<path d="M5 8.5h14l-1 12H6z"/><path d="M9 8.5V7a3 3 0 0 1 6 0v1.5"/>',
  fuel: '<path d="M5 20V5a1.5 1.5 0 0 1 1.5-1.5h6A1.5 1.5 0 0 1 14 5v15z"/><path d="M4 20h11M7.5 7h4v4h-4z"/><path d="M14 9l4 3v5.5a1.5 1.5 0 0 0 3 0V9l-2.5-3"/>',
  wrench: '<path d="M14.5 6.5a4.5 4.5 0 0 0-6 5.6L3.5 17a2.1 2.1 0 0 0 3 3l5-5a4.5 4.5 0 0 0 5.6-6l-3 3-2.6-.5-.5-2.6z"/>',
  skull: '<path d="M5 11a7 7 0 0 1 14 0c0 2.4-1 4-2.5 5v3.5h-9V16C6 15 5 13.4 5 11z"/><circle cx="9.3" cy="11" r="1.4"/><circle cx="14.7" cy="11" r="1.4"/><path d="M10.5 19.5v-2M13.5 19.5v-2"/>',
  fire: '<path d="M12 21c-3.6 0-6-2.5-6-5.8 0-2.7 1.7-4.3 3-6.2.9 1.3 1 2.3 1 3 2-1.5 3.2-4.2 2.5-8.5 3.5 2.3 5.5 6 5.5 10.5 0 4-2.4 7-6 7z"/>',
  bolt: '<path d="M13.5 2.5L5 13.5h6l-1 8L19 10.5h-6.3z"/>',
  person: '<circle cx="12" cy="6.5" r="3"/><path d="M5.5 20.5a6.5 6.5 0 0 1 13 0"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14a6.5 6.5 0 0 1 3 6"/>',
  chat: '<path d="M4 5h16v11H10.5L6 20v-4H4z"/>',
  news: '<path d="M4 5h13v14H6a2 2 0 0 1-2-2z"/><path d="M17 9h3v8a2 2 0 0 1-2 2M7.5 9h6M7.5 12.5h6M7.5 16h4"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 6.5l8.5 6.5 8.5-6.5"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  photo: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><circle cx="8.5" cy="9.5" r="1.8"/><path d="M21 15.5l-5-5-9 9"/>',
  film: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3z"/>',

  // ---- UI ------------------------------------------------------------------------------------
  arrow_up: '<path d="M12 20V5M5.5 11.5L12 5l6.5 6.5"/>',
  arrow_down: '<path d="M12 4v15M5.5 12.5L12 19l6.5-6.5"/>',
  arrow_left: '<path d="M20 12H5M11.5 5.5L5 12l6.5 6.5"/>',
  arrow_right: '<path d="M4 12h15M12.5 5.5L19 12l-6.5 6.5"/>',
  chevron_up: '<path d="M5 15l7-7 7 7"/>',
  chevron_down: '<path d="M5 9l7 7 7-7"/>',
  chevron_left: '<path d="M15 5l-7 7 7 7"/>',
  chevron_right: '<path d="M9 5l7 7-7 7"/>',
  back: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M4.5 12.5l5 5L19.5 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  menu: '<path d="M4 6.5h16M4 12h16M4 17.5h16"/>',
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  list: '<path d="M8.5 6.5h12M8.5 12h12M8.5 17.5h12M4 6.5h.01M4 12h.01M4 17.5h.01"/>',
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5l5 5"/>',
  filter: '<path d="M3.5 5h17l-6.5 8v6l-4 2v-8z"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
  nav: '<path d="M12 3l7 17-7-4-7 4z"/>',
  locate: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.5"/><path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3"/>',
  route: '<circle cx="6" cy="18.5" r="2.5"/><circle cx="18" cy="5.5" r="2.5"/><path d="M8.5 18.5H16a3 3 0 0 0 0-6H8a3 3 0 0 1 0-6h7.5"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  trash: '<path d="M4 6.5h16M9.5 6.5V4h5v2.5M6 6.5l1 14h10l1-14"/><path d="M10 10.5v6M14 10.5v6"/>',
  edit: '<path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8 18.5z"/><path d="M14.5 6l3 3"/>',
  share: '<circle cx="18" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/><path d="M8.2 10.8l7.6-4.1M8.2 13.2l7.6 4.1"/>',
  save: '<path d="M5 3.5h11l3.5 3.5v12a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 5 3.5z"/><path d="M7.5 3.5v5h8v-5M7.5 20.5v-6h9v6"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>',
  sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  speaker: '<path d="M4 9.5v5h3.5l5 4v-13l-5 4z"/><path d="M16 9a4.2 4.2 0 0 1 0 6"/>',
  volume: '<path d="M4 9.5v5h3.5l5 4v-13l-5 4z"/><path d="M16 9a4.2 4.2 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>',
  mute: '<path d="M4 9.5v5h3.5l5 4v-13l-5 4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
  vibrate: '<rect x="7.5" y="3.5" width="9" height="17" rx="2"/><path d="M3.5 8v8M20.5 8v8"/>',
  joystick: '<circle cx="12" cy="7.5" r="3.5"/><path d="M12 11v5"/><path d="M4 17.5c0-1 1-1.5 2-1.5h12c1 0 2 .5 2 1.5V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z"/>',
  swap: '<path d="M7 4L3 8l4 4M3 8h14M17 12l4 4-4 4M21 16H7"/>',
  eye: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/>',
  eye_off: '<path d="M3 3l18 18"/><path d="M10.6 5.6A10 10 0 0 1 12 5.5c6.4 0 10 6.5 10 6.5a17 17 0 0 1-3 3.8M6.6 6.6C3.7 8.4 2 12 2 12s3.6 6.5 10 6.5c1.6 0 3-.4 4.3-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  unlock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 7.7-1.5"/>',
  warning: '<path d="M12 3.5l9.5 16.5h-19z"/><path d="M12 10v4.5M12 17.3v.2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.3v.2"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 16.8v.2"/>',
  battery: '<rect x="2.5" y="7.5" width="17" height="9" rx="2"/><path d="M21.5 10.5v3M5.5 10.5v3M8.5 10.5v3"/>',
  signal: '<path d="M4 20v-3M9 20v-7M14 20V9M19 20V4"/>',
  wifi: '<path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.5 16a5 5 0 0 1 7 0"/><path d="M12 19.5h.01"/>',
  dot: '<circle cx="12" cy="12" r="4"/>',
};

/** Icon names grouped for documentation, galleries and tests. */
export const ICON_GROUPS = {
  actions: ['attack', 'jump', 'sprint', 'crouch', 'aim', 'interact', 'hand', 'wave', 'push', 'throw', 'sit', 'swim', 'climb', 'dance', 'run', 'key', 'door', 'drop', 'car_enter', 'enter', 'exit', 'reload', 'weapon', 'emote', 'gadget', 'parachute', 'jetpack', 'grapple', 'glider', 'spawn', 'magic', 'explosion', 'bomb', 'handbrake', 'horn', 'lights', 'radio', 'camera', 'phone', 'map', 'gas', 'brake', 'steer', 'speed', 'nitro', 'engine', 'siren', 'yaw_left', 'yaw_right'],
  weapons: Object.keys(ICONS).filter((k) => k.indexOf('w_') === 0),
  vehicles: ['car', 'police_car', 'taxi', 'truck', 'kei_truck', 'van', 'bus', 'scooter', 'bike', 'boat', 'heli', 'plane', 'tank', 'train', 'anchor'],
  places: ['home', 'hospital', 'medkit', 'police', 'hydrant', 'shirt', 'store', 'bowl', 'glass', 'coffee', 'vending', 'tag', 'spray', 'scissors', 'bank', 'card', 'dice', 'dumbbell', 'pawn', 'gamepad', 'bed', 'hangar', 'helipad', 'stadium', 'torii', 'pagoda', 'onsen', 'lighthouse', 'telescope', 'antenna', 'military', 'bars', 'barn', 'tree', 'dam', 'ferris', 'pier', 'binoculars', 'ramp', 'checkered', 'mission', 'gem', 'parking', 'mountain', 'beach', 'pin', 'flag', 'target', 'trophy', 'medal', 'crown'],
  weather: ['sun', 'moon', 'cloud', 'cloud_sun', 'cloud_moon', 'rain', 'storm', 'fog', 'snow', 'wind', 'clock', 'timer', 'calendar'],
  status: ['heart', 'shield', 'bubbles', 'star', 'yen', 'coin', 'cash', 'wallet', 'gift', 'cart', 'bag', 'fuel', 'wrench', 'skull', 'fire', 'bolt', 'person', 'users', 'chat', 'news', 'mail', 'bell', 'photo', 'film'],
  ui: ['arrow_up', 'arrow_down', 'arrow_left', 'arrow_right', 'chevron_up', 'chevron_down', 'chevron_left', 'chevron_right', 'back', 'close', 'check', 'plus', 'minus', 'menu', 'more', 'list', 'grid', 'search', 'filter', 'layers', 'compass', 'nav', 'locate', 'route', 'expand', 'trash', 'edit', 'share', 'save', 'gear', 'sliders', 'speaker', 'volume', 'mute', 'vibrate', 'joystick', 'swap', 'eye', 'eye_off', 'lock', 'unlock', 'warning', 'info', 'help', 'battery', 'signal', 'wifi', 'pause', 'play', 'stop', 'skip_next', 'skip_prev', 'zoom_in', 'zoom_out', 'rotate_left', 'rotate_right', 'dot'],
};

/**
 * registerIcon(name, svg, {override}) → bool. Adds an icon to the shared table (DOM markup and the
 * canvas Path2D cache). `svg` is the inner markup of a 24×24 stroke icon (`<path d="…"/>` …) or a
 * whole `<svg …>…</svg>` string (its children are used). Existing names are kept unless
 * `override` is true. Listeners (theme.js) keep `G.ui.iconNames` in sync.
 * @param {string} name
 * @param {string} svg
 * @param {{override?: boolean}} [opts]
 * @returns {boolean} true when the table changed
 */
export function registerIcon(name, svg, opts) {
  if (!name || typeof name !== 'string' || typeof svg !== 'string' || !svg) return false;
  if (ICONS[name] && !(opts && opts.override)) return false;
  let inner = svg.trim();
  const m = /^<svg[^>]*>([\s\S]*)<\/svg>$/i.exec(inner);
  if (m) inner = m[1];
  const isNew = !ICONS[name];
  ICONS[name] = inner;
  pathCache.delete(name);
  for (let i = 0; i < iconListeners.length; i++) iconListeners[i](name, isNew);
  return true;
}
const iconListeners = [];
/** onIconRegistered(fn(name, isNew)) — internal hook (theme.js keeps the name list in sync) */
export function onIconRegistered(fn) {
  if (typeof fn === 'function') iconListeners.push(fn);
}

/** Weapon id → icon name (`w_<id>` when it exists). */
export function weaponIcon(id, fallback) {
  const k = 'w_' + id;
  return ICONS[k] ? k : fallback && ICONS[fallback] ? fallback : 'weapon';
}

/**
 * icon(name, size=24, cls='') → SVG markup string. Unknown names fall back to a dot. The icon
 * inherits the text colour of its container (`currentColor`).
 * @param {string} name
 * @param {number} [size]
 * @param {string} [cls]
 * @returns {string}
 */
export function icon(name, size = 24, cls = '') {
  const inner = ICONS[name] || ICONS.dot;
  return (
    '<svg class="mg-icon' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" width="' + size + '" height="' + size +
    '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    inner + '</svg>'
  );
}

// ---- canvas: icon → Path2D ---------------------------------------------------------------------

const pathCache = new Map();
const ATTR = /([a-z-]+)="([^"]*)"/g;

function attrs(s) {
  const o = {};
  let m;
  ATTR.lastIndex = 0;
  while ((m = ATTR.exec(s))) o[m[1]] = m[2];
  return o;
}

function n(v) {
  const f = parseFloat(v);
  return Number.isFinite(f) ? f : 0;
}

/** SVG element markup → path data (path, circle, ellipse, rect, line). */
function toPathData(inner) {
  let d = '';
  const re = /<(path|circle|ellipse|rect|line)\s([^>]*)\/>/g;
  let m;
  while ((m = re.exec(inner))) {
    const a = attrs(m[2]);
    if (m[1] === 'path') d += (a.d || '') + ' ';
    else if (m[1] === 'circle' || m[1] === 'ellipse') {
      const cx = n(a.cx);
      const cy = n(a.cy);
      const rx = m[1] === 'circle' ? n(a.r) : n(a.rx);
      const ry = m[1] === 'circle' ? n(a.r) : n(a.ry);
      d += 'M' + (cx - rx) + ' ' + cy + 'a' + rx + ' ' + ry + ' 0 1 0 ' + 2 * rx + ' 0a' + rx + ' ' + ry + ' 0 1 0 ' + -2 * rx + ' 0z ';
    } else if (m[1] === 'rect') {
      const x = n(a.x);
      const y = n(a.y);
      const w = n(a.width);
      const h = n(a.height);
      const r = Math.min(n(a.rx), w / 2, h / 2);
      if (r > 0) {
        d += 'M' + (x + r) + ' ' + y + 'h' + (w - 2 * r) + 'a' + r + ' ' + r + ' 0 0 1 ' + r + ' ' + r + 'v' + (h - 2 * r) +
          'a' + r + ' ' + r + ' 0 0 1 ' + -r + ' ' + r + 'h' + -(w - 2 * r) + 'a' + r + ' ' + r + ' 0 0 1 ' + -r + ' ' + -r +
          'v' + -(h - 2 * r) + 'a' + r + ' ' + r + ' 0 0 1 ' + r + ' ' + -r + 'z ';
      } else d += 'M' + x + ' ' + y + 'h' + w + 'v' + h + 'h' + -w + 'z ';
    } else if (m[1] === 'line') {
      d += 'M' + n(a.x1) + ' ' + n(a.y1) + 'L' + n(a.x2) + ' ' + n(a.y2) + ' ';
    }
  }
  return d;
}

/**
 * iconPath(name) → Path2D in the 24×24 icon space (cached), or null without Path2D support.
 * Draw with `ctx.stroke(path)` after scaling (lineWidth 2 / scale, round caps and joins).
 * @param {string} name
 * @returns {Path2D|null}
 */
export function iconPath(name) {
  let p = pathCache.get(name);
  if (p !== undefined) return p;
  p = null;
  try {
    if (typeof Path2D === 'function') p = new Path2D(toPathData(ICONS[name] || ICONS.dot));
  } catch (_) {
    p = null;
  }
  pathCache.set(name, p);
  return p;
}

/**
 * drawIcon(ctx, name, x, y, size, color, lineWidth=2) — strokes an icon centred on (x, y).
 * @param {CanvasRenderingContext2D} ctx
 */
export function drawIcon(ctx, name, x, y, size, color, lineWidth = 2) {
  const p = iconPath(name);
  if (!p) return;
  const s = size / 24;
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2);
  ctx.scale(s, s);
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.stroke(p);
  ctx.restore();
}
