/**
 * 사진을 붙이기 전 확인 + 자동 줄이기. 가로·세로 8000픽셀이나 5MB를 넘는 사진(긴 화면 캡처·고화소 카메라)과
 * HEIC 사진은 예전엔 붙지 않았다 — 이제는 비율을 지키며 긴 변을 줄이고 JPG로 바꿔 붙인다.
 * 대화창 사진 고르기·카메라·스크린샷 제안·공유받은 사진·웹 끌어 놓기가 같이 쓴다. 웹에서도 같은 라이브러리가
 * 캔버스로 줄여 준다.
 */
import { ImageManipulator, SaveFormat, type ImageRef } from 'expo-image-manipulator';

import { canShrink, checkImage, fitLongSide, SHRINK_STEPS, type CheckedImage } from './imageCheck';

/** 사진 한 장을 줄여 base64 JPEG로. 단계마다 더 작게 해 보며 한도 안에 드는 첫 결과를 쓴다. */
async function shrink(src: ImageRef): Promise<{ img?: CheckedImage; note?: string }> {
  let last: string | undefined;
  for (const step of SHRINK_STEPS) {
    const size = fitLongSide(src.width, src.height, step.side);
    const ctx = ImageManipulator.manipulate(src);
    const ref = size ? await ctx.resize(size).renderAsync() : await ctx.renderAsync();
    const out = await ref.saveAsync({ base64: true, compress: step.quality, format: SaveFormat.JPEG });
    if (!out.base64) continue;
    const c = checkImage(out.uri, out.base64, out.width, out.height);
    if (c.img) return c;
    last = c.note;
  }
  return { note: last ?? '사진을 줄이지 못했어요. 화면을 캡처하거나 나눠서 보내 주세요.' };
}

/**
 * checkImage와 같지만, 너무 크거나(5MB·8000픽셀 초과) HEIC라서 못 붙이는 사진은 앱이 줄여서 붙인다.
 * uri는 이 사진을 다시 읽을 수 있는 주소(file:, content:, data:, blob:). 줄이다 실패하면 원래 이유를 돌려준다.
 * 가로·세로를 모르면(웹 끌어 놓기·공유받은 사진) 한 번 열어서 잰다 — 모른 채 8000픽셀 넘는 사진을 보내면 그 턴이 통째로 실패한다.
 */
export async function prepareImage(uri: string, base64: string, width?: number, height?: number): Promise<{ img?: CheckedImage; note?: string }> {
  let src: ImageRef | undefined;
  if (uri && (!width || !height) && checkImage(uri, base64).img) {
    try {
      src = await ImageManipulator.manipulate(uri).renderAsync();
      width = src.width;
      height = src.height;
    } catch {
      // 못 열면 크기 확인 없이 예전처럼 보낸다.
    }
  }
  const first = checkImage(uri, base64, width, height);
  if (first.img || !uri || !canShrink(base64, width, height)) return first;
  try {
    const shrunk = await shrink(src ?? (await ImageManipulator.manipulate(uri).renderAsync()));
    return shrunk.img ? shrunk : { note: shrunk.note ?? first.note };
  } catch {
    return first;
  }
}
