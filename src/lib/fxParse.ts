/**
 * 환전방 메시지에서 '₱1당 원화 환율'로 보이는 숫자만 뽑는다(20~30 범위). 순수 함수라 따로 시험할 수 있다.
 *
 * - 환율 신호어(환율·페소·매입·매도·삽니다·팝니다·테더 등)가 숫자 바로 앞이나 뒤(숫자 없이 5자 이내)에 있어야 한다.
 *   한 글자짜리 '사'·'팔'은 신호어로 쓰지 않는다(회사·사진·팔로우 같은 말에 걸려서).
 * - 숫자 경계를 지킨다: 2500만의 '25', 2026.11.25의 '25', 25,000의 '25'는 숫자로 보지 않는다.
 * - 바로 뒤에 일·월·만·시·개·명·박스 같은 단위가 붙은 수(25일, 24시, 20박스 …)는 버린다.
 * - 한 메시지에 소수점 값(24.85)이 있으면 그것만 쓴다. 정수(25)는 날짜·수량일 때가 많다.
 */
const KW = '환율|레이트|rate|페소|peso|php|₱|테더|usdt|달러|매입|매도|삽니다|팝니다|삽니|팝니|사요|팔아요|시오디|코드|환전';
const KW_BEFORE = new RegExp(`(?:${KW})[^\\d\\n]{0,5}$`, 'i');
const KW_AFTER = new RegExp(`^[^\\d\\n]{0,5}(?:${KW})`, 'i');
// 숫자 바로 뒤(공백 허용)에 붙으면 환율이 아닌 단위들. '원'은 '24.8원'처럼 환율에도 쓰여서 넣지 않는다.
const UNIT_AFTER = /^\s*(?:일|월|만|천|시|분|초|개|명|박스|박|년|살|세|층|호|차|건|장|평|통|병|kg|cbm|%)/i;
// '₱1=24.85', '1페소 24.85'의 '1'은 기준 금액이라 지운다(신호어와 숫자 사이를 막지 않게).
const ONE_AFTER_KW = /(₱|php|peso|페소)\s*1(?![\d.,])/gi;
const ONE_BEFORE_KW = /(^|[^\d.,])1\s*(₱|php|peso|페소)/gi;

export function fxRatesInText(text: string): number[] {
  if (!text) return [];
  const t = text.replace(ONE_AFTER_KW, '$1').replace(ONE_BEFORE_KW, '$1$2');
  const decimals = new Set<number>();
  const ints = new Set<number>();
  const re = /\d+(?:\.\d+)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const tok = m[0];
    const start = m.index;
    const end = start + tok.length;
    const prev = start > 0 ? t[start - 1] : '';
    const isDecimal = tok.includes('.');
    if (prev === '.' || prev === ',' || prev === ':') continue; // 더 큰 수·시각의 일부(2026.11.25, 1,250, 24:30)
    if (prev === '/' && !isDecimal) continue; // 11/25 같은 날짜(24.6/24.9 같은 매입/매도 표기는 살린다)
    if ((t[end] === ',' || t[end] === '.') && /\d/.test(t[end + 1] ?? '')) continue; // 25,000 / 25.5.3
    if (!/^\d{2}(?:\.\d{1,2})?$/.test(tok)) continue; // 정수부 두 자리 + 소수 두 자리까지만
    const rest = t.slice(end);
    if (UNIT_AFTER.test(rest)) continue;
    if (!isDecimal && /^[:/]\d/.test(rest)) continue; // 24:30, 11/25
    const before = t.slice(Math.max(0, start - 12), start);
    const after = rest.slice(0, 12);
    if (!KW_BEFORE.test(before) && !KW_AFTER.test(after)) continue;
    const v = Number(tok);
    if (!Number.isFinite(v) || v < 20 || v > 30) continue;
    (isDecimal ? decimals : ints).add(v);
  }
  return decimals.size ? [...decimals] : [...ints];
}
