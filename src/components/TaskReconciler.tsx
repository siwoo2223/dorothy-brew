import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import * as company from '../lib/company';
import { manilaToday } from '../lib/schedulePlan';
import { useStore } from '../lib/store';
import { codesToLookup, decideCompletions, departureFromLookup } from '../lib/taskReconcile';

const GAP_MS = 30 * 60_000; // 앱을 자주 오가도 서버에 30분에 한 번만 묻는다.
let lastRun = 0;

/**
 * 이미 출항한 항차의 할 일을 조용히 끝낸다(예: 'DRY 34차 확인', 기억에 적힌 별명 '바다마트 2차').
 * 회사 서버 항차 조회로 출항일이 어제 이전인 것만, 출항 전 일이었던 할 일만 끝내고 메모에 '출항 확인됨'을 남긴다.
 * 앱을 열 때와 앞으로 가져올 때 돈다. 회사 서버가 연결 안 됐으면 아무것도 안 한다.
 */
export function TaskReconciler() {
  const { loaded, getState, actions } = useStore();
  const running = useRef(false);

  useEffect(() => {
    if (!loaded) return;

    const run = async () => {
      if (running.current || Date.now() - lastRun < GAP_MS) return;
      running.current = true;
      lastRun = Date.now();
      try {
        if (!company.companyConfigured()) return;
        const st = getState();
        const open = (st.tasks ?? []).filter((t) => !t.done);
        const codes = codesToLookup(open, st.memories ?? []);
        if (!codes.length) return;
        const departures = new Map<string, string>();
        await Promise.all(
          codes.map(async (code) => {
            try {
              const d = departureFromLookup(JSON.parse(await company.fetchCompanyLookup('voyage', code)));
              if (d) departures.set(code, d);
            } catch {
              // 이 항차는 모름 → 그 할 일은 건드리지 않는다
            }
          }),
        );
        if (!departures.size) return;
        const latest = getState(); // 서버를 기다리는 사이 바뀌었을 수 있다
        const done = decideCompletions((latest.tasks ?? []).filter((t) => !t.done), latest.memories ?? [], departures, manilaToday());
        for (const c of done) {
          const task = getState().tasks.find((t) => t.id === c.taskId);
          if (!task || task.done) continue;
          const note = `출항 확인됨 (${c.codes.join('·')} ${c.departure.slice(5).replace('-', '/')} 출항)`;
          await actions.updateTask(task.id, { notes: task.notes ? `${task.notes} · ${note}` : note });
          await actions.setTaskDone(task.id, true);
        }
      } catch {
        // 정리는 덤: 실패해도 앱은 그대로
      } finally {
        running.current = false;
      }
    };

    run();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') run();
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  return null;
}
