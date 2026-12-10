import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { requireScanSession } from '@/lib/badges/scan-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// POST — set or clear a registrant's question to ask at check-in (ask_note,
// v60) from the scanner. Same field as Attendees -> Edit. Event PIN only.
// Body: { registrant_id, ask_note, by? }  (empty clears it, e.g. once asked)
export async function POST(req: Request, { params }: { params: { courseId: string } }) {
  const s = await requireScanSession(params.courseId);
  if (s.error) return s.error;
  const body = await req.json().catch(() => null);
  if (!body?.registrant_id) return NextResponse.json({ error: 'Missing person' }, { status: 400 });
  const note = String(body.ask_note ?? '').trim().replace(/\s+/g, ' ').slice(0, 300) || null;
  const by = String(body.by ?? '').trim().slice(0, 80) || 'Scanner';

  const supabase = createServerSupabaseClient();
  const { data, error } = await supabase
    .from('cert_registrants')
    .update({ ask_note: note, ask_note_by: note ? by : null, ask_note_at: note ? new Date().toISOString() : null })
    .eq('id', String(body.registrant_id))
    .eq('course_id', s.course.id)
    .select('id, ask_note')
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Person not found for this event' }, { status: 404 });
  return NextResponse.json({ ok: true, id: data.id, ask_note: data.ask_note });
}
