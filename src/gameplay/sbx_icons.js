// MUGEN CITY — sandbox icon additions (module `sandbox`). Extra 24×24 stroke icons in the house
// style of src/ui/icons.js, added to the shared ICONS table at import time (never overwriting an
// existing name) so G.ui.icon / rows / cards / wheels / toasts can use them by name.

import { registerIcon } from '../ui/icons.js';

export const SBX_ICONS = {
  ufo: '<ellipse cx="12" cy="12.5" rx="9.5" ry="3"/><path d="M7.5 11a4.5 4.5 0 0 1 9 0"/><path d="M8 15.5l-1.5 4M16 15.5l1.5 4M12 15.8v4.2"/>',
  meteor: '<circle cx="15" cy="15" r="4.5"/><path d="M11.8 11.8L3 3M14 9.5L7 2.5M9.5 14L2.5 7"/>',
  zombie: '<circle cx="12" cy="6" r="3.2"/><path d="M8.5 21l1.5-7 4 0 1.2 7"/><path d="M10 11l-5 1.5M14 11l5 1"/><path d="M10.6 5.6h.01M13.4 6.2h.01"/>',
  kaiju: '<path d="M5 21l1.5-6-2.5-3 3-1 1-4 3 2 2-3 1.5 3 3.5-.5-1 3.5 2 2-3.5 1.5L17 21"/><path d="M10 21v-3h4v3"/>',
  quake: '<path d="M2 12h3l2-5 3 10 3-12 3 9 2-2h4"/>',
  antigrav: '<circle cx="12" cy="12" r="8.5"/><path d="M12 16V8M9 10.5l3-3 3 3"/><path d="M7.5 18.5h9"/>',
  chain: '<circle cx="7" cy="16" r="3.5"/><circle cx="16.5" cy="9" r="4.5"/><path d="M19 3.5l1-1.5M21 6.5h1.5M9.5 13.5l3-2"/>',
  drone: '<circle cx="5.5" cy="6" r="2.5"/><circle cx="18.5" cy="6" r="2.5"/><circle cx="5.5" cy="18" r="2.5"/><circle cx="18.5" cy="18" r="2.5"/><rect x="9" y="9.5" width="6" height="5" rx="1.5"/><path d="M7.3 7.8L9 9.5M16.7 7.8L15 9.5M7.3 16.2L9 14.5M16.7 16.2L15 14.5"/>',
  boombox: '<rect x="2.5" y="8" width="19" height="11" rx="2"/><circle cx="7.5" cy="13.5" r="3"/><circle cx="16.5" cy="13.5" r="3"/><path d="M7 8V5.5h10V8M11 11h2"/>',
  magnet: '<path d="M6 3v8a6 6 0 0 0 12 0V3"/><path d="M6 7h4M14 7h4M10 3v8a2 2 0 0 0 4 0V3"/>',
  portal: '<ellipse cx="12" cy="12" rx="5.5" ry="9"/><ellipse cx="12" cy="12" rx="2.5" ry="5"/><path d="M3 12h2M19 12h2"/>',
  scanner: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M4 12h16"/><circle cx="12" cy="12" r="3"/>',
  megaphone: '<path d="M3 10v4h3l8 5V5L6 10H3z"/><path d="M17.5 8.5a5 5 0 0 1 0 7M20 6a8.5 8.5 0 0 1 0 12"/>',
  skate: '<path d="M4 14h11l3-6h2"/><path d="M4 14v2h14l2-3"/><circle cx="7" cy="19" r="1.6"/><circle cx="15" cy="19" r="1.6"/><path d="M2 10h4M1 7h5"/>',
  hoverboard: '<path d="M2.5 12.5c0-1.4 1-2 2.5-2h14c1.5 0 2.5.6 2.5 2s-1 2-2.5 2H5c-1.5 0-2.5-.6-2.5-2z"/><path d="M6 17.5h3M10.5 18.5h3M15 17.5h3"/>',
  watch: '<circle cx="12" cy="12" r="6"/><path d="M12 9v3l2 1.5"/><path d="M9 6.5L9.5 2.5h5l.5 4M9 17.5l.5 4h5l.5-4"/>',
  loop: '<path d="M3 20h6.5a6.5 6.5 0 1 0-1-12.9"/><path d="M11 20h10"/>',
  pipe: '<ellipse cx="6" cy="12" rx="3" ry="6.5"/><path d="M6 5.5h12M6 18.5h12"/><path d="M18 5.5a3 6.5 0 0 1 0 13"/>',
  wall: '<rect x="3" y="5" width="18" height="14" rx="1"/><path d="M3 9.7h18M3 14.3h18M9 5v4.7M15 5v4.7M6 9.7v4.6M12 9.7v4.6M18 9.7v4.6M9 14.3V19M15 14.3V19"/>',
  block: '<path d="M12 2.8l8.5 4.6v9.2L12 21.2l-8.5-4.6V7.4z"/><path d="M3.5 7.4L12 12l8.5-4.6M12 12v9.2"/>',
  bridge: '<path d="M2 10h20M2 14h20"/><path d="M5 14v6M19 14v6M12 14v6"/><path d="M3 10c3-4 6-4 9 0 3-4 6-4 9 0"/>',
  boost_pad: '<rect x="4" y="2.5" width="16" height="19" rx="2"/><path d="M8 12l4-4 4 4M8 17l4-4 4 4"/>',
  bounce_pad: '<rect x="3" y="16" width="18" height="4" rx="1.5"/><path d="M7 16c0-3 2.5-3 2.5-6S7 7 7 4M12 16c0-3 2.5-3 2.5-6S12 7 12 4M17 16c0-3 2.5-3 2.5-6S17 7 17 4"/>',
  trampoline: '<ellipse cx="12" cy="10" rx="9" ry="3"/><path d="M5 12l-1 8M19 12l1 8M12 13v7"/><path d="M12 7V2.5M10 4.5l2-2 2 2"/>',
  ball: '<circle cx="12" cy="12" r="9"/><path d="M3.5 9.5c5 2.5 12 2.5 17 0M5 17c4-2.5 10-2.5 14 0M12 3c-3 5-3 13 0 18"/>',
  paw: '<circle cx="7" cy="9" r="1.8"/><circle cx="11" cy="5.5" r="1.8"/><circle cx="15.5" cy="6.5" r="1.8"/><circle cx="18" cy="10.5" r="1.8"/><path d="M8.5 17.5c0-3 2-5.5 4.5-5.5s4 2 4 4.5c0 2-1.5 3.5-3.5 3.5-1.5 0-2-1-3.5-1s-1.5.5-1.5-1.5z"/>',
  crate: '<rect x="3.5" y="5" width="17" height="15" rx="1"/><path d="M3.5 10h17M3.5 15h17M8 5l8 15"/>',
  barrel: '<path d="M6 4h12M6 20h12M6 4c-1.3 2.5-1.3 13.5 0 16M18 4c1.3 2.5 1.3 13.5 0 16"/><path d="M5.3 9h13.4M5.3 15h13.4"/>',
  teleport: '<circle cx="12" cy="12" r="2.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  wing: '<path d="M2 15c5-1 8-4 10-10 2 6 5 9 10 10"/><path d="M5 18.5c3-.6 5-2 7-4.5 2 2.5 4 3.9 7 4.5"/>',
  ghost: '<path d="M5 21V10a7 7 0 0 1 14 0v11l-2.3-2-2.4 2-2.3-2-2.3 2-2.4-2z"/><path d="M9.5 10h.01M14.5 10h.01"/>',
  scale_up: '<path d="M4 20l7-7M4 14v6h6M20 4l-7 7M14 4h6v6"/>',
  scale_down: '<path d="M10 14l-6 6M4 14h6v6M14 10l6-6M14 4v6h6"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  balloon: '<path d="M12 3c-3.6 0-6 2.8-6 6.2 0 3.8 3.2 6.6 6 7.3 2.8-.7 6-3.5 6-7.3C18 5.8 15.6 3 12 3z"/><path d="M11 16.5l2 0-1 2c-1 1.3 1 2 0 3.5"/>',
  freeze: '<path d="M12 2v20M3.3 7l17.4 10M20.7 7L3.3 17"/><path d="M9.5 3.5L12 6l2.5-2.5M9.5 20.5L12 18l2.5 2.5"/>',
  launch: '<path d="M12 2.5c3 2.5 4.5 6 4.5 10l-2 3h-5l-2-3c0-4 1.5-7.5 4.5-10z"/><path d="M9.5 15.5L7 21M14.5 15.5L17 21M12 18v4"/><circle cx="12" cy="9" r="1.5"/>',
  clone: '<rect x="8" y="8" width="12.5" height="12.5" rx="2"/><path d="M15.5 8V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v9A1.5 1.5 0 0 0 5 15.5h3"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  gravity: '<circle cx="12" cy="7" r="3.5"/><path d="M12 12.5v8M8.5 17l3.5 3.5 3.5-3.5"/>',
  tsunami_free: '<path d="M2 15c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2"/>',
  crowd: '<circle cx="7" cy="7" r="2.3"/><circle cx="17" cy="7" r="2.3"/><circle cx="12" cy="5.5" r="2.3"/><path d="M3 19c0-3 1.8-5.5 4-5.5M21 19c0-3-1.8-5.5-4-5.5M7.5 20c0-4 2-7 4.5-7s4.5 3 4.5 7"/>',
  rope: '<path d="M4 18c3-6 5 2 8-4s5 2 8-6"/><circle cx="4" cy="18" r="1.8"/><circle cx="20" cy="8" r="1.8"/>',
  paint: '<rect x="6.5" y="9" width="8" height="12" rx="2"/><path d="M8.5 9V6h4v3M14.5 6.5h2M19 4.5h.01M19 7.5h.01M21 6h.01M17.5 9.5h.01"/>',
  crane: '<path d="M6 21V4h1.5M6 4l14 2v2H6M17 8v5"/><circle cx="17" cy="16" r="2.8"/><path d="M3 21h7"/>',
  cannon: '<circle cx="8" cy="17" r="3.5"/><path d="M6.5 13.6l10.5-9 3 3.2-10 10"/><path d="M3 21h10"/>',
  firework: '<path d="M12 21v-6"/><path d="M12 3v3M5.6 5.6l2.1 2.1M18.4 5.6l-2.1 2.1M3 12h3M18 12h3M7.7 16.3l-1.6 1.6M16.3 16.3l1.6 1.6"/><circle cx="12" cy="11" r="1.6"/>',
  soccer: '<circle cx="12" cy="12" r="9"/><path d="M12 8l3.5 2.5-1.3 4h-4.4l-1.3-4z"/><path d="M12 3v5M15.5 10.5l5-1.5M14.2 14.5l3 4.5M9.8 14.5l-3 4.5M8.5 10.5l-5-1.5"/>',
  bowling: '<circle cx="9" cy="15" r="6"/><path d="M7.5 13h.01M10 12h.01M9 14.5h.01"/><path d="M17.5 3c1.5 0 2 1.5 1.5 3-.4 1.2.9 2.5 1 5 .1 3-1 5-2.5 5s-2.6-2-2.5-5c.1-2.5 1.4-3.8 1-5-.5-1.5 0-3 1.5-3z"/>',
  hoop: '<rect x="4" y="3" width="16" height="9" rx="1"/><path d="M8 12h8l-1.2 8H9.2z"/><path d="M9.5 16h5M10 8h4"/>',
  replay: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 3v5h5"/><path d="M10 9l5 3-5 3z"/>',
  broom: '<path d="M15 2.5l-3.5 8.5"/><path d="M6.5 11h9l2 10h-13z"/><path d="M9 15v6M12 15v6M15 15v6"/>',
  domino: '<rect x="3" y="6" width="5" height="14" rx="1"/><path d="M11 20l3-13.5 4.5 1-3 13.5z"/><path d="M5.5 10h.01M5.5 15h.01"/>',
  dancefloor: '<path d="M3 15h18l-2 6H5z"/><path d="M9 15l-1 6M15 15l1 6M12 15v6"/><circle cx="12" cy="6" r="3"/><path d="M12 2v1M7 6H6M18 6h-1"/>',
  sizeray: '<path d="M3 21l6-6"/><rect x="7.5" y="9.5" width="7" height="5" rx="1.5" transform="rotate(-45 11 12)"/><path d="M14 4h6v6M20 4l-4 4"/>',
  cinema: '<rect x="2.5" y="6" width="13" height="12" rx="2"/><path d="M15.5 10l6-3.5v11l-6-3.5"/><path d="M6 10h5"/>',
};

// G.ui.registerIcon is the same function (theme.js); imported directly so the icons exist at import time
for (const k in SBX_ICONS) registerIcon(k, SBX_ICONS[k]);

export default SBX_ICONS;
