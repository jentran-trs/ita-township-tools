import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { createServerSupabaseClient } from '@/lib/supabase';
import { isRegisterKey, loadScanCourse, requireScanSession } from '@/lib/badges/scan-session';
import { generateBadgeToken } from '@/lib/badges/token';
import { assignWalkInNumbers } from '@/lib/badges/badge-numbers';
import { formatCourseDates } from '@/lib/certificates/date-range';
import { REGISTRANT_TYPES } from '@/lib/badges/badge-type';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TYPES = REGISTRANT_TYPES;
const text = (v: unknown, max: number) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
const badLink = () =>
  NextResponse.json({ error: "This sign-up link doesn't work. Please ask at the Registration Table." }, { status: 403 });

// GET ?k= — the event name and date for the phone sign-up page.
export async function GET(req: Request, { params }: { params: { courseId: string } }) {
  const k = new URL(req.url).searchParams.get('k');
  if (!isRegisterKey(params.courseId, k)) return badLink();
  const s = await loadScanCourse(params.courseId);
  if (s.error) return s.error;
  return NextResponse.json(
    { name: s.course.name, tagline: s.course.badge_tagline || null, dates: formatCourseDates(s.course.course_date, s.course.course_end_date) },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

// POST — a walk-in registers themselves, either on the check-in tablet (the
// Find My Badge Number screen, unlocked with the event PIN) or on their own
// phone from the sign-up QR code (body.k, the link's key). No payment here:
// they wait in the scanner's "Pending Walk-in" until the desk
// records payment, checks them in and prints their label.
// Body: { first_name, last_name, email, title?, registrant_type?, township?, county?, organization?, k? }
export async function POST(req: Request, { params }: { params: { courseId: string } }) {
  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Missing details' }, { status: 400 });

  let s;
  if (body.k !== undefined) {
    if (!isRegisterKey(params.courseId, body.k)) return badLink();
    s = await loadScanCourse(params.courseId);
  } else {
    s = await requireScanSession(params.courseId);
  }
  if (s.error) return s.error;

  const first = text(body.first_name, 100);
  const last = text(body.last_name, 100);
  const email = text(body.email, 200).toLowerCase();
  if (!first || !last) return NextResponse.json({ error: 'Please enter your first and last name.' }, { status: 400 });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'Please check your email address.' }, { status: 400 });
  }
  const type = TYPES.includes(body.registrant_type) ? body.registrant_type : 'Attendee';

  const supabase = createServerSupabaseClient();

  // Already on the list (sent the form twice, or registered ahead in AMO):
  // don't add them again.
  const { data: same } = await supabase
    .from('cert_registrants')
    .select('id, email, first_name, last_name, self_registered_at, cancelled_at, walkin_number, badge_number')
    .eq('course_id', s.course.id)
    .ilike('email', email);
  const lc = (v: string | null) => (v || '').trim().toLowerCase();
  const match = (same || []).find((r: any) => !r.cancelled_at && lc(r.email) === email && lc(r.first_name) === lc(first) && lc(r.last_name) === lc(last));
  if (match) {
    return NextResponse.json({
      ok: true,
      first_name: first,
      already: match.self_registered_at ? 'walk_in' : 'registered',
      walkin_number: match.self_registered_at ? (match as any).walkin_number ?? null : null,
      // Registered ahead: their badge number (once badges have been numbered for printing).
      badge_number: match.self_registered_at ? null : (match as any).badge_number ?? null,
    });
  }

  // Events that track payment (AMO file had Balance Due): walk-ins owe until the desk records it.
  const { count } = await supabase
    .from('cert_registrants')
    .select('id', { count: 'exact', head: true })
    .eq('course_id', s.course.id)
    .not('payment_status', 'is', null);

  const row = {
    id: randomUUID(),
    course_id: s.course.id,
    first_name: first,
    last_name: last,
    email,
    title: text(body.title, 150) || null,
    registrant_type: type,
    township: text(body.township, 100).replace(/\s+township\s*$/i, '') || null,
    county: text(body.county, 100).replace(/\s+county\s*$/i, '') || null,
    organization: text(body.organization, 150) || null,
    badge_token: generateBadgeToken(),
    is_walk_in: true,
    payment_status: count ? 'due' : null,
    // The event's registration fee (v48), when set.
    balance_due: count && (s.course as any).registration_fee != null ? Number((s.course as any).registration_fee) : null,
    self_registered_at: new Date().toISOString(),
  };
  const { error } = await supabase.from('cert_registrants').insert(row);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  await assignWalkInNumbers(supabase, s.course.id);
  // Their walk-in number, for the phone's "show this at the table" screen.
  const { data: saved } = await supabase.from('cert_registrants').select('walkin_number').eq('id', row.id).maybeSingle();
  return NextResponse.json({ ok: true, first_name: first, walkin_number: (saved as any)?.walkin_number ?? null });
}
