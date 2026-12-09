import * as FS from 'expo-file-system/legacy';
import { Platform } from 'react-native';

/**
 * 큰 PDF(스캔 등)를 Claude 파일 보관함(Files API)에 올리고 file_id를 돌려준다.
 * 요청 안에 base64로 싣기엔 큰 파일(32MB 요청 제한)도 이렇게 하면 file_id 한 줄로 보낼 수 있다.
 * - 같은 파일은 한동안 다시 올리지 않는다(이어지는 말에서 다시 붙일 때).
 * - 올린 파일은 몇 시간 뒤 Claude 쪽에서 저절로 지워진다(expires_in_seconds).
 * 폰에서는 파일 시스템의 업로드(멀티파트)를, 웹에서는 fetch+FormData를 쓴다.
 */

const FILES_URL = 'https://api.anthropic.com/v1/files';
/** Claude 쪽 보관 시간 — 첨부 이어 보기(3시간)보다 조금 길게. */
const EXPIRES_SECONDS = 4 * 60 * 60;
/** 이 시간 안에는 같은 파일을 다시 올리지 않고 file_id를 다시 쓴다. */
const REUSE_MS = 3.5 * 60 * 60 * 1000;

type Creds = { apiKey: string; workspaceId?: string };

const uploaded = new Map<string, { id: string; at: number }>();

/** 내용으로 만든 짧은 열쇠(전체를 해시하지 않고 길이·앞뒤·간격 표본으로). */
function fileKey(name: string, base64: string): string {
  let h = 2166136261;
  const step = Math.max(1, Math.floor(base64.length / 4096));
  for (let i = 0; i < base64.length; i += step) {
    h ^= base64.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${name}|${base64.length}|${(h >>> 0).toString(36)}|${base64.slice(-32)}`;
}

function headers({ apiKey, workspaceId }: Creds): Record<string, string> {
  return {
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01',
    ...(workspaceId ? { 'anthropic-workspace-id': workspaceId } : {}),
  };
}

function readId(status: number, body: string): string {
  let json: { id?: string; error?: { message?: string } } = {};
  try {
    json = JSON.parse(body);
  } catch {
    // 아래에서 상태 코드로 알린다.
  }
  if (status >= 200 && status < 300 && json.id) return json.id;
  const why = json.error?.message ? ` (${json.error.message.slice(0, 160)})` : '';
  throw new Error(`큰 PDF를 Claude에 올리지 못했어요(${status})${why}. 인터넷을 확인하고 다시 보내 주세요.`);
}

function base64ToBytes(base64: string): Uint8Array {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function uploadOnce(creds: Creds, name: string, base64: string, withExpiry: boolean): Promise<{ status: number; body: string }> {
  const safeName = (name || 'file.pdf').replace(/[\\/:*?"<>|]/g, '_');
  const fileName = safeName.toLowerCase().endsWith('.pdf') ? safeName : `${safeName}.pdf`;
  if (Platform.OS === 'web') {
    const form = new FormData();
    form.append('file', new Blob([base64ToBytes(base64) as BlobPart], { type: 'application/pdf' }), fileName);
    if (withExpiry) form.append('expires_in_seconds', String(EXPIRES_SECONDS));
    const res = await fetch(FILES_URL, { method: 'POST', headers: headers(creds), body: form });
    return { status: res.status, body: await res.text() };
  }
  // 폰: 임시 파일로 쓴 뒤 네이티브 업로드(큰 파일도 JS 메모리에서 FormData를 만들지 않는다).
  const dir = `${FS.cacheDirectory ?? ''}claude-upload/`;
  await FS.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined);
  const path = `${dir}${Date.now()}-${fileName}`;
  await FS.writeAsStringAsync(path, base64, { encoding: FS.EncodingType.Base64 });
  try {
    const res = await FS.uploadAsync(FILES_URL, path, {
      httpMethod: 'POST',
      uploadType: FS.FileSystemUploadType.MULTIPART,
      fieldName: 'file',
      mimeType: 'application/pdf',
      headers: headers(creds),
      parameters: withExpiry ? { expires_in_seconds: String(EXPIRES_SECONDS) } : undefined,
    });
    return { status: res.status, body: res.body };
  } finally {
    await FS.deleteAsync(path, { idempotent: true }).catch(() => undefined);
  }
}

/** 큰 PDF를 올리고 file_id를 준다. 실패하면 사장님께 보일 한국어 오류를 던진다. */
export async function uploadPdf(creds: Creds, name: string, base64: string, now = Date.now()): Promise<string> {
  const key = fileKey(name, base64);
  const hit = uploaded.get(key);
  if (hit && now - hit.at < REUSE_MS) return hit.id;
  let res = await uploadOnce(creds, name, base64, true);
  // 만료 시간 칸을 받지 않는 경우에만 칸 없이 한 번 더(그때는 파일이 남는다).
  if (res.status === 400 && /expires_in_seconds/i.test(res.body)) res = await uploadOnce(creds, name, base64, false);
  const id = readId(res.status, res.body);
  uploaded.set(key, { id, at: now });
  return id;
}
