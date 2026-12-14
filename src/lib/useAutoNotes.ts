// 단계적 위임: 결재함·대화의 초안 카드에 '맡긴 일 — 몇 시 이후 도로시가 보내요' 한 줄을 붙이는 훅.
// 맡긴 일이 하나도 없으면 늘 null(아무것도 안 붙음).
import { useEffect, useMemo, useState } from 'react';

import { autoNote, autoVerdict, GATE_DAYS, type Delegation } from './delegation';
import { readDelegation } from './delegationTask';
import { rulesFrom } from './rules';
import { trustStats, type TrustEntry } from './trust';
import { unsureMarks } from './sendUnsure';
import { readTrustLog } from './trustLog';
import type { ChatDraft, ChatTurn, Memory } from './types';

type Loaded = { modes: Delegation; log: TrustEntry[]; now: number; unsure: string[] };
export type AutoNoteFn = (turn: Pick<ChatTurn, 'id' | 'createdAt'>, d: ChatDraft) => string | null;

/** refresh가 바뀔 때(대화가 늘거나 화면을 다시 볼 때) 설정·기록을 다시 읽는다. */
export function useAutoNotes(memories: readonly Memory[], refresh: unknown): AutoNoteFn {
  const [data, setData] = useState<Loaded | null>(null);
  useEffect(() => {
    let alive = true;
    Promise.all([readDelegation(), readTrustLog(), unsureMarks.ids()])
      .then(([modes, log, unsure]) => {
        if (alive) setData({ modes, log, now: Date.now(), unsure });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [refresh]);
  const ctx = useMemo(
    () =>
      data && Object.values(data.modes).includes('auto')
        ? {
            modes: data.modes,
            stats: trustStats(data.log, data.now, GATE_DAYS),
            rules: rulesFrom(memories),
            now: data.now,
            decided: new Set(data.log.map((e) => e.key)),
            unsure: new Set(data.unsure),
          }
        : null,
    [data, memories],
  );
  return (turn, d) => (ctx ? autoNote(autoVerdict(turn, d, ctx), ctx.now) : null);
}
