import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { requireScanSession } from '@/lib/badges/scan-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// POST — "Someone else will pay for them" from the scanner (v58). Event PIN only.
// Body: { registrant_id, payer_id, by }  (payer_id null clears it)
// The payer must be someone else on this event's list.
export async function POST(req: Request, { params }: { params: { courseId: string } }) {
  const s = await requireScanSession(params.courseId);
  if (s.error) return s.error;
  const body = await req.json().catch(() => null);
  const id = String(body?.registrant_id || '');
  const payer = body?.payer_id ? String(body.payer_id) : null;
  if (!id) return NextResponse.json({ error: 'Missing person' }, { status: 400 });
  if (payer === id) return NextResponse.json({ error: 'Pick someone else to pay' }, { status: 400 });

  const supabase = createServerSupabaseClient();
  if (payer) {
    const { data: p } = await supabase.from('cert_registrants').select('id').eq('id', payer).eq('course_id', s.course.id).maybeSingle();
    if (!p) return NextResponse.json({ error: 'That person isn’t on this event’s list' }, { status: 404 });
  }
  const { data, error } = await supabase
    .from('cert_registrants')
    .update({ paid_by_id: payer, paid_by_set_by: payer ? String(body?.by || 'Scanner').slice(0, 80) : null })
    .eq('id', id)
    .eq('course_id', s.course.id)
    .select('id, paid_by_id')
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Person not found for this event' }, { status: 404 });
  return NextResponse.json({ ok: true, id: data.id, paid_by_id: data.paid_by_id });
}
