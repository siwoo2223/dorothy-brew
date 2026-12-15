/**
 * 비서 팀 도트 캐릭터(16×16, 순수 데이터). 몸은 모두 같은 말랑한 젤리 모양에 팀 색을 입히고, 머리 위 모자·소품으로
 * 팀을 구분한다(물류=선장 모자, 정산=동전, 구매=종이봉투, 팀장=왕관…). 표정은 기분(일하는 중·할 일 있음·쉬는 중)마다 눈·입 줄만 바꿔 낀다.
 * 그리는 법은 skins.ts 캐릭터와 같다: 글자 한 칸 = 색 한 칸('.'은 빈칸), 8글자 줄은 왼쪽 절반 — 거울처럼 뒤집어 16칸.
 */
import { spriteRuns, type PixelRun } from './skins';
import type { TeamMemberId } from './team';
import { shade, type Mood } from './teamLook';

export type SpriteId = TeamMemberId | 'leader';

// k 테두리 · b 몸 · B 몸 그늘 · l 몸 반짝임 · e 눈 · w 흰자 · c 볼터치 · m 입 · d 땀방울
const BODY: string[] = [
  '........',
  '........',
  '........',
  '....kkkk', // 3 정수리(모자가 있으면 모자가 덮음)
  '..kkbbbb',
  '.kbllbbbbbbbbbk.', // 5 왼쪽 위만 반짝(16칸 줄)
  '.kblbbbbbbbbbbk.',
  'kbbbbbbb',
  'kbbewbbb', // 8 눈
  'kbbeebbb', // 9
  'kccbbbmm', // 10 볼·입
  'kbbbbbbm', // 11
  'kbbbbbbb',
  '.kBbbbbb',
  '..kBBBBB',
  '...kkkkk',
];

/** 기분별 얼굴(줄 번호 → 줄). */
const FACE: Record<Mood, Record<number, string>> = {
  // 반짝이는 눈 + 활짝 웃는 입
  working: {},
  // 눈을 위로 굴리고(흰자가 아래) 입은 작게 + 오른쪽 위 땀방울
  waiting: { 5: '.kbllbbbbbbbbbkd', 6: '.kblbbbbbbbbbbkd', 8: 'kbbeebbb', 9: 'kbbwwbbb', 10: 'kccbbbbm', 11: 'kbbbbbbb' },
  // 감은 눈(가로줄) + 작은 입
  idle: { 8: 'kbbbbbbb', 9: 'kbbeeebb', 10: 'kccbbbbm', 11: 'kbbbbbbb' },
};

/** 머리 위 모자·소품(0~3줄). K 모자 테두리 · W 흰색 · y/Y 금색 · r 분홍빨강 · a/A 팀마다 다른 모자 색. */
const HATS: Record<SpriteId, Record<number, string>> = {
  logistics: { 1: '.....KKK', 2: '....KWWy', 3: '...Kaaaa' }, // 선장 모자(금 배지)
  finance: { 0: '......KK', 1: '.....Kyy', 2: '.....KyY', 3: '....kkKK' }, // 머리에 동전
  sales: { 0: '.......y', 1: '.....yyy', 2: '......Y.' }, // 반짝 별
  kingsfood: { 0: '....KKKK', 1: '...KWWWW', 2: '...KWWWW', 3: '....KWWW' }, // 요리사 모자
  purchasing: { 0: '......KK', 1: '.....K..', 2: '....Kaaa', 3: '....KaYa' }, // 장바구니 종이봉투(손잡이 + 금색 영수증 띠)
  research: { 1: '.....KKK', 2: '....Kaaa', 3: '..KAAAAA' }, // 탐정 모자
  life: { 0: '......rr', 1: '.....ryy', 2: '......rr' }, // 꽃
  invest: { 0: '.....KKK', 1: '.....Kaa', 2: '.....KAA', 3: '...KKKKK' }, // 신사 모자
  commerce: { 0: '.......A', 1: '.....Kaa', 2: '....Kaaa', 3: '...KAAAA' }, // 방울 털모자
  content: { 0: '.......K', 1: '.....KKK', 2: '...KKaaa', 3: '..Kaaaaa' }, // 베레모
  agency: { 1: '.....KKK', 2: '....KyyY', 3: '..Kyyyyy' }, // 안전모
  leader: { 0: '....y..y', 1: '....yyyy', 2: '....yyyr' }, // 왕관
};

const HAT_COLORS: Record<SpriteId, Record<string, string>> = {
  logistics: { a: '#2B3A67' },
  finance: {},
  sales: {},
  kingsfood: {},
  purchasing: { a: '#D7B38A' },
  research: { a: '#A1887F', A: '#6D4C41' },
  life: {},
  invest: { a: '#37474F', A: '#E53950' },
  commerce: { a: '#7E57C2', A: '#B39DDB' },
  content: { a: '#3949AB' },
  agency: {},
  leader: {},
};

const FIXED: Record<string, string> = {
  e: '#2A1F1A', w: '#FFFFFF', c: '#FF8FA8', m: '#3A2026', d: '#7FD3FF',
  K: '#2A1F1A', W: '#FFFFFF', y: '#FFD23F', Y: '#E0A800', r: '#FF5C8A',
};

const mirror = (r: string) => (r.length === 8 ? r + [...r].reverse().join('') : r);

/** 캐릭터의 16줄(각 16칸): 몸 → 표정 → 모자 순서로 덮어쓴 뒤 반쪽 줄을 뒤집어 붙인다. */
export function teamSpriteRows(id: SpriteId, mood: Mood): string[] {
  const face = FACE[mood];
  const hat = HATS[id] ?? {};
  return BODY.map((base, y) => mirror(hat[y] ?? face[y] ?? base));
}

/** 글자 → 색: 몸은 팀 색에서 테두리(진하게)·그늘·반짝임을 만든다. */
export function teamSpriteColors(id: SpriteId, color: string): Record<string, string> {
  return { ...FIXED, ...HAT_COLORS[id], k: shade(color, -0.55), b: color, B: shade(color, -0.18), l: shade(color, 0.5) };
}

/** 그릴 막대(같은 색이 옆으로 이어진 칸을 하나로). */
export function teamSpriteRuns(id: SpriteId, color: string, mood: Mood): PixelRun[] {
  return spriteRuns(teamSpriteRows(id, mood), teamSpriteColors(id, color));
}

/** 기분 옆 작은 기호: 일하는 중 ♪ · 할 일 있음 ! · 쉬는 중 z. */
export const MOOD_MARK: Record<Mood, string> = { working: '♪', waiting: '!', idle: 'z' };
