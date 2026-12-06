import { NextResponse } from 'next/server';
import { requireScanSession } from '@/lib/badges/scan-session';
import { loadBadgePrintData, setBadgesPrinted, setBlankBadgesPrinted } from '@/lib/badges/print-data';
import { createServerSupabaseClient } from '@/lib/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// GET — badges for printing, for whoever prints them (e.g. Lydia). Unlocked
// with the same event PIN as the scanner; no Township Tools login needed.
export async function GET(req: Request, { params }: { params: { courseId: string } }) {
  const s = await requireScanSession(params.courseId);
  if (s.error) return s.error;
  // ?from=251&to=260 prints just those badge numbers (e.g. late registrants).
  const url = new URL(req.url);
  const from = parseInt(url.searchParams.get('from') || '', 10) || null;
  const to = parseInt(url.searchParams.get('to') || '', 10) || null;
  // ?qr=client: send badge tokens; the print page draws the QR codes itself.
  const data = await loadBadgePrintData(params.courseId, [], { from, to }, { clientQr: url.searchParams.get('qr') === 'client' });
  if (!data) return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  return NextResponse.json(data);
}

// PATCH { ids, printed } — mark these badges printed (or not printed yet), v54.
export async function PATCH(req: Request, { params }: { params: { courseId: string } }) {
  const s = await requireScanSession(params.courseId);
  if (s.error) return s.error;
  const b = await req.json().catch(() => null);
  // { blank: 'attendee' | 'sponsor', printed, sheets } — blank badges (v55).
  if ((b?.blank === 'attendee' || b?.blank === 'sponsor') && typeof b.printed === 'boolean') {
    const r = await setBlankBadgesPrinted(createServerSupabaseClient(), s.course.id, b.blank, b.printed, Number(b.sheets) || 1, 'Print page');
    if (r.error) return NextResponse.json({ error: r.error.message }, { status: 500 });
    return NextResponse.json({ ok: true, blankPrinted: r.value });
  }
  if (!Array.isArray(b?.ids) || typeof b.printed !== 'boolean') return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  const r = await setBadgesPrinted(createServerSupabaseClient(), s.course.id, b.ids, b.printed, 'Print page');
  if (r.error) return NextResponse.json({ error: r.error.message }, { status: 500 });
  return NextResponse.json({ ok: true, count: r.count });
}
