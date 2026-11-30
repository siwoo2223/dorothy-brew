import type { Sailing } from './types';

/**
 * The identity of one sailing, so the daily auto-collected schedule neither piles up duplicates nor
 * lets two ships overwrite each other. A voyage number alone is not unique: on eKMTC the same voyage
 * number (e.g. 2611S, 2612S) is used by several vessels on different dates. So the key is
 * carrier | vessel | voyageNo | from — an ETD change on the same ship and voyage is the same sailing
 * (an update), not a new one. Without a vessel name it falls back to carrier | voyageNo | etd.
 * Everything is trimmed and lowercased.
 */
export type SailingKeyFields = Pick<Sailing, 'carrier' | 'voyageNo' | 'vessel' | 'from' | 'etd'>;

const norm = (v?: string) => (v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export function sailingKey(s: Partial<SailingKeyFields>): string {
  const vessel = norm(s.vessel);
  if (vessel) return ['v', norm(s.carrier), vessel, norm(s.voyageNo), norm(s.from)].join('|');
  return ['e', norm(s.carrier), norm(s.voyageNo), norm(s.etd)].join('|');
}

/** One row per sailing key within a batch; the first row for a key wins (the server sends ETD order). */
export function dedupeBatch<T extends Partial<SailingKeyFields>>(rows: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const r of rows) {
    const k = sailingKey(r);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

/**
 * For each incoming row, the index of the stored sailing it updates, or null for a new sailing.
 * - A stored sailing with the same key matches (manual ones too, so the caller can leave them alone).
 * - A stored auto sailing without a vessel name (older data) matches an incoming row with the same
 *   carrier, voyage, ETD and departure port, so it gains the vessel instead of being duplicated.
 * - Each stored sailing is claimed at most once. An older app keyed only on carrier + voyage number and
 *   collapsed several ships into one row; that row keeps its id, booked flag and reminders only for the
 *   incoming row whose vessel matches it, and the other ships come back as their own sailings.
 */
export function matchStoredSailings(stored: (Partial<SailingKeyFields> & { source?: string })[], incoming: Partial<SailingKeyFields>[]): (number | null)[] {
  const byKey = new Map<string, number>();
  const noVessel = new Map<string, number>();
  stored.forEach((s, i) => {
    const k = sailingKey(s);
    if (!byKey.has(k)) byKey.set(k, i);
    if (!norm(s.vessel) && s.source === 'auto') {
      const k2 = [norm(s.carrier), norm(s.voyageNo), norm(s.etd), norm(s.from)].join('|');
      if (!noVessel.has(k2)) noVessel.set(k2, i);
    }
  });
  const claimed = new Set<number>();
  return incoming.map((r) => {
    let idx = byKey.get(sailingKey(r));
    if (idx == null && norm(r.vessel)) idx = noVessel.get([norm(r.carrier), norm(r.voyageNo), norm(r.etd), norm(r.from)].join('|'));
    if (idx == null || claimed.has(idx)) return null;
    claimed.add(idx);
    return idx;
  });
}
