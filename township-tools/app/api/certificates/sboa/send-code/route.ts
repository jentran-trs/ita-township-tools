import { NextResponse } from 'next/server';
import { Resend } from 'resend';
import { createServerSupabaseClient } from '@/lib/supabase';
import {
  CODE_TTL_MINUTES,
  MAX_CODES_PER_HOUR,
  hashCode,
  maskEmail,
  newCode,
  normEmail,
} from '@/lib/certificates/sboa-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// POST { credential_id } — public. Emails a 6-digit code to the address on
// that certificate (never to an address the caller types), so only the
// person who gets that email can tick "Uploaded to SBOA".
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const credentialId = typeof body?.credential_id === 'string' ? body.credential_id : '';
  const supabase = createServerSupabaseClient();
  const { data: cert } = await supabase
    .from('certificates')
    .select('attendee_email, attendee_first, status')
    .eq('credential_id', credentialId)
    .maybeSingle();
  if (!cert || cert.status !== 'active') return NextResponse.json({ error: 'Certificate not found' }, { status: 404 });
  const email = normEmail(cert.attendee_email);
  if (!email || !email.includes('@')) {
    return NextResponse.json(
      { error: 'There is no email address on this certificate. Please contact registration@ita-in.org.' },
      { status: 400 }
    );
  }

  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count } = await supabase
    .from('cert_email_codes')
    .select('id', { count: 'exact', head: true })
    .eq('email', email)
    .gte('created_at', hourAgo);
  if ((count || 0) >= MAX_CODES_PER_HOUR) {
    return NextResponse.json({ error: 'Too many codes sent. Please wait an hour and try again.' }, { status: 429 });
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return NextResponse.json({ error: 'Email is not set up yet. Please try again later.' }, { status: 500 });

  const code = newCode();
  const { error: insErr } = await supabase.from('cert_email_codes').insert({
    email,
    code_hash: hashCode(email, code),
    expires_at: new Date(Date.now() + CODE_TTL_MINUTES * 60 * 1000).toISOString(),
  });
  if (insErr) return NextResponse.json({ error: insErr.message }, { status: 500 });

  const from =
    process.env.CERT_CODE_FROM_EMAIL || process.env.DIGEST_FROM_EMAIL || 'Township Tools <onboarding@resend.dev>';
  const result = await new Resend(apiKey).emails.send({
    from,
    to: email,
    subject: `Your ITA certificate code: ${code}`,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1f2937;line-height:1.5">
      <p>Hi${cert.attendee_first ? ` ${escapeHtml(cert.attendee_first)}` : ''},</p>
      <p>Your code for the Indiana Township Association certificate page is:</p>
      <p style="font-size:30px;font-weight:bold;letter-spacing:6px;color:#1B2E5B;margin:12px 0">${code}</p>
      <p>Enter it on the page to keep track of the certificates you've uploaded to the State Board of Accounts. It expires in ${CODE_TTL_MINUTES} minutes.</p>
      <p style="color:#6b7280;font-size:13px">If you didn't ask for this code, you can ignore this email. Questions? Email registration@ita-in.org.</p>
    </div>`,
  });
  if ((result as any)?.error) {
    return NextResponse.json({ error: 'We could not send the email. Please try again later.' }, { status: 500 });
  }
  return NextResponse.json({ sent_to: maskEmail(email) });
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
