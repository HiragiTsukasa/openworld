// MUGEN CITY — settings screen + live apply (helper of menus.js; panel 'settings', phone app 設定).
//
// buildSettings(container, {tab, onClose}) renders the tabbed settings UI (グラフィック / サウンド /
// 操作 / ゲーム / データ) into any container (the 'settings' sheet panel, the phone app).
// Every control writes `G.settings` (persisted by core, emits `settings:change`) and the change
// is applied at once: quality / render scale / shadows / bloom / view distance / fps overlay /
// day length here, volumes by audio, sensitivity / invert / haptics by input, touch layout by
// touch.js, HUD scale / clock by hud.js, speech bubbles by markers.js. Keys owned by other
// modules (read with `G.settings.get(key, default)`): `cameraShake` (0..1), `autoAim` (0..1),
// `fpsCap` (30 | 60).

import { G, reportError } from '../core/game.js';
import { ui, el, icon, esc, onTap, injectCSS, tabs as tabsOf, segmented, slider, toggle, button } from './theme.js';

/** module-level setting keys (not built into core) and their defaults */
export const UI_SETTING_DEFAULTS = {
  renderScale: 1,
  shadows: true,
  bloom: true,
  viewDistance: 1,
  fpsCap: 60,
  autoAim: 0.5,
  cameraShake: 1,
  speechBubbles: true,
  hudScale: 1,
  clock24: true,
  dayLength: 1440,
  touchButtonScale: 1,
  touchOpacity: 0.85,
  steeringMode: 'joystick',
};

const CSS = `
.mg-set{display:flex;flex-direction:column;min-height:0;flex:1}
.mg-sheet.mg-settings-panel{max-height:calc(100% - var(--sat,0px) - 40px);height:calc(100% - var(--sat,0px) - 40px)}
.mg-set .mg-tabs{display:grid;grid-template-columns:repeat(5,1fr);gap:4px;margin-bottom:10px;overflow:visible}
.mg-set .mg-tab{flex-direction:column;justify-content:center;gap:3px;min-height:52px;padding:4px 2px;border-radius:14px;font-size:11px;letter-spacing:0;min-width:0}
.mg-set .mg-tab span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.mg-set .mg-tab svg{width:19px;height:19px}
.mg-set-body{flex:1;min-height:0;padding-bottom:8px}
/* descriptions under a setting wrap (phrase-aware) instead of cutting with "…" at 360 px */
.mg-set .mg-row-sub{white-space:normal;overflow:visible;text-overflow:clip;line-height:1.4;line-break:strict;word-break:auto-phrase;overflow-wrap:anywhere}
.mg-set-sec{margin:16px 4px 8px;font:800 11.5px/1 var(--mg-font);letter-spacing:.22em;color:var(--mg-cyan);display:flex;align-items:center;gap:8px}
.mg-set-sec::after{content:"";flex:1;height:1px;background:linear-gradient(90deg,rgba(45,226,230,.35),transparent)}
.mg-set-sec:first-child{margin-top:4px}
.mg-set-card{display:flex;flex-direction:column;gap:2px;padding:4px;border-radius:16px;background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.06)}
.mg-set-card>.mg-toggle-row{background:transparent;min-height:54px}
.mg-set-card>.mg-toggle-row+.mg-toggle-row,.mg-set-card>*+*{border-top:1px solid rgba(255,255,255,.05)}
.mg-set-field{padding:10px 12px 12px}
.mg-set-field .lb{display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:8px}
.mg-set-field .lb b{font-size:15px;font-weight:700}
.mg-set-field .lb span{font-size:12px;color:var(--mg-dim);text-align:right}
.mg-set-field .mg-slider{padding:0 2px}
.mg-set-field .mg-slider-head{font-size:15px}
.mg-set-field.off{opacity:.4;pointer-events:none}
.mg-set-note{font-size:12px;color:var(--mg-dim);line-height:1.6;padding:2px 12px 10px}
.mg-set-act{display:flex;align-items:center;gap:12px;padding:10px 12px;min-height:60px}
.mg-set-act .tx{flex:1;min-width:0}
.mg-set-act .tx b{display:block;font-size:15px}
.mg-set-act .tx span{display:block;font-size:12px;color:var(--mg-dim);margin-top:2px}
.mg-set-act .mg-btn{flex:none}
.mg-set-act .mg-btn.sm{min-height:44px}
.mg-set-ver{margin:18px 0 4px;text-align:center;font-size:11px;color:rgba(255,255,255,.35);letter-spacing:.1em}
`;

const TABS = [
  { id: 'graphics', label: '画質', icon: 'eye' },
  { id: 'audio', label: 'サウンド', icon: 'volume' },
  { id: 'controls', label: '操作', icon: 'joystick' },
  { id: 'game', label: 'ゲーム', icon: 'sliders' },
  { id: 'data', label: 'データ', icon: 'save' },
];

function get(key) {
  const S = G.settings;
  const def = UI_SETTING_DEFAULTS[key];
  if (!S) return def;
  const v = S.get(key, def);
  return v === undefined ? def : v;
}

function set(key, value) {
  if (G.settings) G.settings.set(key, value);
}

const pct = (v) => Math.round(v * 100) + '%';

// ------------------------------------------------------------------------------------------------
// live apply
// ------------------------------------------------------------------------------------------------

const applied = { bloomBase: null, reapply: false };

function applyQuality(v) {
  const q = G.quality;
  if (!q) return;
  if (v === 'auto') {
    let gpu = '';
    try {
      gpu = (G.renderer && G.renderer.gpu) || '';
    } catch (_) {
      gpu = '';
    }
    const lvl = typeof q.detect === 'function' ? q.detect(typeof gpu === 'string' ? gpu : '') : q.level;
    q.set(lvl);
    q.autoLevel = true;
  } else if (q.levels ? q.levels.indexOf(v) >= 0 : true) q.set(v);
}

function applyRenderScale() {
  const q = G.quality;
  if (!q || !q.setRenderScale) return;
  if (G.settings && G.settings.get('dynamicResolution', true) !== false && !G.flags.test) return;
  q.setRenderScale(Math.max(0.5, Math.min(1, Number(get('renderScale')) || 1)), 'manual');
}

function applyShadows() {
  // the sky keeps the user switch across quality changes (G.sky.setShadowsEnabled)
  const sky = G.sky;
  if (sky && typeof sky.setShadowsEnabled === 'function') sky.setShadowsEnabled(get('shadows') !== false);
}

function applyBloom() {
  const post = G.renderer && G.renderer.post;
  if (!post || !post.set) return;
  if (get('bloom') === false) {
    const cur = post.get ? post.get('bloomStrength') : 0.5;
    if (cur > 0) applied.bloomBase = cur;
    post.set('bloomStrength', 0);
  } else if (applied.bloomBase !== null) {
    post.set('bloomStrength', applied.bloomBase);
    applied.bloomBase = null;
  }
}

function applyViewDistance() {
  const k = Math.max(0.5, Math.min(1.5, Number(get('viewDistance')) || 1));
  const ch = G.chunks;
  if (!ch) return;
  if (typeof ch.setViewScale === 'function') {
    ch.setViewScale(k);
    return;
  }
  const q = G.quality;
  const r = ch.radii;
  if (!q || !r) return;
  const l0 = q.get('lod0Radius') || r.lod0;
  const l1 = q.get('lod1Radius') || r.lod1;
  const l2 = q.get('lod2Radius') || r.lod2;
  r.lod1 = Math.max(l0, Math.round(l1 * Math.min(1.25, k)));
  r.lod2 = Math.max(r.lod1, Math.round(l2 * k));
}

function applyFpsCap() {
  const cap = Number(get('fpsCap')) === 30 ? 30 : 60;
  if (typeof G.setFpsCap === 'function') {
    try {
      G.setFpsCap(cap);
    } catch (err) {
      reportError(err, 'menus', 'setFpsCap');
    }
  }
}

function applyDayLength() {
  const v = Number(get('dayLength'));
  if (Number.isFinite(v) && v >= 600 && v <= 14400 && G.time) G.time.dayLengthSec = v;
}

/** applySetting(key) — runs the runtime effect of one setting ('*' = all) */
export function applySetting(key) {
  try {
    const all = key === '*';
    if (all || key === 'quality') applyQuality(G.settings ? G.settings.get('quality', 'auto') : 'auto');
    if (all || key === 'dynamicResolution') {
      if (G.quality && G.quality.setAuto) G.quality.setAuto(G.settings ? G.settings.get('dynamicResolution', true) !== false : true);
      applyRenderScale();
    }
    if (all || key === 'renderScale') applyRenderScale();
    if (all || key === 'shadows' || key === 'quality') applyShadows();
    if (all || key === 'bloom') applyBloom();
    if (all || key === 'viewDistance' || key === 'quality') applyViewDistance();
    if (all || key === 'fpsCap') applyFpsCap();
    if (all || key === 'dayLength') applyDayLength();
    if ((all || key === 'showFps') && G.debug && G.debug.setOverlay) G.debug.setOverlay(G.settings ? G.settings.get('showFps', false) === true : false);
  } catch (err) {
    reportError(err, 'menus', 'applySetting:' + key);
  }
}

export function initSettings() {
  injectCSS('settings', CSS);
  G.events.on('settings:change', (e) => {
    const k = e && e.key;
    if (k === '*') applySetting('*');
    else if (k && k !== 'quality') applySetting(k);
  });
  // quality changes (manual, auto detect) rebuild the streaming radii: re-apply the view distance
  // next frame (shadows: the sky keeps the user switch itself)
  G.events.on('quality:change', (e) => {
    if (e && (e.reason === 'level' || e.reason === 'detect')) applied.reapply = true;
  });
}

/** after all systems started: apply the stored settings once (quality is applied by core) */
export function startSettings() {
  applySetting('renderScale');
  applySetting('shadows');
  applySetting('bloom');
  applySetting('viewDistance');
  applySetting('fpsCap');
  applySetting('dayLength');
}

export function tickSettings() {
  if (!applied.reapply) return;
  applied.reapply = false;
  applyViewDistance();
}

// ------------------------------------------------------------------------------------------------
// UI
// ------------------------------------------------------------------------------------------------

function section(parent, title) {
  parent.appendChild(el('div', { class: 'mg-set-sec', text: title }));
  const card = el('div', { class: 'mg-set-card' });
  parent.appendChild(card);
  return card;
}

function segField(card, label, sub, options, key, onSet) {
  const f = el('div', { class: 'mg-set-field' });
  f.appendChild(el('div', { class: 'lb', html: '<b>' + esc(label) + '</b>' + (sub ? '<span>' + esc(sub) + '</span>' : '') }));
  const cur = key === 'quality' ? (G.settings ? G.settings.get('quality', 'auto') : 'auto') : get(key);
  const h = segmented(options, {
    value: cur,
    onChange: (v) => {
      if (onSet) onSet(v);
      else set(key, v);
    },
  });
  h.node.dataset.key = key;
  f.appendChild(h.node);
  card.appendChild(f);
  return { node: f, h };
}

function sliderField(card, opts) {
  const f = el('div', { class: 'mg-set-field' });
  const h = slider({
    label: opts.label,
    min: opts.min,
    max: opts.max,
    step: opts.step,
    value: Number.isFinite(Number(get(opts.key))) && get(opts.key) !== null ? Number(get(opts.key)) : opts.min,
    format: opts.format || pct,
    onInput: opts.live ? (v) => set(opts.key, v) : null,
    onChange: (v) => {
      set(opts.key, v);
      if (opts.after) opts.after(v);
    },
  });
  h.node.dataset.key = opts.key;
  f.appendChild(h.node);
  if (opts.sub) f.appendChild(el('div', { class: 'mg-set-note', text: opts.sub, style: 'padding:4px 2px 0' }));
  card.appendChild(f);
  return { node: f, h };
}

function toggleField(card, label, sub, key, invert) {
  const h = toggle({
    label,
    sub,
    value: invert ? get(key) === false : get(key) === true || (get(key) !== false && UI_SETTING_DEFAULTS[key] === true),
    onChange: (v) => set(key, invert ? !v : v),
  });
  h.node.dataset.key = key;
  card.appendChild(h.node);
  return h;
}

function coreBool(key, def) {
  return G.settings ? G.settings.get(key, def) : def;
}

function coreToggle(card, label, sub, key, def) {
  const h = toggle({ label, sub, value: coreBool(key, def) === true, onChange: (v) => set(key, v) });
  h.node.dataset.key = key;
  card.appendChild(h.node);
  return h;
}

function renderGraphics(body) {
  let card = section(body, 'プリセット');
  segField(card, '画質プリセット', '端末に合わせるならオート', [
    { value: 'auto', label: 'オート' },
    { value: 'low', label: '低' },
    { value: 'medium', label: '中' },
    { value: 'high', label: '高' },
    { value: 'ultra', label: '最高' },
  ], 'quality', (v) => {
    set('quality', v);
    applyQuality(v);
  });
  let scaleField = null;
  const dyn = coreToggle(card, '解像度の自動調整', 'フレームレートを保つために解像度を変えます', 'dynamicResolution', true);
  scaleField = sliderField(card, { label: '描画解像度', key: 'renderScale', min: 0.5, max: 1, step: 0.05, format: pct });
  const syncScale = () => scaleField.node.classList.toggle('off', dyn.value);
  const prevSet = dyn.set;
  dyn.set = (v, silent) => {
    prevSet(v, silent);
    syncScale();
  };
  syncScale();
  card = section(body, '効果');
  toggleField(card, '影', '建物や車の影を描画', 'shadows');
  toggleField(card, 'ブルーム(光のにじみ)', 'ネオンやライトの発光', 'bloom');
  segField(card, '描画距離', '遠くの街並み', [
    { value: 0.7, label: '近い' },
    { value: 1, label: '標準' },
    { value: 1.3, label: '遠い' },
  ], 'viewDistance');
  card = section(body, 'パフォーマンス');
  segField(card, 'フレームレート上限', 'バッテリー節約なら30', [
    { value: 30, label: '30 FPS' },
    { value: 60, label: '60 FPS' },
  ], 'fpsCap');
  coreToggle(card, 'FPSを表示', '画面の隅に動作状況を表示', 'showFps', false);
}

function renderAudio(body) {
  const card = section(body, '音量');
  const vol = (label, key, def) => {
    const f = el('div', { class: 'mg-set-field' });
    const h = slider({
      label,
      min: 0,
      max: 1,
      step: 0.05,
      value: G.settings ? G.settings.get(key, def) : def,
      format: pct,
      onInput: (v) => set(key, v),
      onChange: (v) => {
        set(key, v);
        if (G.audio && G.audio.play) G.audio.play(key === 'volumeMusic' ? 'ui_notify' : 'ui_tap', { volume: 0.8 });
      },
    });
    h.node.dataset.key = key;
    f.appendChild(h.node);
    card.appendChild(f);
  };
  vol('全体', 'volumeMaster', 0.8);
  vol('音楽・ラジオ', 'volumeMusic', 0.6);
  vol('効果音', 'volumeSfx', 0.9);
  vol('環境音', 'volumeAmbient', 0.7);
  body.appendChild(el('div', { class: 'mg-set-note', text: 'ラジオ局は車の中でラジオボタンを長押しして選べます。' }));
}

function renderControls(body) {
  let card = section(body, 'カメラ');
  sliderField(card, { label: '視点の感度', key: 'lookSensitivity', min: 0.3, max: 2.5, step: 0.1, format: (v) => v.toFixed(1) + '×', live: true });
  coreToggle(card, '上下を反転', '上にドラッグで下を向く', 'invertY', false);
  if (G.input && !G.input.isTouch) coreToggle(card, 'マウスをロック', 'クリックで視点操作をキャプチャ', 'pointerLock', true);
  card = section(body, 'タッチ操作');
  toggleField(card, '左利きモード', 'ボタンとスティックを左右反転', 'leftHanded');
  sliderField(card, { label: 'ボタンの大きさ', key: 'touchButtonScale', min: 0.75, max: 1.35, step: 0.05, format: pct });
  sliderField(card, { label: 'ボタンの不透明度', key: 'touchOpacity', min: 0.3, max: 1, step: 0.05, format: pct, live: true });
  segField(card, '車のハンドル操作', '', [
    { value: 'joystick', label: 'スティック' },
    { value: 'buttons', label: '左右ボタン' },
  ], 'steeringMode');
  coreToggle(card, '振動', 'ボタンや衝撃で端末を振動', 'haptics', true);
  card = section(body, '戦闘');
  segField(card, 'エイムアシスト', '照準の吸い付き', [
    { value: 0, label: 'オフ' },
    { value: 0.33, label: '弱' },
    { value: 0.66, label: '標準' },
    { value: 1, label: '強' },
  ], 'autoAim');
}

function renderGame(body) {
  let card = section(body, '表示');
  sliderField(card, { label: 'HUDの大きさ', key: 'hudScale', min: 0.8, max: 1.2, step: 0.05, format: pct });
  toggleField(card, '24時間表示', 'オフで午前・午後表示', 'clock24');
  toggleField(card, '吹き出し', '住民のセリフを頭上に表示', 'speechBubbles');
  card = section(body, '演出');
  sliderField(card, { label: '画面の揺れ', key: 'cameraShake', min: 0, max: 1, step: 0.1, format: pct });
  card = section(body, '時間');
  segField(card, '時間の進み方', 'ゲーム内の1日の長さ', [
    { value: 720, label: '12分' },
    { value: 1440, label: '24分' },
    { value: 2880, label: '48分' },
    { value: 5760, label: '96分' },
  ], 'dayLength');
}

function lastSavedText() {
  const s = G.save;
  if (!s) return '';
  if (s.available === false) return 'この環境ではセーブできません';
  const t = s.lastSaved;
  if (!t) return s.hasSave && s.hasSave() ? 'セーブデータあり' : 'まだセーブしていません';
  const sec = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (sec < 60) return 'さっきセーブしました';
  if (sec < 3600) return Math.floor(sec / 60) + '分前にセーブ';
  return Math.floor(sec / 3600) + '時間前にセーブ';
}

function renderData(body) {
  let card = section(body, 'セーブ');
  const act = (title, sub, label, variant, ic, fn) => {
    const r = el('div', { class: 'mg-set-act' });
    const tx = el('div', { class: 'tx', html: '<b>' + esc(title) + '</b><span>' + esc(sub) + '</span>' });
    r.appendChild(tx);
    const b = button(label, { variant, icon: ic, size: 'sm' });
    r.appendChild(b);
    card.appendChild(r);
    onTap(b, () => fn(tx.lastChild, b));
    return b;
  };
  const inGame = !(G.menus && (G.menus.titleShown || G.menus.loading));
  const saveBtn = act('今すぐセーブ', lastSavedText(), 'セーブ', 'cyan', 'save', (subNode) => {
    const ok = G.menus && G.menus.saveNow ? G.menus.saveNow() : !!(G.save && G.save.now && G.save.now());
    subNode.textContent = ok ? 'セーブしました' : 'セーブできませんでした';
  });
  if (!inGame || (G.save && G.save.available === false)) saveBtn.classList.add('disabled');
  card.appendChild(el('div', { class: 'mg-set-note', text: 'オートセーブ: 1分ごと・アプリを閉じたとき' }));
  card = section(body, 'リセット');
  act('セーブデータを削除', '進行状況・お金・所持品が消えます', '削除', 'danger', 'trash', async (subNode) => {
    const ok = await ui.confirm({ title: 'セーブデータを削除', text: 'すべての進行状況を削除します。\nこの操作は取り消せません。', ok: '削除する', cancel: 'やめる', danger: true, icon: 'trash' });
    if (!ok) return;
    if (G.save && G.save.reset) G.save.reset();
    subNode.textContent = '削除しました';
    if (G.menus && G.menus.afterSaveReset) G.menus.afterSaveReset();
  });
  act('設定を初期化', 'グラフィック・音量・操作を元に戻す', '初期化', 'glass', 'rotate_left', async () => {
    const ok = await ui.confirm({ title: '設定を初期化', text: 'すべての設定を初期値に戻しますか?', ok: '初期化', cancel: 'やめる', icon: 'gear' });
    if (!ok) return;
    if (G.settings && G.settings.reset) G.settings.reset();
    for (const k in UI_SETTING_DEFAULTS) if (G.settings) G.settings.set(k, UI_SETTING_DEFAULTS[k]);
    applyQuality('auto');
    ui.notify('設定を初期化しました', { type: 'good', icon: 'check' });
  });
  body.appendChild(el('div', { class: 'mg-set-ver', text: 'MUGEN CITY  v' + (G.version || '1.0') }));
}

const RENDER = { graphics: renderGraphics, audio: renderAudio, controls: renderControls, game: renderGame, data: renderData };

/**
 * buildSettings(container, {tab}) → {node, select(tabId)}. Tabbed settings UI (tabs + scrolling
 * body); `container` should be a flex column with a bounded height.
 */
export function buildSettings(container, opts) {
  const o = opts || {};
  const root = el('div', { class: 'mg-set' });
  const body = el('div', { class: 'mg-scroll mg-set-body' });
  let first = Math.max(0, TABS.findIndex((t) => t.id === o.tab));
  if (first < 0) first = 0;
  const t = tabsOf(TABS, {
    active: first,
    onChange: (tab) => {
      body.textContent = '';
      body.scrollTop = 0;
      try {
        RENDER[tab.id](body);
      } catch (err) {
        reportError(err, 'menus', 'settings.' + tab.id);
      }
      handle.tab = tab.id;
    },
  });
  root.appendChild(t.node);
  root.appendChild(body);
  container.appendChild(root);
  const handle = {
    node: root,
    tab: TABS[first].id,
    select(id) {
      const i = TABS.findIndex((x) => x.id === id);
      if (i >= 0) t.select(i);
      return i >= 0;
    },
  };
  t.select(first);
  return handle;
}

export function registerSettingsPanel() {
  ui.registerPanel('settings', {
    className: 'mg-settings-panel',
    open(body, data) {
      const head = el('div', { class: 'mg-sheet-head' });
      head.appendChild(el('div', { class: 'mg-sheet-ic', html: icon('gear', 20) }));
      const t = el('div', { class: 'mg-sheet-titles' });
      t.appendChild(el('div', { class: 'mg-title', text: '設定' }));
      head.appendChild(t);
      const close = el('button', { class: 'mg-icon-btn', html: icon('close', 22), attrs: { type: 'button', 'aria-label': '閉じる' } });
      onTap(close, () => ui.panelOpen === 'settings' && ui.closePanel());
      head.appendChild(close);
      body.appendChild(head);
      const h = buildSettings(body, { tab: data && data.tab });
      ui.activeSettings = h;
    },
    close() {
      ui.activeSettings = null;
    },
  });
}

export { TABS as SETTINGS_TABS };
