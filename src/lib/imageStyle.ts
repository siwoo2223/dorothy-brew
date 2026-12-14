/**
 * 2026-12-14 #289 - "AI 이미지 고급스럽게 + 다시 만들기": generate_image 프롬프트 뒤에 화풍·색·구도·분위기 지침을
 * 자동으로 붙이고(설치된 디자인 스킬의 규칙을 줄여 옮김 — 절제된 색, 넉넉한 여백, 정교한 정렬, 깨진 글자 금지),
 * 만든 그림의 프롬프트를 기억해 두었다가 [다시 만들기]로 같은 요청을 다른 구도로 다시 만든다.
 * 순수 함수는 tests/imageStyle.test.ts.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export type ImageStyle = 'premium' | 'mono' | 'photo' | 'none';
export type ImageKind = 'logo' | 'poster' | 'thumbnail' | 'photo' | 'illustration';

/** 무엇을 그리는지(로고·포스터·썸네일·사진·그 밖의 그림). */
export function imageKind(prompt: string): ImageKind {
  const p = String(prompt ?? '').toLowerCase();
  if (/로고|logo|엠블럼|emblem|심볼|symbol|워드마크|wordmark|아이콘|icon/.test(p)) return 'logo';
  if (/포스터|poster|전단|flyer|배너|banner|광고|카드뉴스|인스타|instagram/.test(p)) return 'poster';
  if (/썸네일|thumbnail|유튜브|youtube|표지|cover/.test(p)) return 'thumbnail';
  if (/사진|photo|실사|realistic|제품 ?컷|product shot/.test(p)) return 'photo';
  return 'illustration';
}

const BASE_PREMIUM =
  'Premium, refined look: restrained palette (deep neutrals plus at most one accent color), generous negative space, precise alignment and balanced composition, ' +
  'soft natural lighting, crisp edges, high detail, sophisticated editorial feel.';
const AVOID = 'Avoid clutter, cheap glossy gradients, clip-art, stock-photo clichés, watermarks, extra limbs, and garbled or misspelled text; render any requested text exactly and legibly, otherwise no text.';

const KIND_GUIDE: Record<ImageKind, string> = {
  logo: 'Flat vector logo mark, geometric and simple, monochrome or two-tone, clean modern typography if a name is given, centered on a plain background, no mockup, no 3D bevel.',
  poster: 'Editorial poster layout with a clear typographic hierarchy, a single strong focal image, grid-aligned elements and plenty of breathing room.',
  thumbnail: 'Bold, uncluttered thumbnail with one clear subject, strong contrast and a short, large, legible headline area.',
  photo: 'Photorealistic, shot on a full-frame camera with a 50mm lens, shallow depth of field, natural color grading, true-to-life materials.',
  illustration: 'Modern minimal illustration with consistent line weight, cohesive color harmony and a calm, premium mood.',
};

const STYLE_GUIDE: Record<Exclude<ImageStyle, 'none'>, string> = {
  premium: BASE_PREMIUM,
  mono: 'Monochrome industrial aesthetic: black, white and greys only, bold typographic composition, dot-matrix and thin-line accents, strict grid, lots of white space.',
  photo: 'Photorealistic premium product/editorial photography, soft studio light, neutral backdrop, natural shadows.',
};

/** 사용자 프롬프트 + 화풍 지침(+ 다시 만들기면 다른 구도). style 'none'이면 그대로. 2000자 안. */
export function styledPrompt(prompt: string, style: ImageStyle = 'premium', variation = 0): string {
  const base = String(prompt ?? '').trim();
  if (!base) return '';
  if (style === 'none') return base.slice(0, 2000);
  const kind = imageKind(base);
  const parts = [base, '', `Style: ${STYLE_GUIDE[style]}`, `Format: ${KIND_GUIDE[style === 'photo' ? 'photo' : kind]}`, AVOID];
  if (variation > 0) parts.push(`Variation ${variation}: use a clearly different composition, angle and color arrangement from earlier versions while keeping the same subject and request.`);
  return parts.join('\n').slice(0, 2000);
}

const META_KEY = 'dorothy.imageMeta';
export type ImageMeta = { prompt: string; style: ImageStyle; variation: number; at: number };

/** 만든 그림의 프롬프트를 기억(최근 60개). */
export async function rememberImage(uri: string, meta: Omit<ImageMeta, 'at'>): Promise<void> {
  try {
    const all = JSON.parse((await AsyncStorage.getItem(META_KEY)) || '{}') as Record<string, ImageMeta>;
    all[uri] = { ...meta, at: Date.now() };
    const keep = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 60);
    await AsyncStorage.setItem(META_KEY, JSON.stringify(Object.fromEntries(keep)));
  } catch {
    /* 기억 못 해도 그림은 그대로 */
  }
}

export async function imageMeta(uri: string): Promise<ImageMeta | null> {
  try {
    const all = JSON.parse((await AsyncStorage.getItem(META_KEY)) || '{}') as Record<string, ImageMeta>;
    return all[uri] ?? null;
  } catch {
    return null;
  }
}

/** 다시 만들기: 같은 요청을 다음 변형 번호로. 성공하면 새 파일 경로, 실패하면 null. */
export async function regenerateImage(uri: string): Promise<{ uri: string; meta: ImageMeta } | null> {
  const meta = await imageMeta(uri);
  if (!meta) return null;
  /* eslint-disable @typescript-eslint/no-require-imports */
  const company: typeof import('./company') = require('./company');
  const docs: typeof import('./documents') = require('./documents');
  /* eslint-enable @typescript-eslint/no-require-imports */
  const variation = meta.variation + 1;
  const img = await company.generateImage(styledPrompt(meta.prompt, meta.style, variation));
  if (!img) return null;
  const out = await docs.saveBase64Image(img.base64, img.mime);
  const next = { prompt: meta.prompt, style: meta.style, variation };
  await rememberImage(out, next);
  return { uri: out, meta: { ...next, at: Date.now() } };
}
