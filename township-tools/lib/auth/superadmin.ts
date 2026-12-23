import crypto from 'crypto';
import { cookies } from 'next/headers';
import { auth, clerkClient } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';

// Shared password for path 1. There is deliberately no default: when
// CV_SUPERADMIN_PASSWORD is unset or empty, the password path is refused (both
// new logins and existing cookies) and only the Clerk path below works.
function configuredPassword(): string | null {
  return process.env.CV_SUPERADMIN_PASSWORD || null;
}

export const COOKIE_NAME = 'cv_superadmin';
export const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function tokenForPassword(input: string): string | null {
  const password = configuredPassword();
  if (!password || input !== password) return null;
  return sha256Hex(password);
}

// Path 1: password cookie. Set after the user enters the shared password on
// /admin/contact-verification. Sync — reads cookies() directly.
// The cookie is the hash of the password, so changing the password invalidates
// every cookie issued for the old one.
export function isSuperadminFromCookies(): boolean {
  const tok = cookies().get(COOKIE_NAME)?.value;
  const password = configuredPassword();
  if (!tok || !password) return false;
  const expected = sha256Hex(password);
  if (tok.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(tok, 'utf8'), Buffer.from(expected, 'utf8'));
  } catch {
    return false;
  }
}

// Path 2: Clerk user-level role. Grants superadmin to any Clerk user whose
// privateMetadata is `{ "role": "superadmin" }`. Set this in the Clerk
// dashboard under Users → pick a user → Edit → Private metadata.
// Private (not public) metadata is used so the role isn't exposed to the
// client — it's only readable server-side via clerkClient.
export async function isSuperadminViaClerk(): Promise<boolean> {
  try {
    const authData = await auth();
    if (!authData?.userId) return false;
    const client = await clerkClient();
    const user = await client.users.getUser(authData.userId);
    return user.privateMetadata?.role === 'superadmin';
  } catch {
    return false;
  }
}

// Combined: superadmin if EITHER path grants it. Used by the auth GET endpoint
// to tell the frontend whether to reveal superadmin UI, and by route guards.
export async function isSuperadmin(): Promise<boolean> {
  if (isSuperadminFromCookies()) return true;
  return await isSuperadminViaClerk();
}

// Server-side route guard. Use as:
//   const sErr = await requireSuperadmin();
//   if (sErr) return sErr;
export async function requireSuperadmin(): Promise<NextResponse | null> {
  if (await isSuperadmin()) return null;
  return NextResponse.json({ error: 'Superadmin access required' }, { status: 403 });
}
