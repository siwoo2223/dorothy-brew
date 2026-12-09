/**
 * quick_quote 도구의 즉석 견적 계산(tests/quickQuote.test.ts로 시험).
 * - computeQuickQuote / quickQuoteText: 순수 함수. 폰에 저장된 단가(PricingProfile)로 W/M(CBM·kg 중 큰 값) 또는
 *   FCL 해상운임·면장·픽업·현지배송·부가세를 계산한다. 거래처 이름이 오면 그 거래처 전용 단가를 먼저 쓴다.
 * - quickQuoteAuto: 회사 서버가 연결돼 있으면 KF 요금 계산기(quote_preview)를 먼저 쓰고, 안 되면 폰 단가로.
 * 원화(₩) 구간과 페소(₱) 구간은 따로 표로 내고 절대 더하지 않는다.
 * 단가 기본값은 0(미설정)이다 — 필요한 단가가 0이면 숫자를 지어내지 않고 '단가 미설정'이라고 답한다.
 */
import { companyConfigured, fetchCompanyQuotePreview, type CompanyQuotePreview } from './company';
import type { PricingProfile } from './types';

export type VatMode = 'korea' | 'ph' | 'none';
export type CustomerRate = PricingProfile['customerRates'][number];

export type QuickQuote = {
  cbm: number;
  kg: number | null;
  recurring: boolean;
  vatMode: VatMode;
  rateCbm: number;
  rateKg: number;
  byCbm: number;
  byKg: number;
  /** 해상운임 공급가 = max(CBM 기준, kg 기준), FCL이면 대수 × FCL 운임(부가세 포함 단가면 부가세를 뺀 값). */
  freight: number;
  /** kg 기준이 더 커서 그걸로 냈는지. */
  byWeight: boolean;
  /** FCL 대수(0 = FCL 아님). */
  fcl: number;
  /** FCL 1대 운임(원) — 저장된 그대로(부가세 포함일 수 있음). */
  fclRate: number;
  fclVatIncluded: boolean;
  /** 이번 견적에 쓴 거래처 전용 단가의 거래처 이름(없으면 ''). */
  customerSet: string;
  /** 사람이 읽는 '적용 단가' 설명. */
  rateLabel: string;
  /** 이 견적에 필요한데 0(미설정)인 단가 이름들. 비어 있지 않으면 금액을 내지 않는다. */
  missing: string[];
  /** 0원이라 빠진 부대비용 이름들(면장·픽업·현지 배송). */
  zeroExtras: string[];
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
  customer: string;
};

const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();

/** 거래처 이름으로 전용 단가 한 벌을 찾는다(공백·대소문자 무시, 한쪽이 다른 쪽을 품으면 같은 곳으로 봄). */
export function findCustomerRate(p: PricingProfile, name: string): CustomerRate | null {
  const list = Array.isArray(p.customerRates) ? p.customerRates : [];
  const n = norm(name || '');
  if (!n) return null;
  const valid = list.filter((r) => r && typeof r.customer === 'string' && norm(r.customer));
  return (
    valid.find((r) => norm(r.customer) === n) ??
    (n.length >= 2 ? valid.find((r) => norm(r.customer).length >= 2 && (norm(r.customer).includes(n) || n.includes(norm(r.customer)))) : undefined) ??
    null
  );
}

const pos = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);

/** 도구 입력(모델이 준 값, 모양을 믿지 않는다) + 단가 → 계산 결과. */
export function computeQuickQuote(input: Record<string, unknown>, p: PricingProfile): QuickQuote {
  const cbm = Math.max(0, Number(input.cbm) || 0);
  const kg = input.kg != null && Number.isFinite(Number(input.kg)) ? Number(input.kg) : null;
  const recurring = !!input.recurring;
  const vatMode = (['korea', 'ph', 'none'].includes(String(input.vat_mode)) ? String(input.vat_mode) : 'korea') as VatMode;
  const phDelivery = input.ph_delivery_override != null && Number.isFinite(Number(input.ph_delivery_override)) ? Number(input.ph_delivery_override) : pos(p.phDelivery);
  const customer = typeof input.customer === 'string' ? input.customer.trim() : '';
  const fcl = Math.max(0, Math.floor(Number(input.fcl_count) || 0));

  const own = customer ? findCustomerRate(p, customer) : null;
  const ownCbm = own ? pos(own.cbm) : 0;
  const ownKg = own ? pos(own.kg) : 0;
  const ownFcl = own ? pos(own.fcl) : 0;
  const stdCbm = pos(recurring ? p.cbmRegular : p.cbmOnce);
  const stdKg = pos(recurring ? p.kgRegular : p.kgOnce);
  const rateCbm = ownCbm || stdCbm;
  const rateKg = ownKg || stdKg;
  const fclRate = ownFcl || pos(p.fclKrw);
  const fclVatIncluded = !!p.fclVatIncluded;
  const koreaVatPct = vatMode === 'none' ? 0 : vatMode === 'ph' ? p.vatPhPct : p.vatKoreaPct;
  const phVatPct = vatMode === 'none' ? 0 : p.vatPhPct;

  const missing: string[] = [];
  let byCbm = 0;
  let byKg = 0;
  let freight = 0;
  let rateLabel: string;
  let usedOwn = false;
  if (fcl > 0) {
    if (!fclRate) missing.push('FCL 컨테이너 운임');
    // 부가세 포함 단가면, 표의 '공급가'는 부가세를 뺀 값(부가세 제외로 낼 때도 한국 세율로 뺀다).
    const strip = fclVatIncluded ? (koreaVatPct || p.vatKoreaPct || 0) : 0;
    freight = (fcl * fclRate) / (1 + strip / 100);
    usedOwn = !!ownFcl;
    rateLabel = `FCL 단가${fclVatIncluded ? '(부가세 포함 단가)' : '(부가세 별도 단가)'}`;
  } else {
    if (!rateCbm && (cbm > 0 || kg == null)) missing.push(`${recurring ? '정기' : '일회성'} CBM당 운임`);
    if (kg != null && !rateKg) missing.push(`${recurring ? '정기' : '일회성'} kg당 운임`);
    byCbm = cbm * rateCbm;
    byKg = kg != null ? kg * rateKg : 0;
    freight = Math.max(byCbm, byKg);
    usedOwn = !!(ownCbm || ownKg);
    rateLabel = recurring ? '정기 단가' : '일회성 단가';
  }
  if (usedOwn && own) rateLabel = `거래처 전용 단가(${own.customer})${fcl > 0 ? '' : ownCbm && ownKg ? '' : ` + 나머지는 ${rateLabel}`}`;

  const exportDecl = pos(p.exportDecl);
  const koreaPickup = pos(p.koreaPickup);
  const zeroExtras = [!exportDecl && '면장', !koreaPickup && '한국 픽업', !phDelivery && '현지 배송'].filter(Boolean) as string[];
  const koreaSupply = freight + exportDecl + koreaPickup;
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
    byWeight: fcl === 0 && kg != null && byKg > byCbm,
    fcl,
    fclRate,
    fclVatIncluded,
    customerSet: usedOwn && own ? own.customer : '',
    rateLabel,
    missing,
    zeroExtras,
    koreaSupply,
    koreaVatPct,
    koreaVat: (koreaSupply * koreaVatPct) / 100,
    phDelivery,
    phVatPct,
    phVat: (phDelivery * phVatPct) / 100,
    destination: typeof input.destination === 'string' && input.destination.trim() ? input.destination.trim() : '필리핀',
    item: typeof input.item === 'string' && input.item.trim() ? input.item.trim() : '',
    customer,
  };
}

const won = (n: number) => '₩' + Math.round(n).toLocaleString('en-US');
const peso = (n: number) => '₱' + Math.round(n).toLocaleString('en-US');
const FILE_HINT = '(사장님이 파일로 원하면 create_file(kind=quote, customer)로 만들어 보관함에 저장하세요. 묻는 문장을 따로 붙이지는 마세요.)';

/** 필요한 단가가 0일 때의 답(숫자를 지어내지 않는다). */
export function unsetRatesText(missing: string[]): string {
  return (
    `⚠️ 단가 미설정 — ${missing.join('·')}이(가) 아직 0원이에요. 설정 → 즉석 견적 단가에서 넣거나 말로 알려 주세요` +
    ` (예: "일회성 CBM당 ○○원, kg당 ○○원으로 저장해").\n` +
    '(도로시에게: 단가를 짐작하거나 지어내지 마세요. 사장님이 단가를 말하면 set_quote_rates로 확인 카드를 띄웁니다.)'
  );
}

/** quick_quote 도구가 돌려주는 글(한국 구간 표 + 필리핀 구간 표 + W/M 안내). basisLabel = '운임 기준: …' 한 줄. */
export function quickQuoteText(input: Record<string, unknown>, p: PricingProfile, basisLabel?: string): string {
  const q = computeQuickQuote(input, p);
  if (q.missing.length) return (basisLabel ? `${basisLabel}\n` : '') + unsetRatesText(q.missing);
  const { cbm, kg, freight, koreaSupply, koreaVatPct, koreaVat, phDelivery, phVatPct, phVat } = q;
  const basis =
    q.fcl > 0
      ? `FCL ${q.fcl}대 × ${won(q.fclRate)}${q.fclVatIncluded ? ' 부가세 포함' : ''}`
      : q.byWeight && kg != null
        ? `kg 기준(${kg.toLocaleString('en-US')}kg × ${won(q.rateKg)})`
        : `CBM 기준(${cbm} × ${won(q.rateCbm)})`;
  const dest = q.destination;
  const exportDecl = pos(p.exportDecl);
  const koreaPickup = pos(p.koreaPickup);
  const volume = q.fcl > 0 ? `FCL ${q.fcl}대${cbm ? ` · ${cbm} CBM` : ''}` : `물량 ${cbm} CBM`;
  const lines = [
    `⚡ 즉석 견적 — 서울 → ${dest}${q.item ? ` · ${q.item}` : ''}${q.customer ? ` · ${q.customer}` : ''}`,
    ...(basisLabel ? [basisLabel] : []),
    `${volume}${kg != null ? ` · 중량 ${kg.toLocaleString('en-US')}kg` : ' (중량 미정)'} · 적용 단가: ${q.rateLabel}`,
    '',
    `[한국 구간 · 부가세 ${koreaVatPct}%]`,
    `| 항목 | 공급가 | 부가세 | 합계 |`,
    `| --- | --- | --- | --- |`,
    `| 해상운임 (${basis}) | ${won(freight)} | ${won(freight * koreaVatPct / 100)} | ${won(freight * (1 + koreaVatPct / 100))} |`,
    `| 면장 | ${won(exportDecl)} | ${won(exportDecl * koreaVatPct / 100)} | ${won(exportDecl * (1 + koreaVatPct / 100))} |`,
    `| 한국 픽업 | ${won(koreaPickup)} | ${won(koreaPickup * koreaVatPct / 100)} | ${won(koreaPickup * (1 + koreaVatPct / 100))} |`,
    `| **한국 합계** | **${won(koreaSupply)}** | **${won(koreaVat)}** | **${won(koreaSupply + koreaVat)}** |`,
    '',
    `[필리핀 구간 · 부가세 ${phVatPct}%]`,
    `| 항목 | 공급가 | 부가세 | 합계 |`,
    `| --- | --- | --- | --- |`,
    `| 현지 배송 (${dest}) | ${peso(phDelivery)} | ${peso(phVat)} | ${peso(phDelivery + phVat)} |`,
    '',
    q.fcl > 0
      ? '※ FCL: 컨테이너 대수 기준 운임입니다.'
      : kg == null
        ? '※ 중량 미정 — CBM 기준 추정이며, 실제 총중량(gross weight)으로 최종 확정됩니다(실중량 확인, W/M: CBM·kg 중 큰 값).'
        : '※ W/M: CBM 기준과 kg 기준 중 큰 값으로 계산했습니다.',
    ...(q.zeroExtras.length ? [`※ ${q.zeroExtras.join('·')} 단가가 아직 0원(미설정)이라 금액에 빠져 있어요. 설정 → 즉석 견적 단가에서 넣을 수 있어요.`] : []),
  ];
  return lines.join('\n') + '\n\n' + FILE_HINT;
}

type CargoKind = 'dry' | 'frozen' | 'air' | 'air_food';
const KIND_KO: Record<CargoKind, string> = { dry: '드라이(해상)', frozen: '냉동(해상)', air: '항공', air_food: '항공 식품' };

function cargoKind(input: Record<string, unknown>): CargoKind {
  // 도구 enum은 'airfood'(밑줄 없는 이름), 서버는 'air_food'.
  const k = String(input.cargo_kind ?? '').replace(/^airfood$/, 'air_food');
  return (['dry', 'frozen', 'air', 'air_food'] as const).includes(k as CargoKind) ? (k as CargoKind) : 'dry';
}

/** KF 서버 견적 미리보기 → 도로시 답 글. 통화마다 따로 적고 절대 더하지 않는다. 부대비용은 폰 단가로 따로. */
export function serverQuoteText(input: Record<string, unknown>, p: PricingProfile, d: CompanyQuotePreview): string {
  if (d.ambiguous) {
    return `거래처 이름이 겹쳐요: ${(d.candidates ?? []).join(', ')} — 어느 거래처인지 알려 주시면 그 계약단가로 계산할게요.`;
  }
  if (d.needs) {
    return `⚠️ ${d.message || (d.needs === 'kg' ? '실중량(kg)이 필요해요.' : 'CBM이 필요해요.')}\n(도로시에게: 빠진 값은 짐작하지 말고 사장님께 확인하세요.)`;
  }
  const kind = cargoKind(input);
  // 페소·원이 아닌 통화(예: USD)는 원 표시를 붙이지 않고 통화 코드로.
  const money = (c: string, n: number) => (c === 'PHP' ? peso(n) : c === 'KRW' || !c ? won(n) : `${c} ${n.toLocaleString('en-US')}`);
  const cbm = Math.max(0, Number(input.cbm) || 0);
  const kg = input.kg != null && Number.isFinite(Number(input.kg)) ? Number(input.kg) : null;
  const dest = typeof input.destination === 'string' && input.destination.trim() ? input.destination.trim() : '필리핀';
  const item = typeof input.item === 'string' && input.item.trim() ? input.item.trim() : '';
  const totals = (d.totals ?? []).filter((t) => t && Number.isFinite(Number(t.amount)));
  const lines = [
    `⚡ 즉석 견적 — 서울 → ${dest}${item ? ` · ${item}` : ''}${d.customer ? ` · ${d.customer}` : ''}`,
    `운임 기준: KF 서버(${d.rate_source || '기본 요금표'}${d.customer ? ` · ${d.customer}` : ''})${d.as_of ? ` · ${d.as_of} 기준` : ''}`,
    `${KIND_KO[kind]} · ${cbm ? `${cbm} CBM` : 'CBM 없음'}${kg != null ? ` · 중량 ${kg.toLocaleString('en-US')}kg` : ' (중량 미정)'}`,
    '',
    '[운임 — KF 서버 계산 · 부가세 별도]',
    '| 통화 | 운임 |',
    '| --- | --- |',
    ...totals.map((t) => `| ${t.currency === 'PHP' ? '페소' : '원화'} | ${money(t.currency, Number(t.amount))} |`),
  ];
  if (d.basis) lines.push(`근거: ${d.basis}`);
  if (d.min_charge_note) lines.push(`※ ${d.min_charge_note}`);
  for (const x of d.extra_lines ?? []) lines.push(`※ 포함: ${x.label} ${money(x.currency, Number(x.amount))}`);
  for (const w of d.warnings ?? []) lines.push(`※ ${w}`);
  if (kg == null && kind === 'dry') lines.push('※ 중량 미정 — 실중량 확인 후 최종 확정됩니다(W/M).');
  // 부대비용(면장·픽업·현지 배송)은 서버 계산기에 없다 → 폰 저장 단가로, 통화별로 따로.
  const exportDecl = pos(p.exportDecl);
  const koreaPickup = pos(p.koreaPickup);
  const ph = input.ph_delivery_override != null && Number.isFinite(Number(input.ph_delivery_override)) ? Number(input.ph_delivery_override) : pos(p.phDelivery);
  const extra: string[] = [];
  if (exportDecl) extra.push(`| 면장 | ${won(exportDecl)} |`);
  if (koreaPickup) extra.push(`| 한국 픽업 | ${won(koreaPickup)} |`);
  if (ph) extra.push(`| 현지 배송 (${dest}) | ${peso(ph)} |`);
  lines.push('');
  if (extra.length) lines.push('[부대비용 — 폰 저장 단가 · 부가세 별도]', '| 항목 | 금액 |', '| --- | --- |', ...extra);
  else lines.push('※ 면장·한국 픽업·현지 배송 단가는 아직 미설정이라 빠져 있어요(설정 → 즉석 견적 단가).');
  lines.push(`※ 부가세는 별도(한국 ${p.vatKoreaPct}%, 필리핀 ${p.vatPhPct}%). 원화와 페소는 따로 청구합니다.`);
  return lines.join('\n') + '\n\n' + FILE_HINT;
}

export type QuoteDeps = {
  configured: () => boolean;
  preview: typeof fetchCompanyQuotePreview;
};

/**
 * quick_quote의 실제 답: FCL이 아니고 회사 서버가 연결돼 있으면 KF 요금 계산기를 먼저 쓴다. 서버가 실패하면
 * 폰 단가로 계산하고 '폰 저장 단가(서버 연결 안 됨)'이라고 밝힌다. 서버가 기본 요금표밖에 없는데 폰에 그
 * 거래처 전용 단가가 있으면 폰 거래처 단가를 쓴다.
 */
export async function quickQuoteAuto(
  input: Record<string, unknown>,
  p: PricingProfile,
  deps: QuoteDeps = { configured: companyConfigured, preview: fetchCompanyQuotePreview },
): Promise<string> {
  const kind = cargoKind(input);
  const fcl = Math.max(0, Math.floor(Number(input.fcl_count) || 0));
  const customer = typeof input.customer === 'string' ? input.customer.trim() : '';
  const phoneOnlyKind = kind !== 'dry';
  if (fcl > 0 || !deps.configured()) {
    if (phoneOnlyKind && fcl === 0) return '냉동·항공 견적은 회사 서버 요금표로만 계산해요. 설정 → 회사 현황 연결이 필요해요(폰 저장 단가는 해상 드라이용).';
    return quickQuoteText(input, p, '운임 기준: 폰 저장 단가');
  }
  try {
    const d = await deps.preview({
      kind,
      cbm: Number(input.cbm) || null,
      kg: input.kg != null && Number.isFinite(Number(input.kg)) ? Number(input.kg) : null,
      items: Array.isArray(input.items) ? input.items.filter((x): x is string => typeof x === 'string') : undefined,
      customer: customer || null,
      region: typeof input.destination === 'string' ? input.destination : null,
    });
    if (customer && !phoneOnlyKind && (d.rate_source ?? '').startsWith('기본 요금표') && findCustomerRate(p, customer)) {
      return quickQuoteText(input, p, '운임 기준: 폰 저장 거래처 단가(KF 서버에 이 거래처 계약단가 없음)');
    }
    return serverQuoteText(input, p, d);
  } catch {
    if (phoneOnlyKind) return '회사 서버에 연결되지 않아 냉동·항공 견적을 계산하지 못했어요(폰 저장 단가는 해상 드라이용). 잠시 뒤 다시 말씀해 주세요.';
    return quickQuoteText(input, p, '운임 기준: 폰 저장 단가(서버 연결 안 됨)');
  }
}

// ── set_quote_rates: 말로 단가 바꾸기(확인 카드 → 저장) ──

/** set_quote_rates 도구 입력(null = 그대로). customer가 있으면 customer_* 칸이 그 거래처 단가가 된다. */
export type RateUpdate = {
  customer?: string | null;
  remove_customer?: boolean | null;
  cbm_once?: number | null;
  kg_once?: number | null;
  cbm_regular?: number | null;
  kg_regular?: number | null;
  fcl_krw?: number | null;
  fcl_vat_included?: boolean | null;
  export_decl?: number | null;
  korea_pickup?: number | null;
  ph_delivery?: number | null;
  customer_cbm?: number | null;
  customer_kg?: number | null;
  customer_fcl?: number | null;
};

const STD_FIELDS: [keyof RateUpdate, keyof PricingProfile, string, '₩' | '₱'][] = [
  ['cbm_once', 'cbmOnce', '일회성 CBM당', '₩'],
  ['kg_once', 'kgOnce', '일회성 kg당', '₩'],
  ['cbm_regular', 'cbmRegular', '정기 CBM당', '₩'],
  ['kg_regular', 'kgRegular', '정기 kg당', '₩'],
  ['fcl_krw', 'fclKrw', 'FCL 1대', '₩'],
  ['export_decl', 'exportDecl', '면장', '₩'],
  ['korea_pickup', 'koreaPickup', '한국 픽업', '₩'],
  ['ph_delivery', 'phDelivery', '현지 배송 기본', '₱'],
];

const amount = (v: unknown): number | null => (v != null && Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v)) : null);
const fmt = (cur: '₩' | '₱', n: number) => (n ? cur + n.toLocaleString('en-US') : '미설정');

/** 지금 단가 + 바꿀 값 → 새 단가와 바뀌는 줄들(이전 → 새). 순수 함수. */
export function applyRateUpdate(p: PricingProfile, u: RateUpdate): { next: PricingProfile; changes: string[] } {
  const next: PricingProfile = { ...p, customerRates: (Array.isArray(p.customerRates) ? p.customerRates : []).map((r) => ({ ...r })) };
  const changes: string[] = [];
  for (const [k, field, label, cur] of STD_FIELDS) {
    const v = amount(u[k]);
    if (v == null) continue;
    const old = Number(p[field]) || 0;
    if (old === v) continue;
    (next as Record<string, unknown>)[field] = v;
    changes.push(`${label}: ${fmt(cur, old)} → ${fmt(cur, v)}`);
  }
  if (typeof u.fcl_vat_included === 'boolean' && u.fcl_vat_included !== !!p.fclVatIncluded) {
    next.fclVatIncluded = u.fcl_vat_included;
    changes.push(`FCL 부가세: ${p.fclVatIncluded ? '포함' : '별도'} → ${u.fcl_vat_included ? '포함' : '별도'}`);
  }
  const name = typeof u.customer === 'string' ? u.customer.trim() : '';
  if (name) {
    const existing = findCustomerRate(next, name);
    const exact = existing && norm(existing.customer) === norm(name) ? existing : null;
    if (u.remove_customer) {
      if (exact) {
        next.customerRates = next.customerRates.filter((r) => r !== exact);
        changes.push(`거래처 ${exact.customer} 전용 단가 삭제 (표준 단가로)`);
      }
    } else {
      const row = exact ?? { customer: name, cbm: 0, kg: 0, fcl: 0 };
      const before = { ...row };
      const c = amount(u.customer_cbm);
      const k = amount(u.customer_kg);
      const f = amount(u.customer_fcl);
      if (c != null) row.cbm = c;
      if (k != null) row.kg = k;
      if (f != null) row.fcl = f;
      const diff = [
        before.cbm !== row.cbm && `CBM당 ${fmt('₩', before.cbm)} → ${fmt('₩', row.cbm)}`,
        before.kg !== row.kg && `kg당 ${fmt('₩', before.kg)} → ${fmt('₩', row.kg)}`,
        before.fcl !== row.fcl && `FCL 1대 ${fmt('₩', before.fcl)} → ${fmt('₩', row.fcl)}`,
      ].filter(Boolean);
      if (diff.length) {
        if (!exact) next.customerRates = [...next.customerRates, row];
        changes.push(`거래처 ${row.customer}${exact ? '' : '(새로 추가)'}: ${diff.join(', ')}`);
      }
    }
  }
  return { next, changes };
}

// ── 설정 화면: KF 서버 기본 요금표 vs 폰 단가 ──

export type ServerTable = {
  dryKg: number | null;
  dryCbm: number | null;
  dryCurrency: string;
  frozenKg: number | null;
  airKg: number | null;
  asOf: string;
};

/** 서버 기본 요금표 줄마다 폰 값과 비교(폰 값이 없거나 0이면 '미설정', 다르면 differs). 순수 함수. */
export function compareServerTable(p: PricingProfile, s: ServerTable): { label: string; server: string; phone: string | null; differs: boolean }[] {
  const m = (cur: string, n: number) => (cur === 'PHP' ? peso(n) : won(n));
  const out: { label: string; server: string; phone: string | null; differs: boolean }[] = [];
  const dry = (label: string, srv: number | null, phone: number) => {
    if (srv == null) return;
    const sameCur = s.dryCurrency !== 'PHP';
    out.push({ label, server: m(s.dryCurrency, srv), phone: phone ? won(phone) : '미설정', differs: sameCur && !!phone && Math.round(phone) !== Math.round(srv) });
  };
  dry('드라이 CBM당(폰: 일회성)', s.dryCbm, pos(p.cbmOnce));
  dry('드라이 kg당(폰: 일회성)', s.dryKg, pos(p.kgOnce));
  if (s.frozenKg != null) out.push({ label: '냉동 kg당', server: peso(s.frozenKg), phone: null, differs: false });
  if (s.airKg != null) out.push({ label: '항공 kg당', server: won(s.airKg), phone: null, differs: false });
  return out;
}

// ── 품목별 운임(패킹리스트): 품목마다 중량가·CBM가 중 큰 값 → 합산 ──

export type ItemizedLine = { name: string; kg: number; cbm: number; byKg: number; byCbm: number; applied: number; basis: '중량' | 'CBM' };
export type ItemizedResult = { lines: ItemizedLine[]; totalKg: number; totalCbm: number; weightTotal: number; cbmTotal: number; rtTotal: number; itemMaxTotal: number };

const roundWon = (n: number) => Math.round(n);

/**
 * 품목별 큰 값 합산(기본), 전체 중량가, 전체 CBM가, 전체 R.T.(전체 중량가·CBM가 중 큰 값)를 함께 낸다.
 * 단가는 사장님이 준 값(예: "Kg900 cbm 26만원" = kg당 900원, CBM당 260,000원). 품목 값이 없으면 0으로 본다.
 */
export function computeItemized(items: { name?: unknown; kg?: unknown; cbm?: unknown }[], rateKg: number, rateCbm: number): ItemizedResult {
  const rk = Math.max(0, Number(rateKg) || 0);
  const rc = Math.max(0, Number(rateCbm) || 0);
  const lines: ItemizedLine[] = (Array.isArray(items) ? items : []).map((it, i) => {
    const kg = Math.max(0, Number(it?.kg) || 0);
    const cbm = Math.max(0, Number(it?.cbm) || 0);
    const byKg = roundWon(kg * rk);
    const byCbm = roundWon(cbm * rc);
    const applied = Math.max(byKg, byCbm);
    return { name: String(it?.name ?? '').trim() || `품목 ${i + 1}`, kg, cbm, byKg, byCbm, applied, basis: byKg >= byCbm ? '중량' : 'CBM' };
  });
  const totalKg = lines.reduce((s, l) => s + l.kg, 0);
  const totalCbm = lines.reduce((s, l) => s + l.cbm, 0);
  const weightTotal = roundWon(totalKg * rk);
  const cbmTotal = roundWon(totalCbm * rc);
  return { lines, totalKg, totalCbm, weightTotal, cbmTotal, rtTotal: Math.max(weightTotal, cbmTotal), itemMaxTotal: lines.reduce((s, l) => s + l.applied, 0) };
}

/** 견적서 한 장의 최대 줄 수(회사 서버 create_quote·create_receipt 와 같음). */
export const QUOTE_MAX_LINES = 30;

/**
 * 품목별 운임 결과 → 회사 견적서(company_create_quote / company_create_receipt) 품목 줄.
 * 품목마다 한 줄: desc = 품목 이름 + 적용 기준(중량 kg×단가 또는 CBM×단가), qty 1, unit_price = 적용 금액.
 * 통화는 단가 통화 하나(₱·₩를 섞지 않음). 0원 품목도 그대로 둔다(빼면 합계가 표와 달라 보임).
 */
export function itemizedQuoteLines(r: ItemizedResult, rateKg: number, rateCbm: number, currency: 'KRW' | 'PHP'): { desc: string; qty: number; unit_price: number }[] {
  const sym = currency === 'PHP' ? '₱' : '₩';
  const num = (n: number, d: number) => Number(n.toFixed(d)).toLocaleString('en-US', { maximumFractionDigits: d });
  return r.lines.map((l) => {
    const basis = l.basis === '중량' ? `중량 ${num(l.kg, 2)}kg × ${sym}${num(rateKg, 2)}` : `CBM ${num(l.cbm, 3)} × ${sym}${num(rateCbm, 2)}`;
    const tail = ` (${basis})`;
    const name = l.name.replace(/\s+/g, ' ').slice(0, Math.max(1, 255 - tail.length));
    return { desc: `${name}${tail}`, qty: 1, unit_price: l.applied };
  });
}

/** 도구 결과 글(표). 통화 기호는 하나만(₩ 또는 ₱) — 두 통화를 섞지 않는다. */
export function itemizedText(input: Record<string, unknown>, rateNote = ''): string {
  const sym = input.currency === 'PHP' ? '₱' : '₩';
  const rk = Number(input.rate_kg) || 0;
  const rc = Number(input.rate_cbm) || 0;
  if (!(rk > 0) && !(rc > 0)) return 'kg당 단가와 CBM당 단가가 없어요. 사장님께 단가를 물어보세요(숫자를 지어내지 않음).';
  const r = computeItemized((input.items as { name?: unknown; kg?: unknown; cbm?: unknown }[]) ?? [], rk, rc);
  if (!r.lines.length) return '품목이 없어요. 패킹리스트의 품목별 중량(kg)·CBM을 넣어 다시 계산하세요.';
  const f = (n: number) => `${sym}${n.toLocaleString('en-US')}`;
  const num = (n: number, d = 3) => Number(n.toFixed(d)).toLocaleString('en-US', { maximumFractionDigits: d });
  return [
    `단가: kg당 ${f(rk)} · CBM당 ${f(rc)}${rateNote ? ` (${rateNote})` : ''}`,
    '',
    '| 품목 | kg | CBM | 중량가 | CBM가 | 적용 |',
    '|---|---:|---:|---:|---:|---:|',
    ...r.lines.map((l) => `| ${l.name.replace(/\|/g, '/')} | ${num(l.kg, 2)} | ${num(l.cbm)} | ${f(l.byKg)} | ${f(l.byCbm)} | **${f(l.applied)}** (${l.basis}) |`),
    '',
    '| 계산 방식 | 금액 |',
    '|---|---:|',
    `| 전체 중량 기준 (${num(r.totalKg, 2)}kg) | ${f(r.weightTotal)} |`,
    `| 전체 CBM 기준 (${num(r.totalCbm)}CBM) | ${f(r.cbmTotal)} |`,
    `| 전체 R.T.(둘 중 큰 값) | ${f(r.rtTotal)} |`,
    `| **품목별 큰 값 합산 (기본)** | **${f(r.itemMaxTotal)}** |`,
    '',
    '(운임만. 면장·픽업·현지 배송·부가세는 빠져 있음.)',
    '',
    quoteLinesNote(r, rk, rc, input.currency === 'PHP' ? 'PHP' : 'KRW'),
  ].join('\n');
}

/** 견적서로 바로 이어 만들 때 그대로 쓸 품목 줄(모델이 다시 계산하지 않게). */
function quoteLinesNote(r: ItemizedResult, rk: number, rc: number, currency: 'KRW' | 'PHP'): string {
  if (r.lines.length > QUOTE_MAX_LINES) {
    return `견적서로 만들려면: 품목이 ${r.lines.length}개라 견적서 한 장(최대 ${QUOTE_MAX_LINES}줄)에 다 안 들어가요. 나눌지·묶을지 사장님께 물을 것.`;
  }
  return `(회사가 연결돼 있으면) 견적서로 만들 때 company_create_quote(영수증이면 company_create_receipt)에 이 품목 줄과 currency=${currency}를 그대로 쓸 것(합계 ${currency === 'PHP' ? '₱' : '₩'}${r.itemMaxTotal.toLocaleString('en-US')}):\n${JSON.stringify(itemizedQuoteLines(r, rk, rc, currency))}`;
}

/**
 * 품목별 운임 — 단가를 사장님이 안 줬고 거래처가 있으면 회사 요금 계산기(quote_preview)에서 그 거래처 계약단가
 * (없으면 기본 요금표)를 가져와 쓴다. 가져온 출처를 단가 줄에 밝힌다. 회사 서버가 안 되면 단가를 물어보라고 돌려준다.
 */
export async function itemizedAuto(input: Record<string, unknown>): Promise<string> {
  const given = (Number(input.rate_kg) || 0) > 0 || (Number(input.rate_cbm) || 0) > 0;
  if (given) return itemizedText(input, '사장님이 준 단가');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const company: typeof import('./company') = require('./company');
  if (!company.companyConfigured()) return '단가가 없어요. 사장님께 kg당·CBM당 단가를 물어보거나, 설정에서 회사 서버를 연결하면 거래처 계약단가로 계산해요.';
  const items = (Array.isArray(input.items) ? input.items : []) as { kg?: unknown; cbm?: unknown }[];
  const kg = items.reduce((n, it) => n + Math.max(0, Number(it?.kg) || 0), 0);
  const cbm = items.reduce((n, it) => n + Math.max(0, Number(it?.cbm) || 0), 0);
  const kind = (['dry', 'frozen', 'air', 'air_food'].includes(String(input.cargo_kind)) ? String(input.cargo_kind) : 'dry') as 'dry' | 'frozen' | 'air' | 'air_food';
  const customer = typeof input.customer === 'string' ? input.customer.trim() : '';
  try {
    const d = await company.fetchCompanyQuotePreview({ kind, cbm: cbm || null, kg: kg || null, customer: customer || null });
    if (d.ambiguous) return `거래처 이름이 여러 곳과 맞아요: ${(d.candidates ?? []).slice(0, 8).join(', ')}. 사장님께 어느 곳인지 물어볼 것.`;
    const r = d.rates;
    if (!r || (!(Number(r.per_kg) > 0) && !(Number(r.per_cbm) > 0))) return `회사 요금표에서 단가를 찾지 못했어요${customer ? `(${customer})` : ''}. 사장님께 kg당·CBM당 단가를 물어볼 것.`;
    const currency = r.currency === 'PHP' ? 'PHP' : 'KRW';
    const src = `${d.rate_source ?? '회사 요금표'}${d.customer ? ` · ${d.customer}` : ''}`;
    return itemizedText({ ...input, rate_kg: Number(r.per_kg) || 0, rate_cbm: Number(r.per_cbm) || 0, currency }, src);
  } catch (e) {
    return `회사 요금표를 읽지 못했어요(${e instanceof Error ? e.message : String(e)}). 사장님께 단가를 물어볼 것.`;
  }
}
