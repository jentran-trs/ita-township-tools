import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { requireScanSession } from '@/lib/badges/scan-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// POST — set or clear a registrant's note for check-in (desk_note, v53) from
// the scanner. Same field as Attendees → Edit on the admin page. Event PIN only.
// Body: { registrant_id, desk_note }  (empty clears it)
export async function POST(req: Request, { params }: { params: { courseId: string } }) {
  const s = await requireScanSession(params.courseId);
  if (s.error) return s.error;
  const body = await req.json().catch(() => null);
  if (!body?.registrant_id) return NextResponse.json({ error: 'Missing person' }, { status: 400 });
  const note = String(body.desk_note ?? '').trim().replace(/\s+/g, ' ').slice(0, 300) || null;

  const supabase = createServerSupabaseClient();
  const { data, error } = await supabase
    .from('cert_registrants')
    .update({ desk_note: note })
    .eq('id', String(body.registrant_id))
    .eq('course_id', s.course.id)
    .select('id, desk_note')
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Person not found for this event' }, { status: 404 });
  return NextResponse.json({ ok: true, id: data.id, desk_note: data.desk_note });
}
