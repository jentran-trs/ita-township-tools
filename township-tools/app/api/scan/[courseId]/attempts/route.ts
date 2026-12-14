import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { requireScanSession } from '@/lib/badges/scan-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cut = (v: unknown, n: number) => (v == null ? null : String(v).slice(0, n) || null);

// POST { attempts: [...] } — the scanner's backlog (v63): every result it
// showed, saved even when no check-in/out was recorded. Idempotent on client_id.
export async function POST(req: Request, { params }: { params: { courseId: string } }) {
  const s = await requireScanSession(params.courseId);
  if (s.error) return s.error;
  const { course } = s;
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const list: any[] = Array.isArray(body?.attempts) ? body.attempts.slice(0, 1000) : [];
  if (!list.length) return NextResponse.json({ ok: true, accepted: [] });
  const supabase = createServerSupabaseClient();

  // Only link to people on this event's list (walk-ins not uploaded yet keep the name only).
  const ids = Array.from(new Set(list.map((a) => a?.registrant_id).filter((id) => UUID.test(String(id)))));
  const known = new Set<string>();
  if (ids.length) {
    const { data } = await supabase.from('cert_registrants').select('id').eq('course_id', course.id).in('id', ids);
    (data || []).forEach((r: any) => known.add(r.id));
  }
  const rows = list
    .filter((a) => a?.client_id && a?.title)
    .map((a) => {
      const at = new Date(a.attempted_at);
      const when = isNaN(at.getTime()) || at.getTime() > Date.now() + 5 * 60_000 ? new Date() : at;
      return {
        client_id: String(a.client_id).slice(0, 80),
        course_id: course.id,
        registrant_id: known.has(a.registrant_id) ? a.registrant_id : null,
        person_name: cut(a.person_name, 160),
        mode: cut(a.mode, 20),
        kind: cut(a.kind, 20),
        title: String(a.title).slice(0, 300),
        detail: cut(a.detail, 1000),
        recorded: !!a.recorded,
        attempted_at: when.toISOString(),
        device_label: cut(a.device_label, 80),
        device: cut(a.device, 80),
      };
    });
  if (rows.length) {
    const { error } = await supabase.from('cert_scan_attempts').upsert(rows, { onConflict: 'client_id', ignoreDuplicates: true });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, accepted: list.map((a) => a?.client_id).filter(Boolean) });
}
