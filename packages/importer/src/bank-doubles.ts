/**
 * Leaves out lines already in Trackr from the other source, so an account that had statements
 * uploaded can be connected without doubling. `stored` holds what the account has for those dates.
 */
export function withoutDoubles<T extends { externalId: string; bookedOn: string; amount: number }>(incoming: T[], stored: { externalId: string; bookedOn: string; amount: number }[]): T[] {
  const have = new Set(stored.map((s) => s.externalId));
  const source = (id: string) => id.slice(0, 3);
  const other = new Map<string, number>();
  const key = (t: { bookedOn: string; amount: number }) => `${t.bookedOn}|${t.amount.toFixed(2)}`;
  for (const s of stored) if (incoming[0] && source(s.externalId) !== source(incoming[0].externalId)) other.set(key(s), (other.get(key(s)) ?? 0) + 1);
  return incoming.filter((t) => {
    if (have.has(t.externalId)) return false;
    const left = other.get(key(t)) ?? 0;
    if (left > 0) { other.set(key(t), left - 1); return false; }
    return true;
  });
}
