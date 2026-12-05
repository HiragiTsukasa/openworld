// MUGEN CITY — pedestrian line bank (G.npcs.lines). Short, natural Japanese lines per situation.
//
// LINES[category] = [...]; personality / archetype variants live under `category:variant`
// (variants: brave coward aggr drunk old gang police guard office student tourist kid rich
// worker farmer beach night). `pickLine(category, npc)` mixes the best variant with the base
// lines and avoids repeating the last few picks. Missions may add their own categories:
// `G.npcs.lines.myCategory = ['...']` (or push into an existing one).

export const LINES = {
  // ---- greetings / small talk ------------------------------------------------------------------
  greet: ['こんにちは', 'どうも', 'あ、どうも', 'いい天気ですね', 'はい?', 'なにか用ですか?', 'こんちは', 'え、私?', 'どうかしました?', 'あれ、どこかで会いました?'],
  'greet:old': ['おや、こんにちは', 'まあまあ、若いのに感心ねえ', '最近の若い人は背が高いのう', 'はいはい、なんじゃろ', 'ご苦労さま'],
  'greet:gang': ['あ?何見てんだ', 'なんか用か?', 'ここ、ウチのシマだぞ', '用がねえなら消えな', 'おう、兄ちゃん'],
  'greet:office': ['すみません、急いでて…', 'あ、お疲れさまです', '会議まであと5分なんで', 'はい、なんでしょう', '名刺切らしてまして…'],
  'greet:student': ['え、なになに?', 'ちわーっす', 'ナンパ?うけるー', '今ちょっとヒマ', 'あ、動画の人?'],
  'greet:drunk': ['おう!飲んでるかぁ!', 'へへ…もう一軒いこうぜ…', 'しゃちょ〜!', 'ここどこだっけ…', 'おれは酔ってないぞぉ'],
  'greet:tourist': ['写真撮ってもらえます?', 'ここ、有名なとこですか?', 'すごい街ですね!', '道に迷っちゃって…', 'おすすめのラーメン屋あります?'],
  'greet:police': ['何かお困りですか?', 'ご協力ありがとうございます', '気をつけて歩いてくださいね', 'パトロール中です', '最近この辺、物騒でね'],
  'greet:guard': ['ここから先は関係者以外立入禁止です', 'ご用件は?', '異常なし、と', 'お疲れさまです'],
  'greet:worker': ['おう、お疲れ', '危ないから下がってな', '休憩中だよ', 'なんか用か?'],
  'greet:farmer': ['よう来たねえ', 'うちの野菜はうまいぞ', '今年は豊作じゃ', 'ゆっくりしていきなさい'],
  'greet:beach': ['海サイコー!', '日焼け止め塗った?', '泳ぎに来たの?', 'ビーチバレーやる?'],
  'greet:night': ['いぇーい!', '次どこ行く?', 'カラオケ行かない?', '今夜は帰らないよー', 'ねえ、終電何時?'],
  'greet:rich': ['ごきげんよう', 'あら、ご用かしら', '執事を待っているの', '私に何か?'],
  chat: ['でさー、それがさー', 'マジで?', 'ウケる', 'え、ほんとに?', 'それな', 'ヤバくない?', '昨日のドラマ見た?', '週末どうする?', 'うそでしょ', 'へえー', 'わかるー', '今度ご飯いこうよ', 'ちょっと聞いてよ'],
  'chat:office': ['例の件、どうなった?', '課長また怒ってたよ', '残業つら…', '今期の数字やばいって', 'ランチ何にする?', '来週の出張、準備できてる?'],
  'chat:old': ['膝が痛くてねえ', '孫がねえ、来週来るのよ', '昔はこの辺、田んぼだったんじゃ', 'お茶でも飲んでいきなさい'],
  'chat:student': ['テストやばい', '部活だる', '今日カラオケ行く?', 'この後タピる?', '先生マジうざい'],
  'chat:gang': ['最近サツがうろついてんな', '例のブツ、届いたか?', '向こうの連中、調子乗ってるぜ', 'アニキに報告しとけ'],
  'chat:night': ['もう一杯だけ!', '終電逃したー', 'あの店のママ最高', '朝までいこう!'],
  'chat:worker': ['今日も暑いな', '次のコンテナ何時だ?', '親方に怒られるぞ', '腰いてえ'],
  phone: ['もしもし?', 'うん、今向かってる', 'え、聞こえない', 'あとでかけ直すね', 'はいはい、わかったって', 'ちょっと遅れる!', 'うん…うん…', 'え、まじで?', '今どこ?'],
  'phone:office': ['はい、お世話になっております', '至急確認いたします', '申し訳ございません!', '資料は明日までに', 'はい、承知しました'],
  smoke: ['ふぅ…', '一服、一服', 'やめなきゃなあ', '仕事戻りたくねえ'],
  drunk: ['♪ ムゲンの〜夜は〜', 'ひっく…', 'もう一軒…', 'おれはまだ飲めるぞぉ', '家どっちだっけ…', '課長のバカヤロー!', 'あれ、財布どこやった?', '♪ ららら〜'],
  jog: ['はっ、はっ…', 'あと1キロ!', 'いいペース', 'ふぅ…'],
  photo: ['はい、チーズ!', 'いい感じ!', '映えるー', 'もう一枚!', 'インスタに上げよ'],
  waitCross: ['赤だ', '信号長いな', '早く青にならないかな', 'ここの信号、長いんだよね'],
  jaywalk: ['車来てないし、いっか', 'ちょっとだけ…', 'セーフ!'],
  'weather:rain': ['うわ、降ってきた', '傘持ってくればよかった', '最悪、びしょびしょ', '天気予報、晴れって言ってたのに'],
  'weather:umbrella': ['傘持ってきてよかった', 'よく降るね', '雨の日は嫌いじゃないよ'],
  'weather:snow': ['雪だ!', 'さむっ', '積もるかな?', '滑らないように…'],
  'weather:sun': ['あっつ…', '溶けそう', 'いい天気!', 'アイス食べたい'],

  // ---- talk dialog -------------------------------------------------------------------------------
  compliment: ['え、ほんと?ありがとう!', '照れるなあ', 'わかってるじゃん', 'あなたもステキですよ', 'うれしい!今日はいい日だ', 'お上手ですね', 'へへ、よく言われる'],
  'compliment:gang': ['へっ、口がうまいな', 'わかってんじゃねえか', '…悪い気はしねえな'],
  'compliment:old': ['まあまあ、お世辞が上手ねえ', 'この歳で褒められるとはのう', '長生きはするもんじゃ'],
  provoke: ['は?なんだと?', 'ケンカ売ってんの?', 'もう一回言ってみろ', '失礼な人ですね', 'なんなの、この人', 'はぁ?意味わかんない'],
  'provoke:aggr': ['上等だ、表出ろ!', 'やんのか、コラ!', 'いい度胸してんな!', '後悔させてやる!'],
  'provoke:coward': ['ご、ごめんなさい…', 'す、すみません、急いでるので', 'ひっ…'],
  'provoke:gang': ['死にてえのか?', 'おい、囲め!', 'ナメてんじゃねえぞ!'],
  directions: ['あっちですよ', 'この道をまっすぐです', 'そこの角を曲がってすぐです', '地図に印つけときますね', 'ちょっと遠いけど、あっちの方', 'たしか、あっちだったかな'],
  'directions:unknown': ['ごめんなさい、この辺詳しくなくて', 'うーん、わからないです', 'スマホで調べたら?'],
  bye: ['じゃあね', 'では、また', 'お気をつけて', 'バイバイ', 'それじゃ'],
  gift: ['え!いいんですか?!', 'ありがとうございます!', '神様…!', 'これで今夜は焼肉だ!', 'なにこれ、怪しい…でももらう', '一生ついていきます!', '母に何か買います!'],
  'gift:gang': ['へへ、わかってるじゃねえか', '貢ぎ物か?受け取っとくぜ', '気前いいな、兄弟'],
  'gift:rich': ['あら、お小遣い?うふふ', 'ありがたく寄付に回しますわ'],
  hired: ['任せてください!', 'ボディーガードなら得意です', 'ついていきますよ、ボス', '報酬分は働きますよ', 'よし、行こうか', '命張りますよ!'],
  'hired:gang': ['金さえもらえりゃ文句はねえ', 'アニキと呼ばせてもらうぜ', '誰をやりゃいいんだ?'],
  hireBroke: ['お金、足りてませんよ', 'タダ働きはちょっと…', '前払いでお願いします'],
  hireFull: ['もう仲間がいっぱいでしょ', '大所帯ですね…'],
  dismissed: ['お役御免ですね', 'また呼んでください', 'お疲れさまでした!', 'じゃあな、ボス'],
  followerHello: ['ボス、次はどこへ?', '周りは任せて', '異常なしです', '腹減ったなあ'],
  followerFight: ['ボスに手を出すな!', '援護します!', 'くらえ!', 'おれが相手だ!'],
  followerEnter: ['乗ります!', 'お邪魔します', '安全運転でお願いしますよ'],
  stay: ['ここで待ってます', '了解、待機します'],
  comeOn: ['行きましょう', 'ついていきます'],

  // ---- robbery -------------------------------------------------------------------------------------
  robbed: ['お、お金なら出します!', 'う、撃たないで!', 'これで全部です!', '家族がいるんです!', 'ひぃっ…持ってって!', '財布ごとどうぞ!'],
  'robbed:gang': ['てめえ、覚えとけよ…', 'チッ…持ってけ', 'この借りは返すぞ'],
  'robbed:old': ['年金が…', 'なんまんだぶ…', 'これで勘弁しておくれ'],
  robNoGun: ['は?素手で?', '笑わせんな', '警察呼びますよ?', 'え、冗談でしょ?'],
  robbedAfter: ['強盗だー!', '誰か!お金取られた!', '警察!警察!'],

  // ---- reactions ---------------------------------------------------------------------------------
  gunfire: ['銃声!?', '伏せろ!', 'きゃああ!', '撃ってる!', 'うそでしょ!?', '逃げて!', '誰か撃たれた!?', 'マジかよ!', 'ひいいっ!'],
  'gunfire:brave': ['どこからだ!?', 'みんな下がって!', 'なんなんだ、一体!'],
  'gunfire:gang': ['カチコミか!?', 'やりやがったな!', '撃ち返せ!', '誰のシマだと思ってやがる!'],
  'gunfire:police': ['発砲事件発生!', '銃を捨てろ!', '応援を要請する!', '市民は下がって!'],
  'gunfire:guard': ['不審者発見!', 'ここは通さん!', '本部、応答願います!'],
  'gunfire:drunk': ['花火か?たまやー!', 'へ?なんの音?', 'うおっ!?酔いが醒めた!'],
  explosion: ['うわあああ!', '爆発した!?', '何あれ!?', 'テロだ!', '耳が…', '逃げろ!燃えてる!', '映画の撮影…じゃないよな?'],
  'explosion:drunk': ['すげえ花火!', 'うおお…きれい…じゃない!'],
  aimed: ['撃たないで!', 'お願い、やめて!', 'なんでもします!', 'ひっ…', '落ち着いて…落ち着いて', 'わ、わかった、わかったから!', 'た、助けて…'],
  'aimed:brave': ['…撃てるもんなら撃ってみろ', 'そんなもんしまえよ', '後悔するぞ'],
  'aimed:gang': ['てめえ、どこの組のもんだ?', 'いい度胸だな、おい!', 'こっちも持ってんだよ!'],
  'aimed:police': ['武器を捨てなさい!', '警察だ!銃を下ろせ!', '撃つぞ!'],
  'aimed:drunk': ['へ?おもちゃ?', 'お、おれを撃っても何も出ないぞぉ'],
  aimedOther: ['銃持ってる!', 'やばい、逃げよ…', '見ちゃダメ、見ちゃダメ'],
  fight: ['ケンカだ!', 'やれやれー!', 'ちょっと、やめなよ!', '誰か止めて!', 'うわ、痛そう…', '警察呼んだほうがいいかな'],
  'fight:student': ['ケンカだケンカだ!', '撮っとこ', 'ガチじゃん!'],
  'fight:old': ['これ、やめなさい!', '近頃の若いもんは…'],
  crash: ['事故だ!', 'うわっ!', '大丈夫か!?', 'ぶつかった!', 'あーあ…', 'どこ見て運転してんだ!', '救急車!'],
  'crash:student': ['うわ、事故ったw', 'エグ…'],
  help: ['大丈夫ですか!?', 'しっかりして!', '動かないで!', '救急車呼びますね!', '誰か手を貸して!'],
  injured: ['うう…', '痛い…', '誰か…', 'くそ…足が…', '救急車…'],
  honk: ['うるさいな!', 'なんだよ!', 'びっくりした', '鳴らしすぎだろ', 'はいはい、どきますよ', 'うおっ!'],
  'honk:aggr': ['なんだコラ、降りてこい!', '鳴らすな!'],
  siren: ['なにかあったのかな', 'パトカーだ', 'また事件?', '最近多いね', 'こっち来る?'],
  engineRev: ['いい音!', 'うるさっ', '速そうな車', 'ブンブンうるせえ', 'かっこいい…'],
  carComment: ['いい車乗ってるね', 'ボロい車…', 'その車いくら?', 'うわ、高そう', '派手だなあ', '燃費悪そう'],
  speeding: ['危ない!', '飛ばしすぎ!', 'うわっ速っ!', 'ひかれるかと思った', '暴走車だ!'],
  dive: ['うわああっ!', 'あぶねっ!', 'きゃっ!', 'ひいっ!', 'どこ見て運転してんだ!'],
  diveAfter: ['殺す気か!', '危ねえだろ!', '免許返せ!', '心臓止まるかと思った…'],
  scream: ['なに!?', 'え、何があったの?', '悲鳴?', 'やばい、逃げよう!'],
  flee: ['助けてー!', '逃げろー!', 'いやああ!', 'こっち!', '来ないで!', 'ママー!', 'やばいやばいやばい!', '誰か警察を!'],
  'flee:old': ['腰が…腰が…', 'なんまんだぶ…', 'ひゃあああ'],
  'flee:drunk': ['うお…走ると吐きそう…', 'ひっく…逃げろぉ…'],
  cower: ['お願い、やめて…', 'ひいい…', '神様…', '見逃して…', 'う、うう…', '死にたくない…'],
  handsUp: ['撃たないで!', '何も持ってません!', 'わかった、わかったから!', '降参です!'],
  fire: ['火事だ!', '燃えてる!', '消防車を!', '煙が…', '熱っ!', '誰か消火器!'],
  burning: ['あっつい!あっつい!', '火を消してくれー!', 'ぎゃあああ!', '水!水!'],
  roll: ['転がれ…転がれ…!', 'うおおお!'],
  corpse: ['人が倒れてる!', 'し、死んでる…?', 'きゃあああ!', 'うそ…', '誰か救急車を!', 'こ、殺人事件…?', '見ちゃった…'],
  'corpse:police': ['現場保存!', '誰も触るな!', '本部、遺体を発見'],
  corpseCrowd: ['ひどい…', '何があったの?', '警察まだ?', 'かわいそうに…', '見ないほうがいいよ'],
  theft: ['泥棒!', '車泥棒だ!', 'あ、盗まれた!', '誰か捕まえて!', '今の見た?!'],
  carjacked: ['おれの車!', '返せー!', 'ちょっと、何すんだ!', '泥棒ー!'],
  'carjacked:aggr': ['てめえ、降りろ!', 'ぶっ殺す!', '待てコラァ!'],
  vandalism: ['なにやってんの…', '壊した!', '器物損壊だぞ', '弁償しろよ', 'うわ、ひどい'],
  alarm: ['なんの音?', 'うるさい…', '防犯ブザー?', '誰か止めてよ'],
  dance: ['いいね!', 'ノリノリじゃん!', 'うまっ!', 'フゥー!', 'もっとやってー!', 'キレッキレ!', '動画撮っていい?'],
  'dance:old': ['若いのう', 'ワシも昔はのう…', 'ほっほっほ'],
  'dance:office': ['…元気だな', '仕事しろよ', 'ちょっと楽しそう'],
  danceJoin: ['私も踊る!', 'いぇーい!', '一緒にやろう!'],
  waveBack: ['やっほー!', 'おーい!', 'どうもー!', 'ハーイ!'],
  cheerBack: ['いぇーい!', 'おめでとう?', 'よくわからないけどおめでとう!'],
  point: ['え、なに?', 'あっちに何かあるの?', 'どこ?'],
  playerHandsUp: ['え、何?降参?', '何もしないって…', 'ウケる'],
  playerPhone: ['電話うるさいなあ', '歩きスマホ危ないよ'],
  nudge: ['あ、すみません', 'おっと', 'いたっ', 'ちょっと…', '気をつけて'],
  nudge2: ['ちょっと!', 'またぶつかった…', 'わざと?', '前見て歩いて'],
  nudge3: ['いい加減にしろ!', 'ケンカ売ってんのか!', 'しつこいな!'],
  bump: ['いってえ!', '何すんだよ!', 'ちょっと!', '危ないでしょ!', 'わざとだろ今の!'],
  'bump:aggr': ['てめえ、やんのか!', '上等だコラ!', '謝れよ!'],
  'bump:old': ['あいたたた…', '年寄りをいたわらんか!'],
  shoved: ['押すなよ!', 'なにすんの!', 'ちょっと!', 'やめてください!'],
  'shoved:aggr': ['押し返してやる!', 'やんのか、コラ!'],
  jumpOnCar: ['何してんの!?', '車の上に乗るな!', 'うわ、ヤバい人だ', 'へこむって!', 'ウケる', '撮っとこ'],
  throw: ['危ない!', '何投げてんの!', 'うわっ!', 'ちょっと!'],
  flash: ['まぶしっ!', '目が…!', 'うっ!'],
  music: ['この曲好き!', 'いい曲だね', '音でかっ', 'ノれる〜'],
  money: ['お金だ!', 'お札が降ってきた!', '拾え拾え!', 'ラッキー!', '私の!'],
  stunt: ['すげえ!', 'やば!', 'うおおお!', '映画みたい!', 'クレイジー!', '今の見た!?'],
  outfit: ['その服いいね', 'おしゃれ〜', 'その格好…', '個性的だね', 'どこで買ったの?'],
  film: ['撮っとこ', 'これバズるわ', 'ライブ配信中!', 'ちょっと撮らせて', '拡散しなきゃ'],
  look: ['ん?', 'なんだ?', 'え?', 'なに?', 'あれ?'],
  hurt: ['痛っ!', 'うっ!', 'ぐあっ!', 'いってえ!', 'あうっ!'],
  angry: ['何するんだ!', 'ふざけるな!', '警察を呼ぶぞ!', 'おい!', 'やめろ!'],
  attack: ['このやろう!', 'くらえ!', 'なめんな!', 'かかってこい!', 'うおおお!'],
  'attack:gang': ['ぶっ殺せ!', 'やっちまえ!', 'シメてやる!', 'タマ取ったる!'],
  'attack:police': ['止まれ!', '抵抗するな!', '確保する!', '警察だ!動くな!'],
  'attack:guard': ['止まれ!', '不審者確保!', 'おとなしくしろ!'],
  'attack:drunk': ['てやんでぇ!', 'おれは強いんだぞぉ!'],
  retaliate: ['やりやがったな!', 'てめえ!', '許さねえ!', 'もう怒った!'],
  scared: ['うわあ!', '助けて!', 'やめて!', '逃げろ!'],
  greet_followup: ['今日は何してるんですか?', 'この辺、初めて?'],
  call: ['もしもし、警察ですか!?', '事件です!すぐ来てください!', '今、目の前で…!', '110番…110番…', '犯人はまだ近くにいます!', '場所は…ええと…'],
  callAmbulance: ['救急車お願いします!', '人が倒れてるんです!', '早く来てください!'],
  callFire: ['火事です!消防車を!', '燃えてます、すぐ来て!'],
  callStop: ['ひっ…か、かけてません!', 'わ、わかった、切ります!', 'な、何も言ってません!'],
  called: ['通報しました!', '警察すぐ来るって!', 'もう逃げられないぞ!'],
  riot: ['ぶっ壊せー!', 'うおおおお!', '暴れろ!', '誰でもいい、かかってこい!', 'もう我慢できねえ!', 'ヒャッハー!'],
  calmDown: ['…何してたんだっけ', 'ふう、落ち着いた', 'ごめん、ちょっと熱くなった'],
  dying: ['う…', 'もう…ダメ…', 'か…母さん…'],
  getUp: ['いてて…', 'くそっ…', 'なんなんだよ…', 'うう、ひどい目にあった'],
  sunbathe: ['焼けるわー', 'zzz…', '最高の天気'],
  fish: ['釣れないなあ', 'お、引いてる?', '今日はボウズかな', '昨日はでかいの釣れたんだ'],
  stretch: ['いっち、に、さん、し', 'ふー、体が硬い', 'よし、走るか'],
  tired: ['疲れた…', 'ちょっと休憩', 'ふう…'],
  carjackPassenger: ['きゃああ!', '降ります降ります!', '助けてー!'],
  roadRage: ['どこ見て運転してんだ!', '降りてこい!', '弁償しろよ!', '免許持ってんのか!'],
};

const recent = [];
const RECENT_MAX = 24;

function variantKey(npc) {
  if (!npc) return null;
  const a = npc.archetype || '';
  const t = npc.traits || null;
  if (a === 'gang') return 'gang';
  if (a === 'police') return 'police';
  if (a === 'guard') return 'guard';
  if (t && t.drunk > 0.5) return 'drunk';
  if (a === 'elderly') return 'old';
  if (a === 'office') return 'office';
  if (a === 'student') return 'student';
  if (a === 'tourist' || a === 'hiker') return 'tourist';
  if (a === 'worker') return 'worker';
  if (a === 'farmer') return 'farmer';
  if (a === 'beach') return 'beach';
  if (a === 'nightlife') return 'night';
  if (a === 'rich') return 'rich';
  if (t && t.aggr > 0.7) return 'aggr';
  if (t && t.brave > 0.75) return 'brave';
  if (t && t.brave < 0.25) return 'coward';
  return null;
}

/**
 * pickLine(category, npc?) → string | null. Prefers the npc's personality / archetype variant
 * (`category:variant`, 65 %) and avoids lines picked recently. Unknown categories → null.
 */
export function pickLine(category, npc) {
  const base = LINES[category];
  const v = variantKey(npc);
  let alt = v ? LINES[category + ':' + v] : null;
  // trait fallbacks for archetype-keyed variants
  if (!alt && npc && npc.traits) {
    const t = npc.traits;
    if (t.aggr > 0.7) alt = LINES[category + ':aggr'] || null;
    if (!alt && t.brave > 0.75) alt = LINES[category + ':brave'] || null;
    if (!alt && t.brave < 0.25) alt = LINES[category + ':coward'] || null;
  }
  let pool = alt && (!base || Math.random() < 0.65) ? alt : base;
  if (!pool || pool.length === 0) pool = alt;
  if (!pool || pool.length === 0) return null;
  let line = pool[(Math.random() * pool.length) | 0];
  for (let k = 0; k < 4 && pool.length > 1 && recent.indexOf(line) >= 0; k++) line = pool[(Math.random() * pool.length) | 0];
  recent.push(line);
  if (recent.length > RECENT_MAX) recent.shift();
  return line;
}

/** voice mood used for the babble blip of a line category */
export const VOICE_MOOD = {
  greet: 'neutral', chat: 'neutral', phone: 'neutral', compliment: 'happy', provoke: 'angry', directions: 'neutral',
  bye: 'neutral', gift: 'happy', hired: 'happy', robbed: 'scared', gunfire: 'scared', explosion: 'scared', aimed: 'scared',
  fight: 'surprised', crash: 'surprised', help: 'question', injured: 'pain', honk: 'angry', siren: 'question',
  engineRev: 'surprised', carComment: 'question', speeding: 'surprised', dive: 'scared', diveAfter: 'angry', scream: 'scared',
  flee: 'scared', cower: 'sad', handsUp: 'scared', fire: 'scared', burning: 'pain', corpse: 'scared', corpseCrowd: 'sad',
  theft: 'angry', carjacked: 'angry', vandalism: 'angry', alarm: 'question', dance: 'cheer', danceJoin: 'cheer',
  waveBack: 'hey', cheerBack: 'cheer', nudge: 'surprised', nudge2: 'angry', nudge3: 'angry', bump: 'angry', shoved: 'angry',
  jumpOnCar: 'laugh', throw: 'surprised', flash: 'surprised', music: 'happy', money: 'happy', stunt: 'cheer', outfit: 'happy',
  film: 'laugh', look: 'question', hurt: 'pain', angry: 'angry', attack: 'angry', retaliate: 'angry', call: 'scared',
  callStop: 'scared', called: 'angry', riot: 'angry', drunk: 'laugh', photo: 'happy', dying: 'pain', getUp: 'pain',
  followerFight: 'angry', carjackPassenger: 'scared', roadRage: 'angry', robbedAfter: 'angry',
};
