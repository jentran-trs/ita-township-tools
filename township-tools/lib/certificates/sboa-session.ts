import crypto from 'crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

// "Uploaded to SBOA" checklist on the public certificate lookup. No accounts:
// the attendee confirms an email address with a one-time code, and this
// browser gets a signed httpOnly cookie listing the confirmed addresses.
// Only certificates issued to one of those addresses can be ticked.

const COOKIE = 'tt_cert_verified';
const MAX_AGE_SECONDS = 60 * 60 * 24 * 180; // remembered on this device for ~6 months
export const CODE_TTL_MINUTES = 15;
export const MAX_CODE_ATTEMPTS = 5;
export const MAX_CODES_PER_HOUR = 5;

function secret(): string {
  const s = process.env.SCANNER_SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!s) throw new Error('No session secret configured');
  return s;
}

function sign(payload: string) {
  return crypto.createHmac('sha256', secret()).update(`cert-sboa:${payload}`).digest('base64url');
}

export function normEmail(e: string | null | undefined) {
  return (e || '').trim().toLowerCase();
}

export function hashCode(email: string, code: string) {
  return crypto.createHmac('sha256', secret()).update(`cert-code:${normEmail(email)}:${code}`).digest('hex');
}

export function newCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

export function maskEmail(email: string) {
  const [user, domain] = normEmail(email).split('@');
  if (!domain) return email;
  return `${user.slice(0, 1)}${'*'.repeat(Math.max(2, Math.min(6, user.length - 1)))}@${domain}`;
}

// Confirmed email addresses for this browser (empty when none or tampered/expired).
export function readVerifiedEmails(): string[] {
  const raw = cookies().get(COOKIE)?.value;
  if (!raw) return [];
  const i = raw.lastIndexOf('.');
  if (i < 0) return [];
  const payload = raw.slice(0, i);
  const sig = raw.slice(i + 1);
  const expected = sign(payload);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return [];
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof data?.exp !== 'number' || data.exp < Date.now() / 1000) return [];
    return Array.isArray(data.emails) ? data.emails.map(normEmail).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function setVerifiedEmails(res: NextResponse, emails: string[]) {
  const unique = Array.from(new Set(emails.map(normEmail).filter(Boolean))).slice(-10);
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS;
  const payload = Buffer.from(JSON.stringify({ emails: unique, exp })).toString('base64url');
  res.cookies.set(COOKIE, `${payload}.${sign(payload)}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/certificates',
    maxAge: MAX_AGE_SECONDS,
  });
}
