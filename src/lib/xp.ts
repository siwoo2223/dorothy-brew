/**
 * 업무 경험치(XP)와 레벨. 따로 모으는 데이터 없이 이미 있는 기록에서 센다(순수 함수 — 테스트·위젯이 같이 쓴다).
 * - 끝낸 할 일 +10, 처리한 회신·받을 것 +15, 만든 견적서·인보이스 +20(보고서 등 다른 문서 +10).
 * - '오늘'은 끝낸(고친) 시각 updatedAt, 문서는 만든 시각으로 센다. 예전 항목에 updatedAt이 없으면 만든 시각.
 * 지운 할 일은 빠진다(기록이 없으니까) — 레벨이 조금 내려갈 수 있다.
 */
export type XpInput = {
  tasks: { done: boolean; createdAt: string; updatedAt?: string }[];
  followups: { done: boolean; createdAt: string; updatedAt?: string }[];
  documents: { kind: string; createdAt: string }[];
};

export type XpInfo = {
  /** 모은 경험치 합계. */
  xp: number;
  /** 오늘 얻은 경험치. */
  today: number;
  level: number;
  /** 이번 레벨에서 모은 양 / 다음 레벨까지 필요한 양. */
  into: number;
  need: number;
};

export const XP = { task: 10, followup: 15, quote: 20, doc: 10 } as const;

/** 레벨 L → L+1에 필요한 경험치. 처음엔 금방(할 일 5개), 갈수록 조금씩 더. */
export const needFor = (level: number) => 50 + 25 * (level - 1);

/** 합계 → 레벨과 그 레벨 안에서의 진행. 레벨은 1부터. */
export function levelFor(xp: number): { level: number; into: number; need: number } {
  let level = 1;
  let rest = Math.max(0, Math.floor(xp));
  while (rest >= needFor(level)) {
    rest -= needFor(level);
    level++;
  }
  return { level, into: rest, need: needFor(level) };
}

const ymd = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

export function xpFrom(input: Partial<XpInput>, now: number = Date.now()): XpInfo {
  const today = ymd(new Date(now));
  let xp = 0;
  let todayXp = 0;
  const add = (points: number, at: string | undefined) => {
    xp += points;
    const t = at ? Date.parse(at) : NaN;
    if (Number.isFinite(t) && ymd(new Date(t)) === today) todayXp += points;
  };
  for (const t of input.tasks ?? []) if (t?.done) add(XP.task, t.updatedAt ?? t.createdAt);
  for (const f of input.followups ?? []) if (f?.done) add(XP.followup, f.updatedAt ?? f.createdAt);
  for (const d of input.documents ?? []) if (d) add(d.kind === 'quote' || d.kind === 'invoice' ? XP.quote : XP.doc, d.createdAt);
  return { xp, today: todayXp, ...levelFor(xp) };
}

/** 위젯·한 줄 표시용: "Lv.3 ▰▰▰▱▱ 40/100 · 오늘 +25". */
export function xpLine(info: XpInfo, cells = 8): string {
  const filled = Math.min(cells, Math.round((info.into / info.need) * cells));
  return `Lv.${info.level} ${'▰'.repeat(filled)}${'▱'.repeat(cells - filled)} ${info.into}/${info.need}${info.today ? ` · 오늘 +${info.today}` : ''}`;
}
