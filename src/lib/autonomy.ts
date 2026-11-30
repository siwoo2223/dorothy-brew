// '도로시가 혼자 하는 일' 한눈에 보기(설정 → 비서 준비 상태). 백그라운드 실행(proactiveTask.runBackgroundJobs)이
// 하는 일을 스위치별로 적는다. 순수 함수만 — 스위치 값은 SetupCard가 읽어 넘긴다.
// 도로시가 혼자 하는 건 읽기·정리·알림·사장님 드라이브 백업까지. 남에게 보내기·전화는 늘 사장님 탭(단계를 올리는 설정은 일부러 없음).

export type AutonomyInputs = {
  /** 먼저 알려주기(챙김·회신 대기·저녁 정리·작년 오늘). */
  proactive: boolean;
  /** 할 일 감지할 방 수. */
  todoRooms: number;
  /** 사장님 자동 파악(기본 켜짐). */
  selfProfile: boolean;
  /** 말투 학습(기본 켜짐). */
  styleLearn: boolean;
  /** 아침 브리핑 시각(null = 꺼짐). */
  briefingHour: number | null;
  /** 드라이브 연결(하루 한 번 자동 백업). */
  drive: boolean;
  /** 통화 녹음 올리기 / 요약. */
  recordings: boolean;
  recordingSummaries: boolean;
  /** Claude 키가 있는지(대부분의 백그라운드 일은 키가 있어야 돈다). */
  apiKey: boolean;
};

export type AutonomyRow = { label: string; on: boolean; detail: string; where: string };

export const AUTONOMY_CEILING = '혼자 하는 건 읽기·정리·알림·사장님 드라이브 백업까지예요. 남에게 보내기·전화는 늘 사장님이 카드에서 누를 때만 해요.';

export function autonomyRows(x: AutonomyInputs): AutonomyRow[] {
  const needKey = x.apiKey ? '' : ' (Claude 키가 없어 지금은 안 돌아요)';
  return [
    {
      label: '먼저 알려주기',
      on: x.proactive && x.apiKey,
      detail: `새 메시지·부재중·메일을 읽고 꼭 알릴 것만 알림, 회신 대기 정리(답장 초안은 카드로만), 저녁 '놓친 것' 정리${x.proactive ? needKey : ''}`,
      where: '설정 → 알림·자동 챙김 → 먼저 알려주기',
    },
    {
      label: '할 일 감지',
      on: x.todoRooms > 0 && x.apiKey,
      detail: x.todoRooms > 0 ? `고른 방 ${x.todoRooms}곳에서 할 일 후보를 찾아 '받은 함'에 넣음(등록은 사장님이)${needKey}` : '감지할 방을 고르지 않았어요',
      where: '설정 → 내 폰 연결 → 카톡 할 일 감지',
    },
    { label: '사장님 자동 파악', on: x.selfProfile && x.apiKey, detail: `대화에서 사장님에 대한 사실을 '확인할 기억'으로 모음${x.selfProfile ? needKey : ''}`, where: '설정 → 알림·자동 챙김 → 나 자동 파악' },
    { label: '말투 학습', on: x.styleLearn && x.apiKey, detail: `보낸 글에서 말투를 배워 초안에 씀${x.styleLearn ? needKey : ''}`, where: '설정 → 알림·자동 챙김 → 사장님 말투 따라하기' },
    {
      label: '아침 브리핑',
      on: x.briefingHour !== null,
      detail: x.briefingHour !== null ? `알림 시각 전에 오늘 브리핑을 미리 만들어 둠(읽기만)` : '꺼져 있어요',
      where: '설정 → 알림·자동 챙김 → 아침 브리핑 알림',
    },
    { label: '드라이브 백업', on: x.drive, detail: x.drive ? '하루 한 번 사장님 구글 드라이브에 백업(최근 대화의 카드번호·비밀번호는 가려서)' : '드라이브가 연결되지 않았어요', where: '설정 → 회사·구글 → 백업' },
    {
      label: '통화 녹음',
      on: x.recordings,
      detail: x.recordings ? `새 녹음을 드라이브에 올림${x.recordingSummaries ? '·요약해서 할 일 후보와 통화 전 브리핑 확인에 씀' : ''}` : '꺼져 있어요',
      where: '설정 → 내 폰 연결 → 통화 녹음 백업',
    },
    { label: '업데이트 확인', on: true, detail: '하루 한 번 새 버전이 있는지 보고 알림', where: '항상 켜짐' },
  ];
}
