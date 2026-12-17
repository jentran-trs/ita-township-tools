import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { requireSuperadmin } from '@/lib/auth/superadmin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// GET — everything the admin "Download certificate" button needs to draw the
// PDF in the browser (same shape the public lookup sends). Works for any
// certificate, including ones on payment hold or from a hidden course.
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  const supabase = createServerSupabaseClient();
  const { data: cert, error } = await supabase.from('certificates').select('*').eq('id', params.id).maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!cert) return NextResponse.json({ error: 'Certificate not found' }, { status: 404 });
  const [{ data: course }, { data: sigs }] = await Promise.all([
    supabase.from('cert_courses').select('*').eq('id', cert.course_id).maybeSingle(),
    supabase.from('cert_signatures').select('*').eq('course_id', cert.course_id).order('display_order', { ascending: true }),
  ]);
  if (!course) return NextResponse.json({ error: 'Course not found' }, { status: 404 });
  return NextResponse.json({
    credential_id: cert.credential_id,
    status: cert.status,
    payment_hold: !!cert.payment_hold,
    recipient: {
      first: cert.attendee_first,
      last: cert.attendee_last,
      township: cert.attendee_township,
      county: cert.attendee_county,
    },
    course: {
      course_id: course.course_id,
      name: course.name,
      hours: cert.hours_override != null ? Number(cert.hours_override) : Number(course.hours),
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
    signatures: (sigs || []).map((s: any) => ({
      signer_name: s.signer_name,
      signer_title: s.signer_title,
      signature_image_url: s.signature_image_url,
      signer_organization: s.signer_organization,
    })),
    org_name: course.org_name,
    logo_url: course.logo_url,
  });
}
