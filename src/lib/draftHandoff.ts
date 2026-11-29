/**
 * 다른 화면(피드·아래 고정 입력창)에서 대화 화면으로 '입력칸에 넣을 글'을 넘기는 작은 우체통.
 * 넘긴 글은 대화 화면이 포커스를 받을 때 한 번만 꺼내 입력칸에 넣는다. 절대 저절로 보내지 않는다:
 * 사장님이 ↑를 눌러야 보낸다. URL 파라미터(?fill=)보다 긴 글·녹음 파일 주소를 안전하게 넘길 수 있다.
 */
export type DraftHandoff = {
  /** 입력칸에 덧붙일 글(비어 있으면 글은 안 넣는다). */
  text?: string;
  /** 받아쓴 말이면 그 녹음 파일(대화 화면이 '고급 받아쓰기'로 뒤에서 다듬을 수 있게). */
  audioUri?: string | null;
  /** 말로 넣은 글인지(받아쓴 글로 표시해 두면, 고쳐 보낼 때 고친 단어를 배운다). */
  fromVoice?: boolean;
  /** 대화 화면에 들어가면 입력칸에 키보드를 띄운다. */
  focus?: boolean;
  /** 대화 화면에 들어가면 ＋ 첨부 메뉴를 연다. */
  attach?: boolean;
};

let pending: DraftHandoff | null = null;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // 받는 쪽 오류가 넘기는 쪽을 막지 않게
    }
  });
}

/** 대화 화면에 넘길 것을 맡긴다(앞서 맡긴 게 안 꺼내졌으면 글은 이어 붙이고, 나머지는 새 값으로). */
export function handOffToChat(h: DraftHandoff): void {
  const prev = pending;
  const text = [prev?.text?.trim(), h.text?.trim()].filter(Boolean).join('\n');
  pending = {
    text: text || undefined,
    // 녹음 다듬기는 '한 번에 받아쓴 글' 하나에만 맞는다: 글이 이어 붙으면 다듬지 않는다.
    audioUri: h.text ? (prev?.text ? null : h.audioUri ?? null) : prev?.audioUri ?? null,
    fromVoice: h.text ? !!h.fromVoice : !!prev?.fromVoice,
    focus: !!(h.focus || prev?.focus),
    attach: !!(h.attach || prev?.attach),
  };
  notify();
}

/** 입력칸에 넣을 글만 맡긴다(보내지 않음). */
export function setPendingDraft(text: string): void {
  handOffToChat({ text });
}

/** 맡겨 둔 것을 꺼낸다(한 번만). 없으면 null. */
export function takePendingDraft(): DraftHandoff | null {
  const p = pending;
  pending = null;
  return p;
}

/** 새로 맡겨지면 불린다(대화 화면이 이미 열려 있을 때 바로 받으려고). 해제 함수를 돌려준다. */
export function subscribeDraftHandoff(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
