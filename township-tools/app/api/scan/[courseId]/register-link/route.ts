import { NextResponse } from 'next/server';
import { registerUrl, requireScanSession } from '@/lib/badges/scan-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// GET — the walk-in sign-up link (for its QR code), for a phone unlocked with the event PIN.
export async function GET(req: Request, { params }: { params: { courseId: string } }) {
  const s = await requireScanSession(params.courseId);
  if (s.error) return s.error;
  return NextResponse.json({ url: registerUrl(new URL(req.url).origin, s.course.id) }, { headers: { 'Cache-Control': 'no-store' } });
}
