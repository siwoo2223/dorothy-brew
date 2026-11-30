/**
 * A 화면(대화가 홈)에서 도로시가 먼저 대화에 올리는 말:
 *  1) 아침 인사 — 오늘 브리핑 시각(마닐라)이 지난 뒤 처음 앱을 열 때, 오늘 미리 만든 브리핑이 있으면 하루 한 번
 *     '좋은 아침이에요, 사장님. 오늘 처리할 건 N개예요.'(항목은 말 아래에 누르면 그 화면이 열리는 줄로).
 *     아침 정리 알림을 누르고 들어오면 그 말로 가고, 아직 없으면 지금 만들어 올린다(알림을 누른 것으로 충분).
 *  2) 할 일 후보 — 통화 요약·카톡에서 새로 찾은 할 일이 생기면 작은 말 하나(체크 줄 + [할 일 N개 추가]).
 * 아무것도 저절로 보내지 않는다. 올린 날·올린 후보는 폰에 적어 두어 두 번 올리지 않는다.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState as RNAppState } from 'react-native';

import { describeError } from '../../lib/assistant';
import { openTurn } from '../../lib/citeLink';
import { logError } from '../../lib/errorLog';
import { manilaDayKey } from '../../lib/manilaTime';
import { buildAndCache, todaysBrief } from '../../lib/morningBrief';
import { useStore, type Store } from '../../lib/store';
import { candidateIntro, morningDue, morningGreeting, pickMorningItems } from './logic';
import { setMorningBusy, subscribeMorningRequest, takeMorningRequest } from './state';

const MORNING_KEY = 'dorothy.aMorning'; // { day, turnId } — 오늘 올린 아침 인사
const ANNOUNCED_KEY = 'dorothy.aAnnouncedTodos'; // string[] — 대화에 올린 할 일 후보 id

type Ctx = Pick<Store, 'getState' | 'actions'>;

async function readJson<T>(key: string): Promise<T | null | 'error'> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return 'error';
  }
}

/** 대화의 그 말로 가서 잠깐 표시한다(대화 화면의 출처 링크 처리기). 그 말이 없으면 대화만 연다. */
export function jumpToTurn(id: string, ctx: Pick<Store, 'getState'>): void {
  const live = ctx.getState().chat;
  if (!live.some((t) => t.id === id)) {
    router.navigate('/chat');
    return;
  }
  openTurn(id, live, () => router.navigate('/chat'));
}

// 아침 인사는 한 번에 하나씩(앱 열기와 알림 누르기가 겹쳐도 두 번 올리지 않게).
let morningChain: Promise<void> = Promise.resolve();
/**
 * 이 앱 실행 동안 아침 인사를 올린 마닐라 날짜. 저장소(MORNING_KEY)에 적기가 실패해도(저장 공간 부족 등)
 * 5분마다·앱을 열 때마다 같은 인사가 또 올라오지 않게, 올리기 전에 먼저 적는다.
 */
let postedDay = '';
function runMorning(ctx: Ctx, explicit: boolean): void {
  morningChain = morningChain.then(() => morning(ctx, explicit)).catch((e) => logError('a.morning', e));
}

async function morning(ctx: Ctx, explicit: boolean): Promise<void> {
  const st = ctx.getState();
  const day = manilaDayKey();
  const rec = await readJson<{ day?: string; turnId?: string }>(MORNING_KEY);
  if (rec === 'error' && !explicit) return; // 적어 둔 걸 못 읽으면 저절로는 올리지 않는다(두 번 올리기 방지)
  const today = rec && rec !== 'error' && rec.day === day ? rec : null;
  // 적어 둔 게 없어도(저장 실패) 대화에 오늘 아침 인사가 이미 있으면 그것으로 본다.
  const posted = (today?.turnId ? st.chat.find((t) => t.id === today.turnId) : undefined) ?? [...st.chat].reverse().find((t) => t.morning?.day === day);
  if (posted) {
    if (explicit) jumpToTurn(posted.id, ctx);
    return;
  }
  // 오늘 이미 올렸다가 대화를 지웠으면 저절로 다시 올리지 않는다(알림을 누르면 다시 올림).
  if (!explicit && (today || postedDay === day || !morningDue(st.briefingHour))) return;

  let cache = await todaysBrief().catch(() => null);
  if (!cache) {
    if (!explicit) return; // 저절로 올릴 땐 미리 만든 것만(앱을 열 때마다 비용이 들지 않게)
    router.navigate('/chat');
    if (!st.apiKey) return;
    setMorningBusy(true);
    try {
      const r = await buildAndCache(ctx.getState());
      cache = r.cache;
      if (!cache) {
        if (r.text.trim()) ctx.actions.appendChat({ role: 'assistant', text: `⚠️ ${r.text.trim()}` });
        return;
      }
    } catch (e) {
      ctx.actions.appendChat({ role: 'assistant', text: `⚠️ 아침 정리를 못 만들었어요 — ${describeError(e)}` });
      return;
    } finally {
      setMorningBusy(false);
    }
  }
  const items = pickMorningItems(cache.items);
  postedDay = day;
  ctx.actions.appendChat({ role: 'assistant', text: morningGreeting(items.length), morning: { day, items } });
  const chat = ctx.getState().chat;
  const turn = chat[chat.length - 1];
  if (!turn?.morning) return;
  await AsyncStorage.setItem(MORNING_KEY, JSON.stringify({ day, turnId: turn.id })).catch((e) => logError('a.morning.save', e));
  if (explicit) jumpToTurn(turn.id, ctx);
}

let todoChain: Promise<void> = Promise.resolve();
function announceTodos(ctx: Ctx): void {
  todoChain = todoChain
    .then(async () => {
      const cands = ctx.getState().todoCandidates ?? [];
      if (!cands.length) return;
      const seenRaw = await readJson<unknown>(ANNOUNCED_KEY);
      if (seenRaw === 'error') return; // 못 읽으면 다시 올리지 않는다(같은 후보가 계속 올라오지 않게)
      const seen = new Set(Array.isArray(seenRaw) ? seenRaw.filter((x): x is string => typeof x === 'string') : []);
      const fresh = cands.filter((c) => c && !seen.has(c.id));
      if (!fresh.length) return;
      // 먼저 적어 두고 올린다: 저장이 안 되면 올리지 않는다(앱을 열 때마다 같은 말이 쌓이지 않게).
      const next = [...seen, ...fresh.map((c) => c.id)].slice(-200);
      await AsyncStorage.setItem(ANNOUNCED_KEY, JSON.stringify(next));
      ctx.actions.appendChat({ role: 'assistant', text: candidateIntro(fresh), todoIds: fresh.map((c) => c.id) });
    })
    .catch((e) => logError('a.todoTurn', e));
}

/** ANavigator 안에 하나만 둔다. 화면은 그리지 않는다. */
export function AThreadJobs() {
  const { loaded, state, getState, actions } = useStore();
  // getState는 그릴 때마다 새 함수지만 늘 같은 저장소를 읽는다: 처음 것을 묶어 한 번만 만든다(효과가 매번 다시 돌지 않게).
  const [ctx] = useState<Ctx>(() => ({ getState, actions }));

  // 아침 인사: 앱을 열 때·다시 앞으로 올 때 확인한다(오늘 브리핑 시각이 지났고, 미리 만든 게 있을 때만).
  useEffect(() => {
    if (!loaded) return;
    runMorning(ctx, false);
    const sub = RNAppState.addEventListener('change', (s) => {
      if (s === 'active') runMorning(ctx, false);
    });
    // 켜 둔 채로 브리핑 시각을 넘겨도 올라오게 5분마다 한 번 본다(폰 저장소만 읽음 — 비용 없음).
    const id = setInterval(() => {
      if (RNAppState.currentState === 'active') runMorning(ctx, false);
    }, 5 * 60_000);
    return () => {
      sub.remove();
      clearInterval(id);
    };
  }, [loaded, ctx]);

  // 아침 정리 알림을 눌러 들어온 것(NotificationRouter가 맡겨 둔다).
  useEffect(() => {
    if (!loaded) return;
    const handle = () => {
      if (takeMorningRequest()) runMorning(ctx, true);
    };
    handle();
    return subscribeMorningRequest(handle);
  }, [loaded, ctx]);

  // 할 일 후보가 새로 생기면 작은 말 하나로 알린다.
  const ids = (state.todoCandidates ?? []).map((c) => c?.id).join(',');
  useEffect(() => {
    if (!loaded || !ids) return;
    announceTodos(ctx);
  }, [loaded, ids, ctx]);

  return null;
}
