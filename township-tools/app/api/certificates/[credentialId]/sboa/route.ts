import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteParams = { params: { credentialId: string } };

// POST { uploaded: boolean, email? | first?+last? } — public. The attendee
// ticks "Uploaded to SBOA" on the lookup page. Self-reported checklist, so no
// account: the caller must send the same email (or first + last name) they
// looked the certificate up with, and it has to match the certificate.
export async function POST(req: Request, { params }: RouteParams) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }
  const email = (typeof body?.email === 'string' ? body.email : '').toLowerCase().trim();
  const first = (typeof body?.first === 'string' ? body.first : '').trim().toLowerCase();
  const last = (typeof body?.last === 'string' ? body.last : '').trim().toLowerCase();

  const supabase = createServerSupabaseClient();
  const { data: cert } = await supabase
    .from('certificates')
    .select('id, attendee_email, attendee_first, attendee_last, status')
    .eq('credential_id', params.credentialId)
    .maybeSingle();
  const matches =
    !!cert &&
    cert.status === 'active' &&
    ((email && (cert.attendee_email || '').toLowerCase().trim() === email) ||
      (first &&
        last &&
        (cert.attendee_first || '').trim().toLowerCase() === first &&
        (cert.attendee_last || '').trim().toLowerCase() === last));
  if (!matches) return NextResponse.json({ error: 'Certificate not found' }, { status: 404 });

  const sboa_uploaded_at = body?.uploaded ? new Date().toISOString() : null;
  const { error } = await supabase.from('certificates').update({ sboa_uploaded_at }).eq('id', cert!.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ sboa_uploaded_at });
}
