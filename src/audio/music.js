// MUGEN CITY — generative music composer for the radio (pure, deterministic).
//
// A station is an endless sequence of songs. songAt(station, k) → song header (tempo, key, scale,
// form with sections + chord progressions, key change, fictional title / artist); barEvents(song,
// bar) → note events [{beat, dur (beats), inst, midi, vel, drum}] for one 4/4 bar. Everything is
// derived from hashes of (station, song, section, bar), so a station "keeps playing" while
// nobody listens: its position is a pure function of the station clock.

import { rng, hash } from './dsp.js';

// ------------------------------------------------------------------------------------------------
// harmony
// ------------------------------------------------------------------------------------------------

export const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  miyako: [0, 1, 5, 7, 8],
  yo: [0, 2, 5, 7, 9],
  pentaMaj: [0, 2, 4, 7, 9],
  pentaMin: [0, 3, 5, 7, 10],
};
const Q = {
  M: [0, 4, 7], m: [0, 3, 7], 5: [0, 7, 12], sus2: [0, 2, 7], sus4: [0, 5, 7], add9: [0, 4, 7, 14], 6: [0, 4, 7, 9], m6: [0, 3, 7, 9],
  maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], 7: [0, 4, 7, 10], maj9: [0, 4, 7, 11, 14], m9: [0, 3, 7, 10, 14], 9: [0, 4, 7, 10, 14],
  13: [0, 4, 10, 14, 21], m7b5: [0, 3, 6, 10], '7b9': [0, 4, 7, 10, 13], '9sus': [0, 5, 7, 10, 14], m11: [0, 3, 7, 10, 14, 17],
};

// progressions: [semitones from tonic, quality, beats]
const P = (...a) => a.map((c) => ({ r: c[0], q: c[1], b: c[2] || 4 }));
const PROGS = {
  citypop: {
    verse: [P([5, 'maj7'], [4, '7'], [9, 'm7'], [7, 'm7', 2], [0, '7', 2]), P([2, 'm9'], [7, '9sus'], [0, 'maj9'], [9, 'm7']), P([0, 'maj7'], [9, 'm7'], [2, 'm7'], [7, '9sus'])],
    chorus: [P([5, 'maj7'], [7, '7'], [4, 'm7'], [9, 'm7']), P([5, 'maj7'], [7, '9sus'], [4, 'm7'], [9, 'm9'], [2, 'm7'], [7, '7'], [0, 'maj7', 8])],
    bridge: [P([2, 'm7'], [4, 'm7'], [5, 'maj7'], [7, '9sus']), P([8, 'maj7'], [10, '7'], [0, 'maj7'], [0, 'maj7'])],
  },
  synthwave: {
    verse: [P([0, 'm'], [8, 'M'], [3, 'M'], [10, 'M']), P([0, 'm'], [5, 'm'], [8, 'M'], [7, 'M'])],
    chorus: [P([8, 'maj7'], [10, 'M'], [0, 'm'], [0, 'm']), P([8, 'M'], [10, 'M'], [3, 'M'], [7, 'sus4', 2], [7, 'M', 2])],
    bridge: [P([5, 'm'], [3, 'M'], [8, 'M'], [10, 'M'])],
  },
  house: {
    verse: [P([0, 'm7', 8], [5, 'm9', 8]), P([0, 'm9'], [10, 'M'], [8, 'maj7'], [10, 'M'])],
    chorus: [P([0, 'm9'], [10, '9sus'], [8, 'maj9'], [7, 'm7']), P([8, 'maj9'], [10, '9sus'], [0, 'm9', 8])],
    bridge: [P([5, 'm9', 8], [3, 'maj9', 8])],
  },
  lofi: {
    verse: [P([2, 'm9'], [7, '13'], [0, 'maj9'], [9, 'm9']), P([5, 'maj9'], [4, 'm7'], [2, 'm9'], [0, 'maj9']), P([9, 'm9'], [2, '9'], [7, 'maj9'], [0, 'maj9'])],
    chorus: [P([5, 'maj9'], [7, '13'], [4, 'm7'], [9, 'm9']), P([2, 'm9'], [7, '13'], [4, 'm7'], [9, '7b9'])],
    bridge: [P([10, 'maj9'], [8, 'maj9'], [7, '13'], [7, '7b9'])],
  },
  chip: {
    verse: [P([0, 'M'], [7, 'M'], [9, 'm'], [5, 'M']), P([9, 'm'], [5, 'M'], [0, 'M'], [7, 'M'])],
    chorus: [P([5, 'M'], [7, 'M'], [4, 'm'], [9, 'm']), P([0, 'M'], [4, 'm'], [5, 'M'], [7, 'M'])],
    bridge: [P([2, 'm'], [7, 'M'], [0, 'M'], [9, 'm'], [5, 'M'], [7, 'sus4', 2], [7, 'M', 2], [0, 'M', 8])],
  },
  jazz: {
    verse: [P([2, 'm7'], [7, '7'], [0, 'maj7', 8]), P([0, 'maj7'], [9, '7b9'], [2, 'm7'], [7, '7']), P([0, 'maj7', 8], [2, '9', 8], [2, 'm7'], [7, '7b9'], [0, 'maj7', 8])],
    chorus: [P([5, 'maj7'], [10, '9'], [0, 'maj7'], [9, '7b9'], [2, 'm7'], [7, '7'], [0, '6', 8]), P([4, 'm7'], [9, '7b9'], [2, 'm7'], [7, '7'])],
    bridge: [P([5, 'm7'], [10, '7'], [3, 'maj7'], [8, 'maj7'], [2, 'm7b5'], [7, '7b9'], [0, 'm6', 8])],
  },
  rock: {
    verse: [P([0, '5'], [7, '5'], [9, '5'], [5, '5']), P([0, '5'], [10, '5'], [5, '5'], [0, '5'])],
    chorus: [P([5, '5'], [7, '5'], [9, '5'], [9, '5']), P([9, '5'], [5, '5'], [0, '5'], [7, '5'])],
    bridge: [P([2, '5'], [5, '5'], [9, '5'], [7, '5'])],
  },
  ambient: {
    verse: [P([0, 'maj9', 8], [5, 'maj9', 8]), P([9, 'm9', 8], [5, 'maj7', 8]), P([0, 'add9'], [7, 'add9'], [9, 'm7'], [5, 'maj7'])],
    chorus: [P([5, 'maj9', 8], [7, 'add9', 8], [9, 'm9', 8], [0, 'maj9', 8]), P([0, 'maj7', 8], [2, 'M', 8])],
    bridge: [P([4, 'm7', 8], [5, 'maj9', 8])],
  },
  wafu: {
    verse: [P([0, '5', 8], [8, '5', 4], [7, 'sus4', 4]), P([0, '5', 8], [5, 'sus4', 8])],
    chorus: [P([5, 'sus4'], [8, '5'], [7, 'sus4'], [0, '5']), P([8, '5', 8], [7, 'sus4', 4], [0, '5', 4])],
    bridge: [P([1, '5', 8], [0, '5', 8])],
  },
};

// ------------------------------------------------------------------------------------------------
// styles
// ------------------------------------------------------------------------------------------------

/**
 * Style: bpm range, keys (pitch classes), scales, prog family, instruments per part, drum kit,
 * drum patterns (16 steps; x accent, o normal, . rest), part flags per section intensity, swing,
 * effects (reverb / delay sends, sidechain depth, tone lowpass).
 */
const FORMS = {
  pop: [
    [['intro', 4], ['verse', 8], ['pre', 4], ['chorus', 8], ['verse', 8], ['chorus', 8], ['bridge', 8], ['chorus', 8], ['outro', 4]],
    [['intro', 4], ['verse', 8], ['chorus', 8], ['verse', 8], ['chorus', 8], ['bridge', 4], ['chorus', 8], ['outro', 4]],
  ],
  dance: [
    [['intro', 8], ['verse', 16], ['break', 8], ['chorus', 16], ['verse', 8], ['break', 8], ['chorus', 16], ['outro', 8]],
    [['intro', 8], ['verse', 8], ['chorus', 16], ['break', 8], ['chorus', 16], ['outro', 8]],
  ],
  loop: [
    [['intro', 4], ['verse', 8], ['chorus', 8], ['verse', 8], ['chorus', 8], ['outro', 4]],
    [['intro', 2], ['verse', 8], ['chorus', 8], ['bridge', 8], ['chorus', 8], ['outro', 4]],
  ],
  jazz: [
    [['intro', 4], ['verse', 16], ['chorus', 16], ['solo', 16], ['verse', 16], ['outro', 4]],
    [['intro', 4], ['verse', 8], ['chorus', 8], ['solo', 16], ['chorus', 8], ['outro', 4]],
  ],
  ambient: [
    [['intro', 4], ['verse', 16], ['chorus', 16], ['bridge', 8], ['verse', 8], ['outro', 8]],
  ],
};

// intensity per section: 0 sparse … 3 full
const INTENSITY = { ident: 1, intro: 1, verse: 2, pre: 2, chorus: 3, bridge: 1, break: 1, solo: 2, outro: 1 };

export const STYLES = {
  citypop: {
    bpm: [98, 114], keys: [0, 2, 3, 5, 7, 8, 10], scale: 'major', prog: 'citypop', form: 'pop', keyChange: 0.6,
    kit: { k: 'kick', s: 'snare', h: 'hat', o: 'hat_open', c: 'crash', t: 'tom' },
    drums: [{ k: 'x.....x...x.....', s: '....x.......x...', h: 'xoxoxoxoxoxoxoxo', o: '..............x.' }, { k: 'x..x......x.....', s: '....x.......x..o', h: 'xoxoxoxoxoxoxoxo' }],
    bass: 'funk', bassInst: 'bass', comp: 'stab', compInst: 'epiano', comp2: 'cut', comp2Inst: 'guitar', pad: 'strings', lead: 'lead', leadAlt: 'brass', melody: { density: 0.55, range: [67, 84], sync: 0.4 },
    swing: 0, rev: 0.22, dly: 0.12, side: 0, tone: 9000, ident: 'bell',
  },
  synthwave: {
    bpm: [92, 108], keys: [0, 2, 4, 5, 7, 9], scale: 'minor', prog: 'synthwave', form: 'pop', keyChange: 0.3,
    kit: { k: 'kick_house', s: 'snare808', h: 'hat', o: 'hat_open', c: 'crash', t: 'tom' },
    drums: [{ k: 'x.......x.......', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.' }, { k: 'x...x...x...x...', s: '....x.......x...', h: '..x...x...x...x.' }],
    bass: 'pulse', bassInst: 'bass_synth', comp: 'arp', compInst: 'pluck', pad: 'pad', lead: 'lead', melody: { density: 0.45, range: [64, 82], sync: 0.25 },
    swing: 0, rev: 0.35, dly: 0.25, side: 0.45, tone: 8000, ident: 'pluck',
  },
  house: {
    bpm: [120, 126], keys: [0, 2, 5, 7, 9], scale: 'minor', prog: 'house', form: 'dance', keyChange: 0,
    kit: { k: 'kick_house', s: 'clap', h: 'hat', o: 'hat_open', c: 'crash', x: 'shaker' },
    drums: [{ k: 'x...x...x...x...', s: '....x.......x...', h: 'oxoooxoooxoooxoo', o: '..x...x...x...x.', x: 'o.o.o.o.o.o.o.o.' }],
    bass: 'offbeat', bassInst: 'bass_synth', comp: 'stabOff', compInst: 'organ', comp2: 'arp', comp2Inst: 'pluck', pad: 'pad', lead: 'pluck', melody: { density: 0.5, range: [67, 84], sync: 0.6, riff: true },
    swing: 0.05, rev: 0.2, dly: 0.22, side: 0.6, tone: 10000, ident: 'organ',
  },
  lofi: {
    bpm: [72, 86], keys: [0, 2, 3, 5, 7, 8, 10], scale: 'major', prog: 'lofi', form: 'loop', keyChange: 0,
    kit: { k: 'kick808', s: 'snare', h: 'hat', r: 'rim', v: 'vinyl' },
    drums: [{ k: 'x.......x.x.....', s: '....x.......x...', h: 'xoxoxoxoxoxoxoxo' }, { k: 'x......x..x.....', r: '....x.......x...', h: 'x.x.x.x.x.x.x.x.' }],
    bass: 'lofi', bassInst: 'bass', comp: 'keys', compInst: 'epiano', pad: null, lead: 'vibes', melody: { density: 0.3, range: [67, 84], sync: 0.5 },
    swing: 0.3, rev: 0.25, dly: 0.15, side: 0.15, tone: 4200, ident: 'vibes', vinyl: true, detune: 12,
  },
  chip: {
    bpm: [132, 160], keys: [0, 2, 4, 5, 7, 9], scale: 'major', prog: 'chip', form: 'pop', keyChange: 0.5,
    kit: { k: 'kick_chip', s: 'snare_chip', h: 'hat_chip' },
    drums: [{ k: 'x...x...x...x...', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.' }, { k: 'x.....x.x.......', s: '....x.......x...', h: 'x.xxx.x.x.xxx.x.' }],
    bass: 'chip', bassInst: 'tri', comp: 'chipArp', compInst: 'lead_sq', pad: null, lead: 'lead_sq', melody: { density: 0.65, range: [69, 88], sync: 0.3 },
    swing: 0, rev: 0.08, dly: 0.1, side: 0, tone: 12000, ident: 'lead_sq', quant: true,
  },
  jazz: {
    bpm: [118, 138], keys: [0, 3, 5, 7, 8, 10], scale: 'major', prog: 'jazz', form: 'jazz', keyChange: 0.2,
    kit: { k: 'kick_soft', s: 'brush', r: 'rim', h: 'hat', y: 'ride' },
    drums: [{ k: 'x..x..x.x..x..x.', r: 'x..x..x...x..x..', y: 'x.xxx.xxx.xxx.xx' }],
    bass: 'bossa', bassInst: 'bass', comp: 'bossa', compInst: 'nylon', comp2: 'jazzComp', comp2Inst: 'piano', pad: null, lead: 'shaku', leadAlt: 'vibes', melody: { density: 0.45, range: [69, 86], sync: 0.45 },
    swing: 0, rev: 0.25, dly: 0.05, side: 0, tone: 9000, ident: 'vibes',
  },
  rock: {
    bpm: [138, 168], keys: [4, 9, 2, 7, 0], scale: 'major', prog: 'rock', form: 'pop', keyChange: 0.35,
    kit: { k: 'kick', s: 'snare', h: 'hat', o: 'hat_open', c: 'crash', t: 'tom' },
    drums: [{ k: 'x.x...x.x.x.....', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.' }, { k: 'x.....x.x.....x.', s: '....x.......x...', h: 'xoxoxoxoxoxoxoxo' }],
    bass: 'rock', bassInst: 'bass', comp: 'power', compInst: 'power', pad: null, lead: 'lead_gtr', melody: { density: 0.5, range: [64, 84], sync: 0.3 },
    swing: 0, rev: 0.15, dly: 0.08, side: 0, tone: 9000, ident: 'lead_gtr',
  },
  ambient: {
    bpm: [62, 76], keys: [0, 2, 4, 5, 7, 9, 11], scale: 'lydian', prog: 'ambient', form: 'ambient', keyChange: 0,
    kit: { x: 'shaker', y: 'ride' },
    drums: [{ x: '..o...o...o...o.' }],
    bass: 'drone', bassInst: 'bass808', comp: 'pianoArp', compInst: 'piano', pad: 'choir', pad2: 'pad', lead: 'bell', melody: { density: 0.22, range: [72, 91], sync: 0.2 },
    swing: 0, rev: 0.5, dly: 0.3, side: 0, tone: 7000, ident: 'bell',
  },
  wafu: {
    bpm: [84, 108], keys: [2, 4, 9, 7], scale: 'miyako', scales: ['miyako', 'yo'], prog: 'wafu', form: 'loop', keyChange: 0,
    kit: { k: 'taiko', p: 'tsuzumi', w: 'hyoshigi', g: 'kane' },
    drums: [{ k: 'x.......x...x...', p: '....o.......o..o', w: 'x...............' }, { k: 'x..x....x.......', p: '....o..o....o...', g: '........x.......' }],
    bass: 'drone', bassInst: 'koto', comp: 'shamisen', compInst: 'shamisen', comp2: 'kotoArp', comp2Inst: 'koto', pad: null, lead: 'shaku', melody: { density: 0.35, range: [64, 84], sync: 0.2, long: true },
    swing: 0, rev: 0.38, dly: 0.12, side: 0, tone: 9000, ident: 'koto',
  },
};

// ------------------------------------------------------------------------------------------------
// stations
// ------------------------------------------------------------------------------------------------

export const STATIONS = [
  { id: 'mugen_fm', name: 'ムゲンFM', genre: 'シティポップ', color: '#FF3D71', styles: ['citypop', 'citypop', 'synthwave'] },
  { id: 'neon808', name: 'ネオン808', genre: 'ハウス・テクノ', color: '#2DE2E6', styles: ['house'] },
  { id: 'lofi_kissa', name: 'ローファイ喫茶', genre: 'ローファイ', color: '#C9A27C', styles: ['lofi'] },
  { id: 'pikopiko', name: 'ピコピコ放送', genre: 'チップチューン', color: '#7CFF6B', styles: ['chip'] },
  { id: 'yofukashi', name: 'よふかしジャズ', genre: 'ジャズ・ボサノバ', color: '#FFD23F', styles: ['jazz'] },
  { id: 'tekkotsu', name: 'テッコツロック', genre: 'ロック', color: '#FF7A3D', styles: ['rock'] },
  { id: 'shijima', name: 'しじまFM', genre: 'アンビエント・ピアノ', color: '#9DB4FF', styles: ['ambient'] },
  { id: 'miyabi', name: 'みやびラジオ', genre: '和風', color: '#E05A8A', styles: ['wafu'] },
];

/**
 * Loudness trim per style (dB, applied before the radio bus glue compressor) so every station
 * sits at the same RMS (≈ -12.5 dBFS, ±1.5 dB). Calibrated from offline renders (gated loudness of
 * 8 s windows over many songs); re-measure with G.radio.loudness() after changing an arrangement.
 */
export const STYLE_TRIM = { citypop: -0.65, synthwave: -0.45, house: -4.4, lofi: -3.0, chip: 6.8, jazz: 3.0, rock: -5.4, ambient: 5.8, wafu: -3.1 };

/** instruments a station may use (for pre-rendering) */
export function stationInstruments(st) {
  const set = new Set(['bell', 'crash', 'riser']);
  for (const sn of st.styles) {
    const S = STYLES[sn];
    for (const k of ['bassInst', 'compInst', 'comp2Inst', 'pad', 'pad2', 'lead', 'leadAlt', 'ident']) if (S[k]) set.add(S[k]);
    for (const k in S.kit) set.add(S.kit[k]);
    if (S.vinyl) set.add('vinyl');
  }
  return [...set];
}

// ------------------------------------------------------------------------------------------------
// titles (fictional)
// ------------------------------------------------------------------------------------------------

const T1 = ['真夜中の', '夏の', '海辺の', '最終電車の', '月影', 'ネオン', '摩天楼の', '雨上がりの', '午前二時の', '無限', '湾岸', '星屑の', '夕凪', '春風', '硝子の', '金曜日の', '珊瑚礁の', '首都高の', '桜並木の', '花火の'];
const T2 = ['ドライブ', 'ラブソング', 'サンセット', 'メモリーズ', 'ダンス', 'シグナル', 'ブリーズ', 'パレード', 'ララバイ', 'ハイウェイ', 'ステップ', 'ミラージュ', 'ランデヴー', 'セレナーデ', 'ウェーブ', 'ノクターン', 'カセット', 'サイダー', 'リフレイン', 'エクスプレス'];
const A1 = ['ミナト', 'ナナセ', 'カザミ', 'ユウナギ', 'ホシノ', 'アオイ', 'シノノメ', 'ツキシロ', 'ハヤテ', 'コハル', 'サザナミ', 'クレハ'];
const A2 = ['・リョウ', '・ユイ', '・アキラ', '・マコ', '・ソラ', '・レン', 'と流星群', 'バンド', 'トリオ', 'オーケストラ', '・プロジェクト', 'ズ'];

// ------------------------------------------------------------------------------------------------
// songs
// ------------------------------------------------------------------------------------------------

const songCache = new Map();

/** songAt(stationIndex, k) → song header (cached) */
export function songAt(si, k) {
  const key = si * 100000 + k;
  let s = songCache.get(key);
  if (s) return s;
  const st = STATIONS[si] || STATIONS[0];
  const r = rng(hash(st.id + ':song', k + 1));
  const styleName = st.styles[Math.floor(r() * st.styles.length)];
  const S = STYLES[styleName];
  const bpm = Math.round(S.bpm[0] + (S.bpm[1] - S.bpm[0]) * r());
  const tonic = S.keys[Math.floor(r() * S.keys.length)];
  const scaleName = S.scales ? S.scales[Math.floor(r() * S.scales.length)] : S.scale;
  const fam = PROGS[S.prog];
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const progs = { verse: pick(fam.verse), chorus: pick(fam.chorus), bridge: pick(fam.bridge) };
  progs.intro = progs.verse;
  progs.pre = fam.bridge[0];
  progs.outro = progs.chorus;
  progs.break = progs.verse;
  progs.solo = progs.verse;
  progs.ident = P([0, scaleName === 'minor' || scaleName === 'miyako' || scaleName === 'dorian' ? (S.prog === 'wafu' ? '5' : 'm') : 'M', 8]);
  const form = pick(FORMS[S.form]);
  const sections = [{ name: 'ident', bars: 2, start: 0, idx: 0 }];
  let bar = 2;
  let lastChorus = -1;
  form.forEach((f, i) => {
    sections.push({ name: f[0], bars: f[1], start: bar, idx: i + 1 });
    if (f[0] === 'chorus') lastChorus = sections.length - 1;
    bar += f[1];
  });
  const keyChange = r() < S.keyChange ? (r() < 0.6 ? 1 : 2) : 0;
  if (keyChange && lastChorus > 0) {
    sections[lastChorus].shift = keyChange;
    for (let i = lastChorus + 1; i < sections.length; i++) sections[i].shift = keyChange;
  }
  const spb = 60 / bpm;
  s = {
    station: si,
    index: k,
    seed: hash(st.id, k * 7919 + 13),
    style: styleName,
    S,
    bpm,
    spb,
    barSec: spb * 4,
    tonic,
    scaleName,
    scale: SCALES[scaleName],
    progs,
    sections,
    bars: bar,
    dur: bar * spb * 4,
    title: T1[Math.floor(r() * T1.length)] + T2[Math.floor(r() * T2.length)],
    artist: A1[Math.floor(r() * A1.length)] + A2[Math.floor(r() * A2.length)],
    keyChange,
  };
  if (songCache.size > 400) songCache.clear();
  songCache.set(key, s);
  return s;
}

/** station clock → {song, bar, offset (s into the bar)}; the station plays an endless song chain */
export function locate(si, clock) {
  let t = Math.max(0, clock);
  let k = 0;
  for (;;) {
    const s = songAt(si, k);
    if (t < s.dur || k > 100000) {
      const bar = Math.min(s.bars - 1, Math.floor(t / s.barSec));
      return { song: s, bar, offset: t - bar * s.barSec };
    }
    t -= s.dur;
    k++;
  }
}

function sectionAt(song, bar) {
  const secs = song.sections;
  for (let i = secs.length - 1; i >= 0; i--) if (bar >= secs[i].start) return secs[i];
  return secs[0];
}

/** chords active in a bar: [{beat, len, root (pitch class rel. tonic incl. shift), q, tones}] */
function chordsForBar(song, sec, barInSec) {
  const prog = song.progs[sec.name] || song.progs.verse;
  let total = 0;
  for (const c of prog) total += c.b;
  const out = [];
  const startBeat = (barInSec * 4) % total;
  let acc = 0;
  for (let pass = 0; pass < 2 && out.length < 4; pass++) {
    for (const c of prog) {
      const c0 = acc;
      const c1 = acc + c.b;
      acc = c1;
      const b0 = Math.max(c0, startBeat);
      const b1 = Math.min(c1, startBeat + 4);
      if (b1 > b0) out.push({ beat: b0 - startBeat, len: b1 - b0, r: c.r, q: c.q, tones: Q[c.q] || Q.M });
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// bar events
// ------------------------------------------------------------------------------------------------

/**
 * barEvents(song, bar) → {events:[{beat, dur, inst, midi, vel, drum, pan}], section, chords,
 * intensity, kick:[beats]} for one bar.
 */
export function barEvents(song, bar) {
  const S = song.S;
  const sec = sectionAt(song, bar);
  const i = bar - sec.start;
  const r = rng(hash('bar', song.seed + bar * 131));
  const shift = sec.shift || 0;
  const tonic = song.tonic + shift;
  const chords = chordsForBar(song, sec, i);
  const intensity = INTENSITY[sec.name] === undefined ? 2 : INTENSITY[sec.name];
  const ev = [];
  const kick = [];
  const lastBarOfSec = i === sec.bars - 1;
  const phraseEnd = (i + 1) % 4 === 0;
  const nextSec = sectionAt(song, bar + 1);
  const into = lastBarOfSec ? nextSec.name : '';
  const add = (beat, dur, inst, midi, vel, drum, pan) => {
    if (!inst) return;
    ev.push({ beat, dur, inst, midi, vel: Math.max(0.05, Math.min(1, vel)), drum: !!drum, pan: pan || 0 });
    if (drum && (inst === S.kit.k)) kick.push(beat);
  };
  const ctx = { song, S, sec, i, r, tonic, chords, intensity, add, lastBarOfSec, phraseEnd, into, bar };

  if (sec.name === 'ident') {
    ident(ctx);
    return { events: ev, section: sec.name, chords, intensity, kick };
  }
  // ---- drums
  drums(ctx);
  // ---- bass
  if (!(sec.name === 'intro' && i < 2 && S.form !== 'ambient') && sec.name !== 'break') bassLine(ctx);
  else if (sec.name === 'break' && i >= sec.bars - 2) bassLine(ctx);
  // ---- harmony
  if (S.pad && (intensity >= 2 || sec.name === 'intro' || sec.name === 'break' || sec.name === 'bridge' || sec.name === 'outro')) padLayer(ctx, S.pad, intensity >= 3 ? 0.55 : 0.42);
  if (S.pad2 && intensity >= 2) padLayer(ctx, S.pad2, 0.25);
  if (S.comp && sec.name !== 'break') comp(ctx, S.comp, S.compInst);
  if (S.comp2 && (intensity >= 3 || sec.name === 'solo' || (S.prog === 'wafu' && intensity >= 2))) comp(ctx, S.comp2, S.comp2Inst);
  // ---- melody
  const leadOn = sec.name === 'verse' || sec.name === 'chorus' || sec.name === 'solo' || (sec.name === 'bridge' && S.form === 'ambient');
  if (leadOn) melody(ctx, sec.name === 'chorus' && S.leadAlt && (song.seed >>> 0) % 3 === 0 ? S.leadAlt : S.lead);
  // ---- transitions
  if (i === 0 && S.kit.c && intensity >= 2) add(0, 2, S.kit.c, 60, 0.7, true, 0.2);
  if (lastBarOfSec && (into === 'chorus' || into === 'verse') && intensity <= 2 && S.form !== 'ambient' && S.prog !== 'wafu') add(2, 2, 'riser', 60, 0.6, true);
  if (S.vinyl && i % 4 === 0) add(0, 16, S.kit.v, 60, 0.9, true);
  return { events: ev, section: sec.name, chords, intensity, kick };
}

// ---- helpers ------------------------------------------------------------------------------------

function chordAt(ctx, beat) {
  const cs = ctx.chords;
  for (let k = cs.length - 1; k >= 0; k--) if (beat >= cs[k].beat) return cs[k];
  return cs[0];
}

/** pitch (midi) of chord tone j in the given octave register base */
function rootMidi(ctx, ch, base) {
  let m = base + ((ctx.tonic + ch.r) % 12);
  return m;
}

/** close voicing of the chord in [lo, hi] around the range centre (stateless → deterministic) */
function voicing(ctx, ch, lo, hi, maxN, rootless) {
  const pcs = [];
  const base = (ctx.tonic + ch.r) % 12;
  const tones = ch.tones;
  for (let k = rootless && tones.length > 3 ? 1 : 0; k < tones.length; k++) pcs.push((base + tones[k]) % 12);
  const uniq = [...new Set(pcs)].slice(0, maxN || 4);
  const centre = (lo + hi) / 2;
  const out = [];
  for (const pc of uniq) {
    // nearest instance of pc to the centre inside the range
    let best = -1;
    let bd = 1e9;
    for (let m = lo; m <= hi; m++) {
      if (m % 12 !== pc) continue;
      const d = Math.abs(m - centre);
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    if (best >= 0) out.push(best);
  }
  out.sort((a, b) => a - b);
  // avoid clusters of seconds at the bottom
  for (let k = 1; k < out.length; k++) if (out[k] - out[k - 1] < 2 && out[k] + 12 <= hi) out[k] += 12;
  out.sort((a, b) => a - b);
  return out;
}

function pat(str, step) {
  const c = str[step % str.length];
  return c === 'x' ? 1 : c === 'o' ? 0.62 : 0;
}

// ---- parts ----------------------------------------------------------------------------------------

function ident(ctx) {
  const { S, r, add, tonic, i } = ctx;
  // station jingle: a fixed 5-note motif (per station) over the tonic, then a held chord
  const mr = rng(hash('ident', ctx.song.station + 1));
  const sc = ctx.song.scale;
  if (i === 0) {
    const steps = [0, 2, 4, 7].map((x) => x + Math.floor(mr() * 2));
    const times = [0, 0.5, 1, 1.5, 2.5];
    for (let k = 0; k < 5; k++) {
      const deg = k < 4 ? steps[k] : steps[3] + 2;
      const midi = 72 + tonic + sc[deg % sc.length] + 12 * Math.floor(deg / sc.length);
      add(times[k], k === 4 ? 1.5 : 0.5, S.ident || 'bell', midi, 0.75, false, 0.15);
      add(times[k], k === 4 ? 1.5 : 0.5, 'bell', midi + 12, 0.35, false, -0.2);
    }
    if (S.kit.t || S.kit.s) for (let k = 0; k < 4; k++) add(3 + k * 0.25, 0.25, S.kit.t || S.kit.s, 60, 0.4 + k * 0.12, true);
  } else {
    const ch = ctx.chords[0];
    const v = voicing(ctx, ch, 55, 76, 4);
    for (const m of v) add(0, 3.5, S.pad || S.compInst, m, 0.6);
    add(0, 3.5, S.bassInst, rootMidi(ctx, ch, 36), 0.8);
    if (S.kit.c) add(0, 2, S.kit.c, 60, 0.6, true);
    if (S.kit.k) add(0, 1, S.kit.k, 60, 0.9, true);
    add(0, 3, S.ident || 'bell', 84 + ((tonic + ch.r) % 12), 0.55);
  }
}

function drums(ctx) {
  const { S, sec, i, r, add, intensity } = ctx;
  if (!S.drums || !S.kit) return;
  const pats = S.drums;
  const p = pats[(ctx.song.seed + (sec.name === 'chorus' ? 1 : 0)) % pats.length];
  const sparse = sec.name === 'intro' || sec.name === 'outro' || sec.name === 'break' || sec.name === 'bridge';
  const fill = (ctx.lastBarOfSec || (ctx.phraseEnd && (i + 1) % 8 === 0)) && intensity >= 1 && !sparse;
  for (const voice in p) {
    const inst = S.kit[voice];
    if (!inst) continue;
    // sparse sections: no kick in intro's first half, breaks keep only hats / percussion
    if (sparse) {
      if (sec.name === 'break' && (voice === 'k' || voice === 's')) {
        if (!(voice === 'k' && i >= sec.bars - 2)) continue;
      }
      if (sec.name === 'intro' && i < sec.bars / 2 && voice !== 'h' && voice !== 'x' && voice !== 'y' && voice !== 'w' && voice !== 'g') continue;
      if (sec.name === 'bridge' && voice === 'k' && i % 2 === 1) continue;
    }
    if (voice === 'o' && intensity < 2) continue;
    const str = p[voice];
    for (let st = 0; st < 16; st++) {
      if (fill && st >= 12 && (voice === 'k' || voice === 's' || voice === 'h' || voice === 'o')) continue;
      let v = pat(str, st);
      if (!v) continue;
      if (voice === 'h' && r() < 0.08) continue;
      const vel = v * (0.75 + 0.25 * (intensity / 3)) * (0.9 + r() * 0.2);
      add(st / 4, 0.25, inst, 60, vel, true, voice === 'h' || voice === 'o' ? 0.25 : voice === 'x' ? -0.3 : 0);
    }
  }
  if (fill) {
    const fi = S.kit.t || S.kit.s || S.kit.p;
    const n = S.quant ? 4 : 3 + Math.floor(r() * 2);
    for (let k = 0; k < n; k++) {
      const st = 16 - n + k;
      add(st / 4, 0.25, k % 2 && S.kit.s ? S.kit.s : fi, 60, 0.55 + 0.4 * (k / n), true, k % 2 ? 0.15 : -0.15);
    }
    if (S.kit.k) add(3, 0.25, S.kit.k, 60, 0.8, true);
  }
}

function bassLine(ctx) {
  const { S, r, add, chords, intensity } = ctx;
  const inst = S.bassInst;
  const style = S.bass;
  for (let ci = 0; ci < chords.length; ci++) {
    const ch = chords[ci];
    const root = rootMidi(ctx, ch, style === 'drone' && inst === 'koto' ? 43 : 36);
    const fifth = root + (ch.tones.indexOf(7) >= 0 ? 7 : ch.tones[2] || 7);
    const b0 = ch.beat;
    const len = ch.len;
    const nextRoot = chords[ci + 1] ? rootMidi(ctx, chords[ci + 1], 36) : root;
    const steps = Math.round(len * 4);
    if (style === 'funk') {
      const p = ['x.....x...x..x..', 'x..x......x.x...', 'x.....x.x...x.x.'][(ctx.song.seed >>> 0) % 3];
      for (let st = 0; st < steps; st++) {
        const v = pat(p, st);
        if (!v) continue;
        const oct = st % 4 === 2 && r() < 0.5 ? 12 : 0;
        add(b0 + st / 4, oct ? 0.2 : 0.45, inst, root + oct, 0.85 * v + 0.1);
      }
    } else if (style === 'pulse') {
      for (let st = 0; st < steps; st += 2) add(b0 + st / 4, 0.4, inst, root + (st === steps - 2 && r() < 0.4 ? 12 : 0), st % 4 === 0 ? 0.9 : 0.7);
    } else if (style === 'offbeat') {
      for (let st = 2; st < steps; st += 4) add(b0 + st / 4, 0.4, inst, root, 0.9);
      if (intensity >= 3 && r() < 0.5) add(b0 + (steps - 1) / 4, 0.2, inst, root + 12, 0.6);
    } else if (style === 'lofi') {
      add(b0, Math.min(len, 1.6), inst, root, 0.85);
      if (len >= 4) add(b0 + 2.5, 1, inst, r() < 0.5 ? fifth : root, 0.65);
      if (len >= 4 && r() < 0.6) add(b0 + 3.5, 0.5, inst, nextRoot - 1, 0.5);
    } else if (style === 'chip') {
      const seq = [0, 12, 7, 12];
      for (let st = 0; st < steps; st += 2) add(b0 + st / 4, 0.45, inst, root + seq[(st / 2) % 4] + 12, 0.8);
    } else if (style === 'bossa') {
      // root (dotted quarter) – fifth – root – fifth, approach on the last eighth
      const pts = [[0, 1.4, root], [1.5, 0.45, fifth - 12 >= 28 ? fifth - 12 : fifth], [2, 1.4, root], [3.5, 0.45, fifth - 12 >= 28 ? fifth - 12 : fifth]];
      for (const p of pts) if (p[0] < len) add(b0 + p[0], p[1], inst, p[2], p[0] % 2 === 0 ? 0.85 : 0.6);
    } else if (style === 'walking') {
      const sc = ctx.song.scale;
      for (let q = 0; q < len; q++) {
        const m = q === 0 ? root : q === len - 1 ? nextRoot + (r() < 0.5 ? -1 : 1) : root + ch.tones[q % ch.tones.length] % 12;
        add(b0 + q, 0.9, inst, m, 0.75);
      }
      void sc;
    } else if (style === 'rock') {
      for (let st = 0; st < steps; st += 2) add(b0 + st / 4, 0.45, inst, root, st % 8 === 0 ? 0.95 : 0.75);
    } else if (style === 'drone') {
      add(b0, len * 0.98, inst, root - (inst === 'koto' ? 0 : 12), 0.7);
      if (inst === 'koto' && len >= 4) add(b0 + 2, 1.5, inst, root + 7, 0.45);
    }
  }
}

function padLayer(ctx, inst, vel) {
  for (const ch of ctx.chords) {
    const v = voicing(ctx, ch, 52, 74, 4);
    for (const m of v) ctx.add(ch.beat, ch.len, inst, m, vel);
  }
}

function comp(ctx, style, inst) {
  const { r, add, chords, intensity, S } = ctx;
  for (const ch of chords) {
    const b0 = ch.beat;
    const steps = Math.round(ch.len * 4);
    if (style === 'stab') {
      const p = ['x.....x...x...x.', '..x...x.....x...', 'x..x..x...x..x..'][(ctx.song.seed >>> 3) % 3];
      const v = voicing(ctx, ch, 55, 76, 4, true);
      for (let st = 0; st < steps; st++) {
        if (!pat(p, st)) continue;
        for (const m of v) add(b0 + st / 4, 0.4, inst, m, 0.55 + 0.1 * intensity / 3);
      }
    } else if (style === 'cut') {
      // muted funk guitar 16ths on chord tones
      const v = voicing(ctx, ch, 62, 79, 3);
      for (let st = 0; st < steps; st++) {
        if (st % 4 !== 2 && r() > 0.25) continue;
        add(b0 + st / 4, 0.12, inst, v[st % v.length], st % 4 === 2 ? 0.55 : 0.3, false, 0.35);
      }
    } else if (style === 'arp') {
      const v = voicing(ctx, ch, 60, 84, 4);
      const seq = v.concat(v.map((m) => m + 12)).slice(0, 6);
      const order = (ctx.song.seed >>> 5) % 2 ? seq : seq.concat(seq.slice(1, -1).reverse());
      for (let st = 0; st < steps; st++) add(b0 + st / 4, 0.22, inst, order[st % order.length], (st % 4 === 0 ? 0.6 : 0.42) * (intensity >= 3 ? 1 : 0.8), false, st % 2 ? 0.3 : -0.3);
    } else if (style === 'stabOff') {
      const v = voicing(ctx, ch, 57, 76, 4);
      for (let st = 2; st < steps; st += 4) for (const m of v) add(b0 + st / 4, 0.3, inst, m, 0.5);
    } else if (style === 'keys') {
      const v = voicing(ctx, ch, 55, 77, 5, true);
      v.forEach((m, k) => add(b0 + k * 0.03, Math.min(ch.len, 3.2), inst, m, 0.5 + r() * 0.1));
      if (ch.len >= 4 && r() < 0.6) v.forEach((m, k) => add(b0 + 2.5 + k * 0.025, 1.2, inst, m, 0.35));
    } else if (style === 'chipArp') {
      const v = voicing(ctx, ch, 64, 82, 3);
      for (let st = 0; st < steps; st++) add(b0 + st / 4, 0.24, inst, v[st % v.length] + (st % 8 >= 4 ? 12 : 0), 0.35);
    } else if (style === 'bossa') {
      const v = voicing(ctx, ch, 55, 72, 4, true);
      const p = '..x..x...x..x.x.';
      for (let st = 0; st < steps; st++) if (pat(p, st)) for (const m of v) add(b0 + st / 4, 0.4, inst, m, 0.45, false, -0.25);
    } else if (style === 'jazzComp') {
      const v = voicing(ctx, ch, 57, 76, 4, true);
      const spots = r() < 0.5 ? [0, 1.5] : [0.5, 2.5];
      for (const s of spots) if (s < ch.len) for (const m of v) add(b0 + s, 0.6, inst, m, 0.4, false, 0.2);
    } else if (style === 'power') {
      const root = rootMidi(ctx, ch, 40);
      const palm = intensity < 3;
      for (let st = 0; st < steps; st += palm ? 2 : 4) add(b0 + st / 4, palm ? 0.4 : 1, inst, root, (st % 8 === 0 ? 0.9 : 0.7) * (palm ? 0.85 : 1));
    } else if (style === 'pianoArp') {
      const v = voicing(ctx, ch, 48, 72, 4);
      const seq = [v[0] - 12, v[1], v[2], v[3] || v[0] + 12, v[0] + 12, v[3] || v[2], v[2], v[1]];
      for (let st = 0; st < steps; st += 2) add(b0 + st / 4, 1.5, inst, seq[(st / 2) % seq.length], 0.42 + 0.1 * Math.sin(st), false, ((st / 2) % 4) * 0.15 - 0.2);
    } else if (style === 'shamisen') {
      const root = rootMidi(ctx, ch, 52);
      const sc = ctx.song.scale;
      const p = 'x.x.xx.x..x.x.x.';
      for (let st = 0; st < steps; st++) {
        const v = pat(p, st);
        if (!v) continue;
        const deg = Math.floor(r() * 3);
        add(b0 + st / 4, 0.3, inst, root + (st % 4 === 0 ? 0 : sc[deg % sc.length] + (r() < 0.3 ? 12 : 0)), st % 4 === 0 ? 0.8 : 0.5, false, -0.2);
      }
    } else if (style === 'kotoArp') {
      const root = rootMidi(ctx, ch, 55);
      const sc = ctx.song.scale;
      const up = r() < 0.5;
      for (let st = 0; st < Math.min(steps, 8); st++) {
        const k = up ? st : 7 - st;
        add(b0 + st / 4, 1, inst, root + sc[k % sc.length] + 12 * Math.floor(k / sc.length), 0.4, false, 0.3);
      }
    }
  }
}

/** motif-based melody: a 2-bar rhythm + contour per section, realised on chord / scale tones */
function melody(ctx, inst) {
  const { S, song, sec, i, add, intensity } = ctx;
  const M = S.melody || { density: 0.4, range: [67, 84], sync: 0.3 };
  const mr = rng(hash('motif', song.seed + sec.idx * 977 + (sec.name === 'chorus' ? 5 : 0)));
  // 2-bar rhythm (32 steps)
  const dens = M.density * (sec.name === 'chorus' ? 1.15 : sec.name === 'solo' ? 1.35 : 0.9);
  const onsets = [];
  const stepDur = M.long ? 4 : 2;
  for (let st = 0; st < 32; ) {
    const strong = st % 4 === 0;
    const p = strong ? dens : st % 2 === 0 ? dens * 0.7 : dens * M.sync * 0.6;
    if (mr() < p) {
      const len = M.long ? 4 + Math.floor(mr() * 8) : mr() < 0.5 ? 2 : mr() < 0.6 ? 1 : 4;
      onsets.push([st, len]);
      st += Math.max(1, Math.min(len, stepDur));
    } else st += 1;
  }
  if (!onsets.length) onsets.push([0, 8]);
  const contour = onsets.map(() => Math.round((mr() - 0.5) * 4));
  const startDeg = 2 + Math.floor(mr() * 4);
  // realise this bar (first or second bar of the motif; bars 3-4 vary, phrase end resolves)
  const half = i % 2;
  const phrasePos = i % 8;
  const sc = song.scale;
  const lo = M.range[0] + (sec.name === 'chorus' ? 3 : 0);
  const hi = M.range[1] + (sec.name === 'chorus' ? 3 : 0);
  let deg = startDeg + (phrasePos >= 4 ? 1 : 0);
  const vr = rng(hash('var', song.seed + ctx.bar * 31));
  for (let k = 0; k < onsets.length; k++) {
    const [st, len] = onsets[k];
    deg += contour[k] + (phrasePos % 4 === 3 && k === onsets.length - 1 && vr() < 0.5 ? -1 : 0);
    if (Math.floor(st / 16) !== half) continue;
    const beat = (st % 16) / 4;
    let midi = ctx.tonic + 60 + sc[((deg % sc.length) + sc.length) % sc.length] + 12 * Math.floor(deg / sc.length);
    while (midi < lo) midi += 12;
    while (midi > hi) midi -= 12;
    // strong beats: snap to the nearest chord tone
    if (st % 4 === 0) {
      const ch = chordAt(ctx, beat);
      let best = midi;
      let bd = 99;
      for (const t of ch.tones) {
        const pc = (ctx.tonic + ch.r + t) % 12;
        for (let o = -12; o <= 12; o += 12) {
          const cand = midi - (((midi % 12) - pc + 12) % 12) + o;
          const d = Math.abs(cand - midi);
          if (d < bd && cand >= lo - 2 && cand <= hi + 2) {
            bd = d;
            best = cand;
          }
        }
      }
      midi = best;
    }
    // phrase end: land on the chord root, held
    let dur = len / 4;
    if (phrasePos === 7 && half === 1 && k === onsets.length - 1) {
      const ch = chordAt(ctx, beat);
      midi = ctx.tonic + 60 + ((ch.r + 12) % 12);
      while (midi < lo) midi += 12;
      dur = Math.max(dur, 4 - beat);
    }
    if (beat + dur > 4.5) dur = 4.5 - beat;
    add(beat, dur, inst, midi, (0.6 + 0.15 * (intensity / 3)) * (st % 4 === 0 ? 1 : 0.85), false, 0.05);
  }
}
