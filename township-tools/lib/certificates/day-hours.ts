import { eventDays } from '@/lib/badges/attendance';

/**
 * Validate a course's hours per day (cert_courses.day_hours, v38).
 * Only multi-day courses keep them; single-day courses always get null.
 * Returns { value } to store, or { error }.
 */
export function cleanDayHours(
  raw: unknown,
  start: string,
  end: string | null | undefined
): { value: Record<string, number> | null; error?: string } {
  const days = eventDays(start, end && end !== start ? end : null);
  if (raw == null || days.length < 2) return { value: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { value: null, error: 'Hours per day are invalid' };
  const out: Record<string, number> = {};
  for (const d of days) {
    const v = (raw as any)[d];
    const n = typeof v === 'string' ? parseFloat(v) : Number(v);
    if (v === undefined || v === '' || v === null || !Number.isFinite(n) || n < 0 || n > 24) {
      return { value: null, error: 'Enter the hours (0–24) for every day of the course' };
    }
    out[d] = Math.round(n * 100) / 100;
  }
  return { value: out };
}

/** Total of the hours per day. */
export function dayHoursTotal(dayHours: Record<string, number>): number {
  return Math.round(Object.values(dayHours).reduce((a, b) => a + b, 0) * 100) / 100;
}

/**
 * The course's hours (what a full certificate shows) for a multi-day course.
 * Normally the total of the days. A smaller number caps what anyone earns:
 * e.g. 5 hours each day with a course total of 5 = "the same 5 hours whether
 * they come one day or every day" (New Trustee training).
 */
export function courseHoursFor(dayHours: Record<string, number>, requested: unknown): number {
  const total = dayHoursTotal(dayHours);
  const n = typeof requested === 'string' ? parseFloat(requested) : Number(requested);
  return Number.isFinite(n) && n > 0 && n < total ? Math.round(n * 100) / 100 : total;
}

/** Same hours for one day or every day: the course hours are less than the days add up to. */
export function isAnyDayCredit(dayHours: Record<string, number> | null | undefined, hours: unknown): boolean {
  if (!dayHours || Object.keys(dayHours).length < 2) return false;
  return Number(hours) < dayHoursTotal(dayHours);
}
