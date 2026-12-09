// MUGEN CITY — activity HUD widgets (module `missions`, stage 2): race panel (place / lap / time
// / best / gap), countdown, stunt combo meter, generic score / timer panel, centre splash and the
// stunt result card. Plain DOM in the ui layer 'activities' (z 22, above the HUD, below
// controls); every widget is created lazily, updated only when its values change and hidden when
// unused. No allocations per frame beyond the changed strings.

import { G } from '../core/game.js';
import { el, icon, injectCSS, esc } from '../ui/theme.js';
import { fmtMs, MEDAL, MEDAL_COL, yen } from './act_util.js';

const CSS = `
.act-root{position:absolute;inset:0;pointer-events:none;font-family:var(--mg-font,sans-serif);color:#fff}
.act-glass{background:linear-gradient(160deg,rgba(22,24,44,.78),rgba(10,11,24,.7));-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);
  border:1px solid rgba(255,255,255,.09);border-radius:16px;box-shadow:0 10px 28px rgba(0,0,0,.42)}
.act-race{position:absolute;right:calc(var(--sar,0px) + 12px);top:var(--mg-tr-b,calc(var(--sat,0px) + 112px));width:132px;padding:10px 12px 10px;opacity:0;transform:translateX(16px);transition:opacity .25s,transform .25s}
.act-race.on{opacity:1;transform:none}
.act-race .pl{display:flex;align-items:baseline;gap:2px;line-height:1}
.act-race .pl b{font:900 italic 46px/1 var(--mg-num,monospace);letter-spacing:-2px;background:linear-gradient(180deg,#fff,#ffd0dc);-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 0 10px rgba(255,61,113,.55))}
.act-race .pl i{font:800 15px/1 var(--mg-font);color:rgba(255,255,255,.7);font-style:normal}
.act-race .pl span{margin-left:auto;font:700 12px/1 var(--mg-num,monospace);color:rgba(255,255,255,.55)}
.act-race .row{display:flex;justify-content:space-between;align-items:center;margin-top:6px;font:700 11px/1.1 var(--mg-font);color:rgba(255,255,255,.6);letter-spacing:.04em}
.act-race .row em{font:800 14px/1 var(--mg-num,monospace);color:#fff;font-style:normal}
.act-race .row em.cy{color:#2DE2E6}.act-race .row em.co{color:#FF3D71}.act-race .row em.gd{color:#FFD23F}
.act-race .ttl{font:800 10px/1.2 var(--mg-font);color:#FF3D71;letter-spacing:.12em;margin-bottom:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.act-race .bar{height:4px;border-radius:2px;background:rgba(255,255,255,.12);margin-top:8px;overflow:hidden}
.act-race .bar i{display:block;height:100%;width:100%;background:linear-gradient(90deg,#FF3D71,#2DE2E6);transform-origin:0 50%;transform:scaleX(0)}
.act-count{position:absolute;left:0;right:0;top:min(max(30%,var(--mg-stage-top,30%)),calc(var(--mg-stack-top,100%) - 160px));text-align:center;pointer-events:none}
.act-count b{display:inline-block;font:900 italic clamp(64px,12vh,112px)/1 var(--mg-num,monospace);color:#fff;text-shadow:0 0 24px rgba(255,61,113,.9),0 0 60px rgba(255,61,113,.5),0 6px 0 rgba(0,0,0,.35);animation:actPop .9s ease-out both}
.act-count b.go{color:#2DE2E6;text-shadow:0 0 24px rgba(45,226,230,.95),0 0 70px rgba(45,226,230,.55),0 6px 0 rgba(0,0,0,.35);font-size:clamp(56px,10.5vh,92px)}
.act-count small{display:block;margin-top:4px;font:800 14px/1.2 var(--mg-font);letter-spacing:.3em;color:rgba(255,255,255,.75)}
@keyframes actPop{0%{transform:scale(1.9);opacity:0}18%{transform:scale(1);opacity:1}75%{opacity:1}100%{transform:scale(.86);opacity:0}}
.act-combo{position:absolute;left:50%;top:var(--mg-stage-top,calc(var(--sat,0px) + 150px));width:232px;margin-left:-116px;padding:9px 12px 10px;opacity:0;transform:translateY(-8px) scale(.96);transition:opacity .2s,transform .2s}
.act-combo.on{opacity:1;transform:none}
.act-combo .hd{display:flex;align-items:baseline;gap:8px}
.act-combo .hd b{font:900 italic 30px/1 var(--mg-num,monospace);color:#FFD23F;text-shadow:0 0 14px rgba(255,210,63,.55)}
.act-combo .hd span{font:800 12px/1 var(--mg-font);color:rgba(255,255,255,.7);letter-spacing:.1em}
.act-combo .hd em{margin-left:auto;font:900 italic 22px/1 var(--mg-num,monospace);font-style:italic;color:#FF3D71;text-shadow:0 0 12px rgba(255,61,113,.6)}
.act-combo ul{list-style:none;margin:6px 0 0;padding:0;font:700 12px/1.45 var(--mg-font);color:rgba(255,255,255,.86)}
.act-combo li{display:flex;justify-content:space-between}.act-combo li i{font-style:normal;color:#2DE2E6;font-family:var(--mg-num,monospace)}
.act-combo .win{height:5px;border-radius:3px;background:rgba(255,255,255,.12);margin-top:7px;overflow:hidden}
.act-combo .win i{display:block;height:100%;background:linear-gradient(90deg,#FFD23F,#FF3D71);transform-origin:0 50%}
.act-combo.bank{animation:actBank .7s ease-out}.act-combo.fail{animation:actFail .6s ease-out}
.act-combo.fail .hd b{color:#8a90a2;text-shadow:none}
@keyframes actBank{0%{transform:scale(1.08)}100%{transform:none}}
@keyframes actFail{0%,100%{transform:none}20%{transform:translateX(-8px)}40%{transform:translateX(8px)}60%{transform:translateX(-5px)}80%{transform:translateX(4px)}}
.act-panel{position:absolute;right:calc(var(--sar,0px) + 12px);top:var(--mg-tr-b,calc(var(--sat,0px) + 104px));min-width:132px;max-width:60%;padding:7px 12px 8px;opacity:0;transition:opacity .25s}
.act-panel.on{opacity:1}
.act-panel .t{display:flex;align-items:center;gap:6px;font:800 11px/1.2 var(--mg-font);color:#FF3D71;letter-spacing:.1em;white-space:nowrap}
.act-panel .t svg{flex:none}
.act-panel .rows{display:flex;gap:14px;margin-top:4px;justify-content:center}
.act-panel .rows div{text-align:center;font:700 10px/1.2 var(--mg-font);color:rgba(255,255,255,.58);white-space:nowrap}
.act-panel .rows b{display:block;font:800 19px/1.1 var(--mg-num,monospace);color:#fff}
.act-panel .rows b.warn{color:#FF3D71}.act-panel .rows b.gd{color:#FFD23F}
.act-panel .bar{height:4px;border-radius:2px;background:rgba(255,255,255,.12);margin-top:6px;overflow:hidden}
.act-panel .bar i{display:block;height:100%;background:linear-gradient(90deg,#2DE2E6,#FF3D71);transform-origin:0 50%}
.act-splash{position:absolute;left:0;right:0;top:min(max(41%,var(--mg-stage-top,41%)),calc(var(--mg-stack-top,100%) - 120px));text-align:center;pointer-events:none}
.act-splash div{display:inline-block;animation:actSplash 1.6s ease-out both}
.act-splash b{display:block;font:900 italic 34px/1.1 var(--mg-font);color:#fff;letter-spacing:.04em;text-shadow:0 0 18px var(--c,#FF3D71),0 3px 0 rgba(0,0,0,.4)}
.act-splash small{display:block;margin-top:4px;font:800 14px/1.2 var(--mg-num,monospace);color:var(--c,#FF3D71)}
@keyframes actSplash{0%{transform:translateY(10px) scale(1.3);opacity:0}12%{transform:none;opacity:1}78%{opacity:1}100%{transform:translateY(-14px);opacity:0}}
.act-card{position:absolute;left:50%;top:var(--mg-stage-top,calc(var(--sat,0px) + 132px));width:300px;margin-left:-150px;padding:14px 16px 14px;opacity:0;transform:translateY(-10px);transition:opacity .3s,transform .3s}
.act-card.on{opacity:1;transform:none}
.act-card .k{font:800 10px/1.2 var(--mg-font);letter-spacing:.3em;color:#2DE2E6}
.act-card .h{display:flex;align-items:center;gap:10px;margin-top:4px}
.act-card .h b{font:900 italic 24px/1.1 var(--mg-font);letter-spacing:.02em}
.act-card .h .md{margin-left:auto;width:42px;height:42px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:#0b0716;background:var(--m,#FFD23F);box-shadow:0 0 18px var(--m,#FFD23F)}
.act-card .st{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:10px}
.act-card .st div{background:rgba(255,255,255,.06);border-radius:10px;padding:6px 4px;text-align:center;font:700 10px/1.2 var(--mg-font);color:rgba(255,255,255,.6)}
.act-card .st b{display:block;font:800 17px/1.15 var(--mg-num,monospace);color:#fff}
.act-card .ft{display:flex;justify-content:space-between;margin-top:10px;font:800 13px/1.2 var(--mg-font);color:rgba(255,255,255,.75)}
.act-card .ft em{font-style:normal;color:#FFD23F;font-family:var(--mg-num,monospace)}
.act-letter{position:absolute;left:0;right:0;height:9%;background:#000;transition:transform .45s ease;pointer-events:none}
.act-letter.t{top:0;transform:translateY(-100%)}.act-letter.b{bottom:0;transform:translateY(100%)}
.act-letter.on{transform:none}
`;

let root = null;
const W = {};

function ensure() {
  if (root) return root;
  if (typeof document === 'undefined' || !G.ui || !G.ui.layer) return null;
  injectCSS('activities', CSS);
  const layer = G.ui.layer('activities', 22);
  root = el('div', { class: 'act-root', parent: layer });
  return root;
}

/**
 * HUD layout model (G.hud.dock): race / score panels stack under the top-right cluster (money,
 * wanted stars, taxi meter …), the combo meter and result card take the top of the centre stage
 * (the objective flow moves below them). Docked once when created; relayout on show / hide.
 */
function dockWidget(n, slot, order) {
  const H = G.hud;
  if (H && typeof H.dock === 'function') H.dock(n, { slot, order, visible: () => n.classList.contains('on') });
}
function setOn(n, on) {
  if (n.classList.contains('on') === !!on) return;
  n.classList.toggle('on', !!on);
  if (G.hud && typeof G.hud.relayout === 'function') G.hud.relayout();
}

function cache(node, key, val, fn) {
  if (node['_' + key] === val) return;
  node['_' + key] = val;
  fn(val);
}

// ---- race panel --------------------------------------------------------------------------------------
export const raceHud = {
  show(title) {
    const r = ensure();
    if (!r) return;
    if (!W.race) {
      const n = el('div', { class: 'act-race act-glass', parent: r });
      n.innerHTML = '<div class="ttl"></div><div class="pl"><b>1</b><i>位</i><span>/4</span></div>' +
        '<div class="row lp">LAP<em>1/1</em></div><div class="row">TIME<em class="tm">00:00.00</em></div>' +
        '<div class="row bs">BEST<em class="gd">--:--.--</em></div><div class="row gp">GAP<em class="cy">—</em></div><div class="bar"><i></i></div>';
      dockWidget(n, 'right', 20);
      W.race = { n, ttl: n.querySelector('.ttl'), pl: n.querySelector('.pl b'), tot: n.querySelector('.pl span'), plI: n.querySelector('.pl i'), lp: n.querySelector('.lp'), lpv: n.querySelector('.lp em'), tm: n.querySelector('.tm'), bs: n.querySelector('.bs em'), gp: n.querySelector('.gp'), gpv: n.querySelector('.gp em'), bar: n.querySelector('.bar i') };
    }
    W.race.ttl.textContent = title || 'RACE';
    setOn(W.race.n, true);
  },
  /** set({place, total, lap, laps, time, best, gap, progress}) — any subset */
  set(o) {
    const w = W.race;
    if (!w) return;
    if (o.place !== undefined) {
      const solo = !(o.total > 1);
      cache(w, 'pl', solo ? 'cp' + o.place : o.place, () => {
        w.pl.textContent = solo ? String(o.place) : String(o.place);
        w.plI.textContent = solo ? 'CP' : '位';
      });
      cache(w, 'tot', o.total, (v) => (w.tot.textContent = '/' + (v > 1 ? v : o.cps || '')));
    }
    if (o.laps !== undefined) cache(w, 'lp', o.lap + '/' + o.laps, (v) => {
      w.lp.style.display = o.laps > 1 ? '' : 'none';
      w.lpv.textContent = v;
    });
    if (o.time !== undefined) cache(w, 'tm', Math.floor(o.time * 10), () => (w.tm.textContent = fmtMs(o.time)));
    if (o.best !== undefined) cache(w, 'bs', o.best, (v) => (w.bs.textContent = fmtMs(v)));
    if (o.gap !== undefined) cache(w, 'gp', o.gap === null ? '' : Math.round(o.gap * 10), () => {
      if (o.gap === null) {
        w.gpv.textContent = '—';
        w.gpv.className = 'cy';
      } else {
        w.gpv.textContent = (o.gap > 0 ? '+' : '−') + Math.abs(o.gap).toFixed(1);
        w.gpv.className = o.gap > 0 ? 'co' : 'cy';
      }
    });
    if (o.progress !== undefined) cache(w, 'pr', Math.round(o.progress * 200), (v) => (w.bar.style.transform = 'scaleX(' + v / 200 + ')'));
  },
  hide() {
    if (W.race) setOn(W.race.n, false);
  },
};

// ---- countdown / splash ---------------------------------------------------------------------------------
export function countdown(text, sub, go) {
  // the race intro holds the stage: district banners wait until shortly after GO
  const U = G.ui;
  if (U && typeof U.holdAreaBanners === 'function') U.holdAreaBanners('act-countdown', !!text);
  W.cdT = text && go ? 1.1 : 0;
  const r = ensure();
  if (!r) return;
  if (!W.count) {
    const n = el('div', { class: 'act-count', parent: r });
    W.count = n;
    // HUD layout model: a 'mid' dock under the banner (the objective / right panels make room)
    if (G.hud && typeof G.hud.dock === 'function') G.hud.dock(n, { slot: 'mid', order: 10, visible: () => !!n.firstChild });
  }
  const was = !!W.count.firstChild;
  W.count.innerHTML = text ? '<b class="' + (go ? 'go' : '') + '">' + esc(text) + '</b>' + (sub ? '<small>' + esc(sub) + '</small>' : '') : '';
  if (was !== !!text && G.hud && typeof G.hud.relayout === 'function') G.hud.relayout();
}

let splashT = 0;
export function splash(text, sub, color) {
  const r = ensure();
  if (!r) return;
  if (!W.splash) {
    const n = el('div', { class: 'act-splash', parent: r });
    W.splash = n;
    if (G.hud && typeof G.hud.dock === 'function') G.hud.dock(n, { slot: 'mid', order: 20, visible: () => !!n.firstChild });
  }
  const was = !!W.splash.firstChild;
  W.splash.style.setProperty('--c', color || '#FF3D71');
  W.splash.innerHTML = '<div><b>' + esc(text) + '</b>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div>';
  splashT = 1.7;
  if (!was && G.hud && typeof G.hud.relayout === 'function') G.hud.relayout();
}

// ---- combo meter ------------------------------------------------------------------------------------------
export const comboHud = {
  set(mult, points, lines, win) {
    const r = ensure();
    if (!r) return;
    if (!W.combo) {
      const n = el('div', { class: 'act-combo act-glass', parent: r });
      n.innerHTML = '<div class="hd"><b>0</b><span>PTS</span><em>×1</em></div><ul></ul><div class="win"><i></i></div>';
      dockWidget(n, 'top', 10);
      W.combo = { n, pts: n.querySelector('.hd b'), mul: n.querySelector('.hd em'), ul: n.querySelector('ul'), win: n.querySelector('.win i') };
    }
    const w = W.combo;
    setOn(w.n, true);
    w.n.classList.remove('fail');
    cache(w, 'pts', points, (v) => (w.pts.textContent = String(v)));
    cache(w, 'mul', mult, (v) => (w.mul.textContent = '×' + v));
    const key = lines.map((l) => l[0] + l[1]).join('|');
    cache(w, 'ul', key, () => {
      w.ul.innerHTML = lines.map((l) => '<li><span>' + esc(l[0]) + '</span><i>' + esc(l[1]) + '</i></li>').join('');
    });
    cache(w, 'win', Math.round(win * 60), (v) => (w.win.style.transform = 'scaleX(' + v / 60 + ')'));
  },
  bank(money) {
    const w = W.combo;
    if (!w) return;
    w.n.classList.remove('bank');
    void w.n.offsetWidth;
    w.n.classList.add('bank');
    w.ul.innerHTML = '<li><span>コンボ成立</span><i>+' + esc(yen(money)) + '</i></li>';
    w._ul = '';
    W.comboT = 1.6;
  },
  fail() {
    const w = W.combo;
    if (!w) return;
    w.n.classList.add('fail');
    w.ul.innerHTML = '<li><span>コンボ失敗…</span><i>0</i></li>';
    w._ul = '';
    W.comboT = 1.3;
  },
  hide() {
    if (W.combo) setOn(W.combo.n, false);
    W.comboT = 0;
  },
  get visible() {
    return !!(W.combo && W.combo.n.classList.contains('on'));
  },
};

// ---- generic panel (title + up to 3 values + optional bar) ---------------------------------------------
export const panel = {
  /** set({title, icon, rows: [[label, value, cls]], bar 0..1 | null}) */
  set(o) {
    const r = ensure();
    if (!r) return;
    if (!W.panel) {
      const n = el('div', { class: 'act-panel act-glass', parent: r });
      n.innerHTML = '<div class="t"></div><div class="rows"></div><div class="bar"><i></i></div>';
      dockWidget(n, 'right', 30);
      W.panel = { n, t: n.querySelector('.t'), rows: n.querySelector('.rows'), barW: n.querySelector('.bar'), bar: n.querySelector('.bar i') };
    }
    const w = W.panel;
    setOn(w.n, true);
    cache(w, 't', (o.icon || '') + o.title, () => (w.t.innerHTML = (o.icon ? icon(o.icon, 14) : '') + '<span>' + esc(o.title || '') + '</span>'));
    const rows = o.rows || [];
    const key = rows.map((x) => x[0] + ':' + x[1] + ':' + (x[2] || '')).join('|');
    cache(w, 'rows', key, () => {
      w.rows.innerHTML = rows.map((x) => '<div><b class="' + (x[2] || '') + '">' + esc(x[1]) + '</b>' + esc(x[0]) + '</div>').join('');
    });
    const has = Number.isFinite(o.bar);
    cache(w, 'hb', has, (v) => (w.barW.style.display = v ? '' : 'none'));
    if (has) cache(w, 'bar', Math.round(o.bar * 200), (v) => (w.bar.style.transform = 'scaleX(' + v / 200 + ')'));
  },
  hide() {
    if (W.panel) setOn(W.panel.n, false);
  },
};

// ---- result card (stunt jumps, base jumps …) --------------------------------------------------------------
let cardT = 0;
export function resultCard(o) {
  const r = ensure();
  if (!r) return;
  if (!W.card) {
    W.card = el('div', { class: 'act-card act-glass', parent: r });
    dockWidget(W.card, 'top', 20);
  }
  const m = o.medal || 0;
  W.card.style.setProperty('--m', MEDAL_COL[m] || '#5c6478');
  W.card.innerHTML =
    '<div class="k">' + esc(o.kicker || 'STUNT') + '</div><div class="h"><b>' + esc(o.title || '') + '</b>' +
    (m ? '<div class="md">' + icon('medal', 24) + '</div>' : '') + '</div>' +
    '<div class="st">' + (o.stats || []).slice(0, 3).map((s) => '<div><b>' + esc(s[1]) + '</b>' + esc(s[0]) + '</div>').join('') + '</div>' +
    '<div class="ft"><span>' + esc(m ? MEDAL[m] : o.footLeft || '') + '</span><em>' + esc(o.money ? '+' + yen(o.money) : o.footRight || '') + '</em></div>';
  setOn(W.card, true);
  if (G.hud && G.hud.relayout) G.hud.relayout(); // content height changed
  cardT = o.duration || 4.5;
}

// ---- cinematic letterbox ----------------------------------------------------------------------------------
export function letterbox(on) {
  const r = ensure();
  if (!r) return;
  if (!W.lt) {
    W.lt = el('div', { class: 'act-letter t', parent: r });
    W.lb = el('div', { class: 'act-letter b', parent: r });
  }
  W.lt.classList.toggle('on', !!on);
  W.lb.classList.toggle('on', !!on);
}

/** tick(realDt) — timers of the transient widgets */
export function tickHud(dt) {
  if (splashT > 0) {
    splashT -= dt;
    if (splashT <= 0 && W.splash) {
      W.splash.innerHTML = '';
      if (G.hud && typeof G.hud.relayout === 'function') G.hud.relayout();
    }
  }
  if (cardT > 0) {
    cardT -= dt;
    if (cardT <= 0 && W.card) setOn(W.card, false);
  }
  if (W.comboT > 0) {
    W.comboT -= dt;
    if (W.comboT <= 0) comboHud.hide();
  }
  if (W.cdT > 0) {
    W.cdT -= dt;
    if (W.cdT <= 0 && G.ui && G.ui.holdAreaBanners) G.ui.holdAreaBanners('act-countdown', false);
  }
}

export function hideAll() {
  raceHud.hide();
  panel.hide();
  comboHud.hide();
  countdown(null);
  letterbox(false);
  if (W.card) setOn(W.card, false);
  if (W.splash) W.splash.innerHTML = '';
  splashT = 0;
  cardT = 0;
}

export function hudRoot() {
  return ensure();
}
