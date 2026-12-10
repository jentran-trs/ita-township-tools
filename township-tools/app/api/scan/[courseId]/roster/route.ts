import { inPlaceOf } from '@/lib/badges/registrant-edit';
import { NextResponse } from 'next/server';
import { assignWalkInNumbers } from '@/lib/badges/badge-numbers';
import { createServerSupabaseClient } from '@/lib/supabase';
import { requireScanSession } from '@/lib/badges/scan-session';
import { eventDays } from '@/lib/badges/attendance';
import { loadPriorUnpaid } from '@/lib/badges/prior-unpaid';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// GET — everything the phone needs to scan offline: the registrant list
// (with badge codes) and every scan recorded so far.
export async function GET(_req: Request, { params }: { params: { courseId: string } }) {
  const s = await requireScanSession(params.courseId);
  if (s.error) return s.error;
  const { course } = s;
  const supabase = createServerSupabaseClient();

  // Walk-ins are numbered in the order they arrived (catches any not numbered yet).
  await assignWalkInNumbers(supabase, course.id);

  const [{ data: registrants, error: rErr }, { data: scans, error: sErr }] = await Promise.all([
    supabase
      .from('cert_registrants')
      .select('*')
      .eq('course_id', course.id)
      .order('last_name', { ascending: true }),
    supabase
      .from('cert_attendance_scans')
      .select('client_scan_id, registrant_id, scan_date, direction, scanned_at')
      .eq('course_id', course.id)
      .is('voided_at', null),
  ]);
  if (rErr || sErr) return NextResponse.json({ error: (rErr || sErr)!.message }, { status: 500 });
  // Still owes for an earlier event (matched by email or name): collect at the door.
  const prior = await loadPriorUnpaid(supabase, course, registrants || []);

  return NextResponse.json({
    event: {
      id: course.id,
      name: course.name,
      days: eventDays(course.course_date, course.course_end_date),
      start_time: course.event_start_time,
      end_time: course.event_end_time,
      tagline: course.badge_tagline ?? null,
    },
    // Only what the door needs (email for card payments; nothing else private).
    registrants: (registrants || []).map((r: any) => ({
      id: r.id,
      first_name: r.first_name,
      last_name: r.last_name,
      title: r.title,
      township: r.township,
      county: r.county,
      organization: r.organization ?? null,
      badge_token: r.badge_token,
      is_walk_in: r.is_walk_in,
      badge_number: r.badge_number ?? null,
      walkin_number: r.walkin_number ?? null,
      prior_unpaid: (prior.get(r.id) || []).map((d) => ({
        registrant_id: d.registrant_id,
        course_name: d.course_name,
        balance_due: d.balance_due,
        matched_by: d.matched_by,
      })),
      payment_status: r.payment_status ?? null,
      // How they paid (check, card, amo, admin, waived), shown at the desk.
      payment_method: r.payment_status === 'paid' ? r.payment_method ?? null : null,
      balance_due: r.balance_due != null ? Number(r.balance_due) : null,
      // Someone else is attending on this registration (v44).
      in_place_of: inPlaceOf(r),
      // Marked cancelled (v45): shown on search; a scan still records (they came after all).
      cancelled: !!r.cancelled_at,
      // Note for the check-in desk (v53), e.g. "Payment arranged, don't collect".
      desk_note: r.desk_note || null,
      ask_note: (!r.ask_answered_at && r.ask_note) || null,
      ask_done: r.ask_answered_at && r.ask_note ? { question: r.ask_note, answer: r.ask_answer || null, by: r.ask_answered_by || null } : null,
      // Someone else at this event is paying for them (v58).
      paid_by_id: r.paid_by_id || null,
      // Registered themselves on the check-in tablet (v46): the desk finishes
      // them (payment, check-in, label) and copies their email to the card reader.
      self_registered: !!r.self_registered_at,
      // Email for everyone: the desk copies it into the card reader for a card payment.
      email: r.email || undefined,
      registrant_type: r.self_registered_at ? r.registrant_type : undefined,
      // For the scanner's "Sponsors: X of Y checked in" count.
      is_sponsor: /sponsor/i.test(r.registrant_type || ''),
    })),
    scans: scans || [],
  });
}
