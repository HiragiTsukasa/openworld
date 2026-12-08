// MUGEN CITY — story characters (module `missions`). Original cast of the 無限島 story; the six
// mission givers match the `mission_giver` POIs of the world (poi.data.npc = role).
//
// CHARS[id] = {name, title, portrait (1–2 chars), color, role (giver role | null), preset,
//              appearance, outfit, voice, contact: {sub, idle:[lines]}}

export const CHARS = {
  ken: {
    name: 'ケン',
    title: '情報屋',
    portrait: 'ケ',
    color: '#2DE2E6',
    role: 'contact',
    preset: 'night',
    appearance: { gender: 'm', hair: { style: 'spiky', color: 0x2a1c14 } },
    voice: 'voice_m_happy',
    contact: {
      sub: '情報屋・自称「島一番の事情通」',
      idle: [
        'おう、新入り! 豆知識をひとつ。三丁目の自販機、火曜はなぜか二本出る。…いや、確かめるなよ?',
        '今日の情報料はタダにしといてやる。…タダの情報ってのは、だいたいタダの価値しかねえけどな!',
        '島の噂? 灯台のおばけが最近SNSを始めたらしいぜ。フォロワー三人だとよ。',
      ],
    },
  },
  misaki: {
    name: 'ミサキ',
    title: 'メカニック',
    portrait: 'ミ',
    color: '#FF3D71',
    role: 'racer',
    preset: 'biker',
    appearance: { gender: 'f', hair: { style: 'ponytail', color: 0x8c2a2a } },
    voice: 'voice_f_happy',
    contact: {
      sub: 'ガレージ「赤とんぼ」店主・走り屋',
      idle: [
        'エンジン音で機嫌がわかるのよ。あんたの声は…ちょっとアイドリング不安定ね。',
        'オイル交換は三千キロごと。人間関係も同じ。…今のは忘れて。',
        'タイヤの空気、ちゃんと見てる? 見てない顔してる。',
      ],
    },
  },
  saeki: {
    name: 'サエキ',
    title: '刑事',
    portrait: 'サ',
    color: '#7FB2FF',
    role: 'detective',
    preset: 'business_m',
    appearance: { gender: 'm', hair: { style: 'short', color: 0x3a3a3a } },
    voice: 'voice_m_neutral',
    contact: {
      sub: 'ムゲンシティ警察 捜査二課',
      idle: [
        '…今、張り込み中だ。おにぎりの具? 昆布だ。それ以外はありえない。',
        '電話は短くしろ。署の電話代は俺のポケットマネーから出てる気がする。',
        '正義ってのは、残業代が出ない仕事のことだ。',
      ],
    },
  },
  jin: {
    name: 'ジン',
    title: '密輸屋',
    portrait: 'ジ',
    color: '#FFB547',
    role: 'smuggler',
    preset: 'pilot',
    appearance: { gender: 'm', hair: { style: 'long', color: 0x1b1b1b } },
    voice: 'voice_m_happy',
    contact: {
      sub: '自称「空と海の運び屋」 モットーは安全第二',
      idle: [
        '安全第一? いやいや、うちは安全第二。第一は…ノリだ!',
        '昨日エンジンから変な音がしてさ。歌ってるのかと思って一緒に歌った。',
        '運べないものはない。…ハルばあの漬物以外はな。あれは匂いで捕まる。',
      ],
    },
  },
  ryu: {
    name: 'リュウ',
    title: 'ネオン街の顔役',
    portrait: 'リ',
    color: '#B48CFF',
    role: 'boss',
    preset: 'civilian_rich',
    appearance: { gender: 'm', hair: { style: 'slick', color: 0xd8d8d8 } },
    voice: 'voice_m_neutral',
    contact: {
      sub: 'クラブ「月光」オーナー・カラオケ九十点以上',
      idle: [
        'ネオン街は眠らない。…俺は眠いがな。',
        '十八番? 「港のブルース」だ。歌うたびに誰かが泣く。感動か、音程か、それは知らん。',
        '金は天下の回りもの。回しすぎて目が回ることもある。',
      ],
    },
  },
  haru: {
    name: 'ハルばあ',
    title: '旧市街の古老',
    portrait: 'ハ',
    color: '#3DDC97',
    role: 'elder',
    preset: 'civilian_old',
    appearance: { gender: 'f', hair: { style: 'bun', color: 0xd9d9d9 } },
    voice: 'voice_f_neutral',
    contact: {
      sub: '旧市街の生き字引・ゲーセンの常連',
      idle: [
        '昨日、ゲーセンで若いのに勝ってしもうた。手加減の仕方を忘れてのう。',
        '祭りの準備は進んどるよ。提灯の数? 数えたら負けじゃ。',
        '島は生きもんじゃ。大事にすりゃ、ちゃんと応えてくれる。',
      ],
    },
  },
  kurogane: { name: '黒鉄ゲンゾウ', title: '黒鉄ホールディングス会長', portrait: '黒', color: '#8a8f99', role: null, preset: 'business_m', appearance: { gender: 'm', hair: { style: 'short', color: 0x9a9a9a } } },
  takumi: { name: 'タクミ', title: 'ハルの孫・記者見習い', portrait: 'タ', color: '#FFD23F', role: null, preset: 'student_m', appearance: { gender: 'm' } },
  goon: { name: '黒服', title: '黒鉄の手下', portrait: '黒', color: '#555b66', role: null, preset: 'business_m' },
  dispatch: { name: '配車センター', title: '', portrait: '配', color: '#FFD23F', role: null },
  radio: { name: 'ムゲンFM', title: 'ラジオ', portrait: 'FM', color: '#FF3D71', role: null },
};

/** role → character id */
export const ROLE_CHAR = { contact: 'ken', racer: 'misaki', detective: 'saeki', smuggler: 'jin', boss: 'ryu', elder: 'haru' };
