import { notFound, redirect } from 'next/navigation';
import { isSuperadmin } from '@/lib/auth/superadmin';
import { createServerSupabaseClient } from '@/lib/supabase';
import { formatCourseDates } from '@/lib/certificates/date-range';
import { RaffleClient } from './RaffleClient';

export const dynamic = 'force-dynamic';

// Prize drawing to project on the screen during the event. The people come from
// the attendance API (refreshed by the page), so new check-ins can win too.
export default async function RafflePage({ params }: { params: { courseId: string } }) {
  if (!(await isSuperadmin())) redirect('/admin/contact-verification');
  const supabase = createServerSupabaseClient();
  const { data: course } = await supabase
    .from('cert_courses')
    .select('id, name, course_date, course_end_date')
    .eq('id', params.courseId)
    .maybeSingle();
  if (!course) notFound();
  return (
    <RaffleClient
      courseId={course.id}
      eventName={course.name}
      dates={formatCourseDates(course.course_date, course.course_end_date ?? null)}
      backHref={`/admin/certificates/${course.id}`}
    />
  );
}
