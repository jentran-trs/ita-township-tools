import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { requireSuperadmin } from '@/lib/auth/superadmin';
import {
  AttendeeFileInfo,
  AttendeeRow,
  findInFileDuplicates,
  parseAttendeeFile,
  mergeBalances,
  recipientKey,
} from '@/lib/certificates/xlsx-import';
import { generateBadgeToken } from '@/lib/badges/token';
import { assignBadgeNumbers } from '@/lib/badges/badge-numbers';

export const runtime = 'nodejs';
export const maxDuration = 60;

type RouteParams = { params: { courseId: string } };

type ParsedRow = AttendeeRow & {
  inFileDuplicate: boolean;
  alreadyRegistered: boolean;
};

// POST multipart/form-data — import the AMO Excel registration list as badge
// registrants for a course. Same file format as the certificate import.
//   file  File                  xlsx or csv
//   mode  'preview' | 'commit'
// Existing registrants (same email + first + last) are updated in place so
// their badge_token — and any badge already printed — keeps working.
// Only columns the file has are updated (a file without Title doesn't blank titles).
// An AMO event Financial Report (Fees / Net Cost / Paid / Balance) only
// updates balances of people already on the list: nobody is added and no
// names or details change.
export async function POST(req: Request, { params }: RouteParams) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;

  const form = await req.formData();
  // One file, or the AMO attendee list and the Financial Report together.
  const files = form.getAll('file').filter((f): f is File => typeof f === 'object' && !!f && 'arrayBuffer' in f).slice(0, 2);
  const mode = (form.get('mode') as string | null) || 'preview';
  if (!files.length) return NextResponse.json({ error: 'file is required' }, { status: 400 });
  if (!['preview', 'commit'].includes(mode)) {
    return NextResponse.json({ error: 'mode must be preview or commit' }, { status: 400 });
  }

  const supabase = createServerSupabaseClient();
  const { data: course, error: courseErr } = await supabase
    .from('cert_courses')
    .select('id, course_id, name')
    .eq('id', params.courseId)
    .maybeSingle();
  if (courseErr) return NextResponse.json({ error: courseErr.message }, { status: 500 });
  if (!course) return NextResponse.json({ error: 'Course not found' }, { status: 404 });

  let parsed: AttendeeRow[];
  let info: AttendeeFileInfo;
  // Both AMO files: the attendee list adds/updates people, the Financial
  // Report gives each of them their balance (matched by Attendee ID).
  let merged: { report: string; matched: number; unmatched: { first: string; last: string; email: string }[] } | null = null;
  try {
    const read = await Promise.all(
      files.map(async (f) => ({ name: f.name, ...(await parseAttendeeFile(Buffer.from(await f.arrayBuffer()), f.name)) }))
    );
    if (read.length === 2) {
      const report = read.find((x) => x.info.financialReport);
      const list = read.find((x) => x !== report);
      if (!report || !list || list.info.financialReport) {
        return NextResponse.json(
          { error: 'Choose two files: the AMO attendee list and the event Financial Report.' },
          { status: 400 }
        );
      }
      const m = mergeBalances(list.rows, report.rows);
      parsed = list.rows;
      info = { ...list.info, hasBalance: true, financialReport: false };
      merged = {
        report: report.name,
        matched: m.matched,
        unmatched: m.unmatched.map((r) => ({ first: r.first, last: r.last, email: r.email })),
      };
    } else {
      ({ rows: parsed, info } = read[0]);
    }
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Failed to parse file' }, { status: 400 });
  }

  const { data: existing, error: exErr } = await supabase
    .from('cert_registrants')
    .select('id, email, first_name, last_name, payment_status, payment_method, edited_at, original_key')
    .eq('course_id', course.id);
  if (exErr) return NextResponse.json({ error: exErr.message }, { status: 500 });
  const existingByKey = new Map<string, string>(
    (existing || []).map((r: any) => [recipientKey(r.email, r.first_name, r.last_name), r.id])
  );
  // People edited by hand are still found by how AMO knew them before the edit.
  (existing || []).forEach((r: any) => {
    if (r.original_key && !existingByKey.has(r.original_key)) existingByKey.set(r.original_key, r.id);
  });
  const existingById = new Map<string, any>((existing || []).map((r: any) => [r.id, r]));

  const inFile = findInFileDuplicates(parsed);
  const rows: ParsedRow[] = parsed.map((r, i) => ({
    ...r,
    inFileDuplicate: inFile.has(i),
    alreadyRegistered: existingByKey.has(recipientKey(r.email, r.first, r.last)),
  }));

  const summary = {
    total: rows.length,
    new: rows.filter((r) => !r.issues.length && !r.inFileDuplicate && !r.alreadyRegistered).length,
    alreadyRegistered: rows.filter((r) => r.alreadyRegistered).length,
    inFileDupes: rows.filter((r) => r.inFileDuplicate).length,
    missingFields: rows.filter((r) => r.issues.length > 0).length,
    missingTitle: rows.filter((r) => !r.title).length,
    balanceDue: rows.filter((r) => (r.balance_due ?? 0) > 0).length,
    // Financial Report: balances only. People in it who aren't on this list.
    balancesOnly: info.financialReport,
    notOnList: info.financialReport ? rows.filter((r) => !r.issues.length && !r.inFileDuplicate && !r.alreadyRegistered).length : 0,
    // Attendee list + Financial Report together: how many balances matched.
    merged,
  };

  if (mode === 'preview') {
    return NextResponse.json({ ok: true, mode: 'preview', course, rows, summary });
  }

  const toInsert: any[] = [];
  const skipped: { row_number: number; reason: string }[] = [];
  let updated = 0;

  for (const r of rows) {
    if (r.issues.length) {
      skipped.push({ row_number: r.row_number, reason: r.issues.join('; ') });
      continue;
    }
    if (r.inFileDuplicate) {
      skipped.push({ row_number: r.row_number, reason: 'Same person appears earlier in this file' });
      continue;
    }
    // Balance Due from AMO: $0 (or less) = paid, more = payment due. A
    // payment already taken at the door (check/card) or marked by an admin is
    // never undone by a later re-import that still shows a balance.
    const existingId0 = existingByKey.get(recipientKey(r.email, r.first, r.last));
    const prev = existingId0 ? existingById.get(existingId0) : null;
    const paidElsewhere = prev?.payment_status === 'paid' && prev?.payment_method && prev.payment_method !== 'amo';
    const payment =
      r.balance_due === null
        ? {}
        : r.balance_due <= 0
          ? { balance_due: r.balance_due, payment_status: 'paid', payment_method: paidElsewhere ? prev.payment_method : 'amo' }
          : paidElsewhere
            ? { balance_due: r.balance_due }
            : { balance_due: r.balance_due, payment_status: 'due', payment_method: null };
    const fields: Record<string, any> = {
      ...payment,
      first_name: r.first,
      last_name: r.last,
      email: r.email,
      // Only what the file has; a missing column leaves the saved value alone.
      ...(info.hasTitle ? { title: r.title } : {}),
      ...(info.hasRegistrantType ? { registrant_type: r.registrant_type } : {}),
      ...(info.hasPlace ? { organization: r.organization, township: r.township, county: r.county } : {}),
    };
    const existingId = existingByKey.get(recipientKey(r.email, r.first, r.last));
    // Financial Report: update the balance of people already on the list, nothing else.
    if (info.financialReport) {
      if (!existingId) {
        skipped.push({ row_number: r.row_number, reason: `${r.first} ${r.last} isn't on this event's list (import the attendee list to add them)` });
        continue;
      }
      if (Object.keys(payment).length) {
        const { error } = await supabase.from('cert_registrants').update(payment).eq('id', existingId);
        if (error) skipped.push({ row_number: r.row_number, reason: error.message });
        else updated += 1;
      }
      continue;
    }
    if (existingId) {
      // Edited by hand: keep those details; only balance/payment comes from AMO.
      const handEdited = !!existingById.get(existingId)?.edited_at;
      if (handEdited && !Object.keys(payment).length) {
        updated += 1;
        continue;
      }
      const { error } = await supabase.from('cert_registrants').update(handEdited ? payment : fields).eq('id', existingId);
      if (error) skipped.push({ row_number: r.row_number, reason: error.message });
      else updated += 1;
      continue;
    }
    toInsert.push({ ...fields, course_id: course.id, badge_token: generateBadgeToken() });
  }

  let inserted = 0;
  if (toInsert.length) {
    const { data, error } = await supabase.from('cert_registrants').insert(toInsert).select('id');
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    inserted = data?.length ?? 0;
  }
  // Badge numbers right away (last-name order; anyone new goes after the numbers
  // already given, so printed badges never change).
  if (inserted) await assignBadgeNumbers(supabase, course.id);

  // Anyone AMO now shows as paid gets their held certificate released.
  const { data: paidWithCert } = await supabase
    .from('cert_registrants')
    .select('certificate_id')
    .eq('course_id', course.id)
    .eq('payment_status', 'paid')
    .not('certificate_id', 'is', null);
  const certIds = (paidWithCert || []).map((r: any) => r.certificate_id).filter(Boolean);
  if (certIds.length) {
    await supabase.from('certificates').update({ payment_hold: false }).in('id', certIds).eq('payment_hold', true);
  }

  return NextResponse.json({
    ok: true,
    mode: 'commit',
    course,
    balancesOnly: info.financialReport,
    written: { inserted_count: inserted, updated_count: updated, skipped_count: skipped.length },
    skipped,
  });
}
