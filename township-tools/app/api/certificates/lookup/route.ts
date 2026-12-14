import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../../lib/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isLikelyEmail(s: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

export async function POST(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ certificates: [] });
  }

  const email = (typeof body?.email === 'string' ? body.email : '').toLowerCase().trim();
  const first = (typeof body?.first === 'string' ? body.first : '').trim();
  const last = (typeof body?.last === 'string' ? body.last : '').trim();

  const supabase = createServerSupabaseClient();

  let query = supabase
    .from('certificates')
    // '*' so partial-credit hours_override is read when present (badge check-in
    // courses) without breaking if the column hasn't been migrated yet.
    .select('*')
    .eq('status', 'active')
    .order('issued_at', { ascending: false });

  // Look up by email, or by exact (case-insensitive) first + last name. Reject
  // insufficient/malformed input quietly with an empty result so we don't leak
  // which records exist — the caller renders the same empty state regardless.
  if (email) {
    if (!isLikelyEmail(email)) return NextResponse.json({ certificates: [] });
    query = query.eq('attendee_email', email);
  } else if (first && last) {
    query = query.ilike('attendee_first', first).ilike('attendee_last', last);
  } else {
    return NextResponse.json({ certificates: [] });
  }

  const { data: certs, error: certErr } = await query;
  if (certErr) return NextResponse.json({ error: certErr.message }, { status: 500 });

  if (!certs || certs.length === 0) {
    return NextResponse.json({ certificates: [] });
  }

  const courseIds = Array.from(new Set(certs.map((c) => c.course_id)));
  const [{ data: courses }, { data: sigs }] = await Promise.all([
    supabase.from('cert_courses').select('*').in('id', courseIds),
    supabase
      .from('cert_signatures')
      .select('*')
      .in('course_id', courseIds)
      .order('display_order', { ascending: true }),
  ]);

  const courseMap = new Map((courses || []).map((c: any) => [c.id, c]));

  // Badge check-in courses: days the person checked in but never checked out,
  // so the lookup can tell them those hours are missing and who to ask. Not
  // shown once the office reviewed them or typed their hours by hand.
  const missingOut = new Map<string, string[]>();
  const { data: regs } = await supabase
    .from('cert_registrants')
    .select('*')
    .in('certificate_id', certs.map((c) => c.id));
  const regIds = (regs || []).filter((r: any) => !r.reviewed_at && !r.day_hours).map((r: any) => r.id);
  if (regIds.length) {
    const { data: scans } = await supabase
      .from('cert_attendance_scans')
      .select('registrant_id, scan_date, direction, voided_at')
      .in('registrant_id', regIds);
    const byReg = new Map<string, { ins: Set<string>; outs: Set<string> }>();
    for (const sc of scans || []) {
      if (sc.voided_at) continue;
      const e = byReg.get(sc.registrant_id) || { ins: new Set<string>(), outs: new Set<string>() };
      (sc.direction === 'in' ? e.ins : e.outs).add(sc.scan_date);
      byReg.set(sc.registrant_id, e);
    }
    for (const r of regs || []) {
      const e = byReg.get(r.id);
      if (!e) continue;
      const days = Array.from(e.ins).filter((d) => !e.outs.has(d)).sort();
      if (days.length) missingOut.set(r.certificate_id, days);
    }
  }
  const sigMap = new Map<string, any[]>();
  for (const s of sigs || []) {
    const arr = sigMap.get(s.course_id) || [];
    arr.push(s);
    sigMap.set(s.course_id, arr);
  }

  const result = certs
    .map((c) => {
      const course = courseMap.get(c.course_id);
      // Hidden from the public: don't list its certificates.
      if (!course || course.hidden) return null;
      return {
        credential_id: c.credential_id,
        attendee_first: c.attendee_first,
        attendee_last: c.attendee_last,
        attendee_email: c.attendee_email,
        attendee_township: c.attendee_township,
        attendee_county: c.attendee_county,
        issued_at: c.issued_at,
        // Issued from badge attendance but payment not yet recorded.
        payment_hold: !!c.payment_hold,
        // Attendee ticked "Uploaded to SBOA" (self-reported, v52).
        sboa_uploaded_at: c.sboa_uploaded_at || null,
        // Days checked in with no check-out (YYYY-MM-DD), not counted in the hours.
        missing_checkout: missingOut.get(c.id) || [],
        course: {
          course_id: course.course_id,
          name: course.name,
          // Partial credit from badge attendance overrides the course hours.
          hours: c.hours_override != null ? Number(c.hours_override) : Number(course.hours),
          method: course.method,
          course_date: course.course_date,
          course_end_date: course.course_end_date,
          cert_type: course.cert_type,
          participation_statement: course.participation_statement,
          show_sboa: course.show_sboa,
          sboa_text: course.sboa_text,
          org_name: course.org_name,
          logo_url: course.logo_url,
        },
        signatures: (sigMap.get(c.course_id) || []).map((s) => ({
          signer_name: s.signer_name,
          signer_title: s.signer_title,
          signature_image_url: s.signature_image_url,
          signer_organization: s.signer_organization,
        })),
      };
    })
    .filter(Boolean);

  return NextResponse.json({ certificates: result });
}
