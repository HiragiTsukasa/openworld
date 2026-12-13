// MUGEN CITY — props: procedural sign / print atlas (pure helper, no system).
//
// One canvas (2048², 1024² with the quality key `atlasSize` 0.5: low and phones) holds every printed face the props use:
// road signs, street-name plates, vending fronts, billboards, nobori banners, A-boards,
// container sides, ATM / phone / post / hydrant labels... A second canvas of the same layout is
// the emissive map (lit screens, vending displays, backlit signs). `uv(name)` returns
// [u0, v0(bottom), u1, v1(top)] for Kit panels. Cells are drawn by a G.jobs job in slices; the
// textures exist immediately (blank) and update in place when drawing finishes.
// All names / brands are fictional.

import * as THREE from 'three';
import { G } from '../core/game.js';
import { manageTexture } from '../render/tex_core.js';

const FONT = '"Hiragino Sans","Noto Sans JP","Yu Gothic","Meiryo",system-ui,sans-serif';
const BASE = 2048;

// [name, w, h] in 2048-space pixels
const CELLS = [];
const SIGNS = ['stop', 'speed30', 'speed40', 'speed50', 'speed60', 'noentry', 'noparking', 'crosswalk', 'slow', 'curve', 'school'];
for (const s of SIGNS) CELLS.push(['sign_' + s, 192, 192]);
CELLS.push(['sign_oneway', 256, 112]);
export const PLATE_COUNT = 16;
for (let i = 0; i < PLATE_COUNT; i++) CELLS.push(['plate_' + i, 320, 80]);
for (let i = 0; i < 4; i++) CELLS.push(['vending_' + i, 224, 448]);
for (let i = 0; i < 4; i++) CELLS.push(['billboard_' + i, 448, 224]);
for (let i = 0; i < 4; i++) CELLS.push(['container_' + i, 448, 96]);
for (let i = 0; i < 6; i++) CELLS.push(['nobori_' + i, 80, 360]);
for (let i = 0; i < 4; i++) CELLS.push(['aboard_' + i, 176, 240]);
for (let i = 0; i < 3; i++) CELLS.push(['flag_' + i, 192, 128]);
CELLS.push(['atm', 256, 320], ['phone_sign', 256, 80], ['post_label', 128, 128], ['hydrant_sign', 96, 224], ['construction', 256, 256], ['danger', 128, 128], ['bus_sign', 160, 160], ['newspaper', 256, 192], ['poster_0', 128, 176], ['poster_1', 128, 176], ['poleplate_0', 56, 240], ['poleplate_1', 56, 240], ['meter', 128, 160], ['shrine', 128, 176], ['map', 384, 256], ['recycle', 160, 64], ['shelter_ad', 256, 384], ['ice', 192, 128], ['white', 16, 16]);

const DESIGN = { plate: [384, 96], vending: [256, 512], billboard: [512, 256], container: [512, 112] };

const STREET_NAMES_FALLBACK = ['中央通り', '桜通り', '港通り', '駅前通り', '本町通り', '緑町', '朝霧通り', '星浦通り', '鶴丘通り', '夕凪通り', '風見通り', '月見坂', '白波通り', '旭町', '栄町', '若葉通り'];
const ROMAJI = { 通り: '-dori', 中央: 'Chuo', 桜: 'Sakura', 港: 'Minato', 駅前: 'Ekimae', 本町: 'Honmachi', 緑町: 'Midoricho', 朝霧: 'Asagiri', 星浦: 'Hoshiura', 鶴丘: 'Tsuruoka', 夕凪: 'Yunagi', 風見: 'Kazami', 月見坂: 'Tsukimizaka', 白波: 'Shiranami', 旭町: 'Asahicho', 栄町: 'Sakaecho', 若葉: 'Wakaba', 無限: 'Mugen', 大: 'O', 環状線: 'Kanjo-sen', 里山: 'Satoyama', 街道: '-kaido', 農道: 'Nodo' };

function romaji(name) {
  let out = '';
  let rest = name;
  let guard = 0;
  while (rest.length && guard++ < 20) {
    let hit = false;
    for (let n = Math.min(4, rest.length); n >= 1; n--) {
      const k = rest.slice(0, n);
      if (ROMAJI[k]) {
        out += ROMAJI[k];
        rest = rest.slice(n);
        hit = true;
        break;
      }
    }
    if (!hit) rest = rest.slice(1);
  }
  return out ? out.replace(/^-/, '') : 'Mugen City';
}

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** default pixel size: the layout size × the quality key `atlasSize` (1024² on low and on phones) */
function defaultSize() {
  const q = G.quality && G.quality.get ? G.quality.get('atlasSize') : 1;
  return q > 0 && q < 0.99 ? BASE / 2 : BASE;
}

export class PropAtlas {
  constructor(size = defaultSize()) {
    this.size = size;
    this.k = size / BASE;
    this.cells = new Map();
    this.ready = false;
    this.plateNames = [];
    this.plateIndex = new Map();
    this._pack();
    const mk = (px) => {
      let cv;
      if (typeof document !== 'undefined') {
        cv = document.createElement('canvas');
        cv.width = px;
        cv.height = px;
      }
      return cv;
    };
    // the emissive map only carries soft glow areas (screens, back-lit panels): half the
    // resolution of the colour map on the half-size atlas
    this.emK = size < BASE ? this.k / 2 : this.k;
    this.canvas = mk(size);
    this.emCanvas = mk(Math.round(BASE * this.emK));
    this.map = new THREE.CanvasTexture(this.canvas);
    this.map.colorSpace = THREE.SRGBColorSpace;
    this.emissive = new THREE.CanvasTexture(this.emCanvas);
    this.emissive.colorSpace = THREE.SRGBColorSpace;
    this.map.name = 'props:atlas';
    this.emissive.name = 'props:atlas:emissive';
    for (const t of [this.map, this.emissive]) {
      t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
      t.anisotropy = 4;
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
    }
    if (this.canvas) {
      const g = this.canvas.getContext('2d');
      g.fillStyle = '#8a8d90';
      g.fillRect(0, 0, size, size);
      const e = this.emCanvas.getContext('2d');
      e.fillStyle = '#000';
      e.fillRect(0, 0, this.emCanvas.width, this.emCanvas.height);
    }
  }

  _pack() {
    // shelf packer, tallest first
    const list = CELLS.slice().sort((a, b) => b[2] - a[2] || b[1] - a[1]);
    let x = 0;
    let y = 0;
    let shelf = 0;
    const pad = 4;
    for (const [name, w, h] of list) {
      if (x + w > BASE) {
        x = 0;
        y += shelf + pad;
        shelf = 0;
      }
      if (y + h > BASE) throw new Error('prop atlas overflow at ' + name);
      this.cells.set(name, { x, y, w, h });
      x += w + pad;
      if (h > shelf) shelf = h;
    }
    this.used = y + shelf;
  }

  /** uv(name, inset=1.5px) → [u0, vBottom, u1, vTop] (flipY canvas texture) */
  uv(name, inset = 1.5) {
    const c = this.cells.get(name) || this.cells.get('white');
    const S = BASE;
    return [(c.x + inset) / S, 1 - (c.y + c.h - inset) / S, (c.x + c.w - inset) / S, 1 - (c.y + inset) / S];
  }
  /** sub-rectangle of a cell, fractions fx0..fx1 (left → right), fy0..fy1 (top → bottom) */
  sub(name, fx0, fy0, fx1, fy1) {
    const c = this.cells.get(name) || this.cells.get('white');
    const S = BASE;
    return [(c.x + c.w * fx0) / S, 1 - (c.y + c.h * fy1) / S, (c.x + c.w * fx1) / S, 1 - (c.y + c.h * fy0) / S];
  }

  /** register street names for the plates (first PLATE_COUNT distinct names) */
  setStreetNames(names) {
    const uniq = [];
    for (const n of names) if (n && typeof n === 'string' && !uniq.includes(n)) uniq.push(n);
    for (const n of STREET_NAMES_FALLBACK) if (uniq.length < PLATE_COUNT && !uniq.includes(n)) uniq.push(n);
    this.plateNames = uniq.slice(0, PLATE_COUNT);
    this.plateIndex.clear();
    this.plateNames.forEach((n, i) => this.plateIndex.set(n, i));
  }
  plateFor(name) {
    if (this.plateIndex.has(name)) return 'plate_' + this.plateIndex.get(name);
    return 'plate_' + (hash(name || '') % PLATE_COUNT);
  }

  /** generator: draws every cell (yield between cells) */
  *draw() {
    if (!this.canvas) {
      this.ready = true;
      return;
    }
    const g = this.canvas.getContext('2d');
    const e = this.emCanvas.getContext('2d');
    for (const [name, cell] of this.cells) {
      for (const ctx of [g, e]) {
        const k = ctx === e ? this.emK : this.k;
        ctx.save();
        ctx.setTransform(k, 0, 0, k, cell.x * k, cell.y * k);
        ctx.beginPath();
        ctx.rect(0, 0, cell.w, cell.h);
        ctx.clip();
      }
      try {
        this._cell(name, g, e, cell.w, cell.h);
      } catch (_) {
        /* a failed cell stays grey */
      }
      g.restore();
      e.restore();
      yield;
    }
    // drawn once: the two canvases are only needed for the upload
    manageTexture(this.map, { onRelease: () => (this.canvas = null) });
    manageTexture(this.emissive, { onRelease: () => (this.emCanvas = null) });
    this.map.needsUpdate = true;
    this.emissive.needsUpdate = true;
    this.ready = true;
  }

  _cell(name, g, e, w, h) {
    const [kind, idx] = name.includes('_') ? [name.slice(0, name.lastIndexOf('_')), name.slice(name.lastIndexOf('_') + 1)] : [name, ''];
    if (name.startsWith('sign_')) return drawSign(g, name.slice(5), w, h);
    // cells drawn in a fixed design space, scaled into the packed size
    const design = DESIGN[kind];
    if (design) {
      g.scale(w / design[0], h / design[1]);
      e.scale(w / design[0], h / design[1]);
      w = design[0];
      h = design[1];
    }
    switch (kind) {
      case 'plate':
        return drawPlate(g, this.plateNames[+idx] || STREET_NAMES_FALLBACK[+idx % STREET_NAMES_FALLBACK.length], w, h, +idx);
      case 'vending':
        return drawVending(g, e, +idx, w, h);
      case 'billboard':
        return drawBillboard(g, e, +idx, w, h);
      case 'container':
        return drawContainer(g, +idx, w, h);
      case 'nobori':
        return drawNobori(g, +idx, w, h);
      case 'aboard':
        return drawABoard(g, +idx, w, h);
      case 'flag':
        return drawFlag(g, +idx, w, h);
      case 'poster':
        return drawPoster(g, +idx, w, h);
      case 'poleplate':
        return drawPolePlate(g, +idx, w, h);
      default:
        break;
    }
    switch (name) {
      case 'atm':
        return drawAtm(g, e, w, h);
      case 'phone_sign':
        return drawLitText(g, e, w, h, '#1f8a4c', '#fff', '公衆電話', 0.55);
      case 'post_label':
        return drawPostLabel(g, w, h);
      case 'hydrant_sign':
        return drawVerticalSign(g, w, h, '#d42a2a', '#fff', '消火栓');
      case 'construction':
        return drawConstruction(g, w, h);
      case 'danger':
        return drawDanger(g, w, h);
      case 'bus_sign':
        return drawBusSign(g, e, w, h);
      case 'newspaper':
        return drawNewspaper(g, w, h);
      case 'meter':
        return drawMeter(g, e, w, h);
      case 'shrine':
        return drawVerticalSign(g, w, h, '#3b2a1e', '#e8d9b0', '稲荷社');
      case 'map':
        return drawMap(g, e, w, h);
      case 'recycle':
        return drawLitText(g, null, w, h, '#2a5fa8', '#fff', 'あきかん・ペットボトル', 0.32);
      case 'shelter_ad':
        return drawShelterAd(g, e, w, h);
      case 'ice':
        return drawLitText(g, e, w, h, '#e8f4ff', '#1d6fc4', 'つめた〜い', 0.3);
      case 'white':
        g.fillStyle = '#fff';
        g.fillRect(0, 0, w, h);
        e.fillStyle = '#fff';
        e.fillRect(0, 0, w, h);
        return undefined;
      default:
        return undefined;
    }
  }

  dispose() {
    this.map.dispose();
    this.emissive.dispose();
  }
}

// ---- drawing helpers ------------------------------------------------------------------------------

function font(px, weight = 'bold') {
  return weight + ' ' + Math.round(px) + 'px ' + FONT;
}

function fitText(g, text, x, y, maxW, px, weight = 'bold') {
  let s = px;
  g.font = font(s, weight);
  let m = g.measureText(text).width;
  if (m > maxW) {
    s = Math.max(8, (s * maxW) / m);
    g.font = font(s, weight);
  }
  g.fillText(text, x, y);
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r);
  g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r);
  g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}

function grime(g, w, h, amount = 0.08, seed = 1) {
  let s = seed * 9301 + 49297;
  const rnd = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  g.save();
  for (let i = 0; i < 40; i++) {
    g.fillStyle = 'rgba(40,30,20,' + (amount * rnd()).toFixed(3) + ')';
    const r = 4 + rnd() * w * 0.15;
    g.beginPath();
    g.arc(rnd() * w, rnd() * h, r, 0, Math.PI * 2);
    g.fill();
  }
  const gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, 'rgba(0,0,0,0)');
  gr.addColorStop(1, 'rgba(30,20,10,' + amount * 1.5 + ')');
  g.fillStyle = gr;
  g.fillRect(0, 0, w, h);
  g.restore();
}

function drawSign(g, kind, w, h) {
  g.fillStyle = '#b9bcbf';
  g.fillRect(0, 0, w, h);
  const cx = w / 2;
  const cy = h / 2;
  const R = Math.min(w, h) / 2 - 2;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const circle = (fill, ring, ringW) => {
    g.beginPath();
    g.arc(cx, cy, R, 0, Math.PI * 2);
    g.fillStyle = ring;
    g.fill();
    g.beginPath();
    g.arc(cx, cy, R - ringW, 0, Math.PI * 2);
    g.fillStyle = fill;
    g.fill();
  };
  const tri = (fill, border) => {
    // inverted triangle (stop / slow) — the geometry is the triangle, texture fills the cell
    g.fillStyle = border;
    g.fillRect(0, 0, w, h);
    g.beginPath();
    g.moveTo(14, 12);
    g.lineTo(w - 14, 12);
    g.lineTo(cx, h - 14);
    g.closePath();
    g.fillStyle = fill;
    g.fill();
  };
  if (kind === 'stop' || kind === 'slow') {
    tri('#d8222a', '#f4f4f0');
    g.fillStyle = '#fff';
    g.font = font(54);
    if (kind === 'stop') {
      g.fillText('止', cx - 30, cy - 34);
      g.fillText('ま', cx + 30, cy - 34);
      g.fillText('れ', cx, cy + 22);
    } else {
      g.fillText('徐', cx - 30, cy - 34);
      g.fillText('行', cx + 30, cy - 34);
    }
  } else if (kind.startsWith('speed')) {
    circle('#f6f6f2', '#d8222a', 22);
    g.fillStyle = '#1d3f9a';
    g.font = font(96);
    g.fillText(kind.slice(5), cx, cy + 6);
  } else if (kind === 'noentry') {
    circle('#d8222a', '#f0f0ec', 6);
    g.fillStyle = '#fff';
    g.fillRect(cx - R * 0.62, cy - R * 0.16, R * 1.24, R * 0.32);
  } else if (kind === 'noparking') {
    circle('#1d4fb0', '#d8222a', 18);
    g.strokeStyle = '#d8222a';
    g.lineWidth = 18;
    g.beginPath();
    g.moveTo(cx - R * 0.6, cy - R * 0.6);
    g.lineTo(cx + R * 0.6, cy + R * 0.6);
    g.stroke();
  } else if (kind === 'crosswalk') {
    g.fillStyle = '#f0f0ec';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#1d4fb0';
    g.fillRect(8, 8, w - 16, h - 16);
    g.beginPath();
    g.moveTo(cx, 22);
    g.lineTo(w - 22, h - 26);
    g.lineTo(22, h - 26);
    g.closePath();
    g.fillStyle = '#fff';
    g.fill();
    // walking figure
    g.fillStyle = '#111';
    g.beginPath();
    g.arc(cx + 4, 76, 11, 0, Math.PI * 2);
    g.fill();
    g.lineWidth = 9;
    g.strokeStyle = '#111';
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(cx + 2, 90);
    g.lineTo(cx - 4, 122);
    g.lineTo(cx - 18, 146);
    g.moveTo(cx - 4, 122);
    g.lineTo(cx + 14, 146);
    g.moveTo(cx - 14, 104);
    g.lineTo(cx + 18, 112);
    g.stroke();
    // zebra bars
    g.fillStyle = '#111';
    for (let i = 0; i < 4; i++) g.fillRect(48 + i * 26, h - 44, 14, 10);
  } else if (kind === 'curve' || kind === 'school') {
    g.fillStyle = '#b9bcbf';
    g.fillRect(0, 0, w, h);
    g.save();
    g.translate(cx, cy);
    g.rotate(Math.PI / 4);
    g.fillStyle = '#111';
    g.fillRect(-R * 0.7, -R * 0.7, R * 1.4, R * 1.4);
    g.fillStyle = '#f4c400';
    g.fillRect(-R * 0.66, -R * 0.66, R * 1.32, R * 1.32);
    g.restore();
    g.strokeStyle = '#111';
    g.fillStyle = '#111';
    g.lineWidth = 12;
    if (kind === 'curve') {
      g.beginPath();
      g.moveTo(cx - 10, cy + 50);
      g.lineTo(cx - 10, cy);
      g.quadraticCurveTo(cx - 10, cy - 30, cx + 22, cy - 30);
      g.stroke();
      g.beginPath();
      g.moveTo(cx + 40, cy - 30);
      g.lineTo(cx + 16, cy - 50);
      g.lineTo(cx + 16, cy - 10);
      g.fill();
    } else {
      for (const [ox, s] of [[-22, 1], [22, 0.8]]) {
        g.beginPath();
        g.arc(cx + ox, cy - 32 * s, 10 * s, 0, Math.PI * 2);
        g.fill();
        g.fillRect(cx + ox - 9 * s, cy - 20 * s, 18 * s, 40 * s);
        g.fillRect(cx + ox - 9 * s, cy + 20 * s, 7 * s, 30 * s);
        g.fillRect(cx + ox + 2 * s, cy + 20 * s, 7 * s, 30 * s);
      }
    }
  }
  grime(g, w, h, 0.05, kind.length);
}

function drawPlate(g, name, w, h, idx) {
  const blue = idx % 3 === 2 ? '#1f6b4a' : '#1d4f9e';
  g.fillStyle = '#e9ecef';
  g.fillRect(0, 0, w, h);
  roundRect(g, 4, 4, w - 8, h - 8, 8);
  g.fillStyle = blue;
  g.fill();
  g.strokeStyle = '#fff';
  g.lineWidth = 3;
  roundRect(g, 9, 9, w - 18, h - 18, 6);
  g.stroke();
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  fitText(g, name, w / 2, h * 0.42, w - 40, 40);
  fitText(g, romaji(name), w / 2, h * 0.76, w - 60, 17, '600');
}

const DRINKS = ['#d22d2d', '#f2f2f2', '#2b6fd6', '#f0b51c', '#3a9a4a', '#7b3f1d', '#e6e6e6', '#ff7a1a', '#1d1d1d', '#9ad1ff', '#c71f6b', '#58c27d'];
const VEND = [
  { body: '#d9232e', brand: 'ナミカゼ', sub: 'NAMIKAZE DRINK' },
  { body: '#1e5fb4', brand: 'ツキミ飲料', sub: 'TSUKIMI' },
  { body: '#f2f2ee', brand: 'HOSHIURA', sub: '星浦ウォーター', dark: true },
  { body: '#2f8a4e', brand: '朝霧茶房', sub: 'ASAGIRI TEA' },
];

function drawVending(g, e, idx, w, h) {
  const v = VEND[idx % VEND.length];
  g.fillStyle = v.body;
  g.fillRect(0, 0, w, h);
  // brand header
  g.fillStyle = v.dark ? '#1d3a7a' : 'rgba(255,255,255,0.92)';
  g.fillRect(10, 10, w - 20, 40);
  g.fillStyle = v.dark ? '#fff' : v.body;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  fitText(g, v.brand, w / 2, 31, w - 40, 26);
  // display window
  const wx = 14, wy = 58, ww = w - 28, wh = 236;
  g.fillStyle = '#dfe9f2';
  g.fillRect(wx, wy, ww, wh);
  e.fillStyle = '#fff6e6';
  e.fillRect(wx, wy, ww, wh);
  let k = idx * 5;
  for (let row = 0; row < 3; row++) {
    const ry = wy + 8 + row * 76;
    g.fillStyle = 'rgba(0,0,0,0.08)';
    g.fillRect(wx + 2, ry + 58, ww - 4, 12);
    for (let i = 0; i < 6; i++) {
      const cx = wx + 8 + i * ((ww - 16) / 6);
      const cw = (ww - 16) / 6 - 6;
      const col = DRINKS[k++ % DRINKS.length];
      const bottle = (i + row + idx) % 3 === 0;
      g.fillStyle = col;
      if (bottle) {
        g.fillRect(cx + cw * 0.2, ry + 14, cw * 0.6, 40);
        g.fillRect(cx + cw * 0.35, ry + 4, cw * 0.3, 12);
        g.fillStyle = '#fff';
        g.fillRect(cx + cw * 0.2, ry + 26, cw * 0.6, 12);
      } else {
        g.fillRect(cx, ry + 16, cw, 38);
        g.fillStyle = 'rgba(255,255,255,0.55)';
        g.fillRect(cx + 2, ry + 18, 3, 34);
        g.fillStyle = '#fff';
        g.fillRect(cx + 2, ry + 30, cw - 4, 8);
      }
      // price + button
      g.fillStyle = '#222';
      g.font = font(9, '600');
      g.fillText(['¥130', '¥160', '¥110', '¥150'][(i + row) % 4], cx + cw / 2, ry + 62);
      g.fillStyle = (i + row) % 5 === 0 ? '#e33' : '#3b6';
      g.fillRect(cx + cw / 2 - 5, ry + 67, 10, 4);
      e.fillStyle = (i + row) % 5 === 0 ? '#f44' : '#4f8';
      e.fillRect(cx + cw / 2 - 5, ry + 67, 10, 4);
    }
  }
  // lower panel: coin slot, display, dispenser
  g.fillStyle = 'rgba(0,0,0,0.25)';
  g.fillRect(wx, wy + wh + 10, ww, 3);
  g.fillStyle = '#1a1a1a';
  g.fillRect(w - 70, wy + wh + 30, 48, 26);
  e.fillStyle = '#ff5a2a';
  e.font = font(16);
  e.textAlign = 'center';
  e.fillText('0', w - 46, wy + wh + 44);
  g.fillStyle = '#c9c9c9';
  g.fillRect(w - 64, wy + wh + 66, 36, 48);
  g.fillStyle = '#333';
  g.fillRect(w - 50, wy + wh + 74, 8, 30);
  g.fillStyle = v.dark ? '#1d3a7a' : '#fff';
  fitText(g, v.sub, 84, wy + wh + 44, 140, 15);
  g.fillStyle = '#121212';
  g.fillRect(30, h - 92, w - 60, 60);
  g.fillStyle = '#3a3a3a';
  g.fillRect(36, h - 86, w - 72, 6);
  g.fillStyle = v.dark ? '#1d3a7a' : '#fff';
  g.font = font(12, '600');
  g.fillText('とりだしぐち', w / 2, h - 18);
  grime(g, w, h, 0.07, idx + 3);
}

const ADS = [
  { bg: ['#ff3d71', '#ffb35c'], title: 'ソーダ・ムゲン', sub: 'はじける、夏。', obj: 'can' },
  { bg: ['#0f2b5c', '#2de2e6'], title: 'KAZAMI MOTORS', sub: '走りを、もっと自由に。', obj: 'car' },
  { bg: ['#183a1f', '#9be15d'], title: '月見の湯', sub: '山の温泉郷へ  特急で90分', obj: 'mount' },
  { bg: ['#2a1650', '#ff7ad9'], title: 'ネオンタウン祭', sub: '今夜、街が光る。', obj: 'star' },
];

function drawBillboard(g, e, idx, w, h) {
  const a = ADS[idx % ADS.length];
  const gr = g.createLinearGradient(0, 0, w, h);
  gr.addColorStop(0, a.bg[0]);
  gr.addColorStop(1, a.bg[1]);
  g.fillStyle = gr;
  g.fillRect(0, 0, w, h);
  g.save();
  g.globalAlpha = 0.9;
  g.fillStyle = 'rgba(255,255,255,0.85)';
  if (a.obj === 'can') {
    g.fillStyle = '#fff';
    roundRect(g, w * 0.68, h * 0.16, w * 0.16, h * 0.72, 18);
    g.fill();
    g.fillStyle = a.bg[0];
    g.fillRect(w * 0.68, h * 0.42, w * 0.16, h * 0.18);
    for (let i = 0; i < 14; i++) {
      g.fillStyle = 'rgba(255,255,255,' + (0.3 + (i % 3) * 0.2) + ')';
      g.beginPath();
      g.arc(w * (0.55 + ((i * 37) % 40) / 100), h * (0.1 + ((i * 53) % 80) / 100), 4 + (i % 4) * 3, 0, Math.PI * 2);
      g.fill();
    }
  } else if (a.obj === 'car') {
    g.fillStyle = '#e8eef5';
    g.beginPath();
    g.moveTo(w * 0.5, h * 0.72);
    g.quadraticCurveTo(w * 0.56, h * 0.4, w * 0.7, h * 0.38);
    g.lineTo(w * 0.84, h * 0.4);
    g.quadraticCurveTo(w * 0.95, h * 0.5, w * 0.97, h * 0.72);
    g.closePath();
    g.fill();
    g.fillStyle = '#111';
    g.beginPath();
    g.arc(w * 0.6, h * 0.74, h * 0.09, 0, Math.PI * 2);
    g.arc(w * 0.88, h * 0.74, h * 0.09, 0, Math.PI * 2);
    g.fill();
  } else if (a.obj === 'mount') {
    g.fillStyle = 'rgba(255,255,255,0.8)';
    g.beginPath();
    g.moveTo(w * 0.45, h);
    g.lineTo(w * 0.72, h * 0.22);
    g.lineTo(w, h);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.35)';
    for (let i = 0; i < 5; i++) {
      g.beginPath();
      g.arc(w * (0.6 + i * 0.07), h * 0.85, 18, Math.PI, 0);
      g.fill();
    }
  } else {
    g.fillStyle = '#fff';
    for (let i = 0; i < 6; i++) {
      const x = w * (0.55 + ((i * 29) % 40) / 100);
      const y = h * (0.15 + ((i * 41) % 70) / 100);
      g.beginPath();
      for (let k = 0; k < 10; k++) {
        const r = k % 2 ? 6 : 16;
        const ang = (k / 10) * Math.PI * 2;
        g.lineTo(x + Math.cos(ang) * r, y + Math.sin(ang) * r);
      }
      g.fill();
    }
  }
  g.restore();
  g.fillStyle = '#fff';
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.shadowColor = 'rgba(0,0,0,0.35)';
  g.shadowBlur = 8;
  fitText(g, a.title, 28, h * 0.46, w * 0.55, 58);
  fitText(g, a.sub, 30, h * 0.66, w * 0.5, 24, '600');
  g.shadowBlur = 0;
  e.drawImage(g.canvas, 0, 0, 0, 0);
  // emissive: the whole board is back-lit (dimmed copy drawn by the renderer factor)
  e.fillStyle = gr;
  e.globalAlpha = 0.6;
  e.fillRect(0, 0, w, h);
  e.globalAlpha = 1;
  e.fillStyle = '#fff';
  e.textAlign = 'left';
  fitText(e, a.title, 28, h * 0.46, w * 0.55, 58);
}

const CONT = [
  ['#b3462f', 'MUGEN LINES'],
  ['#2b6a8f', 'KAZAMI EXPRESS'],
  ['#3d7a4b', 'TSURUOKA KAIUN'],
  ['#c89a2b', 'HOSHIURA LOGI'],
];
function drawContainer(g, idx, w, h) {
  const [col, name] = CONT[idx % CONT.length];
  g.fillStyle = col;
  g.fillRect(0, 0, w, h);
  // corrugation
  for (let x = 0; x < w; x += 12) {
    const gr = g.createLinearGradient(x, 0, x + 12, 0);
    gr.addColorStop(0, 'rgba(0,0,0,0.18)');
    gr.addColorStop(0.5, 'rgba(255,255,255,0.12)');
    gr.addColorStop(1, 'rgba(0,0,0,0.18)');
    g.fillStyle = gr;
    g.fillRect(x, 0, 12, h);
  }
  g.fillStyle = 'rgba(255,255,255,0.9)';
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  fitText(g, name, 24, h * 0.45, w * 0.6, 34);
  g.font = font(13, '600');
  g.fillText('MGNU ' + (300000 + idx * 7919) + ' 2', w - 170, h * 0.2);
  grime(g, w, h, 0.12, idx + 11);
  g.fillStyle = 'rgba(90,40,15,0.18)';
  for (let i = 0; i < 18; i++) g.fillRect(((i * 97) % w) | 0, h - 10 - ((i * 13) % 30), 3, 10 + ((i * 7) % 26));
}

const NOBORI = [
  ['#d8222a', '#fff', '営業中'],
  ['#1d4f9e', '#fff', '生ビール'],
  ['#f2c21b', '#c21a1a', 'ラーメン'],
  ['#ffffff', '#d8222a', '焼き鳥'],
  ['#2f8a4e', '#fff', '本日特売'],
  ['#ff7a1a', '#fff', 'たこ焼き'],
];
function drawNobori(g, idx, w, h) {
  const [bg, fg, text] = NOBORI[idx % NOBORI.length];
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.fillStyle = fg === '#fff' ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.12)';
  g.fillRect(0, 0, w, 14);
  g.fillRect(0, h - 22, w, 22);
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const n = text.length;
  const step = (h - 60) / n;
  const px = Math.min(w * 0.78, step * 0.86);
  g.font = font(px);
  for (let i = 0; i < n; i++) g.fillText(text[i], w / 2, 34 + step * (i + 0.5));
}

/** fictional flags: 無限市 city flag (∞ emblem), a festival flag, a company flag */
function drawFlag(g, idx, w, h) {
  if (idx === 0) {
    g.fillStyle = '#1d4f9c';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#ffffff';
    g.lineWidth = h * 0.09;
    const cx = w / 2, cy = h / 2, r = h * 0.17;
    g.beginPath();
    g.ellipse(cx - r, cy, r, r * 0.8, 0, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.ellipse(cx + r, cy, r, r * 0.8, 0, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#2de2e6';
    g.fillRect(0, h * 0.86, w, h * 0.06);
    return;
  }
  if (idx === 1) {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#d7263d';
    for (let i = 0; i < 4; i++) g.fillRect(0, (i * 2 + 1) * (h / 8), w, h / 8);
    g.fillStyle = '#d7263d';
    g.font = font(h * 0.3);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(w / 2, h / 2, h * 0.27, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#d7263d';
    g.fillText('祭', w / 2, h / 2 + h * 0.02);
    return;
  }
  g.fillStyle = '#f4f1ea';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#ff3d71';
  g.beginPath();
  g.moveTo(w * 0.12, h * 0.75);
  g.lineTo(w * 0.32, h * 0.22);
  g.lineTo(w * 0.52, h * 0.75);
  g.closePath();
  g.fill();
  g.fillStyle = '#20252b';
  g.font = font(h * 0.2);
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText('星浦建設', w * 0.5, h * 0.5);
}

const MENUS = [
  ['本日のおすすめ', ['唐揚げ定食 ¥850', '焼き魚定食 ¥900', 'カレー ¥750', '生ビール ¥500']],
  ['ランチ', ['日替わり ¥800', 'そば ¥650', 'うどん ¥600', '天丼 ¥950']],
  ['CAFE', ['コーヒー ¥400', 'ラテ ¥480', 'ケーキ ¥450', 'モーニング']],
  ['居酒屋', ['焼き鳥 ¥120〜', '枝豆 ¥300', 'ハイボール ¥380', '飲み放題']],
];
function drawABoard(g, idx, w, h) {
  const [title, items] = MENUS[idx % MENUS.length];
  g.fillStyle = '#5b3b22';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#1f2a24';
  g.fillRect(10, 10, w - 20, h - 20);
  g.fillStyle = '#f7f3e8';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  fitText(g, title, w / 2, 36, w - 36, 22);
  g.strokeStyle = 'rgba(255,255,255,0.5)';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(24, 54);
  g.lineTo(w - 24, 54);
  g.stroke();
  const colors = ['#ffd23f', '#ff9ec4', '#9ff0d0', '#f7f3e8'];
  items.forEach((t, i) => {
    g.fillStyle = colors[i % colors.length];
    fitText(g, t, w / 2, 82 + i * 34, w - 34, 17, '600');
  });
}

function drawPoster(g, idx, w, h) {
  const cols = idx ? ['#ffe066', '#e03131'] : ['#c5f6fa', '#1c7ed6'];
  g.fillStyle = cols[0];
  g.fillRect(0, 0, w, h);
  g.fillStyle = cols[1];
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  fitText(g, idx ? '夏祭り' : '防犯', w / 2, 36, w - 16, 30);
  g.fillRect(16, 60, w - 32, 60);
  g.fillStyle = cols[0];
  fitText(g, idx ? '8.15 SAT' : 'パトロール', w / 2, 90, w - 40, 18);
  g.fillStyle = cols[1];
  fitText(g, idx ? '無限島 中央公園' : '地域の安全を守ろう', w / 2, 146, w - 16, 12, '600');
}

function drawPolePlate(g, idx, w, h) {
  g.fillStyle = idx ? '#1d6b3a' : '#f2f2ee';
  g.fillRect(0, 0, w, h);
  g.fillStyle = idx ? '#fff' : '#1d3f9a';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const text = idx ? '整形外科' : '本町三丁目';
  const step = (h - 30) / text.length;
  g.font = font(Math.min(w * 0.7, step * 0.9));
  for (let i = 0; i < text.length; i++) g.fillText(text[i], w / 2, 18 + step * (i + 0.5));
}

function drawLitText(g, e, w, h, bg, fg, text, scale) {
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  fitText(g, text, w / 2, h / 2 + 2, w - 16, h * scale * 1.6);
  if (e) {
    e.fillStyle = bg;
    e.globalAlpha = 0.5;
    e.fillRect(0, 0, w, h);
    e.globalAlpha = 1;
    e.fillStyle = fg;
    e.textAlign = 'center';
    e.textBaseline = 'middle';
    fitText(e, text, w / 2, h / 2 + 2, w - 16, h * scale * 1.6);
  }
}

function drawVerticalSign(g, w, h, bg, fg, text) {
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = fg;
  g.lineWidth = 4;
  g.strokeRect(6, 6, w - 12, h - 12);
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const step = (h - 30) / text.length;
  g.font = font(Math.min(w * 0.62, step * 0.85));
  for (let i = 0; i < text.length; i++) g.fillText(text[i], w / 2, 15 + step * (i + 0.5));
}

function drawPostLabel(g, w, h) {
  g.fillStyle = '#c8202a';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  fitText(g, 'ポスト', w / 2, h * 0.32, w - 12, 30);
  g.font = font(12, '600');
  g.fillText('取集時刻 9:30 15:00', w / 2, h * 0.66);
  g.fillText('MUGEN POST', w / 2, h * 0.84);
}

function drawAtm(g, e, w, h) {
  g.fillStyle = '#dfe3e8';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#0f6fb8';
  g.fillRect(0, 0, w, 54);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  fitText(g, 'MUGEN BANK  ATM', w / 2, 28, w - 20, 24);
  // screen
  g.fillStyle = '#0c2a44';
  g.fillRect(30, 70, w - 60, 120);
  e.fillStyle = '#2a7fd0';
  e.fillRect(30, 70, w - 60, 120);
  e.fillStyle = '#fff';
  e.textAlign = 'center';
  e.font = font(18);
  e.fillText('いらっしゃいませ', w / 2, 112);
  e.font = font(13, '600');
  e.fillText('カードを入れてください', w / 2, 146);
  g.fillStyle = '#7fb8ee';
  g.font = font(18);
  g.fillText('いらっしゃいませ', w / 2, 112);
  // keypad + slots
  g.fillStyle = '#9aa3ad';
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) g.fillRect(70 + c * 28, 206 + r * 22, 22, 16);
  g.fillStyle = '#22262b';
  g.fillRect(170, 214, 54, 8);
  g.fillRect(40, h - 34, w - 80, 12);
  grime(g, w, h, 0.05, 5);
}

function drawConstruction(g, w, h) {
  g.fillStyle = '#f4f4ef';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#f2c21b';
  g.fillRect(0, 0, w, 64);
  g.fillStyle = '#111';
  for (let x = -64; x < w; x += 32) {
    g.beginPath();
    g.moveTo(x, 64);
    g.lineTo(x + 16, 64);
    g.lineTo(x + 32, 48);
    g.lineTo(x + 16, 48);
    g.fill();
  }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#c21a1a';
  fitText(g, '工事中', w / 2, 26, w - 40, 40);
  g.fillStyle = '#1d3f9a';
  fitText(g, 'ご迷惑をおかけします', w / 2, 112, w - 24, 22);
  g.fillStyle = '#333';
  fitText(g, '歩行者は右側を', w / 2, 160, w - 24, 20, '600');
  fitText(g, 'お通りください', w / 2, 192, w - 24, 20, '600');
  g.fillStyle = '#1d3f9a';
  g.fillRect(0, h - 28, w, 28);
  g.fillStyle = '#fff';
  fitText(g, 'むげん建設', w / 2, h - 14, w - 40, 16);
}

function drawDanger(g, w, h) {
  g.fillStyle = '#f2f2ee';
  g.fillRect(0, 0, w, h);
  g.save();
  g.translate(w / 2, h / 2);
  g.rotate(Math.PI / 4);
  g.fillStyle = '#d8222a';
  g.fillRect(-w * 0.32, -h * 0.32, w * 0.64, h * 0.64);
  g.restore();
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = font(40);
  g.fillText('危', w / 2, h / 2 - 4);
  g.fillStyle = '#d8222a';
  g.font = font(12);
  g.fillText('火気厳禁', w / 2, h - 10);
}

function drawBusSign(g, e, w, h) {
  g.fillStyle = '#c9ccd0';
  g.fillRect(0, 0, w, h);
  for (const ctx of [g, e]) {
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, w / 2 - 4, 0, Math.PI * 2);
    ctx.fillStyle = ctx === g ? '#fff' : '#cfd9e6';
    ctx.fill();
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#2a6bd1';
    ctx.stroke();
    ctx.fillStyle = '#2a6bd1';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = font(30);
    ctx.fillText('バス', w / 2, h / 2 - 14);
    ctx.font = font(18, '600');
    ctx.fillText('のりば', w / 2, h / 2 + 20);
  }
}

function drawNewspaper(g, w, h) {
  g.fillStyle = '#ece7da';
  g.fillRect(0, 0, w, h);
  const heads = ['無限島に新名所', '港で花火大会', '夕凪線 延伸へ'];
  for (let i = 0; i < 3; i++) {
    const x = 8 + i * 84;
    g.fillStyle = '#faf8f2';
    g.fillRect(x, 12, 76, h - 24);
    g.fillStyle = i === 1 ? '#c21a1a' : '#111';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const t = heads[i];
    g.font = font(16);
    for (let k = 0; k < Math.min(6, t.length); k++) g.fillText(t[k], x + 58, 30 + k * 20);
    g.fillStyle = '#888';
    for (let k = 0; k < 9; k++) g.fillRect(x + 6, 30 + k * 15, 36, 3);
    g.fillStyle = '#bbb';
    g.fillRect(x + 6, h - 60, 64, 34);
  }
}

function drawMeter(g, e, w, h) {
  g.fillStyle = '#d8d8d2';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#1d4f9e';
  g.fillRect(0, 0, w, 36);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  fitText(g, 'パーキング', w / 2, 18, w - 12, 18);
  g.fillStyle = '#122';
  g.fillRect(18, 48, w - 36, 40);
  e.fillStyle = '#3af07a';
  e.fillRect(18, 48, w - 36, 40);
  e.fillStyle = '#062';
  e.textAlign = 'center';
  e.textBaseline = 'middle';
  e.font = font(22);
  e.fillText('60分', w / 2, 68);
  g.fillStyle = '#444';
  g.fillRect(w / 2 - 20, 104, 40, 8);
  g.fillStyle = '#e0a020';
  g.fillRect(w / 2 - 14, 124, 28, 18);
}

function drawMap(g, e, w, h) {
  g.fillStyle = '#e8eef2';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#1d4f9e';
  g.fillRect(0, 0, w, 36);
  g.fillStyle = '#fff';
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  fitText(g, '周辺案内図  AREA MAP', 14, 18, w - 28, 20);
  g.fillStyle = '#cfe3c4';
  g.fillRect(14, 48, w - 28, h - 62);
  g.strokeStyle = '#fff';
  g.lineWidth = 10;
  for (let i = 0; i < 4; i++) {
    g.beginPath();
    g.moveTo(14 + i * 100, 48);
    g.lineTo(34 + i * 90, h - 14);
    g.stroke();
  }
  g.beginPath();
  g.moveTo(14, 130);
  g.lineTo(w - 14, 110);
  g.stroke();
  g.fillStyle = '#a8c8e8';
  g.fillRect(w - 110, 150, 90, 80);
  g.fillStyle = '#e03131';
  g.beginPath();
  g.arc(190, 120, 9, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#222';
  g.font = font(13, '600');
  g.fillText('現在地', 204, 120);
  e.fillStyle = 'rgba(200,220,255,0.6)';
  e.fillRect(0, 0, w, h);
}

function drawShelterAd(g, e, w, h) {
  const gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, '#2de2e6');
  gr.addColorStop(1, '#1b2b6b');
  g.fillStyle = gr;
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  fitText(g, 'MUGEN', w / 2, 70, w - 30, 54);
  fitText(g, 'AIRLINES', w / 2, 120, w - 30, 30);
  g.beginPath();
  g.moveTo(40, 260);
  g.lineTo(w - 30, 200);
  g.lineTo(w - 60, 230);
  g.closePath();
  g.fill();
  fitText(g, '空も、無限大。', w / 2, h - 60, w - 30, 26);
  e.fillStyle = gr;
  e.fillRect(0, 0, w, h);
  e.fillStyle = '#fff';
  e.textAlign = 'center';
  e.textBaseline = 'middle';
  fitText(e, 'MUGEN', w / 2, 70, w - 30, 54);
}
