// MUGEN CITY — the 無限島 story (module `missions`): 14 original missions.
//
// 黒鉄ホールディングスの会長・黒鉄ゲンゾウが島をまるごと買い占め、巨大リゾート「ムゲン・ネオプロジェクト」に
// 作り替えようとしている。島に越してきた主人公は、情報屋ケン、メカニックのミサキ、刑事サエキ、密輸屋ジン、
// ネオン街の顔役リュウ、旧市街の古老ハルばあと出会い、その計画を少しずつ崩していく。
// 最終話で手に入る「島の権利書」をサエキに渡すか(A: 島を守る)リュウに渡すか(B: 島を獲る)で結末が分かれる。
//
// Definitions are declarative (see missions.js / mis_core.js / mis_obj.js). Places are found at run
// time from POIs and world sites (never hard-coded coordinates); `setup` stores them in run.pos.

import { G } from '../../core/game.js';
import { safe, d2, playerRef, groundY, poiNear, giverPoi, poiFront, poiKerb, roadSpot, randomRoad, site, home, seaSpot, clearSpot, offset, ring, roadRoute, routeLength, openGround, shore } from '../mis_util.js';

// ---- place helpers ------------------------------------------------------------------------------

const here = () => playerRef() || home();

/** door spot of a giver POI (role) */
function gspot(role, dist) {
  return poiFront(giverPoi(role), dist == null ? 4 : dist) || home();
}

/** {x,y,z,yaw,name} in front of the POI of `type` nearest `from` within min..max */
function poiSpot(type, from, min, max, dist, random) {
  const p = poiNear(type, from.x, from.z, { min: min || 0, max: max || 0, random: !!random });
  if (!p) return null;
  const s = poiFront(p, dist == null ? 3 : dist);
  s.name = p.name;
  s.poi = p;
  return s;
}

/** kerb-side road spot nearest a place (parking) */
function kerb(s, maxD) {
  if (!s) return null;
  return roadSpot(s.x, s.z, maxD || 160, { kerb: true }) || s;
}

/** lane spot nearest a place (driving start) */
function lane(s, maxD) {
  if (!s) return null;
  return roadSpot(s.x, s.z, maxD || 260) || s;
}

/** a water spot at least `depth` m deep near `s` */
function sea(s, depth, maxR) {
  const w = seaSpot(s.x, s.z, depth || 4, maxR || 2000);
  return w ? { x: w.x, y: 0, z: w.z, yaw: 0 } : null;
}

/**
 * `s` moved where the camera sees it: a spot between the camera and the player (within 2 m of the
 * camera-to-player line, e.g. the giver's door after a restart) becomes one in front of the player
 * relative to the camera yaw, a step to the side. Other spots are returned unchanged.
 */
function inView(s) {
  const P = G.player;
  const rig = G.cameraRig;
  if (!s || !P || P.vehicle || !P.pos || !rig || !Number.isFinite(rig.yaw)) return s;
  const fx = Math.sin(rig.yaw);
  const fz = Math.cos(rig.yaw);
  const rx = s.x - P.pos.x;
  const rz = s.z - P.pos.z;
  const along = rx * fx + rz * fz;
  if (along > 0.8 || along < -9 || Math.abs(rx * fz - rz * fx) >= 2) return s;
  const want = { x: P.pos.x + fx * 3.4 + fz * 1.3, z: P.pos.z + fz * 3.4 - fx * 1.3 };
  const c = clearSpot(want.x, want.z, 0.6);
  if (!c || Math.hypot(c.x - want.x, c.z - want.z) > 1.5 || Math.abs(c.y - P.pos.y) > 1.5) return s;
  return { x: c.x, y: c.y, z: c.z, yaw: s.yaw };
}

function npcAt(run, key, char, s, extra) {
  if (!s) return null;
  const yawTo = (() => {
    const r = here();
    return Math.atan2(r.x - s.x, r.z - s.z);
  })();
  return run.npc(key, Object.assign({ char, pos: { x: s.x, y: NaN, z: s.z }, yaw: yawTo, friendly: true }, extra || null));
}

function wanted(n) {
  if (G.police && G.police.setLevel) safe(() => G.police.setLevel(n), 'setWanted');
}

function attackAll(run, key) {
  for (const e of run.group(key)) if (e && e.alive !== false && e.attack) safe(() => e.attack(G.player), 'attack');
}

function bubble(e, text, s) {
  if (e && G.ui && G.ui.speechBubble) safe(() => G.ui.speechBubble(e, text, s || 3), 'bubble');
}

// ---- the arc --------------------------------------------------------------------------------------

export const STORY = [
  // ------------------------------------------------------------------------------------------------
  {
    id: 's01',
    chapter: 1,
    name: 'ようこそ無限島',
    subtitle: '新生活はコンビニから',
    giver: 'contact',
    who: 'ken',
    intro: 'よう、新入り! 俺はケン。この島のことなら何でも知ってる…と言いたいが、まあ七割だな。まずは島の歩き方から教えてやるよ。',
    passText: 'ケン「スマホにうちの番号入れといたぜ。仕事の話はそっちでな」',
    reward: { minutes: 2, unlock: { text: ['連絡先: 情報屋ケン', 'ミッションアプリ解放'] } },
    medals: { time: [300, 480] },
    // the tutorial never ends in a chase / arrest (police look away for the whole of s01)
    ambient: { traffic: 0.55, ignorePolice: true },
    setup(run) {
      const h = home();
      const sh = poiNear('safehouse', h.x, h.z, { max: 120 });
      run.pos.home = sh ? poiFront(sh, 3.6) : h;
      // a restart / re-accept leaves the player at the door: Ken never stands in front of the camera
      run.pos.ken = inView(gspot('contact', 3));
      const shop = poiSpot('convenience_store', h, 220, 1400, 3);
      run.pos.shop = shop || offset(h, 300, 0);
      run.vars.shopName = shop ? shop.name : 'コンビニ';
    },
    steps: [
      {
        type: 'look',
        amount: 2.6,
        talk: [
          ['ken', 'よう、新入り! 俺はケン。この島一番の情報屋だ。…自称だけどな!'],
          ['ken', 'まずは深呼吸して、周りを見てみな。画面をドラッグすればぐるっと見渡せる。'],
        ],
        setup(run) {
          npcAt(run, 'ken', 'ken', run.pos.ken);
        },
      },
      {
        type: 'goto',
        target: 'ken',
        in: 'foot',
        radius: 2.8,
        label: 'ケン',
        icon: 'person',
        text: 'ケンのところまで歩こう(左下のスティック)',
        setup(run) {
          npcAt(run, 'ken', 'ken', run.pos.ken);
        },
        say: ['ken', 'いい足取りだ。じゃ、次は車だな!'],
      },
      {
        type: 'enter',
        label: '車',
        // 乗る / 奪う never pull a driver out of a passing car here (player.jackBlocked)
        noJack: '人の車はダメ! 印の付いたケンの車に乗ろう',
        text: () => 'ケンの車に乗ろう' + (G.input && G.input.isTouch === false ? '(F キー)' : '(「乗る」をタップ)'),
        talk: [['ken', 'そこの車、乗っていいぞ。鍵? この島じゃ細かいことは気にすんな。…いや、本当はあんたの引っ越し祝いだ。']],
        vehicle(run) {
          const s = G.traffic && G.traffic.starter;
          if (s && !s.wrecked && s.pos && d2(s.pos, here()) < 140) return s;
          return run.vehicle('car', 'kei_car', kerb(run.pos.ken), { color: 0x2de2e6 });
        },
      },
      {
        type: 'map',
        target: 'shop',
        talk: [['ken', '腹減ったろ? 地図を開いてコンビニにピンを立てな。左上のレーダーをタップだ。']],
      },
      {
        type: 'goto',
        target: 'shop',
        in: 'vehicle',
        stop: 3,
        radius: 10,
        icon: 'store',
        checkpoint: true,
        label: (run) => run.vars.shopName,
        text: (run) => run.vars.shopName + 'へドライブ',
        chatter: [
          [4, 'ken', '左側通行だからな。…この島のハトも左側を歩いてる。'],
          [16, 'ken', '信号は守れよ。守らないと、だいたい俺が怒られる。'],
        ],
      },
      {
        type: 'shop',
        target: 'shop',
        label: 'コンビニで何か買おう',
        // broke (hospital fees…)? Ken tops the wallet up once so the step never dead-ends at ¥0
        pocketMoney: { who: 'ken', text: '金がない? 今回は俺のおごりだ。', reason: 'ケンのおごり' },
        talk: [['ken', '車を降りて店に入れ。おにぎりでも何でもいい。島の経済を回すのも住民の務めだ!']],
      },
      {
        type: 'phone',
        talk: [['ken', 'よし。じゃあスマホを開いてみな。地図も連絡先もミッションも、全部そこに入ってる。']],
      },
      {
        type: 'goto',
        target: 'home',
        radius: 7,
        icon: 'home',
        label: '家',
        text: '家に帰ろう',
        checkpoint: true,
        talk: [['ken', '初日はこんなもんだ。家に帰ってセーブしときな。人生にもセーブがあればなあ…']],
      },
      { type: 'save', target: 'home' },
    ],
  },

  // ------------------------------------------------------------------------------------------------
  {
    id: 's02',
    chapter: 2,
    name: 'ストリートデビュー',
    subtitle: '赤とんぼのテスト走行',
    giver: 'racer',
    who: 'misaki',
    requires: ['s01'],
    intro: 'あんたがケンの言ってた新入り? ちょうどいい、うちのテスト車を走らせてくれない? 黒鉄レーシングの連中が峠で好き放題してるの。まずは街で腕試しよ。',
    passText: 'ミサキ「悪くない走りね。バイク一台、持ってっていいわよ」',
    reward: { minutes: 4, risk: 0.5, unlock: { vehicles: [{ id: 'motorcycle', color: 0xff3d71, name: 'ミサキ特製バイク' }] } },
    medals: { time: [150, 240], damage: [10, 40] },
    bonus: [{ text: '1位でゴール', money: 20000, check: (run) => run.vars.place === 1 }],
    setup(run) {
      const g = gspot('racer', 4);
      run.pos.garage = g;
      const rs = poiNear('race_start', g.x, g.z, { min: 150, max: 1600 });
      const st = lane(rs ? poiFront(rs, 0) : randomRoad(g.x, g.z, 200, 500) || g);
      run.pos.start = st;
      const far = randomRoad(st.x, st.z, 900, 1500) || offset(st, 1000, 0);
      run.pos.cps = roadRoute(st, far, 230).slice(0, 7);
    },
    steps: [
      {
        type: 'enter',
        vehicle: 'car',
        label: 'テスト車',
        talk: [
          ['misaki', 'これがテスト車。エンジンはあたしの自信作、ブレーキは…まあ、気合いで。'],
          ['you', '気合いで!?'],
          ['misaki', '冗談よ。半分くらい。'],
        ],
        setup(run) {
          npcAt(run, 'misaki', 'misaki', run.pos.garage);
          run.vehicle('car', 'sports', kerb(run.pos.garage), { color: 0xff3d71 });
        },
      },
      { type: 'goto', target: 'start', in: 'car', stop: 2, radius: 12, icon: 'checkered', label: 'スタートライン', checkpoint: true },
      {
        type: 'wait',
        duration: 3,
        text: 'スタート準備',
        chatter: [
          [0, 'misaki', '相手は黒鉄レーシングの見習い二人。2位以内でゴールしなさい。'],
          [1.6, 'misaki', '3…2…1… GO!'],
        ],
      },
      {
        type: 'race',
        checkpoints: 'cps',
        grid: 'start',
        in: 'car',
        radius: 14,
        place: 2,
        rivals: [
          { id: 'muscle', skill: 0.45, color: 0x222831 },
          { id: 'sports', skill: 0.5, color: 0x3a3f4b },
        ],
        label: 'レースに勝て',
        chatter: [
          [8, 'misaki', 'コーナーは手前で減速! 出口で踏む!'],
          [25, 'misaki', 'いいじゃない! その調子!'],
        ],
        guards: [{ inVehicle: 'car', time: 20, reason: 'テスト車を降りてしまった' }],
      },
      {
        type: 'deliver',
        what: 'vehicle',
        vehicle: 'car',
        target: 'garage',
        radius: 10,
        minHealth: 0.1,
        label: 'ガレージ「赤とんぼ」',
        after: [
          ['misaki', 'ふーん…やるじゃない。黒鉄の連中、顔真っ赤だったわよ。'],
          ['misaki', 'うちの名前は「赤とんぼ」。困ったらいつでも来なさい。修理代は…友達価格で二割増しね。'],
        ],
      },
    ],
  },

  // ------------------------------------------------------------------------------------------------
  {
    id: 's03',
    chapter: 3,
    name: 'アツアツ配達便',
    subtitle: 'ラーメンは伸びる前に',
    giver: 'contact',
    who: 'ken',
    requires: ['s01'],
    intro: '知り合いのラーメン屋の出前持ちが、ぎっくり腰でな。代わりに配達してくれないか? 時間との勝負だ。伸びたラーメンは犯罪だからな!',
    passText: 'ケン「店主が泣いて喜んでたぜ。いや、湯気が目に入っただけかもしれん」',
    reward: { minutes: 3, risk: 0.5, unlock: { gadgets: ['skates'] } },
    medals: { time: [120, 200], damage: [0, 25] },
    bonus: [{ text: 'スクーター無傷', money: 8000, check: (run) => run.metrics.vdamage < 30 }],
    setup(run) {
      const k = gspot('contact', 4);
      run.pos.ken = k;
      const r = poiSpot('restaurant', k, 120, 900, 3);
      run.pos.rest = r || offset(k, 200, 0);
      run.vars.restName = r ? r.name : 'ラーメン屋';
      const a = poiSpot('hotel', run.pos.rest, 350, 1100, 3) || poiSpot('gym', run.pos.rest, 350, 1100, 3) || offset(run.pos.rest, 500, 0);
      run.pos.a1 = a;
      run.vars.a1 = a.name || 'お客さんの家';
      const b = poiSpot('barber', a, 250, 900, 3) || poiSpot('clothing_shop', a, 250, 900, 3) || offset(a, 400, 0);
      run.pos.a2 = b;
      run.vars.a2 = b.name || 'お客さんの家';
    },
    steps: [
      {
        type: 'enter',
        vehicle: 'bike',
        label: '出前スクーター',
        talk: [['ken', 'スクーターはそこだ。出前機付きの本格派。…出前機がなにかは聞くな。俺も知らん。']],
        setup(run) {
          npcAt(run, 'ken', 'ken', run.pos.ken);
          run.vehicle('bike', 'scooter', kerb(run.pos.ken), { color: 0xd94a2b });
        },
      },
      { type: 'goto', target: 'rest', in: 'bike', stop: 3, radius: 9, icon: 'bowl', label: (run) => run.vars.restName, text: (run) => run.vars.restName + 'へ急げ' },
      {
        type: 'pickup',
        items: ['bowl1'],
        label: '岡持ち',
        setup(run) {
          run.item('bowl1', 'pizza', run.pos.rest, { label: '岡持ち' });
        },
        say: ['ken', 'よし受け取った! お客さんが待ってるぞ!'],
      },
      {
        type: 'goto',
        target: 'a1',
        in: 'bike',
        stop: 4,
        radius: 9,
        icon: 'bowl',
        checkpoint: true,
        label: (run) => run.vars.a1,
        text: (run) => run.vars.a1 + 'へ配達',
        time: (run) => Math.round(routeLength(run.pos.rest, run.pos.a1) / 10 + 30),
        timeFail: 'ラーメンが伸びてしまった…',
        chatter: [
          [6, 'ken', 'スープはこぼすなよ。島の道路はスープでできてない。'],
          [20, 'radio', '【ムゲンFM】本日の運勢。出前持ちのあなた、ラッキーアイテムは輪ゴムです。'],
        ],
        say: ['ken', '毎度! 次、二杯目!'],
      },
      {
        type: 'goto',
        target: 'a2',
        in: 'bike',
        stop: 4,
        radius: 9,
        icon: 'bowl',
        label: (run) => run.vars.a2,
        text: (run) => run.vars.a2 + 'へ配達',
        time: (run) => Math.round(routeLength(run.pos.a1, run.pos.a2) / 10 + 28),
        timeFail: '二杯目が伸びてしまった…',
        chatter: [[8, 'ken', 'お客さん、チャーシュー増しだってよ。気持ち急げ!']],
        after: [
          ['ken', 'パーフェクト! 店主からの伝言だ。「伸びない男、伸びない麺」。…意味はわからん。'],
          ['ken', 'そういや最近、黒鉄ホールディングスって会社が商店街を買い漁ってる。ラーメン屋も狙われてるらしい。気をつけな。'],
        ],
      },
    ],
  },

  // ------------------------------------------------------------------------------------------------
  {
    id: 's04',
    chapter: 4,
    name: '尾行のススメ',
    subtitle: '刑事サエキの張り込み',
    giver: 'detective',
    who: 'saeki',
    requires: ['s02', 's03'],
    intro: '君が噂の新入りか。…黒鉄ホールディングスの会長が、今夜ある人物と会う。私は顔が割れている。代わりに尾行して、写真を撮ってきてくれ。',
    passText: 'サエキ「いい写真だ。…ピントは甘いが、悪事にはピッタリ合っている」',
    reward: { minutes: 5, risk: 0.5, unlock: { weapons: [['pistol', 1, 'ハンドガン']] } },
    medals: { time: [200, 320] },
    setup(run) {
      const s = gspot('detective', 4);
      run.pos.office = s;
      const m = poiSpot('restaurant', s, 650, 1400, 4) || poiSpot('bar', s, 600, 1600, 4) || offset(s, 800, 0);
      run.pos.meet = m;
      run.vars.meet = m.name || '料亭';
      run.pos.tstart = randomRoad(s.x, s.z, 110, 220) || lane(offset(s, 150, 0));
    },
    steps: [
      {
        type: 'enter',
        vehicle: 'car',
        label: '覆面車',
        talk: [
          ['saeki', '車は署の覆面車を使え。目立つなよ。…色? 地味な灰色だ。私の人生と同じだ。'],
          ['saeki', '標的は黒塗りのリムジン。近すぎれば気づかれ、離れすぎれば見失う。人間関係と同じだな。'],
        ],
        setup(run) {
          npcAt(run, 'saeki', 'saeki', run.pos.office);
          run.vehicle('car', 'sedan', kerb(run.pos.office), { color: 0x6b7078 });
        },
      },
      {
        type: 'follow',
        target: 'target',
        dest: 'meet',
        radius: 40,
        min: 12,
        max: 130,
        label: '黒鉄のリムジン',
        checkpoint: true,
        setup(run) {
          run.ai('target', 'limo', run.pos.tstart, { mode: 'goto', target: { x: run.pos.meet.x, z: run.pos.meet.z }, speedFactor: 0.75, color: 0x111111, occupants: true });
        },
        chatter: [
          [5, 'saeki', '…焦るな。尾行の極意は、空気になることだ。'],
          [22, 'saeki', '昔、空気になりすぎて同僚に置いて帰られたことがある。'],
          [40, 'saeki', 'あのリムジン、燃費が悪そうだな。悪人は燃費も悪い。'],
        ],
      },
      {
        type: 'photo',
        target: 'kuro',
        range: 55,
        label: '黒鉄会長と密会相手',
        talk: [['saeki', '止まったな。車を降りて、会長と相手の顔が写るように撮れ。スマホで二人をタップだ。']],
        setup(run) {
          const m = run.pos.meet;
          npcAt(run, 'kuro', 'kurogane', offset(m, 1.5, 1), { friendly: false });
          run.npc('official', { preset: 'business_m', name: '市の偉い人', pos: offset(m, 1.5, -1), behavior: 'idle' });
          const t = run.get('target');
          if (t && t.ai && t.ai.setMode) safe(() => t.ai.setMode('stop'), 'limoStop');
        },
        say: ['kurogane', '…ん? 今、何か光らなかったかね?'],
      },
      {
        type: 'losecops',
        level: 2,
        talk: [
          ['kurogane', '君、写真は困るなあ。…もしもし警察? 不審者がいますよ、不審者が。'],
          ['saeki', '通報されたか! 身内に追われるとはな…とにかく振り切れ!'],
        ],
        setup(run) {
          const k = run.get('kuro');
          bubble(k, 'ふっふっふ…', 3);
        },
      },
      {
        type: 'goto',
        target: 'office',
        radius: 8,
        icon: 'police',
        label: 'サエキのもとへ',
        after: [
          ['saeki', '会長と市の都市計画課長…。島の土地をまとめて売る密約か。'],
          ['saeki', '黒鉄ゲンゾウ。島を丸ごと「ムゲン・ネオプロジェクト」とかいうリゾートにする気だ。…これは長い戦いになるぞ。'],
        ],
      },
    ],
  },

  // ------------------------------------------------------------------------------------------------
  {
    id: 's05',
    chapter: 5,
    name: 'コンテナ大作戦',
    subtitle: '港の密輸ケース',
    giver: 'smuggler',
    who: 'jin',
    requires: ['s04'],
    intro: 'よう相棒! 安全第二のジンだ。黒鉄の密輸コンテナが港に入った。中身は島の地権者を脅す材料らしい。ちょいと拝借して、トラックごといただこうぜ!',
    passText: 'ジン「中身は脅しの書類と…なぜか大量の高級メロン。メロンは俺がもらう」',
    reward: { minutes: 6, risk: 1.5, unlock: { gadgets: ['grapple'] } },
    medals: { time: [240, 380], damage: [20, 60] },
    bonus: [{ text: '見つからずにケース回収', money: 25000, check: (run) => !run.vars.spotted }],
    setup(run) {
      run.pos.hide = kerb(gspot('smuggler', 6));
      const p = site('port') || here();
      const y = openGround(p.x, p.z, 14, 600);
      run.pos.yard = y;
      const r = ring(y, 3, 7, 0.4);
      run.pos.c0 = r[0];
      run.pos.c1 = r[1];
      run.pos.c2 = r[2];
      run.pos.truck = clearSpot(y.x + 18, y.z + 6, 4);
    },
    steps: [
      {
        type: 'goto',
        target: 'yard',
        radius: 45,
        icon: 'anchor',
        label: '港のコンテナヤード',
        talk: [
          ['jin', 'ブツは港のヤードだ。見張りがいるから、しゃがんで背後から近づけ。'],
          ['jin', '見つかったら? その時は…走れ! 俺のモットーは安全第二だからな!'],
        ],
      },
      {
        type: 'pickup',
        items: ['c0', 'c1', 'c2'],
        label: '密輸ケース',
        icon: 'bag',
        checkpoint: true,
        text: '見張りに気づかれずにケースを回収しろ',
        setup(run) {
          run.enemies('guards', 4, run.pos.yard, { radius: 15, attack: false, preset: 'gang_a', weapon: 'pistol', faction: 'gang_b' });
          for (const k of ['c0', 'c1', 'c2']) run.item(k, 'case', run.pos[k], { label: '密輸ケース' });
        },
        stealth: {
          group: 'guards',
          view: 16,
          onSpotted(run) {
            run.vars.spotted = true;
            attackAll(run, 'guards');
            run.say('jin', 'バレた! ケースだけは持って逃げろ!');
          },
        },
      },
      {
        type: 'steal',
        vehicle: 'truck',
        label: '黒鉄の輸送トラック',
        setup(run) {
          run.vehicle('truck', 'box_truck', run.pos.truck, { color: 0x30343c });
        },
        say: ['jin', 'トラックごと頂きだ! メロンの匂いがするぜ!'],
      },
      {
        type: 'losecops',
        level: 2,
        talk: [['jin', '港の警報が鳴った! サツを撒け! トラックは傷めるなよ、メロンが泣く!']],
        guards: [{ alive: 'truck', reason: 'トラックが壊された' }],
      },
      {
        type: 'deliver',
        what: 'vehicle',
        vehicle: 'truck',
        target: 'hide',
        radius: 12,
        minHealth: 0.15,
        label: 'ジンの隠れ家',
        after: [
          ['jin', 'おーし、大漁大漁! 脅しの書類はサエキに回しとく。メロンは…経費だ。'],
          ['jin', '礼にフックショットをやるよ。高いところに引っかけて飛ぶやつだ。安全第二でな!'],
        ],
      },
    ],
  },

  // ------------------------------------------------------------------------------------------------
  {
    id: 's06',
    chapter: 6,
    name: 'ネオン街の乱闘',
    subtitle: 'クラブ「月光」防衛戦',
    giver: 'boss',
    who: 'ryu',
    requires: ['s04'],
    hour: 22,
    intro: '…お前が噂の新入りか。うちの系列のクラブに黒鉄の連中が居座って、客を追い出している。追い出し返してこい。素手でな。ここは「おもてなし」の街だ。',
    passText: 'リュウ「見事だ。今夜からネオン街の部屋を一つ使え。…家賃? 気にするな、俺の気分次第だ」',
    reward: { minutes: 5, risk: 1, unlock: { property: { kind: 'safehouse' }, weapons: [['bat', 1, '金属バット']] } },
    medals: { time: [150, 260], damage: [40, 110] },
    setup(run) {
      const r = gspot('boss', 4);
      run.pos.ryu = r;
      const c = poiSpot('bar', r, 50, 700, 5);
      run.pos.club = c || offset(r, 120, 0);
      run.vars.club = c ? c.name : 'クラブ「月光」';
    },
    steps: [
      {
        type: 'goto',
        target: 'club',
        radius: 9,
        icon: 'glass',
        label: (run) => run.vars.club,
        talk: [
          ['ryu', '連中は店の前でたむろしている。銃は使うな。ネオン街の流儀だ。'],
          ['ryu', '…まあ、向こうが先に抜いたら好きにしろ。'],
        ],
        setup(run) {
          npcAt(run, 'ryu', 'ryu', run.pos.ryu);
        },
      },
      {
        type: 'survive',
        at: 'club',
        checkpoint: true,
        label: '黒鉄の手下を叩き出せ',
        waves: [
          { n: 3, radius: 9, weapon: null, preset: 'gang_a', health: 90 },
          { n: 4, radius: 11, weapon: 'bat', preset: 'gang_b', health: 100 },
          { n: 3, radius: 12, weapon: 'knife', preset: 'gang_a', health: 110 },
        ],
        talk: [['goon', 'なんだテメエ? ここは黒鉄さんの貸し切りだぞ!']],
        chatter: [
          [6, 'ryu', '腰を入れろ。腕だけで殴るな。'],
          [20, 'radio', '【ムゲンFM】ネオン街で「にぎやかなイベント」が開催中とのこと。…イベント?'],
        ],
      },
      {
        type: 'kill',
        targets: ['boss'],
        label: '黒服の兄貴',
        setup(run) {
          const b = run.npc('boss', { char: 'goon', name: '黒服の兄貴', pos: offset(run.pos.club, 4, 0), weapon: 'bat', health: 380, preset: 'gang_b', archetype: 'gang', faction: 'gang_b' });
          if (b) {
            b.missionEnemy = true;
            bubble(b, 'よくも弟分たちを! 俺は空手三段…の、友達の兄だ!', 4);
            safe(() => b.attack(G.player), 'bossAttack');
          }
        },
      },
      {
        type: 'goto',
        target: 'ryu',
        radius: 6,
        icon: 'person',
        label: 'リュウに報告',
        after: [
          ['ryu', '…客が戻ってきた。礼を言う。'],
          ['ryu', '黒鉄はネオン街の地上げも始めている。この街は、汚くても俺たちの街だ。売らせはしない。'],
        ],
      },
    ],
  },

  // ------------------------------------------------------------------------------------------------
  {
    id: 's07',
    chapter: 7,
    name: '峠のダウンヒル',
    subtitle: '盗まれたターボを追え',
    giver: 'racer',
    who: 'misaki',
    requires: ['s05', 's06'],
    intro: '大変! 黒鉄レーシングのやつら、うちの試作ターボを盗んで峠に逃げたの! 温泉街の峠道で追いついて、車ごと止めて!',
    passText: 'ミサキ「ターボ、無事に回収! お礼にチューンした一台をあげる。…壊したら泣くわよ。私が」',
    reward: { minutes: 6, risk: 1, unlock: { gadgets: ['glider'], vehicles: [{ id: 'sports', color: 0xff3d71, name: 'ミサキのチューンドカー' }] } },
    medals: { time: [240, 400], damage: [15, 50] },
    setup(run) {
      const g = gspot('racer', 4);
      run.pos.garage = g;
      const o = site('onsen') || site('peak') || offset(g, 1500, 0);
      const top = lane(o, 600);
      run.pos.top = top;
      run.pos.rstart = lane(offset(top, 30, 0), 120) || top;
      run.pos.city = lane(offset(g, 0, 150), 400) || g;
    },
    steps: [
      {
        type: 'enter',
        vehicle: 'car',
        label: 'ミサキの愛車',
        talk: [
          ['misaki', 'あたしの愛車を貸すわ。峠の入り口で待ち伏せして、降りてくるところを止めるのよ!'],
          ['misaki', '車体を何度もぶつければ止まるはず。…愛車にもぶつかるけど。…いいわ、許す。'],
        ],
        setup(run) {
          npcAt(run, 'misaki', 'misaki', run.pos.garage);
          run.vehicle('car', 'supercar', kerb(run.pos.garage), { color: 0xff3d71 });
        },
      },
      { type: 'goto', target: 'top', in: 'car', radius: 28, icon: 'mountain', label: '温泉街の峠', checkpoint: true },
      {
        type: 'chase',
        target: 'rival',
        takedown: 'health',
        health: 0.45,
        escape: 380,
        escapeTime: 10,
        dest: 'city',
        radius: 35,
        label: '黒鉄レーシング',
        setup(run) {
          const v = run.ai('rival', 'sports', run.pos.rstart, { mode: 'goto', target: { x: run.pos.city.x, z: run.pos.city.z }, speedFactor: 1.0, aggression: 0.7, color: 0x16181d });
          if (v) run.vars.rivalSeen = true;
        },
        onDone(run) {
          const v = run.get('rival');
          const p = v && v.pos ? { x: v.pos.x + 3, z: v.pos.z + 2 } : here();
          run.pos.parts = clearSpot(p.x, p.z, 2);
          run.item('parts', 'case', run.pos.parts, { label: '試作ターボ' });
          if (v && v.ai && v.ai.setMode) safe(() => v.ai.setMode('stop'), 'rivalStop');
        },
        chatter: [
          [3, 'misaki', 'いた! 黒いスポーツカー! 逃がすんじゃないわよ!'],
          [18, 'misaki', 'ヘアピンの立ち上がりで並べて、横からドン!'],
        ],
      },
      {
        type: 'pickup',
        items: ['parts'],
        label: '試作ターボ',
        say: ['misaki', '確保! それ、あたしの三ヶ月分の睡眠時間なの!'],
      },
      {
        type: 'goto',
        target: 'garage',
        radius: 10,
        icon: 'wrench',
        label: 'ガレージ「赤とんぼ」',
        after: [
          ['misaki', 'ありがと…ほんとに。黒鉄のやつら、島の整備工場を全部潰して、自分の系列にする気なのよ。'],
          ['misaki', 'でも、あんたがいれば何とかなる気がしてきた。…調子に乗らないでよね。'],
        ],
      },
    ],
  },

  // ------------------------------------------------------------------------------------------------
  {
    id: 's08',
    chapter: 8,
    name: '月夜の密輸',
    subtitle: '沖の積み荷と海上追跡',
    giver: 'smuggler',
    who: 'jin',
    requires: ['s07'],
    hour: 23,
    intro: '今夜は月がきれいだ。つまり…密輸日和ってことさ! 黒鉄が島外から運び込む証拠品を、沖で先にかっさらう。ボートの運転はできるな? できなくても今夜できるようになる!',
    passText: 'ジン「積み荷は黒鉄の裏取引の証拠と…またメロン。あいつらメロン好きすぎだろ」',
    reward: { minutes: 7, risk: 1.5, unlock: { vehicles: [{ id: 'speedboat', color: 0xffb547, name: 'スピードボート「飛魚」' }] } },
    medals: { time: [260, 420] },
    setup(run) {
      const j = gspot('smuggler', 4);
      const m = poiSpot('marina', j, 0, 0, 4) || poiSpot('boat_dock', j, 0, 0, 4) || shore(j.x, j.z) || j;
      run.pos.dock = m;
      run.vars.dock = m.name || 'マリーナ';
      run.pos.boat = sea(m, 2.5, 400) || sea(m, 1.5, 900) || m;
      const out = sea({ x: run.pos.boat.x + (run.pos.boat.x - m.x) * 8, z: run.pos.boat.z + (run.pos.boat.z - m.z) * 8 }, 14, 2500) || sea(run.pos.boat, 14, 3000) || run.pos.boat;
      run.pos.drop = out;
      const r = ring(out, 3, 16, 0.2);
      for (let i = 0; i < 3; i++) run.pos['cr' + i] = { x: r[i].x, z: r[i].z };
      const pier = poiSpot('pier', out, 200, 0, 2) || poiSpot('boat_dock', out, 200, 0, 2) || m;
      run.pos.land = sea(pier, 2, 400) || pier;
    },
    steps: [
      { type: 'goto', target: 'dock', radius: 14, icon: 'anchor', label: (run) => run.vars.dock, talk: [['jin', 'まずはマリーナだ。ボートは用意してある。…正確には「借りてある」。']] },
      {
        type: 'enter',
        vehicle: 'boat',
        label: 'スピードボート',
        setup(run) {
          run.vehicle('boat', 'speedboat', run.pos.boat, { color: 0xffb547 });
        },
      },
      {
        type: 'goto',
        target: 'drop',
        in: 'boat',
        radius: 45,
        icon: 'anchor',
        label: '沖の受け渡し地点',
        checkpoint: true,
        chatter: [
          [5, 'jin', '波が高い時は斜めに乗り越えろ。正面からいくと…まあ、空を飛べる。'],
          [20, 'radio', '【ムゲンFM】深夜の天気です。今夜は月、ところにより密輸。'],
        ],
      },
      {
        type: 'pickup',
        items: ['cr0', 'cr1', 'cr2'],
        label: '浮かぶ積み荷',
        icon: 'gift',
        radius: 8,
        setup(run) {
          for (let i = 0; i < 3; i++) run.item('cr' + i, 'crate', run.pos['cr' + i], { label: '積み荷', radius: 8 });
        },
        say: ['jin', '全部拾ったな! …おっと、ライトがこっちに来るぞ!'],
      },
      {
        type: 'losecops',
        level: 2,
        talk: [['jin', '海の警察だ! 捕まったら俺は全部お前のせいにする! …冗談だ、半分な!']],
        guards: [{ alive: 'boat', reason: 'ボートが沈んだ' }],
      },
      {
        type: 'goto',
        target: 'land',
        in: 'boat',
        radius: 32,
        stop: 5,
        icon: 'anchor',
        label: 'ジンの隠し桟橋',
        after: [
          ['jin', 'ナイス操船! 証拠はサエキに、メロンは…今夜のデザートだ。'],
          ['jin', 'そうそう、ハルばあが呼んでたぜ。なんでも、孫が山で困ってるとか。'],
        ],
      },
    ],
  },

  // ------------------------------------------------------------------------------------------------
  {
    id: 's09',
    chapter: 9,
    name: '空からの救出',
    subtitle: 'タクミと崖っぷちの軽自動車',
    giver: 'elder',
    who: 'haru',
    requires: ['s07'],
    intro: 'おお、来たかい。孫のタクミがダムの上の道で車ごと立ち往生してしもうた。黒鉄の秘密を嗅ぎまわっとったらしい。ジンのヘリで、車ごと吊って連れて帰っておくれ。',
    passText: 'ハルばあ「ありがとうよ。お礼に漬物を…いらない? そうかい、じゃあ代わりにドローンをあげよう」',
    reward: { minutes: 7, risk: 1, unlock: { gadgets: ['drone'] } },
    medals: { time: [240, 400] },
    setup(run) {
      const h = gspot('elder', 4);
      run.pos.haru = h;
      const hp = poiNear('helipad', h.x, h.z) || poiNear('hangar', h.x, h.z);
      const pad = hp ? poiFront(hp, 0) : h;
      run.pos.pad = pad;
      run.pos.heli = clearSpot(pad.x, pad.z, 7);
      const dam = site('dam') || site('peak') || offset(h, 1200, 0);
      run.pos.crash = lane(dam, 500) || dam;
      run.pos.drop = openGround(h.x, h.z, 9, 500);
    },
    steps: [
      {
        type: 'goto',
        target: 'pad',
        radius: 16,
        icon: 'helipad',
        label: 'ヘリポート',
        talk: [
          ['haru', 'ジンには話を通してある。ヘリポートへお行き。'],
          ['haru', '…それとな、タクミには内緒じゃが、わしゃ昔、島一番のヘリ乗りだったんじゃよ。本当じゃよ?'],
        ],
        setup(run) {
          npcAt(run, 'haru', 'haru', run.pos.haru);
        },
      },
      {
        type: 'enter',
        vehicle: 'heli',
        label: 'ヘリ「はやぶさ」',
        setup(run) {
          run.vehicle('heli', 'helicopter', run.pos.heli, { color: 0xffb547 });
        },
        say: ['jin', 'ジンだ。ヘリは貸してやる。燃料代はハルばあの漬物でいい。…いや、やっぱり現金で。'],
      },
      {
        type: 'goto',
        target: 'crash',
        in: 'heli',
        air: 30,
        radius: 50,
        dy: Infinity,
        icon: 'car',
        label: 'タクミの車',
        checkpoint: true,
        setup(run) {
          const v = run.vehicle('tcar', 'kei_car', run.pos.crash, { color: 0xffd23f });
          if (v) v.health = (v.maxHealth || 1000) * 0.55;
          npcAt(run, 'takumi', 'takumi', offset(run.pos.crash, 0, 3));
        },
        chatter: [
          [6, 'jin', '上昇は左のレバー…じゃなくてボタンだ。この機体、説明書がメロンの箱に入ってた。'],
          [20, 'takumi', 'こちらタクミ! 黒鉄の連中に追われて、道を外れて…助けてくださーい!'],
        ],
      },
      {
        type: 'lift',
        cargo: 'tcar',
        dest: 'drop',
        radius: 22,
        label: 'タクミの車',
        destLabel: 'ハルばあの家',
        talk: [['takumi', '車ごと!? 本気ですか!? …あ、乗ったままじゃなくていいんですね、よかった…']],
        guards: [{ alive: 'tcar', reason: 'タクミの車が壊れてしまった' }],
        onDone(run) {
          const t = run.get('takumi');
          if (t) safe(() => t.goTo ? t.goTo(run.pos.drop) : null, 'takumiGo');
        },
      },
      {
        type: 'wait',
        duration: 1,
        text: '着陸',
        after: [
          ['takumi', 'ありがとうございます! ぼく、記者見習いなんです。黒鉄の計画、ダムの水利権まで買い取る気なんですよ!'],
          ['haru', 'タクミ、無茶をするでない。…が、よう調べた。島はわしらのもんじゃ。'],
          ['takumi', '空港の格納庫に、黒鉄の裏帳簿があるらしいです。サエキさんに伝えてください!'],
        ],
      },
    ],
  },

  // ------------------------------------------------------------------------------------------------
  {
    id: 's10',
    chapter: 10,
    name: '空港潜入',
    subtitle: '裏帳簿とプロペラ機',
    giver: 'detective',
    who: 'saeki',
    requires: ['s08', 's09'],
    hour: 21,
    intro: 'タクミ君の情報どおり、黒鉄の裏帳簿は空港の格納庫だ。警備員に見つからずに帳簿を奪い、そのままプロペラ機で脱出しろ。…操縦? 大丈夫だ、飛行機は大体まっすぐ飛ぶ。',
    passText: 'サエキ「帳簿は確保した。…ところで、飛行機はどこに置いてきた? いや、聞かないでおこう」',
    reward: { minutes: 8, risk: 1.5, unlock: { vehicles: [{ id: 'prop_plane', color: 0xffffff, name: 'プロペラ機「つばめ」' }] } },
    medals: { time: [260, 420] },
    bonus: [{ text: '見つからずに帳簿を奪取', money: 30000, check: (run) => !run.vars.spotted }],
    setup(run) {
      const rw = site('runway') || here();
      const hg = poiNear('hangar', rw.x, rw.z);
      const hs = hg ? poiFront(hg, 10) : clearSpot(rw.x + 60, rw.z + 60, 4);
      run.pos.yard = hs;
      run.pos.ledger = hg ? poiFront(hg, 3) : hs;
      const yaw = Number(rw.yaw) || 0;
      const L = Number(rw.length) || 900;
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      run.pos.plane = { x: rw.x - fx * L * 0.38, y: groundY(rw.x - fx * L * 0.38, rw.z - fz * L * 0.38), z: rw.z - fz * L * 0.38, yaw };
      const sx = rw.x + fx * L * 0.7;
      const sz = rw.z + fz * L * 0.7;
      const beach = site('beach');
      const lz = beach ? openGround(beach.x, beach.z, 12, 900) : openGround(sx + fx * 1600, sz + fz * 1600, 12, 1500);
      run.pos.lz = lz;
      const rings = [];
      for (let i = 0; i < 5; i++) {
        const k = (i + 1) / 6.5;
        const x = sx + (lz.x - sx) * k;
        const z = sz + (lz.z - sz) * k;
        const base = Math.max(0, groundY(x, z));
        rings.push({ x, y: base + 70 + i * 6, z });
      }
      run.pos.rings = rings;
    },
    steps: [
      {
        type: 'goto',
        target: 'yard',
        radius: 35,
        icon: 'hangar',
        label: '空港の格納庫',
        talk: [
          ['saeki', '警備員は四人。しゃがめば足音も気配も小さくなる。夜は視界も悪い。味方につけろ。'],
          ['saeki', '…私も昔、張り込み中にしゃがみすぎて、立てなくなったことがある。腰には気をつけろ。'],
        ],
      },
      {
        type: 'pickup',
        items: ['ledger'],
        label: '裏帳簿',
        icon: 'news',
        checkpoint: true,
        text: '警備員に見つからずに裏帳簿を奪え',
        setup(run) {
          run.enemies('guards', 4, run.pos.yard, { radius: 14, attack: false, preset: 'police', weapon: 'pistol', faction: 'gang_b', name: '警備員' });
          run.item('ledger', 'evidence', run.pos.ledger, { label: '裏帳簿' });
        },
        stealth: {
          group: 'guards',
          view: 17,
          onSpotted(run) {
            run.vars.spotted = true;
            attackAll(run, 'guards');
            run.say('saeki', '見つかったか! 構わん、帳簿を奪って飛べ!');
          },
        },
      },
      {
        type: 'steal',
        vehicle: 'plane',
        label: 'プロペラ機「つばめ」',
        setup(run) {
          run.vehicle('plane', 'prop_plane', run.pos.plane, { color: 0xffffff });
        },
        say: ['saeki', '滑走路をまっすぐ加速して、機首を上げろ。祈るのは離陸してからだ。'],
      },
      {
        type: 'rings',
        checkpoints: 'rings',
        rings: true,
        ringRadius: 16,
        in: 'plane',
        checkpoint: true,
        label: '光るリングをくぐって海岸へ',
        chatter: [
          [5, 'saeki', '黒鉄のジェットが追ってくる前に、リングに沿って低空で抜けろ。'],
          [25, 'radio', '【ムゲンFM】空港から「ちょっと借ります」と書かれたメモが見つかったそうです。'],
        ],
      },
      {
        type: 'goto',
        target: 'lz',
        in: 'foot',
        radius: 45,
        dy: Infinity,
        icon: 'parachute',
        label: '海岸に降下',
        text: '飛行機から飛び降りて、海岸にパラシュート降下しろ',
        after: [
          ['saeki', '見事な着地だ。帳簿には…島の議員の半分の名前がある。黒鉄め、島ごと買う気だな。'],
          ['saeki', 'あとは奴の「力」を削ぐ。ジンが鉄島基地で何か掴んだらしい。'],
        ],
      },
    ],
  },

  // ------------------------------------------------------------------------------------------------
  {
    id: 's11',
    chapter: 11,
    name: '鉄島基地襲撃',
    subtitle: '払い下げ戦車「鉄牛」',
    giver: 'smuggler',
    who: 'jin',
    requires: ['s10'],
    intro: '帳簿によると、黒鉄は鉄島基地の払い下げ兵器を「警備用」に買い取ってる。警備用の戦車ってなんだよ! 祭りの夜に使う気だ。先に戦車をいただいて、残りはぶっ壊す!',
    passText: 'ジン「戦車はお前のガレージに入れといた。…どうやって入れたかは企業秘密だ」',
    reward: { minutes: 9, risk: 2, unlock: { vehicles: [{ id: 'tank', color: 0x5a6b3c, name: '戦車「鉄牛」' }], weapons: [['rifle', 1, 'アサルトライフル']] } },
    medals: { time: [300, 480], damage: [40, 120] },
    ambient: { ignorePolice: false },
    setup(run) {
      const j = gspot('smuggler', 4);
      run.pos.jin = j;
      const hp = poiNear('helipad', j.x, j.z) || poiNear('hangar', j.x, j.z);
      const pad = hp ? poiFront(hp, 0) : j;
      run.pos.pad = pad;
      run.pos.heli = clearSpot(pad.x, pad.z, 7);
      const b = site('military_base') || offset(j, 2000, 0);
      run.pos.base = { x: b.x, y: groundY(b.x, b.z), z: b.z };
      run.pos.lz = openGround(b.x, b.z, 12, 500);
      run.pos.tank = clearSpot(run.pos.lz.x + 25, run.pos.lz.z + 10, 5);
      const r = ring(run.pos.lz, 3, 55, 1.1);
      run.pos.t0 = clearSpot(r[0].x, r[0].z, 5);
      run.pos.t1 = clearSpot(r[1].x, r[1].z, 5);
      run.pos.t2 = clearSpot(r[2].x, r[2].z, 4);
      run.pos.exit = openGround(b.x - 260, b.z + 120, 10, 500);
    },
    steps: [
      { type: 'goto', target: 'pad', radius: 16, icon: 'helipad', label: 'ヘリポート', talk: [['jin', 'ヘリで島に乗り込むぞ。操縦はお前だ。俺は後ろで…応援する!']] },
      {
        type: 'enter',
        vehicle: 'heli',
        label: 'ヘリ',
        setup(run) {
          run.vehicle('heli', 'helicopter', run.pos.heli, { color: 0x3c4a33 });
        },
      },
      {
        type: 'goto',
        target: 'lz',
        in: 'heli',
        air: 25,
        radius: 60,
        dy: Infinity,
        icon: 'military',
        label: '鉄島基地',
        checkpoint: true,
        chatter: [[8, 'jin', 'レーダー? 大丈夫、黒鉄がケチって電気代滞納してる。今は止まってるはずだ!']],
      },
      {
        type: 'enter',
        vehicle: 'tank',
        label: '戦車「鉄牛」',
        talk: [['jin', '着いたら降りて戦車に乗れ! 見張りが撃ってくるぞ、急げ!']],
        setup(run) {
          run.vehicle('tank', 'tank', run.pos.tank, { color: 0x5a6b3c });
          run.enemies('soldiers', 4, run.pos.tank, { radius: 26, preset: 'soldier', weapon: 'rifle', health: 120, skill: 0.35, faction: 'gang_b' });
        },
      },
      {
        type: 'destroy',
        targets: ['apc0', 'apc1', 'dump'],
        label: '黒鉄の兵器',
        checkpoint: true,
        setup(run) {
          run.vehicle('apc0', 'apc', run.pos.t0, { color: 0x30343c, locked: true });
          run.vehicle('apc1', 'apc', run.pos.t1, { color: 0x30343c, locked: true });
          run.struct('dump', 'shed', run.pos.t2);
        },
        chatter: [
          [4, 'jin', '主砲は攻撃ボタンだ! 装甲車二台と弾薬庫を吹っ飛ばせ!'],
          [20, 'radio', '【ムゲンFM】鉄島方面から花火のような音が…花火大会は明日のはずですが…'],
        ],
      },
      {
        type: 'survive',
        at: 'lz',
        label: '増援を撃退しろ',
        waves: [{ n: 4, radius: 30, preset: 'soldier', weapon: 'rifle', health: 120, skill: 0.35 }],
      },
      {
        type: 'goto',
        target: 'exit',
        in: 'tank',
        radius: 25,
        icon: 'flag',
        label: '回収ポイント',
        after: [
          ['jin', '最高だぜ相棒! これで黒鉄の「警備用」兵器はスクラップだ!'],
          ['jin', '…次は祭りだな。ハルばあの話じゃ、黒鉄は祭りの夜に神社の土地をまとめて押さえる気らしい。'],
        ],
      },
    ],
  },

  // ------------------------------------------------------------------------------------------------
  {
    id: 's12',
    chapter: 12,
    name: '金庫破りの午後',
    subtitle: '黒鉄の裏金を奪還せよ',
    giver: 'boss',
    who: 'ryu',
    requires: ['s10'],
    hour: 15,
    intro: '黒鉄の裏金は無限銀行の貸金庫だ。島の地権者から巻き上げた金を、島に返す。…強盗? 違う、「返金手続き」だ。逃げ方は自分で選べ。',
    passText: 'リュウ「金は地権者たちに返す。…一割は手数料だ。お前の分も入っている」',
    reward: { minutes: 10, risk: 2, unlock: { property: { kind: 'business' } } },
    medals: { time: [240, 400], damage: [30, 90] },
    bonus: [{ text: 'バッグを全部回収', money: 50000, check: (run) => (run.vars.carried || 0) >= 3 }],
    setup(run) {
      const r = gspot('boss', 4);
      run.pos.ryu = r;
      const b = poiSpot('bank', r, 0, 0, 4) || offset(r, 300, 0);
      run.pos.bank = b;
      run.vars.bank = b.name || '無限銀行';
      run.pos.vault = poiSpot('bank', r, 0, 0, 1.5) || b;
      const bag = ring(b, 3, 3.5, 0.5);
      for (let i = 0; i < 3; i++) run.pos['bag' + i] = bag[i];
      run.pos.car = kerb(b);
      run.pos.hspot = openGround(b.x, b.z, 9, 600);
      run.pos.hide = kerb(r);
      run.pos.roof = openGround(r.x, r.z, 9, 600);
    },
    steps: [
      {
        type: 'choice',
        key: 'getaway',
        who: 'ryu',
        prompt: '逃走手段はどうする?',
        choices: [
          { label: 'ミサキの車で逃げる', sub: '地上戦。路地を縫って追っ手を撒く', icon: 'car' },
          { label: 'ジンのヘリで逃げる', sub: '空から一気に。ただし目立つ', icon: 'heli' },
        ],
        talk: [
          ['ryu', '作戦は単純だ。入る、開ける、持つ、逃げる。'],
          ['ryu', '…四つもある。単純ではなかったな。'],
        ],
        setup(run) {
          npcAt(run, 'ryu', 'ryu', run.pos.ryu);
        },
      },
      { type: 'goto', target: 'bank', radius: 8, icon: 'bank', label: (run) => run.vars.bank, checkpoint: true },
      {
        type: 'hold',
        target: 'vault',
        in: 'foot',
        radius: 5,
        duration: 10,
        icon: 'lock',
        label: '金庫の前で解錠を待て(その場で待機)',
        talk: [['ryu', '金庫の暗証番号は会長の誕生日だそうだ。…ドリルで開ける。誕生日は知らん。']],
        onDone(run) {
          wanted(3);
          for (let i = 0; i < 3; i++) run.item('bag' + i, 'bag', run.pos['bag' + i], { label: '札束バッグ' });
        },
        say: ['ryu', '開いた! 警報も鳴った! 予定どおりだ!'],
      },
      { type: 'pickup', items: ['bag0', 'bag1', 'bag2'], label: '札束バッグ', icon: 'cash', count: 2, time: 45, timeFail: '機動隊に包囲された', text: '札束バッグを回収しろ(2つ以上)' },
      {
        type: 'enter',
        vehicle: 'car',
        label: 'ミサキの逃走車',
        when: (run) => run.vars.getaway !== 1,
        setup(run) {
          run.vehicle('car', 'muscle', run.pos.car, { color: 0xff3d71 });
        },
        say: ['misaki', '乗って! シートベルトは心の中で締めて!'],
      },
      {
        type: 'enter',
        vehicle: 'heli',
        label: 'ジンのヘリ',
        when: (run) => run.vars.getaway === 1,
        setup(run) {
          run.vehicle('heli', 'helicopter', run.pos.hspot, { color: 0xffb547 });
        },
        say: ['jin', '空のタクシーだ! 料金は後払い、チップは前払いだ!'],
      },
      { type: 'losecops', label: '警察を振り切れ', checkpoint: true },
      { type: 'deliver', what: 'vehicle', vehicle: 'car', target: 'hide', radius: 12, label: 'リュウの店', when: (run) => run.vars.getaway !== 1 },
      { type: 'goto', target: 'roof', in: 'heli', radius: 30, dy: Infinity, air: 20, icon: 'helipad', label: 'リュウの店の近く', when: (run) => run.vars.getaway === 1 },
      {
        type: 'talk',
        talk: [
          ['ryu', '…完璧だ。黒鉄は今ごろ、空の金庫を見て腰を抜かしている。'],
          ['ryu', '残るは祭りの夜だ。奴は追い詰められた。追い詰められた奴は、何をするかわからん。'],
        ],
      },
    ],
  },

  // ------------------------------------------------------------------------------------------------
  {
    id: 's13',
    chapter: 13,
    name: '無限祭の夜',
    subtitle: '神社を守り抜け',
    giver: 'elder',
    who: 'haru',
    requires: ['s11', 's12'],
    hour: 20,
    intro: '今夜は百年続く無限祭じゃ。黒鉄の連中が祭りを潰して、神社の土地を差し押さえに来るらしい。わしは逃げんよ。…お前さんも、手伝ってくれるかい?',
    passText: 'ハルばあ「よう守ってくれた。花火がきれいじゃのう…百年分の中で、今年が一番じゃ」',
    reward: { minutes: 9, risk: 1.5, unlock: { gadgets: ['fwlauncher', 'boombox'] } },
    medals: { time: [260, 420], damage: [40, 110] },
    setup(run) {
      const h = gspot('elder', 4);
      run.pos.haru = h;
      const s = poiSpot('shrine', h, 0, 0, 7) || poiSpot('temple', h, 0, 0, 7) || offset(h, 150, 0);
      run.pos.shrine = s;
      run.vars.shrine = s.name || '神社';
      run.pos.vstart = lane(offset(s, 25, 0), 200) || s;
      run.pos.vdest = randomRoad(s.x, s.z, 900, 1400) || offset(s, 1000, 0);
    },
    steps: [
      {
        type: 'goto',
        target: 'shrine',
        radius: 12,
        icon: 'torii',
        label: (run) => run.vars.shrine,
        talk: [
          ['haru', 'さあ、お祭りじゃ。屋台の焼きそばは三百円。黒鉄の手下は…タダで追い返しておくれ。'],
          ['takumi', 'ぼく、記事にします! 「祭りを守った謎の新人」って!'],
        ],
        setup(run) {
          const s = run.pos.shrine;
          npcAt(run, 'haruF', 'haru', offset(s, -2, 2));
          npcAt(run, 'takumiF', 'takumi', offset(s, -2, -2));
          const r = ring(s, 5, 9, 0.3);
          for (let i = 0; i < 5; i++) run.npc('crowd' + i, { preset: 'festival', pos: r[i], yaw: r[i].yaw, behavior: 'idle' });
        },
      },
      {
        type: 'survive',
        at: 'shrine',
        defend: 'haruF',
        checkpoint: true,
        label: '祭りを守れ',
        waves: [
          { n: 3, radius: 22, weapon: 'bat', preset: 'gang_a' },
          { n: 4, radius: 26, weapon: 'pistol', preset: 'gang_b' },
          { n: 4, radius: 28, weapon: 'smg', preset: 'gang_b', health: 130 },
        ],
        setup(run) {
          const s = run.pos.shrine;
          npcAt(run, 'haruF', 'haru', offset(s, -2, 2));
        },
        talk: [['goon', '黒鉄ホールディングスだ! この祭りは本日をもって中止…いてっ! 誰だ綿あめ投げたの!']],
        chatter: [
          [8, 'haru', 'ほれ、右から来とるぞ! わしの目はまだまだ現役じゃ!'],
          [30, 'takumi', 'すごい…これ、一面トップですよ!'],
        ],
      },
      {
        type: 'chase',
        target: 'van',
        takedown: 'stop',
        escape: 360,
        dest: 'vdest',
        radius: 30,
        label: '御神体泥棒のバン',
        talk: [['haru', 'しまった! あやつら、御神体を盗んでバンで逃げよった! 追いかけるんじゃ!']],
        setup(run) {
          run.ai('van', 'van', run.pos.vstart, { mode: 'goto', target: { x: run.pos.vdest.x, z: run.pos.vdest.z }, speedFactor: 0.9, color: 0x22252b });
          const s = run.pos.shrine;
          run.vehicle('ride', 'compact', kerb(s), { color: 0x3ddc97 });
        },
        onDone(run) {
          const v = run.get('van');
          const p = v && v.pos ? v.pos : here();
          run.pos.relic = clearSpot(p.x + 3, p.z + 3, 2);
          run.item('relic', 'crate', run.pos.relic, { label: '御神体' });
        },
      },
      { type: 'pickup', items: ['relic'], label: '御神体', say: ['takumi', '取り返した! 中身は…招き猫? 御神体って招き猫だったんだ…'] },
      { type: 'goto', target: 'shrine', radius: 10, icon: 'torii', label: (run) => run.vars.shrine + 'へ戻る' },
      {
        type: 'wait',
        duration: 5,
        text: 'ハルばあと花火を見よう',
        setup(run) {
          const s = run.pos.shrine;
          if (G.particles && G.particles.emit) {
            for (let i = 0; i < 4; i++) safe(() => G.particles.emit('firework', { x: s.x + (i - 1.5) * 12, y: groundY(s.x, s.z) + 45 + i * 6, z: s.z - 30 }, { count: 60 }), 'fw');
          }
        },
        chatter: [
          [0.5, 'haru', '…きれいじゃのう。'],
          [2.8, 'takumi', 'ばあちゃん、泣いてる?'],
          [4.2, 'haru', '煙が目にしみただけじゃ。'],
        ],
        after: [
          ['haru', 'ありがとうよ。…黒鉄は明日、島の権利書を持って島を出るそうじゃ。サエキとリュウが待っとる。'],
        ],
      },
    ],
  },

  // ------------------------------------------------------------------------------------------------
  {
    id: 's14',
    chapter: 14,
    name: '無限島の行方',
    subtitle: '最終話',
    giver: 'detective',
    who: 'saeki',
    requires: ['s13'],
    intro: '黒鉄ゲンゾウが島の権利書を持って港へ向かっている。装甲リムジンと護衛車だ。止めて、権利書を取り返せ。…その先は、君が決めろ。',
    passText: '無限島に朝が来た。',
    reward: { minutes: 12, risk: 2, unlock: { property: { kind: 'safehouse', best: true }, text: ['エンディング到達'] } },
    medals: { time: [300, 480], damage: [40, 120] },
    setup(run) {
      const s = gspot('detective', 4);
      run.pos.saeki = s;
      run.pos.ryu = gspot('boss', 4);
      run.pos.lstart = randomRoad(s.x, s.z, 260, 420) || lane(offset(s, 300, 0));
      const port = site('port') || offset(s, 2000, 0);
      run.pos.port = lane(port, 600) || port;
    },
    endingText(run) {
      return run.vars.ending === 1
        ? 'ENDING B「島を獲る者」 — 権利書はリュウの手に。無限島はネオンと共に、新しい顔役たちの島になった。'
        : 'ENDING A「島を守る者」 — 権利書はサエキの手で住民に返された。無限島は今日も、少し騒がしくて平和だ。';
    },
    steps: [
      {
        type: 'enter',
        vehicle: 'car',
        label: '追跡車',
        talk: [
          ['saeki', '仲間たちが道を塞いでくれている。君は奴のリムジンだけを追え。'],
          ['ryu', '…俺も一枚かませてもらう。権利書を取り返したら、一度俺のところへ持ってこい。'],
          ['saeki', 'リュウ、余計なことを言うな。'],
          ['ryu', '選ぶのはあいつだ、刑事さん。'],
          ['kurogane', 'ふはは! この島は私が買ったのだ! 領収書もある! 但し書きは「島代」だ!'],
        ],
        setup(run) {
          npcAt(run, 'saeki', 'saeki', run.pos.saeki);
          run.vehicle('car', 'muscle', kerb(run.pos.saeki), { color: 0x2de2e6 });
        },
      },
      {
        type: 'chase',
        target: 'limo',
        takedown: 'stop',
        escape: 420,
        escapeTime: 12,
        dest: 'port',
        radius: 45,
        label: '黒鉄の装甲リムジン',
        checkpoint: true,
        setup(run) {
          const l = run.ai('limo', 'limo', run.pos.lstart, { mode: 'goto', target: { x: run.pos.port.x, z: run.pos.port.z }, speedFactor: 0.85, color: 0x0d0d0d });
          if (l) {
            l.maxHealth = (l.maxHealth || 1000) * 1.4;
            const s1 = offset(run.pos.lstart, -16, 0);
            const s2 = offset(run.pos.lstart, -30, 0);
            run.ai('esc1', 'suv', s1, { mode: 'pursue', target: G.player, aggression: 0.8, color: 0x111111 });
            run.ai('esc2', 'suv', s2, { mode: 'pursue', target: G.player, aggression: 0.6, color: 0x111111 });
          }
        },
        chatter: [
          [5, 'kurogane', '護衛車! あの車を止めろ! ボーナスは出さんがな!'],
          [22, 'saeki', '奴の車は装甲だ。何度でもぶつけろ!'],
          [40, 'radio', '【ムゲンFM】緊急速報です。市内で黒いリムジンが逃走中。理由は…島の権利書?'],
        ],
      },
      {
        type: 'kill',
        targets: 'guards',
        label: '黒鉄のボディガード',
        setup(run) {
          const v = run.get('limo');
          const p = v && v.pos ? { x: v.pos.x, z: v.pos.z } : here();
          run.enemies('guards', 3, p, { radius: 6, preset: 'business_m', weapon: 'pistol', health: 130, skill: 0.4, name: '黒服' });
          const k = run.npc('kuro', { char: 'kurogane', pos: { x: p.x + 2, y: NaN, z: p.z + 2 } });
          bubble(k, 'き、君たち! 私を守るのだ! 時給は上げん!', 4);
          run.pos.deeds = clearSpot(p.x + 3, p.z - 3, 2);
        },
      },
      {
        type: 'pickup',
        items: ['deeds'],
        label: '島の権利書',
        icon: 'news',
        talk: [['kurogane', 'ま、待ちたまえ! その書類一枚で島が買えるのだぞ! 半分あげよう! いや、三割!']],
        setup(run) {
          run.item('deeds', 'case', run.pos.deeds || here(), { label: '島の権利書' });
        },
      },
      {
        type: 'choice',
        key: 'ending',
        prompt: '島の権利書を、誰に渡す?',
        choices: [
          { label: 'サエキに渡す', sub: '島を、島のみんなに返す', icon: 'police' },
          { label: 'リュウに渡す', sub: '島を、俺たちのものに', icon: 'crown' },
        ],
        onDone(run) {
          run.sys.flags.ending = run.vars.ending === 1 ? 'B' : 'A';
        },
      },
      {
        type: 'goto',
        target: 'saeki',
        radius: 7,
        icon: 'police',
        label: 'サエキ',
        when: (run) => run.vars.ending !== 1,
        after: [
          ['saeki', '…確かに受け取った。権利書は、元の持ち主たちに返す。'],
          ['saeki', '黒鉄は逮捕された。罪状は詐欺、贈賄、それと…メロンの密輸だ。'],
          ['ken', '情報屋として言わせてもらう。この島、前よりちょっとだけ好きになったぜ。'],
          ['haru', '島は生きもんじゃ。お前さんみたいなのが来ると、ちゃんと元気になる。'],
        ],
      },
      {
        type: 'goto',
        target: 'ryu',
        radius: 7,
        icon: 'crown',
        label: 'リュウ',
        when: (run) => run.vars.ending === 1,
        after: [
          ['ryu', '…いい選択だ。島は誰かが握らなければ、また別の黒鉄に握られる。'],
          ['ryu', '心配するな。リゾートは作らん。作るのは…島一番のカラオケ屋だ。'],
          ['jin', 'おいおい、俺の取り分は? …メロン? またメロン!?'],
          ['saeki', '…選んだのは君だ。だが覚えておけ。私はずっと見ている。張り込みは得意だからな。'],
        ],
      },
    ],
    afterResult(run) {
      if (G.ui && G.ui.banner) G.ui.banner('THE END', run.vars.ending === 1 ? 'ENDING B「島を獲る者」' : 'ENDING A「島を守る者」', { style: 'mission', duration: 5, kicker: '無限島物語' });
    },
  },
];
