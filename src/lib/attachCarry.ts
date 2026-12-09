import type { Attached } from './fileRead';

/**
 * 첨부 파일 이어 보기. 채팅 기록엔 파일 '이름'만 남아서, '인보이스 만들어 → 12%로 → 영어로'처럼
 * 이어지는 말에선 도로시가 파일을 다시 볼 수 없었다. 그래서 보낸 파일을 잠시 들고 있다가 다음
 * 메시지마다 다시 붙인다: 올린 뒤 10번의 메시지까지, 마지막으로 쓴 지 3시간 안에서만, 비용 한도 안에서.
 * (순수 함수 — React/Expo 없이 node로 확인할 수 있게.)
 */

export const CARRY_TURNS = 10;
export const CARRY_MAX_MS = 3 * 60 * 60 * 1000;
export const CARRY_MAX_FILES = 5;
/** 다시 붙이는 글자 수 한도(그 턴에 새로 올린 글 파일 몫을 뺀 나머지). */
export const CARRY_TEXT_BUDGET = 120000;
/** 다시 붙이는 PDF(base64) 한도 — 새 PDF와 합쳐도 API 요청 크기 제한(32MB) 안쪽. */
export const CARRY_PDF_BUDGET = 8 * 1024 * 1024;
/** PDF 하나를 요청 안에 바로(base64) 싣는 한도. 넘으면 Claude 파일 보관함에 올리고 file_id로 보낸다. */
export const PDF_INLINE_MAX = 12 * 1024 * 1024;
/** 한 요청에 바로 싣는 PDF(base64) 합계 한도 — 32MB 요청 제한 안쪽. 넘치는 것은 file_id로. */
export const PDF_INLINE_TOTAL = 20 * 1024 * 1024;

export type PdfDoc = { name: string; base64: string };

/**
 * 이번 요청의 PDF를 '바로 싣기'와 '파일로 올려 보내기'로 나눈다(순서 유지).
 * 큰 스캔 PDF도 요청 크기 제한에 걸리지 않게 한다.
 */
export function routePdfs<T extends PdfDoc>(docs: T[]): { doc: T; inline: boolean }[] {
  let total = 0;
  return docs.map((doc) => {
    const n = doc.base64.length;
    if (n <= PDF_INLINE_MAX && total + n <= PDF_INLINE_TOTAL) {
      total += n;
      return { doc, inline: true };
    }
    return { doc, inline: false };
  });
}

export type Carried = { file: Attached; left: number; at: number };

export type CarryPlan = {
  /** 메시지 글 앞에 붙일 블록(앞서 올린 글 파일들). 없으면 ''. */
  block: string;
  /** 다시 붙일 PDF 문서 블록. */
  docs: { name: string; base64: string }[];
  /** 이번에 다시 붙인 파일 이름(표시·확인용). */
  names: string[];
  /** 보낸 뒤 들고 있을 목록(새 파일 먼저). */
  next: Carried[];
};

/**
 * @param carried 지금 들고 있는 파일들
 * @param fresh 이번 메시지에 새로 올린 파일들(같은 이름의 옛 파일은 새것으로 바뀐다)
 * @param skip 다시 붙이지 않을 턴(계획·통화 자료가 따로 붙는 턴, 파일을 못 읽는 두뇌) — 횟수도 줄지 않는다
 */
export function planCarry(carried: Carried[], fresh: Attached[], now: number, skip: boolean): CarryPlan {
  const same = (c: Carried) => fresh.some((a) => a.name === c.file.name);
  // 큰 PDF도 들고 있는다 — 다시 붙일 때 파일 보관함(file_id)으로 가서 요청 크기 몫을 쓰지 않는다.
  const freshEntries: Carried[] = fresh.map((file) => ({ file, left: CARRY_TURNS, at: now }));

  if (skip) {
    return { block: '', docs: [], names: [], next: [...freshEntries, ...carried.filter((c) => !same(c))].slice(0, CARRY_MAX_FILES) };
  }

  const eligible = carried.filter((c) => c.left > 0 && now - c.at < CARRY_MAX_MS && !same(c));

  let textLeft = CARRY_TEXT_BUDGET - fresh.reduce((s, a) => s + (a.kind === 'text' ? a.text.length : 0), 0);
  let pdfLeft = CARRY_PDF_BUDGET - fresh.reduce((s, a) => s + (a.kind === 'pdf' ? a.base64.length : 0), 0);
  const texts: string[] = [];
  const docs: { name: string; base64: string }[] = [];
  const names: string[] = [];
  for (const { file } of eligible) {
    if (file.kind === 'pdf') {
      if (file.base64.length > CARRY_PDF_BUDGET) {
        // 큰 PDF는 routePdfs가 file_id로 보낸다(요청 크기 몫과 상관없음).
        docs.push({ name: `${file.name} (앞서 올린 파일)`, base64: file.base64 });
        names.push(file.name);
      } else if (file.base64.length <= pdfLeft) {
        docs.push({ name: `${file.name} (앞서 올린 파일)`, base64: file.base64 });
        names.push(file.name);
        pdfLeft -= file.base64.length;
      }
      continue;
    }
    let body = file.text;
    let cut = false;
    if (body.length > textLeft) {
      if (textLeft < 4000) continue; // 남은 몫이 너무 작으면 이번엔 싣지 않는다
      body = body.slice(0, textLeft);
      cut = true;
    }
    textLeft -= body.length;
    names.push(file.name);
    const tail = cut ? '\n…(너무 길어 앞부분만 다시 보냈어요. 파일 전체가 필요한 계산이면 파일을 다시 올려 달라고 하세요.)' : '';
    texts.push(`<첨부파일 이름="${file.name}" 앞서_올림="예">\n${body}${tail}\n</첨부파일>`);
  }

  const block = names.length
    ? `(앞서 올린 파일을 이어서 보시라고 다시 붙여요: ${names.join(', ')}. 이번 말이 이 파일 이야기면 이 내용을 그대로 쓰고, 상관없으면 무시하세요.)\n` +
      (texts.length ? texts.join('\n\n') + '\n\n' : '\n')
    : '';

  const kept = eligible.map((c) => ({ ...c, left: c.left - 1, at: now })).filter((c) => c.left > 0);
  return { block, docs, names, next: [...freshEntries, ...kept].slice(0, CARRY_MAX_FILES) };
}
