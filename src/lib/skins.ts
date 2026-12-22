/**
 * 화면 스타일(스킨)과 도트 캐릭터. 순수 데이터·함수만 둔다(저장은 skin.ts, 그리기는 components/pixel.tsx).
 *
 * - classic: 예전 그대로(크림 + 테라코타, 둥근 모서리).
 * - rpg(기본): 남색 바탕 + 흰 테두리 창, 도트 글꼴. 시스템 밝기와 상관없이 늘 같은 색.
 * - cream: 예전 색 그대로 모서리만 도트. 시스템 다크 모드면 예전 어두운 색 + 도트.
 * - green: 옛 휴대용 게임기 같은 초록 4색. pastel: 분홍·민트 파스텔.
 *
 * 도트 글꼴은 Galmuri(OFL, assets/fonts) — app.json의 expo-font 플러그인이 'Galmuri' 이름으로 빌드에 넣는다.
 */

export type SkinId = 'rpg' | 'cream' | 'green' | 'pastel' | 'classic';
export type MascotId = 'girl' | 'cat' | 'bot' | 'none';
export type Mood = 'idle' | 'think' | 'happy' | 'oops' | 'sleepy';
/** typing = 도로시 답을 RPG 대사처럼 한 글자씩, sound = 8비트 효과음(전송·도착·완료·레벨 업). */
export type SkinPref = { skin: SkinId; mascot: MascotId; typing: boolean; sound: boolean };

export const SKIN_IDS: SkinId[] = ['rpg', 'cream', 'green', 'pastel', 'classic'];
export const MASCOT_IDS: MascotId[] = ['girl', 'cat', 'bot', 'none'];
export const DEFAULT_SKIN_PREF: SkinPref = { skin: 'rpg', mascot: 'girl', typing: true, sound: true };

export const SKIN_LABELS: Record<SkinId, { name: string; note: string }> = {
  rpg: { name: 'RPG 대화창', note: '남색 창 + 흰 테두리, 게임 대사처럼' },
  cream: { name: '크림 도트', note: '예전 색 그대로, 모서리만 도트' },
  green: { name: '레트로 그린', note: '옛 휴대용 게임기 초록 4색' },
  pastel: { name: '파스텔 스티커', note: '분홍·민트 말랑한 스티커' },
  classic: { name: '기본(둥근 모서리)', note: '도트 없이 예전 모습 그대로' },
};

export const MASCOT_LABELS: Record<MascotId, string> = { girl: '단발 비서', cat: '치즈 고양이', bot: '꼬마 로봇', none: '없음' };

export const PIXEL_FONT = 'Galmuri';
/**
 * 2026-12-22 #335 - 본문(대화 말풍선·상대 원문·답장 초안)은 휴대폰 기본 글꼴로 쓴다. 도트 글꼴은 작은 크기에서
 * '킹'이 'ZI'처럼 보여(부킹 → 부ZI) 보낼 글·받은 글을 잘못 읽을 수 있다. 제목·버튼·이름표는 도트 글꼴 그대로.
 */
export const BODY_FONT: string | undefined = undefined;

const classicLight = {
  bg: '#FAF8F4',
  card: '#FFFFFF',
  text: '#28241F',
  subtext: '#8C837A',
  border: '#ECE6DD',
  accent: '#BE5D3E',
  accentText: '#FFFFFF',
  accentSoft: '#F5E9E2',
  userBubble: '#BE5D3E',
  assistantBubble: '#FFFFFF',
  danger: '#C0453B',
  dangerSoft: '#FAE8E6',
  warn: '#C2892F',
  // 아래는 스킨용: 화면이 어두운지(상태 표시줄 글씨색), 도트 테두리를 그릴지, 글꼴, 도트 선·그림자 색, 한 칸 크기, 쓰는 중 커서.
  dark: false,
  pixel: false,
  font: undefined as string | undefined,
  bodyFont: undefined as string | undefined,
  edge: '#28241F',
  shade: '#E3D9CC',
  px: 3,
  cursor: '▍',
};

export type Theme = typeof classicLight;

const classicDark: Theme = {
  ...classicLight,
  bg: '#1A1714',
  card: '#25211C',
  text: '#F1EBE2',
  subtext: '#A79E93',
  border: '#36302A',
  accent: '#E0855F',
  accentText: '#1A1714',
  accentSoft: '#332A23',
  userBubble: '#BE5D3E',
  assistantBubble: '#25211C',
  danger: '#E8776B',
  dangerSoft: '#3A241F',
  warn: '#D7A24A',
  dark: true,
  edge: '#F1EBE2',
  shade: '#0E0C0A',
};

const rpg: Theme = {
  bg: '#141842',
  card: '#1D2263',
  text: '#FFFFFF',
  subtext: '#A9B0EE',
  border: '#2E3580',
  accent: '#FFD84A',
  accentText: '#141842',
  accentSoft: '#262C78',
  userBubble: '#3A2F86',
  assistantBubble: '#232A7A',
  danger: '#FF8080',
  dangerSoft: '#3A2245',
  warn: '#FFB84A',
  dark: true,
  pixel: true,
  font: PIXEL_FONT,
  bodyFont: BODY_FONT,
  edge: '#FFFFFF',
  shade: '#070921',
  px: 3,
  cursor: '▼',
};

const green: Theme = {
  bg: '#9BBC0F',
  card: '#8BAC0F',
  text: '#0F380F',
  subtext: '#306230',
  border: '#306230',
  accent: '#0F380F',
  accentText: '#C8E07A',
  accentSoft: '#8BAC0F',
  userBubble: '#306230',
  assistantBubble: '#8BAC0F',
  danger: '#7A1F0F',
  dangerSoft: '#B8C46A',
  warn: '#5A4A00',
  dark: false,
  pixel: true,
  font: PIXEL_FONT,
  bodyFont: BODY_FONT,
  edge: '#0F380F',
  shade: '#306230',
  px: 3,
  cursor: '▶',
};

const pastel: Theme = {
  bg: '#FFF0F6',
  card: '#FFFFFF',
  text: '#5B3A55',
  subtext: '#A57D9B',
  border: '#FFD1E4',
  accent: '#D9487F',
  accentText: '#FFFFFF',
  accentSoft: '#FFE3EF',
  userBubble: '#D9487F',
  assistantBubble: '#E3F8F0',
  danger: '#D9435E',
  dangerSoft: '#FFE0E6',
  warn: '#C98A1E',
  dark: false,
  pixel: true,
  font: PIXEL_FONT,
  bodyFont: BODY_FONT,
  edge: '#5B3A55',
  shade: '#FFC2DC',
  px: 3,
  cursor: '♥',
};

const creamLight: Theme = { ...classicLight, pixel: true, font: PIXEL_FONT };
const creamDark: Theme = { ...classicDark, pixel: true, font: PIXEL_FONT };

/** 스킨 + 시스템 다크 모드 → 화면 색. 같은 입력엔 늘 같은 객체(리렌더 비교가 싸게). */
export function themeFor(skin: SkinId, systemDark: boolean): Theme {
  switch (skin) {
    case 'rpg':
      return rpg;
    case 'green':
      return green;
    case 'pastel':
      return pastel;
    case 'cream':
      return systemDark ? creamDark : creamLight;
    default:
      return systemDark ? classicDark : classicLight;
  }
}

/**
 * 저장된 글(JSON) → 스킨 설정. 처음 쓰는 사람(null)·깨진 값·예전 버전에 없던 값을 어떻게 다룰지 여기서 정한다.
 */
export function parseSkinPref(raw: string | null): SkinPref {
  // 아는 칸만 살린다: 스킨만 맞고 캐릭터가 모르는 값(또는 그 반대)이면 맞는 쪽은 지키고 나머지만 기본값.
  let v: Partial<Record<keyof SkinPref, unknown>> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object') v = parsed as typeof v;
  } catch {
    // 깨진 값 → 기본값
  }
  return {
    skin: SKIN_IDS.includes(v.skin as SkinId) ? (v.skin as SkinId) : DEFAULT_SKIN_PREF.skin,
    mascot: MASCOT_IDS.includes(v.mascot as MascotId) ? (v.mascot as MascotId) : DEFAULT_SKIN_PREF.mascot,
    // 예전 버전에 저장된 값엔 이 두 칸이 없다 → 기본값(켜짐).
    typing: typeof v.typing === 'boolean' ? v.typing : DEFAULT_SKIN_PREF.typing,
    sound: typeof v.sound === 'boolean' ? v.sound : DEFAULT_SKIN_PREF.sound,
  };
}

// ── 도트 캐릭터(16×16) ──────────────────────────────────────────────
// 한 글자 = 한 칸의 색. '.'은 빈칸. 8글자 줄은 왼쪽 절반만 그린 것 — 거울처럼 뒤집어 16칸 대칭으로 만든다.
const SPRITES: Record<Exclude<MascotId, 'none'>, string[]> = {
  girl: ['...krrk.', '...kRrrk', '..kkhkkk', '.khhhhhh', 'khhHhhhh', 'khHhhhhh', 'khhhssss', 'khhsssss', 'khsseess', 'khssewss', 'khsccsss', 'khsssssm', '.khhssss', '..kkbbbr', '.kbbbbbr', '.kbbbbbb'],
  cat: ['.kk.....', '.kpk....', '.kppk...', '.koookkk', 'kooooooo', 'kooooooO', 'kooooooo', 'kooooooo', 'kooeeooo', 'kooewooo', 'kocoooon', 'koooooko', '.koooook', '..krrrrr', '...kkkky', '......kk'],
  bot: ['.......k', '......kr', '.......k', '..kkkkkk', '.kgggggg', '.kgddddd', 'kkgddddd', 'kgkdeedd', 'kgkdeedd', 'kkgddddd', '.kgddmdd', '.kgdddmm', '.kgggggg', '..kkkkkk', '...kgrgg', '...kkkkk'],
};

// 표정: 기본 얼굴에서 눈·입 줄만 바꿔 끼운다(줄 번호 → 반쪽 줄). 기본(idle)은 바꿀 게 없다.
const MOODS: Record<Exclude<MascotId, 'none'>, Partial<Record<Mood, Record<number, string>>>> = {
  girl: {
    think: { 8: 'khssewss', 9: 'khsseess', 11: 'khssssss' }, // 눈을 위로 굴리고 입은 꾹
    happy: { 8: 'khsssess', 9: 'khsseses', 11: 'khssssmm' }, // ^ ^ 눈 + 활짝 웃는 입
    oops: { 8: 'khsesess', 9: 'khssesss', 10: 'khsesess', 11: 'khsssmsm' }, // x x 눈 + 물결 입
    sleepy: { 8: 'khssssss', 9: 'khsseess' }, // 감은 눈(가로줄)
  },
  cat: {
    think: { 8: 'kooewooo', 9: 'kooeeooo' },
    happy: { 8: 'koooeooo', 9: 'kooeoeoo' },
    oops: { 8: 'koeoeooo', 9: 'kooeoooo', 10: 'koeoeoon' },
    sleepy: { 8: 'kooooooo', 9: 'kooeeooo' },
  },
  bot: {
    think: { 7: 'kgkdeedd', 8: 'kgkddddd' },
    happy: { 7: 'kgkdeedd', 8: 'kgkedded', 10: '.kgdmddd', 11: '.kgddmmm' }, // ^ ^ 눈 + 웃는 입
    oops: { 7: 'kgkededd', 8: 'kgkdeddd', 9: 'kkgededd' }, // x x 눈
    sleepy: { 7: 'kgkddddd', 8: 'kgkdeedd', 11: '.kgddddd' },
  },
};

/** 캐릭터의 16줄(각 16칸). 표정 줄을 바꿔 끼운 뒤, 반쪽 줄은 뒤집어 붙인다. */
export function spriteRows(m: Exclude<MascotId, 'none'>, mood: Mood = 'idle'): string[] {
  const patch = MOODS[m][mood] ?? {};
  return SPRITES[m].map((base, y) => {
    const r = patch[y] ?? base;
    return r.length === 8 ? r + [...r].reverse().join('') : r;
  });
}

/** 표정 옆에 붙는 작은 기호(28px 얼굴에선 눈 모양만으론 잘 안 보여서). */
export const MOOD_BADGE: Record<Mood, string> = { idle: '', think: '…', happy: '♪', oops: '!', sleepy: 'z' };
export const MOOD_LABELS: Record<Mood, string> = { idle: '기본', think: '생각 중', happy: '해냈어요', oops: '앗', sleepy: '졸려요' };

/** 늦은 밤(0~5시)이면 졸린 얼굴. */
export const isSleepyHour = (hour: number) => hour >= 0 && hour < 6;

/**
 * 도로시 말 한 줄의 표정. 글만 보고 정한다(같은 말은 늘 같은 얼굴 — 목록 줄이 시간 따라 바뀌지 않게).
 * ⚠️로 시작하면 앗, 끝냈다는 말(✅·완료·등록했어요·보냈어요…)이면 해냈어요, 나머지는 기본.
 */
export function moodForReply(text: string): Mood {
  const s = String(text ?? '').trim();
  if (s.startsWith('⚠️') || s.startsWith('❌')) return 'oops';
  if (/✅|완료했|등록했어요|보냈어요|저장했어요|끝냈어요|처리했어요|넣었어요/.test(s)) return 'happy';
  return 'idle';
}

/** 위젯·외부(react-native-svg 없는 곳)용: 캐릭터를 SVG 글 한 장으로. */
export function spriteSvg(m: Exclude<MascotId, 'none'>, skin: SkinId, mood: Mood = 'idle'): string {
  const rects = spriteRuns(spriteRows(m, mood), spriteColors(m, skin))
    .map((r) => `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="1" fill="${r.color}"/>`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">${rects}</svg>`;
}

const BASE: Record<string, string> = {
  k: '#2A1F1A', h: '#5A3A2A', H: '#7D5338', s: '#F6D2B8', e: '#2A1F1A', w: '#FFFFFF', r: '#BE5D3E', R: '#8E3F27',
  c: '#F29A8A', m: '#C25A4A', b: '#FFFFFF', o: '#F3B072', O: '#D98A4A', p: '#F29A8A', n: '#E86F7A', y: '#FFD23F',
  g: '#E7E2DC', d: '#2F3A4A',
};
const SKIN_SPRITE_COLORS: Partial<Record<SkinId, Record<string, string>>> = {
  rpg: { k: '#0B0D2A', b: '#DFE3FF', g: '#DFE3FF', d: '#141842', r: '#E05A5A', y: '#FFD84A' },
  green: { k: '#0F380F', h: '#306230', H: '#306230', s: '#C8E07A', e: '#0F380F', w: '#C8E07A', r: '#306230', R: '#0F380F', c: '#8BAC0F', m: '#306230', b: '#C8E07A', o: '#C8E07A', O: '#8BAC0F', p: '#8BAC0F', n: '#306230', y: '#C8E07A', g: '#C8E07A', d: '#306230' },
  pastel: { k: '#5B3A55', h: '#C98BB8', H: '#E0A9CF', r: '#FF7FB0', R: '#E0568F', o: '#FFD9A8', O: '#FFB98A', g: '#FFFFFF', d: '#5B3A55', e: '#5B3A55' },
};

/** 그 스킨에서 캐릭터의 글자→색 표. 로봇의 눈·입(e, m)은 빛나는 색. */
export function spriteColors(m: Exclude<MascotId, 'none'>, skin: SkinId): Record<string, string> {
  const pal = { ...BASE, ...SKIN_SPRITE_COLORS[skin] };
  if (m === 'bot') {
    const glow = skin === 'green' ? '#C8E07A' : '#7CF0FF';
    pal.e = glow;
    pal.m = glow;
  }
  return pal;
}

export type PixelRun = { x: number; y: number; w: number; color: string };

/** 같은 색이 옆으로 이어진 칸을 한 줄 막대로 묶는다 — 그릴 사각형 수가 1/3쯤으로 준다. */
export function spriteRuns(rows: string[], colors: Record<string, string>): PixelRun[] {
  const runs: PixelRun[] = [];
  rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const color = colors[row[x]];
      if (row[x] === '.' || !color) {
        x++;
        continue;
      }
      let w = 1;
      while (x + w < row.length && colors[row[x + w]] === color && row[x + w] !== '.') w++;
      runs.push({ x, y, w, color });
      x += w;
    }
  });
  return runs;
}
