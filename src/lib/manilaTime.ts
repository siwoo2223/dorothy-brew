// 사장님 기준 시간대(마닐라, UTC+8, 서머타임 없음) 도우미. '하루 한 번' 같은 날짜 경계를 UTC가 아니라
// 마닐라 날짜로 잡는다(toISOString().slice(0,10)은 마닐라 오전 8시에 날이 바뀌어 버린다).
// React 없이도 쓴다(백그라운드 작업).

export const MANILA_TZ = 'Asia/Manila';
const OFFSET_MS = 8 * 60 * 60 * 1000;

/** 마닐라 날짜 'YYYY-MM-DD'. Intl이 이상하게 굴면 고정 +8시간으로 계산한다(마닐라는 서머타임이 없어 같다). */
export function manilaDayKey(at: Date = new Date()): string {
  try {
    const s = new Intl.DateTimeFormat('en-CA', { timeZone: MANILA_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  } catch {
    // 아래 고정 오프셋으로
  }
  return new Date(at.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}

/** 마닐라 시각으로 보기 좋게: '11월 29일 (토) 오후 2:05'. */
export function formatManila(at: Date | string | number): string {
  const d = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleString('ko-KR', { timeZone: MANILA_TZ, month: 'long', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' });
  } catch {
    const m = new Date(d.getTime() + OFFSET_MS);
    return `${m.getUTCMonth() + 1}월 ${m.getUTCDate()}일 ${String(m.getUTCHours()).padStart(2, '0')}:${String(m.getUTCMinutes()).padStart(2, '0')}`;
  }
}
