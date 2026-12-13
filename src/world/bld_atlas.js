// MUGEN CITY — buildings: signage atlas (pure helper, no system).
//
// One canvas texture holds every sign the buildings use, so all signs of a chunk merge into one
// draw call (`sign` material) plus one for neon (`neon` material, same texture, HDR emissive):
//
//   H  128 horizontal shop signs 256x64   (box / neon / office / wood / enamel / POI names)
//   V   64 vertical signs 64x256          (tategaki neon / box)
//   B   24 billboards 256x128             (fictional ads)
//   U   16 utility cells 128x128          (light colours, helipad, P sign, shop interiors, water ...)
//
// Layout units are for a 2048² canvas; low texture quality draws the same layout at 1024².
// Every name is fictional (no real brands). Drawing is time-sliced (`*draw()` generator).

import * as THREE from 'three';
import { RNG } from '../core/rng.js';
import { manageTexture } from '../render/tex_core.js';

const SANS = '"Hiragino Sans","Noto Sans CJK JP","Noto Sans JP","Yu Gothic",system-ui,sans-serif';
const SERIF = '"Hiragino Mincho ProN","Noto Serif CJK JP","Noto Serif JP","Yu Mincho",serif';

// ------------------------------------------------------------------------------------------------
// fictional names
// ------------------------------------------------------------------------------------------------

const ROOTS = ['ミナト', 'サクラ', 'ヒカリ', 'ツバキ', 'カエデ', 'ムゲン', 'ハヤテ', 'スミレ', 'アオバ', 'トモエ', 'マルヤ', 'コマチ',
  'ワカバ', 'シノノメ', 'チドリ', 'ナナミ', 'ホシゾラ', 'ユウヒ', 'アカネ', 'ミドリ', 'コハク', 'ルリ', 'ヒバリ', 'カスミ'];
const KROOTS = ['丸福', '大黒', '金星', '銀河', '月光', '白鳥', '鶴亀', '七海', '天神', '若葉', '東雲', '宝', '千鳥', '小町',
  '一番', '喜楽', '福寿', '大吉', '花月', '朝日屋', '松葉', '竹林', '梅香', '夢幻', '新星', '青空', '風月', '満月', '紅葉', '山水'];
const FOOD = ['ラーメン', '寿司', '焼肉', '居酒屋', 'そば', 'うどん', 'カレー', '定食', '喫茶', 'ベーカリー', '洋菓子', 'とんかつ',
  '焼鳥', 'お好み焼', '餃子', '天ぷら', 'ビストロ', '中華そば', '牛丼', 'たこ焼', 'クレープ', 'ピッツェリア'];
const SHOP = ['薬局', '書店', '花屋', 'メガネ', '靴店', '電器', '酒店', '青果', '鮮魚', '文具', '時計店', '家具', '雑貨',
  'リサイクル', '自転車', 'ペットショップ', '茶舗', '呉服', '楽器', '玩具'];
const SERVICE = ['歯科', '内科クリニック', '整体院', '美容室', 'クリーニング', '不動産', '英会話', '学習塾', '写真館', '鍵の店',
  'ネイル', '整骨院', '動物病院', '保険相談', '旅行センター', 'ヨガ教室'];
const NIGHT = ['スナック', 'カラオケ', 'バー', 'ラウンジ', '居酒屋', '麻雀', 'ダーツ', 'ビリヤード', 'ゲーム', 'クラブ', '焼鳥',
  'ホルモン', 'もつ鍋', '串カツ', '立ち飲み', 'ネットカフェ'];
const NIGHT_TAIL = ['夢', '蝶', '月', '華', '雅', '銀河', 'ルナ', 'ミラージュ', 'ネオン', 'ヴィーナス', '紫苑', '桃源郷', 'エデン', '流星'];
const COMPANY = ['商事', '建設', '証券', '保険', '興業', '物産', '電機', '工業', '海運', '製薬', '不動産', '銀行', 'ホールディングス',
  '精工', '化学', '通信', '印刷', '運輸'];
const OLD = ['茶屋', '和菓子', '蕎麦処', '甘味処', '旅館', '酒蔵', '漬物', '箸の店', '扇子', '陶器', '手ぬぐい', '刃物', '団子', '湯葉'];
const RURAL = ['よろず屋', '食堂', '酒・たばこ', '農機具', '金物', '給油', 'ドライブイン', '雑貨', 'モーテル', '自動車整備'];
const SLOGANS = [
  ['夏はムゲンで決まり', 'ムゲンソーダ'], ['飲んでスッキリ', 'ヒカリ茶'], ['新型 ハヤテGT', 'ハヤテ自動車'], ['未来をいっしょに', 'ミナト銀行'],
  ['全室リニューアル', 'カラオケ銀河'], ['駅チカ物件多数', 'アオバ不動産'], ['この夏いちばんの冒険', '映画「無限航路」'], ['かけ放題 ¥1980', 'ホシゾラ通信'],
  ['うまい、やすい、はやい', '丸福牛丼'], ['肌に、やさしい', 'ツバキ化粧品'], ['島の恵み', 'ムゲン牛乳'], ['とまらない旨さ', 'チドリ製菓'],
  ['いつでも、そばに', 'コマチ電機'], ['空の旅を、もっと', 'ムゲン航空'], ['今夜はカレー', 'カエデ食品'], ['冷たい一杯', '白鳥ビール'],
  ['次世代スマホ', 'ユウヒ通信'], ['セール開催中', 'ワカバ百貨店'], ['転職ならおまかせ', 'スミレ人材'], ['新感覚ゲーム', 'ピコピコ社'],
  ['家族の時間', 'アカネホーム'], ['走れ、どこまでも', 'トモエタイヤ'], ['毎日がスペシャル', 'ルリマート'], ['この島の味', 'コハク醤油'],
];
const ROMA = { 'ラーメン': 'RAMEN', '寿司': 'SUSHI', '喫茶': 'COFFEE', 'バー': 'BAR', 'カラオケ': 'KARAOKE', '居酒屋': 'IZAKAYA', 'ベーカリー': 'BAKERY',
  'ビストロ': 'BISTRO', 'クラブ': 'CLUB', 'ダーツ': 'DARTS', '薬局': 'DRUG', '書店': 'BOOKS', '美容室': 'HAIR', 'ゲーム': 'GAMES' };

// ------------------------------------------------------------------------------------------------
// layout
// ------------------------------------------------------------------------------------------------

export const H_COUNT = 128;
export const V_COUNT = 64;
export const B_COUNT = 24;
/** H slot ranges by style */
export const H_RANGES = {
  box: [0, 40], neon: [40, 64], office: [64, 74], danchi: [74, 80], wood: [80, 90], enamel: [90, 96], poi: [96, 128],
};
export const V_RANGES = { neon: [0, 32], box: [32, 64] };
/** utility cells */
export const U = {
  white: 0, warm: 1, red: 2, cyan: 3, pink: 4, amber: 5, helipad: 6, parking: 7,
  konbini: 8, restaurant: 9, boutique: 10, lobby: 11, water: 12, green: 13, clock: 14, noren: 15,
};

function rectH(i) {
  return [(i % 8) * 256, Math.floor(i / 8) * 64, 256, 64];
}
function rectV(i) {
  return [(i % 32) * 64, 1024 + Math.floor(i / 32) * 256, 64, 256];
}
function rectB(i) {
  return [(i % 8) * 256, 1536 + Math.floor(i / 8) * 128, 256, 128];
}
function rectU(i) {
  return [(i % 16) * 128, 1920, 128, 128];
}

const PAD = 3; // texels kept off the slot edges (mip bleeding)

function uvOf(r, size, out) {
  const k = 1 / 2048;
  out.u0 = (r[0] + PAD) * k;
  out.u1 = (r[0] + r[2] - PAD) * k;
  out.v1 = 1 - (r[1] + PAD) * k;
  out.v0 = 1 - (r[1] + r[3] - PAD) * k;
  return out;
}

// ------------------------------------------------------------------------------------------------
// atlas
// ------------------------------------------------------------------------------------------------

export class SignAtlas {
  /**
   * @param {number} seed world seed
   * @param {number} scale 1 → 2048², 0.5 → 1024²
   */
  constructor(seed, scale) {
    this.seed = seed >>> 0;
    this.scale = scale >= 0.99 ? 1 : 0.5;
    this.size = Math.round(2048 * this.scale);
    this.canvas = null;
    this.texture = null;
    this.ready = false;
    this.h = []; // {text, sub, style, uv, neon}
    this.v = [];
    this.b = [];
    this.u = [];
    this.poiSlot = new Map(); // poi id → H slot index
    this._planNames();
    for (let i = 0; i < H_COUNT; i++) this.h[i].uv = uvOf(rectH(i), this.size, {});
    for (let i = 0; i < V_COUNT; i++) this.v[i].uv = uvOf(rectV(i), this.size, {});
    for (let i = 0; i < B_COUNT; i++) this.b[i].uv = uvOf(rectB(i), this.size, {});
    for (let i = 0; i < 16; i++) this.u[i] = { uv: uvOf(rectU(i), this.size, {}) };
  }

  _planNames() {
    const rng = new RNG((this.seed ^ 0x5161a7) >>> 0);
    const used = new Set();
    const uniq = (fn) => {
      for (let t = 0; t < 12; t++) {
        const s = fn();
        if (!used.has(s)) {
          used.add(s);
          return s;
        }
      }
      return fn();
    };
    const BOX_BG = [0xffffff, 0xd8262f, 0xf5c518, 0x1d4f9c, 0x1f7a45, 0x202428, 0xf28a1d, 0xf3efe3, 0x0e8f8f, 0x8a1538];
    for (let i = 0; i < H_COUNT; i++) {
      let style = 'box';
      for (const k in H_RANGES) if (i >= H_RANGES[k][0] && i < H_RANGES[k][1]) style = k;
      let text = '';
      let sub = '';
      if (style === 'box') {
        const cat = rng.pick([FOOD, FOOD, SHOP, SHOP, SERVICE]);
        const word = rng.pick(cat);
        text = uniq(() => (rng.chance(0.5) ? rng.pick(ROOTS) + word : word + ' ' + rng.pick(KROOTS)));
        sub = ROMA[word] || '';
      } else if (style === 'neon') {
        const word = rng.pick(NIGHT);
        text = uniq(() => word + ' ' + rng.pick(NIGHT_TAIL));
        sub = ROMA[word] || '';
      } else if (style === 'office') {
        text = uniq(() => (rng.chance(0.5) ? rng.pick(ROOTS) : rng.pick(KROOTS)) + rng.pick(COMPANY));
      } else if (style === 'danchi') {
        text = (i - H_RANGES.danchi[0] + 1) + '号棟';
      } else if (style === 'wood') {
        text = uniq(() => rng.pick(KROOTS) + ' ' + rng.pick(OLD));
      } else if (style === 'enamel') {
        text = uniq(() => rng.pick(RURAL) + ' ' + rng.pick(KROOTS));
      } else {
        text = rng.pick(ROOTS) + rng.pick(FOOD);
      }
      this.h.push({ text, sub, style, bg: rng.pick(BOX_BG), hue: rng.irange(0, 5), neon: style === 'neon', uv: null });
    }
    for (let i = 0; i < V_COUNT; i++) {
      const neon = i < V_RANGES.neon[1];
      const words = neon ? NIGHT : rng.pick([FOOD, SHOP, SERVICE]);
      let text = rng.pick(words);
      if (text.length < 3) text = text + rng.pick(['夢', '月', '華', '屋', '亭', '館']);
      if (text.length > 7) text = rng.pick(words.filter((t) => t.length <= 6)) || text.slice(0, 6);
      this.v.push({ text, style: neon ? 'vneon' : 'vbox', bg: rng.pick(BOX_BG), hue: rng.irange(0, 5), neon, uv: null });
    }
    for (let i = 0; i < B_COUNT; i++) {
      const s = SLOGANS[i % SLOGANS.length];
      this.b.push({ text: s[0], brand: s[1], hue: rng.next(), shape: rng.irange(0, 3), uv: null });
    }
  }

  /** assignPois(pois) — gives each POI (with a name) its own H slot (until the POI range is full) */
  assignPois(pois) {
    let next = H_RANGES.poi[0];
    for (let i = 0; i < pois.length && next < H_RANGES.poi[1]; i++) {
      const p = pois[i];
      if (!p || !p.name || this.poiSlot.has(p.id)) continue;
      const night = p.type === 'bar' || p.type === 'arcade' || p.type === 'casino' || p.type === 'hotel';
      const slot = this.h[next];
      slot.text = shortName(p.name);
      slot.sub = '';
      slot.style = night ? 'neon' : 'poi';
      slot.neon = night;
      this.poiSlot.set(p.id, next);
      next++;
    }
  }

  /** pick(rng, style) → H slot index of a style range */
  pickH(rng, style) {
    const r = H_RANGES[style] || H_RANGES.box;
    return rng.irange(r[0], r[1] - 1);
  }

  pickV(rng, neon) {
    const r = neon ? V_RANGES.neon : V_RANGES.box;
    return rng.irange(r[0], r[1] - 1);
  }

  /** create the canvas texture (empty until draw() completes) */
  createTexture() {
    if (this.texture) return this.texture;
    let c = null;
    try {
      c = document.createElement('canvas');
      c.width = c.height = this.size;
    } catch (_) {
      c = null;
    }
    this.canvas = c;
    const tex = c ? new THREE.CanvasTexture(c) : new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.name = 'buildings:signs';
    this.texture = tex;
    return tex;
  }

  /** *draw() — generator drawing every cell (yields between cells); uploads at the end */
  *draw() {
    if (!this.texture) this.createTexture();
    const c = this.canvas;
    const ctx = c && c.getContext('2d');
    if (!ctx) {
      this.ready = true;
      return;
    }
    const k = this.scale;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.fillStyle = '#16161c';
    ctx.fillRect(0, 0, 2048, 2048);
    const rng = new RNG((this.seed ^ 0x77a1) >>> 0);
    for (let i = 0; i < H_COUNT; i++) {
      drawH(ctx, rectH(i), this.h[i], rng);
      if ((i & 3) === 3) yield;
    }
    for (let i = 0; i < V_COUNT; i++) {
      drawV(ctx, rectV(i), this.v[i], rng);
      if ((i & 3) === 3) yield;
    }
    for (let i = 0; i < B_COUNT; i++) {
      drawB(ctx, rectB(i), this.b[i], rng);
      yield;
    }
    for (let i = 0; i < 16; i++) {
      drawU(ctx, rectU(i), i, rng);
      if ((i & 3) === 3) yield;
    }
    // drawn once: the big canvas is only needed for the upload. A 128² copy stays as `canvas`
    // (the neon spill colours of buildings.js sample it)
    manageTexture(this.texture, {
      onRelease: (tex, img) => {
        let small = null;
        try {
          small = document.createElement('canvas');
          small.width = small.height = 128;
          small.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0, 128, 128);
        } catch (_) {
          small = null;
        }
        this.canvas = small;
      },
    });
    this.texture.needsUpdate = true;
    this.ready = true;
  }

  dispose() {
    if (this.texture) this.texture.dispose();
    this.texture = null;
    this.canvas = null;
  }
}

function shortName(name) {
  let s = String(name).trim();
  // drop a trailing branch suffix ("○○店") when long
  if (s.length > 9) s = s.split(/\s+/)[0];
  return s.slice(0, 12);
}

// ------------------------------------------------------------------------------------------------
// drawing
// ------------------------------------------------------------------------------------------------

const NEON_COLS = ['#ff3d71', '#2de2e6', '#ffd23f', '#b06bff', '#4dff8a', '#ff8a2d'];

function hex(c) {
  return '#' + (c >>> 0).toString(16).padStart(6, '0');
}
function lum(c) {
  return (((c >> 16) & 255) * 0.299 + ((c >> 8) & 255) * 0.587 + (c & 255) * 0.114) / 255;
}

function fitText(ctx, text, maxW, size, font, weight) {
  let s = size;
  ctx.font = (weight || '700') + ' ' + s + 'px ' + font;
  let w = ctx.measureText(text).width;
  if (w > maxW) {
    s = Math.max(8, Math.floor((s * maxW) / w));
    ctx.font = (weight || '700') + ' ' + s + 'px ' + font;
  }
  return s;
}

function drawH(ctx, r, slot, rng) {
  const [x, y, w, h] = r;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  const st = slot.style;
  const cx = x + w / 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (st === 'neon') {
    ctx.fillStyle = '#07070d';
    ctx.fillRect(x, y, w, h);
    const col = NEON_COLS[slot.hue % NEON_COLS.length];
    const col2 = NEON_COLS[(slot.hue + 2) % NEON_COLS.length];
    // tube frame
    ctx.strokeStyle = col2;
    ctx.lineWidth = 2.5;
    ctx.shadowColor = col2;
    ctx.shadowBlur = 8;
    ctx.strokeRect(x + 6, y + 6, w - 12, h - 12);
    const size = fitText(ctx, slot.text, w - 28, 34, SANS, '800');
    ctx.shadowColor = col;
    ctx.shadowBlur = 14;
    ctx.lineWidth = 3;
    ctx.strokeStyle = col;
    ctx.strokeText(slot.text, cx, y + h / 2 + 1);
    ctx.shadowBlur = 4;
    ctx.fillStyle = '#fff6fb';
    ctx.fillText(slot.text, cx, y + h / 2 + 1);
    void size;
  } else if (st === 'office' || st === 'danchi') {
    const dark = slot.hue % 2 === 0;
    ctx.fillStyle = st === 'danchi' ? '#e9e6de' : dark ? '#23272d' : '#f4f4f2';
    ctx.fillRect(x, y, w, h);
    const accent = ['#1d5fbf', '#c8202a', '#127a5a', '#e08a12', '#5a3fb0', '#0d8aa8'][slot.hue % 6];
    if (st === 'office') {
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(x + 30, y + h / 2, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = dark ? '#23272d' : '#f4f4f2';
      ctx.beginPath();
      ctx.arc(x + 36, y + h / 2 - 5, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.textAlign = 'left';
      fitText(ctx, slot.text, w - 70, 30, SANS, '700');
      ctx.fillStyle = dark ? '#ffffff' : '#1b2430';
      ctx.fillText(slot.text, x + 56, y + h / 2 + 1);
    } else {
      fitText(ctx, slot.text, w - 30, 44, SANS, '800');
      ctx.fillStyle = '#3a4a5a';
      ctx.fillText(slot.text, cx, y + h / 2 + 2);
    }
  } else if (st === 'wood') {
    ctx.fillStyle = '#3b2616';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 9; i++) {
      ctx.beginPath();
      const yy = y + 5 + i * 6 + rng.range(-1, 1);
      ctx.moveTo(x, yy);
      ctx.bezierCurveTo(x + w * 0.3, yy + rng.range(-3, 3), x + w * 0.7, yy + rng.range(-3, 3), x + w, yy);
      ctx.stroke();
    }
    ctx.strokeStyle = '#1c1008';
    ctx.lineWidth = 4;
    ctx.strokeRect(x + 2, y + 2, w - 4, h - 4);
    fitText(ctx, slot.text, w - 26, 36, SERIF, '700');
    ctx.fillStyle = '#f3e6c8';
    ctx.fillText(slot.text, cx, y + h / 2 + 2);
  } else if (st === 'enamel') {
    ctx.fillStyle = '#e7dcc0';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#9b2b1e';
    ctx.lineWidth = 4;
    ctx.strokeRect(x + 4, y + 4, w - 8, h - 8);
    fitText(ctx, slot.text, w - 26, 32, SANS, '800');
    ctx.fillStyle = '#9b2b1e';
    ctx.fillText(slot.text, cx, y + h / 2 + 1);
    // rust / fade
    for (let i = 0; i < 14; i++) {
      ctx.fillStyle = 'rgba(120,70,30,' + rng.range(0.08, 0.3).toFixed(2) + ')';
      ctx.beginPath();
      ctx.arc(x + rng.range(0, w), y + rng.range(0, h), rng.range(1, 6), 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // box sign (also POI names)
    const bg = slot.style === 'poi' ? [0xffffff, 0x1d2a44, 0xd8262f, 0xf3efe3, 0x0e6f6f][slot.hue % 5] : slot.bg;
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, hex(bg));
    g.addColorStop(1, hex(shade(bg, 0.86)));
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    const light = lum(bg) > 0.6;
    const fg = light ? ['#c8202a', '#1b2430', '#1d4f9c', '#1f7a45'][slot.hue % 4] : '#ffffff';
    // accent stripe
    ctx.fillStyle = light ? fg : 'rgba(255,255,255,0.85)';
    ctx.fillRect(x, y + h - 7, w, 3);
    const hasSub = !!slot.sub;
    fitText(ctx, slot.text, w - 24, hasSub ? 30 : 36, SANS, '800');
    ctx.fillStyle = fg;
    ctx.fillText(slot.text, cx, y + (hasSub ? h * 0.42 : h / 2) + 1);
    if (hasSub) {
      ctx.font = '700 11px ' + SANS;
      ctx.globalAlpha = 0.85;
      ctx.fillText(slot.sub.split('').join(' '), cx, y + h * 0.78);
      ctx.globalAlpha = 1;
    }
  }
  ctx.restore();
}

function shade(c, f) {
  const r = Math.min(255, ((c >> 16) & 255) * f) | 0;
  const g = Math.min(255, ((c >> 8) & 255) * f) | 0;
  const b = Math.min(255, (c & 255) * f) | 0;
  return (r << 16) | (g << 8) | b;
}

function drawV(ctx, r, slot) {
  const [x, y, w, h] = r;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  const chars = Array.from(slot.text);
  const n = chars.length;
  const step = Math.min(44, (h - 20) / n);
  const size = Math.min(40, step * 0.92, w - 14);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 ' + size + 'px ' + SANS;
  const y0 = y + h / 2 - (step * (n - 1)) / 2;
  if (slot.neon) {
    ctx.fillStyle = '#07070d';
    ctx.fillRect(x, y, w, h);
    const col = NEON_COLS[slot.hue % NEON_COLS.length];
    const col2 = NEON_COLS[(slot.hue + 3) % NEON_COLS.length];
    ctx.strokeStyle = col2;
    ctx.shadowColor = col2;
    ctx.shadowBlur = 8;
    ctx.lineWidth = 2.5;
    ctx.strokeRect(x + 5, y + 5, w - 10, h - 10);
    ctx.shadowColor = col;
    ctx.shadowBlur = 12;
    for (let i = 0; i < n; i++) {
      ctx.lineWidth = 3;
      ctx.strokeStyle = col;
      ctx.strokeText(chars[i], x + w / 2, y0 + i * step);
      ctx.fillStyle = '#fff4fa';
      ctx.fillText(chars[i], x + w / 2, y0 + i * step);
    }
  } else {
    const bg = slot.bg;
    ctx.fillStyle = hex(bg);
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
    const light = lum(bg) > 0.6;
    ctx.fillStyle = light ? ['#c8202a', '#1b2430', '#1d4f9c'][slot.hue % 3] : '#ffffff';
    for (let i = 0; i < n; i++) ctx.fillText(chars[i], x + w / 2, y0 + i * step);
  }
  ctx.restore();
}

function drawB(ctx, r, slot, rng) {
  const [x, y, w, h] = r;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  const hue = Math.round(slot.hue * 360);
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, 'hsl(' + hue + ',70%,52%)');
  g.addColorStop(1, 'hsl(' + ((hue + 40) % 360) + ',75%,32%)');
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  // light burst
  ctx.globalAlpha = 0.18;
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 10; i++) {
    ctx.beginPath();
    ctx.moveTo(x + w * 0.78, y + h * 0.5);
    const a0 = (i / 10) * Math.PI * 2;
    ctx.lineTo(x + w * 0.78 + Math.cos(a0) * 200, y + h * 0.5 + Math.sin(a0) * 200);
    ctx.lineTo(x + w * 0.78 + Math.cos(a0 + 0.2) * 200, y + h * 0.5 + Math.sin(a0 + 0.2) * 200);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  // product shape
  const px = x + w * 0.78;
  const py = y + h * 0.52;
  ctx.fillStyle = 'hsl(' + ((hue + 180) % 360) + ',80%,60%)';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  if (slot.shape === 0) {
    ctx.beginPath();
    ctx.arc(px, py, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (slot.shape === 1) {
    ctx.fillRect(px - 14, py - 38, 28, 70);
    ctx.strokeRect(px - 14, py - 38, 28, 70);
    ctx.fillRect(px - 7, py - 50, 14, 14);
  } else {
    ctx.beginPath();
    ctx.moveTo(px - 38, py + 26);
    ctx.lineTo(px + 38, py + 26);
    ctx.lineTo(px + 24, py - 18);
    ctx.lineTo(px - 24, py - 18);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 4;
  fitText(ctx, slot.text, w * 0.6, 26, SANS, '900');
  ctx.fillText(slot.text, x + 12, y + h * 0.36);
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fillRect(x + 12, y + h * 0.62, w * 0.5, 26);
  fitText(ctx, slot.brand, w * 0.5 - 10, 16, SANS, '800');
  ctx.fillStyle = 'hsl(' + hue + ',70%,30%)';
  ctx.fillText(slot.brand, x + 17, y + h * 0.62 + 13);
  void rng;
  ctx.restore();
}

function drawU(ctx, r, i, rng) {
  const [x, y, w, h] = r;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  const flat = (c) => {
    ctx.fillStyle = c;
    ctx.fillRect(x, y, w, h);
  };
  switch (i) {
    case U.white: flat('#ffffff'); break;
    case U.warm: flat('#ffd9a0'); break;
    case U.red: flat('#ff2a1e'); break;
    case U.cyan: flat('#2de2e6'); break;
    case U.pink: flat('#ff3d71'); break;
    case U.amber: flat('#ffb030'); break;
    case U.green: flat('#4dff8a'); break;
    case U.helipad: {
      flat('#3a3d40');
      ctx.strokeStyle = '#f2c21b';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(x + w / 2, y + h / 2, w * 0.4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 64px ' + SANS;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('H', x + w / 2, y + h / 2 + 3);
      break;
    }
    case U.parking: {
      flat('#1d4f9c');
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 5;
      ctx.strokeRect(x + 8, y + 8, w - 16, h - 16);
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 80px ' + SANS;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('P', x + w / 2, y + h / 2 + 4);
      break;
    }
    case U.water: {
      const g = ctx.createLinearGradient(x, y, x, y + h);
      g.addColorStop(0, '#2a8fb0');
      g.addColorStop(1, '#1a5f80');
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      for (let k = 0; k < 10; k++) {
        ctx.beginPath();
        const yy = y + rng.range(0, h);
        ctx.moveTo(x, yy);
        ctx.quadraticCurveTo(x + w / 2, yy + rng.range(-6, 6), x + w, yy);
        ctx.stroke();
      }
      break;
    }
    case U.clock: {
      flat('#e9e6de');
      ctx.fillStyle = '#fbfaf6';
      ctx.beginPath();
      ctx.arc(x + w / 2, y + h / 2, w * 0.42, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#2a2f36';
      ctx.lineWidth = 4;
      ctx.stroke();
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(x + w / 2 + Math.cos(a) * w * 0.34, y + h / 2 + Math.sin(a) * w * 0.34);
        ctx.lineTo(x + w / 2 + Math.cos(a) * w * 0.4, y + h / 2 + Math.sin(a) * w * 0.4);
        ctx.stroke();
      }
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(x + w / 2, y + h / 2);
      ctx.lineTo(x + w / 2 + 20, y + h / 2 - 22);
      ctx.moveTo(x + w / 2, y + h / 2);
      ctx.lineTo(x + w / 2 - 6, y + h / 2 + 36);
      ctx.stroke();
      break;
    }
    case U.noren: {
      flat('#1f2c4f');
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      for (let k = 1; k < 4; k++) ctx.fillRect(x + (k * w) / 4 - 1, y + 18, 3, h - 18);
      ctx.strokeStyle = '#f2efe6';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(x + w / 2, y + h * 0.55, 24, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#f2efe6';
      ctx.font = '700 30px ' + SERIF;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('湯', x + w / 2, y + h * 0.55 + 1);
      break;
    }
    default:
      drawInterior(ctx, x, y, w, h, i, rng);
  }
  ctx.restore();
}

/** lit shop interiors seen through the shop windows (glass material: map + emissive) */
function drawInterior(ctx, x, y, w, h, kind, rng) {
  const warm = kind === U.restaurant;
  const back = ctx.createLinearGradient(x, y, x, y + h);
  back.addColorStop(0, kind === U.konbini ? '#f4f6f2' : warm ? '#e9b97a' : kind === U.boutique ? '#efe6dc' : '#d7d3cb');
  back.addColorStop(1, kind === U.konbini ? '#c9ccc6' : warm ? '#8a5a2e' : kind === U.boutique ? '#a99a8a' : '#8f8b84');
  ctx.fillStyle = back;
  ctx.fillRect(x, y, w, h);
  // ceiling lights
  ctx.fillStyle = 'rgba(255,255,245,0.95)';
  for (let k = 0; k < 4; k++) ctx.fillRect(x + 8 + k * 30, y + 6, 22, 4);
  if (kind === U.konbini) {
    // shelves with colourful products
    for (let row = 0; row < 4; row++) {
      const yy = y + 30 + row * 22;
      ctx.fillStyle = '#8d9196';
      ctx.fillRect(x + 4, yy + 16, w - 8, 3);
      for (let k = 0; k < 14; k++) {
        ctx.fillStyle = 'hsl(' + rng.irange(0, 360) + ',70%,' + rng.irange(45, 65) + '%)';
        const ph = rng.range(8, 15);
        ctx.fillRect(x + 6 + k * 8.6, yy + 16 - ph, 6.5, ph);
      }
    }
  } else if (kind === U.restaurant) {
    for (let k = 0; k < 3; k++) {
      ctx.fillStyle = '#ffe2a8';
      ctx.beginPath();
      ctx.arc(x + 22 + k * 42, y + 30, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#4a2c18';
      ctx.fillRect(x + 8 + k * 42, y + 86, 30, 5);
      ctx.fillRect(x + 20 + k * 42, y + 90, 5, 24);
    }
    ctx.fillStyle = 'rgba(40,20,10,0.55)';
    ctx.fillRect(x, y + h - 20, w, 20);
  } else if (kind === U.boutique) {
    ctx.fillStyle = '#6b6258';
    ctx.fillRect(x + 6, y + 40, w - 12, 3);
    for (let k = 0; k < 9; k++) {
      ctx.fillStyle = 'hsl(' + rng.irange(0, 360) + ',45%,' + rng.irange(35, 70) + '%)';
      ctx.fillRect(x + 10 + k * 12.5, y + 43, 10, rng.range(30, 50));
    }
    ctx.fillStyle = 'rgba(255,240,210,0.6)';
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.moveTo(x + 20 + k * 44, y + 10);
      ctx.lineTo(x + 6 + k * 44, y + h);
      ctx.lineTo(x + 40 + k * 44, y + h);
      ctx.fill();
    }
  } else {
    // lobby: reception desk, plants, marble floor
    ctx.fillStyle = '#d9d4ca';
    ctx.fillRect(x, y + h * 0.72, w, h * 0.28);
    ctx.fillStyle = '#3d342c';
    ctx.fillRect(x + w * 0.3, y + h * 0.55, w * 0.4, h * 0.18);
    ctx.fillStyle = '#2f6b3a';
    ctx.beginPath();
    ctx.arc(x + 16, y + h * 0.6, 12, 0, Math.PI * 2);
    ctx.arc(x + w - 16, y + h * 0.6, 12, 0, Math.PI * 2);
    ctx.fill();
  }
}
