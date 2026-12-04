/** Date helpers on ISO strings (YYYY-MM-DD), always UTC, so results never depend on the server time zone. */

export const toDate = (v: string) => new Date(`${v.slice(0, 10)}T00:00:00Z`);
export const iso = (d: Date) => d.toISOString().slice(0, 10);
export const today = () => iso(new Date());

export const addDays = (v: string, n: number) => iso(new Date(toDate(v).getTime() + n * 86_400_000));

export function addMonths(v: string, n: number) {
  const d = toDate(v);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), last));
  return iso(target);
}

export const monthStart = (v: string) => `${v.slice(0, 7)}-01`;
export const monthEnd = (v: string) => addDays(addMonths(monthStart(v), 1), -1);
export const monthKey = (v: string) => v.slice(0, 7);

export const daysBetween = (from: string, to: string) =>
  Math.round((toDate(to).getTime() - toDate(from).getTime()) / 86_400_000);

/** Years between two dates on an actual/365.25 basis; never negative. */
export const yearsBetween = (from: string, to: string) => Math.max(0, daysBetween(from, to) / 365.25);

/** The `n` full calendar months before the month of `asOf`, oldest first, as YYYY-MM keys. */
export function trailingMonths(asOf: string, n: number, offset = 0): string[] {
  const out: string[] = [];
  for (let i = n + offset; i > offset; i--) out.push(monthKey(addMonths(monthStart(asOf), -i)));
  return out;
}

/** The `n` calendar months after the month of `asOf`, as YYYY-MM keys. */
export function forwardMonths(asOf: string, n: number): string[] {
  return Array.from({ length: n }, (_, i) => monthKey(addMonths(monthStart(asOf), i + 1)));
}
