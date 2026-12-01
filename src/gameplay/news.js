// MUGEN CITY — news feed (G.news, ARCHITECTURE §13 / §16).
//
// FOUNDATION STUB — to be replaced by the `missions` module (keep the API). `post()` stores the
// headline, emits `news {text, category}` and feeds the phone app 「ニュース」. A few player
// actions already generate headlines so the feed is alive (explosions, wanted level, wrecks).
//
//   G.news.post(text, category='general') → entry {text, category, day, hour}
//   G.news.feed (newest first, max 30), G.news.unread

import { G, registerSystem } from '../core/game.js';
import { el } from '../ui/theme.js';

const MAX = 30;
const feed = [];
const CATEGORY = { general: '一般', crime: '事件', traffic: '交通', weather: '天気', economy: '経済', gossip: '街の声' };
let lastAuto = -999;

function stamp(e) {
  const hh = Math.floor(e.hour) % 24;
  const mm = Math.floor((e.hour - Math.floor(e.hour)) * 60);
  return e.day + '日目 ' + String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
}

export const news = registerSystem({
  name: 'news',
  order: 87.5,
  stub: true,

  /** headlines, newest first */
  feed,
  /** headlines posted since the news app was last opened */
  unread: 0,
  categories: CATEGORY,

  /** post(text, category='general') → the stored entry. Emits `news {text, category}`. */
  post(text, category) {
    const entry = { text: String(text), category: category || 'general', day: G.time.day, hour: G.time.hour };
    feed.unshift(entry);
    if (feed.length > MAX) feed.length = MAX;
    this.unread++;
    G.events.emit('news', { text: entry.text, category: entry.category });
    return entry;
  },

  /** clear() — empties the feed. */
  clear() {
    feed.length = 0;
    this.unread = 0;
  },

  /** automatic headline, rate limited (one per 20 s of game time) */
  _auto(text, category) {
    if (G.time.game - lastAuto < 20) return;
    lastAuto = G.time.game;
    this.post(text, category);
  },

  init() {
    if (G.ui && G.ui.registerPhoneApp) {
      G.ui.registerPhoneApp({
        id: 'news',
        name: 'ニュース',
        icon: 'news',
        order: 30,
        badge: () => this.unread,
        onOpen: () => {
          this.unread = 0;
        },
        render: (container) => {
          if (feed.length === 0) container.appendChild(el('div', { class: 'mg-sub', text: 'ニュースはまだありません', style: 'padding:14px;text-align:center' }));
          const listNode = el('div', { class: 'mg-list' });
          for (let i = 0; i < feed.length; i++) {
            const e = feed[i];
            const row = el('div', { class: 'mg-row', style: 'pointer-events:none' });
            const main = el('div', { class: 'mg-row-main' });
            main.appendChild(el('div', { class: 'mg-row-label', text: e.text, style: 'white-space:normal' }));
            main.appendChild(el('div', { class: 'mg-row-sub', text: (CATEGORY[e.category] || e.category) + '・' + stamp(e) }));
            row.appendChild(main);
            listNode.appendChild(row);
          }
          container.appendChild(listNode);
        },
      });
    }
    const ev = G.events;
    ev.on('explosion', () => this._auto('市内で爆発。警察が原因を調べている', 'crime'));
    ev.on('wanted:change', (e) => {
      if (e && e.level >= 3 && e.level > e.prev) this._auto('ムゲンシティで大規模な追跡。市民は外出を控えるよう呼びかけ', 'crime');
    });
    ev.on('vehicle:destroyed', () => this._auto('車両が炎上する事故が発生', 'traffic'));
    ev.on('game:new', () => this.clear());
  },
});

export default news;
