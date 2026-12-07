import { readFileObject, bytesToBase64, type Attached } from './fileRead';
import { sniffMedia, type CheckedImage } from './imageCheck';
import { prepareImage } from './imageShrink';

/**
 * 컴퓨터(브라우저)에서 대화창에 끌어다 놓거나(Ctrl+V) 붙여 넣은 사진·파일을 첨부로 바꾼다.
 * 사진은 사진 고르기와 같은 검사·자동 줄이기(prepareImage), 파일은 '+' 파일 고르기와 같은 읽기(readAttachment와 같은 형식)를 쓴다.
 * 바로 보내지 않는다: 첨부 줄에만 올리고, 보내기는 사장님이 Enter/↑로.
 */

/** 대화창 첨부 한도('+' 메뉴와 같다). */
export const MAX_IMAGES = 8;
export const MAX_FILES = 5;

export type DropKind = 'image' | 'file' | 'skip';

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|heic|heif|bmp)$/;
// '+' 파일 고르기가 읽을 수 있는 것: PDF·엑셀·워드(.docx)·글자 파일.
const DOC_EXT = /\.(pdf|xlsx|xls|xlsm|xlsb|docx)$/;
const TEXT_EXT = /\.(txt|csv|tsv|json|md|markdown|log|xml|html?|ya?ml|ini|rtf)$/;

/** 이름·형식으로 사진/파일/못 읽는 것을 가른다(.doc·.hwp·.zip·동영상 등은 글자로 읽으면 깨지므로 건너뛴다). */
export function dropKind(name: string, mime?: string): DropKind {
  const lower = (name || '').toLowerCase();
  const type = (mime || '').toLowerCase();
  if (type.startsWith('image/') || IMAGE_EXT.test(lower)) return 'image';
  if (DOC_EXT.test(lower) || type === 'application/pdf') return 'file';
  if (TEXT_EXT.test(lower) || type.startsWith('text/') || type === 'application/json') return 'file';
  return 'skip';
}

export type Collected = { images: CheckedImage[]; files: Attached[]; notes: string[] };

/**
 * 놓은 파일들을 읽는다. have = 이미 붙어 있는 사진·파일 수(한도 계산용).
 * notes는 사장님께 보일 짧은 안내(건너뛴 것·한도 초과·못 읽은 파일).
 */
export async function collectFiles(list: (Blob & { name?: string })[], have: { images: number; files: number }): Promise<Collected> {
  const out: Collected = { images: [], files: [], notes: [] };
  const skipped: string[] = [];
  const imageNotes = new Set<string>();
  let overImages = 0;
  let overFiles = 0;
  for (const f of list) {
    const name = f.name || (f.type.startsWith('image/') ? '붙여 넣은 사진' : '파일');
    const kind = dropKind(name, f.type);
    if (kind === 'skip') { skipped.push(name); continue; }
    try {
      if (kind === 'image') {
        if (have.images + out.images.length >= MAX_IMAGES) { overImages++; continue; }
        const base64 = bytesToBase64(new Uint8Array(await f.arrayBuffer()));
        // 8000픽셀·5MB를 넘는 사진은 줄여서 붙인다(대화창 사진 고르기와 같은 처리).
        const c = await prepareImage(`data:${sniffMedia(base64) ?? (f.type || 'image/jpeg')};base64,${base64}`, base64);
        if (c.img) out.images.push(c.img);
        else if (c.note) imageNotes.add(c.note);
      } else {
        if (have.files + out.files.length >= MAX_FILES) { overFiles++; continue; }
        out.files.push(await readFileObject(f, name));
      }
    } catch (e) {
      out.notes.push(`${name}: ${e instanceof Error ? e.message : '열 수 없어요'}`);
    }
  }
  if (skipped.length) out.notes.unshift(`이 파일은 못 붙였어요: ${skipped.join(', ')} (사진·PDF·엑셀·워드·글자 파일만 돼요)`);
  out.notes.push(...imageNotes);
  if (overImages) out.notes.push(`사진은 ${MAX_IMAGES}장까지 붙일 수 있어요 (${overImages}장 뺐어요)`);
  if (overFiles) out.notes.push(`파일은 ${MAX_FILES}개까지 붙일 수 있어요 (${overFiles}개 뺐어요)`);
  return out;
}
