import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { pinMatches } from '@/lib/badges/pin';
import { isEventKey, setSessionCookie } from '@/lib/badges/scan-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// POST { key?, pin? } — unlock this event's staff screens on this device.
// With no PIN set, the event link's key is enough. With a PIN, the PIN is needed.
export async function POST(req: Request, { params }: { params: { courseId: string } }) {
  let pin = '';
  let key = '';
  try {
    const body = await req.json();
    pin = String(body.pin || '').trim();
    key = String(body.key || '').trim();
  } catch {}

  const supabase = createServerSupabaseClient();
  const { data: course } = await supabase
    .from('cert_courses')
    .select('id, badge_checkin_enabled, scanner_pin_hash, scanner_pin_version')
    .eq('id', params.courseId)
    .maybeSingle();
  if (!course) return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  if (!course.badge_checkin_enabled) {
    return NextResponse.json({ error: 'Check-in is turned off for this event' }, { status: 409 });
  }
  if (course.scanner_pin_hash) {
    if (!pin) return NextResponse.json({ error: 'Enter the event PIN', code: 'pin' }, { status: 401 });
    if (!pinMatches(course.id, pin, course.scanner_pin_hash)) {
      // Slow down guessing.
      await new Promise((r) => setTimeout(r, 800));
      return NextResponse.json({ error: 'Wrong PIN', code: 'pin' }, { status: 401 });
    }
  } else if (!isEventKey(course.id, key)) {
    await new Promise((r) => setTimeout(r, 400));
    return NextResponse.json({ error: 'Open the event link from ITA to use this page.', code: 'link' }, { status: 401 });
  }

  const res = NextResponse.json({ ok: true });
  setSessionCookie(res, course.id, course.scanner_pin_version || 0);
  return res;
}
