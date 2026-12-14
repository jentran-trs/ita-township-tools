import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { requireSuperadmin } from '@/lib/auth/superadmin';
import { decryptPin, encryptPin, hashPin, isValidPin, PIN_MAX_LENGTH, PIN_MIN_LENGTH } from '@/lib/badges/pin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteParams = { params: { courseId: string } };

// '*' so newer columns (v38 day_hours) are read when present.
const COURSE_FIELDS = '*';

// GET — badge settings + registrant list for one course.
export async function GET(_req: Request, { params }: RouteParams) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  const supabase = createServerSupabaseClient();

  const { data: course, error } = await supabase
    .from('cert_courses')
    .select(COURSE_FIELDS)
    .eq('id', params.courseId)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!course) return NextResponse.json({ error: 'Course not found' }, { status: 404 });

  const { data: registrants, error: rErr } = await supabase
    .from('cert_registrants')
    // '*' so v39 badge_number / walkin_number are read when present.
    .select('*')
    .eq('course_id', course.id)
    .order('last_name', { ascending: true })
    .order('first_name', { ascending: true });
  if (rErr) return NextResponse.json({ error: rErr.message }, { status: 500 });

  const { scanner_pin_hash, scanner_pin_enc, ...rest } = course as any;
  return NextResponse.json({
    // Superadmin only: the current PIN so it isn't forgotten (null if set before v40).
    course: { ...rest, has_pin: !!scanner_pin_hash, pin: scanner_pin_hash ? decryptPin(course.id, scanner_pin_enc) : null },
    registrants: registrants || [],
  });
}

// PATCH — update badge settings. Body (all optional):
//   badge_checkin_enabled boolean
//   event_start_time / event_end_time  "HH:MM" | null
//   scanner_pin  string (4–12 letters/digits) | null to disable scanning
export async function PATCH(req: Request, { params }: RouteParams) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const supabase = createServerSupabaseClient();
  const { data: course } = await supabase
    .from('cert_courses')
    .select('id, scanner_pin_version')
    .eq('id', params.courseId)
    .maybeSingle();
  if (!course) return NextResponse.json({ error: 'Course not found' }, { status: 404 });

  const patch: Record<string, any> = {};
  if (body.badge_checkin_enabled !== undefined) patch.badge_checkin_enabled = !!body.badge_checkin_enabled;
  if ('badge_tagline' in body) {
    const t = typeof body.badge_tagline === 'string' ? body.badge_tagline.trim() : '';
    if (t.length > 80) return NextResponse.json({ error: 'Tagline must be 80 characters or fewer' }, { status: 400 });
    patch.badge_tagline = t || null;
  }

  // Name Badge sponsor (v51): logo (uploaded to report-assets) and name; blank = none.
  if ('badge_sponsor_logo_url' in body) {
    const u = typeof body.badge_sponsor_logo_url === 'string' ? body.badge_sponsor_logo_url.trim() : '';
    if (u && !/^https:\/\//.test(u)) return NextResponse.json({ error: 'Sponsor logo must be an uploaded image' }, { status: 400 });
    patch.badge_sponsor_logo_url = u || null;
  }
  if ('badge_sponsor_name' in body) {
    patch.badge_sponsor_name = String(body.badge_sponsor_name || '').trim().slice(0, 120) || null;
  }

  // Sponsor table tents (v56): the saved sponsors ticked for this event.
  if ('tent_sponsor_ids' in body) {
    const ids = Array.isArray(body.tent_sponsor_ids) ? body.tent_sponsor_ids.map(String).filter(Boolean).slice(0, 200) : [];
    patch.tent_sponsor_ids = ids.length ? Array.from(new Set(ids)) : null;
  }

  // Registration fee (v48): what a walk-in owes; blank = not set.
  if ('registration_fee' in body) {
    const raw = body.registration_fee;
    if (raw === null || raw === '') patch.registration_fee = null;
    else {
      const n = Number(String(raw).replace(/[$,\s]/g, ''));
      if (!Number.isFinite(n) || n < 0 || n > 100000) return NextResponse.json({ error: 'Registration fee must be a dollar amount' }, { status: 400 });
      patch.registration_fee = Math.round(n * 100) / 100;
    }
  }

  if ('lunch_minutes' in body) {
    const v = body.lunch_minutes;
    if (v === null || v === '' || Number(v) === 0) patch.lunch_minutes = null;
    else if (Number.isInteger(Number(v)) && Number(v) > 0 && Number(v) <= 240) patch.lunch_minutes = Number(v);
    else return NextResponse.json({ error: 'Lunch break must be a number of minutes (up to 240)' }, { status: 400 });
  }
  if ('lunch_start_time' in body) {
    const v = body.lunch_start_time;
    if (v === null || v === '') patch.lunch_start_time = null;
    else if (typeof v === 'string' && /^\d{2}:\d{2}(:\d{2})?$/.test(v)) patch.lunch_start_time = v;
    else return NextResponse.json({ error: 'Lunch start must be HH:MM' }, { status: 400 });
  }

  for (const key of ['event_start_time', 'event_end_time'] as const) {
    if (key in body) {
      const v = body[key];
      if (v === null || v === '') patch[key] = null;
      else if (typeof v === 'string' && /^\d{2}:\d{2}(:\d{2})?$/.test(v)) patch[key] = v;
      else return NextResponse.json({ error: `${key} must be HH:MM` }, { status: 400 });
    }
  }
  const start = patch.event_start_time ?? body.event_start_time;
  const end = patch.event_end_time ?? body.event_end_time;
  if (start && end && end <= start) {
    return NextResponse.json({ error: 'End time must be after the start time' }, { status: 400 });
  }

  if ('scanner_pin' in body) {
    const pin = body.scanner_pin;
    if (pin === null || pin === '') {
      patch.scanner_pin_hash = null;
      patch.scanner_pin_enc = null;
    } else if (typeof pin === 'string' && isValidPin(pin.trim())) {
      patch.scanner_pin_hash = hashPin(course.id, pin.trim());
      patch.scanner_pin_enc = encryptPin(course.id, pin.trim());
    } else {
      return NextResponse.json(
        { error: `PIN must be ${PIN_MIN_LENGTH}–${PIN_MAX_LENGTH} numbers (no letters)` },
        { status: 400 }
      );
    }
    // Any PIN change signs out every phone that unlocked the old PIN.
    patch.scanner_pin_version = (course.scanner_pin_version || 0) + 1;
  }

  if (!Object.keys(patch).length) return NextResponse.json({ ok: true });

  const { error } = await supabase.from('cert_courses').update(patch).eq('id', course.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  // People who owe with no amount yet (walk-ins) owe the fee.
  if (patch.registration_fee != null) {
    await supabase
      .from('cert_registrants')
      .update({ balance_due: patch.registration_fee })
      .eq('course_id', course.id)
      .eq('payment_status', 'due')
      .is('balance_due', null);
  }
  return NextResponse.json({ ok: true });
}
