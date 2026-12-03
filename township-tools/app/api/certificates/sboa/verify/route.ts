import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { createServerSupabaseClient } from '@/lib/supabase';
import {
  MAX_CODE_ATTEMPTS,
  hashCode,
  normEmail,
  readVerifiedEmails,
  setVerifiedEmails,
} from '@/lib/certificates/sboa-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// POST { credential_id, code } — public. Checks the code sent to that
// certificate's email; on success this browser may tick certificates issued
// to that address (signed cookie).
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const credentialId = typeof body?.credential_id === 'string' ? body.credential_id : '';
  const code = (typeof body?.code === 'string' ? body.code : '').replace(/\D/g, '');
  if (code.length !== 6) return NextResponse.json({ error: 'Enter the 6-digit code from the email.' }, { status: 400 });

  const supabase = createServerSupabaseClient();
  const { data: cert } = await supabase
    .from('certificates')
    .select('attendee_email, status')
    .eq('credential_id', credentialId)
    .maybeSingle();
  const email = normEmail(cert?.attendee_email);
  if (!cert || cert.status !== 'active' || !email) {
    return NextResponse.json({ error: 'Certificate not found' }, { status: 404 });
  }

  const { data: row } = await supabase
    .from('cert_email_codes')
    .select('id, code_hash, expires_at, attempts, used_at')
    .eq('email', email)
    .is('used_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!row || new Date(row.expires_at).getTime() < Date.now()) {
    return NextResponse.json({ error: 'That code has expired. Send a new one.' }, { status: 400 });
  }
  if (row.attempts >= MAX_CODE_ATTEMPTS) {
    return NextResponse.json({ error: 'Too many tries. Send a new code.' }, { status: 400 });
  }
  const expected = Buffer.from(row.code_hash);
  const got = Buffer.from(hashCode(email, code));
  if (expected.length !== got.length || !crypto.timingSafeEqual(expected, got)) {
    await supabase.from('cert_email_codes').update({ attempts: row.attempts + 1 }).eq('id', row.id);
    return NextResponse.json({ error: "That code isn't right. Check the email and try again." }, { status: 400 });
  }
  await supabase.from('cert_email_codes').update({ used_at: new Date().toISOString() }).eq('id', row.id);

  const res = NextResponse.json({ ok: true, email });
  setVerifiedEmails(res, [...readVerifiedEmails(), email]);
  return res;
}
