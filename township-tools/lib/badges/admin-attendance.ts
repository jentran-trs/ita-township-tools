import { createServerSupabaseClient } from '@/lib/supabase';
import { computeAttendance, easternDate, easternMinutes, easternToUtc, eventDays, AttendanceResult } from '@/lib/badges/attendance';
import { formatCourseDates } from '@/lib/certificates/date-range';
import { isAnyDayCredit } from '@/lib/certificates/day-hours';
import { loadPriorUnpaid, PriorDebt } from '@/lib/badges/prior-unpaid';
import { isNewTrusteeCourse, isNoCertificateType, NEW_TRUSTEE_MIN_HOURS } from '@/lib/badges/badge-type';

/** One check-in/out entry, including removed ones, with any notes. */
export type ScanLogEntry = {
  id: string;
  date: string;
  direction: 'in' | 'out';
  at: string;
  source: 'scan' | 'name_search' | 'manual' | 'self';
  // Scanner phone label, or the admin who entered it by hand.
  by: string | null;
  note: string | null;
  voided_at: string | null;
  voided_by: string | null;
  void_note: string | null;
};

export type AttendanceRow = {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  title: string | null;
  township: string | null;
  county: string | null;
  is_walk_in: boolean;
  day_hours: Record<string, number> | null;
  certificate_id: string | null;
  balance_due: number | null;
  payment_status: 'paid' | 'due' | null;
  payment_method: string | null;
  attendance: AttendanceResult;
  // Checked in and out on every day.
  attendance_complete: boolean;
  // cancelled = marked cancelled and never scanned (someone who cancelled but
  // came after all is counted normally).
  status: 'attended' | 'review' | 'no_show' | 'cancelled';
  // Plain-English reasons someone needs review, e.g. "No check-out on Dec 10".
  reasons: string[];
  // Hours that would go on the certificate.
  credit_hours: number;
  // What to store in certificates.hours_override (null = course hours).
  cert_hours_override: number | null;
  // Days with both a check-in and a check-out.
  days_attended: number;
  // Exact time there, in hours (2 decimals): each day from the later of their
  // check-in and the event start to the earlier of their check-out and the
  // event end. Days without both an in and an out count 0.
  hours_attended: number;
  // New Trustee training: under the 5 hours the state requires before taking office.
  below_state_min: boolean;
  // Sponsor, speaker, ITA staff, event support: no certificate, never in Needs review.
  no_certificate: boolean;
  day_hours_attended: Record<string, number>;
  // Still owes for earlier events (matched by email or name).
  prior_unpaid: PriorDebt[];
  // Every entry for this person, oldest first (removed ones included).
  log: ScanLogEntry[];
};

export type CourseAttendance = {
  course: any;
  days: string[];
  rows: AttendanceRow[];
  // Past the event end time on the last event day (Eastern; end of that day if
  // no end time is set). From then on, anyone never checked in is a "No show".
  event_over: boolean;
};

/** Is the event over (last day's end time has passed, Eastern)? */
export function isEventOver(days: string[], endMinutes: number | null, now = new Date()): boolean {
  const last = days[days.length - 1];
  if (!last) return false;
  const today = easternDate(now);
  if (today !== last) return today > last;
  return easternMinutes(now) >= (endMinutes ?? 24 * 60);
}

/** Registrants + scans for one course, with the attendance rule applied. */
export async function loadCourseAttendance(courseId: string): Promise<CourseAttendance | null> {
  const supabase = createServerSupabaseClient();
  const { data: course } = await supabase
    .from('cert_courses')
    // '*' so the v38 day_hours column is read when present.
    .select('*')
    .eq('id', courseId)
    .maybeSingle();
  if (!course) return null;

  const [{ data: regs }, { data: scans }, { data: attemptRows }] = await Promise.all([
    supabase
      .from('cert_registrants')
      .select('*')
      .eq('course_id', course.id)
      .order('last_name', { ascending: true })
      .order('first_name', { ascending: true }),
    supabase
      .from('cert_attendance_scans')
      // '*' so the v37 void note columns are read when present.
      .select('*')
      .eq('course_id', course.id),
    // v63 backlog; empty (not an error) before the migration.
    supabase
      .from('cert_scan_attempts')
      .select('id, registrant_id, mode, kind, title, detail, recorded, attempted_at, device_label, device')
      .eq('course_id', course.id)
      .order('attempted_at', { ascending: true })
      .then((x) => (x.error ? { data: [] as any[] } : x)),
  ]);
  const attemptsBy = new Map<string, any[]>();
  (attemptRows || []).forEach((a: any) => {
    if (!a.registrant_id) return;
    const list = attemptsBy.get(a.registrant_id) || [];
    list.push(a);
    attemptsBy.set(a.registrant_id, list);
  });

  const days = eventDays(course.course_date, course.course_end_date);
  const newTrustee = isNewTrusteeCourse(course.name);
  // Lunch break (v62): from lunch_start_time for lunch_minutes, or, with no
  // start set, centred on the middle of the event day.
  const lunchMs = (Number(course.lunch_minutes) || 0) * 60_000;
  const lunchWindow = (date: string): [number, number] | null => {
    if (!lunchMs) return null;
    if (course.lunch_start_time) {
      const at = easternToUtc(date, String(course.lunch_start_time)).getTime();
      return [at, at + lunchMs];
    }
    if (!course.event_start_time || !course.event_end_time) return null;
    const mid =
      (easternToUtc(date, String(course.event_start_time)).getTime() + easternToUtc(date, String(course.event_end_time)).getTime()) / 2;
    return [mid - lunchMs / 2, mid + lunchMs / 2];
  };
  // Event end time "HH:MM:SS" → minutes, for the leaving-early check.
  const endMinutes = course.event_end_time
    ? Number(String(course.event_end_time).slice(0, 2)) * 60 + Number(String(course.event_end_time).slice(3, 5))
    : null;
  const today = easternDate();
  const byPerson = new Map<string, any[]>();
  (scans || []).forEach((s: any) => {
    const list = byPerson.get(s.registrant_id) || [];
    list.push(s);
    byPerson.set(s.registrant_id, list);
  });

  const prior = await loadPriorUnpaid(supabase, course, regs || []);

  const rows: AttendanceRow[] = (regs || []).map((r: any) => {
    const attendance = computeAttendance(days, byPerson.get(r.id) || []);
    // Sponsors, speakers, ITA staff…: a day they checked in but not out counts as
    // checked out at the event end time, once that time has passed.
    if (isNoCertificateType(r.registrant_type) && course.event_end_time) {
      const nowMs = Date.now();
      attendance.days = attendance.days.map((d) => {
        if (!d.checkIn || d.checkOut) return d;
        const end = easternToUtc(d.date, String(course.event_end_time));
        if (end.getTime() > nowMs || new Date(d.checkIn).getTime() >= end.getTime()) return d;
        return { ...d, checkOut: end.toISOString(), complete: true, autoOut: true };
      });
      attendance.incompleteDays = attendance.days.filter((d) => !d.complete && (d.checkIn || d.checkOut)).map((d) => d.date);
      attendance.attended = attendance.days.every((d) => d.complete);
    }
    const reasons: string[] = [];
    // Hours per day set on the course: each full day earns its hours, and a
    // day someone simply didn't come isn't a problem, just fewer hours.
    const plan = dayPlan(course.day_hours, days);
    // Days still to come aren't held against anyone, and someone checked in
    // today simply hasn't left yet.
    let upcoming = false;
    if (attendance.anyScan) {
      for (const d of attendance.days) {
        const label = formatCourseDates(d.date, null, 'short').replace(/, \d{4}$/, '');
        if (d.date > today && !d.checkIn && !d.checkOut) {
          upcoming = true;
          continue;
        }
        if (d.checkIn && !d.checkOut) reasons.push(d.date === today ? 'Checked in, not out yet today' : `No check-out on ${label}`);
        else if (!d.checkIn && d.checkOut) reasons.push(`No check-in on ${label}`);
        // Leaving early or missing a day isn't flagged: the hours they were
        // actually there go on the certificate.
      }
      // Not finished until the last day is over.
      if (upcoming) {
        const left = attendance.days.filter((d) => d.date > today).map((d) => formatCourseDates(d.date, null, 'short').replace(/, \d{4}$/, ''));
        reasons.push(`Still to come: ${left.join(', ')}`);
      }
    }
    const attendanceOk = attendance.anyScan && reasons.length === 0;
    if (r.payment_status === 'due') {
      const owed = r.balance_due != null && Number(r.balance_due) > 0 ? ` ($${Number(r.balance_due).toFixed(2)} due)` : '';
      reasons.push(`Payment not completed${owed}`);
    }
    // Reviewed by the office (v47): their attendance is accepted as it is.
    const reviewed = !!r.reviewed_at && attendance.anyScan;
    const noCert = isNoCertificateType(r.registrant_type);
    // Sponsors, speakers, ITA staff…: marked attended by hand, no scans needed (v62).
    const markedAttended = noCert && !!r.attended_marked_at;
    const status: AttendanceRow['status'] = !attendance.anyScan && markedAttended
      ? 'attended'
      : !attendance.anyScan
      ? r.cancelled_at
        ? 'cancelled'
        : 'no_show'
      : reasons.length && !reviewed && !noCert
        ? 'review'
        : 'attended';
    const courseHours = Number(course.hours);
    const daysAttended = attendance.days.filter((d) => d.complete).length;
    const dayHoursAttended: Record<string, number> = {};
    attendance.days.forEach((d) => {
      if (!d.checkIn || !d.checkOut) return;
      let from = new Date(d.checkIn).getTime();
      let to = new Date(d.checkOut).getTime();
      if (course.event_start_time) from = Math.max(from, easternToUtc(d.date, String(course.event_start_time)).getTime());
      if (course.event_end_time) to = Math.min(to, easternToUtc(d.date, String(course.event_end_time)).getTime());
      // Lunch (v62) isn't training time: take out the part of it they were there for.
      const lunch = lunchWindow(d.date);
      const atLunch = lunch && to > from ? Math.max(0, Math.min(to, lunch[1]) - Math.max(from, lunch[0])) : 0;
      dayHoursAttended[d.date] = Math.max(0, Math.round(((to - from - atLunch) / 3_600_000) * 100) / 100);
    });
    const hoursAttended = Math.round(Object.values(dayHoursAttended).reduce((a, b) => a + b, 0) * 100) / 100;
    // Credit is the time they were actually there each day (from the event's
    // start, or their check-in if later, to their check-out, or the event's
    // end if earlier), never more than that day's hours. Reviewed: a day with
    // only one scan counts in full, since the office accepted it. Never more
    // than the course hours (a course can give the same hours for one day or every day).
    // With event start/end times, the time actually there is the credit, with
    // no other cap (the event times already bound each day). Without times, a
    // day is capped at its hours and the total at the course hours.
    const timed = !!(course.event_start_time && course.event_end_time);
    const eventLength = (date: string) =>
      Math.max(
        0,
        (easternToUtc(date, String(course.event_end_time)).getTime() - easternToUtc(date, String(course.event_start_time)).getTime() - lunchMs) /
          3_600_000
      );
    const dayCap = (date: string) => (timed ? eventLength(date) : plan ? plan[date] : courseHours);
    const perDay = attendance.days.map((d) => {
      if (d.checkIn && d.checkOut) return Math.min(dayCap(d.date), dayHoursAttended[d.date] || 0);
      // Reviewed: a day with only one scan counts as the full day.
      if (reviewed && (d.checkIn || d.checkOut)) return dayCap(d.date);
      return 0;
    });
    // Same session on every day (e.g. New Trustee training): their best day
    // counts, since coming twice doesn't add training. Otherwise days add up.
    const sameEachDay = isAnyDayCredit(course.day_hours, course.hours);
    const total = sameEachDay ? Math.max(0, ...perDay) : perDay.reduce((a, b) => a + b, 0);
    const actual = round1(timed ? total : Math.min(courseHours, total));
    const earned = actual;
    const credit = earned;
    const complete = (reviewed || attendanceOk) && earned > 0;
    // Issued anyway without being complete: only the time they were there counts
    // (a day with no check-out adds nothing; Mark reviewed counts it in full).
    const override = actual !== courseHours ? actual : null;
    return {
      ...r,
      balance_due: r.balance_due != null ? Number(r.balance_due) : null,
      payment_status: r.payment_status ?? null,
      payment_method: r.payment_method ?? null,
      attendance,
      attendance_complete: complete,
      status,
      reasons,
      credit_hours: credit,
      cert_hours_override: override,
      days_attended: daysAttended,
      hours_attended: hoursAttended,
      // The state minimum is for trustees taking office, not deputies.
      below_state_min: newTrustee && attendance.anyScan && earned < NEW_TRUSTEE_MIN_HOURS && !/deputy/i.test(r.title || ''),
      no_certificate: noCert,
      day_hours_attended: dayHoursAttended,
      prior_unpaid: prior.get(r.id) || [],
      attempts: attemptsBy.get(r.id) || [],
      log: (byPerson.get(r.id) || [])
        .slice()
        .sort((a: any, b: any) => String(a.scanned_at).localeCompare(String(b.scanned_at)))
        .map((x: any) => ({
          id: x.id,
          date: x.scan_date,
          direction: x.direction,
          at: x.scanned_at,
          source: x.source || 'scan',
          by: x.entered_by || x.device_label || null,
          device: x.device || null,
          note: x.note || null,
          voided_at: x.voided_at || null,
          voided_by: x.voided_by || null,
          void_note: x.void_note || null,
        })),
    };
  });

  return { course, days, rows, event_over: isEventOver(days, endMinutes) };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * The course's hours per day, if set for every event day (v38). Returns null
 * when not set, so the course uses the all-days rule.
 */
export function dayPlan(raw: unknown, days: string[]): Record<string, number> | null {
  if (!raw || typeof raw !== 'object' || days.length < 2) return null;
  const plan: Record<string, number> = {};
  for (const d of days) {
    const v = Number((raw as any)[d]);
    if (!Number.isFinite(v) || v < 0) return null;
    plan[d] = v;
  }
  return plan;
}

