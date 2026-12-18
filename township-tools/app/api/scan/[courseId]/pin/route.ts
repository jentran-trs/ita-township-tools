import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { eventKey, requireScanSession } from '@/lib/badges/scan-session';
import { decryptPin } from '@/lib/badges/pin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// GET — the event PIN (null if none) and the event link's key, for the
// scanner's Share screen. Only for a device that is already unlocked.
export async function GET(_req: Request, { params }: { params: { courseId: string } }) {
  const s = await requireScanSession(params.courseId);
  if (s.error) return s.error;
  const supabase = createServerSupabaseClient();
  const { data } = await supabase.from('cert_courses').select('scanner_pin_enc').eq('id', s.course.id).maybeSingle();
  return NextResponse.json({ pin: s.course.scanner_pin_hash ? decryptPin(s.course.id, data?.scanner_pin_enc) : null, key: eventKey(s.course.id) }, { headers: { 'Cache-Control': 'no-store' } });
}
