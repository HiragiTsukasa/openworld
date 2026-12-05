// MUGEN CITY — small procedural SVG artwork shared by the title, loading screen and phone
// (∞ emblem, skyline silhouettes, wallpapers). Pure string builders, no DOM state.

let uid = 0;

/**
 * emblemSVG({size, stroke, draw, loader}) → SVG markup of the ∞ emblem (cyan → white → coral
 * gradient stroke). `draw` adds the draw-in animation class, `loader` a running highlight dash.
 */
export function emblemSVG(opts) {
  const o = opts || {};
  const id = 'mgE' + ++uid;
  const sw = o.stroke || 9;
  const path = 'M64 32C54 14 26 12 20 32S50 52 64 32 92 12 108 32 78 52 64 32Z';
  return (
    '<svg class="mg-emblem' + (o.draw ? ' draw' : '') + (o.loader ? ' loader' : '') + '" viewBox="0 0 128 64" width="' + (o.size || 128) + '" height="' + Math.round((o.size || 128) / 2) + '" aria-hidden="true">' +
    '<defs><linearGradient id="' + id + '" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#2DE2E6"/><stop offset=".5" stop-color="#ffffff"/><stop offset="1" stop-color="#FF3D71"/></linearGradient></defs>' +
    '<path class="glow" d="' + path + '" fill="none" stroke="url(#' + id + ')" stroke-width="' + (sw + 6) + '" stroke-linecap="round" opacity=".22"/>' +
    '<path class="main" d="' + path + '" fill="none" stroke="url(#' + id + ')" stroke-width="' + sw + '" stroke-linecap="round" pathLength="100"/>' +
    (o.loader ? '<path class="run" d="' + path + '" fill="none" stroke="#fff" stroke-width="' + Math.max(2, sw - 4) + '" stroke-linecap="round" pathLength="100"/>' : '') +
    '</svg>'
  );
}

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * skylineSVG({seed, width=400, height=140, color, windows=true, layers=2}) → SVG markup of a
 * city skyline silhouette (back layer lighter, front layer darker, lit windows, a tower and a
 * ferris wheel) anchored to the bottom; scales to its container width.
 */
export function skylineSVG(opts) {
  const o = opts || {};
  const W = o.width || 400;
  const H = o.height || 140;
  const r = rng(o.seed || 7);
  const back = o.back || 'rgba(60,40,110,.55)';
  const front = o.color || '#0a0c1a';
  let s = '<svg class="mg-skyline" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMax slice" width="100%" height="100%" aria-hidden="true">';
  // back layer
  let x = -4;
  s += '<g fill="' + back + '">';
  while (x < W) {
    const w = 14 + r() * 26;
    const h = H * (0.25 + r() * 0.5);
    s += '<rect x="' + x.toFixed(1) + '" y="' + (H - h).toFixed(1) + '" width="' + (w + 1).toFixed(1) + '" height="' + h.toFixed(1) + '"/>';
    x += w;
  }
  // radio tower
  const tx = W * (0.62 + r() * 0.1);
  s += '<path d="M' + (tx - 7) + ' ' + H + 'L' + tx + ' ' + (H * 0.06) + 'L' + (tx + 7) + ' ' + H + 'Z"/>';
  s += '</g>';
  // ferris wheel
  const fx = W * (0.12 + r() * 0.08);
  const fr = H * 0.22;
  const fy = H - fr - 10;
  s += '<g fill="none" stroke="' + back + '" stroke-width="2"><circle cx="' + fx.toFixed(1) + '" cy="' + fy.toFixed(1) + '" r="' + fr.toFixed(1) + '"/>';
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI;
    s += '<path d="M' + (fx - Math.cos(a) * fr).toFixed(1) + ' ' + (fy - Math.sin(a) * fr).toFixed(1) + 'L' + (fx + Math.cos(a) * fr).toFixed(1) + ' ' + (fy + Math.sin(a) * fr).toFixed(1) + '"/>';
  }
  s += '<path d="M' + (fx - 8) + ' ' + H + 'L' + fx.toFixed(1) + ' ' + fy.toFixed(1) + 'L' + (fx + 8) + ' ' + H + '"/></g>';
  // front layer with lit windows
  x = -6;
  let wins = '';
  s += '<g fill="' + front + '">';
  while (x < W) {
    const w = 18 + r() * 34;
    const h = H * (0.12 + r() * 0.42) * (r() < 0.12 ? 1.6 : 1);
    const y = H - h;
    s += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + (w + 1).toFixed(1) + '" height="' + h.toFixed(1) + '"/>';
    if (r() < 0.3) s += '<rect x="' + (x + w * 0.3).toFixed(1) + '" y="' + (y - 6).toFixed(1) + '" width="' + (w * 0.4).toFixed(1) + '" height="6"/>';
    if (o.windows !== false) {
      for (let wy = y + 6; wy < H - 6; wy += 7) {
        for (let wx = x + 4; wx < x + w - 4; wx += 6) {
          if (r() < 0.16) wins += '<rect x="' + wx.toFixed(1) + '" y="' + wy.toFixed(1) + '" width="2.6" height="3.2"/>';
        }
      }
    }
    x += w;
  }
  s += '</g>';
  if (wins) s += '<g fill="' + (o.windowColor || '#ffd27a') + '" opacity=".85">' + wins + '</g>';
  s += '</svg>';
  return s;
}
