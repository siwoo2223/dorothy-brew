import * as FS from 'expo-file-system/legacy';

import { readAttachment, type Attached } from './fileRead';
import { onShareReceived, takeSharedPayload } from './inbox';

/**
 * '공유 → 도로시': what another app (KakaoTalk, the gallery, a file manager) shared into Dorothy, read
 * into the same shapes the chat's ＋ picker produces, so the chat can attach it to the next message.
 * No text is added: Dorothy works out what to do from what was shared.
 */
export type SharedItems = {
  /** Text that was shared (a message, a link), for the input box. */
  text: string;
  /** Photos as base64 (the chat works out the real image type from the bytes). */
  images: { uri: string; base64: string }[];
  /** PDFs and Excel/Word/text files, read like the 📎 picker reads them. */
  files: Attached[];
  /** Names of files that could not be taken (unreadable, or a file too big to open). */
  failed: string[];
  /** Names of photos over Claude's size limit (they would fail the turn, so they are left out). */
  tooBig: string[];
};

/**
 * Claude's 5MB image limit is on the base64 text itself, so a bigger photo fails the whole turn (400).
 * A little is kept back for safety. Shared photos are already shrunk on the phone (ShareIntake.kt
 * re-encodes ones over 2000px or 3MB, and HEIC, as JPEG), so this only catches a photo that could not be
 * shrunk. The chat's own photo picker uses the same cap.
 */
export const MAX_IMAGE_B64 = 5 * 1024 * 1024 - 64 * 1024;

/** Takes the waiting share, if any, and reads its files. Null when nothing was shared. */
export async function takeShared(): Promise<SharedItems | null> {
  const p = await takeSharedPayload();
  if (!p) return null;
  const out: SharedItems = { text: (p.text ?? '').trim(), images: [], files: [], failed: [...p.skipped], tooBig: [] };
  for (const f of p.files) {
    const name = f.name || '파일';
    try {
      if ((f.mimeType ?? '').startsWith('image/')) {
        const base64 = await FS.readAsStringAsync(f.uri, { encoding: FS.EncodingType.Base64 });
        if (!base64) out.failed.push(name);
        else if (base64.length > MAX_IMAGE_B64) out.tooBig.push(name);
        else out.images.push({ uri: f.uri, base64 });
      } else {
        out.files.push(await readAttachment(f.uri, name, f.mimeType || undefined));
      }
    } catch {
      out.failed.push(name);
    }
  }
  if (!out.text && !out.images.length && !out.files.length && !out.failed.length && !out.tooBig.length) return null;
  return out;
}

/** Calls `cb` with each share: one that opened the app, and any that arrive while it is open. */
export function watchShares(cb: (items: SharedItems) => void): () => void {
  let alive = true;
  let busy = false;
  let again = false;
  const run = async () => {
    // One at a time; a share that lands meanwhile is read right after.
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      do {
        again = false;
        const items = await takeShared().catch(() => null);
        if (alive && items) cb(items);
      } while (again && alive);
    } catch {
      // a broken share must never crash the chat
    } finally {
      busy = false;
    }
  };
  run();
  const stop = onShareReceived(run);
  return () => {
    alive = false;
    stop();
  };
}
