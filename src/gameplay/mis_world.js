// MUGEN CITY — missions in the world (module `missions`): mission givers standing at the
// `mission_giver` POIs (NPC + 「話を聞く」 interaction + 3D marker), minimap blips for the next
// available story mission of each giver, phone contacts of the cast (call → offer / idle line),
// the ミッション phone app (ストーリー / 仕事 / 記録: details, route, replay, call a job vehicle)
// and the guided opening (s01 starts after the title on a new game, outside test mode).

import * as THREE from 'three';
import { G } from '../core/game.js';
import { safe, d2, playerRef, giverPoi, poiFront, fmtTime, yen } from './mis_util.js';
import { CHARS, ROLE_CHAR } from './content/mis_chars.js';
import { jobs } from './mis_jobs.js';

const ROLES = ['contact', 'racer', 'detective', 'smuggler', 'boss', 'elder'];
const MEDAL_COL = ['#7d8597', '#C9824B', '#C9D1DC', '#FFD23F'];
const givers = {}; // role → {def, npc, ent, poi, bubbleT}
let scanT = 0;
let defT = 0;
// last player position: a teleport (big jump between frames) rescans givers / depots at once
let lastX = 0;
let lastZ = 0;
let lastOk = false;

function charOf(role) {
  return CHARS[ROLE_CHAR[role]] || null;
}

/** next story mission (lowest chapter) of a giver role that can be started now */
function nextFor(sys, role) {
  for (const d of sys.story) if (d.giver === role && sys.isAvailable(d.id)) return d;
  return null;
}

function despawnGiver(g) {
  if (!g) return;
  if (g.npc && G.npcs && G.npcs.despawn) safe(() => G.npcs.despawn(g.npc), 'giverDespawn');
  if (g.ent && G.entities) G.entities.remove(g.ent);
  giverMark(g, false);
  g.npc = null;
  g.ent = null;
}

function spawnGiver(sys, g) {
  const c = charOf(g.role);
  const poi = g.poi;
  if (!c || !poi || !G.npcs || !G.npcs.spawn) return;
  const s = poiFront(poi, 1.2);
  const n = safe(
    () =>
      G.npcs.spawn({
        pos: { x: s.x, y: NaN, z: s.z },
        yaw: s.yaw,
        preset: c.preset,
        appearance: c.appearance,
        name: c.name,
        persistent: true,
        behavior: 'idle',
      }),
    'giverSpawn'
  );
  if (!n) return;
  n.friendly = true;
  n.missionGiver = g.role;
  g.npc = n;
  const ent = {
    type: 'marker',
    name: c.name,
    pos: new THREE.Vector3(s.x, s.y + 1, s.z),
    radius: 1,
    alive: true,
    dynamic: false,
    triggerRadius: 3,
    onEnter() {},
    getInteractions() {
      const d = g.def;
      if (!d || sys.run) return [];
      return [{ id: 'mis_offer', label: '話を聞く「' + d.name + '」', icon: 'chat', priority: 9, range: 3.4, action: () => sys.offer(d.id) }];
    },
  };
  g.ent = ent;
  if (G.entities) G.entities.add(ent);
  giverMark(g, true);
}

/** the giver's 3D pin + beam; hidden while the player stands next to them (speech bubble + chip) */
function giverMark(g, on) {
  if (!!g.markOn === on || !G.ui || !G.ui.marker) return;
  g.markOn = on;
  const c = charOf(g.role);
  if (on && g.npc && c) safe(() => G.ui.marker.add({ id: 'misg3d_' + g.role, entity: g.npc, icon: 'mission', color: c.color, label: c.name, beam: true, height: 2.5, maxDist: 160 }), 'giverMarker');
  else safe(() => G.ui.marker.remove('misg3d_' + g.role), 'giverUnmark');
}

// ---- exports used by missions.js ----------------------------------------------------------------

export function initWorld(sys) {
  for (const r of ROLES) givers[r] = { role: r, def: null, npc: null, ent: null, poi: null, bubbleT: 0 };
  G.events.on('title:closed', (e) => {
    if (!e || !e.newGame || (G.flags && G.flags.test)) return;
    setTimeout(() => {
      if (!sys.run && !sys.isCompleted('s01')) safe(() => sys.start('s01'), 'autostart');
    }, 1200);
  });
}

/** refreshWorld(sys) — availability changed: blips, giver defs, app badge */
export function refreshWorld(sys) {
  let first = true;
  for (const r of ROLES) {
    const g = givers[r];
    if (!g) continue;
    g.poi = giverPoi(r);
    g.def = nextFor(sys, r);
    const c = charOf(r);
    const id = 'misg_' + r;
    if (!G.ui || !G.ui.minimap) continue;
    if (g.def && g.poi && c) {
      safe(() => G.ui.minimap.addBlip({ id, pos: { x: g.poi.x, z: g.poi.z }, icon: 'mission', color: c.color, label: c.name + '「' + g.def.name + '」', edge: first, big: first }), 'giverBlip');
      first = false;
    } else safe(() => G.ui.minimap.removeBlip(id), 'giverBlip');
    if (!g.def) despawnGiver(g);
  }
}

export function tickWorld(sys, dt) {
  const P0 = playerRef();
  if (P0) {
    if (lastOk && Math.abs(P0.x - lastX) + Math.abs(P0.z - lastZ) > 40) {
      scanT = 0;
      jobs.rescan();
    }
    lastX = P0.x;
    lastZ = P0.z;
    lastOk = true;
  }
  jobs.frame(sys, dt);
  // availability can change outside complete() / load (debug, tests): recheck now and then
  defT -= dt;
  if (defT <= 0) {
    defT = 2;
    for (const r of ROLES) {
      const g = givers[r];
      if (g && g.def !== nextFor(sys, r)) {
        refreshWorld(sys);
        break;
      }
    }
  }
  scanT -= dt;
  if (scanT > 0) return;
  scanT = 0.5;
  const P = playerRef();
  for (const r of ROLES) {
    const g = givers[r];
    if (!g) continue;
    if (!g.poi) g.poi = giverPoi(r);
    const near = !!(g.def && g.poi && P && !sys.run && d2(P, g.poi) < 120);
    if (g.npc && (g.npc.alive === false || g.npc._despawned)) despawnGiver(g);
    if (near && !g.npc) spawnGiver(sys, g);
    else if (!near && g.npc && (!P || !g.poi || d2(P, g.poi) > 150 || sys.run || !g.def)) despawnGiver(g);
    if (g.npc && P) {
      const dn = d2(P, g.npc.pos);
      if (dn < 9) giverMark(g, false);
      else if (dn > 11) giverMark(g, true);
    }
    // idle chatter when the player walks up
    if (g.npc && P && d2(P, g.npc.pos) < 7) {
      g.bubbleT -= 0.5;
      if (g.bubbleT <= 0) {
        g.bubbleT = 14;
        const c = charOf(r);
        if (c && c.contact && G.ui && G.ui.speechBubble) safe(() => G.ui.speechBubble(g.npc, g.def ? '「' + g.def.name + '」の話があるんだ' : c.contact.idle[0], 3), 'giverBubble');
      }
    }
  }
}

/** state for tests: role → {mission, spawned} */
export function giverState() {
  const out = {};
  for (const r of ROLES) {
    const g = givers[r];
    out[r] = { mission: g && g.def ? g.def.id : null, spawned: !!(g && g.npc) };
  }
  return out;
}

// ---- phone: ミッション app + contacts ---------------------------------------------------------------

function storyItems(sys) {
  const out = [];
  for (const d of sys.story) {
    const done = sys.isCompleted(d.id);
    const avail = sys.isAvailable(d.id);
    const running = sys.active === d;
    const b = sys.best(d.id);
    const c = CHARS[d.who] || charOf(d.giver);
    out.push({
      id: d.id,
      def: d,
      icon: done ? 'medal' : avail ? 'mission' : 'lock',
      iconColor: done ? MEDAL_COL[b ? b.medal : 0] : avail ? '#FF3D71' : '#5c6478',
      label: '第' + d.chapter + '話 ' + d.name,
      sub: running ? '進行中' + (sys.run && sys.run.replay ? '(リプレイ)' : '') : done ? (b ? sys.medalName(b.medal) + ' ・ ベスト ' + fmtTime(b.time) : 'クリア') : avail ? (c ? c.name + 'から依頼' : '依頼あり') : '未解放',
      badge: running ? '進行中' : avail ? 'NEW' : undefined,
      locked: !done && !avail,
    });
  }
  return out;
}

function storyDetail(sys, it) {
  const d = it.def;
  const done = sys.isCompleted(d.id);
  const avail = sys.isAvailable(d.id);
  const b = sys.best(d.id);
  const c = CHARS[d.who] || charOf(d.giver);
  const req = (d.requires || []).filter((r) => !sys.isCompleted(r)).map((r) => {
    const x = sys.get(r);
    return x ? '第' + x.chapter + '話「' + x.name + '」' : r;
  });
  const stats = [{ label: '依頼人', value: c ? c.name + '(' + c.title + ')' : '—' }];
  if (b) {
    stats.push({ label: 'メダル', value: sys.medalName(b.medal) });
    stats.push({ label: 'ベストタイム', value: fmtTime(b.time) });
  }
  if (d.medals && d.medals.time) stats.push({ label: 'ゴールド条件', value: fmtTime(d.medals.time[0]) + ' 以内' });
  const running = sys.active === d;
  const actions = [];
  if (running) actions.push(abortAction(sys));
  if (avail && !sys.run) {
    actions.push({
      label: '依頼人のところへ案内',
      icon: 'route',
      style: 'primary',
      action: () => {
        const p = giverPoi(d.giver);
        if (p && G.ui && G.ui.minimap) G.ui.minimap.setWaypoint(p.x, p.z);
        if (G.phone) G.phone.close();
      },
    });
  }
  if (done && !sys.run) {
    actions.push({
      label: 'リプレイ(メダル挑戦)',
      icon: 'rotate_left',
      style: avail ? 'glass' : 'primary',
      action: () => {
        if (G.phone) G.phone.close();
        setTimeout(() => sys.start(d.id, { replay: true, teleport: true }), 350);
      },
    });
  }
  return {
    icon: done ? 'medal' : 'mission',
    color: c ? c.color : '#FF3D71',
    title: '第' + d.chapter + '話「' + d.name + '」',
    sub: d.subtitle || '',
    chips: [running ? '進行中' : done ? 'クリア済み' : avail ? '受注可能' : '未解放'].concat(req.length && !running ? ['必要: ' + req.join('、')] : []),
    text: (d.intro || d.description || '') + (d.passText && done ? '\n\n' + d.passText : ''),
    stats,
    actions,
  };
}

/** detail action: 中断 the running mission (danger confirm, G.missions.askAbort) */
function abortAction(sys) {
  return { label: 'ミッションを中断', icon: 'stop', style: 'danger', action: () => askAbortFromPhone(sys) };
}

/** confirm (closes the phone), abort; 続ける reopens the ミッション app */
function askAbortFromPhone(sys) {
  safe(() =>
    Promise.resolve(sys.askAbort()).then((ok) => {
      if (!ok && (sys.run || sys.work) && G.phone && G.phone.open && !(G.ui && G.ui.panelOpen)) safe(() => G.phone.open('missions'), 'reopenPhone');
    }), 'askAbortPhone');
}

function jobItems(sys) {
  return jobs.list.map((j) => {
    const s = jobs.stats(j.id);
    const w = sys.work;
    return {
      id: j.id,
      job: j,
      icon: j.icon,
      iconColor: j.color,
      label: j.name,
      sub: w && w.def === j ? '勤務中 ・ ' + w.tasks + '件 ・ ' + yen(w.earned) : 'ランク ' + s.rank + ' ・ ' + s.tasks + '件 ・ 最高コンボ ×' + s.best,
      badge: w && w.def === j ? '勤務中' : undefined,
    };
  });
}

function jobDetail(sys, it) {
  const j = it.job;
  const s = jobs.stats(j.id);
  const w = sys.work;
  const actions = [];
  if (w && w.def === j) {
    actions.push({ label: 'シフトを終える', icon: 'stop', style: 'danger', action: () => askAbortFromPhone(sys) });
  } else if (!sys.run) {
    const cls = G.vehicleModels && G.vehicleModels.defs && G.vehicleModels.defs[j.vehicles[0]] ? G.vehicleModels.defs[j.vehicles[0]].class : '';
    const road = cls === 'car' || cls === 'truck' || cls === 'bike' || cls === 'bus';
    if (road) {
      actions.push({ label: '仕事の車を呼んで始める', icon: j.icon, style: 'primary', action: () => {
        if (G.phone) G.phone.close();
        setTimeout(() => jobs.start(sys, j.id, { spawn: true }), 300);
      } });
    }
    const dp = jobs.depotOf(j.id);
    if (dp) {
      actions.push({ label: '拠点へ案内(' + (dp.name || '') + ')', icon: 'route', style: road ? 'glass' : 'primary', action: () => {
        if (G.ui && G.ui.minimap) G.ui.minimap.setWaypoint(dp.x, dp.z);
        if (G.phone) G.phone.close();
      } });
    }
  }
  const vnames = j.vehicles.map((v) => (G.vehicleModels && G.vehicleModels.defs && G.vehicleModels.defs[v] ? G.vehicleModels.defs[v].name : v));
  return {
    icon: j.icon,
    color: j.color,
    title: j.name,
    sub: 'ランク ' + s.rank,
    chips: vnames.slice(0, 3),
    text: j.desc + '\n\n対応する車両に乗ると「仕事を始める」が出ます。続けて成功するとコンボで報酬アップ。',
    stats: [
      { label: '完了した依頼', value: String(s.tasks) },
      { label: '出勤回数', value: String(s.shifts) },
      { label: '最高コンボ', value: '×' + s.best },
      { label: '累計の稼ぎ', value: yen(s.earned) },
    ],
    actions,
  };
}

function recordItems(sys) {
  let gold = 0;
  let medals = 0;
  for (const d of sys.story) {
    const b = sys.best(d.id);
    if (b) {
      medals++;
      if (b.medal === 3) gold++;
    }
  }
  const done = sys.story.filter((d) => sys.isCompleted(d.id)).length;
  let jt = 0;
  let je = 0;
  for (const j of jobs.list) {
    const s = jobs.stats(j.id);
    jt += s.tasks;
    je += s.earned;
  }
  const end = sys.flags.ending;
  return [
    { icon: 'mission', iconColor: '#FF3D71', label: 'ストーリー進行', value: done + ' / ' + sys.story.length, chevron: false },
    { icon: 'medal', iconColor: '#FFD23F', label: 'ゴールドメダル', value: gold + ' / ' + medals, chevron: false },
    { icon: 'cash', iconColor: '#FFD23F', label: '仕事の稼ぎ', value: yen(je), chevron: false },
    { icon: 'check', iconColor: '#3DDC97', label: '仕事の完了数', value: String(jt), chevron: false },
    { icon: 'crown', iconColor: '#B48CFF', label: 'エンディング', value: end === 'A' ? 'A「島を守る者」' : end === 'B' ? 'B「島を獲る者」' : '未到達', chevron: false },
  ];
}

export function registerApp(sys) {
  const P = G.phone;
  if (!P || !P.createApp) return;
  safe(
    () =>
      P.createApp({
        id: 'missions',
        name: 'ミッション',
        icon: 'mission',
        color: '#FF3D71',
        order: 15,
        type: 'tabs',
        badge: () => sys.available().length,
        empty: 'まだありません',
        header(c) {
          const r = sys.run;
          if (!r || !G.ui || !G.ui.c || !G.ui.c.card) return;
          const name = sys.work ? sys.work.def.name + '(勤務中)' : sys.active ? sys.active.name : '';
          const node = G.ui.c.card({ icon: sys.work ? sys.work.def.icon : 'mission', title: '進行中: ' + name, sub: r.objText || '', color: '#FF3D71' });
          if (node) {
            node.style.marginBottom = '10px';
            node.dataset.mis = 'running';
            // 中断 / シフト終了 (danger confirm first)
            if (G.ui.c.button) {
              const b = G.ui.c.button(sys.work ? 'シフトを終える' : '中断', { icon: 'stop', variant: 'danger', size: 'sm', onTap: () => askAbortFromPhone(sys) });
              if (b) {
                b.dataset.act = 'mission_abort';
                b.style.marginTop = '4px';
                b.style.minHeight = '44px'; // touch target (≥ 44 px)
                node.appendChild(b);
              }
            }
            c.appendChild(node);
          }
        },
        tabs: () => [
          { id: 'story', label: 'ストーリー', icon: 'mission', items: () => storyItems(sys) },
          { id: 'jobs', label: '仕事', icon: 'cash', items: () => jobItems(sys) },
          { id: 'rec', label: '記録', icon: 'trophy', items: () => recordItems(sys) },
        ],
        detail(it) {
          if (it.def) return storyDetail(sys, it);
          if (it.job) return jobDetail(sys, it);
          return null;
        },
      }),
    'missionsApp'
  );
  // contacts: the cast; a call offers the giver's next mission or plays an idle line
  if (!P.addContact) return;
  for (const r of ROLES) {
    const cid = ROLE_CHAR[r];
    const c = CHARS[cid];
    if (!c) continue;
    safe(
      () =>
        P.addContact({
          id: 'mis_' + cid,
          name: c.name,
          icon: 'person',
          color: c.color,
          sub: c.contact ? c.contact.sub : c.title,
          onCall: () => {
            const d = nextFor(sys, r);
            setTimeout(() => {
              if (d && !sys.run) {
                const p = giverPoi(r);
                if (G.ui && G.ui.dialog) {
                  sys._dialogOpen = true;
                  Promise.resolve(
                    G.ui.dialog({ speaker: c.name, portrait: c.portrait, color: c.color, title: '第' + d.chapter + '話「' + d.name + '」', text: (d.intro || '') + '\n\n…詳しくは会って話そう。', choices: [{ label: '向かう(GPSを設定)', icon: 'route', style: 'primary' }, { label: 'あとで', icon: 'close' }] })
                  ).then((i) => {
                    sys._dialogOpen = false;
                    if (i === 0 && p && G.ui.minimap) G.ui.minimap.setWaypoint(p.x, p.z);
                  });
                }
              } else if (c.contact && G.ui && G.ui.dialog) {
                const lines = c.contact.idle;
                const line = lines[Math.floor(Math.random() * lines.length) % lines.length];
                G.ui.dialog({ speaker: c.name, portrait: c.portrait, color: c.color, text: sys.run ? '今は手が離せないだろ? 終わったら掛けてきな。' : line });
              }
            }, 250);
          },
        }),
      'contact'
    );
  }
}
