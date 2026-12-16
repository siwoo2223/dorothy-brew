import type { NoteSave } from './brainText';
import type { MailCardState } from './mailCard';
import type { SongjangInfo } from './songjang';

export type Task = {
  id: string;
  title: string;
  /** ISO 8601 date-time; when set, a local reminder notification is scheduled. */
  dueAt?: string;
  notes?: string;
  done: boolean;
  createdAt: string;
  /** 마지막으로 고친 시각(ISO). 폰·컴퓨터 동기화에서 같은 항목이면 더 최근 것을 고른다. 예전 항목엔 없음. */
  updatedAt?: string;
  /** Identifier returned by expo-notifications, used to cancel the reminder. */
  notificationId?: string;
};

/** Something the user owes someone: a reply to send or a request to handle, found in messages/calls. */
export type Followup = {
  id: string;
  /** Who it's with (person or chat room), e.g. "김 대표", "엄마". */
  who: string;
  /** What's owed, e.g. "견적 회신", "배송일 안내". */
  what: string;
  done: boolean;
  createdAt: string;
  /** 마지막으로 고친 시각(ISO). 폰·컴퓨터 동기화에서 같은 항목이면 더 최근 것을 고른다. 예전 항목엔 없음. */
  updatedAt?: string;
  /** Where it came from, e.g. "카카오톡", "부재중 전화", "문자". */
  source?: string;
  /** 'owe' = 사장님이 해 줄 것(답장·처리 — 기본, 예전 항목엔 없음), 'awaiting' = 상대가 사장님께 줄 것(받을 것: 패킹리스트·인보이스·CBM·입금 등). */
  direction?: 'owe' | 'awaiting';
  /** 언제까지(ISO). 받을 것은 보통 연결된 배 서류마감 하루 전. */
  dueAt?: string;
  /** 기한을 어떻게 잡았는지 한 줄(예: "HMM 18차 서류마감 12/03 하루 전"). */
  dueNote?: string;
  /** 어디서 연락하는지(재촉 초안·상대가 답했는지 확인용): 카톡 방 이름 / 문자 번호 / 메일 주소. */
  via?: { kind: 'kakao' | 'sms' | 'gmail'; to: string; threadId?: string; subject?: string; /** kind 'kakao'(메신저 방)일 때 그 방의 메신저 이름(카카오톡·Telegram 등). 모르면 없음 — 재촉 초안이 카톡 길로 잘못 가지 않게 그대로 옮긴다. */ app?: string };
  /** 기한 알림(expo-notifications) id — 처리하거나 지우면 취소한다. */
  notificationId?: string;
};

/** A recurring reminder: fires every day, or every week on `weekday`, at hour:minute. */
export type Routine = {
  id: string;
  /** What to be reminded of, e.g. "개인톡 미회신 확인". */
  title: string;
  hour: number;
  minute: number;
  repeat: 'daily' | 'weekly';
  /** expo weekday 1=Sun … 7=Sat, for weekly routines. */
  weekday?: number;
  /** expo-notifications id, used to cancel it. */
  notificationId?: string;
  createdAt: string;
};

/**
 * 기억이 어디서 왔는지. said = 사장님이 대화에서 말함(ref = 그 대화 턴 id, 'manual'이면 기억 화면에서 직접 적음),
 * inferred = 도로시가 메시지·통화 등에서 알아내 사장님이 '확인할 기억'에서 맞다고 한 것, import = 가져오기.
 * 예전 기억엔 없다(화면엔 '예전 기억').
 */
export type MemorySource = { kind: 'said' | 'inferred' | 'import'; ref?: string; at: string };

export type Memory = {
  id: string;
  /** e.g. "가족", "건강", "취향", "일" */
  category: string;
  content: string;
  createdAt: string;
  /** 마지막으로 고친 시각(ISO). 폰·컴퓨터 동기화에서 같은 항목이면 더 최근 것을 고른다. 예전 항목엔 없음. */
  updatedAt?: string;
  /** 어디서 왔는지(없으면 예전 기억). */
  source?: MemorySource;
};

/** A booking/sailing Dorothy read from the forwarder's schedule photo. Dates are ISO (YYYY-MM-DD). */
export type Sailing = {
  id: string;
  /** 선사, e.g. HMM / KMTC / ONE. */
  carrier: string;
  /** 항차 또는 부킹 번호. */
  voyageNo?: string;
  /** 출발항, e.g. 부산 / 인천. */
  from?: string;
  /** 도착항, e.g. 마닐라 노스포트. */
  to?: string;
  /** 서류 마감(YYYY-MM-DD). */
  docCutoff?: string;
  /** 반입 마감(CY closing, YYYY-MM-DD). */
  cyCutoff?: string;
  /** 출항일 ETD(YYYY-MM-DD). */
  etd?: string;
  /** 도착일 ETA(YYYY-MM-DD). */
  eta?: string;
  /** 선박명(e.g. "SAWASDEE SUNRISE"). 자동 수집분에서 채워진다. */
  vessel?: string;
  /** 서비스 레인(e.g. "JPH"). */
  service?: string;
  /** 소요일(부산→마닐라). 직항 3일 vs 환적 13일처럼 핵심 비교값. */
  transitDays?: number;
  /** 환적(T/S)이면 true, 직항(Direct)이면 false. */
  transship?: boolean;
  note?: string;
  /** 어디서 왔는지: 'auto'=선사 사이트 자동 수집, 'manual'=사진/직접 등록. */
  source?: 'auto' | 'manual';
  /** 자동 수집분 중 사장님이 '부킹함'으로 표시한 배. 이런 배(와 직접 등록한 배)만 마감·출항 알림을 건다. */
  booked?: boolean;
  /** Local-notification ids for the auto reminders (day before cutoffs/ETD), so they can be cancelled. */
  reminderIds?: string[];
  createdAt: string;
};

/** A to-do Dorothy detected from a watched KakaoTalk room, awaiting the owner's 등록/무시 decision. */
export type TodoCandidate = {
  id: string;
  /** Short task sentence (제목). The original message text is NOT stored. */
  title: string;
  /** Who requested it (상대/방). */
  who: string;
  /** ISO datetime when it's due, or absent → becomes a 회신 대기 instead of a timed task. */
  dueAt?: string;
  /** The room it came from ('통화: 홍길동' for one found in a call summary). */
  room: string;
  createdAt: string;
  /** 'call' = 통화 요약, 'meeting' = 회의 녹음, 'mail' = 안 읽은 메일에서 찾은 것(없으면 카톡 방 감지). 방 목록을 바꿔도 지워지지 않는다. */
  source?: 'call' | 'meeting' | 'mail';
  /** 관련 화물·항차·B/L 번호(들렸을 때). */
  shipment?: string;
  /** 통화 요약에서 왔으면 그 요약의 id. */
  callId?: string;
};

/** A personal expense Dorothy recorded, usually read from a receipt/payment photo. */
export type Expense = {
  id: string;
  /** 금액(숫자). */
  amount: number;
  /** 통화: 'PHP' | 'KRW' (기본 PHP). */
  currency: string;
  /** 분류, e.g. 식비·교통·통신·공과금·장보기·기타. */
  category?: string;
  /** 어디서/무엇에 썼는지 한 줄. */
  memo?: string;
  /** 가게/상대. */
  vendor?: string;
  /** 쓴 날짜(YYYY-MM-DD). 없으면 등록일로. */
  spentAt?: string;
  createdAt: string;
};

export type Profile = {
  name: string;
  /** Free-form self-introduction the user writes so Dorothy knows them from day one. */
  about: string;
};

/**
 * 사장님의 '말투·성격' 프로필. 도로시가 사장님의 실제 메시지·대화를 보고 스스로 뽑아낸,
 * "사장님처럼 쓰고 말하는 법" 설명서다. 대신 메시지를 쓸 때 이 말투로 쓰고, mirror가 켜져
 * 있으면 도로시가 사장님에게 답할 때도 이 말투·성격을 흉내 낸다. 모두 이 폰에만 저장된다.
 */
export type StyleProfile = {
  /** 학습한 말투·성격 설명(한국어, 편집 가능). 비어 있으면 아직 학습 전. */
  guide: string;
  /** 켜면 도로시가 사장님에게 답할 때도 이 말투·성격을 따라 한다(대신 쓰는 메시지는 항상 따라 함). */
  mirror: boolean;
  /** 마지막으로 학습한 시각(ISO). 비면 아직 학습 안 함. */
  learnedAt: string;
};

/** Persisted chat turns are text-only: tool calls and thinking blocks stay inside a single turn. */
export type ChatTurn = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  /** 마지막으로 고친 시각(ISO). 폰·컴퓨터 동기화에서 같은 항목이면 더 최근 것을 고른다. 예전 항목엔 없음. */
  updatedAt?: string;
  /** 카톡식 답글: 이 메시지가 어떤 말에 대한 답장인지(인용 표시용). */
  replyTo?: { role: 'user' | 'assistant'; text: string };
  /** 도로시 답에만: 어느 두뇌가 답했는지(짧은 후속 질문이 같은 두뇌로 이어지게). 예전 대화엔 없음. */
  model?: 'local' | 'server' | 'haiku' | 'opus';
  /** 도로시가 먼저 확인해 올린 말(백그라운드)에 붙은 답장·재촉 초안. 채팅의 보내기 확인 카드로 보이고, 사장님이 눌러야만 보내진다. */
  drafts?: ChatDraft[];
  /** A 화면의 아침 인사(하루 한 번): 그날 브리핑에서 고른 항목들(마크다운 한 줄씩). 말 아래에 누르면 그 화면이 열리는 줄로 보인다. */
  morning?: { day: string; items: string[] };
  /** A 화면: 이 말에 붙은 '등록 전 할 일 후보' id들. 아직 남은 후보만 체크 줄로 보인다(할 일로 넣기·고치기·나중에). */
  todoIds?: string[];
  /** 사용료 계기판: 이 답을 만든 사장님 말의 id(꾹 눌러 '이 답 비용'). 계기판 이후의 대화 답에만 있다. */
  costTurnId?: string;
  /** 어느 대화방의 말인지(rooms.ts). 없으면 도로시 대화(main) — 예전 대화는 모두 main. */
  room?: string;
};

/**
 * 도로시가 미리 써 둔 보낼 글(PendingAction과 같은 모양 + 누구 건지·처리 상태). status가 있으면 이미 보냈거나
 * 취소한 것이라 카드를 다시 띄우지 않는다. followupId: 보내면 같이 정리할 회신 대기.
 */
export type ChatDraft = (
  | { id: string; kind: 'kakao'; room: string; text: string; app?: string }
  /** mail(#230): 보내는 계정·경고·보낸 결과. 사장님 부탁으로 만든 메일 카드와, 보낸 뒤의 도장에 쓴다. 예전 초안엔 없음. */
  | { id: string; kind: 'gmail'; to: string; subject: string; body: string; threadId?: string; mail?: MailCardState }
  /** Leo-Brain 위키 정리 제안(하루 한 번). 밖으로 보내지 않고 [저장]을 누르면 위키에 쓴다. */
  | { id: string; kind: 'brainNote'; text: string; note: NoteSave }
) & {
  who?: string;
  followupId?: string;
  status?: 'sent' | 'cancelled';
  /** 신뢰 계기판의 일 종류(답장·재촉·미수 독촉). 예전 초안엔 없음 → trust.draftCat이 짐작. */
  cat?: 'reply' | 'nudge' | 'dunning' | 'chat' | 'order' | 'notice';
  /** 2026-12-10 #224 - 답장 초안이면 상대가 보낸 원래 메시지(최근 몇 줄). 결재함 카드에 답장 위에 회색으로 보여 준다. 예전 초안엔 없음. */
  quote?: string;
  /** 2026-12-15 송장방 박스 정리: 근거·확실도·후보(누르면 초안이 그 고객 답으로 바뀜). 송장방 초안에만 있다. */
  songjang?: SongjangInfo;
};

/** 도로시가 만들어 보관하는 견적서·인보이스 등 문서. 거래처별로 다시 찾아볼 수 있다. */
export type SavedDoc = {
  id: string;
  createdAt: string;
  /** 문서 종류: 견적서/인보이스/보고서/기타. */
  kind: 'quote' | 'invoice' | 'report' | 'other';
  /** 파일 이름/제목. */
  title: string;
  /** 거래처·고객 이름(있으면). */
  customer?: string;
  /** 파일 형식. */
  format: 'pdf' | 'word' | 'excel';
  /** pdf·word 본문(마크다운). 다시 파일로 만들거나 내용을 보여줄 때 쓴다. */
  content?: string;
  /** excel 표 머리글·행. */
  headers?: string[];
  rows?: string[][];
  /** 엑셀 시트가 여러 장일 때(있으면 headers·rows 대신 이걸로 파일을 만든다). 숫자는 숫자로 들어간다. */
  sheets?: { name: string; headers: string[]; rows: (string | number)[][] }[];
};

/**
 * 여행·생활 일지 한 건. 사장님이 "오늘 ○○ 다녀왔어" 하거나 나들이·여행을 마치면 날짜별로 남긴다.
 * date(YYYY-MM-DD)로 "작년 오늘 뭐 했는지"를 되살려 준다. 모두 이 폰에만 저장.
 */
export type JournalEntry = {
  id: string;
  /** 일지 날짜 YYYY-MM-DD (그 날 있었던 일 기준). '작년 오늘' 비교에 쓴다. */
  date: string;
  /** 한 줄 제목(예: "타가이타이 일출"). */
  title: string;
  /** 장소(있으면). */
  place?: string;
  /** 메모·느낌(있으면). */
  note?: string;
  createdAt: string;
};

/** 사장님의 표준 운임·부가세 단가. 저장해두면 "세부 20CBM 화장품 견적" 한마디에 즉석 견적을 낸다. */
export type PricingProfile = {
  cbmOnce: number;      // 일회성 CBM당 운임(원)
  kgOnce: number;       // 일회성 kg당 운임(원)
  cbmRegular: number;   // 정기 CBM당 운임(원)
  kgRegular: number;    // 정기 kg당 운임(원)
  exportDecl: number;   // 면장(수출신고) 비용(원)
  koreaPickup: number;  // 한국 픽업비(원)
  phDelivery: number;   // 현지(필리핀) 배송비 기본값(페소)
  vatKoreaPct: number;  // 한국 부가세율(%) 기본 10
  vatPhPct: number;     // 필리핀 부가세율(%) 기본 12
  note: string;         // 메모(유의사항 등)
  fclKrw: number;       // FCL 컨테이너 1대 운임(원). 0 = 미설정
  fclVatIncluded: boolean; // FCL 운임에 부가세가 이미 들어 있는지
  /** 거래처별 단가(이름으로 찾음). 0인 칸은 표준 단가를 쓴다. */
  customerRates: { customer: string; cbm: number; kg: number; fcl: number }[];
};
