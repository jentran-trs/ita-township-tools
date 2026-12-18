import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { requireScanSession } from '@/lib/badges/scan-session';
import { easternDate, easternMinutes, easternTime } from '@/lib/badges/attendance';
import { loadPriorUnpaid } from '@/lib/badges/prior-unpaid';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Self check-in tablet: attendees find their name or badge number and check
// themselves in or out. Same event session as the other staff screens.
// Anyone who still owes (this event or an earlier one), or has a question the
// desk needs to ask, is sent to the Registration Table instead of checked in.

const DEVICE = 'Self check-in tablet';

type Status = {
  id: string;
  name: string;
  in_at: string | null; // first check-in today
  out_at: string | null; // latest check-out today (after the latest check-in)
  see_table: string | null; // why they can't check themselves in
  checkout_opens: string | null; // e.g. "12:00 PM" while check-out isn't open yet today
};

// Check-out on the tablet opens this long after the event start time.
const CHECKOUT_OPENS_AFTER_MIN = 3 * 60;

/** "12:00 PM" while self check-out isn't open yet today; null once it is (or no start time). */
function checkoutOpens(course: any, now = new Date()): string | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(course.event_start_time || '');
  if (!m) return null;
  const opens = Number(m[1]) * 60 + Number(m[2]) + CHECKOUT_OPENS_AFTER_MIN;
  if (easternMinutes(now) >= opens) return null;
  const h = Math.floor(opens / 60) % 24;
  return `${h % 12 || 12}:${String(opens % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

async function loadPerson(supabase: any, course: any, id: string) {
  const { data: r } = await supabase
    .from('cert_registrants')
    .select('*')
    .eq('course_id', course.id)
    .eq('id', id)
    .maybeSingle();
  return r;
}

async function statusOf(supabase: any, course: any, r: any): Promise<Status> {
  const today = easternDate(new Date());
  const { data: scans } = await supabase
    .from('cert_attendance_scans')
    .select('direction, scanned_at')
    .eq('registrant_id', r.id)
    .eq('scan_date', today)
    .is('voided_at', null)
    .order('scanned_at', { ascending: true });
  const ins = (scans || []).filter((s: any) => s.direction === 'in');
  const outs = (scans || []).filter((s: any) => s.direction === 'out');
  const lastIn = ins.length ? ins[ins.length - 1].scanned_at : null;
  const lastOut = outs.length ? outs[outs.length - 1].scanned_at : null;

  let seeTable: string | null = null;
  if (r.cancelled_at) seeTable = 'cancelled';
  else if (r.payment_status === 'due' && !r.paid_by_id) seeTable = 'payment';
  else if (r.ask_note && !r.ask_answered_at) seeTable = 'question';
  else {
    const prior = await loadPriorUnpaid(supabase, course, [r]);
    if ((prior.get(r.id) || []).length) seeTable = 'payment';
  }
  return {
    id: r.id,
    name: `${r.first_name} ${r.last_name}`.trim(),
    in_at: ins.length ? ins[0].scanned_at : null,
    // Checked out after their latest check-in (back from lunch = checked in again).
    out_at: lastOut && (!lastIn || lastOut > lastIn) ? lastOut : null,
    see_table: seeTable,
    checkout_opens: checkoutOpens(course),
  };
}

async function logAttempt(supabase: any, course: any, r: any, mode: 'in' | 'out', title: string, detail: string, recorded: boolean) {
  await supabase
    .from('cert_scan_attempts')
    .insert({
      course_id: course.id,
      client_id: `self-${crypto.randomUUID()}`,
      registrant_id: r.id,
      person_name: `${r.first_name} ${r.last_name}`.trim(),
      mode,
      kind: recorded ? 'ok' : 'warn',
      title,
      detail,
      recorded,
      attempted_at: new Date().toISOString(),
      device_label: DEVICE,
      device: DEVICE,
    })
    .then(() => {}, () => {});
}

// GET ?id= — where this person is today, so the tablet shows the right button.
export async function GET(req: Request, { params }: { params: { courseId: string } }) {
  const s = await requireScanSession(params.courseId);
  if (s.error) return s.error;
  const id = new URL(req.url).searchParams.get('id') || '';
  const supabase = createServerSupabaseClient();
  const r = id ? await loadPerson(supabase, s.course, id) : null;
  if (!r) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json(await statusOf(supabase, s.course, r), { headers: { 'Cache-Control': 'no-store' } });
}

// POST { id, direction: 'in' | 'out' } — check themselves in or out now.
export async function POST(req: Request, { params }: { params: { courseId: string } }) {
  const s = await requireScanSession(params.courseId);
  if (s.error) return s.error;
  let body: any = {};
  try {
    body = await req.json();
  } catch {}
  const direction = body.direction === 'out' ? 'out' : body.direction === 'in' ? 'in' : null;
  if (!direction || !body.id) return NextResponse.json({ error: 'Missing person or check in/out' }, { status: 400 });
  const supabase = createServerSupabaseClient();
  const r = await loadPerson(supabase, s.course, String(body.id));
  if (!r) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const before = await statusOf(supabase, s.course, r);

  if (direction === 'in') {
    if (before.see_table) {
      const why = before.see_table === 'payment' ? 'payment due' : before.see_table === 'question' ? 'question to ask' : 'registration cancelled';
      await logAttempt(supabase, s.course, r, 'in', `${before.name} sent to the Registration Table (${why})`, 'Self check-in tablet. Nothing saved.', false);
      return NextResponse.json({ ok: false, see_table: before.see_table, status: before });
    }
    // Already in (and not checked out since): nothing to save.
    if (before.in_at && !before.out_at) {
      return NextResponse.json({ ok: true, already: true, at: before.in_at, status: before });
    }
  }

  if (direction === 'out' && before.checkout_opens) {
    await logAttempt(supabase, s.course, r, 'out', `${before.name} tried to check out before ${before.checkout_opens}`, 'Self check-in tablet. Nothing saved.', false);
    return NextResponse.json(
      { error: `Check-out opens at ${before.checkout_opens}. If you need to leave early, please see the Registration Table.` },
      { status: 409 }
    );
  }

  const now = new Date();
  const { error } = await supabase.from('cert_attendance_scans').insert({
    client_scan_id: `self-${crypto.randomUUID()}`,
    course_id: s.course.id,
    registrant_id: r.id,
    direction,
    scanned_at: now.toISOString(),
    scan_date: easternDate(now),
    source: 'self',
    device_label: DEVICE,
    device: DEVICE,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const noCheckIn = direction === 'out' && !before.in_at;
  await logAttempt(
    supabase,
    s.course,
    r,
    direction,
    `${before.name} ${direction === 'in' ? 'checked in' : 'checked out'}${noCheckIn ? ', but no check-in today' : ''}`,
    `Self check-in tablet, ${easternTime(now)}.`,
    true
  );
  return NextResponse.json({ ok: true, at: now.toISOString(), no_check_in: noCheckIn, status: await statusOf(supabase, s.course, r) });
}
