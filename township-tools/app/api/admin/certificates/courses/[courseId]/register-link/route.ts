import { NextResponse } from 'next/server';
import { requireSuperadmin } from '@/lib/auth/superadmin';
import { registerUrl } from '@/lib/badges/scan-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// GET — the walk-in sign-up link for this event, for the QR code on the Setup tab.
export async function GET(req: Request, { params }: { params: { courseId: string } }) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  return NextResponse.json({ url: registerUrl(new URL(req.url).origin, params.courseId) }, { headers: { 'Cache-Control': 'no-store' } });
}
