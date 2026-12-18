import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { requireScanSession } from '@/lib/badges/scan-session';
import { townshipLabel } from '@/lib/certificates/township';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// GET — the list for the self check-in tablet: name, township/county or
// company, and badge number (walk-ins: their walk-in number), plus an id to
// check in or out with. Pre-registered people with a badge number, and
// walk-ins once the desk has checked them in (so they can do day 2 themselves).
// Cancelled people aren't listed (they go to the table).
export async function GET(_req: Request, { params }: { params: { courseId: string } }) {
  const s = await requireScanSession(params.courseId);
  if (s.error) return s.error;
  const supabase = createServerSupabaseClient();
  const [{ data, error }, { data: scanned }] = await Promise.all([
    supabase
      .from('cert_registrants')
      .select('id, first_name, last_name, township, county, organization, badge_number, walkin_number, is_walk_in')
      .eq('course_id', s.course.id)
      .is('cancelled_at', null)
      .order('last_name', { ascending: true })
      .order('first_name', { ascending: true }),
    supabase.from('cert_attendance_scans').select('registrant_id').eq('course_id', s.course.id).eq('direction', 'in').is('voided_at', null),
  ]);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const cameBefore = new Set((scanned || []).map((x: any) => x.registrant_id));
  const people = (data || []).filter((r: any) =>
    r.is_walk_in ? r.walkin_number != null && cameBefore.has(r.id) : r.badge_number != null
  );
  return NextResponse.json({
    event: { name: s.course.name },
    people: people.map((r: any) => ({
      id: r.id,
      first: r.first_name,
      last: r.last_name,
      place:
        [townshipLabel(r.township), r.county ? `${r.county} County` : null].filter(Boolean).join(', ') || r.organization || '',
      number: r.is_walk_in ? null : r.badge_number,
      walkin: r.is_walk_in ? r.walkin_number : null,
    })),
  });
}
