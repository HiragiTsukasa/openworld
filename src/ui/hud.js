// MUGEN CITY — HUD (G.hud, order 25) and the G.ui gameplay-facing API of ARCHITECTURE §18.
//
// HUD (portrait): top-left radar slot (G.minimap draws into it) + health / armour bars, stamina /
// oxygen arcs around the radar, vehicle block (km/h, gear, damage, nitro; aircraft altitude +
// attitude + stall; boat); top-right clock + weather, phone / pause buttons, money with animated
// counting + delta chips, six wanted stars (pursuit flash / search blink), weapon chip; objective
// card + notification feed under the top clusters; radio station popup; big animated banners;
// crosshair with spread + hit / kill marker, damage-direction arcs, low-health vignette; prompt +
// subtitles above the touch controls; desktop key-hint strip; loading overlay with rotating tips;
// fade. DOM is written only when a shown value changes; motion uses transforms.
//
// G.ui: notify, banner, objective, prompt, subtitle, hint, loading, fade, setHudMode, hud (this
// system). Panels / dialog / confirm / wheel / listPanel live in panels.js; speechBubble /
// floatText / marker.* in markers.js; minimap.* in minimap.js. See docs/api/ui.md.

import { G, registerSystem, reportError } from '../core/game.js';
import { formatYen } from '../core/mathx.js';
import { ui, icon, el, esc, injectCSS, onTap, weaponIcon, ICONS } from './theme.js';
import { initPanels, tickPanels } from './panels.js';

const CSS = `
.mg-hud{position:absolute;inset:0;pointer-events:none;container:mghud / inline-size;transition:opacity .25s;--mg-radar:clamp(100px,min(29vw,17vh),156px);--mg-flow-top:190px}
.mg-hud.mg-off{opacity:0;visibility:hidden}
.mg-hud[data-mode=cinematic] .mg-hide-cine,.mg-hud[data-mode=photo] .mg-hide-cine,.mg-hud[data-mode=hidden] .mg-hide-cine{display:none!important}
#ui.mg-panel-open .mg-hud .mg-hide-panel{opacity:0;visibility:hidden}
/* ---- top-left ---- */
.mg-tl{position:absolute;left:calc(var(--sal,0px) + 12px);top:calc(var(--sat,0px) + 10px);width:var(--mg-radar);display:flex;flex-direction:column;gap:7px;
  transform:scale(var(--mg-hud-scale,1));transform-origin:0 0}
.mg-radar-slot{position:relative;width:var(--mg-radar);height:var(--mg-radar);pointer-events:auto;cursor:pointer;touch-action:manipulation}
.mg-radar-slot>canvas{position:absolute;inset:0;width:100%;height:100%;border-radius:50%}
.mg-ring{position:absolute;inset:-7px;width:calc(100% + 14px);height:calc(100% + 14px);overflow:visible;pointer-events:none}
.mg-ring circle{fill:none;stroke-width:4;stroke-linecap:round;transition:opacity .3s}
.mg-ring .st{stroke:#d7f55a}.mg-ring .ox{stroke:#5fd2ff}.mg-ring .bg{stroke:rgba(0,0,0,.35)}
.mg-vitals{display:flex;flex-direction:column;gap:5px;padding:0 2px}
.mg-vrow{display:flex;align-items:center;gap:6px;height:12px}
.mg-vrow .mg-icon{filter:drop-shadow(0 1px 2px rgba(0,0,0,.8))}
.mg-vrow.hp{color:#5ef0a6}.mg-vrow.ar{color:var(--mg-cyan)}
.mg-vrow.hp.low{color:var(--mg-coral)}
.mg-vbar{flex:1;height:7px;border-radius:4px;background:rgba(8,10,18,.62);box-shadow:0 0 0 1px rgba(255,255,255,.12),0 2px 6px rgba(0,0,0,.4);overflow:hidden;position:relative}
.mg-vbar>i{position:absolute;inset:0;transform-origin:left center;border-radius:inherit;transition:transform .25s}
.mg-vbar>b{position:absolute;inset:0;transform-origin:left center;border-radius:inherit;background:rgba(255,255,255,.55);transition:transform .7s .25s}
.mg-vrow.hp .mg-vbar>i{background:linear-gradient(90deg,#2fcf86,#7bf7b6)}
.mg-vrow.hp.low .mg-vbar>i{background:linear-gradient(90deg,#ff3d71,#ff7a9b);animation:mg-blink 1s infinite}
.mg-vrow.ar .mg-vbar>i{background:linear-gradient(90deg,#1fb8d6,#6ff3f5)}
.mg-vrow.ar.empty{visibility:hidden}
/* vehicle block */
.mg-veh{display:none;flex-direction:column;gap:5px;padding:7px 9px 8px;border-radius:14px;min-width:146px;align-self:flex-start;
  background:linear-gradient(180deg,rgba(20,24,40,.72),rgba(8,10,20,.62));border:1px solid rgba(255,255,255,.1);box-shadow:0 6px 18px rgba(0,0,0,.35)}
.mg-hud[data-mode=vehicle] .mg-veh,.mg-hud[data-mode=boat] .mg-veh,.mg-hud[data-mode=aircraft] .mg-veh{display:flex}
.mg-spd{display:flex;align-items:baseline;gap:5px;line-height:1}
.mg-spd b{font:800 30px/1 var(--mg-num);font-variant-numeric:tabular-nums;letter-spacing:-.01em;text-shadow:0 2px 10px rgba(0,0,0,.5)}
.mg-spd small{font:700 10.5px var(--mg-num);color:var(--mg-dim);letter-spacing:.06em}
.mg-gear{margin-left:auto;min-width:24px;height:24px;border-radius:7px;display:flex;align-items:center;justify-content:center;
  font:800 14px var(--mg-num);color:#04181b;background:var(--mg-cyan);box-shadow:0 0 10px rgba(45,226,230,.45)}
.mg-gear.r{background:var(--mg-coral);color:#fff;box-shadow:0 0 10px rgba(255,61,113,.5)}
.mg-vrow.vh{color:#ffb547}.mg-vrow.vh .mg-vbar>i{background:linear-gradient(90deg,#ff8a3d,#ffd23f)}
.mg-vrow.vh.low .mg-vbar>i{background:linear-gradient(90deg,#ff3d71,#ff6a4d);animation:mg-blink .8s infinite}
.mg-vrow.nz{color:#b48cff}.mg-vrow.nz .mg-vbar>i{background:linear-gradient(90deg,#7a5cff,#2de2e6)}
.mg-vrow.nz.on .mg-vbar>i{background:linear-gradient(90deg,#ff3d71,#ffd23f);box-shadow:0 0 8px #ff3d71}
.mg-air{display:none;align-items:center;gap:8px}
.mg-hud[data-mode=aircraft] .mg-air{display:flex}
.mg-hud[data-mode=aircraft] .mg-gear,.mg-hud[data-mode=aircraft] .mg-vrow.nz,.mg-hud[data-mode=boat] .mg-gear{display:none}
/* bicycle: no gearbox, no nitro */
.mg-hud[data-vclass=bicycle] .mg-gear,.mg-hud[data-vclass=bicycle] .mg-vrow.nz{display:none}
.mg-hz{position:relative;width:40px;height:40px;border-radius:50%;overflow:hidden;flex:none;box-shadow:0 0 0 1.5px rgba(255,255,255,.35),inset 0 0 8px rgba(0,0,0,.5)}
.mg-hz i{position:absolute;left:-50%;top:-50%;width:200%;height:200%;
  background:linear-gradient(180deg,#3a8fd8 0,#79c1f2 49.5%,#fff 49.5%,#fff 50.5%,#8a6a42 50.5%,#5a4128 100%)}
.mg-hz b{position:absolute;left:8px;right:8px;top:50%;height:2px;margin-top:-1px;background:#ffd23f;box-shadow:0 0 0 1px rgba(0,0,0,.4)}
.mg-alt{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px;font:700 10.5px var(--mg-num);color:var(--mg-dim);white-space:nowrap}
.mg-alt b{font:800 16px var(--mg-num);color:#fff;font-variant-numeric:tabular-nums}
.mg-stall{display:none;margin-left:auto;padding:3px 7px;border-radius:6px;background:var(--mg-coral);color:#fff;font:800 11px var(--mg-font);animation:mg-blink .5s infinite}
.mg-stall.on{display:inline-block}
.mg-flaps{display:none;padding:1px 6px;border-radius:5px;background:rgba(45,226,230,.18);color:var(--mg-cyan);font:800 10px var(--mg-num);letter-spacing:.04em}
.mg-flaps.on{display:inline-block}
/* ---- top-right ---- */
.mg-tr{position:absolute;right:calc(var(--sar,0px) + 12px);top:calc(var(--sat,0px) + 10px);display:flex;flex-direction:column;align-items:flex-end;gap:5px;
  transform:scale(var(--mg-hud-scale,1));transform-origin:100% 0}
.mg-topbar{display:flex;align-items:center;gap:8px}
.mg-topbar .mg-icon-btn{width:40px;height:40px;border-radius:13px}
#ui.mg-touch .mg-topbar .mg-icon-btn{width:44px;height:44px}
.mg-clock{display:flex;align-items:center;gap:5px;height:28px;padding:0 9px 0 7px;border-radius:14px;font:700 13px var(--mg-num);
  font-variant-numeric:tabular-nums;color:#fff;background:rgba(8,10,20,.45);border:1px solid rgba(255,255,255,.1)}
.mg-clock .mg-icon{color:var(--mg-yellow)}
.mg-money{position:relative;font:800 25px/1.05 var(--mg-num);font-variant-numeric:tabular-nums;color:var(--mg-yellow);letter-spacing:.01em;
  text-shadow:0 2px 0 rgba(90,60,0,.55),0 0 14px rgba(255,210,63,.28),0 1px 3px rgba(0,0,0,.9)}
.mg-money.tick{color:#fff3b8}
.mg-mrow{position:relative}
.mg-deltas{position:absolute;right:0;top:100%;height:0;width:0;z-index:2}
.mg-delta{position:absolute;right:0;top:2px;padding:2px 8px;border-radius:9px;font:800 13px var(--mg-num);white-space:nowrap;opacity:0;
  font-variant-numeric:tabular-nums;background:rgba(20,40,28,.82);color:#7cf5ae;border:1px solid rgba(61,220,151,.5)}
.mg-delta.neg{background:rgba(48,12,22,.85);color:#ff8aa6;border-color:rgba(255,61,113,.55)}
.mg-wanted{display:flex;gap:2px;height:22px;align-items:center}
.mg-wanted.none{visibility:hidden}
.mg-wanted span{color:rgba(255,255,255,.25);filter:drop-shadow(0 1px 2px rgba(0,0,0,.8))}
.mg-wanted span svg{fill:rgba(0,0,0,.25)}
.mg-wanted span.on{color:#fff}
.mg-wanted span.on svg{fill:#fff}
.mg-wanted.pursuit span.on svg{animation:mg-star 0.9s infinite}
.mg-wanted.search span.on{animation:mg-blink 1.4s infinite}
.mg-wanted.search span.on svg{fill:rgba(160,170,190,.85)}
.mg-wanted.bump{animation:mg-bump .5s}
@keyframes mg-star{0%,100%{fill:#fff;color:#fff}50%{fill:#ff3d71;color:#ff3d71}}
@keyframes mg-bump{0%{transform:scale(1)}35%{transform:scale(1.25)}100%{transform:scale(1)}}
.mg-weapon{display:flex;align-items:center;gap:7px;height:34px;padding:0 10px 0 8px;border-radius:12px;visibility:hidden;opacity:0;
  background:linear-gradient(180deg,rgba(22,26,42,.72),rgba(8,10,20,.6));border:1px solid rgba(255,255,255,.1);transition:opacity .3s,visibility .3s}
.mg-weapon.on{visibility:visible;opacity:1}
.mg-weapon .wn{font:700 11px var(--mg-font);color:var(--mg-dim);max-width:132px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mg-weapon .wa{font:800 15px var(--mg-num);font-variant-numeric:tabular-nums;color:#fff}
.mg-weapon .wa.empty{color:var(--mg-coral)}
.mg-hud[data-mode=vehicle] .mg-weapon,.mg-hud[data-mode=aircraft] .mg-weapon,.mg-hud[data-mode=boat] .mg-weapon{display:none}
/* ---- flow: objective + feed ---- */
.mg-flow{position:absolute;left:calc(var(--sal,0px) + 10px);right:calc(var(--sar,0px) + 10px);top:var(--mg-flow-top);display:flex;flex-direction:column;align-items:center;gap:6px}
.mg-objective{display:flex;align-items:flex-start;gap:9px;width:min(100%,400px);padding:8px 12px 9px 10px;border-radius:13px;transition:opacity .2s,visibility .2s;
  background:linear-gradient(90deg,rgba(255,61,113,.26),rgba(12,14,26,.8) 38%);border:1px solid rgba(255,61,113,.35);
  box-shadow:0 6px 18px rgba(0,0,0,.35);animation:mg-slide-down .3s}
.mg-objective .oi{flex:none;width:26px;height:26px;border-radius:8px;display:flex;align-items:center;justify-content:center;background:var(--mg-coral);color:#fff;margin-top:1px}
.mg-objective .ol{font:800 10px var(--mg-font);letter-spacing:.2em;color:#ff8fae}
.mg-objective .ot{font-weight:700;font-size:14px;line-height:1.35;text-shadow:0 1px 2px rgba(0,0,0,.6)}
.mg-objective .os{font-size:12px;color:var(--mg-dim)}
.mg-objective .ob{flex:1;min-width:0}
.mg-objective.mini{align-items:center;padding:5px 12px 5px 6px;pointer-events:auto;cursor:pointer}
.mg-objective.mini .oi{width:22px;height:22px;margin-top:0}
.mg-objective.mini .ol{display:none}
.mg-objective.mini .ob{display:flex;align-items:baseline;gap:8px}
/* the folded strip never cuts the objective: it wraps (phrase-aware) to a second line instead */
.mg-objective.mini .ot{flex:1;min-width:0;font-size:13px;line-height:1.3;line-break:strict;word-break:auto-phrase;overflow-wrap:anywhere;text-wrap:pretty}
.mg-objective.mini .os{flex:none;font:700 11.5px var(--mg-num);font-variant-numeric:tabular-nums;color:var(--mg-yellow)}
.mg-objective.flash{animation:mg-obj-flash .9s}
/* a big banner that cannot fit under the objective fades it for its duration */
.mg-hud.mg-obj-yield .mg-objective{opacity:0;visibility:hidden}
/* a banner that cannot fit under a tall right column fades the docked panels for its duration */
.mg-dock-yield{opacity:0!important;visibility:hidden!important;transition:opacity .2s,visibility .2s}
@keyframes mg-obj-flash{0%{box-shadow:0 0 0 0 rgba(255,61,113,.8)}100%{box-shadow:0 0 0 14px rgba(255,61,113,0)}}
.mg-feed{display:flex;flex-direction:column;align-items:flex-start;gap:6px;width:min(100%,400px)}
@container mghud (max-width: 560px){#ui.mg-touch .mg-feed{width:calc(100% - 62px);align-self:flex-start}}
.mg-toast{display:flex;align-items:center;gap:10px;max-width:100%;min-height:42px;padding:6px 12px 6px 7px;border-radius:13px;
  background:linear-gradient(180deg,rgba(22,26,44,.86),rgba(10,12,22,.84));border:1px solid rgba(255,255,255,.1);
  box-shadow:0 8px 20px rgba(0,0,0,.35);font-weight:700;font-size:13.5px;line-height:1.35;animation:mg-toast-in .32s cubic-bezier(.2,.9,.3,1.15)}
.mg-toast .ti{flex:none;width:30px;height:30px;border-radius:10px;display:flex;align-items:center;justify-content:center;color:var(--mg-cyan);background:rgba(45,226,230,.14)}
.mg-toast .tt{flex:1;min-width:0}
.mg-toast .ts{font-size:11.5px;font-weight:500;color:var(--mg-dim)}
.mg-toast.good .ti{color:#5ef0a6;background:rgba(61,220,151,.15)}
.mg-toast.bad .ti{color:#fff;background:var(--mg-coral)}
.mg-toast.bad{border-color:rgba(255,61,113,.45)}
.mg-toast.money .ti{color:#2a1d00;background:var(--mg-yellow)}
.mg-toast.money .tt{color:#ffe79a}
.mg-toast.hint{border-color:rgba(45,226,230,.45);background:linear-gradient(180deg,rgba(14,40,48,.88),rgba(8,16,24,.86))}
.mg-toast.out{animation:mg-toast-out .3s forwards}
.mg-toast .tn{flex:none;margin-left:2px;padding:1px 7px;border-radius:9px;background:rgba(255,255,255,.14);font:800 11.5px var(--mg-num);color:#fff}
.mg-toast .tn:empty{display:none}
@keyframes mg-toast-in{from{transform:translateY(-12px) scale(.96);opacity:0}to{transform:none;opacity:1}}
@keyframes mg-toast-out{to{transform:translateY(-8px);opacity:0}}
/* radio popup: own slot on top of the bottom stack (never in the objective flow), hidden during big banners */
.mg-radio{position:absolute;left:0;right:0;margin:0 auto;width:max-content;max-width:calc(100% - 32px);
  bottom:var(--mg-radio-b,calc(var(--sab,0px) + var(--mg-ctl-h,80px) + 14px));display:none;align-items:center;gap:10px;padding:7px 16px 7px 7px;
  border-radius:16px;background:linear-gradient(120deg,rgba(122,92,255,.62),rgba(255,61,113,.5));border:1px solid rgba(255,255,255,.2);
  box-shadow:0 10px 26px rgba(0,0,0,.4);white-space:nowrap;animation:mg-slide-up .3s;transition:opacity .2s,visibility .2s}
.mg-hud.mg-big .mg-radio{opacity:0;visibility:hidden}
.mg-radio .rn,.mg-radio .rg{overflow:hidden;text-overflow:ellipsis}
.mg-radio.on{display:flex}
.mg-radio .ri{width:34px;height:34px;border-radius:11px;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.3)}
.mg-radio .rn{font-weight:800;font-size:15px}
.mg-radio .rg{font-size:11.5px;color:rgba(255,255,255,.75)}
/* ---- banners ---- */
.mg-banner{position:absolute;left:0;right:0;top:34%;display:flex;flex-direction:column;align-items:center;text-align:center;
  --dur:3s;animation:mg-ban-in .55s cubic-bezier(.2,.9,.3,1.1) both}
.mg-banner.out{animation:mg-ban-out .45s forwards}
.mg-banner{isolation:isolate}
.mg-hud.mg-ban .mg-feed,.mg-hud.mg-feed-hold .mg-feed{opacity:0;transition:opacity .25s}
.mg-feed{transition:opacity .25s}
.mg-banner .bt{font-weight:900;letter-spacing:.12em;text-indent:.12em;line-height:1.1;text-shadow:0 2px 0 rgba(0,0,0,.35),0 4px 24px rgba(0,0,0,.6)}
.mg-banner .bs{margin-top:8px;font-weight:700;font-size:14px;letter-spacing:.1em;text-indent:.1em;color:#e6e9f2;text-shadow:var(--mg-ts)}
.mg-banner .bk{font:800 11px var(--mg-font);letter-spacing:.32em;text-indent:.32em;padding:3px 12px;border-radius:6px;margin-bottom:8px}
.mg-banner.area{top:39%}
.mg-banner.area .bt{font-size:30px;color:#fff}
.mg-banner.area .bl{width:min(70%,300px);height:2px;background:linear-gradient(90deg,transparent,var(--mg-cyan),transparent);margin:8px 0;
  animation:mg-ban-line .7s .1s cubic-bezier(.2,.9,.3,1) both}
.mg-banner.area .bs{margin-top:0;color:var(--mg-cyan);font-size:13px}
.mg-banner.mission .bk{background:var(--mg-coral);color:#fff}
.mg-banner.mission .bt,.mg-banner.activity .bt{font-size:32px;color:#fff}
.mg-banner.activity .bk{background:var(--mg-cyan);color:#04181b}
.mg-banner.activity .bs{color:#bff7f8}
.mg-banner .bt{max-width:calc(100% - 28px);overflow-wrap:anywhere;line-break:strict;word-break:auto-phrase}
.mg-banner.activity .band,.mg-banner.mission .band,.mg-banner.fail .band,.mg-banner.pass .band,.mg-banner.down .band,.mg-banner.busted .band{position:absolute;left:0;right:0;top:50%;height:120px;margin-top:-60px;z-index:-1;
  transform:skewY(-4deg);background:linear-gradient(90deg,transparent,rgba(10,12,22,.78) 18%,rgba(10,12,22,.78) 82%,transparent)}
.mg-banner.pass .bk{background:var(--mg-yellow);color:#241900}
.mg-banner.pass .bt{font-size:34px;background:linear-gradient(180deg,#fff6cf,#ffd23f 60%,#f0a400);-webkit-background-clip:text;background-clip:text;color:transparent;
  filter:drop-shadow(0 3px 10px rgba(255,190,40,.45))}
.mg-banner.pass .bs{color:var(--mg-yellow);font:800 18px var(--mg-num)}
.mg-banner.fail .bk{background:#7a1430;color:#ffb3c6}
.mg-banner.fail .bt{font-size:34px;color:var(--mg-coral)}
.mg-banner.down,.mg-banner.busted{top:40%}
.mg-banner.down .bt{font-size:58px;color:#ff2d55;letter-spacing:.3em;text-indent:.3em;text-shadow:3px 0 rgba(45,226,230,.5),-3px 0 rgba(255,0,60,.6),0 6px 30px rgba(0,0,0,.7)}
.mg-banner.busted .bt{font-size:58px;color:#fff;letter-spacing:.3em;text-indent:.3em;text-shadow:-4px 0 rgba(255,40,80,.85),4px 0 rgba(40,120,255,.9),0 6px 30px rgba(0,0,0,.7)}
.mg-banner.busted .band{animation:mg-police .5s steps(2) infinite}
@keyframes mg-police{0%{box-shadow:inset 40px 0 60px -20px rgba(255,40,80,.5)}100%{box-shadow:inset -40px 0 60px -20px rgba(40,120,255,.5)}}
@keyframes mg-ban-in{0%{opacity:0;transform:scale(1.18);filter:blur(6px)}100%{opacity:1;transform:none;filter:none}}
@keyframes mg-ban-out{to{opacity:0;transform:scale(.96)}}
@keyframes mg-ban-line{from{transform:scaleX(0)}to{transform:scaleX(1)}}
/* ---- centre: crosshair, hit marker, damage arcs ---- */
.mg-xhair{position:absolute;left:50%;top:50%;width:0;height:0;--g:7px;opacity:0;transition:opacity .15s}
.mg-xhair.on{opacity:1}
.mg-xhair i{position:absolute;left:-1px;top:-1px;width:2px;height:2px;background:#fff;border-radius:1px;box-shadow:0 0 0 1px rgba(0,0,0,.45)}
.mg-xhair i.u,.mg-xhair i.d{height:8px;left:-1px}.mg-xhair i.l,.mg-xhair i.r{width:8px;top:-1px}
.mg-xhair i.u{top:auto;bottom:var(--g)}.mg-xhair i.d{top:var(--g)}.mg-xhair i.l{left:auto;right:var(--g)}.mg-xhair i.r{left:var(--g)}
.mg-xhair.lock i{background:var(--mg-coral);box-shadow:0 0 0 1.5px rgba(0,0,0,.7)}
.mg-xhair.melee i.u,.mg-xhair.melee i.d,.mg-xhair.melee i.l,.mg-xhair.melee i.r{display:none}
.mg-hitm{position:absolute;left:50%;top:50%;width:26px;height:26px;margin:-13px 0 0 -13px;opacity:0;color:#fff}
.mg-hitm.kill{color:var(--mg-coral)}
.mg-dmgs{position:absolute;left:50%;top:50%;width:0;height:0}
.mg-dmg{position:absolute;left:-90px;top:-90px;width:180px;height:180px;opacity:0}
.mg-vig{position:absolute;inset:0;opacity:0;transition:opacity .4s;
  background:radial-gradient(ellipse at 50% 50%,transparent 45%,rgba(160,0,30,.35) 75%,rgba(120,0,20,.75) 100%)}
.mg-vig.on{animation:mg-pulse 1.1s infinite}
@keyframes mg-pulse{0%,100%{filter:brightness(1)}40%{filter:brightness(1.6)}}
/* ---- bottom: prompt, subtitles, keys ---- */
#ui.mg-touch.mg-act-on .mg-prompt{display:none}
.mg-prompt:not(.mg-hidden) ~ .mg-sub-line{bottom:calc(var(--sab,0px) + var(--mg-ctl-h,80px) + var(--mg-bot-x,0px) + 62px)}
#ui.mg-touch.mg-act-on .mg-prompt ~ .mg-sub-line{bottom:calc(var(--sab,0px) + var(--mg-ctl-h,80px) + var(--mg-bot-x,0px) + 14px)}
.mg-prompt{position:absolute;left:50%;bottom:calc(var(--sab,0px) + var(--mg-ctl-h,80px) + var(--mg-bot-x,0px) + 10px);transform:translateX(-50%);
  display:flex;align-items:center;gap:9px;max-width:calc(100% - 32px);padding:6px 16px 6px 6px;border-radius:22px;font-weight:700;font-size:14.5px;
  background:linear-gradient(180deg,rgba(22,26,44,.88),rgba(10,12,22,.86));border:1px solid rgba(45,226,230,.5);box-shadow:var(--mg-glow);
  white-space:nowrap;animation:mg-pop .2s}
.mg-prompt .pi{flex:none;width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:var(--mg-cyan);color:#04181b}
.mg-prompt .pk{flex:none;min-width:28px;height:28px;padding:0 6px;border-radius:8px;display:flex;align-items:center;justify-content:center;
  background:#fff;color:#0b0d16;font:800 13px var(--mg-num);box-shadow:0 2px 0 #9aa3b8}
.mg-prompt span{overflow:hidden;text-overflow:ellipsis}
.mg-sub-line{position:absolute;left:50%;bottom:calc(var(--sab,0px) + var(--mg-ctl-h,80px) + var(--mg-bot-x,0px) + 14px);transform:translateX(-50%);
  width:max-content;max-width:calc(100% - 40px);text-align:center;padding:6px 14px;border-radius:10px;background:rgba(0,0,0,.55);
  font-size:15px;line-height:1.5;font-weight:600;animation:mg-fade-in .2s;
  line-break:strict;word-break:auto-phrase;overflow-wrap:anywhere;text-wrap:balance}
.mg-sub-line b{color:var(--mg-yellow);margin-right:6px}
.mg-keys{position:absolute;left:12px;right:12px;margin:0 auto;width:fit-content;bottom:calc(var(--sab,0px) + 10px);display:flex;flex-wrap:wrap;justify-content:center;
  gap:4px 10px;max-width:calc(100% - 24px);padding:6px 12px;border-radius:12px;background:rgba(6,8,16,.5);font-size:11.5px;color:#dfe3ee;
  transition:opacity .6s;white-space:nowrap}
.mg-keys.dim{opacity:.0}
.mg-keys kbd{display:inline-block;min-width:18px;padding:0 4px;margin-right:4px;border-radius:4px;background:rgba(255,255,255,.88);color:#0b0d16;
  font:800 10.5px/16px var(--mg-num);text-align:center}
#ui.mg-touch .mg-keys{display:none}
#ui:not(.mg-touch) .mg-prompt{bottom:calc(var(--sab,0px) + var(--mg-keys-h,16px) + var(--mg-bot-x,0px) + 10px);transition:bottom .4s}
#ui:not(.mg-touch) .mg-sub-line{bottom:calc(var(--sab,0px) + var(--mg-keys-h,16px) + var(--mg-bot-x,0px) + 14px);transition:bottom .4s}
#ui:not(.mg-touch) .mg-prompt:not(.mg-hidden) ~ .mg-sub-line{bottom:calc(var(--sab,0px) + var(--mg-keys-h,16px) + var(--mg-bot-x,0px) + 62px)}
/* ---- overlays ---- */
.mg-fade{position:absolute;inset:0;background:#000;opacity:0;pointer-events:none;transition:opacity .5s linear}
.mg-fade.on{pointer-events:auto}
.mg-loading{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;pointer-events:auto;
  background:radial-gradient(ellipse at 50% 30%,#1b1440 0,#0a0c18 55%,#05060c 100%);animation:mg-fade-in .3s}
.mg-loading.out{opacity:0;transition:opacity .4s;pointer-events:none}
.mg-loading .lg{font:900 34px/1 var(--mg-font);letter-spacing:.12em;text-indent:.12em;
  background:linear-gradient(100deg,var(--mg-cyan) 5%,#fff 45%,var(--mg-coral) 95%);-webkit-background-clip:text;background-clip:text;color:transparent}
.mg-loading .lt{font-size:13px;letter-spacing:.22em;text-indent:.22em;color:var(--mg-dim)}
.mg-loading .lb{width:min(240px,62%);height:5px;border-radius:3px;background:rgba(255,255,255,.12);overflow:hidden}
.mg-loading .lb i{display:block;height:100%;transform-origin:left center;border-radius:3px;background:linear-gradient(90deg,var(--mg-cyan),var(--mg-coral));transition:transform .3s}
.mg-loading .tip{position:absolute;left:24px;right:24px;bottom:calc(var(--sab,0px) + 36px);display:flex;gap:10px;align-items:flex-start;
  padding:12px 14px;border-radius:14px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);font-size:13px;line-height:1.6;color:#d9deea;
  transition:opacity .35s}
.mg-loading .tip .mg-icon{color:var(--mg-yellow);margin-top:2px}
.mg-loading .tip.swap{opacity:0}
`;

// ------------------------------------------------------------------------------------------------
// State
// ------------------------------------------------------------------------------------------------

let root = null;
let N = null;
let refreshTimer = 0;
let fastTimer = 0;
const S = {
  clock24: true,
  hp: -1, hpLow: null, ar: -1, arEmpty: null, st: -1, ox: -1, stOn: null, oxOn: null,
  moneyTarget: NaN, moneyShown: NaN, moneyText: '', moneyTick: false,
  wanted: -1, wantedState: '', clock: '', weather: '', mode: 'foot', prompt: '', subtitle: '',
  weapon: '', ammo: '', weaponOn: null, weaponUntil: 0,
  spd: '', gear: '', vclass: null, vh: -1, vhLow: null, nz: -1, nzOn: null, alt: '', vs: '', hz: '', stall: null, flaps: null, maxToasts: 2,
  xOn: null, xGap: -1, xLock: null, xMelee: null, vig: -1, vigOn: null, bloom: 0,
};
const toasts = [];
const toastQueue = [];
/** at most this many toasts on screen; new ones are staggered by TOAST_GAP s */
const TOAST_MAX = 2;
const TOAST_GAP = 0.6;
let lastToastAt = -10;
let bannerExpire = 0;
let bannerOutAt = 0;
let bannerStyle = '';
/** an area banner that arrived while a mission / race intro held the stage: {title, sub, opts, t} */
let pendingArea = null;
/** keys holding area banners back (race countdown, intros …) */
const areaHolds = new Set();
const feedHolds = new Set();
/**
 * Docked panels laid out by the HUD: 'right' = stacked under the top-right cluster (taxi meter,
 * activity panels), 'top' = first in the top-centre stage (pushes the objective flow down),
 * 'bottom' = on top of the touch controls (pushes prompt / subtitle / hints / radio up).
 * {node, slot, order, visible(), y}
 */
const docks = [];
/**
 * Measured layout of the HUD stage (css px from the frame top; updated on layout changes only):
 * top = first free y under the top clusters + docks (objective flow starts here); objBottom =
 * objective card bottom (0 when none); free = first free y of the middle stage; trBottom = y
 * under the top-right cluster; stackTop = top edge of the bottom stack (controls, bottom docks,
 * prompt, subtitle); bannerTop / bannerBottom while a banner shows (else 0).
 */
const stage = { w: 390, h: 844, top: 190, objTop: 0, objBottom: 0, free: 200, trBottom: 120, stackTop: 640, bannerTop: 0, bannerBottom: 0 };
/** local PRNG (never consumes the seeded gameplay Math.random) */
let prng = 0x9e3779b9;
function rand() {
  prng ^= prng << 13;
  prng ^= prng >>> 17;
  prng ^= prng << 5;
  return (prng >>> 0) / 4294967296;
}
const OBJECTIVE_FULL_S = 9;
const OBJECTIVE_PEEK_S = 5;
let objectiveText = null;
let objectiveMain = null;
let objectiveMiniAt = 0;
let subtitleExpire = 0;
let radioExpire = 0;
let pauseNode = null;
let fadeNode = null;
let fadeToken = 0;
let loadingNode = null;
let loadingTimer = null;
let keysTimer = 0;
const deltas = { nodes: [], i: 0, sum: 0, at: -10, node: null };
const dmgPool = [];
let dmgIndex = 0;
const hintsSeen = new Set();
/** reused payload of `ui:notify {text, sub, type, icon}` (phone notification history) */
const notifyEvent = { text: '', sub: '', type: 'info', icon: 'info' };
const _fwd = { x: 0, y: 0, z: 0 };

/** Loading-screen tips (modules may push their own). */
export const TIPS = [
  '画面のどこでもドラッグするとカメラを動かせる。タップで人や物を調べられる。',
  'ミニマップをタップすると全体マップが開く。地図をタップして目的地を設定しよう。',
  '武器ボタンを長押しすると武器ホイールが開く。スライドして選択。',
  '指名手配中は警察の視界から外れると、マップに捜索範囲が表示される。',
  'セーフハウスでは全体マップからファストトラベルできる。',
  '車のニトロは使い切っても数秒で回復する。ここぞという時に使おう。',
  '夜のネオン街は雨の日が一番きれいだ。濡れたアスファルトに注目。',
  'コンビニやパン屋の前で困っている人に話しかけると、何か起きるかもしれない。',
  'ラジオボタン長押しで局を選べる。ムゲンFMはいつでもシティポップ。',
  '高い所から飛び降りる前にパラシュートを用意しておこう。',
  '設定から左利きモード、ボタンの大きさ、透明度を変えられる。',
  '温泉町の露天風呂は、山の上から見下ろすと湯気がよく見える。',
];

/** Weather kind → icon by day / night. */
function weatherIcon(kind, night) {
  switch (kind) {
    case 'cloudy':
      return night ? 'cloud_moon' : 'cloud_sun';
    case 'rain':
      return 'rain';
    case 'storm':
      return 'storm';
    case 'fog':
      return 'fog';
    case 'snow':
      return 'snow';
    default:
      return night ? 'moon' : 'sun';
  }
}

function setVar(node, name, value) {
  node.style.setProperty(name, value);
}

// ------------------------------------------------------------------------------------------------
// Build
// ------------------------------------------------------------------------------------------------

function bar(cls, ic) {
  const r = el('div', { class: 'mg-vrow ' + cls, html: icon(ic, 12) + '<div class="mg-vbar"><b></b><i></i></div>' });
  return { row: r, fill: r.querySelector('i'), lag: r.querySelector('b') };
}

function ringArc(cls, cx, r) {
  const NS = 'http://www.w3.org/2000/svg';
  const c = document.createElementNS(NS, 'circle');
  c.setAttribute('class', cls);
  c.setAttribute('cx', String(cx));
  c.setAttribute('cy', String(cx));
  c.setAttribute('r', String(r));
  return c;
}

function buildHud() {
  root = el('div', { class: 'mg-hud' });
  root.dataset.mode = S.mode;

  // top-left
  const tl = el('div', { class: 'mg-tl mg-hide-cine' });
  const radarSlot = el('div', { class: 'mg-radar-slot', attrs: { role: 'button', 'aria-label': 'マップを開く' } });
  radarSlot.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
  });
  onTap(radarSlot, () => {
    G.input.press('map');
    G.input.vibrate(8);
  });
  // stamina (right) / oxygen (left) arcs hugging the lower rim of the radar
  const NS = 'http://www.w3.org/2000/svg';
  const ring = document.createElementNS(NS, 'svg');
  ring.setAttribute('class', 'mg-ring');
  ring.setAttribute('viewBox', '0 0 100 100');
  const R = 47;
  const C = 2 * Math.PI * R;
  const arcLen = C * 0.2;
  const mkArc = (cls, rot) => {
    const bg = ringArc('bg', 50, R);
    const fg = ringArc(cls, 50, R);
    for (const c of [bg, fg]) {
      c.setAttribute('transform', 'rotate(' + rot + ' 50 50)');
      c.setAttribute('stroke-dasharray', arcLen.toFixed(2) + ' ' + C.toFixed(2));
      c.style.opacity = '0';
      ring.appendChild(c);
    }
    return { bg, fg };
  };
  const stArc = mkArc('st', 30);
  const oxArc = mkArc('ox', 78);
  radarSlot.appendChild(ring);
  tl.appendChild(radarSlot);
  const vitals = el('div', { class: 'mg-vitals' });
  const hp = bar('hp', 'heart');
  const ar = bar('ar', 'shield');
  vitals.appendChild(hp.row);
  vitals.appendChild(ar.row);
  tl.appendChild(vitals);
  // vehicle block
  const veh = el('div', { class: 'mg-veh' });
  const spd = el('div', { class: 'mg-spd' });
  const spdNum = el('b', { text: '0' });
  spd.appendChild(spdNum);
  spd.appendChild(el('small', { text: 'km/h' }));
  const gear = el('div', { class: 'mg-gear', text: 'N' });
  spd.appendChild(gear);
  veh.appendChild(spd);
  const air = el('div', { class: 'mg-air' });
  const hz = el('div', { class: 'mg-hz', html: '<i></i><b></b>' });
  const altBox = el('div', { class: 'mg-alt' });
  const altNum = el('b', { text: '0 m' });
  const vsNum = el('div', { text: '' });
  const stall = el('span', { class: 'mg-stall', text: '失速' });
  const flaps = el('span', { class: 'mg-flaps' });
  altBox.appendChild(el('div', { text: '高度' }));
  altBox.appendChild(altNum);
  altBox.appendChild(vsNum);
  air.appendChild(hz);
  air.appendChild(altBox);
  spd.appendChild(stall);
  altBox.firstChild.appendChild(document.createTextNode(' '));
  altBox.firstChild.appendChild(flaps);
  veh.appendChild(air);
  const vh = bar('vh', 'wrench');
  const nz = bar('nz', 'nitro');
  veh.appendChild(vh.row);
  veh.appendChild(nz.row);
  tl.appendChild(veh);
  root.appendChild(tl);

  // top-right
  const tr = el('div', { class: 'mg-tr mg-hide-cine' });
  const topbar = el('div', { class: 'mg-topbar' });
  const clock = el('div', { class: 'mg-clock', html: icon('sun', 15) + '<span>08:00</span>' });
  topbar.appendChild(clock);
  const mkBtn = (name, ic, label) => {
    const b = el('button', { class: 'mg-icon-btn', html: icon(ic, 21), attrs: { type: 'button', 'aria-label': label, 'data-btn': name } });
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      G.input.press(name);
      G.input.vibrate(8);
    });
    topbar.appendChild(b);
    return b;
  };
  mkBtn('phone', 'phone', 'スマホ');
  mkBtn('pause', 'pause', 'ポーズ');
  tr.appendChild(topbar);
  const mrow = el('div', { class: 'mg-mrow' });
  const money = el('div', { class: 'mg-money', text: '¥0' });
  mrow.appendChild(money);
  const deltaHost = el('div', { class: 'mg-deltas' });
  for (let i = 0; i < 3; i++) {
    const d = el('div', { class: 'mg-delta' });
    deltaHost.appendChild(d);
    deltas.nodes.push(d);
  }
  mrow.appendChild(deltaHost);
  tr.appendChild(mrow);
  const wanted = el('div', { class: 'mg-wanted none' });
  for (let i = 0; i < 6; i++) wanted.appendChild(el('span', { html: icon('star', 19) }));
  tr.appendChild(wanted);
  const weapon = el('div', { class: 'mg-weapon', html: icon('w_fist', 22) + '<div><div class="wn"></div><div class="wa"></div></div>' });
  tr.appendChild(weapon);
  root.appendChild(tr);

  // flow
  const flow = el('div', { class: 'mg-flow mg-hide-cine mg-hide-panel' });
  const objective = el('div', { class: 'mg-objective mg-hidden' });
  const feed = el('div', { class: 'mg-feed' });
  onTap(objective, () => {
    if (!objective.classList.contains('mini')) return;
    objective.classList.remove('mini');
    objectiveMiniAt = G.time.now + OBJECTIVE_PEEK_S;
  });
  flow.appendChild(objective);
  flow.appendChild(feed);
  root.appendChild(flow);
  // radio popup: its own slot on top of the bottom stack (never pushes the objective), hidden
  // while a big banner holds the stage
  const radio = el('div', { class: 'mg-radio mg-hide-cine mg-hide-panel', html: '<div class="ri">' + icon('radio', 20) + '</div><div style="min-width:0"><div class="rn"></div><div class="rg"></div></div>' });
  root.appendChild(radio);

  // centre
  const vig = el('div', { class: 'mg-vig mg-hide-cine' });
  root.appendChild(vig);
  const xhair = el('div', { class: 'mg-xhair mg-hide-cine mg-hide-panel', html: '<i class="c"></i><i class="u"></i><i class="d"></i><i class="l"></i><i class="r"></i>' });
  root.appendChild(xhair);
  const hitm = el('div', { class: 'mg-hitm', html: '<svg viewBox="0 0 26 26" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M4 4l6 6M22 4l-6 6M4 22l6-6M22 22l-6-6"/></svg>' });
  root.appendChild(hitm);
  const dmgs = el('div', { class: 'mg-dmgs mg-hide-cine' });
  for (let i = 0; i < 6; i++) {
    const d = el('div', {
      class: 'mg-dmg',
      html: '<svg viewBox="0 0 180 180" width="180" height="180"><defs><linearGradient id="mgdg' + i + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff2d55" stop-opacity=".95"/><stop offset="1" stop-color="#ff2d55" stop-opacity="0"/></linearGradient></defs>' +
        '<path d="M48 22 A82 82 0 0 1 132 22 L122 40 A62 62 0 0 0 58 40 Z" fill="url(#mgdg' + i + ')"/></svg>',
    });
    dmgs.appendChild(d);
    dmgPool.push(d);
  }
  root.appendChild(dmgs);

  // banner (persistent node, re-triggered)
  const banner = el('div', { class: 'mg-banner area' });
  banner.style.display = 'none';
  root.appendChild(banner);

  // bottom
  const prompt = el('div', { class: 'mg-prompt mg-hidden mg-hide-panel mg-hide-cine' });
  root.appendChild(prompt);
  const subtitle = el('div', { class: 'mg-sub-line mg-hidden' });
  root.appendChild(subtitle);
  const keys = el('div', { class: 'mg-keys mg-hide-cine mg-hide-panel' });
  root.appendChild(keys);

  ui.layer('hud').appendChild(root);

  fadeNode = el('div', { class: 'mg-fade' });
  ui.layer('overlay').appendChild(fadeNode);

  N = {
    tl, tr, radarSlot, stArc, oxArc, arcLen, arcC: C,
    hp, ar, veh, spdNum, gear, air, hzI: hz.querySelector('i'), altNum, vsNum, stall, flaps, vh, nz,
    clock, clockIcon: clock, clockText: clock.querySelector('span'), money, wanted, weapon,
    weaponName: weapon.querySelector('.wn'), weaponAmmo: weapon.querySelector('.wa'),
    flow, objective, feed, radio, radioName: radio.querySelector('.rn'), radioGenre: radio.querySelector('.rg'),
    vig, xhair, hitm, banner, prompt, subtitle, keys,
  };
}

// ------------------------------------------------------------------------------------------------
// Layout
// ------------------------------------------------------------------------------------------------

/** a docked panel counts while its owner shows it */
function dockOn(d) {
  try {
    if (!d.node.isConnected) return false;
    if (d.visible) return !!d.visible();
    return d.node.style.display !== 'none' && !d.node.classList.contains('mg-hidden');
  } catch (_) {
    return false;
  }
}

function placeDock(d, prop, v) {
  if (d.y === v && d.prop === prop) return;
  d.y = v;
  d.prop = prop;
  d.node.style[prop] = v + 'px';
}

let ro = null;

/**
 * layoutFlow() — the HUD layout model. Runs on resize, HUD mode / controls changes, docked panels
 * showing / hiding and size changes of the measured blocks (never per frame):
 *  - top-left column: radar, vitals, vehicle block;
 *  - top-right column: clock + buttons, money, wanted stars, weapon chip, then the 'right' docks
 *    stacked under its measured bottom (taxi meter, activity race panel / score panel);
 *  - top-centre stage, below the taller column: 'top' docks (stunt combo, result card), then the
 *    flow = objective card + toasts (max TOAST_MAX);
 *  - middle: banners sit under the objective (the objective fades while one cannot fit), then the
 *    activity countdown / splash (`--mg-stage-top`);
 *  - bottom stack, from the controls up: 'bottom' docks (fishing panel), prompt, subtitle, radio
 *    popup, hint card (`--mg-stack-b`).
 */
function layoutFlow() {
  if (!root || !N) return;
  try {
    const r = root.getBoundingClientRect();
    const a = N.tl.getBoundingClientRect();
    const b = N.tr.getBoundingClientRect();
    if (r.height < 1 || (a.height < 1 && b.height < 1)) return; // HUD hidden: keep the last layout
    stage.w = Math.round(r.width);
    stage.h = Math.round(r.height);
    stage.sab = ui.safeInsets ? ui.safeInsets().bottom || 0 : 0;
    const vars = ui.root || root;
    // right column: docks stack under the measured bottom of the top-right cluster
    let y = Math.round(b.bottom - r.top + 8);
    if (y !== stage.trBottom) {
      stage.trBottom = y;
      setVar(vars, '--mg-tr-b', y + 'px');
    }
    let colBottom = b.bottom - r.top;
    for (let i = 0; i < docks.length; i++) {
      const d = docks[i];
      if (d.slot !== 'right' || !dockOn(d)) continue;
      placeDock(d, 'top', y);
      const hh = d.node.offsetHeight;
      if (hh > 0) {
        colBottom = y + hh;
        y += hh + 6;
      }
    }
    // top-centre stage starts below the taller column (baseTop: without the right docks)
    stage.baseTop = Math.round(Math.max(a.bottom - r.top, b.bottom - r.top) + 10);
    let top = Math.round(Math.max(a.bottom - r.top, colBottom) + 10);
    for (let i = 0; i < docks.length; i++) {
      const d = docks[i];
      if (d.slot !== 'top' || !dockOn(d)) continue;
      placeDock(d, 'top', top);
      const hh = d.node.offsetHeight;
      if (hh > 0) top += hh + 8;
    }
    if (top !== stage.top || !S.flowSet) {
      S.flowSet = true;
      stage.top = top;
      setVar(root, '--mg-flow-top', top + 'px');
    }
  } catch (_) {
    /* ignore */
  }
  layoutStage();
}

/**
 * layoutStage() — middle + bottom of the layout model (see layoutFlow): objective bottom, bottom
 * stack (bottom docks → prompt → subtitle → radio → hint), banner slot and objective yield.
 * Cheap enough for show / hide events (a handful of rect reads), never called per frame.
 */
function layoutStage() {
  if (!root || !N) return;
  try {
    const r = root.getBoundingClientRect();
    if (r.height < 1) return;
    const H = r.height;
    const vars = ui.root || root;
    // layout revision: free-floating owners (job chip) re-place themselves when it changes
    stage.rev = (stage.rev | 0) + 1;
    const objOn = !N.objective.classList.contains('mg-hidden');
    let objB = stage.top - 6;
    if (objOn) {
      const o = N.objective.getBoundingClientRect();
      if (o.height > 0) {
        stage.objTop = Math.round(o.top - r.top);
        objB = o.bottom - r.top;
      }
    }
    stage.objBottom = objOn ? Math.round(objB) : 0;
    const free = Math.round(objB + 12);
    // ---- bottom stack
    const ch = G.touch && G.touch.clusterHeight > 0 ? G.touch.clusterHeight : 0;
    const base = ch > 0 ? ch : (stage.sab || 0) + (S.keysH > 0 ? S.keysH : 16);
    let bx = 0;
    for (let i = 0; i < docks.length; i++) {
      const d = docks[i];
      if (d.slot !== 'bottom' || !dockOn(d)) continue;
      placeDock(d, 'bottom', Math.round(base + 8 + bx));
      const hh = d.node.offsetHeight;
      if (hh > 0) bx += hh + 8;
    }
    if (bx !== S.botX) {
      S.botX = bx;
      setVar(vars, '--mg-bot-x', bx + 'px');
    }
    let stackTop = H - base - bx;
    if (!N.prompt.classList.contains('mg-hidden')) {
      const pr = N.prompt.getBoundingClientRect();
      if (pr.height > 0) stackTop = Math.min(stackTop, pr.top - r.top);
    }
    if (!N.subtitle.classList.contains('mg-hidden')) {
      const sr = N.subtitle.getBoundingClientRect();
      if (sr.height > 0) stackTop = Math.min(stackTop, sr.top - r.top);
    }
    stackTop = Math.round(stackTop);
    stage.stackTop = stackTop;
    if (stackTop !== S.stackTop) {
      S.stackTop = stackTop;
      setVar(vars, '--mg-stack-top', stackTop + 'px');
    }
    const radioB = Math.round(H - stackTop + 8);
    if (radioB !== S.radioB) {
      S.radioB = radioB;
      setVar(root, '--mg-radio-b', radioB + 'px');
    }
    // hint cards sit on top of the stack (above the radio popup while it shows)
    const radioH = N.radio.classList.contains('on') && !root.classList.contains('mg-big') ? N.radio.offsetHeight + 8 : 0;
    const hintB = radioB + 2 + radioH;
    if (hintB !== S.hintB) {
      S.hintB = hintB;
      setVar(vars, '--mg-stack-b', hintB + 'px');
    }
    // toasts: as many as fit (≤ TOAST_MAX, ~50 px each) between the objective and the top of the
    // bottom stack / radio popup; with no room they wait in the queue (pumpToasts)
    const room = stackTop - 8 - radioH - (objOn ? objB + 6 : stage.top);
    S.maxToasts = Math.max(0, Math.min(TOAST_MAX, Math.floor((room + 6) / 50)));
    // ---- middle stage: banner under the objective, then the 'mid' docks (activity countdown /
    // splash) under the banner, all above the bottom stack. When they cannot fit: 1) the objective
    // card yields (fades) for the moment, 2) the right / top docks yield too and the stage starts
    // under the bare top clusters, 3) the mid docks are clamped above the bottom stack.
    let midH = 0;
    for (let i = 0; i < docks.length; i++) {
      const d = docks[i];
      if (d.slot !== 'mid' || !dockOn(d)) continue;
      const hh = d.node.offsetHeight;
      if (hh > 0) midH += (midH ? 8 : 0) + hh;
    }
    const banOn = N.banner.style.display !== 'none';
    const st = bannerStyle;
    const bh = banOn ? N.banner.offsetHeight : 0;
    const pad = !banOn ? 0 : st === 'area' ? 6 : 22; // the skewed band reaches ~20 px beyond the text
    const gapB = !banOn ? 0 : st === 'area' ? 8 : 24; // banner → countdown
    const pref = banOn ? Math.round(H * (st === 'area' ? 0.39 : st === 'down' || st === 'busted' ? 0.4 : 0.34)) : Math.round(H * 0.3);
    const need = bh + (midH ? gapB + midH : 0);
    const stageBot = stackTop - radioH; // the radio popup (when it shows) tops the bottom stack
    // room for a district (area) banner under the objective: area names never make the objective
    // yield, they wait for room instead (banner / update loop)
    stage.areaSpace = Math.round(stageBot - 10 - (free + 6));
    const lim = stageBot - (midH ? 8 : pad + 4);
    let yieldObj = false;
    let yieldDocks = false;
    stage.bannerTop = 0;
    stage.bannerBottom = 0;
    let top = Math.max(pref, free + pad);
    if (need > 0 && top + need > lim) {
      yieldObj = objOn;
      top = Math.max((objOn ? stage.top : free) + pad, Math.min(pref, lim - need));
      if (top + need > lim && stage.baseTop > 0 && stage.baseTop < stage.top) {
        yieldDocks = true;
        top = Math.max(stage.baseTop + pad, Math.min(pref, lim - need));
      }
    }
    top = Math.round(top);
    if (banOn) {
      if (top !== S.banTop) {
        S.banTop = top;
        N.banner.style.top = top + 'px';
      }
      stage.bannerTop = top;
      stage.bannerBottom = top + bh;
      // a district name that no longer fits (a subtitle / prompt arrived under tall vehicle
      // controls on a small screen) ends now instead of sitting under the text
      if (st === 'area' && bannerExpire > 0 && top + bh > stageBot - 2) bannerExpire = Math.min(bannerExpire, G.time.now);
    }
    if (yieldObj !== S.objYield) {
      S.objYield = yieldObj;
      root.classList.toggle('mg-obj-yield', yieldObj);
    }
    if (yieldDocks !== S.dockYield) {
      S.dockYield = yieldDocks;
      for (let i = 0; i < docks.length; i++) if (docks[i].slot === 'right' || docks[i].slot === 'top') docks[i].node.classList.toggle('mg-dock-yield', yieldDocks);
    }
    // first free y of the middle stage: under the objective and banner (`--mg-stage-top`)
    const base0 = yieldDocks ? stage.baseTop : yieldObj ? stage.top : free;
    const mid = Math.round(banOn ? Math.max(base0, top + bh + gapB) : Math.max(base0, midH ? top : base0));
    stage.free = mid;
    if (mid !== S.midTop) {
      S.midTop = mid;
      setVar(vars, '--mg-stage-top', mid + 'px');
    }
    // mid docks stack from there, never into the bottom stack
    let my = midH ? Math.min(mid, stageBot - 8 - midH) : mid;
    for (let i = 0; i < docks.length; i++) {
      const d = docks[i];
      if (d.slot !== 'mid' || !dockOn(d)) continue;
      placeDock(d, 'top', Math.round(my));
      const hh = d.node.offsetHeight;
      if (hh > 0) my += hh + 8;
    }
  } catch (_) {
    /* ignore */
  }
  // free-floating owners (the job chip) re-place themselves against the new layout
  if (G.events && G.events.emit) G.events.emit('hud:layout', stage);
}

/**
 * dock(node, {slot = 'right' | 'top' | 'mid' | 'bottom', order = 0, visible()}) → undock function.
 * Lets the HUD lay out a panel owned by another module (it keeps its own horizontal placement; the
 * HUD writes `top` — or `bottom` for the bottom slot — in css px of the full-frame layers). 'mid'
 * docks (activity countdown / splash) stack under the banner and make room for themselves. Call
 * `G.hud.relayout()` after showing / hiding it unless it toggles `display` (size changes are
 * observed). `visible()` overrides the default test (`display != none` and no `mg-hidden`).
 */
function dock(node, opts) {
  if (!node || !node.style) return () => {};
  undock(node, true);
  const o = opts || {};
  const slot = o.slot === 'top' || o.slot === 'bottom' || o.slot === 'mid' ? o.slot : 'right';
  docks.push({ node, slot, order: Number(o.order) || 0, visible: typeof o.visible === 'function' ? o.visible : null, y: NaN, prop: '' });
  if (S.dockYield && (slot === 'right' || slot === 'top')) node.classList.add('mg-dock-yield');
  docks.sort((p, q) => p.order - q.order);
  if (ro) {
    try {
      ro.observe(node);
    } catch (_) {
      /* ignore */
    }
  }
  layoutFlow();
  return () => undock(node);
}

/** undock(node) — stops laying out a docked panel (its last position stays). */
function undock(node, quiet) {
  for (let i = docks.length - 1; i >= 0; i--) {
    if (docks[i].node !== node) continue;
    docks.splice(i, 1);
    node.classList.remove('mg-dock-yield');
    if (ro) {
      try {
        ro.unobserve(node);
      } catch (_) {
        /* ignore */
      }
    }
  }
  if (!quiet) layoutFlow();
}

// ------------------------------------------------------------------------------------------------
// Refresh (8 Hz) and fast (per frame) updates
// ------------------------------------------------------------------------------------------------

function setBar(b, v, key) {
  if (Math.abs(v - S[key]) < 0.004) return false;
  const up = v > S[key];
  S[key] = v;
  b.fill.style.transform = 'scaleX(' + v.toFixed(3) + ')';
  // damage "lag" bar: drops slowly after a hit, follows instantly when healing
  b.lag.style.transitionDuration = up ? '0s' : '';
  b.lag.style.transform = 'scaleX(' + v.toFixed(3) + ')';
  return true;
}

function setArc(arc, v, onKey, valKey, show) {
  if (show !== S[onKey]) {
    S[onKey] = show;
    arc.bg.style.opacity = show ? '1' : '0';
    arc.fg.style.opacity = show ? '1' : '0';
  }
  if (!show) return;
  if (Math.abs(v - S[valKey]) < 0.01) return;
  S[valKey] = v;
  const len = N.arcLen * Math.max(0, Math.min(1, v));
  arc.fg.setAttribute('stroke-dasharray', len.toFixed(2) + ' ' + N.arcC.toFixed(2));
}

function refreshHud() {
  const p = G.player;
  const maxHp = p && p.maxHealth > 0 ? p.maxHealth : 100;
  const hp = p && typeof p.health === 'number' ? Math.max(0, Math.min(1, p.health / maxHp)) : 1;
  setBar(N.hp, hp, 'hp');
  const low = hp < 0.3 && hp > 0;
  if (low !== S.hpLow) {
    S.hpLow = low;
    N.hp.row.classList.toggle('low', low);
  }
  const maxAr = p && p.maxArmor > 0 ? p.maxArmor : 100;
  const ar = p && typeof p.armor === 'number' ? Math.max(0, Math.min(1, p.armor / maxAr)) : 0;
  setBar(N.ar, ar, 'ar');
  const arEmpty = ar <= 0.001;
  if (arEmpty !== S.arEmpty) {
    S.arEmpty = arEmpty;
    N.ar.row.classList.toggle('empty', arEmpty);
  }
  const st = p && typeof p.stamina === 'number' ? p.stamina : 1;
  setArc(N.stArc, st, 'stOn', 'st', st < 0.985 && S.mode === 'foot');
  const ox = p && typeof p.oxygen === 'number' ? p.oxygen : 1;
  setArc(N.oxArc, ox, 'oxOn', 'ox', ox < 0.985 || (p && p.underwater === true));

  // low-health vignette
  const vig = hp > 0 && hp < 0.35 ? Math.round(((0.35 - hp) / 0.35) * 10) / 10 + 0.2 : 0;
  if (vig !== S.vig) {
    S.vig = vig;
    N.vig.style.opacity = String(Math.min(1, vig));
    const on = vig > 0;
    if (on !== S.vigOn) {
      S.vigOn = on;
      N.vig.classList.toggle('on', on);
    }
  }

  // money target (the display counts towards it every frame)
  const money = G.economy && typeof G.economy.money === 'number' ? G.economy.money : 0;
  if (money !== S.moneyTarget) {
    S.moneyTarget = money;
    if (!Number.isFinite(S.moneyShown) || G.flags.test) S.moneyShown = money;
  }

  // wanted
  const pol = G.police;
  const wanted = pol && typeof pol.level === 'number' ? Math.max(0, Math.min(6, Math.round(pol.level))) : 0;
  if (wanted !== S.wanted) {
    const up = wanted > S.wanted && S.wanted >= 0;
    S.wanted = wanted;
    N.wanted.classList.toggle('none', wanted <= 0);
    const stars = N.wanted.children;
    for (let i = 0; i < stars.length; i++) stars[i].classList.toggle('on', i < wanted);
    if (up) restartAnim(N.wanted, 'bump');
  }
  const wstate = wanted > 0 && pol ? (pol.state === 'search' ? 'search' : 'pursuit') : '';
  if (wstate !== S.wantedState) {
    S.wantedState = wstate;
    N.wanted.classList.toggle('search', wstate === 'search');
    N.wanted.classList.toggle('pursuit', wstate === 'pursuit');
  }

  // clock + weather
  const h = G.time.hour;
  const hh = Math.floor(h) % 24;
  const mm = Math.floor((h - Math.floor(h)) * 60);
  const clock = S.clock24 ? (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm : (hh < 12 ? '午前' : '午後') + (hh % 12 === 0 ? 12 : hh % 12) + ':' + (mm < 10 ? '0' : '') + mm;
  if (clock !== S.clock) {
    S.clock = clock;
    N.clockText.textContent = clock;
  }
  const night = h < 5.5 || h >= 18.75;
  const wk = weatherIcon(G.weather && G.weather.current, night);
  if (wk !== S.weather) {
    S.weather = wk;
    N.clock.firstChild.outerHTML = icon(wk, 15);
  }

  // weapon chip
  const inv = G.inventory;
  const wid = inv && inv.current ? inv.current : 'fist';
  const def = G.weapons && G.weapons.get ? G.weapons.get(wid) : null;
  let ammo = '';
  if (inv && typeof inv.ammo === 'function') {
    const a = inv.ammo(wid);
    const clip = typeof inv.clip === 'function' ? inv.clip(wid) : null;
    ammo = a === Infinity || !(def && def.ammo > 0) ? '' : Number.isFinite(clip) && clip !== null ? clip + ' / ' + Math.max(0, a - clip) : String(a);
  }
  const wkey = wid + '|' + ammo;
  if (wkey !== S.weapon) {
    const changedWeapon = S.weapon.split('|')[0] !== wid;
    S.weapon = wkey;
    if (changedWeapon) {
      N.weapon.firstChild.outerHTML = icon(weaponIcon(wid, def && def.icon), 22);
      N.weaponName.textContent = def && (def.shortName || def.name) ? def.shortName || def.name : '素手';
      S.weaponUntil = G.time.now + 3;
    }
    N.weaponAmmo.textContent = ammo;
    N.weaponAmmo.classList.toggle('empty', ammo === '0');
  }
  const wOn = S.mode === 'foot' && (wid !== 'fist' || G.time.now < S.weaponUntil);
  if (wOn !== S.weaponOn) {
    S.weaponOn = wOn;
    N.weapon.classList.toggle('on', wOn);
  }

  // timed elements
  const now = G.time.now;
  if (radioExpire > 0 && now >= radioExpire) {
    radioExpire = 0;
    N.radio.classList.remove('on');
    layoutStage();
  }
  if (objectiveMiniAt > 0 && now >= objectiveMiniAt && !ui.panelOpen) {
    objectiveMiniAt = 0;
    N.objective.classList.add('mini');
    layoutFlow();
  }
  if (subtitleExpire > 0 && now >= subtitleExpire) {
    subtitleExpire = 0;
    ui.subtitle(null);
  }
  if (keysTimer > 0 && now >= keysTimer) {
    keysTimer = 0;
    N.keys.classList.add('dim');
    root.style.setProperty('--mg-keys-h', '6px');
    S.keysH = 6;
    layoutStage();
  }
}

function restartAnim(node, cls) {
  node.classList.remove(cls);
  void node.offsetWidth;
  node.classList.add(cls);
}

/** quaternion → (pitch, roll) of a +Z-forward model */
function attitude(q, out) {
  const qx = q.x;
  const qy = q.y;
  const qz = q.z;
  const qw = q.w;
  // forward (0,0,1)
  let tx = 2 * qy;
  let ty = -2 * qx;
  let tz = 0;
  const fy = qw * ty + qz * tx - qx * tz;
  // right (1,0,0) — the model's +X is its left side (facing +Z), so the right wing is −X
  tx = 0;
  ty = 2 * qz;
  tz = -2 * qy;
  const ly = qw * ty + qz * tx - qx * tz;
  out.pitch = Math.asin(Math.max(-1, Math.min(1, fy)));
  out.roll = Math.asin(Math.max(-1, Math.min(1, ly)));
  return out;
}
const _att = { pitch: 0, roll: 0 };

function vehicleHud() {
  const p = G.player;
  const v = p && p.vehicle;
  if (!v) return;
  const vc = v.def && v.def.class === 'bicycle' ? 'bicycle' : '';
  if (vc !== S.vclass) {
    S.vclass = vc;
    if (root) root.dataset.vclass = vc;
  }
  const t = v.telemetry || null;
  const kmh = t && Number.isFinite(t.kmh) ? Math.abs(t.kmh) : Math.abs(v.speed || 0) * 3.6;
  const sp = String(Math.round(kmh));
  if (sp !== S.spd) {
    S.spd = sp;
    N.spdNum.textContent = sp;
  }
  let gear = t && t.gear !== undefined && t.gear !== null ? String(t.gear) : (v.speed || 0) < -0.5 ? 'R' : kmh < 1 ? 'N' : 'D';
  if (gear === '-1') gear = 'R';
  else if (gear === '0') gear = 'N';
  if (gear !== S.gear) {
    S.gear = gear;
    N.gear.textContent = gear;
    N.gear.classList.toggle('r', gear === 'R');
  }
  const maxH = v.maxHealth > 0 ? v.maxHealth : 1000;
  const vh = Math.max(0, Math.min(1, (typeof v.health === 'number' ? v.health : maxH) / maxH));
  setBar(N.vh, vh, 'vh');
  const vlow = vh < 0.3;
  if (vlow !== S.vhLow) {
    S.vhLow = vlow;
    N.vh.row.classList.toggle('low', vlow);
  }
  const vhud = v.hud && typeof v.hud === 'object' ? v.hud : null;
  const boost = vhud && Number.isFinite(vhud.boost) ? vhud.boost : t && Number.isFinite(t.boost) ? t.boost : 0;
  setBar(N.nz, boost, 'nz');
  const bOn = !!(t && t.boosting);
  if (bOn !== S.nzOn) {
    S.nzOn = bOn;
    N.nz.row.classList.toggle('on', bOn);
  }
  if (S.mode === 'aircraft') {
    const alt = vhud && Number.isFinite(vhud.altitude) ? vhud.altitude : t && Number.isFinite(t.altitude) ? t.altitude : v.pos ? v.pos.y : 0;
    const altS = Math.round(alt) + ' m';
    if (altS !== S.alt) {
      S.alt = altS;
      N.altNum.textContent = altS;
    }
    const vy = vhud && Number.isFinite(vhud.vspeed) ? vhud.vspeed : v.velocity ? v.velocity.y : 0;
    const vs = (vy >= 0 ? '↑ ' : '↓ ') + Math.abs(vy).toFixed(1) + ' m/s';
    if (vs !== S.vs) {
      S.vs = vs;
      N.vsNum.textContent = vs;
    }
    if (v.quat) {
      attitude(v.quat, _att);
      const pitchPx = Math.max(-18, Math.min(18, _att.pitch * 40));
      const hz = 'translateY(' + pitchPx.toFixed(1) + 'px) rotate(' + ((-_att.roll * 180) / Math.PI).toFixed(1) + 'deg)';
      if (hz !== S.hz) {
        S.hz = hz;
        N.hzI.style.transform = hz;
      }
    }
    const airborne = t ? t.airborne !== false && !(t.agl < 1) : !v.grounded;
    const stallKmh = v.def && v.def.stallSpeed > 0 ? v.def.stallSpeed * 3.6 : 110;
    const stall = vhud && typeof vhud.stall === 'boolean' ? vhud.stall : v.inputContext === 'plane' && airborne && kmh < stallKmh && kmh > 3;
    if (stall !== S.stall) {
      S.stall = stall;
      N.stall.classList.toggle('on', stall);
    }
    // flaps (planes): 0..1 or a notch count
    const fl = vhud && Number.isFinite(vhud.flaps) && vhud.flaps > 0.01 ? (vhud.flaps <= 1 ? 'FLAP ' + Math.round(vhud.flaps * 100) + '%' : 'FLAP ' + Math.round(vhud.flaps)) : '';
    if (fl !== S.flaps) {
      S.flaps = fl;
      N.flaps.textContent = fl;
      N.flaps.classList.toggle('on', !!fl);
    }
  }
}

function crosshair() {
  const p = G.player;
  const aiming = !!(p && p.aiming && S.mode === 'foot' && !ui.panelOpen);
  if (aiming !== S.xOn) {
    S.xOn = aiming;
    N.xhair.classList.toggle('on', aiming);
  }
  if (!aiming) {
    S.bloom = 0;
    return;
  }
  const wid = G.inventory && G.inventory.current;
  const def = wid && G.weapons && G.weapons.get ? G.weapons.get(wid) : null;
  const melee = !def || def.type === 'melee';
  if (melee !== S.xMelee) {
    S.xMelee = melee;
    N.xhair.classList.toggle('melee', melee);
  }
  const vel = p.velocity;
  const moving = vel ? Math.min(1, Math.hypot(vel.x, vel.z) / 6) : 0;
  const base = def && def.spread > 0 ? def.spread * 260 : 2;
  const gap = Math.round((5 + base + moving * 7 + S.bloom * 10) * 2) / 2;
  if (gap !== S.xGap) {
    S.xGap = gap;
    setVar(N.xhair, '--g', gap + 'px');
  }
  const lock = !!(p.aimTarget && p.aimTarget.alive !== false);
  if (lock !== S.xLock) {
    S.xLock = lock;
    N.xhair.classList.toggle('lock', lock);
  }
}

function tickMoney(rdt) {
  const target = S.moneyTarget;
  if (!Number.isFinite(target)) return;
  let shown = S.moneyShown;
  if (!Number.isFinite(shown)) shown = target;
  if (shown !== target) {
    const d = target - shown;
    const step = d * Math.min(1, rdt * 7);
    shown = Math.abs(d) < 1 || Math.abs(step) < 0.5 ? target : shown + step;
    S.moneyShown = shown;
  }
  const txt = formatYen(Math.round(shown));
  if (txt !== S.moneyText) {
    S.moneyText = txt;
    N.money.textContent = txt;
  }
  const ticking = shown !== target;
  if (ticking !== S.moneyTick) {
    S.moneyTick = ticking;
    N.money.classList.toggle('tick', ticking);
  }
}

// ------------------------------------------------------------------------------------------------
// Feed
// ------------------------------------------------------------------------------------------------

function showToast(t) {
  const node = el('div', { class: 'mg-toast ' + t.type });
  node.innerHTML = '<div class="ti">' + icon(t.icon, 18) + '</div><div class="tt">' + esc(t.text) + (t.sub ? '<div class="ts">' + esc(t.sub) + '</div>' : '') + '</div><b class="tn"></b>';
  N.feed.appendChild(node);
  const rec = { node, expire: G.time.now + t.duration, out: 0, text: t.text, spec: t, countNode: node.querySelector('.tn') };
  toasts.push(rec);
  if (t.count > 1) rec.countNode.textContent = '×' + t.count;
  lastToastAt = G.time.now;
}

function pumpToasts() {
  const now = G.time.now;
  // while a banner holds the stage (or a panel covers the HUD) the feed is hidden: visible toasts
  // keep their time and queued ones wait
  const held = bannerExpire > 0 || bannerOutAt > 0 || !!ui.panelOpen || feedHolds.size > 0;
  for (let i = toasts.length - 1; i >= 0; i--) {
    const t = toasts[i];
    if (held && !t.out) {
      t.expire += G.time.realDt || 0;
      continue;
    }
    if (t.out > 0) {
      if (now >= t.out || G.flags.test) {
        t.node.remove();
        toasts.splice(i, 1);
      }
    } else if (now >= t.expire) {
      t.out = now + 0.3;
      t.node.classList.add('out');
    }
  }
  let live = 0;
  for (let i = 0; i < toasts.length; i++) if (!toasts[i].out) live++;
  const max = Math.min(TOAST_MAX, S.maxToasts === undefined ? TOAST_MAX : S.maxToasts);
  // the room shrank (vehicle HUD / controls grew): hand the newest extras back to the queue
  for (let i = toasts.length - 1; i >= 0 && live > max; i--) {
    const t = toasts[i];
    if (t.out) continue;
    t.node.remove();
    toasts.splice(i, 1);
    t.spec.duration = Math.max(1.5, t.expire - now);
    toastQueue.unshift(t.spec);
    live--;
  }
  // staggered: one new toast per TOAST_GAP s so a burst (death, respawn) reads one by one
  if (!held && toastQueue.length && live < max && (now - lastToastAt >= TOAST_GAP || now < lastToastAt)) {
    showToast(toastQueue.shift());
    live++;
  }
}

function moneyDelta(delta) {
  if (!N || !Number.isFinite(delta) || Math.abs(delta) < 1) return;
  const now = G.time.now;
  let node = deltas.node;
  if (node && now - deltas.at < 0.7 && Math.sign(delta) === Math.sign(deltas.sum)) deltas.sum += delta;
  else {
    node = deltas.nodes[deltas.i++ % deltas.nodes.length];
    deltas.node = node;
    deltas.sum = delta;
  }
  deltas.at = now;
  node.textContent = (deltas.sum > 0 ? '+' : '−') + formatYen(Math.abs(Math.round(deltas.sum)));
  node.classList.toggle('neg', deltas.sum < 0);
  if (node.animate && !G.flags.test) {
    node.animate(
      [
        { opacity: 0, transform: 'translateY(4px) scale(.9)' },
        { opacity: 1, transform: 'translateY(0) scale(1)', offset: 0.12 },
        { opacity: 1, transform: 'translateY(8px)', offset: 0.75 },
        { opacity: 0, transform: 'translateY(14px)' },
      ],
      { duration: 1800, easing: 'ease-out' }
    );
  }
}

function damageArc(dir) {
  // dir: direction the damage travelled (source → player); the source lies at −dir
  if (!N || !dir) return;
  const cam = G.camera;
  if (cam && cam.matrixWorld) {
    const m = cam.matrixWorld.elements;
    _fwd.x = -m[8];
    _fwd.z = -m[10];
  } else if (G.player) {
    _fwd.x = Math.sin(G.player.yaw || 0);
    _fwd.z = Math.cos(G.player.yaw || 0);
  }
  const fl = Math.hypot(_fwd.x, _fwd.z) || 1;
  const fx = _fwd.x / fl;
  const fz = _fwd.z / fl;
  const sx = -dir.x;
  const sz = -dir.z;
  if (sx * sx + sz * sz < 1e-6) return;
  // screen right of a camera looking along f is (−fz, fx)
  const ang = Math.atan2(sx * -fz + sz * fx, sx * fx + sz * fz);
  const node = dmgPool[dmgIndex++ % dmgPool.length];
  node.style.transform = 'rotate(' + ((ang * 180) / Math.PI).toFixed(1) + 'deg)';
  if (node.animate && !G.flags.test) node.animate([{ opacity: 1 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }], { duration: 1300, easing: 'ease-out' });
  else node.style.opacity = '0.9';
}

function hitMarker(kill) {
  if (!N) return;
  N.hitm.classList.toggle('kill', !!kill);
  if (N.hitm.animate && !G.flags.test) {
    N.hitm.animate(
      [
        { opacity: 1, transform: 'scale(' + (kill ? 1.5 : 1.2) + ') rotate(0deg)' },
        { opacity: 1, transform: 'scale(1)', offset: 0.35 },
        { opacity: 0, transform: 'scale(.9)' },
      ],
      { duration: kill ? 520 : 300, easing: 'ease-out' }
    );
  }
  S.bloom = Math.min(1, S.bloom + 0.2);
}

// ------------------------------------------------------------------------------------------------
// Key hints (desktop)
// ------------------------------------------------------------------------------------------------

const KEYS = {
  foot: [['WASD', '移動'], ['Space', 'ジャンプ'], ['Shift', 'ダッシュ'], ['E', '調べる'], ['F', '乗る'], ['右クリック', '構える'], ['Q', '武器'], ['M', 'マップ'], ['Tab', 'スマホ'], ['Esc', 'ポーズ']],
  ground: [['W / S', 'アクセル / ブレーキ'], ['A / D', 'ハンドル'], ['Space', 'ドリフト'], ['Shift', 'ニトロ'], ['H', 'ホーン'], ['N', 'ラジオ'], ['V', '視点'], ['F', '降りる']],
  air: [['W / S', 'ピッチ'], ['A / D', 'ロール'], ['Q / E', 'ヨー'], ['Shift', '上昇 / 加速'], ['Ctrl', '下降 / 減速'], ['F', '降りる']],
  passenger: [['マウス', '見回す'], ['J', '撃つ'], ['Q', '武器'], ['N', 'ラジオ'], ['V', '視点'], ['F', '降りる']],
};

function keyHints(ctx) {
  if (!N) return;
  if (G.input.isTouch) {
    root.style.removeProperty('--mg-keys-h');
    S.keysH = 0;
    return;
  }
  const set = ctx === 'heli' || ctx === 'plane' ? KEYS.air : ctx === 'car' || ctx === 'bike' || ctx === 'boat' || ctx === 'tank' ? KEYS.ground : ctx === 'passenger' ? KEYS.passenger : ctx === 'foot' ? KEYS.foot : null;
  if (!set) {
    N.keys.classList.add('mg-hidden');
    root.style.setProperty('--mg-keys-h', '6px');
    S.keysH = 6;
    layoutStage();
    return;
  }
  N.keys.classList.remove('mg-hidden');
  N.keys.innerHTML = set.map((k) => '<span><kbd>' + esc(k[0]) + '</kbd>' + esc(k[1]) + '</span>').join('');
  N.keys.classList.remove('dim');
  keysTimer = G.time.now + 14;
  // one measurement per context change (never per frame): lift prompt / subtitles above the strip
  S.keysH = N.keys.offsetHeight + 14;
  root.style.setProperty('--mg-keys-h', S.keysH + 'px');
  layoutStage();
}

// ------------------------------------------------------------------------------------------------
// G.ui API (§18 + addenda)
// ------------------------------------------------------------------------------------------------

/** the fade transition itself (G.ui.fade) */
function fadeNow(toBlack, seconds) {
  const secs = G.flags.test ? 0 : Math.max(0, seconds);
  fadeNode.style.transitionDuration = secs + 's';
  fadeNode.classList.toggle('on', !!toBlack);
  void fadeNode.offsetWidth;
  fadeNode.style.opacity = toBlack ? '1' : '0';
  ui.faded = !!toBlack;
  if (secs === 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, secs * 1000 + 30));
}

const api = {
  /**
   * notify(text, {icon, type='info', duration=3.5, sub}) — toast in the notification feed under the
   * top HUD clusters. type: 'info' | 'good' | 'bad' | 'money' | 'hint'. Up to 2–4 are shown at
   * once (by screen height), the rest queue. A notification with `icon: 'radio'` is shown in the
   * radio popup instead.
   * @param {string} text
   * @param {{icon?: string, type?: string, duration?: number, sub?: string}} [opts]
   */
  notify(text, opts) {
    if (!N || text === undefined || text === null || text === '') return;
    const o = opts || {};
    if (o.icon === 'radio') {
      showRadio(String(text).replace(/^ラジオ[:：]\s*/, ''), o.sub || '');
      return;
    }
    const type = o.type || 'info';
    const t = {
      text: String(text),
      sub: o.sub || '',
      type,
      icon: o.icon && ICONS[o.icon] ? o.icon : type === 'good' ? 'check' : type === 'bad' ? 'warning' : type === 'money' ? 'yen' : type === 'hint' ? 'help' : 'info',
      duration: o.duration > 0 ? o.duration : type === 'hint' ? 6 : 3.5,
    };
    // duplicates merge: on screen → refresh + ×n, queued → counted once
    for (let i = 0; i < toasts.length; i++) {
      const v = toasts[i];
      if (v.out || v.text !== t.text) continue;
      v.expire = G.time.now + t.duration;
      v.spec.count = (v.spec.count || 1) + 1;
      v.countNode.textContent = '×' + v.spec.count;
      return;
    }
    for (let i = 0; i < toastQueue.length; i++) {
      const q = toastQueue[i];
      if (q.text !== t.text) continue;
      q.count = (q.count || 1) + 1;
      q.duration = Math.max(q.duration, t.duration);
      return;
    }
    notifyEvent.text = t.text;
    notifyEvent.sub = t.sub;
    notifyEvent.type = type;
    notifyEvent.icon = t.icon;
    G.events.emit('ui:notify', notifyEvent);
    toastQueue.push(t);
    while (toastQueue.length > 8) toastQueue.shift();
    pumpToasts();
    if (G.audio && o.sound !== false) G.audio.play(type === 'bad' ? 'ui_error' : 'ui_notify', { volume: 0.4 });
  },

  /**
   * banner(title | null, subtitle?, {style='area', duration=3, kicker}) — big animated announcement.
   * style: 'area' (district entry) | 'mission' | 'activity' (races, minigames) | 'pass' | 'fail' |
   * 'down' | 'busted'. `kicker` is the small label above the title (defaults: ミッション開始 /
   * アクティビティ / 失敗; none for 'area' and 'pass'). The banner takes the slot under the
   * objective card (the card fades while both cannot fit); toasts, the radio popup (not for 'area')
   * and speech bubbles step aside while it shows. Area banners wait while another banner, a hold
   * (`holdAreaBanners`, e.g. a race countdown), a panel is up or there is no room under the
   * objective, then show if still fresh (latest wins). `banner(null)` dismisses
   * the current banner early.
   */
  banner(title, subtitle, opts) {
    if (!N) return;
    if (title === null || title === undefined || title === false) {
      if (bannerExpire > 0) bannerExpire = Math.min(bannerExpire, G.time.now);
      return;
    }
    const o = opts || {};
    const style = o.style || 'area';
    if (style === 'area' && (areaHeld() || !areaFits(subtitle))) {
      pendingArea = { title, sub: subtitle, opts: o, t: G.time.now };
      return;
    }
    if (style === 'area') pendingArea = null;
    const b = N.banner;
    let kick = o.kicker !== undefined ? o.kicker : style === 'mission' ? 'ミッション開始' : style === 'activity' ? 'アクティビティ' : style === 'fail' ? '失敗' : '';
    if (kick === title) kick = '';
    let html = '';
    if (style !== 'area') html += '<div class="band"></div>';
    if (kick) html += '<div class="bk">' + esc(kick) + '</div>';
    html += '<div class="bt">' + esc(title) + '</div>';
    if (style === 'area') html += '<div class="bl"></div>';
    if (subtitle) html += '<div class="bs">' + esc(subtitle) + '</div>';
    b.className = 'mg-banner ' + style + ' mg-hide-cine';
    if (style === 'down' || style === 'busted' || style === 'pass' || style === 'fail') b.classList.remove('mg-hide-cine');
    b.innerHTML = html;
    b.style.display = '';
    b.style.animation = 'none';
    void b.offsetWidth;
    b.style.animation = '';
    const dur = o.duration > 0 ? o.duration : 3;
    bannerExpire = G.time.now + dur;
    bannerOutAt = 0;
    bannerStyle = style;
    S.banTop = -1;
    // any banner hides the toast feed; big moments (everything but area names) also hide the
    // radio popup
    root.classList.add('mg-ban');
    root.classList.toggle('mg-big', style !== 'area');
    layoutStage();
  },

  /**
   * holdAreaBanners(key, on) — while any key is held, area banners wait (latest one shown when
   * released, if still fresh). Activity countdowns / intros use it.
   */
  holdAreaBanners(key, on) {
    if (!key) return;
    if (on) areaHolds.add(key);
    else areaHolds.delete(key);
  },

  /**
   * holdFeed(key, on) — while any key is held the toast feed steps aside like during a banner
   * (visible toasts keep their time, queued ones wait). For short critical moments: the fishing
   * bite '!' uses it.
   */
  holdFeed(key, on) {
    if (!key) return;
    if (on) feedHolds.add(key);
    else feedHolds.delete(key);
    if (root) root.classList.toggle('mg-feed-hold', feedHolds.size > 0);
  },

  /**
   * objective(text | null, {sub}) — sets / clears the current objective card.
   */
  objective(text, opts) {
    if (!N) return;
    if (!text) {
      objectiveText = null;
      objectiveMain = null;
      objectiveMiniAt = 0;
      N.objective.classList.add('mg-hidden');
      layoutFlow();
      return;
    }
    const sub = opts && opts.sub ? String(opts.sub) : '';
    const key = text + '|' + sub;
    if (key === objectiveText) return;
    const fresh = objectiveText === null;
    const sameMain = objectiveMain === text;
    objectiveText = key;
    const os = sameMain ? N.objective.querySelector('.os') : null;
    if (sameMain && os && sub) {
      // only the sub line changed (e.g. a countdown): no rebuild, no flash
      os.textContent = sub;
      return;
    }
    objectiveMain = text;
    N.objective.innerHTML = '<div class="oi">' + icon('flag', 15) + '</div><div class="ob"><div class="ol">目標</div><div class="ot">' + esc(text) + '</div>' + (sub ? '<div class="os">' + esc(sub) + '</div>' : '') + '</div>';
    N.objective.classList.remove('mg-hidden');
    if (!sameMain) {
      // a new objective shows in full, then folds into a one-line strip (tap to unfold)
      N.objective.classList.remove('mini');
      objectiveMiniAt = G.time.now + OBJECTIVE_FULL_S;
      if (!fresh) restartAnim(N.objective, 'flash');
    }
    layoutFlow();
  },

  /**
   * prompt(text | null, {icon, key}) — contextual interaction prompt above the controls (desktop
   * shows the key cap, default 'E').
   */
  prompt(text, opts) {
    if (!N) return;
    if (!text) {
      if (S.prompt) {
        S.prompt = '';
        N.prompt.classList.add('mg-hidden');
        layoutStage();
      }
      return;
    }
    const ic = opts && opts.icon ? opts.icon : 'interact';
    const key = text + '|' + ic + '|' + (opts && opts.key ? opts.key : '');
    if (S.prompt === key) return;
    S.prompt = key;
    const cap = G.input.isTouch ? '<div class="pi">' + icon(ic, 17) + '</div>' : '<div class="pk">' + esc((opts && opts.key) || 'E') + '</div>';
    N.prompt.innerHTML = cap + '<span>' + esc(text) + '</span>';
    N.prompt.classList.remove('mg-hidden');
    layoutStage();
  },

  /**
   * subtitle(text | null, {speaker, duration=4}) — dialogue subtitle line above the prompt.
   */
  subtitle(text, opts) {
    if (!N) return;
    if (!text) {
      const was = !N.subtitle.classList.contains('mg-hidden');
      S.subtitle = '';
      subtitleExpire = 0;
      N.subtitle.classList.add('mg-hidden');
      if (was) layoutStage();
      return;
    }
    const o = opts || {};
    const html = (o.speaker ? '<b>' + esc(o.speaker) + '</b>' : '') + esc(text);
    const changed = html !== S.subtitle || N.subtitle.classList.contains('mg-hidden');
    if (html !== S.subtitle) {
      S.subtitle = html;
      N.subtitle.innerHTML = html;
    }
    N.subtitle.classList.remove('mg-hidden');
    if (changed) layoutStage();
    subtitleExpire = G.time.now + (o.duration > 0 ? o.duration : Math.max(2.5, String(text).length * 0.12));
  },

  /**
   * hint(id, text, {title, icon, duration, context, while}) → true when queued. One-time tutorial
   * hint (remembered in the save). `context` (string id, or `{id, while}`) ties it to a situation:
   * `G.ui.clearHints(id)` drops it, and a `while()` returning false drops it (queued or visible);
   * a hint dropped before it was shown is not marked as seen.
   */
  hint(id, text, opts) {
    if (!id || hintsSeen.has(id)) return false;
    hintsSeen.add(id);
    if (typeof ui.hintCard === 'function') {
      const o = Object.assign({}, opts || {});
      const userDrop = o.onDrop;
      // dropped before it was ever shown (its context ended): it may show next time
      o.onDrop = (shown) => {
        if (!shown) hintsSeen.delete(id);
        if (typeof userDrop === 'function') userDrop(shown);
      };
      ui.hintCard(text, o);
    } else ui.notify(text, Object.assign({ type: 'hint', icon: 'help', duration: 6 }, opts || {}));
    return true;
  },

  /**
   * loading({title, text, progress} | false) → {set(progress, text), hide()}. Full-screen loading
   * overlay with logo, progress bar and rotating tips (`TIPS`, extend via G.ui.tips.push()).
   */
  loading(opts) {
    if (opts === false || opts === null) {
      hideLoading();
      return { set() {}, hide() {} };
    }
    const o = opts || {};
    if (!loadingNode) {
      loadingNode = el('div', { class: 'mg-loading' });
      loadingNode.innerHTML = '<div class="lg">' + esc(o.title || 'MUGEN CITY') + '</div><div class="lt"></div><div class="lb"><i></i></div>' +
        '<div class="tip">' + icon('info', 18) + '<div class="tx"></div></div>';
      ui.layer('overlay').appendChild(loadingNode);
      const tipNode = loadingNode.querySelector('.tip');
      const tx = loadingNode.querySelector('.tip .tx');
      if (!G.flags.test) prng = (prng ^ (Date.now() & 0x7fffffff)) || 1;
      let ti = Math.floor(rand() * TIPS.length);
      tx.textContent = TIPS[ti % TIPS.length];
      if (!G.flags.test) {
        loadingTimer = setInterval(() => {
          tipNode.classList.add('swap');
          setTimeout(() => {
            ti++;
            tx.textContent = TIPS[ti % TIPS.length];
            tipNode.classList.remove('swap');
          }, 350);
        }, 4800);
      }
    }
    const lt = loadingNode.querySelector('.lt');
    const fill = loadingNode.querySelector('.lb i');
    const h = {
      set(p, text) {
        if (!loadingNode) return;
        if (Number.isFinite(p)) fill.style.transform = 'scaleX(' + Math.max(0, Math.min(1, p)).toFixed(3) + ')';
        if (text !== undefined) lt.textContent = text;
      },
      hide: hideLoading,
    };
    h.set(Number.isFinite(o.progress) ? o.progress : 0, o.text !== undefined ? o.text : '読み込み中');
    return h;
  },

  /** loading-screen tips (append your own) */
  tips: TIPS,

  /**
   * setHudMode(mode) — 'foot' | 'vehicle' | 'aircraft' | 'boat' | 'cinematic' | 'photo' | 'hidden';
   * exposed as `data-mode` on the HUD root and emitted as `ui:hudmode {mode}`.
   */
  setHudMode(mode) {
    if (S.mode === mode) return;
    S.mode = mode;
    ui.hudMode = mode;
    if (root) root.dataset.mode = mode;
    S.xOn = null;
    layoutFlow();
    G.events.emit('ui:hudmode', { mode });
  },

  /** current HUD mode */
  hudMode: 'foot',

  /**
   * fade(toBlack, seconds=0.5) → Promise resolved when the fade finished. Instant in test mode.
   * A fade-in from black waits first (≤ 2.5 s) for G.textures.settled() in the real game, so a
   * jump behind the fade opens on the final textures, not on their placeholders; a newer fade()
   * call meanwhile wins.
   */
  fade(toBlack, seconds = 0.5) {
    if (!fadeNode) return Promise.resolve();
    const token = ++fadeToken;
    const tex = G.textures;
    if (!toBlack && ui.faded && !G.flags.test && tex && tex.lazy && typeof tex.settled === 'function') {
      return tex
        .settled(2.5)
        .catch(() => 0)
        .then(() => (token === fadeToken ? fadeNow(false, seconds) : undefined));
    }
    return fadeNow(toBlack, seconds);
  },

  /** true while the screen is (fading to) black */
  faded: false,

  /** HUD helpers for other UI code: hit marker, damage arc, money delta (normally event driven) */
  fx: { hitMarker, damageArc, moneyDelta },
};

function showRadio(name, genre) {
  if (!N) return;
  N.radioName.textContent = name || 'ラジオ オフ';
  N.radioGenre.textContent = genre || '';
  const was = N.radio.classList.contains('on');
  N.radio.classList.add('on');
  radioExpire = G.time.now + 2.6;
  if (!was) layoutStage();
}

function hideLoading() {
  if (loadingTimer) {
    clearInterval(loadingTimer);
    loadingTimer = null;
  }
  if (!loadingNode) return;
  const n = loadingNode;
  loadingNode = null;
  if (G.flags.test) n.remove();
  else {
    n.classList.add('out');
    setTimeout(() => n.remove(), 450);
  }
}

/** area banners wait while another banner, a hold (race countdown …) or a panel holds the stage */
function areaHeld() {
  if (areaHolds.size > 0 || ui.panelOpen) return true;
  return (bannerExpire > 0 || bannerOutAt > 0) && bannerStyle !== 'area';
}

/** an area banner (title + line [+ sub]) fits under the objective without making it yield */
function areaFits(sub) {
  return !(stage.areaSpace < (sub ? 74 : 56));
}

Object.assign(ui, api);
/** true while a banner is on screen (markers fade speech bubbles, toasts wait) */
Object.defineProperty(ui, 'bannerShown', { get: () => bannerExpire > 0 || bannerOutAt > 0, configurable: true });
/** style of the banner on screen ('' when none) */
Object.defineProperty(ui, 'bannerStyle', { get: () => (bannerExpire > 0 || bannerOutAt > 0 ? bannerStyle : ''), configurable: true });
initPanels();

function showBasicPause(show) {
  if (show) {
    if (pauseNode) return;
    pauseNode = el('div', { class: 'mg-pause' });
    pauseNode.appendChild(el('div', { class: 't', text: '一時停止' }));
    pauseNode.appendChild(onTap(el('button', { class: 'mg-btn primary', text: '再開', attrs: { type: 'button' } }), () => G.setPaused(false)));
    ui.layer('top').appendChild(pauseNode);
  } else if (pauseNode) {
    pauseNode.remove();
    pauseNode = null;
  }
}

// ------------------------------------------------------------------------------------------------
// System
// ------------------------------------------------------------------------------------------------

export const hud = registerSystem({
  name: 'hud',
  order: 25,
  runWhenPaused: true,

  /** the HUD root element */
  get root() {
    return root;
  },

  /** the radar container (top-left); G.minimap mounts its canvas here */
  get radarSlot() {
    return N ? N.radarSlot : null;
  },

  /** the radar canvas (drawn by G.minimap) */
  get minimapCanvas() {
    return G.minimap && G.minimap.canvas ? G.minimap.canvas : null;
  },

  /** visible → true while the HUD is shown. */
  visible: true,

  /**
   * setVisible(show) — shows / hides the whole HUD (cutscenes, photo mode).
   * @param {boolean} show
   */
  setVisible(show) {
    this.visible = !!show;
    if (root) root.classList.toggle('mg-off', !this.visible);
  },

  /** refresh() — forces an immediate HUD + radar redraw. */
  refresh() {
    if (!N) return;
    refreshHud();
    tickMoney(1);
    if (G.player && G.player.vehicle) vehicleHud();
    if (G.minimap && typeof G.minimap.draw === 'function') G.minimap.draw();
  },

  /** relayout() — re-measures the layout model (call after showing / hiding a docked panel). */
  relayout() {
    layoutFlow();
  },

  /**
   * hideRadio() — dismisses the radio popup now (it is the lowest-priority block of the bottom
   * stack: an owner that finds no room next to it, e.g. the job chip over a subtitle, asks it to
   * yield). Returns true when it was showing.
   */
  hideRadio() {
    if (!N || !N.radio.classList.contains('on')) return false;
    radioExpire = 0;
    N.radio.classList.remove('on');
    layoutStage();
    return true;
  },

  /**
   * dock(node, {slot: 'right' | 'top' | 'bottom', order, visible()}) → undock(). The HUD places a
   * panel owned by another module in its layout model: 'right' under the top-right cluster (money /
   * wanted), 'top' first in the top-centre stage, 'bottom' on top of the touch controls.
   */
  dock,
  /** undock(node) */
  undock,
  /** measured layout (css px from the frame top): {w, h, top, objTop, objBottom, free, trBottom, stackTop, bannerTop, bannerBottom} */
  stage,

  init() {
    injectCSS('hud', CSS);
    buildHud();
    refreshHud();
    G.events.on('money:change', (e) => {
      refreshTimer = 0;
      if (e && Number.isFinite(e.delta) && G.ready) moneyDelta(e.delta);
    });
    G.events.on('wanted:change', () => {
      refreshTimer = 0;
    });
    G.events.on('time:hour', () => {
      refreshTimer = 0;
    });
    G.events.on('weather:change', () => {
      refreshTimer = 0;
    });
    G.events.on('weapon:change', () => {
      refreshTimer = 0;
      S.weaponUntil = G.time.now + 3;
    });
    G.events.on('weapon:fire', (e) => {
      if (e && e.shooter === G.player) S.bloom = Math.min(1, S.bloom + 0.35);
    });
    G.events.on('player:hurt', (e) => {
      if (e && e.dir) damageArc(e.dir);
      refreshTimer = 0;
    });
    G.events.on('damage', (e) => {
      const p = G.player;
      if (!e || !p || e.target === p) return;
      const info = e.info;
      if (info && (info.instigator === p || info.source === p) && e.amount > 0) hitMarker(false);
    });
    G.events.on('death', (e) => {
      const p = G.player;
      if (!e || !p || e.entity === p) return;
      const info = e.info;
      if (info && (info.instigator === p || info.source === p)) hitMarker(true);
    });
    G.events.on('radio:change', (e) => {
      const s = e && e.station;
      showRadio(s ? s.name : 'ラジオ オフ', s ? s.genre || '' : '');
    });
    G.events.on('input:context', (e) => keyHints(e && e.context));
    G.events.on('ui:controls', () => layoutFlow());
    G.events.on('renderer:resize', () => layoutFlow());
    G.events.on('game:pause', (e) => {
      // basic pause screen until the menus module provides its own
      if (!G.menus) showBasicPause(e.paused);
    });
    const readDisplay = () => {
      S.clock24 = !(G.settings && G.settings.get('clock24', true) === false);
      S.clock = '';
      const k = G.settings ? Number(G.settings.get('hudScale', 1)) : 1;
      root.style.setProperty('--mg-hud-scale', String(Number.isFinite(k) ? Math.max(0.8, Math.min(1.2, k)) : 1));
      layoutFlow();
    };
    readDisplay();
    G.events.on('settings:change', (e) => {
      const k = e && e.key;
      if (k === '*' || k === 'clock24' || k === 'hudScale') readDisplay();
    });
    G.events.on('game:new', () => {
      hintsSeen.clear();
      ui.objective(null);
      pendingArea = null;
    });
    G.events.on('ui:close', () => layoutFlow());
    if (G.save && G.save.register) {
      G.save.register('uiHints', {
        save: () => ({ seen: Array.from(hintsSeen) }),
        load: (d) => {
          if (d && Array.isArray(d.seen)) for (const id of d.seen) hintsSeen.add(id);
        },
      });
    }
    layoutFlow();
    keyHints(G.input.context);
    // the flow (objective + feed) sits below whichever top cluster is taller; re-measure when
    // their size changes (vehicle block appearing, wanted stars, ...) without polling layout
    if (typeof ResizeObserver === 'function') {
      try {
        ro = new ResizeObserver(() => layoutFlow());
        ro.observe(N.tl);
        ro.observe(N.tr);
        ro.observe(N.objective);
        ro.observe(N.radio);
        ro.observe(N.subtitle);
        ro.observe(N.banner);
        for (const d of docks) ro.observe(d.node);
      } catch (_) {
        /* layoutFlow on mode changes / resize still runs */
      }
    }
  },

  start() {
    layoutFlow();
  },

  update(dt) {
    if (!N) return;
    const rdt = G.time.realDt || dt;
    const input = G.input;
    // buttons handled by the basic UI until dedicated modules exist
    if (input.btn('pause').pressed && !G.menus) {
      if (ui.panelOpen) ui.closePanel();
      else G.setPaused(!G.time.paused);
    }

    tickPanels(rdt);
    tickMoney(rdt);
    pumpToasts();
    const now = G.time.now;
    if (bannerExpire > 0 && now >= bannerExpire) {
      bannerExpire = 0;
      bannerOutAt = now + 0.45;
      N.banner.classList.add('out');
    }
    if (bannerOutAt > 0 && (now >= bannerOutAt || G.flags.test)) {
      bannerOutAt = 0;
      bannerStyle = '';
      N.banner.style.display = 'none';
      root.classList.remove('mg-big', 'mg-ban');
      layoutStage();
    }
    // an area banner that waited for an intro: show it once the stage is free (if still fresh)
    if (pendingArea && (now - pendingArea.t >= 12 || now < pendingArea.t)) pendingArea = null;
    if (pendingArea && bannerExpire === 0 && bannerOutAt === 0 && !areaHeld()) {
      // waiting for room (radio popup / subtitle / tall vehicle controls): re-measure twice a second
      if (!areaFits(pendingArea.sub) && !(now - S.areaCheck < 0.5)) {
        S.areaCheck = now;
        layoutStage();
      }
      if (areaFits(pendingArea.sub)) {
        const pa = pendingArea;
        pendingArea = null;
        ui.banner(pa.title, pa.sub, pa.opts);
      }
    }
    if (S.bloom > 0) S.bloom = Math.max(0, S.bloom - rdt * 3);
    if (!this.visible) return;

    refreshTimer -= rdt;
    if (refreshTimer <= 0) {
      refreshTimer = 0.125;
      refreshHud();
    }
    fastTimer -= rdt;
    if (fastTimer <= 0) {
      fastTimer = 1 / 20;
      if (S.mode !== 'foot' && G.player && G.player.vehicle) vehicleHud();
      crosshair();
    }
  },
});

// §18: G.ui.hud.setVisible(b)
ui.hud = hud;

export default hud;
