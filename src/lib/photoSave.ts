/**
 * 대화·화물 화면의 사진(회사 서버 입고 사진, 도로시가 만든 사진)을 휴대폰 사진첩에 저장하거나 공유한다.
 * 폰: 원본 파일을 그대로 내려받아(다시 압축하지 않음) 사진첩에 넣는다. 웹(컴퓨터): 브라우저 다운로드로 받는다.
 */
import * as FS from 'expo-file-system/legacy';
import * as ML from 'expo-media-library/legacy';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|heic|heif)$/i;

/**
 * 저장할 파일 이름: 주소 끝의 파일 이름(?·# 뒤는 뺌)을 쓰고, 사진 확장자가 없으면 .jpg를 붙인다
 * (사진첩 저장은 확장자가 꼭 있어야 한다). 이름이 없거나 이상하면 dorothy-<stamp>-<번호>.jpg.
 */
export function photoFileName(url: string, index: number, stamp: string): string {
  let base = '';
  try {
    const path = url.split(/[?#]/)[0];
    base = decodeURIComponent(path.slice(path.lastIndexOf('/') + 1));
  } catch {
    base = '';
  }
  base = base.replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/^[._]+/, '').slice(-80);
  if (!base || /^_*$/.test(base.replace(IMAGE_EXT, ''))) base = `dorothy-${stamp}-${index + 1}`;
  return IMAGE_EXT.test(base) ? base : `${base}.jpg`;
}

/** 같은 이름이 여러 장이면(예: 모두 photo.jpg) 뒤에 -2, -3 …을 붙여 겹치지 않게 한다. */
export function uniqueNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((n) => {
    const k = n.toLowerCase();
    const c = (seen.get(k) ?? 0) + 1;
    seen.set(k, c);
    if (c === 1) return n;
    const dot = n.lastIndexOf('.');
    return `${n.slice(0, dot)}-${c}${n.slice(dot)}`;
  });
}

export type SaveResult = { ok: number; failed: number; reason?: string };

/** 사장님께 보일 결과 한 줄. */
export function saveResultMessage(r: SaveResult, web = false): string {
  const where = web ? '다운로드 폴더에' : '사진첩에';
  if (r.ok > 0 && r.failed === 0) return `${r.ok}장 ${where} 저장했어요.`;
  if (r.ok > 0) return `${r.ok}장 ${where} 저장했어요. ${r.failed}장은 못 했어요${r.reason ? ` — ${r.reason}` : ''}.`;
  return `저장하지 못했어요${r.reason ? ` — ${r.reason}` : ''}.`;
}

/** 실패 이유를 짧은 한국어로. */
export function saveErrorReason(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e ?? '');
  if (/permission|권한/i.test(m)) return '사진 저장 권한이 없어요. 휴대폰 설정 → 앱 → 도로시에서 사진 권한을 허용해 주세요';
  if (/network|timed? ?out|connect|host|HTTP \d|status/i.test(m)) return '사진을 내려받지 못했어요(인터넷을 확인해 주세요)';
  if (/space|storage full|ENOSPC/i.test(m)) return '휴대폰 저장 공간이 부족해요';
  return m.slice(0, 80) || '알 수 없는 오류';
}

const stampNow = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

/** 사진 한 장을 이 폰의 파일로(이미 file://이면 그대로). */
async function toLocal(url: string, name: string): Promise<string> {
  if (url.startsWith('file://')) return url;
  const dir = `${FS.cacheDirectory ?? ''}dorothy-photos/`;
  await FS.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
  const dest = dir + name;
  await FS.deleteAsync(dest, { idempotent: true }).catch(() => {});
  const res = await FS.downloadAsync(url, dest);
  if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`);
  return res.uri;
}

/** 웹: 브라우저 다운로드로 받는다(다른 서버 사진이라 막히면 새 탭으로 연다 — 거기서 '이미지 저장'). */
async function webDownload(url: string, name: string): Promise<void> {
  const doc = (globalThis as { document?: Document }).document;
  if (!doc) throw new Error('이 화면에서는 저장할 수 없어요');
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const href = URL.createObjectURL(await res.blob());
    const a = doc.createElement('a');
    a.href = href;
    a.download = name;
    doc.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
  } catch {
    (globalThis as { open?: (u: string, t?: string) => unknown }).open?.(url, '_blank');
  }
}

/**
 * 사진들을 저장한다(폰: 사진첩, 웹: 다운로드). onProgress(끝낸 수, 전체)로 진행을 알린다.
 * 한 장이 실패해도 나머지는 계속 저장하고, 실패 수와 첫 이유를 돌려준다.
 */
export async function savePhotos(urls: string[], onProgress?: (done: number, total: number) => void): Promise<SaveResult> {
  const stamp = stampNow();
  const names = uniqueNames(urls.map((u, i) => photoFileName(u, i, stamp)));
  const total = urls.length;
  let ok = 0;
  let reason: string | undefined;
  if (Platform.OS !== 'web') {
    try {
      const perm = await ML.requestPermissionsAsync(true, ['photo']);
      if (!perm.granted) return { ok: 0, failed: total, reason: saveErrorReason(new Error('permission')) };
    } catch (e) {
      return { ok: 0, failed: total, reason: saveErrorReason(e) };
    }
  }
  onProgress?.(0, total);
  for (let i = 0; i < total; i++) {
    try {
      if (Platform.OS === 'web') await webDownload(urls[i], names[i]);
      else await ML.saveToLibraryAsync(await toLocal(urls[i], names[i]));
      ok++;
    } catch (e) {
      reason ??= saveErrorReason(e);
    }
    onProgress?.(i + 1, total);
  }
  return { ok, failed: total - ok, reason };
}

/** 사진 한 장을 공유 시트로(카카오톡·메일·파일 앱 …). 웹은 공유 기능이 있으면 그것, 없으면 다운로드. */
export async function sharePhoto(url: string): Promise<void> {
  const name = photoFileName(url, 0, stampNow());
  if (Platform.OS === 'web') {
    const nav = (globalThis as { navigator?: Navigator }).navigator;
    if (nav?.share) {
      await nav.share({ url });
      return;
    }
    await webDownload(url, name);
    return;
  }
  if (!(await Sharing.isAvailableAsync())) throw new Error('이 휴대폰에서는 공유를 쓸 수 없어요');
  const local = await toLocal(url, name);
  const type = /\.png$/i.test(name) ? 'image/png' : /\.webp$/i.test(name) ? 'image/webp' : 'image/jpeg';
  await Sharing.shareAsync(local, { mimeType: type, dialogTitle: '사진 공유' });
}

