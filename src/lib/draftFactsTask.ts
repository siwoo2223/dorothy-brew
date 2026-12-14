// 답장 초안용 회사 자료 모으기: 상대가 일정·화물을 물은 방이 있을 때만 회사 서버·Leo-Brain을 읽는다(없으면 아무 호출 없음).
// 하나가 실패하거나 늦으면 그 부분만 빼고, 다 실패하면 ''(초안은 예전처럼 "확인하고 말씀드릴게요"). 고르기·글 모양은 draftFacts.ts.
import { askKinds, cargoLines, deadlineSummary, factsBlock, nameFromRoom, soleCustomer, upcomingVoyagesText, type RoomCargo } from './draftFacts';
import { sameName, type WaitingRoom } from './waiting';

const DEADLINE_PAGE = 'wiki/운송/냉동해운-마감-일정.md';
const MAX_CARGO_ROOMS = 3;

const within = <T,>(p: Promise<T>, ms: number, fallback: T) => Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

/** rooms의 순서가 초안 요청의 R1, R2…와 같아야 한다(buildDraftPrompt에 넘기는 그 배열 그대로). */
export async function factsForDraft(rooms: readonly WaitingRoom[], now: number): Promise<string> {
  const asks = rooms.map((r) => askKinds(r.recent.slice(-3).map((m) => String(m.text ?? ''))));
  const wantSchedule = asks.some((a) => a.includes('schedule'));
  const cargoRooms = rooms.map((r, i) => ({ r, i })).filter(({ i }) => asks[i].includes('cargo') && !rooms[i].group).slice(0, MAX_CARGO_ROOMS);
  if (!wantSchedule && !cargoRooms.length) return '';

  /* eslint-disable @typescript-eslint/no-require-imports */
  const company: typeof import('./company') = require('./company');
  const sp: typeof import('./schedulePlan') = require('./schedulePlan');
  /* eslint-enable @typescript-eslint/no-require-imports */
  await company.loadCompanyConfig().catch(() => {});
  const today = sp.manilaToday(now);
  const ctx = await within(sp.planContext(), 8000, { today } as import('./schedulePlan').PlanContext);
  const voyages = ctx.voyages ?? [];

  let deadline = '';
  if (wantSchedule) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const brain: typeof import('./brain') = require('./brain');
      deadline = deadlineSummary((await within(brain.readBrainFileFull(DEADLINE_PAGE), 8000, null)) ?? '');
    } catch {
      deadline = '';
    }
  }

  const cargo: RoomCargo[] = [];
  if (cargoRooms.length && company.companyConfigured()) {
    /* eslint-disable @typescript-eslint/no-require-imports */
    const home: typeof import('./homeSummary') = require('./homeSummary');
    const cl: typeof import('./customerLinks') = require('./customerLinks');
    const AsyncStorage = require('@react-native-async-storage/async-storage').default as typeof import('@react-native-async-storage/async-storage').default;
    /* eslint-enable @typescript-eslint/no-require-imports */
    let links: import('./customerLinks').CustomerLink[] = [];
    try {
      links = cl.parseLinks(JSON.parse((await AsyncStorage.getItem('dorothy.customerLinks')) ?? '[]'));
    } catch {
      links = [];
    }
    await Promise.all(
      cargoRooms.map(async ({ r, i }) => {
        // 거래처 연결에서 그 방으로 확정한 거래처가 먼저. 없으면 'KF - 이름 (지역)'의 이름 — 서버 결과가 그 한 거래처일 때만.
        const linked = links.find((l) => l.kakaoRooms.some((k) => k.trim() === r.room.trim()));
        const name = linked?.customer ?? nameFromRoom(r.room);
        if (!name) return;
        const page = await within(home.shipmentsPage({ q: name }), 8000, null);
        if (!page) return;
        const customer = linked ? linked.customer : soleCustomer(page.shipments, name);
        if (!customer) return;
        // 서버 검색은 부분 일치라 다른 거래처가 섞일 수 있다 → 그 거래처 화물만.
        const mine = page.shipments.filter((s) => (linked ? sameName(s.customer, customer) : s.customer.trim() === customer.trim()));
        cargo.push({ rid: `R${i + 1}`, customer, lines: cargoLines(mine, voyages) });
      }),
    );
    cargo.sort((a, z) => a.rid.localeCompare(z.rid));
  }

  return factsBlock({ deadline, voyages: wantSchedule ? upcomingVoyagesText(voyages, today) : '', cargo, today });
}
