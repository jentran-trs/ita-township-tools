import { createServerSupabaseClient } from '@/lib/supabase';
import { loadCourseAttendance } from '@/lib/badges/admin-attendance';
import { badgeNumberLabel } from '@/lib/badges/badge-numbers';
import { townshipLabel } from '@/lib/certificates/township';

// Raffle (v59 cert_raffle_entries): who's entered and who has won, for the
// projector page and the scanner's Raffle mode.

export type RafflePerson = { id: string; badge: string; name: string; place: string; inDates: string[]; cancelled: boolean };
export type RaffleMark = { registrant_id: string; at: string; by: string | null };
export type RaffleState = { entries: RaffleMark[]; winners: RaffleMark[] };

export async function loadRaffleState(courseId: string): Promise<RaffleState> {
  const supabase = createServerSupabaseClient();
  const { data } = await supabase
    .from('cert_raffle_entries')
    .select('registrant_id, entered_at, entered_by, won_at, won_by')
    .eq('course_id', courseId);
  const rows = data || [];
  return {
    entries: rows
      .filter((r: any) => r.entered_at)
      .sort((a: any, b: any) => String(a.entered_at).localeCompare(String(b.entered_at)))
      .map((r: any) => ({ registrant_id: r.registrant_id, at: r.entered_at, by: r.entered_by })),
    winners: rows
      .filter((r: any) => r.won_at)
      .sort((a: any, b: any) => String(a.won_at).localeCompare(String(b.won_at)))
      .map((r: any) => ({ registrant_id: r.registrant_id, at: r.won_at, by: r.won_by })),
  };
}

/** Everyone on the event's list, with the days they checked in. */
export async function loadRafflePeople(courseId: string): Promise<{ days: string[]; people: RafflePerson[] } | null> {
  const data = await loadCourseAttendance(courseId);
  if (!data) return null;
  return {
    days: data.days,
    people: data.rows.map((r: any) => ({
      id: r.id,
      badge: badgeNumberLabel(r),
      name: `${r.first_name} ${r.last_name}`.trim(),
      place: [townshipLabel(r.township), r.county ? `${r.county} County` : null].filter(Boolean).join(', ') || r.organization || '',
      inDates: (r.attendance?.days || []).filter((d: any) => d.checkIn).map((d: any) => d.date),
      cancelled: !!r.cancelled_at,
    })),
  };
}

/** Upsert one person's raffle row with the given fields. */
export async function markRaffle(courseId: string, registrantId: string, fields: Record<string, string | null>) {
  const supabase = createServerSupabaseClient();
  return supabase
    .from('cert_raffle_entries')
    .upsert({ course_id: courseId, registrant_id: registrantId, ...fields }, { onConflict: 'course_id,registrant_id' })
    .select('entered_at, won_at')
    .single();
}
