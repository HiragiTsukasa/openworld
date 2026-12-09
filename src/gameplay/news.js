// MUGEN CITY — ムゲンニュース (G.news, ARCHITECTURE §13 / §16) — module `missions`.
//
// A witty headline generator that reacts to what happens on the island: explosions, chases and
// wanted levels, wrecks, stunts, fires, robberies, weather, the stock market, story missions and
// job shifts, plus a slow drip of sports results and absurd local news. Automatic headlines are
// rate limited (global gap + per-category cooldowns + dedupe of recent texts); important ones are
// also read out as radio-style subtitle bulletins (「ムゲンFM ニュース」) while the player drives.
// The phone's ニュース app (ui module) reads `feed` and listens to `news` events.
//
//   G.news.post(text, category = 'general') → entry {text, category, day, hour, auto}
//   G.news.feed (newest first, max 40), G.news.unread, G.news.categories, G.news.clear()
//   G.news.headline(kind, data) → text | null   (generate without posting — tests / tools)
//   G.news.trigger(kind, data) → entry | null    (generate + post, bypassing the rate limit)
//   G.news.radio(text)                            (subtitle bulletin)
// Categories: general crime traffic weather economy sports entertainment gossip.

import { G, registerSystem } from '../core/game.js';

const MAX = 40;
const feed = [];
const CATEGORY = { general: '一般', crime: '事件', traffic: '交通', weather: '天気', economy: '経済', sports: 'スポーツ', entertainment: 'エンタメ', gossip: '街の声' };
const GAP = 22; // s between automatic headlines
const CAT_COOL = { crime: 55, traffic: 60, weather: 90, economy: 75, sports: 200, entertainment: 120, gossip: 150, general: 45 };
const RADIO_GAP = 80;

const pick = (a) => a[Math.floor(Math.random() * a.length) % a.length];
const fill = (s, d) => s.replace(/\{(\w+)\}/g, (_, k) => (d && d[k] !== undefined ? String(d[k]) : ''));

const TEAMS = ['ムゲン・シーガルズ', '焔島ボルケーノズ', '北港フィッシャーズ', '山の温泉モンキーズ', '砂漠キャメルズ', 'ネオン街ナイトオウルズ'];
const SPORTS = ['野球', 'サッカー', 'バスケ', '草相撲', '綱引き'];

// headline templates per kind: [category, [texts]]. {area} = district / place name.
const T = {
  explosion: ['crime', [
    '{area}で謎の爆発。目撃者「花火にしては昼すぎる」',
    '{area}でまた爆発音。住民「もう慣れた」と回答',
    '{area}の爆発、警察は「ガス漏れか、あるいは情熱の爆発」と説明',
    '爆発の相次ぐ{area}、保険会社が静かに頭を抱える',
  ]],
  explosions: ['crime', [
    '{area}で爆発が{n}回。気象台「局地的な爆発注意報」を検討',
    '連続爆発の{area}、町内会が「爆発禁止」の張り紙を増設',
  ]],
  chase: ['crime', [
    '{area}で大規模カーチェイス。パトカー{n}台が出動',
    '{area}の追跡劇、ヘリ中継の視聴率が朝ドラ超え',
    '警察「逃走車は非常に運転が上手い。腹立たしいほどに」',
    '{area}で暴走車。目撃者「GPSより道を知ってた」',
  ]],
  escape: ['crime', [
    '警察、容疑者を見失う。「角を曲がったら消えた」',
    '追跡空振りの県警、今夜は反省会と焼き肉',
  ]],
  wreck: ['traffic', [
    '{area}で車両炎上。運転手は無事、車のプライドは大破',
    '{area}で事故。レッカー業者「今月は書き入れ時」',
    '{area}の交差点で車が大破。信号機は無傷で青を表示',
  ]],
  stunt: ['entertainment', [
    '{area}で空飛ぶ車を目撃。運転手は着地後「計算通り」',
    'ジャンプ台なき大ジャンプ。{area}の住民が拍手',
    '{area}で車が宙を舞う動画、再生回数が島の人口を突破',
  ]],
  fire: ['crime', [
    '{area}で火災。消防「原因はおそらく、ロマンではない」',
    '{area}で出火。近所の猫は全員避難済み',
  ]],
  robbery: ['crime', [
    '{area}のお店に強盗。店員「レシートは要りますかと聞いてしまった」',
    '{area}で強盗事件。犯人はポイントカードを提示せず逃走',
  ]],
  suspect: ['crime', [
    '自警パトロールが逃走車を確保。県警「ちょっと悔しい」',
    '{area}で逃走車両停止。お手柄の謎のドライバーに感謝状を検討',
  ]],
  weather_rain: ['weather', ['島に雨。傘の売り上げが急上昇、ケンさん(情報屋)は「知ってた」', '本日は雨。カエルたちが久しぶりの出番に張り切る']],
  weather_storm: ['weather', ['雷雨に注意。気象台「おへそは隠して」', '嵐が接近中。ヤシの木が一斉にのけぞる']],
  weather_fog: ['weather', ['濃霧で視界不良。灯台守「本気を出す時が来た」']],
  weather_snow: ['weather', ['無限岳に雪。温泉街は「最高のロケーション」と大はしゃぎ']],
  weather_clear: ['weather', ['島は快晴。洗濯物がよく乾く一日に', '雲ひとつない空。日焼け止めの在庫に注意']],
  stock_up: ['economy', ['{name}株が{pct}%急騰。社長「理由はわからないが嬉しい」', '{name}の株価が{pct}%上昇。社員食堂のカレーが一品増える']],
  stock_down: ['economy', ['{name}株が{pct}%下落。広報「気にしていない、と気にしている」', '{name}株が{pct}%安。アナリスト「たまにはこういう日もある」']],
  heist: ['crime', ['無限銀行から大金が消える。犯人は「返金手続き」と書き置き']],
  sports: ['sports', [
    '{sport}:{a} {x}-{y} {b}。勝利監督「相手のマスコットが怖かった」',
    '{sport}:{a}が{b}に{x}-{y}で勝利。試合後のヒーローインタビューは三秒で終了',
    '{sport}:{a}対{b}は{x}-{y}。雨で途中から全員びしょ濡れ',
  ]],
  local: ['gossip', [
    '灯台のおばけ、SNSのフォロワーが四人に増える',
    '三丁目の自販機、火曜にジュースが二本出る現象を市が調査',
    '島のハト、左側通行を完全に習得',
    '旧市街の古老、ゲーセンの格闘ゲームで二十連勝',
    '港で巨大なメロンが目撃される。関係者は「ノーコメント」',
    '温泉街の猿、湯加減について観光客に厳しく指導',
    '島民の七割が「無限島」を「むげんとう」と正しく読めると判明。残り三割は「むげんじま」派',
    '市役所のエレベーター、なぜか四階だけ行きたがらない',
  ]],
  morning: ['general', ['おはようございます。{day}日目のムゲンシティ、本日も平常運転です(たぶん)', '{day}日目の朝。今日の運勢:ラッキースポットは港の自販機']],
  work: ['gossip', ['{job}の新人が一日で{n}件を達成。同僚「あいつ寝てない」', '{area}で{job}が大活躍。利用者「速すぎて逆に怖い」']],
  mission_s01: ['gossip', ['島に新しい住民。コンビニのおにぎり売り上げがわずかに上昇']],
  mission_s02: ['sports', ['ストリートで新星デビュー。黒鉄レーシング見習い、悔し涙']],
  mission_s03: ['gossip', ['伸びないラーメンの配達、商店街で話題に']],
  mission_s04: ['crime', ['黒鉄会長と市幹部の密会写真が流出か。広報「他人の空似」']],
  mission_s05: ['crime', ['港のコンテナから大量のメロンが消える。黒鉄ホールディングス「メロンなど知らない」']],
  mission_s06: ['crime', ['ネオン街で乱闘騒ぎ。クラブ「月光」は「今夜も営業中」']],
  mission_s07: ['sports', ['温泉街の峠で謎のバトル。目撃者「赤い流れ星を見た」']],
  mission_s08: ['crime', ['深夜の沖合で不審なボート。海の警察「速すぎて見えなかった」']],
  mission_s09: ['general', ['ヘリが車を吊って空を飛ぶ。記者見習いのタクミさん無事救出']],
  mission_s10: ['crime', ['空港から小型機が「ちょっと借ります」。帳簿も一冊行方不明']],
  mission_s11: ['crime', ['鉄島基地で大爆発。黒鉄の払い下げ兵器が全損との情報']],
  mission_s12: ['crime', ['無限銀行の貸金庫から大金。犯人は「返金手続き」と書き置き']],
  mission_s13: ['entertainment', ['無限祭、無事に開催。花火は百年で一番の出来と古老']],
  mission_s14a: ['crime', ['黒鉄ゲンゾウ会長を逮捕。島の権利書は住民の手に']],
  mission_s14b: ['crime', ['黒鉄ゲンゾウ会長が失脚。島の権利書、ネオン街の顔役の手へ']],
};

const RADIO_CATS = { crime: 1, weather: 1, general: 1 };

let gapT = 0;
const coolT = {};
let radioT = 0;
let explosionN = 0;
let explosionT = 0;
let ambientT = 160;
const recent = [];

function areaAt(pos) {
  const W = G.world;
  if (pos && W && W.districtAt) {
    const d = W.districtAt(pos.x, pos.z);
    if (d && d.name) return d.name;
  }
  return pick(['市内', '島の某所', 'ムゲンシティ']);
}

export const news = registerSystem({
  name: 'news',
  order: 87.5,

  /** headlines, newest first */
  feed,
  /** headlines posted since the news app was last opened */
  unread: 0,
  categories: CATEGORY,
  templates: T,

  /** post(text, category='general') → the stored entry. Emits `news {text, category}`. */
  post(text, category) {
    const entry = { text: String(text), category: CATEGORY[category] ? category : category || 'general', day: G.time ? G.time.day : 1, hour: G.time ? G.time.hour : 12, auto: false };
    feed.unshift(entry);
    if (feed.length > MAX) feed.length = MAX;
    this.unread++;
    recent.unshift(entry.text);
    if (recent.length > 12) recent.length = 12;
    G.events.emit('news', { text: entry.text, category: entry.category });
    return entry;
  },

  /** clear() — empties the feed */
  clear() {
    feed.length = 0;
    recent.length = 0;
    this.unread = 0;
  },

  /** addKind(kind, category, texts) — content (activities, world events) adds headline templates */
  addKind(kind, category, texts) {
    if (kind && Array.isArray(texts) && texts.length) T[kind] = [CATEGORY[category] ? category : 'general', texts.slice()];
  },

  /** hasKind(kind) → bool */
  hasKind(kind) {
    return !!T[kind];
  },

  /** headline(kind, data) → a filled template text (not posted) | null */
  headline(kind, data) {
    const t = T[kind];
    if (!t) return null;
    const list = t[1];
    let s = '';
    for (let i = 0; i < 4; i++) {
      s = fill(pick(list), data);
      if (!recent.includes(s)) break;
    }
    return s;
  },

  /** trigger(kind, data) → posted entry | null — bypasses the automatic rate limit */
  trigger(kind, data) {
    const t = T[kind];
    const text = this.headline(kind, data);
    if (!t || !text) return null;
    const e = this.post(text, t[0]);
    e.auto = true;
    if (RADIO_CATS[t[0]]) this._radio(text);
    return e;
  },

  /** automatic, rate-limited headline → entry | null */
  auto(kind, data, force) {
    const t = T[kind];
    if (!t) return null;
    const cat = t[0];
    if (!force && (gapT > 0 || (coolT[cat] || 0) > 0)) return null;
    const text = this.headline(kind, data);
    if (!text || recent.includes(text)) return null;
    gapT = GAP;
    coolT[cat] = CAT_COOL[cat] || 60;
    const e = this.post(text, cat);
    e.auto = true;
    if (RADIO_CATS[cat]) this._radio(text);
    return e;
  },

  /** legacy alias of the stub */
  _auto(text, category) {
    if (gapT > 0) return null;
    gapT = GAP;
    return this.post(text, category);
  },

  /** radio(text) — read a headline as a subtitle bulletin (in a vehicle, rate limited) */
  radio(text) {
    if (G.ui && G.ui.subtitle) G.ui.subtitle(text, { speaker: 'ムゲンFM ニュース', duration: Math.min(7, 2.5 + String(text).length * 0.08) });
  },

  _radio(text) {
    const P = G.player;
    if (radioT > 0 || !P || !P.vehicle) return;
    if (G.missions && G.missions._dialogOpen) return;
    radioT = RADIO_GAP;
    this.radio(text);
  },

  /** state for tests */
  state() {
    return { gap: gapT, cool: Object.assign({}, coolT), radio: radioT, count: feed.length };
  },

  init() {
    const ev = G.events;
    const P = () => G.player;
    ev.on('explosion', (e) => {
      explosionN++;
      explosionT = 4;
      this._lastBoom = e && e.pos ? { x: e.pos.x, z: e.pos.z } : P() ? { x: P().pos.x, z: P().pos.z } : null;
    });
    ev.on('wanted:change', (e) => {
      if (!e) return;
      if (e.level >= 3 && e.level > e.prev) this.auto('chase', { area: areaAt(P() && P().pos), n: 2 + e.level * 2 });
      else if (e.level === 0 && e.prev >= 3) this.auto('escape', {});
    });
    ev.on('vehicle:destroyed', (e) => {
      const v = e && (e.vehicle || e.entity);
      this.auto('wreck', { area: areaAt(v && v.pos) });
    });
    ev.on('stimulus', (e) => {
      if (!e || e.kind !== 'stunt' || e.source !== G.player) return;
      if (Math.random() < 0.35) this.auto('stunt', { area: areaAt(e.pos || (P() && P().pos)) });
    });
    ev.on('fire:start', (e) => {
      if (Math.random() < 0.5) this.auto('fire', { area: areaAt(e && e.pos) });
    });
    ev.on('shop:robbery', (e) => this.auto('robbery', { area: areaAt(e && e.poi ? e.poi : P() && P().pos) }));
    ev.on('police:suspectDown', (e) => this.auto('suspect', { area: areaAt(e && e.suspect && e.suspect.v ? e.suspect.v.pos : P() && P().pos) }));
    ev.on('weather:change', (e) => {
      const w = e && e.weather ? String(e.weather) : '';
      const k = /storm|thunder/.test(w) ? 'weather_storm' : /rain|drizzle/.test(w) ? 'weather_rain' : /fog|mist/.test(w) ? 'weather_fog' : /snow/.test(w) ? 'weather_snow' : /clear|sun/.test(w) ? 'weather_clear' : null;
      if (k) this.auto(k, {});
    });
    ev.on('stock:move', (e) => {
      if (!e || !Number.isFinite(e.pct) || Math.abs(e.pct) < 0.06) return;
      const S = G.economy && G.economy.stocks;
      let name = e.id;
      if (S && S.get) {
        const s = S.get(e.id);
        if (s && s.name) name = s.name;
      }
      this.auto(e.pct > 0 ? 'stock_up' : 'stock_down', { name, pct: Math.round(Math.abs(e.pct) * 100) });
    });
    ev.on('mission:complete', (e) => {
      const m = e && e.mission;
      if (!m || !m.id || e.replay) return;
      let k = 'mission_' + m.id;
      if (m.id === 's14') k = G.missions && G.missions.flags && G.missions.flags.ending === 'B' ? 'mission_s14b' : 'mission_s14a';
      if (T[k]) this.trigger(k, {});
    });
    ev.on('work:end', (e) => {
      if (!e || !(e.tasks >= 5)) return;
      const j = G.missions && G.missions.jobs ? G.missions.jobs.get(e.job) : null;
      this.auto('work', { job: j ? j.name : '仕事', n: e.tasks, area: areaAt(P() && P().pos) });
    });
    ev.on('time:day', (e) => {
      this.auto('morning', { day: e && e.day ? e.day : G.time ? G.time.day : 1 }, true);
    });
    ev.on('game:new', () => {
      this.clear();
      gapT = 0;
      ambientT = 160;
      for (const k of Object.keys(coolT)) coolT[k] = 0;
    });
    ev.on('debug:resetState', () => {
      this.clear();
      gapT = 0;
      radioT = 0;
      explosionN = 0;
      explosionT = 0;
      // the ambient drip restarts too: its phase must not depend on how long the page has run
      ambientT = 160;
      for (const k of Object.keys(coolT)) coolT[k] = 0;
    });
  },

  update(dt) {
    if (gapT > 0) gapT -= dt;
    if (radioT > 0) radioT -= dt;
    for (const k in coolT) if (coolT[k] > 0) coolT[k] -= dt;
    // explosions are batched: one headline for a burst
    if (explosionT > 0) {
      explosionT -= dt;
      if (explosionT <= 0 && explosionN > 0) {
        const n = explosionN;
        explosionN = 0;
        this.auto(n >= 3 ? 'explosions' : 'explosion', { area: areaAt(this._lastBoom), n });
      }
    }
    // a slow drip of sports results and absurd local news
    ambientT -= dt;
    if (ambientT <= 0) {
      ambientT = 240 + Math.random() * 240;
      if (Math.random() < 0.45) {
        const a = pick(TEAMS);
        let b = pick(TEAMS);
        if (b === a) b = TEAMS[(TEAMS.indexOf(a) + 1) % TEAMS.length];
        const x = 1 + Math.floor(Math.random() * 9);
        this.auto('sports', { sport: pick(SPORTS), a, b, x, y: Math.floor(Math.random() * x) });
      } else this.auto('local', {});
    }
  },
});

export default news;
