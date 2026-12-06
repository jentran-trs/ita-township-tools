import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { requireSuperadmin } from '@/lib/auth/superadmin';
import { adminName } from '@/lib/badges/admin-name';
import { setBadgesPrinted, setBlankBadgesPrinted } from '@/lib/badges/print-data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// PATCH { ids, printed } — mark these badges printed (or not printed yet), v54.
// Same as the PIN print page's PATCH /api/scan/[courseId]/badges.
export async function PATCH(req: Request, { params }: { params: { courseId: string } }) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  const b = await req.json().catch(() => null);
  // { blank: 'attendee' | 'sponsor', printed, sheets } — blank badges (v55).
  if ((b?.blank === 'attendee' || b?.blank === 'sponsor') && typeof b.printed === 'boolean') {
    const r = await setBlankBadgesPrinted(createServerSupabaseClient(), params.courseId, b.blank, b.printed, Number(b.sheets) || 1, await adminName());
    if (r.error) return NextResponse.json({ error: r.error.message }, { status: 500 });
    return NextResponse.json({ ok: true, blankPrinted: r.value });
  }
  if (!Array.isArray(b?.ids) || typeof b.printed !== 'boolean') return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  const r = await setBadgesPrinted(createServerSupabaseClient(), params.courseId, b.ids, b.printed, await adminName());
  if (r.error) return NextResponse.json({ error: r.error.message }, { status: 500 });
  return NextResponse.json({ ok: true, count: r.count });
}
