import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { requireSuperadmin } from '@/lib/auth/superadmin';
import { loadCourseAttendance, AttendanceRow } from '@/lib/badges/admin-attendance';
import { buildCredentialId, generateUniqueCredentialId } from '@/lib/certificates/credential-id';
import { recipientKey } from '@/lib/certificates/xlsx-import';

export const runtime = 'nodejs';
export const maxDuration = 60;

type Eligibility = { eligible: boolean; reason?: string; hold: boolean };

// Who gets a certificate from badge attendance:
//  - Checked in and out every day → full course hours.
//  - Course has hours per day (v38) → the hours for each day they checked
//    in and out, as long as no day is half-done (in without out).
//  - Partial credit entered by Jen with more than 0 hours → those hours.
//  - Anyone Jen chooses to "Issue anyway" after checking them herself.
//  - Everyone else is held, with the reasons shown. Nobody without an email
//    can look a certificate up, so they're held until an email is added.
// People who still owe are issued with a PAYMENT HOLD: the certificate shows
// in the public lookup but can't be downloaded until the payment is recorded.
function eligibility(r: AttendanceRow, forced: Set<string>): Eligibility {
  const hold = r.payment_status === 'due';
  if (r.certificate_id) return { eligible: false, reason: 'Already issued', hold };
  if (r.no_certificate) return { eligible: false, reason: 'No certificate for this type', hold };
  if (!r.email) return { eligible: false, reason: 'No email address', hold };
  if (r.day_hours) {
    return r.credit_hours > 0
      ? { eligible: true, hold }
      : { eligible: false, reason: 'Partial credit is 0 hours', hold };
  }
  if (r.attendance_complete || forced.has(r.id)) return { eligible: true, hold };
  const attendanceReasons = r.reasons.filter((x) => !x.startsWith('Payment'));
  return {
    eligible: false,
    reason: r.status === 'cancelled' ? 'Cancelled' : r.status === 'no_show' ? 'No show' : attendanceReasons.join('; ') || 'Needs review',
    hold,
  };
}

function hoursFor(r: AttendanceRow, courseHours: number) {
  return r.cert_hours_override ?? courseHours;
}

// GET — preview: who would get a certificate and who is held back, and why.
export async function GET(_req: Request, { params }: { params: { courseId: string } }) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  const data = await loadCourseAttendance(params.courseId);
  if (!data) return NextResponse.json({ error: 'Course not found' }, { status: 404 });
  const courseHours = Number(data.course.hours);
  const none = new Set<string>();
  // Sponsors, speakers, ITA staff and event support aren't listed at all.
  const skipped = data.rows.filter((r) => r.no_certificate && !r.certificate_id);
  // Hours on certificates already issued, to spot the ones that changed since
  // (check-in/out times added or fixed, Mark reviewed, payment recorded…).
  const certIds = data.rows.map((r) => r.certificate_id).filter(Boolean) as string[];
  const onCert = new Map<string, { hours: number; hold: boolean }>();
  for (let i = 0; i < certIds.length; i += 200) {
    const { data: certs } = await createServerSupabaseClient()
      .from('certificates')
      .select('id, hours_override, payment_hold')
      .in('id', certIds.slice(i, i + 200));
    (certs || []).forEach((c: any) =>
      onCert.set(c.id, { hours: c.hours_override != null ? Number(c.hours_override) : courseHours, hold: !!c.payment_hold })
    );
  }
  const rows = data.rows.filter((r) => !r.no_certificate || r.certificate_id).map((r) => {
    const cur = r.certificate_id ? onCert.get(r.certificate_id) : undefined;
    const now = hoursFor(r, courseHours);
    return {
    id: r.id,
    name: `${r.first_name} ${r.last_name}`,
    credit_hours: now,
    cert_hours: cur ? cur.hours : null,
    cert_changed: !!cur && (Math.abs(cur.hours - now) > 0.001 || cur.hold !== (r.payment_status === 'due')),
    partial: r.cert_hours_override != null,
    issued: !!r.certificate_id,
    has_email: !!r.email,
    payment_due: r.payment_status === 'due',
    ...eligibility(r, none),
  };
  });
  return NextResponse.json({ course_hours: courseHours, rows, no_certificate: skipped.length });
}

// POST — issue certificates to everyone eligible. Safe to run again after
// fixing reviews: people who already have one are skipped. If someone already
// has an active certificate for this course from the spreadsheet import, it
// is linked (and given their partial hours) instead of duplicated.
export async function POST(req: Request, { params }: { params: { courseId: string } }) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  const data = await loadCourseAttendance(params.courseId);
  if (!data) return NextResponse.json({ error: 'Course not found' }, { status: 404 });
  const { course } = data;
  const supabase = createServerSupabaseClient();
  let forced = new Set<string>();
  let updateOnly = false;
  try {
    const body = await req.json();
    if (Array.isArray(body?.force_ids)) forced = new Set(body.force_ids.map(String));
    // { update_only: true }: just bring issued certificates up to date.
    updateOnly = body?.update_only === true;
  } catch {
    // No body: issue only the people who are ready.
  }

  // Keep already-issued certificates in step with partial credit edited later.
  // ...and with payment recorded since.
  let updated = 0;
  for (const r of data.rows.filter((x) => x.certificate_id)) {
    const { error } = await supabase
      .from('certificates')
      .update({ hours_override: r.cert_hours_override, payment_hold: r.payment_status === 'due' })
      .eq('id', r.certificate_id!);
    if (!error) updated += 1;
  }
  if (updateOnly) return NextResponse.json({ ok: true, updated });

  const targets = data.rows.filter((r) => eligibility(r, forced).eligible);
  if (!targets.length) return NextResponse.json({ ok: true, issued: 0, linked: 0, failed: [] });

  const { data: existing } = await supabase
    .from('certificates')
    .select('id, attendee_email, attendee_first, attendee_last')
    .eq('course_id', course.id)
    .eq('status', 'active');
  const existingByKey = new Map(
    (existing || []).map((c: any) => [recipientKey(c.attendee_email, c.attendee_first, c.attendee_last), c.id])
  );

  let issued = 0;
  let linked = 0;
  let onHold = 0;
  const failed: { name: string; reason: string }[] = [];

  for (const r of targets) {
    const hoursOverride = r.cert_hours_override;
    const paymentHold = r.payment_status === 'due';
    const existingId = existingByKey.get(recipientKey(r.email, r.first_name, r.last_name));
    let certId = existingId as string | undefined;

    if (certId) {
      const { error } = await supabase
        .from('certificates')
        .update({ hours_override: hoursOverride, payment_hold: paymentHold })
        .eq('id', certId);
      if (error) {
        failed.push({ name: `${r.first_name} ${r.last_name}`, reason: error.message });
        continue;
      }
      linked += 1;
    } else {
      let credentialId: string;
      try {
        credentialId = await generateUniqueCredentialId(course.course_id, async (candidate) => {
          const { data: hit } = await supabase.from('certificates').select('id').eq('credential_id', candidate).maybeSingle();
          return !!hit;
        });
      } catch {
        credentialId = buildCredentialId(course.course_id);
      }
      const { data: row, error } = await supabase
        .from('certificates')
        .insert({
          credential_id: credentialId,
          course_id: course.id,
          attendee_first: r.first_name,
          attendee_last: r.last_name,
          attendee_email: r.email,
          attendee_township: r.township,
          attendee_county: r.county,
          status: 'active',
          hours_override: hoursOverride,
          payment_hold: paymentHold,
        })
        .select('id')
        .single();
      if (error || !row) {
        failed.push({ name: `${r.first_name} ${r.last_name}`, reason: error?.message || 'Insert failed' });
        continue;
      }
      certId = row.id;
      issued += 1;
    }
    if (paymentHold) onHold += 1;
    await supabase.from('cert_registrants').update({ certificate_id: certId }).eq('id', r.id);
  }

  return NextResponse.json({ ok: true, issued, linked, on_hold: onHold, failed });
}
