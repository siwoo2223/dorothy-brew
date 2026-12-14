/**
 * PC 원격 조작(회사 서버 backend/api/dorothy_pc.php ↔ 사무실 PC 도우미).
 *
 * 흐름: 앱이 명령 한 건을 서버 줄에 넣음(?action=cmd) → 사무실 PC 도우미가 가져가 막을 화면(은행·비밀번호·OTP 등)인지
 * 보고 실행 → 실행 뒤 스크린샷을 올림 → 앱이 결과(?action=result)를 1초마다 보다가 새 스크린샷을 받아 보여 준다.
 *
 * 지키는 것:
 *   - 사장님이 PC 화면에서 누른 버튼은 그 자체가 [실행] 탭이라 바로 보낸다(requested_by 'owner').
 *   - 도로시가 고른 동작은 대화의 확인 카드(PcActionCard)에서 사장님이 [실행]을 눌러야만 보낸다(requested_by 'dorothy').
 *     모델 도구(pc_action)는 proposePcAction 으로 카드만 만든다 — 이 함수는 서버에 아무것도 보내지 않는다.
 *   - 스크린샷 주소에는 토큰을 넣지 않는다: 토큰 머리줄로 받아 폰 임시 파일에 저장해 보여 준다.
 *   - 보내기·중지·켜기/끄기는 모두 회사 서버 기록장(logEvent, kind 'pc')에도 남긴다. 입력한 글은 길이만 적는다
 *     (글 자체는 서버가 기록하고, 비밀번호 칸이라 막힌 글은 서버가 지운다).
 *
 * 2026-12-14 듀얼 모니터·실시간 보기: 명령에 monitor(1, 2…, 0 = 전체)를 붙이고, PC 도우미가 사진마다 note 에
 * "[모니터 2/2: 1920x1080, 2560x1440]"을 붙여 알려 준다(모니터가 하나면 안 붙음). 실시간 보기는 screen 에 live: true
 * (작은 사진)를 2.5초마다 한 건씩(앞 요청이 끝나야 다음). 좌표 명령에는 본 사진 크기 w·h 도 붙인다.
 * 옛 서버는 이 값들을 지우고, 옛 도우미는 monitor·live 를 모른다 → 둘 다 주 모니터 그대로(앱은 모니터 버튼을 안 보이거나 알림).
 *
 * 순수 함수와 요청 모양은 tests/pcRemote.test.ts.
 */
import * as FS from 'expo-file-system/legacy';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Platform } from 'react-native';

import { companyCall, companyFetchBase64, companyFileUrl } from './company';
import { logEvent } from './serverLog';

export const PC_FILE = 'dorothy_pc.php';

export type PcKind = 'screen' | 'click' | 'move' | 'drag' | 'scroll' | 'type' | 'key' | 'open';
export const PC_INPUT_KINDS: PcKind[] = ['click', 'move', 'drag', 'scroll', 'type', 'key', 'open'];
export type PcRequester = 'owner' | 'dorothy';
type Obj = Record<string, unknown>;

/** 결과 상태. 'timeout' 은 앱이 붙이는 것(서버 상태 아님): 기다리는 동안 PC가 끝내지 못함. */
export type PcStatus = 'queued' | 'taken' | 'done' | 'failed' | 'blocked' | 'expired' | 'stopped' | 'timeout';
export const PC_FINAL: ReadonlySet<string> = new Set(['done', 'failed', 'blocked', 'expired', 'stopped']);

/** PC 도우미가 사진과 함께 알려 준 모니터: current 0 = 전체, 1 = 주 모니터. */
export type PcMonitors = { current: number; count: number; sizes: { w: number; h: number }[] };

export type PcResult = {
  id: number;
  status: PcStatus;
  /** 모니터 표시를 뺀 메모. */
  note: string;
  /** 사진의 모니터(옛 도우미·모니터 하나면 null). */
  monitors: PcMonitors | null;
  windowTitle: string;
  /** 서버가 준 상대 주소(?action=screen&file=…) 또는 null. */
  screenUrl: string | null;
  w: number;
  h: number;
  doneAt: string | null;
};

export type PcRecent = {
  id: number;
  kind: string;
  args: string;
  status: string;
  note: string;
  windowTitle: string;
  requestedBy: string;
  createdAt: string;
};

export type PcState = {
  enabled: boolean;
  stopped: boolean;
  agent: { lastSeenSec: number | null; info: string };
  recent: PcRecent[];
};

/** 폰에 받아 둔 스크린샷. w·h = 서버 스크린샷 픽셀 크기(좌표는 이 크기 기준). monitor = 그 사진의 모니터(모르면 없음). */
export type PcShot = { id: number; uri: string; w: number; h: number; windowTitle: string; monitor?: number; monitors?: PcMonitors | null };

/** 도로시가 보여 준 스크린샷: 모델에게 준 그림 크기(mw·mh)가 원래(w·h)보다 작을 수 있다. */
export type PcModelShot = PcShot & { mw: number; mh: number };

/** 대화의 확인 카드에 실리는 것(PendingAction 의 한 종류). text = 도로시가 쓴 한 줄 설명. */
export type PcAction = { id: string; kind: 'pcAction'; cmd: PcKind; args: Obj; text: string; shot: PcShot | null };

/* ───────────── 순수 함수 ───────────── */

const s = (v: unknown): string => (v == null ? '' : String(v));
const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

export const TYPE_MAX = 2000;

const KEY_LABEL: Record<string, string> = {
  enter: 'Enter', tab: 'Tab', esc: 'Esc', escape: 'Esc', backspace: 'Backspace', delete: 'Delete', win: 'Win',
  ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', up: '↑', down: '↓', left: '←', right: '→', space: 'Space',
};

/** 'Ctrl + C' · 'ctrl+c' → 'ctrl+c'(소문자, '+' 로 잇기). 빈 글이면 ''. */
export function normalizeKeys(keys: unknown): string {
  return s(keys)
    .toLowerCase()
    .split('+')
    .map((k) => k.trim())
    .filter(Boolean)
    .join('+');
}

/** 'ctrl+c' → 'Ctrl+C'(화면에 보일 글). */
export function keysLabel(keys: string): string {
  return normalizeKeys(keys)
    .split('+')
    .map((k) => KEY_LABEL[k] ?? (k.length === 1 ? k.toUpperCase() : /^f\d+$/.test(k) ? k.toUpperCase() : k))
    .join('+');
}

/**
 * 명령 하나를 서버 약속에 맞게 고친다(좌표는 정수, 단추·더블클릭 기본값, 키는 소문자, 글은 2000자까지).
 * 빠진 값이 있으면 { error } — 그런 명령은 보내지 않는다.
 */
export const MONITOR_MAX = 16;

/** 모니터 번호(0 = 전체, 1 = 주 모니터 … 16). 정수가 아니거나 범위 밖이면 null. */
export function monitorArg(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= MONITOR_MAX ? n : null;
}

export function normalizeCmd(kind: string, raw: Obj): { kind: PcKind; args: Obj } | { error: string } {
  const xy = (kx: string, ky: string): { x: number; y: number } | null => {
    const x = num(raw[kx]);
    const y = num(raw[ky]);
    return x == null || y == null || x < 0 || y < 0 ? null : { x: Math.round(x), y: Math.round(y) };
  };
  // 화면·좌표 명령에 덧붙는 값: 모니터(이상하면 뺌), 좌표 기준 사진 크기 w·h(둘 다 양수일 때만).
  const mon = monitorArg(raw.monitor);
  const at: Obj = mon == null ? {} : { monitor: mon };
  const w = num(raw.w);
  const h = num(raw.h);
  const size: Obj = w != null && h != null && w >= 1 && h >= 1 ? { w: Math.round(w), h: Math.round(h) } : {};
  switch (kind) {
    case 'screen':
      return { kind, args: { ...at, ...(raw.live === true ? { live: true } : {}) } };
    case 'click': {
      const p = xy('x', 'y');
      if (!p) return { error: '어디를 누를지(x, y)가 없어요.' };
      const b = s(raw.button).toLowerCase();
      return { kind, args: { ...p, button: b === 'right' || b === 'middle' ? b : 'left', double: raw.double === true, ...at, ...size } };
    }
    case 'move': {
      const p = xy('x', 'y');
      return p ? { kind, args: { ...p, ...at, ...size } } : { error: '마우스를 어디로 옮길지(x, y)가 없어요.' };
    }
    case 'drag': {
      const a = xy('x', 'y');
      const b = xy('x2', 'y2');
      return a && b ? { kind, args: { ...a, x2: b.x, y2: b.y, ...at, ...size } } : { error: '어디서 어디로 끌지(x, y, x2, y2)가 없어요.' };
    }
    case 'scroll': {
      const p = xy('x', 'y');
      const dy = num(raw.dy);
      if (!p || dy == null || dy === 0) return { error: '어디서 얼마나 굴릴지(x, y, dy)가 없어요.' };
      return { kind, args: { ...p, dy: Math.max(-30, Math.min(30, Math.round(dy))), ...at, ...size } };
    }
    case 'type': {
      const text = s(raw.text);
      if (!text) return { error: '입력할 글이 비었어요.' };
      if (text.length > TYPE_MAX) return { error: `글이 너무 길어요(${TYPE_MAX}자까지).` };
      return { kind, args: { text } };
    }
    case 'key': {
      const keys = normalizeKeys(raw.keys);
      return keys ? { kind, args: { keys } } : { error: '누를 키가 없어요.' };
    }
    case 'open': {
      const target = s(raw.target).trim();
      return target ? { kind, args: { target: target.slice(0, 500) } } : { error: '무엇을 열지(프로그램·주소·파일) 없어요.' };
    }
    default:
      return { error: `모르는 동작이에요: ${kind}` };
  }
}

/** 명령 한 줄 설명(카드·상태·기록). 글 입력은 앞 30자만. */
export function describeCmd(kind: string, args: Obj): string {
  const at = num(args.x) != null && num(args.y) != null ? ` (${args.x}, ${args.y})` : '';
  switch (kind) {
    case 'screen': {
      const m = monitorArg(args.monitor);
      return `${args.live === true ? '실시간 화면' : '화면 보기'}${m == null ? '' : ` (${monitorLabel(m)})`}`;
    }
    case 'click': {
      const b = args.button === 'right' ? '오른쪽 클릭' : args.button === 'middle' ? '가운데 클릭' : args.double === true ? '더블클릭' : '클릭';
      return `${b}${at}`;
    }
    case 'move':
      return `마우스 옮기기${at}`;
    case 'drag':
      return `끌기${at} → (${args.x2}, ${args.y2})`;
    case 'scroll': {
      const dy = num(args.dy) ?? 0;
      return `${dy > 0 ? '위로' : '아래로'} ${Math.abs(dy)}칸 굴리기${at}`;
    }
    case 'type': {
      const t = s(args.text).replace(/\s+/g, ' ');
      return `글 입력: "${t.length > 30 ? `${t.slice(0, 30)}…` : t}"`;
    }
    case 'key':
      return `키 누르기: ${keysLabel(s(args.keys))}`;
    case 'open':
      return `열기: ${s(args.target)}`;
    default:
      return kind;
  }
}

/** 모니터 버튼 글: 0 → '전체', 2 → '모니터 2'. */
export function monitorLabel(n: number): string {
  return n === 0 ? '전체' : `모니터 ${n}`;
}

const MONITOR_TAG = /\s*\[모니터 (전체|\d+)\/(\d+)(?::\s*([^\]]*))?\]\s*/;

/**
 * PC 도우미 메모에서 모니터 표시 "[모니터 2/2: 1920x1080, 2560x1440]"를 꺼낸다.
 * 반환 note = 표시를 뺀 나머지(사장님께 보일 글), monitors = 없으면 null(옛 도우미·모니터 하나).
 */
export function parseMonitorTag(raw: string): { note: string; monitors: PcMonitors | null } {
  const m = MONITOR_TAG.exec(raw || '');
  if (!m) return { note: raw || '', monitors: null };
  const count = Number(m[2]);
  const current = m[1] === '전체' ? 0 : Number(m[1]);
  const sizes = (m[3] || '')
    .split(',')
    .map((x) => /^\s*(\d+)x(\d+)\s*$/.exec(x))
    .filter((x): x is RegExpExecArray => !!x)
    .map((x) => ({ w: Number(x[1]), h: Number(x[2]) }));
  const note = `${raw.slice(0, m.index)} ${raw.slice(m.index + m[0].length)}`.trim();
  if (!(count >= 1 && count <= MONITOR_MAX && current >= 0 && current <= count)) return { note, monitors: null };
  return { note, monitors: { current, count, sizes } };
}

/** 모니터 버튼 목록: 모니터가 둘 이상이면 [1, 2, …, 0(전체)], 아니면 빈 목록(버튼 안 보임). */
export function monitorChoices(m: PcMonitors | null | undefined): number[] {
  if (!m || m.count < 2) return [];
  return [...Array.from({ length: m.count }, (_, i) => i + 1), 0];
}

/* ───────────── 실시간 보기 ───────────── */

/** 실시간 보기: 2.5초마다 한 장, 5분 뒤 저절로 꺼짐(사진이 서버에 쌓이지 않게). */
export const LIVE_INTERVAL_MS = 2500;
export const LIVE_MAX_MS = 5 * 60_000;

/**
 * 실시간 보기 한 박자에 할 일. 'stop' = 끄기(원격 조작 꺼짐·중지·5분 지남), 'skip' = 이번 박자는 건너뜀
 * (앞 요청이 아직 안 끝남·다른 명령 실행 중·화면 밖·크게 보기 중), 'fetch' = 한 장 요청.
 */
export function liveStep(st: {
  live: boolean;
  focused: boolean;
  on: boolean;
  busy: boolean;
  inFlight: boolean;
  paused?: boolean;
  startedAt: number;
  now: number;
}): 'fetch' | 'skip' | 'stop' {
  if (!st.live) return 'skip';
  if (!st.on) return 'stop';
  if (st.now - st.startedAt >= LIVE_MAX_MS) return 'stop';
  if (!st.focused || st.busy || st.inFlight || st.paused) return 'skip';
  return 'fetch';
}

/** 새로 받은 사진으로 바꿔도 되는지: 더 나중 명령(번호가 큰 것)의 사진만. 늦게 도착한 옛 사진은 버린다. */
export function isNewerShot(cur: { id: number } | null, next: { id: number }): boolean {
  return !cur || next.id > cur.id;
}

/** 기록장에 남길 args: 입력한 글은 길이만(글 자체는 서버 기록에). */
export function logArgs(kind: string, args: Obj): Obj {
  return kind === 'type' ? { chars: s(args.text).length } : args;
}

/** 결과 → 사장님께 보일 짧은 상태 글. */
export function statusText(r: Pick<PcResult, 'status' | 'note'>): string {
  const note = r.note ? `: ${r.note}` : '';
  switch (r.status) {
    case 'queued':
      return 'PC에 보내는 중…';
    case 'taken':
      return '실행 중…';
    case 'done':
      return '완료';
    case 'blocked':
      return `막힘${note || ': 막아 둔 화면이에요'}`;
    case 'failed':
      return `실패${note}`;
    case 'expired':
      return 'PC가 2분 안에 못 가져가서 취소됐어요(실행 안 함)';
    case 'stopped':
      return '중지됨(실행 안 함)';
    case 'timeout':
      return 'PC가 아직 답이 없어요. PC 도우미가 켜져 있는지 확인해 주세요.';
    default:
      return r.status;
  }
}

/** 서버 result 응답 → PcResult. */
export function parseResult(id: number, r: Obj): PcResult {
  const t = parseMonitorTag(s(r.note));
  return {
    id,
    status: (s(r.status) || 'queued') as PcStatus,
    note: t.note,
    monitors: t.monitors,
    windowTitle: s(r.window_title),
    screenUrl: typeof r.screen_url === 'string' && r.screen_url ? r.screen_url : null,
    w: num(r.w) ?? 0,
    h: num(r.h) ?? 0,
    doneAt: r.done_at ? s(r.done_at) : null,
  };
}

/** 서버 state 응답 → PcState. recent 의 args 는 글(요약)이든 객체든 한 줄 글로. */
export function parseState(r: Obj): PcState {
  const agent = (r.agent && typeof r.agent === 'object' ? r.agent : {}) as Obj;
  const recent = Array.isArray(r.recent) ? (r.recent as Obj[]) : [];
  return {
    enabled: r.enabled === true || r.enabled === 1 || r.enabled === '1',
    stopped: r.stopped === true || r.stopped === 1 || r.stopped === '1',
    agent: { lastSeenSec: num(agent.last_seen_sec), info: s(agent.info) },
    recent: recent.map((x) => ({
      id: num(x.id) ?? 0,
      kind: s(x.kind),
      args: typeof x.args === 'string' ? x.args : x.args && typeof x.args === 'object' ? describeCmd(s(x.kind), x.args as Obj) : '',
      status: s(x.status),
      note: parseMonitorTag(s(x.note)).note,
      windowTitle: s(x.window_title),
      requestedBy: s(x.requested_by),
      createdAt: s(x.created_at),
    })),
  };
}

/** 서버의 screen_url(?action=screen&file=NAME, 또는 전체 주소) → 파일 이름(basename). 없으면 null. */
export function screenFileOf(screenUrl: string | null | undefined): string | null {
  if (!screenUrl) return null;
  const m = /[?&]file=([^&#]+)/.exec(screenUrl);
  if (!m) return null;
  let f = m[1];
  try {
    f = decodeURIComponent(f);
  } catch {
    // 그대로
  }
  f = f.split(/[\\/]/).pop() ?? '';
  return /^[A-Za-z0-9._-]+$/.test(f) ? f : null;
}

/** 스크린샷 전체 주소(토큰 없음 — 받을 때는 토큰 머리줄이 필요하다). */
export function pcScreenUri(r: Pick<PcResult, 'screenUrl'>): string | null {
  const f = screenFileOf(r.screenUrl);
  return f ? companyFileUrl(PC_FILE, { action: 'screen', file: f }) : null;
}

/**
 * 화면에 보인 스크린샷 위를 누른 자리 → 스크린샷 픽셀 좌표.
 * box = 그림을 담은 칸 크기, 그림은 비율을 지키며 칸 안에 맞춰(contain) 가운데 놓였다고 본다.
 * 그림 밖(위아래·양옆 빈 곳)을 누르면 null.
 */
export function mapTap(
  tap: { x: number; y: number },
  box: { w: number; h: number },
  shot: { w: number; h: number },
): { x: number; y: number } | null {
  if (!(box.w > 0 && box.h > 0 && shot.w > 0 && shot.h > 0)) return null;
  const k = Math.min(box.w / shot.w, box.h / shot.h);
  const dw = shot.w * k;
  const dh = shot.h * k;
  const ox = (box.w - dw) / 2;
  const oy = (box.h - dh) / 2;
  const lx = tap.x - ox;
  const ly = tap.y - oy;
  if (lx < 0 || ly < 0 || lx > dw || ly > dh) return null;
  return { x: Math.min(shot.w - 1, Math.max(0, Math.round(lx / k))), y: Math.min(shot.h - 1, Math.max(0, Math.round(ly / k))) };
}

/** mapTap 의 반대: 스크린샷 좌표 → 화면 칸 안 자리(표시용 점). */
export function shotToBox(p: { x: number; y: number }, box: { w: number; h: number }, shot: { w: number; h: number }): { x: number; y: number } | null {
  if (!(box.w > 0 && box.h > 0 && shot.w > 0 && shot.h > 0)) return null;
  const k = Math.min(box.w / shot.w, box.h / shot.h);
  return { x: (box.w - shot.w * k) / 2 + p.x * k, y: (box.h - shot.h * k) / 2 + p.y * k };
}

/** Claude 가 그림을 줄이지 않는 크기(긴 변 1568, 약 115만 픽셀 이하)로 맞춘 모델용 크기. */
export const MODEL_LONG = 1568;
export const MODEL_PIXELS = 1_150_000;
export function modelSize(w: number, h: number): { w: number; h: number } {
  if (!(w > 0 && h > 0)) return { w, h };
  const k = Math.min(1, MODEL_LONG / Math.max(w, h), Math.sqrt(MODEL_PIXELS / (w * h)));
  return k >= 1 ? { w, h } : { w: Math.max(1, Math.floor(w * k)), h: Math.max(1, Math.floor(h * k)) };
}

/** 모델이 본 그림의 좌표 → 서버 스크린샷 좌표. */
export function modelToShot(p: { x: number; y: number }, shot: { w: number; h: number; mw: number; mh: number }): { x: number; y: number } {
  const kx = shot.mw > 0 ? shot.w / shot.mw : 1;
  const ky = shot.mh > 0 ? shot.h / shot.mh : 1;
  return { x: Math.min(shot.w - 1, Math.max(0, Math.round(p.x * kx))), y: Math.min(shot.h - 1, Math.max(0, Math.round(p.y * ky))) };
}

/**
 * 도로시의 pc_action 입력 → 확인 카드(PcAction). 서버에는 아무것도 보내지 않는다(보내기는 카드의 [실행]에서만).
 * 좌표가 있는 동작은 도로시가 본 스크린샷(lastShot)이 있어야 하고, 그 그림 기준 좌표를 서버 스크린샷 좌표로 바꾼다.
 */
export function proposePcAction(input: Obj, lastShot: PcModelShot | null, id: string): { action: PcAction } | { error: string } {
  const kind = s(input.kind);
  if (kind === 'screen') return { error: '화면 보기는 pc_screen 으로 하세요(카드 필요 없음).' };
  if (!PC_INPUT_KINDS.includes(kind as PcKind)) return { error: `모르는 동작이에요: ${kind}` };
  const text = s(input.description).replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!text) return { error: '한 줄 설명(description)이 비었어요. 무엇을 하려는지 적어 주세요.' };
  const raw: Obj = { ...input };
  const needsXy = kind === 'click' || kind === 'move' || kind === 'drag' || kind === 'scroll';
  if (needsXy) {
    if (!lastShot) return { error: '아직 PC 화면을 안 봤어요. 먼저 pc_screen 으로 화면을 보고 좌표를 정하세요. (카드 안 띄움)' };
    const x = num(input.x);
    const y = num(input.y);
    if (x == null || y == null) return { error: '어디를 누를지(x, y)가 없어요. (카드 안 띄움)' };
    if (x < 0 || y < 0 || x > lastShot.mw || y > lastShot.mh) return { error: `좌표가 화면 밖이에요(가로 0~${lastShot.mw}, 세로 0~${lastShot.mh}). (카드 안 띄움)` };
    Object.assign(raw, modelToShot({ x, y }, lastShot));
    if (kind === 'drag') {
      const x2 = num(input.x2);
      const y2 = num(input.y2);
      if (x2 == null || y2 == null) return { error: '어디로 끌지(x2, y2)가 없어요. (카드 안 띄움)' };
      const q = modelToShot({ x: x2, y: y2 }, lastShot);
      raw.x2 = q.x;
      raw.y2 = q.y;
    }
  }
  const n = normalizeCmd(kind, raw);
  if ('error' in n) return { error: `${n.error} (카드 안 띄움)` };
  const shot = lastShot ? { id: lastShot.id, uri: lastShot.uri, w: lastShot.w, h: lastShot.h, windowTitle: lastShot.windowTitle } : null;
  return { action: { id, kind: 'pcAction', cmd: n.kind, args: n.args, text, shot } };
}

/** 같은 버튼을 두 번 눌러도 한 번만 들어가게 하는 번호(서버 client_id, 64자 안). */
export function newClientId(prefix = 'app'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
}

/* ───────────── 서버 ───────────── */

/** 서버가 거절했을 때 사장님께 보일 글. */
export function refusalText(r: { error?: unknown; message?: unknown }, fallback: string): string {
  const msg = s(r.message).trim();
  if (msg) return msg;
  const e = s(r.error);
  if (e === 'DISABLED') return 'PC 원격 조작이 꺼져 있어요. PC 원격 조작 화면에서 켜 주세요.';
  if (e === 'STOPPED') return 'PC 원격 조작이 중지돼 있어요. 다시 켜야 움직일 수 있어요.';
  return fallback;
}

/**
 * 명령 한 건을 서버 줄에 넣고 번호를 돌려준다. 꺼짐·중지·잘못된 명령이면 한국어 이유로 throw(넣지 않음).
 * requestedBy: 'owner' = 사장님이 PC 화면에서 직접 누름, 'dorothy' = 도로시 카드에서 사장님이 [실행]을 누름.
 */
export async function pcSend(kind: PcKind, args: Obj, opts: { requestedBy: PcRequester; clientId?: string }): Promise<number> {
  const n = normalizeCmd(kind, args);
  if ('error' in n) throw new Error(n.error);
  const clientId = (opts.clientId || newClientId(opts.requestedBy)).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
  const meta = { cmd: n.kind, args: logArgs(n.kind, n.args), requested_by: opts.requestedBy, client_id: clientId };
  let r: { ok?: boolean; id?: number; error?: string; message?: string };
  try {
    r = await companyCall<{ id?: number }>(PC_FILE, {
      params: { action: 'cmd' },
      body: { action: 'cmd', kind: n.kind, args: n.args, client_id: clientId, requested_by: opts.requestedBy },
      timeoutMs: 15000,
    });
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    logEvent('pc', 'warn', `PC 명령 못 넣음(${describeCmd(n.kind, n.args)}): ${why}`, meta);
    throw e;
  }
  const id = num(r.id);
  if (!r.ok || id == null) {
    const why = refusalText(r, 'PC에 명령을 넣지 못했어요.');
    logEvent('pc', 'warn', `PC 명령 거절(${describeCmd(n.kind, n.args)}): ${why}`, meta);
    throw new Error(why);
  }
  logEvent('pc', 'info', `PC 명령 넣음 #${id}: ${describeCmd(n.kind, n.args)}${opts.requestedBy === 'dorothy' ? ' (도로시 제안, 사장님 실행)' : ''}`, { ...meta, id });
  return id;
}

/** 결과 한 번 읽기. */
export async function pcResult(id: number): Promise<PcResult> {
  const r = await companyCall(PC_FILE, { params: { action: 'result', id: String(id) }, timeoutMs: 10000 });
  if (!r.ok) throw new Error(refusalText(r, 'PC 실행 결과를 못 읽었어요.'));
  return parseResult(id, r);
}

const sleep = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));

/**
 * 끝날 때까지(완료·실패·막힘·취소·중지) 1초마다 결과를 본다. timeoutMs 가 지나면 status 'timeout'.
 * 중간 연결 오류는 넘기고 계속 본다(마지막 오류는 timeout 의 note 로).
 */
export async function pcWait(
  id: number,
  opts: { timeoutMs?: number; intervalMs?: number; onStatus?: (r: PcResult) => void; signal?: { aborted: boolean }; now?: () => number } = {},
): Promise<PcResult> {
  const timeoutMs = opts.timeoutMs ?? 25000;
  const interval = opts.intervalMs ?? 1000;
  const now = opts.now ?? Date.now;
  const end = now() + timeoutMs;
  let last: PcResult = { id, status: 'queued', note: '', monitors: null, windowTitle: '', screenUrl: null, w: 0, h: 0, doneAt: null };
  let lastErr = '';
  while (true) {
    if (opts.signal?.aborted) return { ...last, status: 'timeout', note: '기다리기를 멈췄어요.' };
    try {
      last = await pcResult(id);
      lastErr = '';
      opts.onStatus?.(last);
      if (PC_FINAL.has(last.status)) return last;
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
    if (now() + interval > end) return { ...last, status: 'timeout', note: lastErr };
    await sleep(interval);
  }
}

/** 켜짐·중지·도우미 마지막 확인·최근 명령 30건. */
export async function pcState(): Promise<PcState> {
  const r = await companyCall(PC_FILE, { params: { action: 'state' }, timeoutMs: 15000 });
  if (!r.ok) throw new Error(refusalText(r, 'PC 원격 조작 상태를 못 읽었어요.'));
  return parseState(r);
}

/** 켜기·끄기(켜면 중지도 풀림). */
export async function pcEnable(on: boolean): Promise<void> {
  const r = await companyCall(PC_FILE, { params: { action: 'enable' }, body: { action: 'enable', on }, timeoutMs: 15000 });
  if (!r.ok) {
    const why = refusalText(r, on ? 'PC 원격 조작을 켜지 못했어요.' : 'PC 원격 조작을 끄지 못했어요.');
    logEvent('pc', 'warn', `PC 원격 조작 ${on ? '켜기' : '끄기'} 실패: ${why}`, { on });
    throw new Error(why);
  }
  logEvent('pc', 'info', `PC 원격 조작 ${on ? '켬' : '끔'}`, { on });
}

/** 지금 바로 모두 멈춤(서버가 꺼짐으로 바꾸고 줄에 있는 명령을 모두 '중지됨'으로). */
export async function pcStop(by: PcRequester = 'owner'): Promise<void> {
  try {
    const r = await companyCall(PC_FILE, { params: { action: 'stop' }, body: { action: 'stop', requested_by: by }, timeoutMs: 15000 });
    if (!r.ok) throw new Error(refusalText(r, 'PC 원격 조작을 중지하지 못했어요.'));
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    logEvent('pc', 'error', `PC 원격 조작 중지 실패: ${why}`, { by });
    throw new Error(`${why} 사무실 PC에서 직접 꺼 주세요.`);
  }
  logEvent('pc', 'warn', `PC 원격 조작 중지(${by === 'dorothy' ? '도로시' : '사장님'})`, { by });
}

/* ───────────── 스크린샷 받기 ───────────── */

/** 결과의 스크린샷을 토큰 머리줄로 받아 base64 로. 스크린샷이 없으면 null. */
export async function pcScreenBase64(r: Pick<PcResult, 'screenUrl'>): Promise<{ base64: string; mime: string } | null> {
  const f = screenFileOf(r.screenUrl);
  if (!f) return null;
  return companyFetchBase64(PC_FILE, { action: 'screen', file: f }, 20000);
}

/** base64 → 폰 임시 파일 주소(file://…). 웹은 파일이 없어 data: 주소. */
async function saveShot(id: number, base64: string, mime: string): Promise<string> {
  if (Platform.OS === 'web') return `data:${mime};base64,${base64}`;
  const dir = `${FS.cacheDirectory ?? ''}dorothy-pc/`;
  await FS.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
  const uri = `${dir}pc_${id}_${Date.now().toString(36)}.jpg`;
  await FS.writeAsStringAsync(uri, base64, { encoding: FS.EncodingType.Base64 });
  return uri;
}

/** 받은 사진에서 화면에 둘 것만(base64 는 빼고). */
export function shotOf(g: PcShot): PcShot {
  return { id: g.id, uri: g.uri, w: g.w, h: g.h, windowTitle: g.windowTitle, ...(g.monitor == null ? {} : { monitor: g.monitor, monitors: g.monitors ?? null }) };
}

/** 다 본 실시간 사진 파일 지우기(폰 임시 폴더 dorothy-pc 안의 것만, 실패는 무시). */
export async function pcDropShotFile(uri: string | null | undefined): Promise<void> {
  if (!uri || Platform.OS === 'web' || !uri.includes('/dorothy-pc/pc_')) return;
  await FS.deleteAsync(uri, { idempotent: true }).catch(() => {});
}

/** 결과의 스크린샷을 받아 폰에 저장한 것(PcShot). 스크린샷이 없으면 null. */
export async function pcDownloadShot(r: PcResult): Promise<(PcShot & { base64: string; mime: string }) | null> {
  const got = await pcScreenBase64(r);
  if (!got) return null;
  const uri = await saveShot(r.id, got.base64, got.mime);
  return {
    id: r.id,
    uri,
    w: r.w,
    h: r.h,
    windowTitle: r.windowTitle,
    ...(r.monitors ? { monitor: r.monitors.current, monitors: r.monitors } : {}),
    base64: got.base64,
    mime: got.mime,
  };
}

/** 모델에 줄 그림: Claude 가 다시 줄이지 않는 크기로(좌표가 어긋나지 않게). 줄이지 못하면 원래 그림. */
export async function modelImage(shot: { uri: string; w: number; h: number; base64: string }): Promise<{ base64: string; mw: number; mh: number }> {
  const m = modelSize(shot.w, shot.h);
  if (m.w === shot.w && m.h === shot.h) return { base64: shot.base64, mw: shot.w, mh: shot.h };
  try {
    const ref = await ImageManipulator.manipulate(shot.uri).resize({ width: m.w, height: m.h }).renderAsync();
    const out = await ref.saveAsync({ base64: true, compress: 0.75, format: SaveFormat.JPEG });
    if (out.base64 && out.width > 0 && out.height > 0) return { base64: out.base64, mw: out.width, mh: out.height };
  } catch {
    // 아래 원래 그림
  }
  return { base64: shot.base64, mw: shot.w, mh: shot.h };
}

/** 도로시가 마지막으로 본 스크린샷(pc_action 좌표의 기준). 앱을 다시 열면 없어진다. */
let lastModelShot: PcModelShot | null = null;
export const getLastModelShot = (): PcModelShot | null => lastModelShot;
export const setLastModelShot = (v: PcModelShot | null) => {
  lastModelShot = v;
};

/**
 * 카드의 [실행]을 사장님이 누른 뒤에만 부른다: 서버 줄에 넣고(requested_by 'dorothy', client_id = 카드 id라 두 번 눌러도 한 번)
 * 끝날 때까지 기다린 뒤 새 스크린샷을 받는다.
 */
export async function runApprovedPcAction(
  a: PcAction,
  onStatus?: (r: PcResult) => void,
): Promise<{ result: PcResult; shot: PcShot | null }> {
  const id = await pcSend(a.cmd, a.args, { requestedBy: 'dorothy', clientId: `card-${a.id}` });
  const result = await pcWait(id, { onStatus });
  const shot = await pcDownloadShot(result).catch(() => null);
  return { result, shot: shot ? { id: shot.id, uri: shot.uri, w: shot.w, h: shot.h, windowTitle: shot.windowTitle } : null };
}
