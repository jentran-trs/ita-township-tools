import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { requireSuperadmin } from '@/lib/auth/superadmin';
import { loadCourseAttendance } from '@/lib/badges/admin-attendance';
import { easternDate, easternToUtc } from '@/lib/badges/attendance';
import { adminName } from '@/lib/badges/admin-name';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteParams = { params: { courseId: string } };

// GET — attendance for every registrant, with the "in and out every day" rule applied.
export async function GET(_req: Request, { params }: RouteParams) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  const data = await loadCourseAttendance(params.courseId);
  if (!data) return NextResponse.json({ error: 'Course not found' }, { status: 404 });
  // Latest payment recorded for each person (door check/card, or admin).
  const supabase = createServerSupabaseClient();
  const { data: pays } = await supabase
    .from('cert_payments')
    .select('*')
    .eq('course_id', params.courseId)
    .order('recorded_at', { ascending: false });
  // Check-ins/outs from before the first event day (e.g. testing the scanner).
  const early = await earlyScans(supabase, params.courseId, data.days[0]);
  const latest = new Map<string, any>();
  // Every payment row (voided ones too) for each person's History (v61 device).
  const allPays = new Map<string, any[]>();
  (pays || []).forEach((p: any) => {
    const row = { id: p.id, method: p.method, recorded_by: p.recorded_by, recorded_at: p.recorded_at, device: p.device || null, voided_at: p.voided_at || null };
    allPays.set(p.registrant_id, [row, ...(allPays.get(p.registrant_id) || [])]);
    if (!p.voided_at && !latest.has(p.registrant_id)) latest.set(p.registrant_id, row);
  });

  return NextResponse.json({
    days: data.days,
    event_over: data.event_over,
    early_scans: early.length,
    early_people: new Set(early.map((e) => e.registrant_id)).size,
    course: { hours: Number(data.course.hours), event_start_time: data.course.event_start_time, event_end_time: data.course.event_end_time },
    rows: data.rows.map((r) => ({ ...r, payment: latest.get(r.id) || null, payments: allPays.get(r.id) || [] })),
  });
}

// POST — manual check-in/out after Jen verifies someone was there.
//   { registrant_id, date: "YYYY-MM-DD", direction: "in"|"out", time: "HH:MM" (Eastern), note? }
// DELETE ?scan_date=&registrant_id=&direction= — void that day's scans of that
//   direction (e.g. a mistaken check-out). Scans are kept, only marked void.
export async function POST(req: Request, { params }: RouteParams) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  let b: any;
  try {
    b = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  // Several at once (e.g. "Check out everyone who forgot"):
  //   { entries: [{ registrant_id, date, direction, time }], note }
  if (Array.isArray(b.entries)) {
    const note = typeof b.note === 'string' ? b.note.trim().slice(0, 300) : '';
    if (!note) return NextResponse.json({ error: 'A note is required' }, { status: 400 });
    const entries = b.entries.slice(0, 2000);
    for (const e of entries) {
      if (!['in', 'out'].includes(e?.direction) || !/^\d{4}-\d{2}-\d{2}$/.test(e?.date || '') || !/^\d{2}:\d{2}$/.test(e?.time || '')) {
        return NextResponse.json({ error: 'Each entry needs registrant_id, date, direction and time' }, { status: 400 });
      }
    }
    const supabase = createServerSupabaseClient();
    const ids = Array.from(new Set(entries.map((e: any) => String(e.registrant_id))));
    const { data: regs } = await supabase.from('cert_registrants').select('id').eq('course_id', params.courseId).in('id', ids);
    const known = new Set((regs || []).map((r: any) => r.id));
    const by = await adminName();
    const rows = entries
      .filter((e: any) => known.has(String(e.registrant_id)))
      .map((e: any) => {
        const at = easternToUtc(e.date, e.time);
        return {
          course_id: params.courseId,
          registrant_id: String(e.registrant_id),
          scan_date: easternDate(at),
          direction: e.direction,
          scanned_at: at.toISOString(),
          source: 'manual',
          entered_by: by,
          note,
        };
      });
    if (rows.length) {
      const { error } = await supabase.from('cert_attendance_scans').insert(rows);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ ok: true, added: rows.length });
  }

  if (!['in', 'out'].includes(b.direction)) return NextResponse.json({ error: 'direction must be in or out' }, { status: 400 });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date || '')) return NextResponse.json({ error: 'date must be YYYY-MM-DD' }, { status: 400 });
  if (!/^\d{2}:\d{2}$/.test(b.time || '')) return NextResponse.json({ error: 'time must be HH:MM' }, { status: 400 });

  const supabase = createServerSupabaseClient();
  const { data: reg } = await supabase
    .from('cert_registrants')
    .select('id')
    .eq('id', b.registrant_id)
    .eq('course_id', params.courseId)
    .maybeSingle();
  if (!reg) return NextResponse.json({ error: 'Registrant not found for this course' }, { status: 404 });

  const at = easternToUtc(b.date, b.time);
  const { error } = await supabase.from('cert_attendance_scans').insert({
    course_id: params.courseId,
    registrant_id: reg.id,
    scan_date: easternDate(at),
    direction: b.direction,
    scanned_at: at.toISOString(),
    source: 'manual',
    entered_by: await adminName(),
    note: typeof b.note === 'string' ? b.note.trim().slice(0, 300) || null : null,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

async function earlyScans(supabase: any, courseId: string, firstDay: string | undefined) {
  if (!firstDay) return [] as { id: string; registrant_id: string }[];
  const { data } = await supabase
    .from('cert_attendance_scans')
    .select('id, registrant_id')
    .eq('course_id', courseId)
    .lt('scan_date', firstDay)
    .is('voided_at', null);
  return (data || []) as { id: string; registrant_id: string }[];
}

export async function DELETE(req: Request, { params }: RouteParams) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  const url = new URL(req.url);
  // ?early=1 — clear every check-in/out from before the first event day (test
  // scans). They're kept, marked removed with a note, like any other removal.
  if (url.searchParams.get('early') === '1') {
    const data = await loadCourseAttendance(params.courseId);
    if (!data) return NextResponse.json({ error: 'Course not found' }, { status: 404 });
    const supabase = createServerSupabaseClient();
    const early = await earlyScans(supabase, params.courseId, data.days[0]);
    if (early.length) {
      const { error } = await supabase
        .from('cert_attendance_scans')
        .update({ voided_at: new Date().toISOString(), voided_by: await adminName(), void_note: 'Test check-in before the event (cleared)' })
        .in('id', early.map((e) => e.id))
        .is('voided_at', null);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ ok: true, cleared: early.length });
  }
  // JSON body { registrant_ids: [...], note } — clear every check-in/out of the
  // people picked on the Attendees tab (kept, marked removed with the note).
  const body = await req.json().catch(() => null);
  if (body && Array.isArray(body.registrant_ids)) {
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';
    if (!note) return NextResponse.json({ error: 'A reason is required' }, { status: 400 });
    const ids = Array.from(new Set(body.registrant_ids.map(String))).slice(0, 2000) as string[];
    if (!ids.length) return NextResponse.json({ ok: true, cleared: 0 });
    const supabase = createServerSupabaseClient();
    const { data, error } = await supabase
      .from('cert_attendance_scans')
      .update({ voided_at: new Date().toISOString(), voided_by: await adminName(), void_note: note })
      .eq('course_id', params.courseId)
      .in('registrant_id', ids)
      .is('voided_at', null)
      .select('id');
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, cleared: (data || []).length });
  }
  const registrantId = url.searchParams.get('registrant_id');
  const scanDate = url.searchParams.get('scan_date');
  const direction = url.searchParams.get('direction');
  const note = (url.searchParams.get('note') || '').trim().slice(0, 300) || null;
  if (!registrantId || !scanDate || !['in', 'out'].includes(direction || '')) {
    return NextResponse.json({ error: 'registrant_id, scan_date and direction are required' }, { status: 400 });
  }
  const supabase = createServerSupabaseClient();
  const { error } = await supabase
    .from('cert_attendance_scans')
    .update({ voided_at: new Date().toISOString(), voided_by: await adminName(), void_note: note })
    .eq('course_id', params.courseId)
    .eq('registrant_id', registrantId)
    .eq('scan_date', scanDate)
    .eq('direction', direction!)
    .is('voided_at', null);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
