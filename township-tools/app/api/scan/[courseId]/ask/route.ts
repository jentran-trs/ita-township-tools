import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { requireScanSession } from '@/lib/badges/scan-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// POST — the question to ask a registrant at check-in (ask_note, v60), from the
// scanner. Same field as Attendees -> Edit. Event PIN only.
// Body: { registrant_id, ask_note, by? }            set/change (empty clears it)
//       { registrant_id, action: 'resolve', answer?, by? }   asked: save their answer
export async function POST(req: Request, { params }: { params: { courseId: string } }) {
  const s = await requireScanSession(params.courseId);
  if (s.error) return s.error;
  const body = await req.json().catch(() => null);
  if (!body?.registrant_id) return NextResponse.json({ error: 'Missing person' }, { status: 400 });
  const clean = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, 300) || null;
  const by = String(body.by ?? '').trim().slice(0, 80) || 'Scanner';
  const now = new Date().toISOString();

  const patch =
    body.action === 'resolve'
      ? { ask_answer: clean(body.answer), ask_answered_by: by, ask_answered_at: now }
      : (() => {
          const note = clean(body.ask_note);
          return { ask_note: note, ask_note_by: note ? by : null, ask_note_at: note ? now : null, ask_answer: null, ask_answered_by: null, ask_answered_at: null };
        })();

  const supabase = createServerSupabaseClient();
  const { data, error } = await supabase
    .from('cert_registrants')
    .update(patch)
    .eq('id', String(body.registrant_id))
    .eq('course_id', s.course.id)
    .select('id, ask_note, ask_answer, ask_answered_by, ask_answered_at')
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Person not found for this event' }, { status: 404 });
  const done = !!data.ask_answered_at && !!data.ask_note;
  return NextResponse.json({
    ok: true,
    id: data.id,
    ask_note: done ? null : data.ask_note,
    ask_done: done ? { question: data.ask_note, answer: data.ask_answer, by: data.ask_answered_by } : null,
  });
}
