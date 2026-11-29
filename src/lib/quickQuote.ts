/**
 * quick_quote 도구의 즉석 견적 계산(순수 함수 — 네트워크·저장소 없음, tests/quickQuote.test.ts로 시험).
 * 저장된 표준 단가(PricingProfile)로 W/M(CBM·kg 중 큰 값) 해상운임·면장·픽업·현지배송·부가세를 계산한다.
 * 원화(₩) 구간과 페소(₱) 구간은 따로 표로 내고 절대 더하지 않는다.
 */
import type { PricingProfile } from './types';

export type VatMode = 'korea' | 'ph' | 'none';

export type QuickQuote = {
  cbm: number;
  kg: number | null;
  recurring: boolean;
  vatMode: VatMode;
  rateCbm: number;
  rateKg: number;
  byCbm: number;
  byKg: number;
  /** 해상운임 = max(CBM 기준, kg 기준). */
  freight: number;
  /** kg 기준이 더 커서 그걸로 냈는지. */
  byWeight: boolean;
  /** 한국 구간 공급가(해상운임 + 면장 + 한국 픽업, 원). */
  koreaSupply: number;
  koreaVatPct: number;
  koreaVat: number;
  /** 현지 배송비(페소). */
  phDelivery: number;
  phVatPct: number;
  phVat: number;
  destination: string;
  item: string;
};

/** 도구 입력(모델이 준 값, 모양을 믿지 않는다) + 단가 → 계산 결과. */
export function computeQuickQuote(input: Record<string, unknown>, p: PricingProfile): QuickQuote {
  const cbm = Math.max(0, Number(input.cbm) || 0);
  const kg = input.kg != null && Number.isFinite(Number(input.kg)) ? Number(input.kg) : null;
  const recurring = !!input.recurring;
  const vatMode = (['korea', 'ph', 'none'].includes(String(input.vat_mode)) ? String(input.vat_mode) : 'korea') as VatMode;
  const phDelivery = input.ph_delivery_override != null && Number.isFinite(Number(input.ph_delivery_override)) ? Number(input.ph_delivery_override) : p.phDelivery;
  const rateCbm = recurring ? p.cbmRegular : p.cbmOnce;
  const rateKg = recurring ? p.kgRegular : p.kgOnce;
  const byCbm = cbm * rateCbm;
  const byKg = kg != null ? kg * rateKg : 0;
  const freight = Math.max(byCbm, byKg);
  const koreaSupply = freight + p.exportDecl + p.koreaPickup;
  const koreaVatPct = vatMode === 'none' ? 0 : vatMode === 'ph' ? p.vatPhPct : p.vatKoreaPct;
  const phVatPct = vatMode === 'none' ? 0 : p.vatPhPct;
  return {
    cbm,
    kg,
    recurring,
    vatMode,
    rateCbm,
    rateKg,
    byCbm,
    byKg,
    freight,
    byWeight: kg != null && byKg > byCbm,
    koreaSupply,
    koreaVatPct,
    koreaVat: (koreaSupply * koreaVatPct) / 100,
    phDelivery,
    phVatPct,
    phVat: (phDelivery * phVatPct) / 100,
    destination: typeof input.destination === 'string' && input.destination.trim() ? input.destination.trim() : '필리핀',
    item: typeof input.item === 'string' && input.item.trim() ? input.item.trim() : '',
  };
}

/** quick_quote 도구가 돌려주는 글(한국 구간 표 + 필리핀 구간 표 + W/M 안내). */
export function quickQuoteText(input: Record<string, unknown>, p: PricingProfile): string {
  const q = computeQuickQuote(input, p);
  const won = (n: number) => '₩' + Math.round(n).toLocaleString('en-US');
  const peso = (n: number) => '₱' + Math.round(n).toLocaleString('en-US');
  const { cbm, kg, freight, koreaSupply, koreaVatPct, koreaVat, phDelivery, phVatPct, phVat } = q;
  const basis = q.byWeight && kg != null ? `kg 기준(${kg.toLocaleString('en-US')}kg × ${won(q.rateKg)})` : `CBM 기준(${cbm} × ${won(q.rateCbm)})`;
  const dest = q.destination;
  const lines = [
    `⚡ 즉석 견적 — 서울 → ${dest}${q.item ? ` · ${q.item}` : ''}`,
    `물량 ${cbm} CBM${kg != null ? ` · 중량 ${kg.toLocaleString('en-US')}kg` : ' (중량 미정)'} · ${q.recurring ? '정기 단가' : '일회성 단가'}`,
    '',
    `[한국 구간 · 부가세 ${koreaVatPct}%]`,
    `| 항목 | 공급가 | 부가세 | 합계 |`,
    `| --- | --- | --- | --- |`,
    `| 해상운임 (${basis}) | ${won(freight)} | ${won(freight * koreaVatPct / 100)} | ${won(freight * (1 + koreaVatPct / 100))} |`,
    `| 면장 | ${won(p.exportDecl)} | ${won(p.exportDecl * koreaVatPct / 100)} | ${won(p.exportDecl * (1 + koreaVatPct / 100))} |`,
    `| 한국 픽업 | ${won(p.koreaPickup)} | ${won(p.koreaPickup * koreaVatPct / 100)} | ${won(p.koreaPickup * (1 + koreaVatPct / 100))} |`,
    `| **한국 합계** | **${won(koreaSupply)}** | **${won(koreaVat)}** | **${won(koreaSupply + koreaVat)}** |`,
    '',
    `[필리핀 구간 · 부가세 ${phVatPct}%]`,
    `| 항목 | 공급가 | 부가세 | 합계 |`,
    `| --- | --- | --- | --- |`,
    `| 현지 배송 (${dest}) | ${peso(phDelivery)} | ${peso(phVat)} | ${peso(phDelivery + phVat)} |`,
    '',
    kg == null ? '※ 중량 미정 — CBM 기준 추정이며, 실제 총중량(gross weight)으로 최종 확정됩니다(W/M: CBM·kg 중 큰 값).' : '※ W/M: CBM 기준과 kg 기준 중 큰 값으로 계산했습니다.',
  ];
  return lines.join('\n') + '\n\n(사장님이 파일로 원하면 create_file(kind=quote, customer)로 만들어 보관함에 저장하세요. 묻는 문장을 따로 붙이지는 마세요.)';
}
