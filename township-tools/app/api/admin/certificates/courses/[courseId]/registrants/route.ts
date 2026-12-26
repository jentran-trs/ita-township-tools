import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { createServerSupabaseClient } from '@/lib/supabase';
import { requireSuperadmin } from '@/lib/auth/superadmin';
import { generateBadgeToken } from '@/lib/badges/token';
import { assignBadgeNumbers } from '@/lib/badges/badge-numbers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const text = (v: unknown, max: number) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);

// POST — add one registrant by hand (Attendees tab → Add registrant), e.g. someone
// who registered by phone. Same details as Edit. They're treated like an imported
// registrant (not a walk-in): a badge number comes with the next badge print, and a
// later AMO import with the same email + name updates them instead of adding them twice.
// Body: { first_name, last_name, email, title?, registrant_type?, township?, county?,
//         organization?, balance_due?, desk_note? }
export async function POST(req: Request, { params }: { params: { courseId: string } }) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Missing details' }, { status: 400 });

  const first = text(body.first_name, 100);
  const last = text(body.last_name, 100);
  const email = text(body.email, 200).toLowerCase();
  if (!first || !last) return NextResponse.json({ error: 'First and last name are required.' }, { status: 400 });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'Please enter a valid email address.' }, { status: 400 });
  }

  const supabase = createServerSupabaseClient();
  const { data: course } = await supabase.from('cert_courses').select('id').eq('id', params.courseId).maybeSingle();
  if (!course) return NextResponse.json({ error: 'Event not found' }, { status: 404 });

  // Already on the list (same email + first + last).
  const lc = (v: string | null) => (v || '').trim().toLowerCase();
  const { data: same } = await supabase
    .from('cert_registrants')
    .select('id, email, first_name, last_name')
    .eq('course_id', course.id)
    .ilike('first_name', first)
    .ilike('last_name', last);
  const dup = (same || []).find((r: any) => lc(r.first_name) === lc(first) && lc(r.last_name) === lc(last) && lc(r.email) === email);
  if (dup) {
    return NextResponse.json({ error: `${first} ${last} is already on the list.`, duplicate: true }, { status: 409 });
  }

  const owed = body.balance_due == null || body.balance_due === '' ? null : Number(body.balance_due);
  if (owed != null && (!isFinite(owed) || owed < 0)) return NextResponse.json({ error: 'Amount owed must be a number.' }, { status: 400 });

  const row = {
    id: randomUUID(),
    course_id: course.id,
    first_name: first,
    last_name: last,
    email,
    title: text(body.title, 150) || null,
    registrant_type: text(body.registrant_type, 50) || 'Attendee',
    township: text(body.township, 100).replace(/\s+township\s*$/i, '') || null,
    county: text(body.county, 100).replace(/\s+county\s*$/i, '') || null,
    organization: text(body.organization, 150) || null,
    badge_token: generateBadgeToken(),
    // Owes only when an amount is entered; nothing to collect otherwise.
    payment_status: owed && owed > 0 ? 'due' : null,
    balance_due: owed && owed > 0 ? owed : null,
    desk_note: text(body.desk_note, 300) || null,
    ask_note: text(body.ask_note, 300) || null,
    ask_note_at: text(body.ask_note, 300) ? new Date().toISOString() : null,
    ask_note_by: text(body.ask_note, 300) ? 'ITA admin' : null,
  };
  const { error } = await supabase.from('cert_registrants').insert(row);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  // Next badge number right away.
  await assignBadgeNumbers(supabase, params.courseId);
  return NextResponse.json({ ok: true, id: row.id });
}
