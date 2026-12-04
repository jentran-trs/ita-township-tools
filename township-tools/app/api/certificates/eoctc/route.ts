import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// POST { credential_ids, filed, email? | first?+last? } — public. The attendee
// ticks "I filed my EOCTC form" for a year on the lookup page; it's saved on
// that year's certificates (certificates.sboa_uploaded_at). Self-reported
// checklist, no account: the caller sends the email (or first + last name)
// they looked the certificates up with, and each certificate has to match it.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const email = (typeof body?.email === 'string' ? body.email : '').trim().toLowerCase();
  const first = (typeof body?.first === 'string' ? body.first : '').trim().toLowerCase();
  const last = (typeof body?.last === 'string' ? body.last : '').trim().toLowerCase();
  const ids: string[] = Array.isArray(body?.credential_ids)
    ? body.credential_ids.filter((x: unknown) => typeof x === 'string').slice(0, 200)
    : [];
  if (!ids.length || (!email && !(first && last))) {
    return NextResponse.json({ error: 'Nothing to save' }, { status: 400 });
  }

  const supabase = createServerSupabaseClient();
  const { data: certs, error: readErr } = await supabase
    .from('certificates')
    .select('id, credential_id, attendee_email, attendee_first, attendee_last, status')
    .in('credential_id', ids);
  if (readErr) return NextResponse.json({ error: readErr.message }, { status: 500 });

  const lc = (s: string | null) => (s || '').trim().toLowerCase();
  const matched = (certs || []).filter(
    (c) =>
      c.status === 'active' &&
      ((!!email && lc(c.attendee_email) === email) ||
        (!!first && !!last && lc(c.attendee_first) === first && lc(c.attendee_last) === last))
  );
  if (!matched.length) return NextResponse.json({ error: 'Certificates not found' }, { status: 404 });

  const sboa_uploaded_at = body?.filed ? new Date().toISOString() : null;
  const { error } = await supabase
    .from('certificates')
    .update({ sboa_uploaded_at })
    .in('id', matched.map((c) => c.id));
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ sboa_uploaded_at, credential_ids: matched.map((c) => c.credential_id) });
}
