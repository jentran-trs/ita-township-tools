import { NextResponse } from 'next/server';
import { requireSuperadmin } from '@/lib/auth/superadmin';
import { eventUrl } from '@/lib/badges/scan-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// GET — the one link for this event's staff (check-in desk, self check-in tablet, printing).
export async function GET(req: Request, { params }: { params: { courseId: string } }) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  return NextResponse.json({ url: eventUrl(new URL(req.url).origin, params.courseId) }, { headers: { 'Cache-Control': 'no-store' } });
}
