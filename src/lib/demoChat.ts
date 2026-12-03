/**
 * 에뮬레이터 재현용 가짜 대화(EXPO_PUBLIC_DEMO_CHAT=1 빌드에서만). 저장된 대화가 비어 있을 때 한 번 채운다.
 * 이름·회사는 모두 지어낸 것. 플래그가 없으면 아무것도 하지 않는다(번들에서도 빠진다).
 */
import type { ChatTurn } from './types';

const SHORT = ['네 알겠어요', '내일 오전에 다시 알려줘', '좋아요 👍', '그거 취소해 줘', '고마워요', '지난주 거 다시 보여줘'];
const PARA =
  '오늘 들어온 문의는 모두 세 건이에요. 첫 번째는 샘플 상사에서 컨테이너 두 대 견적을 물어봤고, 두 번째는 예시 물류가 지난달 운임 정산서를 다시 보내 달라고 했어요. ' +
  '세 번째는 테스트 무역이 다음 주 선적 일정을 확인하고 싶어 해요. 견적은 지난번 단가 기준으로 초안을 만들어 두었고, 정산서는 메일함에서 찾아 첨부만 하면 돼요. ' +
  '선적 일정은 선사 사이트가 아직 업데이트되지 않아서 내일 아침에 다시 확인해 볼게요.';
const LIST = '정리해 보면:\n- 견적서 초안 보내기 (샘플 상사)\n- 정산서 다시 보내기 (예시 물류)\n  - 3월분, 4월분 둘 다\n- 선적 일정 확인 (테스트 무역)\n1. 오전: 견적\n2. 오후: 정산서\n3. 내일: 일정';
const TABLE =
  '이번 주 운임 비교예요.\n\n| 구간 | 선사 | 20ft | 40ft | 비고 |\n|---|---|---:|---:|---|\n| 부산→LA | 샘플라인 | $1,850 | $2,400 | 주 2회 |\n| 부산→함부르크 | 예시해운 | $2,950 | $3,800 | 환적 1회 |\n| 인천→상해 | 테스트선 | $320 | $580 | 직항 |\n| 부산→호치민 | 샘플라인 | $410 | $720 | 주 3회 |\n\n40ft 기준으로는 샘플라인이 제일 싸요.';
const WIDE =
  '자세한 표예요(옆으로 밀어 보세요).\n\n| 화주 이름이 긴 회사 | 출발항 / 도착항 전체 이름 | 컨테이너 종류와 수량 | 예상 출항일과 도착일 | 담당자 메모 (길게 적힌 칸) |\n|---|---|---|---|---|\n| 가나다 샘플 인터내셔널 주식회사 | Busan New Port → Port of Long Beach | 40ft HC × 3, 20ft × 1 | 2026-12-10 → 2026-12-24 | 서류 마감은 출항 이틀 전, VGM 따로 제출 |\n| 예시 글로벌 트레이딩 | Incheon → Rotterdam (via Singapore) | 20ft × 5 | 2026-12-12 → 2027-01-20 | 환적항에서 하루 지연 가능, 보험 확인 |\n| 테스트 무역 상사 | Pyeongtaek → Qingdao | 40ft × 2 | 2026-12-08 → 2026-12-11 | 냉동 컨테이너 아님, 일반 화물 |\n| 샘플 상사 | Busan → Ho Chi Minh City (Cat Lai) | 40ft HC × 1 | 2026-12-15 → 2026-12-22 | 통관 서류 영문 필요 |';
const CODE = '이렇게 보내면 돼요:\n\n```\n수신: 예시 물류 담당자님\n제목: 3월·4월 운임 정산서 재송부 (첨부 2건, 총액 기준 VAT 포함 금액으로 다시 계산했습니다)\n```';

export async function seedDemoChat(storage: { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void> }, setKey: (v: string) => Promise<void>): Promise<void> {
  const n = Number(process.env.EXPO_PUBLIC_DEMO_CHAT); // '1' = 30 pairs, a bigger number = that many pairs
  if (!(n >= 1)) return;
  const pairs = n === 1 ? 30 : n;
  if (await storage.getItem('dorothy.chat')) return;
  const turns: ChatTurn[] = [];
  const t0 = Date.now() - 60 * 60_000;
  const replies = [PARA, LIST, TABLE, WIDE, CODE, '네, 그렇게 할게요.', PARA + '\n\n' + LIST, TABLE + '\n\n' + PARA];
  for (let i = 0; i < pairs; i++) {
    turns.push({ id: `demo-u${i}`, role: 'user', text: `${i + 1}. ${SHORT[i % SHORT.length]}`, createdAt: new Date(t0 + i * 120_000).toISOString() });
    turns.push({ id: `demo-a${i}`, role: 'assistant', text: `(${i + 1}) ${replies[i % replies.length]}`, createdAt: new Date(t0 + i * 120_000 + 60_000).toISOString() });
  }
  await storage.setItem('dorothy.chat', JSON.stringify(turns));
  await setKey('sk-ant-demo-placeholder-not-a-real-key').catch(() => {});
}
