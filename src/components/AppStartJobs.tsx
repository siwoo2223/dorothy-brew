import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AppState, Platform, Pressable, Text } from 'react-native';

import { autoBackupIfDue as backupIfDue } from '../lib/backup';
import { syncCalls } from '../lib/calls';
import { companyConfigured } from '../lib/company';
import { logError } from '../lib/errorLog';
import { takeDroppedAccounts } from '../lib/google';
import { manilaDayKey } from '../lib/manilaTime';
import { keepBriefingArmed } from '../lib/morningBrief';
import { ensureProactiveRegistered } from '../lib/proactive';
import { autoBackupIfDue as recordingsIfDue } from '../lib/recordings';
import { syncCarrierSchedule } from '../lib/sailingSync';
import { useStore } from '../lib/store';
import { useTheme } from '../lib/theme';
import { pullDorothyEvents } from '../lib/watches';
import { checkForUpdate, isNewerBuild } from '../lib/update';
import { loadMeter } from '../lib/costMeter';
import { noteFromInput, quickHaiku, quickVision, runTeamMember } from '../lib/assistant';
import { dailyQuestionOnce, warmBrainMap } from '../lib/brain';
import { kfSyncIfDue } from '../lib/kfSync';
import { runFixedCostCheck } from '../lib/fixedCostTask';
import { runTeamRoutines } from '../lib/teamRoutineTask';
import { teamPageIfDue } from '../lib/teams';
import { unidentifiedPageIfDue } from '../lib/unidentified';
import { ownerHuntIfDue, syncOwnerHuntNative } from '../lib/ownerHunt';
import { drainSongjangCloses, runSongjang } from '../lib/songjangTask';
import { wikiDigestIfDue } from '../lib/wikiDigest';
import { bookingRelayIfDue, defaultRelayDeps } from '../lib/bookingRelay';
import { dailyBriefIfDue, defaultBriefDeps } from '../lib/dailyBrief';
import { flushServerLog } from '../lib/serverLog';

/**
 * 앱을 열 때 할 일들: 통화 녹음 올리기 → 드라이브 백업(하루 한 번) → 통화 기록 저장 → 업데이트 확인.
 * 예전엔 '오늘' 화면을 열어야만 돌아서(🏠을 안 누르면 며칠씩 멈춤) 요약·백업이 밀렸다. 이제 앱이 앞으로 올
 * 때마다 확인하되, 30분에 한 번만 실제로 돈다. 저장소를 다 읽은 뒤(loaded)에만 시작한다.
 * 백그라운드 주기 작업 등록도 여기서 맞춘다. 끊긴 구글 계정이 있으면 대화창에 한 번 알린다.
 */
const LAST_RUN_KEY = 'dorothy.appJobs.lastRun';
const UPDATE_KEY = 'dorothy.appJobs.update';
const EVERY_MS = 30 * 60 * 1000;
/** 선사 선편(서버가 하루 두 번 모음)을 도로시 출항 스케줄로 받아 온 마닐라 날짜. 하루 한 번만. */
const CARRIER_DAY_KEY = 'dorothy.appJobs.carrierDay';

// ── 업데이트 알림 칩 상태(대화 화면 머리줄·오늘 화면이 함께 본다) ──
let updateBuild: number | null = null;
const listeners = new Set<() => void>();
function setUpdateBuild(build: number | null) {
  const next = build != null && isNewerBuild(build) ? build : null;
  if (next === updateBuild) return;
  updateBuild = next;
  for (const l of [...listeners]) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const snapshot = () => updateBuild;

/** 새 빌드 번호(받을 업데이트가 없으면 null). */
export function useUpdateBuild(): number | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** 대화 화면 머리줄 오른쪽의 작은 '업데이트' 칩. 누르면 설정의 업데이트 칸으로. 받을 게 없으면 안 보인다. */
export function UpdateChip() {
  const t = useTheme();
  const build = useUpdateBuild();
  if (build == null) return null;
  return (
    <Pressable
      accessibilityLabel={`새 업데이트 빌드 ${build}`}
      onPress={() => router.navigate('/settings?update=1')}
      hitSlop={8}
      style={({ pressed }) => ({
        marginRight: 12,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 14,
        backgroundColor: t.accentSoft,
        borderWidth: 1,
        borderColor: t.accent,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Text style={{ color: t.accent, fontSize: 12, fontWeight: '800' }}>🔄 업데이트</Text>
    </Pressable>
  );
}

async function step(name: string, fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (e) {
    logError(`appJobs.${name}`, e);
  }
}

export function AppStartJobs() {
  const { loaded, getState, heldKeys, actions } = useStore();
  const running = useRef(false);

  useEffect(() => {
    if (!loaded) return;
    // 사용료 계기판·월 한도를 첫 대화 전에 읽어 둔다(한도에 닿았으면 고급 두뇌를 쓰지 않게).
    loadMeter();
    // 지난번 확인 결과를 먼저 보여 준다(30분 안에 다시 열면 새로 확인하지 않으므로).
    AsyncStorage.getItem(UPDATE_KEY)
      .then((raw) => setUpdateBuild(raw ? Number(raw) || null : null))
      .catch(() => {});

    const run = async () => {
      if (running.current) return;
      running.current = true;
      try {
        // 끊긴 구글 계정 알림(가벼워서 매번).
        const dropped = await takeDroppedAccounts();
        for (const email of dropped) {
          actions.appendChat({
            role: 'assistant',
            text: `⚠️ 구글 계정 ${email} 연결이 끊겼어요(구글이 다시 로그인을 요구해요). 설정 → 구글 연결에서 다시 연결해 주세요. 그동안 이 계정의 일정·메일·드라이브는 못 봐요.`,
          });
        }
        // 회사 서버의 예약·감시 소식·사무실 PC 카톡 결과(wave4 PB)를 대화로(가벼워서 매번, 45초에 한 번까지).
        if (companyConfigured()) await step('watchEvents', () => pullDorothyEvents());
        // 폰에 쌓인 기록(오류·자동 작업 결과)을 회사 서버 기록장으로(가벼워서 매번; 인터넷이 없으면 다음에).
        if (companyConfigured()) flushServerLog().catch(() => {});
        // 팀 정기 업무(사장님이 켠 것만, 지침서의 '매일 아침·매주 월…'): 앱이 앞에 올 때마다 확인하고, 돌 차례면
        // 기다리지 않고 따로 돌린다(팀원 가동은 1~2분 걸려서 다른 일을 막지 않게). 같은 업무는 하루 한 번.
        if (Platform.OS !== 'web') {
          runTeamRoutines({
            run: (member, task) => runTeamMember(member, task, getState(), actions),
            post: (text, room) => actions.appendChat({ role: 'assistant', text }, room),
            saveDoc: (doc) => actions.addDocument(doc).id,
          }).catch((e) => logError('appJobs.teamRoutines', e));
        }
        const last = Number(await AsyncStorage.getItem(LAST_RUN_KEY).catch(() => null)) || 0;
        if (Date.now() - last < EVERY_MS) return;
        await AsyncStorage.setItem(LAST_RUN_KEY, String(Date.now())).catch(() => {});
        await step('register', ensureProactiveRegistered);
        // 아침 브리핑 알림 2주치 예약 유지(예전 '매일 반복' 하나는 날짜별로 바꾼다).
        await step('brief', keepBriefingArmed);
        // 업데이트 확인은 오래 걸리는 녹음 올리기와 상관없으니 따로 바로 시작한다.
        const updateJob = step('update', async () => {
          const u = await checkForUpdate();
          const build = u.available && u.latest ? u.latest.build : null;
          setUpdateBuild(build);
          if (build) await AsyncStorage.setItem(UPDATE_KEY, String(build));
          else await AsyncStorage.removeItem(UPDATE_KEY);
        });
        await step('recordings', () => recordingsIfDue());
        // 읽지 못해 보류 중인 칸이 있으면 백업은 건너뛴다(빈 목록을 올려 복구 때 그게 뽑히지 않게).
        await step('backup', () => backupIfDue(getState(), heldKeys()));
        await step('calls', () => syncCalls());
        // 선사 선편을 하루 한 번 출항 스케줄에 반영(자동 수집 배는 알림을 걸지 않으니 조용히). 실패하면 다음에 다시.
        await step('carrier', async () => {
          if (!companyConfigured()) return;
          const day = manilaDayKey();
          if ((await AsyncStorage.getItem(CARRIER_DAY_KEY).catch(() => null)) === day) return;
          await syncCarrierSchedule(actions);
          await AsyncStorage.setItem(CARRIER_DAY_KEY, day).catch(() => {});
        });
        // Leo-Brain 키우기(폰에서만, 하루 한 번씩): 어제 대화 → 위키 정리 카드, 오늘의 한 질문, kf-project 자동 위키.
        if (Platform.OS !== 'web') {
          await step('wikiDigest', () =>
            wikiDigestIfDue({
              chat: getState().chat,
              memories: getState().memories,
              ask: (system, user, max) => quickHaiku(getState(), system, user, max).catch(() => ''),
              build: noteFromInput,
              post: (turn) => actions.appendChat(turn),
            }),
          );
          // 지사 방 "누구 화물?" 문의 → 카톡 기록에서 주인 후보 찾기(알림을 눌러 앱이 열리면 바로).
          await step('ownerHunt', async () => {
            await syncOwnerHuntNative();
            await ownerHuntIfDue((turn) => actions.appendChat(turn));
          });
          // 송장방 박스 정리: 먼저 답이 나온 카드를 닫고, 새 질문·입고 글에 답 초안(보내기는 사장님이).
          await step('songjang', async () => {
            const closed = await drainSongjangCloses(getState().chat, (turnId, draftId) => actions.setChatDraftStatus(turnId, draftId, 'cancelled'));
            if (closed) actions.appendChat({ role: 'assistant', text: `📦 송장방에서 먼저 답이 나와 답 초안 ${closed}건을 닫았어요.` });
            await runSongjang((turn) => actions.appendChat(turn));
          });
          await step('bookingRelay', () =>
            bookingRelayIfDue(
              {
                // AI 오류를 삼키지 않는다: 실패로 적고 다음 실행 때 다시 한다(bookingRelay.ts).
                ...defaultRelayDeps(
                  (system, user, max) => quickHaiku({ ...getState(), model: 'haiku' }, system, user, max),
                  async (text) => actions.appendChat({ role: 'assistant', text }),
                ),
                logError,
              },
            ),
          );
          // 매일 아침 회사방 정리(고객 발송 예정·예약 물량·할 일, dailyBrief.ts).
          await step('dailyBrief', () =>
            dailyBriefIfDue({
              ...defaultBriefDeps(
                (system, content, max) => quickVision({ ...getState(), model: 'haiku' }, system, content as never, max),
                async (text) => actions.appendChat({ role: 'assistant', text }),
              ),
              logError,
            }),
          );
          // 월 고정지출 알림·대조(9일·12일·말일에만 서버를 읽는다. AI 없음).
          await step('fixedCost', async () => {
            if (companyConfigured()) await runFixedCostCheck();
          });
          await step('brainQuestion', async () => {
            const q = await dailyQuestionOnce();
            if (q) actions.appendChat({ role: 'assistant', text: q });
          });
          // kf-project 원본(_원본/kf-project) → 위키 자동 페이지(하루 한 번, 민감한 항목 빼고). 바뀐 게 있을 때만 한 줄.
          await step('kfSync', async () => {
            const line = await kfSyncIfDue();
            if (line) actions.appendChat({ role: 'assistant', text: line });
          });
          // 팀 현황(한국·마닐라·세부·개인·부업) → Leo-Brain wiki/팀/팀 현황.md (3시간마다, 사장님 드라이브에만).
          await step('teamPage', () => teamPageIfDue(getState()));
          await step('unidPage', () => unidentifiedPageIfDue());
          // 위키 지도: 바뀐 페이지만 다시 읽어 폰에 저장(찾기를 드라이브 없이 하려고). 자동 페이지를 쓴 뒤라 그것도 들어간다.
          // 비슷한 뜻 낱말이 없는 페이지엔 Haiku로 낱말을 붙인다(바뀐 페이지만, 한 번에 최대 48개).
          await step('brainMap', () => warmBrainMap((system, user, max) => quickHaiku(getState(), system, user, max).catch(() => '')));
        }
        await updateJob;
      } finally {
        running.current = false;
      }
    };

    run();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') run();
    });
    return () => sub.remove();
    // getState는 렌더마다 새 함수지만 늘 최신 상태를 돌려준다 — loaded가 바뀔 때만 다시 건다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  return null;
}
