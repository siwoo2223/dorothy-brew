/**
 * 비서 팀 캐릭터 모습과 '할 수 있는 것'(순수 데이터). 화면(app/team.tsx, app/team-member.tsx)과 캐릭터(TeamMascot)가 쓴다.
 * 시키는 말 예시는 누르면 대화로 바로 보내진다(팀원은 읽기·조사·초안만 하니 안전한 것만).
 */
import type { TeamMemberId } from './team';
import type { TeamProgress } from './teamProgress';

export type TeamLook = {
  /** 몸 색(캐릭터)·연한 색(카드 바탕). */
  color: string;
  soft: string;
  /** 캐릭터 이름(귀엽게). */
  nickname: string;
  /** 한 줄 소개. */
  intro: string;
  /** 할 수 있는 것(짧게). */
  can: string[];
  /** 이렇게 시켜 보세요(누르면 대화로 보냄). */
  ask: string[];
};

export const TEAM_LOOK: Record<TeamMemberId, TeamLook> = {
  logistics: {
    color: '#5B8DEF',
    soft: '#E8F0FF',
    nickname: '배돌이',
    intro: '화물·항차·통관을 매일 들여다보는 물류 담당',
    can: ['화물 상태·위치 확인', '항차 출항·도착 정리', '7일 넘게 멈춘 화물 찾기', '통관·보관료 시작일 챙기기', '선적 일정 계산', '운임 견적 계산'],
    ask: ['물류운영팀, 오늘 마감이랑 통관 대기 화물 정리해 줘', '물류운영팀, 7일 넘게 멈춘 화물 찾아 줘', '물류운영팀, 이번 주 도착 예정 화물 알려 줘'],
  },
  finance: {
    color: '#F2B233',
    soft: '#FFF5DD',
    nickname: '동전이',
    intro: '미수·비용·손익을 ₱·₩ 따로 꼼꼼히 맞추는 정산 담당',
    can: ['미수금 오래된 순 정리', '재촉 문구 초안', '컨테이너별 손익', '이번 달 비용 정리', '월말 결산 준비'],
    ask: ['정산팀, 미수금 오래된 순으로 정리해 줘', '정산팀, 배송 끝났는데 돈 안 받은 건 찾아 줘', '정산팀, 이번 달 비용 큰 것부터 보여 줘'],
  },
  sales: {
    color: '#FF8A65',
    soft: '#FFEDE6',
    nickname: '반짝이',
    intro: '새 고객을 찾고 거래처를 챙기는 영업 담당',
    can: ['필리핀 잠재 고객 찾기', '첫 연락 메일·카톡 초안', '이탈 위험 거래처 찾기', '답 없는 제안 챙기기'],
    ask: ['영업팀, 필리핀 식품 수입 회사 5곳 찾아 줘', '영업팀, 요즘 물량 줄어든 거래처 알려 줘'],
  },
  kingsfood: {
    color: '#5DB86A',
    soft: '#E7F6E9',
    nickname: '장보리',
    intro: '킹스푸드 주문·재고·품목을 챙기는 식자재 담당',
    can: ['오늘 주문 정리', '품절로 못 받은 주문 찾기', '배송 문제 정리', '품절·유통기한 임박 품목'],
    ask: ['킹스푸드팀, 오늘 들어온 주문 정리해 줘', '킹스푸드팀, 품절 임박 품목 알려 줘'],
  },
  purchasing: {
    color: '#5C6BC0',
    soft: '#E8EAF6',
    nickname: '알뜰이',
    intro: '무엇을·언제·얼마에 샀는지 보고 다음 구매와 실을 항차를 챙기는 구매 담당',
    can: ['품목별 구매 주기·다음 구매일', '단가 변화(지난번·평균 대비)', '실을 항차 추천(냉동·드라이·항공)', '공급사별 구매 정리', '재구매 점검(2주 안)'],
    ask: ['구매팀, 2주 안에 다시 사야 할 품목 알려 줘', '구매팀, 고등어 언제 얼마에 샀는지 정리해 줘', '구매팀, 이번에 사면 어느 항차에 싣는 게 좋아?'],
  },
  research: {
    color: '#9575CD',
    soft: '#F1EBFA',
    nickname: '돋보기',
    intro: '규제·시장·경쟁사를 여러 번 찾아 확인하는 조사 담당',
    can: ['수입 규제·서류 조사', '시장·경쟁사 조사', '출처 교차 확인', '한 줄 결론 + 출처 정리'],
    ask: ['조사팀, 필리핀 냉동육 수입 규제 최신으로 알아봐 줘', '조사팀, 한국→필리핀 해상 물류 경쟁사 정리해 줘'],
  },
  life: {
    color: '#F48FB1',
    soft: '#FDEBF2',
    nickname: '하루',
    intro: '오늘 일정·할 일·개인 서류를 챙기는 생활 담당',
    can: ['오늘 일정·할 일 정리', '이번 주 마감 챙기기', '개인 서류 찾기', '가족 일 챙기기'],
    ask: ['생활팀, 오늘 일정이랑 할 일 정리해 줘', '생활팀, 이번 주 마감인 개인 일 알려 줘'],
  },
  invest: {
    color: '#26A69A',
    soft: '#E0F4F2',
    nickname: '차트',
    intro: '코인·주식을 분석만 하는 투자 담당(매매 권유 없음)',
    can: ['BTC·XRP 시세 요약', '다음 날 볼 구간', '가격 감시 확인', '유튜브 분석 영상 요약'],
    ask: ['투자팀, 오늘 BTC 요약해 줘', '투자팀, 내 가격 감시 목록 상태 알려 줘'],
  },
  commerce: {
    color: '#FFA726',
    soft: '#FFF1DE',
    nickname: '쇼핑이',
    intro: '새 쇼핑몰·쇼피 K-뷰티·포켓몬 TCG를 준비하는 커머스 담당',
    can: ['상품·가격·경쟁 조사', '상품 설명 초안', '₱ 가격 계산', '쇼피 K-뷰티 조사'],
    ask: ['커머스팀, 필리핀에서 잘 팔리는 K-뷰티 상품 조사해 줘', '커머스팀, 다이소템 쇼핑몰 가격표 초안 만들어 줘'],
  },
  content: {
    color: '#EC6A8C',
    soft: '#FDE8EE',
    nickname: '글쓰니',
    intro: '네이버 블로그·쇼핑 쇼츠 주제와 글을 쓰는 콘텐츠 담당',
    can: ['이번 주 블로그 주제 3개', '키워드 조사', '글 초안', '쇼츠 대본'],
    ask: ['콘텐츠팀, 이번 주 블로그 주제 3개 뽑아 줘', '콘텐츠팀, 필리핀 한식 식자재 블로그 글 초안 써 줘'],
  },
  agency: {
    color: '#78909C',
    soft: '#ECEFF1',
    nickname: '뚝딱이',
    intro: '홈페이지 제작·에어비앤비 자동화를 대행하는 제작 담당',
    can: ['의뢰 조사', '견적·제안서 초안', '작업 범위 정리'],
    ask: ['제작대행팀, 홈페이지 제작 견적서 초안 만들어 줘', '제작대행팀, 에어비앤비 자동화 대행 제안서 써 줘'],
  },
};

/** 색을 섞어 밝게/어둡게(볼터치·그림자·글자색용). amt: -1(검정)…1(흰색). */
export function shade(hex: string, amt: number): string {
  const n = parseInt(hex.replace('#', ''), 16);
  const mix = (c: number) => Math.round(amt >= 0 ? c + (255 - c) * amt : c * (1 + amt));
  const r = mix((n >> 16) & 255);
  const g = mix((n >> 8) & 255);
  const b = mix(n & 255);
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

/** 흰 바탕 위 팀 색 글자: 노랑·주황처럼 밝은 몸 색은 그대로 쓰면 안 읽혀서 진하게. */
export const inkOf = (color: string) => shade(color, -0.45);

/** 팀장 도로시. */
export const LEADER_LOOK = { color: '#7C6CF2', soft: '#EEEBFF', nickname: '도로시', intro: '팀원 11명에게 일을 나눠 주고 보고서를 모아 드리는 팀장' };

export type Mood = 'working' | 'waiting' | 'idle';
export const moodOf = (s: TeamProgress['status']): Mood => (s === 'active' ? 'working' : s === 'waiting' ? 'waiting' : 'idle');

/** 머리 위 말풍선. */
export function bubbleText(p: Pick<TeamProgress, 'status' | 'items' | 'autos'>): string {
  if (p.status === 'active') {
    const on = p.autos.filter((a) => a.on).length;
    return on ? `일하는 중! ✨` : '방금 보고했어요';
  }
  if (p.status === 'waiting') return `할 일 ${p.items.length}개 있어요`;
  return '쿨쿨… 💤';
}

/** 화면 맨 위 요약: 일하는 중 n · 할 일 있음 n · 쉬는 중 n. */
export function moodCounts(list: Pick<TeamProgress, 'status'>[]): Record<Mood, number> {
  const out: Record<Mood, number> = { working: 0, waiting: 0, idle: 0 };
  for (const p of list) out[moodOf(p.status)]++;
  return out;
}
