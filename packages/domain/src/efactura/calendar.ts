/**
 * Romanian working days, for the RO e-Factura deadline. An invoice must reach the system within
 * 5 working days of its issue date (OUG 120/2021 art. 10, as amended by OUG 89/2025 from
 * 1 January 2026). Working days exclude Saturdays, Sundays and the legal holidays of
 * Codul muncii art. 139, including the Orthodox Easter and Pentecost holidays, which move.
 */

/** Orthodox Easter Sunday in the Gregorian calendar (Meeus' Julian algorithm, plus 13 days for 1900-2099). */
export function orthodoxEaster(year: number): string {
  const a = year % 4;
  const b = year % 7;
  const c = year % 19;
  const d = (19 * c + 15) % 30;
  const e = (2 * a + 4 * b - d + 34) % 7;
  const month = Math.floor((d + e + 114) / 31);
  const day = ((d + e + 114) % 31) + 1;
  const julian = Date.UTC(year, month - 1, day);
  return new Date(julian + 13 * 86_400_000).toISOString().slice(0, 10);
}

const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Legal holidays of one year, as ISO dates. */
export function legalHolidays(year: number): string[] {
  const easter = orthodoxEaster(year);
  const pentecost = shift(easter, 49);
  const y = String(year);
  return [
    `${y}-01-01`, `${y}-01-02`,
    `${y}-01-06`, `${y}-01-07`, // Boboteaza and Sfântul Ion, holidays since 2024
    `${y}-01-24`,
    shift(easter, -2), easter, shift(easter, 1), // Good Friday, Easter Sunday and Monday
    `${y}-05-01`, `${y}-06-01`,
    pentecost, shift(pentecost, 1),
    `${y}-08-15`, `${y}-11-30`, `${y}-12-01`, `${y}-12-25`, `${y}-12-26`,
  ].sort();
}

const holidayCache = new Map<number, Set<string>>();
export function isWorkingDay(iso: string): boolean {
  const dow = new Date(`${iso}T00:00:00Z`).getUTCDay();
  if (dow === 0 || dow === 6) return false;
  const year = Number(iso.slice(0, 4));
  let set = holidayCache.get(year);
  if (!set) holidayCache.set(year, (set = new Set(legalHolidays(year))));
  return !set.has(iso);
}

/** The date `n` working days after `iso` (the start day itself is not counted). */
export function addWorkingDays(iso: string, n: number): string {
  let d = iso;
  let left = n;
  while (left > 0) {
    d = shift(d, 1);
    if (isWorkingDay(d)) left -= 1;
  }
  return d;
}

/** Working days from `from` to `to`, counting `to` but not `from`; negative when `to` is earlier. */
export function workingDaysBetween(from: string, to: string): number {
  if (to === from) return 0;
  const sign = to > from ? 1 : -1;
  let n = 0;
  let d = from;
  while (d !== to) {
    d = shift(d, sign);
    if (isWorkingDay(d)) n += sign;
  }
  return n;
}

export const EFACTURA_WORKING_DAYS = 5;

/** The last day an invoice issued on `issueDate` can be sent to RO e-Factura. */
export function efacturaDeadline(issueDate: string): string {
  return addWorkingDays(issueDate, EFACTURA_WORKING_DAYS);
}
