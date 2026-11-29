// 통화 요약 → 할 일 후보에 쓰는 순수 함수들(아무것도 불러오지 않음: 백그라운드·node 점검에서 같이 씀).

export type CallTodo = { title: string; who: string; dueAt: string | null; shipment: string | null };

/**
 * 삼성 통화 녹음 파일 이름에서 상대 이름(또는 번호)을 읽는다.
 * '홍길동_231105_143022.m4a' → '홍길동', '통화 녹음 010-1234-5678_20231105_143022.m4a' → '010-1234-5678',
 * 'Call recording John Doe_231105_143022.m4a' → 'John Doe'. 못 읽으면 ''.
 */
export function contactFromRecordingName(name: string): string {
  let s = String(name ?? '').trim();
  s = s.replace(/\.[a-z0-9]{2,5}$/i, '');
  s = s.replace(/(?:^|[_\s-])(?:\d{6}|\d{8})[_\s-]\d{6}(?=\D|$).*$/, '');
  s = s.replace(/^(?:통화\s*녹음|call\s*recording|recording|녹음)(?:[\s_-]+|$)/i, '');
  s = s.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
  return s.slice(0, 40);
}

/**
 * 요약 끝의 '다음 할 일' 목록이 '없음'뿐인지(그러면 할 일 찾기 호출을 건너뛴다).
 * 목록이 없거나(예전 요약) 하나라도 실제 할 일이 있으면 false.
 */
export function nextStepsNone(summary: string): boolean {
  const lines = String(summary ?? '').split('\n');
  let at = -1;
  for (let i = 0; i < lines.length; i++) if (/다음\s*할\s*일/.test(lines[i])) at = i;
  if (at < 0) return false;
  // 제목 줄 자체에 '다음 할 일: 없음'처럼 붙어 있는 경우.
  const inline = lines[at].replace(/^.*다음\s*할\s*일\s*[)\]*]*\s*[:：]?\s*/, '').replace(/\*\*/g, '').trim();
  const items: string[] = inline ? [inline] : [];
  for (const line of lines.slice(at + 1)) {
    const m = /^\s*(?:[-*•·]|\d{1,2}[.)])\s*(.*)$/.exec(line);
    if (m) {
      items.push(m[1].replace(/\*\*/g, '').trim());
      continue;
    }
    if (line.trim()) break; // 목록이 끝났다(다음 제목이나 글)
  }
  if (!items.length) return false;
  return items.every((x) => !x || /^(?:없음|없어요|없습니다|해당\s*없음|n\/?a|none)\.?$/i.test(x) || /^\(상대\)/.test(x));
}

/** 통화 시각이 최근(기본 72시간 안)인지. 오래된 녹음을 따라잡아 요약할 때 묵은 할 일이 후보로 쏟아지지 않게. */
export function isRecentCall(callIso: string | undefined, nowMs: number, maxHours = 72): boolean {
  const t = Date.parse(String(callIso ?? ''));
  if (!Number.isFinite(t)) return false;
  return t <= nowMs + 10 * 60 * 1000 && nowMs - t <= maxHours * 60 * 60 * 1000;
}

/** 모델이 준 JSON 배열(앞뒤 글이 붙어 있어도)에서 할 일 후보를 꺼낸다. 최대 3개. 깨졌으면 []. */
export function parseCallTodos(text: string): CallTodo[] {
  const s = String(text ?? '');
  const open = s.indexOf('[');
  const close = s.lastIndexOf(']');
  if (open < 0 || close < open) return [];
  let arr: unknown;
  try {
    arr = JSON.parse(s.slice(open, close + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(arr)) return [];
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  return arr
    .filter((o): o is Record<string, unknown> => !!o && typeof o === 'object')
    .map((o) => {
      const due = str(o.dueAt);
      const ship = str(o.shipment);
      return {
        title: str(o.title).slice(0, 60),
        who: str(o.who).slice(0, 40),
        dueAt: due && Number.isFinite(Date.parse(due)) ? due : null,
        shipment: ship && !/^(?:null|없음|-)$/i.test(ship) ? ship.slice(0, 40) : null,
      };
    })
    .filter((x) => !!x.title)
    .slice(0, 3);
}

/** 같은 할 일인지 비교할 열쇠(사람|제목, 공백·대소문자 무시). */
export const todoKey = (who: string, title: string) => `${who ?? ''}|${title ?? ''}`.toLowerCase().replace(/\s+/g, '');
