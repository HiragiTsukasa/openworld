// MUGEN CITY — title / loading / pause / settings / credits (G.menus, ARCHITECTURE §18).
//
//   G.menus.showTitle() / hideTitle() / titleShown      title over the live world (cinematic camera)
//   G.menus.startNewGame({confirm}) / continueGame()     → Promise<boolean>; both run the loading step
//   G.menus.loading                                       true during title → loading → game
//   G.menus.openPause() / closePause() / pauseShown      pause: 再開 / マップ / 設定 / セーブ / タイトルへ
//   G.menus.openSettings(tab?)                            panel 'settings' (tabs graphics audio controls game data)
//   G.menus.openCredits()                                 panel 'credits'
//   G.menus.saveNow() → bool                              G.save.now() + feedback
//   G.menus.addPauseRow({id, icon, label, sub, order, when, closePause, cls, action}) → remove()
//                                                         extra pause-menu rows (photo mode …); cls 'danger'
//   G.menus.pressStart()                                  title: reveal the menu buttons + unlock audio
//
// Also installs G.ui.preview3D, G.ui.result, the 'wardrobe' / 'result' / 'credits' panels and
// ticks them (see preview3d.js, screens.js, settingsui.js).
//
// Events: `game:new {}` (emitted before a fresh game starts — systems reset their state to the
// new-game defaults; the save is already erased), `title:closed {newGame}`, `title:shown {}`.
// The title is skipped in test mode (`?test=1`); tests call `G.menus.showTitle()` themselves.
//
// Title → loading → game: `startNewGame` / `continueGame` put a loading screen over the title,
// stream the world around the start position (`G.chunks.preload` + time-sliced `G.jobs.flush`),
// emit `game:new` for a fresh game, wait until the chunks under the player are generated with
// their colliders (`G.chunks.readyAround`) and only then close the title and hand control over.

import { G, registerSystem, reportError } from '../core/game.js';
import { ui, el, icon, esc, onTap, injectCSS, button } from './theme.js';
import { emblemSVG, skylineSVG } from './art.js';
import { initPreview, tickPreview } from './preview3d.js';
import { initScreens, tickScreens } from './screens.js';
import { initSettings, startSettings, tickSettings, registerSettingsPanel } from './settingsui.js';

const CSS = `
/* ---------------- title ---------------- */
.mg-ts{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;pointer-events:auto;overflow:hidden;
  padding:calc(var(--sat,0px) + 11vh) 22px calc(var(--sab,0px) + 18px);touch-action:none}
.mg-ts::before{content:"";position:absolute;inset:0;pointer-events:none;
  background:linear-gradient(180deg,rgba(4,5,14,.86) 0%,rgba(4,5,14,.35) 30%,rgba(4,5,14,0) 46%,rgba(4,5,14,.18) 60%,rgba(4,5,14,.88) 88%,rgba(4,5,14,.96) 100%),
  radial-gradient(90% 40% at 50% 26%,rgba(255,61,113,.14),transparent 70%)}
.mg-ts::after{content:"";position:absolute;inset:0;pointer-events:none;opacity:.18;
  background:repeating-linear-gradient(0deg,rgba(255,255,255,.05) 0 1px,transparent 1px 3px)}
.mg-ts>*{position:relative}
.mg-ts-logo{display:flex;flex-direction:column;align-items:center;text-align:center}
.mg-emblem{display:block;overflow:visible;filter:drop-shadow(0 0 10px rgba(45,226,230,.55)) drop-shadow(0 0 18px rgba(255,61,113,.35))}
.mg-emblem .main{stroke-dasharray:100 0}
.mg-emblem.draw .main{stroke-dasharray:100 100;animation:mg-em-draw 1.5s .15s cubic-bezier(.6,0,.3,1) both}
.mg-emblem.draw .glow{animation:mg-fade-in .8s 1.2s both}
.mg-emblem.loader .run{stroke-dasharray:9 91;animation:mg-em-run 1.6s linear infinite;filter:drop-shadow(0 0 6px #fff)}
@keyframes mg-em-draw{from{stroke-dashoffset:100}to{stroke-dashoffset:0}}
@keyframes mg-em-run{from{stroke-dashoffset:100}to{stroke-dashoffset:0}}
.mg-ts-w1{margin-top:6px;font:italic 900 clamp(54px,17.5vw,92px)/.92 var(--mg-num);letter-spacing:.02em;padding:0 .08em;
  background:linear-gradient(180deg,#ffffff 0%,#e8fbff 38%,#7ef3f5 62%,#2DE2E6 100%);-webkit-background-clip:text;background-clip:text;color:transparent;
  filter:drop-shadow(0 0 1px rgba(255,255,255,.4)) drop-shadow(0 3px 0 #c0204f) drop-shadow(0 6px 0 rgba(90,10,40,.9)) drop-shadow(0 0 26px rgba(255,61,113,.45));
  animation:mg-ts-in .7s .9s cubic-bezier(.2,1.2,.4,1) both}
.mg-ts-w2{display:flex;align-items:center;gap:14px;margin-top:12px;font:800 clamp(17px,5.2vw,24px)/1 var(--mg-num);letter-spacing:.78em;text-indent:.78em;
  color:#fff;text-shadow:0 0 14px rgba(45,226,230,.8);animation:mg-ts-spread .9s 1.25s cubic-bezier(.2,.9,.3,1) both}
.mg-ts-w2 i{display:block;width:34px;height:2px;background:linear-gradient(90deg,transparent,#2DE2E6)}
.mg-ts-w2 i:last-child{background:linear-gradient(90deg,#FF3D71,transparent)}
.mg-ts-jp{margin-top:16px;padding:7px 16px 7px 20px;border-radius:999px;font:900 15px/1 var(--mg-font);letter-spacing:.5em;color:#fff;
  background:linear-gradient(90deg,rgba(255,61,113,.9),rgba(255,61,113,.6));box-shadow:0 6px 22px rgba(255,61,113,.45),inset 0 1px 0 rgba(255,255,255,.4);
  animation:mg-ts-up .6s 1.55s both}
.mg-ts-tag{margin-top:14px;font-size:13px;color:rgba(255,255,255,.78);letter-spacing:.2em;text-indent:.2em;text-shadow:0 1px 3px #000;animation:mg-ts-up .6s 1.75s both}
.mg-ts-sp{flex:1;min-height:16px}
.mg-ts-menu{width:min(330px,88%);display:flex;flex-direction:column;gap:11px}
.mg-ts-menu>*{animation:mg-ts-fade .45s both;animation-delay:calc(var(--d,0s) + var(--i,0) * 70ms)}
/* coming straight from the boot splash (same logo, same place): no logo intro, only the menu fades in */
.mg-ts.still .mg-ts-logo,.mg-ts.still .mg-ts-logo *{animation:none!important}
.mg-ts-menu .mg-btn{min-height:56px;font-size:17px;letter-spacing:.22em;text-indent:.22em;border-radius:16px;justify-content:flex-start;padding:0 18px}
.mg-ts-menu .mg-btn .lb{flex:1;text-align:center;margin-right:20px}
.mg-ts-menu .mg-btn.glass{background:rgba(12,15,28,.62)}
.mg-ts-save{display:flex;align-items:center;gap:10px;padding:10px 14px;border-radius:14px;background:rgba(10,12,24,.66);border:1px solid rgba(45,226,230,.28);
  font-size:12.5px;color:#cfe9ee;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
.mg-ts-save .k{color:var(--mg-cyan);font-weight:800;letter-spacing:.1em}
.mg-ts-save .m{margin-left:auto;color:var(--mg-money);font:800 13px var(--mg-num)}
.mg-ts-save{flex-wrap:wrap;row-gap:6px}
.mg-ts-save .mg-sbx-badge{flex-basis:auto}
.mg-ts-foot{margin-top:16px;display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 10px;width:min(330px,88%);font-size:10px;color:rgba(255,255,255,.45);letter-spacing:.06em}
@media (max-height:720px){
  .mg-ts{padding-top:calc(var(--sat,0px) + 5vh)}
  .mg-ts .mg-emblem{width:84px;height:42px}
  .mg-ts-w1{font-size:clamp(46px,14vw,70px)}
  .mg-ts-w2{margin-top:8px}
  .mg-ts-jp{margin-top:10px;padding:5px 14px 5px 18px;font-size:13px}
  .mg-ts-tag{margin-top:9px;font-size:12px}
  .mg-ts-menu{gap:8px}
  .mg-ts-menu .mg-btn{min-height:50px;font-size:16px}
  .mg-ts-foot{margin-top:10px}
}
@keyframes mg-ts-in{from{transform:translateY(18px) scale(1.12);opacity:0;filter:blur(6px)}to{transform:none;opacity:1}}
@keyframes mg-ts-spread{from{letter-spacing:0;opacity:0}to{opacity:1}}
@keyframes mg-ts-up{from{transform:translateY(16px);opacity:0}to{transform:none;opacity:1}}
/* the menu only fades (no slide): its buttons never move under the finger */
@keyframes mg-ts-fade{from{opacity:0}to{opacity:1}}
.mg-ts.out{animation:mg-ts-out .5s both;pointer-events:none}
@keyframes mg-ts-out{to{opacity:0;transform:scale(1.04)}}
/* ---------------- loading ---------------- */
.mg-ld{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:auto;overflow:hidden;
  background:radial-gradient(120% 60% at 50% 38%,#1b1f45 0%,#0c0e22 45%,#05060e 100%);animation:mg-fade-in .3s both;transition:opacity .45s}
.mg-ld.out{opacity:0;pointer-events:none}
.mg-ld::before{content:"";position:absolute;inset:-50%;background:conic-gradient(from 0deg,transparent,rgba(45,226,230,.07),transparent 30%,rgba(255,61,113,.07),transparent 60%);
  animation:mg-ld-spin 14s linear infinite}
@keyframes mg-ld-spin{to{transform:rotate(360deg)}}
.mg-ld>*{position:relative}
.mg-ld .sky{position:absolute;left:0;right:0;bottom:0;height:34%;opacity:.95}
.mg-ld .sky::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(5,6,14,0),rgba(5,6,14,.2) 60%,#05060e)}
.mg-ld .nm{margin-top:10px;font:italic 900 34px/1 var(--mg-num);letter-spacing:.06em;background:linear-gradient(180deg,#fff,#7ef3f5);
  -webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 2px 0 #c0204f)}
.mg-ld .jp{margin-top:8px;font:800 12px/1 var(--mg-font);letter-spacing:.6em;text-indent:.6em;color:rgba(255,255,255,.7)}
.mg-ld .bar{margin-top:34px;width:min(260px,66%);height:6px;border-radius:3px;background:rgba(255,255,255,.1);overflow:hidden;
  box-shadow:inset 0 1px 2px rgba(0,0,0,.5)}
.mg-ld .bar i{display:block;height:100%;border-radius:3px;background:linear-gradient(90deg,#2DE2E6,#fff 60%,#FF3D71);transform-origin:0 50%;
  transform:scaleX(0);transition:transform .2s;box-shadow:0 0 12px rgba(45,226,230,.7)}
.mg-ld .row{margin-top:10px;width:min(260px,66%);display:flex;justify-content:space-between;font-size:12px;color:var(--mg-dim);letter-spacing:.08em}
.mg-ld .row b{font:800 13px var(--mg-num);color:#fff;font-variant-numeric:tabular-nums}
.mg-ld .tip{position:absolute;left:18px;right:18px;bottom:calc(var(--sab,0px) + 22px);margin:0 auto;max-width:420px;display:flex;gap:12px;align-items:flex-start;
  padding:13px 14px;border-radius:16px;background:rgba(10,12,26,.78);border:1px solid rgba(255,255,255,.1);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);
  transition:opacity .35s,transform .35s}
.mg-ld .tip.swap{opacity:0;transform:translateY(6px)}
.mg-ld .tip .k{flex:none;font:900 10.5px/1 var(--mg-font);letter-spacing:.2em;padding:5px 7px;border-radius:7px;background:rgba(45,226,230,.16);color:var(--mg-cyan);margin-top:1px}
.mg-ld .tip .t{font-size:13px;line-height:1.65;color:#dfe4f0}
/* ---------------- pause ---------------- */
.mg-ps{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;pointer-events:auto;overflow-y:auto;overscroll-behavior:contain;
  padding:calc(var(--sat,0px) + 7vh) 20px calc(var(--sab,0px) + 20px);
  background:linear-gradient(180deg,rgba(5,7,18,.78),rgba(5,7,18,.6) 40%,rgba(5,7,18,.86)),radial-gradient(80% 50% at 0% 0%,rgba(45,226,230,.12),transparent 70%);
  backdrop-filter:blur(7px) saturate(120%);-webkit-backdrop-filter:blur(7px) saturate(120%);animation:mg-fade-in .18s both}
.mg-ps-in{width:min(380px,100%);display:flex;flex-direction:column}
.mg-ps .k{font:900 12px/1 var(--mg-num);letter-spacing:.5em;color:var(--mg-cyan);text-shadow:0 0 10px rgba(45,226,230,.6)}
.mg-ps .t{margin-top:8px;font:900 34px/1.1 var(--mg-font);letter-spacing:.12em;text-shadow:0 4px 18px rgba(0,0,0,.6)}
.mg-ps .info{display:flex;flex-wrap:wrap;gap:7px;margin:16px 0 20px}
.mg-ps .info .mg-chip{height:32px;background:rgba(255,255,255,.07)}
.mg-ps .info .money{color:var(--mg-money);font-family:var(--mg-num)}
.mg-ps-menu{display:flex;flex-direction:column;gap:9px}
.mg-ps-it{display:flex;align-items:center;gap:14px;min-height:62px;padding:8px 14px 8px 10px;border-radius:17px;pointer-events:auto;cursor:pointer;
  background:linear-gradient(180deg,rgba(28,33,54,.78),rgba(14,17,30,.78));border:1px solid rgba(255,255,255,.1);touch-action:manipulation;
  box-shadow:0 8px 20px rgba(0,0,0,.28),inset 0 1px 0 rgba(255,255,255,.06);transition:transform .09s,border-color .15s;animation:mg-slide-up .28s both;
  animation-delay:calc(var(--i) * 45ms)}
.mg-ps-it:active{transform:scale(.98);border-color:var(--mg-cyan)}
.mg-ps-it .ic{width:44px;height:44px;border-radius:14px;flex:none;display:flex;align-items:center;justify-content:center;color:var(--mg-cyan);
  background:rgba(45,226,230,.12);border:1px solid rgba(45,226,230,.28)}
.mg-ps-it.primary{background:linear-gradient(180deg,#ff5a86,#e72a5e);border-color:rgba(255,255,255,.2);box-shadow:0 10px 26px rgba(255,61,113,.35),inset 0 1px 0 rgba(255,255,255,.3)}
.mg-ps-it.primary .ic{background:rgba(255,255,255,.2);border-color:rgba(255,255,255,.3);color:#fff}
.mg-ps-it .tx{flex:1;min-width:0}
.mg-ps-it .tx b{display:block;font-size:17px;letter-spacing:.08em}
.mg-ps-it .tx span{display:block;font-size:12px;color:var(--mg-dim);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mg-ps-it.primary .tx span{color:rgba(255,255,255,.8)}
.mg-ps-it .ch{color:var(--mg-dim)}
.mg-ps-it.done .ic{color:var(--mg-good);border-color:rgba(61,220,151,.4);background:rgba(61,220,151,.12)}
.mg-ps-it.danger .ic{color:var(--mg-coral,#FF3D71);background:rgba(255,61,113,.13);border-color:rgba(255,61,113,.45)}
.mg-ps-it.danger{border-color:rgba(255,61,113,.3);background:linear-gradient(180deg,rgba(52,24,40,.8),rgba(24,13,24,.8))}
.mg-ps-it.danger .tx b{color:#ffd0dc}
.mg-ps-it.danger:active{border-color:var(--mg-coral,#FF3D71)}
.mg-ps-keys{margin-top:16px;text-align:center;font-size:11.5px;color:rgba(255,255,255,.42)}
/* short phones (360x640 and the like): 7 rows fit without scrolling, targets stay >= 48 px */
@media (max-height:700px){
  .mg-ps{padding-top:calc(var(--sat,0px) + 6vh)}
  .mg-ps .t{margin-top:6px;font-size:27px}
  .mg-ps .info{margin:10px 0 12px;gap:6px}
  .mg-ps .info .mg-chip{height:28px}
  .mg-ps-menu{gap:6px}
  .mg-ps-it{min-height:52px;padding:5px 12px 5px 8px;border-radius:15px;gap:12px}
  .mg-ps-it .ic{width:38px;height:38px;border-radius:12px}
  .mg-ps-it .tx b{font-size:16px}
  .mg-ps-it .tx span{font-size:11.5px;margin-top:1px}
}
.mg-touch .mg-ps-keys{display:none}
/* ---------------- credits ---------------- */
.mg-credits{text-align:center}
.mg-credits .mg-emblem{margin:4px auto 6px}
.mg-credits .nm{font:italic 900 28px/1 var(--mg-num);letter-spacing:.04em}
.mg-credits .jp{margin-top:6px;font-size:12px;letter-spacing:.5em;text-indent:.5em;color:var(--mg-dim)}
.mg-credits .ls{margin:16px 0 18px;display:flex;flex-direction:column;gap:10px;text-align:left}
.mg-credits .ls div{padding:10px 12px;border-radius:12px;background:rgba(255,255,255,.045);font-size:13px;line-height:1.6;color:#d9deea}
.mg-credits .ls b{display:block;font-size:11px;letter-spacing:.2em;color:var(--mg-cyan);margin-bottom:2px}
`;

let titleNode = null;
let titleMenu = null;
let titleAt = 0; // performance.now() when the title was shown (menu waits for the logo intro)
let loadNode = null;
let loadBar = null;
let loadPct = null;
let loadText = null;
let loadTimer = null;
let pauseNode = null;
/** extra pause rows registered by other systems: {id, icon, label, sub, order, when, closePause, action} */
const pauseRows = [];
// built-in rows keep these orders; extra rows default to 25 (after マップ)
const PAUSE_ORDER = { resume: 10, map: 20, settings: 30, save: 40, title: 50 };

/** 「サンドボックス使用」 mark for a save that used sandbox tools (G.sandbox.used) */
export const SANDBOX_BADGE_CSS = `.mg-sbx-badge{display:inline-flex;align-items:center;gap:4px;padding:2px 9px 2px 6px;border-radius:999px;white-space:nowrap;
  font:800 10.5px/1.5 var(--mg-font);letter-spacing:.04em;color:#ffb8c9;background:rgba(255,61,113,.14);border:1px solid rgba(255,61,113,.5)}
.mg-sbx-badge .mg-icon{color:#FF3D71}`;
export function sandboxBadgeHTML() {
  return '<span class="mg-sbx-badge" data-badge="sandbox">' + icon('bolt', 12) + 'サンドボックス使用</span>';
}
let titleRestore = null;
let pauseRestore = null;
let prevCamMode = 'follow';

/** yields to the browser so the loading card repaints (never rAF: hidden tabs, tests) */
function nextTask(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms || 0));
}

function unlockAudio() {
  const a = G.audio;
  if (!a) return;
  try {
    if (a.unlock) a.unlock();
  } catch (err) {
    reportError(err, 'menus', 'audio.unlock');
  }
}

function hasSave() {
  try {
    return !!(G.save && G.save.hasSave && G.save.hasSave());
  } catch (_) {
    return false;
  }
}

function clockText(h) {
  const hh = Math.floor(h) % 24;
  const mm = Math.floor((h - Math.floor(h)) * 60);
  return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
}

function districtName() {
  const p = G.player;
  const w = G.world;
  if (!p || !p.pos || !w || !w.districtAt) return '';
  try {
    const d = w.districtAt(p.pos.x, p.pos.z);
    return (d && d.name) || '';
  } catch (_) {
    return '';
  }
}

const yen = (n) => '¥' + Math.round(Number(n) || 0).toLocaleString('ja-JP');

export const menus = registerSystem({
  name: 'menus',
  order: 29,
  runWhenPaused: true,

  /** true while the title screen is up */
  titleShown: false,
  /** true while the title's buttons are shown (after the first touch) */
  titleMenuShown: false,
  /** true while the pause screen is up */
  pauseShown: false,
  /** true during the loading step between the title and the game */
  loading: false,
  /** number of loading steps shown so far (tests) */
  loadCount: 0,

  /** showTitle() — title screen over a slow cinematic camera; gameplay input is suspended. */
  showTitle() {
    if (this.titleShown) return;
    this.titleShown = true;
    if (this.pauseShown) this._showPause(false);
    if (ui.panelOpen) ui.closePanel();
    if (G.time.paused) G.setPaused(false);
    if (ui.dismissHint) ui.dismissHint();
    // first title right after the boot splash: the splash shows this same logo in the same place
    // (src/index.html #boot), so the logo stays still and only the menu fades in
    const bootEl = typeof document !== 'undefined' ? document.getElementById('boot') : null;
    const fromBoot = !!bootEl && bootEl.style.display !== 'none' && !bootEl.classList.contains('done');
    const node = (titleNode = el('div', { class: 'mg-ts' + (fromBoot ? ' still' : ''), attrs: { role: 'dialog', 'aria-label': 'タイトル' } }));
    const logo = el('div', { class: 'mg-ts-logo' });
    logo.innerHTML =
      emblemSVG({ size: 112, stroke: 8, draw: !fromBoot }) +
      '<div class="mg-ts-w1">MUGEN</div><div class="mg-ts-w2"><i></i>CITY<i></i></div><div class="mg-ts-jp">ムゲンシティ</div>' +
      '<div class="mg-ts-tag">無限島で、なんでもできる。</div>';
    node.appendChild(logo);
    node.appendChild(el('div', { class: 'mg-ts-sp' }));
    titleMenu = el('div', { class: 'mg-ts-menu mg-hidden' });
    node.appendChild(titleMenu);
    const foot = el('div', { class: 'mg-ts-foot', html: '<span>v' + esc(G.version || '1.0') + '</span><span>オリジナル作品・登場する名称はすべて架空です</span>' });
    node.appendChild(foot);
    // first touch anywhere on the title unlocks audio (browsers need a gesture)
    node.addEventListener('pointerdown', unlockAudio);
    ui.layer('title', 35).appendChild(node);
    this.titleMenuShown = false;
    // menu delay (see _fillTitleMenu): 1.9 s after the logo intro, 0.5 s after the splash
    titleAt = performance.now() - (fromBoot ? 1400 : 0);
    // the buttons fade in right away (staggered intro after the logo draws)
    this.pressStart(true);
    titleRestore = G.input.pushContext('menu');
    if (G.hud) G.hud.setVisible(false);
    if (G.player && G.player.setControlEnabled) G.player.setControlEnabled(false);
    if (G.cameraRig && G.cameraRig.setMode) {
      prevCamMode = G.cameraRig.mode;
      try {
        G.cameraRig.setMode('cinematic');
      } catch (err) {
        reportError(err, 'menus', 'cinematic');
      }
    }
    G.events.emit('title:shown', {});
  },

  /** pressStart() — first touch on the title: unlocks audio and reveals the menu buttons. */
  pressStart(silent) {
    if (!this.titleShown || this.titleMenuShown) return;
    this.titleMenuShown = true;
    unlockAudio();
    if (!silent && G.audio) G.audio.play('ui_open', { volume: 0.7 });
    this._fillTitleMenu();
  },

  _fillTitleMenu() {
    const m = titleMenu;
    if (!m) return;
    m.textContent = '';
    m.classList.remove('mg-hidden');
    m.style.setProperty('--d', Math.max(0, 1.9 - (performance.now() - titleAt) / 1000).toFixed(2) + 's');
    const has = hasSave();
    let i = 0;
    const add = (node) => {
      node.style.setProperty('--i', String(i++));
      m.appendChild(node);
      return node;
    };
    if (has) {
      const card = el('div', { class: 'mg-ts-save' });
      card.innerHTML = icon('save', 16) + '<span class="k">前回のつづき</span><span>' + esc(G.time.day + '日目 ' + clockText(G.time.hour)) + '</span>' +
        (G.economy && Number.isFinite(G.economy.money) ? '<span class="m">' + esc(yen(G.economy.money)) + '</span>' : '') +
        (G.sandbox && G.sandbox.used ? sandboxBadgeHTML() : '');
      add(card);
      add(button('つづきから', { icon: 'play', variant: 'primary', size: 'lg', onTap: () => this.continueGame() })).dataset.act = 'continue';
      add(button('はじめから', { icon: 'plus', variant: 'glass', size: 'lg', onTap: () => this.startNewGame({ confirm: true }) })).dataset.act = 'new';
    } else {
      add(button('はじめる', { icon: 'play', variant: 'primary', size: 'lg', onTap: () => this.startNewGame({ confirm: true }) })).dataset.act = 'new';
    }
    add(button('設定', { icon: 'gear', variant: 'glass', size: 'lg', onTap: () => this.openSettings() })).dataset.act = 'settings';
    add(button('クレジット', { icon: 'info', variant: 'glass', size: 'lg', onTap: () => this.openCredits() })).dataset.act = 'credits';
  },

  /** hideTitle() — removes the title screen and gives control back to the player. */
  hideTitle() {
    if (!this.titleShown) return;
    this.titleShown = false;
    this.titleMenuShown = false;
    if (titleNode) {
      const n = titleNode;
      if (G.flags.test) n.remove();
      else {
        n.classList.add('out');
        setTimeout(() => n.remove(), 520);
      }
    }
    titleNode = titleMenu = null;
    if (ui.panelOpen) ui.closePanel();
    if (titleRestore) titleRestore();
    titleRestore = null;
    if (G.hud) G.hud.setVisible(true);
    const p = G.player;
    if (p && p.setControlEnabled) p.setControlEnabled(true);
    if (G.cameraRig && G.cameraRig.setMode) {
      try {
        G.cameraRig.setMode(p && p.vehicle ? 'vehicle' : prevCamMode === 'cinematic' ? 'follow' : prevCamMode);
        if (G.cameraRig.snap) G.cameraRig.snap();
      } catch (err) {
        reportError(err, 'menus', 'camera');
      }
    }
  },

  /**
   * startNewGame({confirm}) — erases the save, shows the loading screen, streams the world around
   * the spawn point, emits `game:new`, then closes the title and gives control to the player.
   * With `confirm: true` and an existing save the player is asked first. → Promise<boolean>
   */
  async startNewGame(opts) {
    if (this.loading) return false;
    if (hasSave() && opts && opts.confirm) {
      const ok = await ui.confirm({
        title: 'はじめから',
        text: 'セーブデータを消して、最初から始めますか?\nこの操作は取り消せません。',
        ok: 'はじめる',
        cancel: 'やめる',
        danger: true,
        icon: 'warning',
      });
      if (!ok) return false;
    }
    if (this.loading) return false;
    return this._enterGame(true);
  },

  /** continueGame() — closes the title and continues with the loaded save (loading step only when the world is not streamed yet). → Promise<boolean> */
  continueGame() {
    if (this.loading) return Promise.resolve(false);
    unlockAudio();
    const p = G.player;
    const chunks = G.chunks;
    // the usual case: the world around the player is already streamed → no loading screen
    if (!p || !p.pos || !chunks || !chunks.readyAround || chunks.readyAround(p.pos.x, p.pos.z, (chunks.radii && chunks.radii.physics) || 160)) {
      this._finishEnter(false);
      return Promise.resolve(true);
    }
    return this._enterGame(false);
  },

  /** title → loading → game (see the file header) */
  async _enterGame(newGame) {
    this.loading = true;
    this.loadCount++;
    unlockAudio();
    const test = !!G.flags.test;
    try {
      this._showLoading(true);
      if (!test) await nextTask(320); // the screen is opaque before the world is touched
      const p = G.player;
      const sp = newGame && G.world && G.world.spawnPoint && Number.isFinite(G.world.spawnPoint.x) ? G.world.spawnPoint : p && p.pos;
      this._setLoadProgress(0.03, '街を読み込み中');
      if (sp) await this._stream(sp.x, sp.z, 0.03, 0.8);
      if (newGame) {
        if (G.save && G.save.reset) G.save.reset();
        G.newGame = true;
        this._setLoadProgress(0.82, 'ニューゲームを準備中');
        G.events.emit('game:new', {});
      }
      // the ground under the player (meshes + colliders) must exist before control is given
      this._setLoadProgress(0.85, '足もとを確認中');
      if (p && p.pos) await this._stream(p.pos.x, p.pos.z, 0.85, 1);
      this._setLoadProgress(1, '準備完了');
      if (!test) await nextTask(260);
    } catch (err) {
      reportError(err, 'menus', 'enterGame');
    }
    this._showLoading(false);
    this.loading = false;
    this._finishEnter(newGame);
    return true;
  },

  _finishEnter(newGame) {
    this.hideTitle();
    G.events.emit('title:closed', { newGame });
    if (newGame) ui.banner('ムゲンシティ', 'ようこそ、無限島へ', { style: 'area', duration: 3.5 });
  },

  /** streams the world around (x, z) in time slices; resolves when it is ready (or after 20 s) */
  async _stream(x, z, from, to) {
    const chunks = G.chunks;
    const jobs = G.jobs;
    if (!chunks || !chunks.preload || !jobs) return;
    const near = (chunks.radii && chunks.radii.physics) || 160;
    const t0 = performance.now();
    let left = chunks.preload(x, z);
    const initial = Math.max(1, left);
    while (left > 0 && performance.now() - t0 < 20000) {
      jobs.flush(G.flags.test ? 200 : 28);
      left = chunks.preload(x, z);
      this._setLoadProgress(from + (to - from) * (1 - left / initial));
      await nextTask();
    }
    // slow device and the far rings are still streaming: the near ring is what matters
    for (let guard = 0; guard < 400 && chunks.readyAround && !chunks.readyAround(x, z, near); guard++) {
      jobs.flush(40);
      chunks.preload(x, z);
      await nextTask();
    }
  },

  _setLoadProgress(f, text) {
    const v = Math.max(0, Math.min(1, f));
    if (loadBar) loadBar.style.transform = 'scaleX(' + v.toFixed(3) + ')';
    if (loadPct) loadPct.textContent = Math.round(v * 100) + '%';
    if (text !== undefined && loadText) loadText.textContent = text;
    this.loadProgress = v;
  },

  /** loading progress 0..1 of the current loading step */
  loadProgress: 0,

  _showLoading(show) {
    if (show) {
      if (loadNode) loadNode.remove();
      const node = (loadNode = el('div', { class: 'mg-ld mg-load-screen', attrs: { role: 'progressbar', 'aria-label': 'ロード中' } }));
      node.appendChild(el('div', { class: 'sky', html: skylineSVG({ seed: 11 + this.loadCount, height: 150, back: 'rgba(90,50,150,.5)', color: '#070815' }) }));
      node.insertAdjacentHTML('beforeend', emblemSVG({ size: 120, stroke: 8, loader: true }));
      node.appendChild(el('div', { class: 'nm', text: 'MUGEN CITY' }));
      node.appendChild(el('div', { class: 'jp', text: 'ムゲンシティ' }));
      const bar = el('div', { class: 'bar' });
      loadBar = el('i');
      bar.appendChild(loadBar);
      node.appendChild(bar);
      const row = el('div', { class: 'row' });
      loadText = el('span', { text: 'ロード中' });
      loadPct = el('b', { text: '0%' });
      row.appendChild(loadText);
      row.appendChild(loadPct);
      node.appendChild(row);
      const tips = ui.tips && ui.tips.length ? ui.tips : ['無限島へようこそ。'];
      // never Math.random here: tests seed it as the gameplay RNG, and the UI must not shift it
      let ti = (this.loadCount * 5 + (G.flags.test ? 0 : Math.floor(performance.now() / 7))) % tips.length;
      const tip = el('div', { class: 'tip', html: '<span class="k">TIPS</span><span class="t"></span>' });
      tip.lastChild.textContent = tips[ti];
      node.appendChild(tip);
      if (loadTimer) clearInterval(loadTimer);
      loadTimer = null;
      if (!G.flags.test) {
        loadTimer = setInterval(() => {
          tip.classList.add('swap');
          setTimeout(() => {
            ti = (ti + 1) % tips.length;
            tip.lastChild.textContent = tips[ti];
            tip.classList.remove('swap');
          }, 360);
        }, 5200);
      }
      ui.layer('loading', 37).appendChild(node);
      this._setLoadProgress(0, 'ロード中');
    } else if (loadNode) {
      const node = loadNode;
      loadNode = null;
      loadBar = loadPct = loadText = null;
      if (loadTimer) clearInterval(loadTimer);
      loadTimer = null;
      if (G.flags.test) node.remove();
      else {
        node.classList.add('out');
        setTimeout(() => node.remove(), 480);
      }
    }
  },

  /**
   * addPauseRow({id, icon, label, sub, order = 25, when, closePause = true, cls, action}) → remove()
   * Adds a row to the pause menu (built-in orders: 再開 10, マップ 20, 設定 30, セーブ 40,
   * タイトルへ 50). `sub` may be a function → string; `when()` → false hides the row for this
   * opening; with `closePause` (default) the pause menu closes before `action({node})` runs.
   * `cls`: extra row class — 'danger' (coral #FF3D71 icon / border, for abandon / destructive
   * rows). Re-registering an id replaces the row; the open pause menu is rebuilt.
   * @param {{id:string, icon?:string, label:string, sub?:string|Function, order?:number, when?:Function, closePause?:boolean, cls?:string, action:Function}} row
   * @returns {() => void}
   */
  addPauseRow(row) {
    if (!row || !row.id || typeof row.action !== 'function') return () => {};
    this.removePauseRow(row.id);
    const r = Object.assign({ icon: 'chevron_right', sub: '', order: 25, closePause: true }, row);
    pauseRows.push(r);
    this._rebuildPause();
    return () => {
      const i = pauseRows.indexOf(r);
      if (i < 0) return;
      pauseRows.splice(i, 1);
      this._rebuildPause();
    };
  },

  /** removePauseRow(id) — removes a row added with addPauseRow */
  removePauseRow(id) {
    for (let i = pauseRows.length - 1; i >= 0; i--) if (pauseRows[i].id === id) pauseRows.splice(i, 1);
    this._rebuildPause();
  },

  /** pauseRows → ids of the extra rows, in menu order */
  get pauseRows() {
    return pauseRows
      .slice()
      .sort((a, b) => a.order - b.order)
      .map((r) => r.id);
  },

  _rebuildPause() {
    if (!pauseNode) return;
    this._showPause(false, true);
    this._showPause(true, true);
  },

  /** openPause() — pauses the game and shows the pause screen. */
  openPause() {
    if (this.titleShown || this.loading) return;
    if (ui.panelOpen) ui.closePanel();
    if (!G.time.paused) G.setPaused(true);
    else this._showPause(true);
  },

  /** closePause() — resumes the game. */
  closePause() {
    if (ui.panelOpen) ui.closePanel();
    if (G.time.paused) G.setPaused(false);
    else this._showPause(false);
  },

  /** openSettings(tab?) → true when the settings panel opened ('graphics'|'audio'|'controls'|'game'|'data'). */
  openSettings(tab) {
    return ui.openPanel('settings', { tab });
  },

  /** openCredits() → true when the credits panel opened. */
  openCredits() {
    return ui.openPanel('credits');
  },

  /** saveNow() → true when the game was saved. */
  saveNow() {
    let ok = false;
    try {
      ok = !!(G.save && G.save.now && G.save.now());
    } catch (err) {
      reportError(err, 'menus', 'save');
    }
    if (G.audio) G.audio.play(ok ? 'ui_buy' : 'ui_error', { volume: 0.6 });
    return ok;
  },

  /** called by the settings data tab after the save was deleted: back to a clean title */
  afterSaveReset() {
    if (this.titleShown) {
      if (this.titleMenuShown) this._fillTitleMenu();
      return;
    }
    setTimeout(() => {
      if (ui.panelOpen) ui.closePanel();
      if (G.time.paused) this.closePause();
      this.showTitle();
    }, G.flags.test ? 0 : 250);
  },

  _showPause(show, rebuild) {
    if (show) {
      if (pauseNode || this.titleShown) return;
      this.pauseShown = true;
      if (!rebuild) unlockAudio();
      pauseNode = el('div', { class: 'mg-ps', attrs: { role: 'dialog', 'aria-label': '一時停止' } });
      const inner = el('div', { class: 'mg-ps-in' });
      inner.appendChild(el('div', { class: 'k', text: 'PAUSE' }));
      inner.appendChild(el('div', { class: 't', text: '一時停止' }));
      const info = el('div', { class: 'info' });
      info.appendChild(el('span', { class: 'mg-chip', html: icon('calendar', 15) + '<span>' + esc(G.time.day + '日目 ' + clockText(G.time.hour)) + '</span>' }));
      const dn = districtName();
      if (dn) info.appendChild(el('span', { class: 'mg-chip', html: icon('pin', 15) + '<span>' + esc(dn) + '</span>' }));
      if (G.economy && Number.isFinite(G.economy.money)) info.appendChild(el('span', { class: 'mg-chip money', html: icon('wallet', 15) + '<span>' + esc(yen(G.economy.money)) + '</span>' }));
      inner.appendChild(info);
      const menu = el('div', { class: 'mg-ps-menu' });
      const rows = [];
      const item = (ic, label, sub, cls, fn, order) => {
        const n = el('div', { class: 'mg-ps-it' + (cls ? ' ' + cls : ''), attrs: { role: 'button', tabindex: '0' } });
        n.innerHTML = '<div class="ic">' + icon(ic, 22) + '</div><div class="tx"><b>' + esc(label) + '</b><span>' + esc(sub) + '</span></div><div class="ch">' + icon('chevron_right', 18) + '</div>';
        onTap(n, () => fn(n));
        rows.push({ n, order: Number.isFinite(order) ? order : 25, k: rows.length });
        return n;
      };
      item('play', '再開', 'ゲームに戻る', 'primary', () => this.closePause(), PAUSE_ORDER.resume).dataset.act = 'resume';
      item('map', 'マップ', '目的地・ファストトラベル', '', () => {
        if (G.minimap && G.minimap.open) G.minimap.open();
      }, PAUSE_ORDER.map).dataset.act = 'map';
      item('gear', '設定', 'グラフィック・サウンド・操作', '', () => this.openSettings(), PAUSE_ORDER.settings).dataset.act = 'settings';
      const save = item('save', 'セーブ', G.save && G.save.available === false ? 'この環境ではセーブできません' : 'いまの状態を保存', '', (n) => {
        const ok = this.saveNow();
        n.classList.toggle('done', ok);
        n.querySelector('.tx span').textContent = ok ? 'セーブしました' : 'セーブできませんでした';
        n.querySelector('.ic').innerHTML = icon(ok ? 'check' : 'warning', 22);
      }, PAUSE_ORDER.save);
      save.dataset.act = 'save';
      item('home', 'タイトルへ', '進行状況はセーブされます', '', async () => {
        const ok = await ui.confirm({ title: 'タイトルへ戻る', text: 'セーブしてタイトル画面に戻りますか?', ok: '戻る', cancel: 'キャンセル', icon: 'home' });
        if (!ok || !this.pauseShown) return;
        this.saveNow();
        this.closePause();
        this.showTitle();
      }, PAUSE_ORDER.title).dataset.act = 'title';
      for (const r of pauseRows) {
        let ok = true;
        try {
          ok = typeof r.when !== 'function' || r.when() !== false;
        } catch (err) {
          reportError(err, 'menus', 'pauseRow:' + r.id);
          ok = false;
        }
        if (!ok) continue;
        let sub = r.sub;
        try {
          if (typeof sub === 'function') sub = sub();
        } catch (_) {
          sub = '';
        }
        item(r.icon || 'chevron_right', String(r.label || r.id), String(sub || ''), r.cls || '', (n) => {
          if (r.closePause !== false) this.closePause();
          try {
            r.action({ node: n, id: r.id });
          } catch (err) {
            reportError(err, 'menus', 'pauseRow:' + r.id);
          }
        }, r.order).dataset.act = r.id;
      }
      rows.sort((a, b) => a.order - b.order || a.k - b.k);
      for (let k = 0; k < rows.length; k++) {
        rows[k].n.style.setProperty('--i', String(k));
        menu.appendChild(rows[k].n);
      }
      inner.appendChild(menu);
      inner.appendChild(el('div', { class: 'mg-ps-keys', text: 'Esc で再開  ・  M でマップ' }));
      pauseNode.appendChild(inner);
      ui.layer('pause', 38).appendChild(pauseNode);
      pauseRestore = G.input.pushContext('menu');
      if (G.input.exitPointerLock) G.input.exitPointerLock();
    } else {
      this.pauseShown = false;
      if (pauseNode) pauseNode.remove();
      pauseNode = null;
      if (pauseRestore) pauseRestore();
      pauseRestore = null;
    }
  },

  init() {
    injectCSS('menus', CSS);
    injectCSS('sbx-badge', SANDBOX_BADGE_CSS);
    initSettings();
    registerSettingsPanel();
    initPreview();
    initScreens();
    ui.registerPanel('credits', {
      layout: 'center',
      className: 'mg-credits',
      open(body) {
        body.insertAdjacentHTML('beforeend', emblemSVG({ size: 84, stroke: 8 }));
        body.appendChild(el('div', { class: 'nm', text: 'MUGEN CITY' }));
        body.appendChild(el('div', { class: 'jp', text: 'ムゲンシティ' }));
        const ls = el('div', { class: 'ls' });
        const line = (k, t) => ls.appendChild(el('div', { html: '<b>' + esc(k) + '</b>' + esc(t) }));
        line('ゲーム', 'オリジナルのオープンワールド・サンドボックス。無限島で、なんでもできる。');
        line('すべてプロシージャル', '島・街・建物・人・乗り物・空・効果音・音楽まで、すべてプログラムで生成しています。');
        line('使用技術', 'three.js(3D描画)/ Rapier(物理演算)');
        line('おことわり', '登場する人物・団体・店舗・地名はすべて架空のものです。');
        ls.lastChild.style.fontSize = '12px';
        body.appendChild(ls);
        body.appendChild(button('閉じる', { variant: 'cyan', block: true, onTap: () => ui.panelOpen === 'credits' && ui.closePanel() }));
      },
    });
    G.events.on('game:pause', (e) => {
      // photo mode pauses the world too, but brings its own overlay
      const paused = !!(e && e.paused);
      this._showPause(paused && !(G.photo && G.photo.active));
    });
    G.events.on('game:ready', () => {
      if (!G.flags.test && !G.flags.notitle) this.showTitle();
    });
    // phone locked / app switched mid-game: come back to the pause screen, not to a running car
    G.events.on('app:hidden', () => {
      if (G.flags.test || !G.ready || !G.input.isTouch || this.titleShown || this.loading || G.time.paused) return;
      if (G.photo && G.photo.active) return;
      this.openPause();
    });
  },

  start() {
    startSettings();
  },

  update(dt) {
    const rdt = G.time.realDt || dt;
    tickPreview(rdt);
    tickScreens(rdt);
    tickSettings();
    if (!G.input.btn('pause').pressed || this.titleShown || this.loading) return;
    if (G.photo && G.photo.active) return; // photo mode handles its own exit
    if (ui.activeDialog && ui.activeDialog.options && ui.activeDialog.options.modalLock) return;
    if (ui.panelOpen) ui.closePanel();
    else if (G.time.paused) this.closePause();
    else this.openPause();
  },
});

export default menus;
