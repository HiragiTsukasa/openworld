// MUGEN CITY — clothing shop, barber and the home wardrobe (module `economy`, used by shops.js).
// Owned garments (per slot:type) are saved under the 'shops' save key. The player's look persists
// in the player save (player.js `look`); older saves kept it here ('shops'.style.look), so that
// copy is still written and is applied on load only when the player save has no look (migration).
// The look is re-applied after a respawn.

import { G, reportError } from '../core/game.js';
import { yen, toast, sfx, ecoHint } from './eco_util.js';

const SLOTS = [
  { id: 'top', label: 'トップス', icon: 'shirt', base: 4800, optional: false },
  { id: 'bottom', label: 'ボトムス', icon: 'person', base: 4200, optional: false },
  { id: 'shoes', label: '靴', icon: 'run', base: 6800, optional: false },
  { id: 'hat', label: '帽子', icon: 'crown', base: 3200, optional: true },
  { id: 'glasses', label: 'メガネ', icon: 'eye', base: 5200, optional: true },
  { id: 'mask', label: 'マスク', icon: 'eye_off', base: 1800, optional: true },
  { id: 'bag', label: 'バッグ', icon: 'bag', base: 7600, optional: true },
];

/** garment type → [label, price multiplier]; types missing here are not sold (uniforms etc.) */
const NAMES = {
  top: {
    tshirt: ['Tシャツ', 0.6], longsleeve: ['ロンT', 0.8], polo: ['ポロシャツ', 1], shirt: ['シャツ', 1.1], shirt_short: ['半袖シャツ', 0.9],
    tank: ['タンクトップ', 0.5], camisole: ['キャミソール', 0.6], hoodie: ['パーカー', 1.4], sweater: ['セーター', 1.5], cardigan: ['カーディガン', 1.5],
    jacket: ['ジャケット', 3], bomber: ['ボンバー', 3.2], sukajan: ['スカジャン', 4.5], leather: ['革ジャン', 6], tracktop: ['ジャージ', 1.6],
    blazer: ['ブレザー', 4], suit: ['スーツ', 8], coat: ['コート', 6.5], kimono: ['着物', 12], yukata: ['浴衣', 3.5], happi: ['法被', 1.8],
    dress: ['ワンピース', 3], dress_long: ['ロングドレス', 7], swimsuit: ['水着', 1.2], rashguard: ['ラッシュガード', 1.2], gakuran: ['学ラン', 2.5], sailor: ['セーラー服', 2.5],
  },
  bottom: {
    jeans: ['ジーンズ', 1.2], slacks: ['スラックス', 1.4], chinos: ['チノパン', 1], cargo: ['カーゴパンツ', 1.1], sweatpants: ['スウェット', 0.7],
    workpants: ['作業ズボン', 0.8], shorts: ['ショートパンツ', 0.6], hotpants: ['ホットパンツ', 0.7], leggings: ['レギンス', 0.6], skirt: ['ミニスカート', 1],
    skirt_long: ['ロングスカート', 1.3], pleated: ['プリーツスカート', 1.2], trunks: ['水着パンツ', 0.5],
  },
  shoes: {
    sneakers: ['スニーカー', 1], runners: ['ランニングシューズ', 1.2], leather: ['革靴', 2], loafers: ['ローファー', 1.6], pumps: ['パンプス', 1.8],
    boots: ['ブーツ', 2.2], workboots: ['ワークブーツ', 1.6], rubberboots: ['長靴', 0.5], sandals: ['サンダル', 0.4], geta: ['下駄', 0.8],
  },
  hat: { cap: ['キャップ', 1], cap_back: ['後ろかぶり', 1], beanie: ['ニット帽', 0.9], bucket: ['バケットハット', 1.2], straw: ['麦わら帽子', 0.8], helmet_moto: ['バイクヘルメット', 4], hachimaki: ['はちまき', 0.3] },
  glasses: { glasses: ['メガネ', 1], round: ['丸メガネ', 1.2], sunglasses: ['サングラス', 1.6], goggles: ['ゴーグル', 1] },
  mask: { surgical: ['マスク', 0.2], bandana: ['バンダナ', 0.6], fox: ['狐のお面', 2], balaclava: ['目出し帽', 1.5] },
  bag: { backpack: ['リュック', 1], shoulder: ['ショルダー', 0.9], briefcase: ['ビジネスバッグ', 1.4], handbag: ['ハンドバッグ', 2.5], tote: ['トート', 0.6] },
};

const PALETTE = [0x16181d, 0xf2f2f0, 0x8c8c90, 0x1f2533, 0x2a3550, 0x2dbfc4, 0xff3d71, 0xffd23f, 0x3ddc97, 0x7a2f22, 0x6b4a2c, 0xc9b28a, 0x9b5de5, 0xff8a3d];
const HAIR_LABEL = { bald: 'スキンヘッド', buzz: '坊主', short: 'ショート', sidepart: '七三', slick: 'オールバック', spiky: 'ツンツン', mohawk: 'モヒカン', curly: 'パーマ', afro: 'アフロ', bob: 'ボブ', long: 'ロング', hime: '姫カット', ponytail: 'ポニーテール', bun: 'お団子', twintails: 'ツインテール' };
const HAIR_PRICE = 3800;
const HAIR_COLS = [0x15110e, 0x3a2719, 0x6b4a2c, 0xb08850, 0xd9b77a, 0x7a2f22, 0x9a9a9e, 0xd8d8d8, 0xff3d71, 0x2dbfc4, 0x9b5de5, 0x3ddc97];
const BEARDS = [['none', 'なし', 0], ['stubble', '無精ひげ', 1200], ['mustache', '口ひげ', 1500], ['goatee', 'あごひげ', 1500], ['full', 'フルひげ', 2000]];
const DEFAULT_OWNED = ['top:bomber', 'bottom:jeans', 'shoes:sneakers'];

const owned = new Set(DEFAULT_OWNED);
let look = null; // {hair, face:{beard}, outfit} saved player look
let preview = null; // preview character while a wardrobe is open

function playerChar() {
  const p = G.player;
  return p && p.character && p.character.getAppearance ? p.character : null;
}

function slotPrice(slot, type, poi) {
  const s = SLOTS.find((x) => x.id === slot);
  const n = NAMES[slot] && NAMES[slot][type];
  if (!s || !n) return 0;
  const base = s.base * n[1];
  return G.economy && G.economy.price ? G.economy.price(base, { poi: poi || null }) : Math.round(base);
}

function captureLook() {
  const ch = playerChar();
  if (!ch) return;
  const a = ch.getAppearance();
  look = { hair: a.hair ? { style: a.hair.style, color: a.hair.color } : null, face: { beard: a.face ? a.face.beard : 'none' }, outfit: a.outfit };
}

function applyLook() {
  const ch = playerChar();
  if (!ch || !look) return;
  try {
    ch.setAppearance({ hair: look.hair || undefined, face: look.face || undefined, outfit: look.outfit || undefined });
  } catch (err) {
    reportError(err, 'shops', 'applyLook');
  }
}

function makePreview() {
  disposePreview();
  const ch = playerChar();
  const C = G.characters;
  if (!ch || !C || !C.create) return null;
  try {
    const a = ch.getAppearance();
    preview = C.create(Object.assign({}, a, { lod: 0, texSize: 512 }));
    if (preview && preview.update) for (let i = 0; i < 4; i++) preview.update(1 / 30);
    return preview ? preview.group : null;
  } catch (err) {
    reportError(err, 'shops', 'preview');
    preview = null;
    return null;
  }
}

function disposePreview() {
  if (!preview) return;
  try {
    if (preview.group && preview.group.parent) preview.group.parent.remove(preview.group);
    if (preview.dispose) preview.dispose();
  } catch (_) {
    /* ignore */
  }
  preview = null;
}

function slotValue(app, slot) {
  const v = app.outfit ? app.outfit[slot] : null;
  return v && v.type ? { item: v.type, color: v.color } : { item: 'none', color: PALETTE[0] };
}

function clothingCats(app, poi, homeOnly) {
  const cats = [];
  for (const s of SLOTS) {
    const names = NAMES[s.id];
    const cur = slotValue(app, s.id);
    const items = [];
    if (s.optional) items.push({ id: 'none', label: 'なし', icon: 'close', price: 0, owned: true, equipped: cur.item === 'none' });
    const avail = (G.characters && G.characters.catalog && G.characters.catalog[s.id]) || Object.keys(names);
    for (const type of avail) {
      const n = names[type];
      const isOwned = owned.has(s.id + ':' + type) || cur.item === type;
      if (!n && cur.item !== type) continue;
      if (homeOnly && !isOwned) continue;
      items.push({ id: type, label: n ? n[0] : type, icon: s.icon, price: isOwned ? 0 : slotPrice(s.id, type, poi), owned: isOwned, equipped: cur.item === type });
    }
    cats.push({ id: s.id, label: s.label, icon: s.icon, items, colors: PALETTE.indexOf(cur.color) >= 0 ? PALETTE : [cur.color].concat(PALETTE) });
  }
  return cats;
}

function outfitFrom(value) {
  const out = {};
  for (const s of SLOTS) {
    const v = value[s.id];
    if (!v) continue;
    out[s.id] = v.item === 'none' || !v.item ? null : { type: v.item, color: v.color };
  }
  return out;
}

export const style = {
  SLOTS,
  NAMES,
  PALETTE,
  /** owned garment keys 'slot:type' */
  owned,

  get look() {
    return look;
  },

  /** buyOutfit(outfitPartial, {poi}) → true when paid & applied (no UI; used by the panel / tests) */
  buyOutfit(partial, opts) {
    const ch = playerChar();
    if (!ch || !partial) return false;
    const poi = opts && opts.poi;
    let cost = 0;
    const fresh = [];
    for (const k in partial) {
      const v = partial[k];
      if (!v || !v.type) continue;
      const key = k + ':' + v.type;
      if (!owned.has(key)) {
        cost += slotPrice(k, v.type, poi);
        fresh.push(key);
      }
    }
    if (cost > 0 && !G.economy.spend(cost, 'shop:clothing')) {
      sfx('ui_error');
      toast(G.economy.check(cost).text || 'お金が足りない', 'bad', 'wallet');
      return false;
    }
    for (const k of fresh) owned.add(k);
    ch.setOutfit(partial);
    captureLook();
    if (fresh.length && G.stats) G.stats.inc('clothesBought', fresh.length);
    if (cost > 0) sfx('register');
    G.events.emit('player:outfit', { outfit: look.outfit, cost });
    return true;
  },

  /** haircut({style, color, beard}, {poi}) → true when paid & applied */
  haircut(sel, opts) {
    const ch = playerChar();
    if (!ch || !sel) return false;
    const a = ch.getAppearance();
    let cost = 0;
    if (sel.style && sel.style !== a.hair.style) cost += G.economy.price(HAIR_PRICE, { poi: (opts && opts.poi) || null });
    const b = sel.beard ? BEARDS.find((x) => x[0] === sel.beard) : null;
    if (b && sel.beard !== a.face.beard) cost += b[2];
    if (cost > 0 && !G.economy.spend(cost, 'shop:barber')) {
      sfx('ui_error');
      toast(G.economy.check(cost).text || 'お金が足りない', 'bad', 'wallet');
      return false;
    }
    const patch = {};
    if (sel.style || sel.color !== undefined) patch.hair = { style: sel.style || a.hair.style, color: sel.color !== undefined ? sel.color : a.hair.color };
    if (sel.beard) patch.face = { beard: sel.beard };
    ch.setAppearance(patch);
    captureLook();
    if (G.stats) G.stats.inc('haircuts', 1);
    if (cost > 0) sfx('register');
    return true;
  },

  /** clothing shop wardrobe (3D preview of the player, owned items free, colours free) */
  openShop(poi, opts) {
    const ch = playerChar();
    if (!ch || !G.ui || !G.ui.openPanel) return false;
    const homeOnly = !!(opts && opts.home);
    const app = ch.getAppearance();
    const value = {};
    for (const s of SLOTS) value[s.id] = slotValue(app, s.id);
    G.ui.openPanel('wardrobe', {
      title: homeOnly ? 'ワードローブ' : (poi && poi.name) || 'ブティック',
      sub: homeOnly ? '持っている服に着替える' : '購入済みの服とカラー変更は無料',
      icon: 'shirt',
      categories: clothingCats(app, poi, homeOnly),
      value,
      confirmLabel: homeOnly ? '着替える' : '購入して着る',
      freeNote: '変更は無料',
      onPreview: () => makePreview(),
      previewOpts: { yaw: 0.35, spin: 0.25 },
      onChange: (catId, sel) => {
        if (!preview) return;
        try {
          preview.setOutfit({ [catId]: sel.item === 'none' ? null : { type: sel.item, color: sel.color } });
        } catch (err) {
          reportError(err, 'shops', 'wardrobe.preview');
        }
      },
      onConfirm: (val) => {
        if (this.buyOutfit(outfitFrom(val), { poi })) toast(homeOnly ? '着替えた' : 'お買い上げありがとうございます', 'good', 'shirt');
      },
      onClose: () => disposePreview(),
    });
    if (!homeOnly) ecoHint('eco_clothes', '色の変更と、一度買った服への着替えは無料です。買った服は家のワードローブでも着替えられます。', { title: 'ブティック', icon: 'shirt' });
    return true;
  },

  openWardrobe(opts) {
    return this.openShop(opts && opts.poi, { home: true });
  },

  /** barber: hair style + colour + beard with the same 3D preview */
  openBarber(poi) {
    const ch = playerChar();
    if (!ch || !G.ui || !G.ui.openPanel) return false;
    const a = ch.getAppearance();
    const styles = (G.characters && G.characters.catalog && G.characters.catalog.hair) || Object.keys(HAIR_LABEL);
    const hairPrice = G.economy.price(HAIR_PRICE, { poi: poi || null });
    const cols = HAIR_COLS.indexOf(a.hair.color) >= 0 ? HAIR_COLS : [a.hair.color].concat(HAIR_COLS);
    G.ui.openPanel('wardrobe', {
      title: (poi && poi.name) || '理容室',
      sub: 'カット ' + yen(hairPrice) + '・カラーは無料',
      icon: 'scissors',
      categories: [
        { id: 'hair', label: '髪型', icon: 'scissors', colorsLabel: '髪色', colors: cols, items: styles.map((s) => ({ id: s, label: HAIR_LABEL[s] || s, icon: 'scissors', price: s === a.hair.style ? 0 : hairPrice, owned: s === a.hair.style, equipped: s === a.hair.style })) },
        { id: 'beard', label: 'ひげ', icon: 'person', items: BEARDS.map((b) => ({ id: b[0], label: b[1], icon: 'person', price: b[0] === a.face.beard ? 0 : b[2], owned: b[0] === a.face.beard || b[2] === 0, equipped: b[0] === a.face.beard })) },
      ],
      value: { hair: { item: a.hair.style, color: a.hair.color }, beard: { item: a.face.beard || 'none', color: null } },
      confirmLabel: '仕上げる',
      freeNote: 'カラー変更は無料',
      onPreview: () => makePreview(),
      previewOpts: { yaw: 0.2, spin: 0.25 },
      onChange: (catId, sel) => {
        if (!preview) return;
        try {
          if (catId === 'hair') preview.setAppearance({ hair: { style: sel.item, color: sel.color } });
          else preview.setAppearance({ face: { beard: sel.item } });
        } catch (err) {
          reportError(err, 'shops', 'barber.preview');
        }
      },
      onConfirm: (val) => {
        if (this.haircut({ style: val.hair.item, color: val.hair.color, beard: val.beard.item }, { poi })) toast('さっぱりした!', 'good', 'scissors');
      },
      onClose: () => disposePreview(),
    });
    return true;
  },

  /** true while a wardrobe preview character exists */
  get previewing() {
    return !!preview;
  },

  start() {
    G.events.on('player:respawn', () => applyLook());
    G.events.on('save:loaded', () => {
      if (G.player && G.player.lookSaved) captureLook();
    });
  },

  update(dt) {
    if (preview && preview.update) {
      try {
        preview.update(Math.min(0.05, dt || 0.016));
      } catch (_) {
        /* ignore */
      }
    }
  },

  reset() {
    owned.clear();
    for (const k of DEFAULT_OWNED) owned.add(k);
    const had = !!look;
    look = null;
    if (had) {
      const ch = playerChar();
      if (ch) ch.setAppearance({ preset: 'player', seed: 7 });
    }
  },

  save() {
    return { owned: Array.from(owned), look };
  },

  load(d) {
    owned.clear();
    for (const k of DEFAULT_OWNED) owned.add(k);
    if (d && Array.isArray(d.owned)) for (const k of d.owned) if (typeof k === 'string') owned.add(k);
    look = d && d.look && typeof d.look === 'object' ? d.look : null;
    // the player save owns the look now: adopt it; an old save only has this copy → apply it
    if (G.player && G.player.lookSaved) captureLook();
    else applyLook();
  },
};
