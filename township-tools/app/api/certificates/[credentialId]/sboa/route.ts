import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { normEmail, readVerifiedEmails } from '@/lib/certificates/sboa-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteParams = { params: { credentialId: string } };

// POST { uploaded: boolean } — public. The attendee ticks "Uploaded to SBOA"
// on the lookup page. Self-reported checklist, no account: this browser must
// have confirmed the certificate's email with a one-time code first.
export async function POST(req: Request, { params }: RouteParams) {
  const body = await req.json().catch(() => ({}));
  const supabase = createServerSupabaseClient();
  const { data: cert } = await supabase
    .from('certificates')
    .select('id, attendee_email, status')
    .eq('credential_id', params.credentialId)
    .maybeSingle();
  if (!cert || cert.status !== 'active') return NextResponse.json({ error: 'Certificate not found' }, { status: 404 });
  const email = normEmail(cert.attendee_email);
  if (!email || !readVerifiedEmails().includes(email)) {
    return NextResponse.json({ error: 'verify_email', message: 'Confirm your email first.' }, { status: 401 });
  }

  const sboa_uploaded_at = body?.uploaded ? new Date().toISOString() : null;
  const { error } = await supabase.from('certificates').update({ sboa_uploaded_at }).eq('id', cert.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ sboa_uploaded_at });
}
