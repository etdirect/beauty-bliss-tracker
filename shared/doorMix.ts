/** Which doors count for each counter in one month. */

/** Doors to light for a BA: the same shop ids ticked on her name in Settings. */
export function usualDoorIds(assignedPosIds: string[], activeShopIds: string[]): string[] {
  const live = new Set(activeShopIds);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of assignedPosIds) {
    if (!live.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export interface DoorMixChoice {
  userId: string;
  month: string;
  posId: string;
}

export interface CounterDoors {
  id: string;
  /** Live shop ids that belong to this counter when no month mix is saved. */
  posIds: string[];
}

/**
 * If a BA who belongs to a counter has a saved mix for the month, that mix
 * replaces her usual doors. A door named in a mix is counted on her counter only.
 * Counters with no saved mix keep their usual doors.
 */
export function resolveCounterShops(input: {
  counters: CounterDoors[];
  month: string;
  mixes: DoorMixChoice[];
  assignments: { userId: string; posId: string }[];
  baIds: string[];
}): Map<string, string[]> {
  const monthMix = input.mixes.filter(row => row.month === input.month);
  const byUser = new Map<string, string[]>();
  for (const row of monthMix) {
    const list = byUser.get(row.userId) ?? [];
    if (!list.includes(row.posId)) list.push(row.posId);
    byUser.set(row.userId, list);
  }

  const basOn = (counter: CounterDoors) => input.baIds.filter(id =>
    input.assignments.some(link => link.userId === id && counter.posIds.includes(link.posId)),
  );

  const claimed = new Map<string, string>();
  for (const counter of input.counters) {
    for (const baId of basOn(counter)) {
      for (const posId of byUser.get(baId) ?? []) claimed.set(posId, counter.id);
    }
  }

  const result = new Map<string, string[]>();
  for (const counter of input.counters) {
    const withMix = basOn(counter).filter(id => byUser.has(id));
    const chosen = new Set<string>();
    if (withMix.length === 0) {
      for (const posId of counter.posIds) chosen.add(posId);
    } else {
      for (const baId of withMix) for (const posId of byUser.get(baId) ?? []) chosen.add(posId);
    }
    result.set(counter.id, Array.from(chosen).filter(posId => {
      const owner = claimed.get(posId);
      return !owner || owner === counter.id;
    }));
  }
  return result;
}
