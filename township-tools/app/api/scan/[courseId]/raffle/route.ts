import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { loadScanCourse, requireScanSession } from '@/lib/badges/scan-session';
import { isSuperadmin } from '@/lib/auth/superadmin';
import { adminName } from '@/lib/badges/admin-name';
import { loadRafflePeople, loadRaffleState, markRaffle } from '@/lib/badges/raffle';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteParams = { params: { courseId: string } };

// The raffle screen and the scanner's Raffle mode: event PIN, or the superadmin.
async function guard(courseId: string): Promise<{ course: any; admin: boolean } | { error: NextResponse }> {
  const s = await requireScanSession(courseId);
  if (!s.error) return { course: s.course, admin: false };
  if (await isSuperadmin().catch(() => false)) {
    const loaded = await loadScanCourse(courseId);
    if (loaded.course) return { course: loaded.course, admin: true };
    // Raffle works even when scanning is off, for the superadmin.
    const supabase = createServerSupabaseClient();
    const { data } = await supabase.from('cert_courses').select('id, name').eq('id', courseId).maybeSingle();
    if (data) return { course: data, admin: true };
  }
  return { error: s.error };
}

// GET — entries and winners; with ?people=1 also everyone on the list (heavier).
export async function GET(req: Request, { params }: RouteParams) {
  const g = await guard(params.courseId);
  if ('error' in g) return g.error;
  const state = await loadRaffleState(g.course.id);
  if (new URL(req.url).searchParams.get('people') !== '1') return NextResponse.json(state);
  const list = await loadRafflePeople(g.course.id);
  if (!list) return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  return NextResponse.json({ ...state, ...list });
}

// POST — { action, registrant_id?, by? }
//   enter        put them in the raffle (scanner Raffle mode)
//   unenter      take them out of the raffle
//   win / unwin  mark or unmark a winner (the raffle screen)
//   clear_winners / clear_entries
export async function POST(req: Request, { params }: RouteParams) {
  const g = await guard(params.courseId);
  if ('error' in g) return g.error;
  const body = await req.json().catch(() => null);
  const action = String(body?.action || '');
  const by = g.admin ? await adminName().catch(() => 'ITA') : String(body?.by || 'Scanner').slice(0, 80);
  const supabase = createServerSupabaseClient();
  const courseId = g.course.id;

  if (action === 'clear_winners' || action === 'clear_entries') {
    const fields = action === 'clear_winners' ? { won_at: null, won_by: null } : { entered_at: null, entered_by: null };
    const { error } = await supabase.from('cert_raffle_entries').update(fields).eq('course_id', courseId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, ...(await loadRaffleState(courseId)) });
  }

  const id = String(body?.registrant_id || '');
  if (!id) return NextResponse.json({ error: 'Missing person' }, { status: 400 });
  const { data: person } = await supabase
    .from('cert_registrants')
    .select('id, first_name, last_name')
    .eq('id', id)
    .eq('course_id', courseId)
    .maybeSingle();
  if (!person) return NextResponse.json({ error: 'That person isn’t on this event’s list' }, { status: 404 });

  const { data: row } = await supabase
    .from('cert_raffle_entries')
    .select('entered_at, won_at')
    .eq('course_id', courseId)
    .eq('registrant_id', id)
    .maybeSingle();
  const now = new Date().toISOString();
  let already = false;
  let fields: Record<string, string | null>;
  if (action === 'enter') {
    already = !!row?.entered_at;
    fields = already ? {} : { entered_at: now, entered_by: by };
  } else if (action === 'unenter') fields = { entered_at: null, entered_by: null };
  else if (action === 'win') {
    already = !!row?.won_at;
    fields = already ? {} : { won_at: now, won_by: by };
  } else if (action === 'unwin') fields = { won_at: null, won_by: null };
  else return NextResponse.json({ error: 'Unknown action' }, { status: 400 });

  if (Object.keys(fields).length) {
    const { error } = await markRaffle(courseId, id, fields);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }
  const { count } = await supabase
    .from('cert_raffle_entries')
    .select('id', { count: 'exact', head: true })
    .eq('course_id', courseId)
    .not('entered_at', 'is', null);
  return NextResponse.json({ ok: true, already, entries: count ?? 0, won: action === 'win' ? true : undefined });
}
