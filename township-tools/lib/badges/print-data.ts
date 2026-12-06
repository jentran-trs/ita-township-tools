import QRCode from 'qrcode';
import { createServerSupabaseClient } from '@/lib/supabase';
import { formatCourseDates } from '@/lib/certificates/date-range';
import { easternDate, formatEventTimes } from '@/lib/badges/attendance';
import type { BadgeData, BadgeEvent } from '@/components/badges/Badge';
import { assignBadgeNumbers, assignWalkInNumbers } from '@/lib/badges/badge-numbers';

/**
 * Everything needed to print a course's badges: the event header and one
 * badge per registrant (sorted by last name), each with its QR code as a
 * ~300 dpi PNG. Used by the admin print page and the PIN-protected print page
 * for whoever prints the badges.
 */
export async function loadBadgePrintData(
  courseId: string,
  ids: string[] = [],
  // Only badges #from–#to (pre-registered), e.g. the new ones added Monday.
  range?: { from?: number | null; to?: number | null },
  // Send the badge token instead of a QR image; the browser draws the QR codes
  // (with a progress bar), so a long list starts arriving straight away.
  opts?: { clientQr?: boolean }
): Promise<{ event: BadgeEvent; badges: BadgeData[] } | null> {
  const supabase = createServerSupabaseClient();
  const { data: course } = await supabase
    .from('cert_courses')
    .select('id, name, course_date, course_end_date, event_start_time, event_end_time, badge_tagline, logo_url, badge_sponsor_logo_url, badge_sponsor_name, blank_badges_printed')
    .eq('id', courseId)
    .maybeSingle();
  if (!course) return null;

  // Badges get their numbers the first time they're loaded for printing;
  // anyone added since gets the next numbers. Numbers never change after.
  await assignBadgeNumbers(supabase, course.id);
  await assignWalkInNumbers(supabase, course.id);

  let query = supabase
    .from('cert_registrants')
    .select('id, first_name, last_name, title, registrant_type, organization, township, county, badge_token, badge_number, walkin_number, is_walk_in, created_at, badge_printed_at, badge_printed_by')
    .eq('course_id', course.id)
    // Cancelled registrations get no badge (v45).
    .is('cancelled_at', null)
    .order('last_name', { ascending: true })
    .order('first_name', { ascending: true });
  if (ids.length) query = query.in('id', ids);
  if (range?.from || range?.to) {
    query = query.eq('is_walk_in', false);
    if (range.from) query = query.gte('badge_number', range.from);
    if (range.to) query = query.lte('badge_number', range.to);
  }
  const { data: registrants } = await query;

  const badges: BadgeData[] = await Promise.all(
    (registrants || []).map(async (r: any) => ({
      id: r.id,
      firstName: r.first_name,
      lastName: r.last_name,
      title: r.title,
      township: r.township,
      county: r.county,
      registrantType: r.registrant_type,
      organization: r.organization,
      badgeNumber: r.badge_number ?? null,
      walkinNumber: r.walkin_number ?? null,
      isWalkIn: !!r.is_walk_in,
      addedOn: r.created_at ? easternDate(r.created_at) : null,
      // Marked printed on the print page (v54).
      printedAt: r.badge_printed_at ?? null,
      printedBy: r.badge_printed_by ?? null,
      // 480px PNG = ~300 dpi at the 1.6" printed size.
      qrSrc: opts?.clientQr ? '' : await QRCode.toDataURL(r.badge_token, { margin: 0, width: 480, errorCorrectionLevel: 'M' }),
      ...(opts?.clientQr ? { badgeToken: r.badge_token } : {}),
    }))
  );

  const event: BadgeEvent = {
    name: course.name,
    tagline: course.badge_tagline || null,
    dates: formatCourseDates(course.course_date, course.course_end_date),
    times: formatEventTimes(course.event_start_time, course.event_end_time),
    // Use the small badge-sized copy for the default ITA logo.
    logoUrl:
      !course.logo_url || course.logo_url === '/certificates/ita-logo.png' ? '/badges/ita-logo.png' : course.logo_url,
    // Name Badge sponsor (v51), optional.
    sponsorLogoUrl: (course as any).badge_sponsor_logo_url || null,
    sponsorName: (course as any).badge_sponsor_name || null,
    blankPrinted: (course as any).blank_badges_printed || null,
  };
  return { event, badges };
}

/** Mark badges as printed (or not printed yet) on the badge print page (v54). */
export async function setBadgesPrinted(supabase: any, courseId: string, ids: string[], printed: boolean, by: string) {
  const clean = Array.from(new Set(ids.map(String).filter(Boolean))).slice(0, 2000);
  if (!clean.length) return { error: { message: 'No badges' }, count: 0 };
  const { data, error } = await supabase
    .from('cert_registrants')
    .update(printed ? { badge_printed_at: new Date().toISOString(), badge_printed_by: by.slice(0, 80) } : { badge_printed_at: null, badge_printed_by: null })
    .eq('course_id', courseId)
    .in('id', clean)
    .select('id');
  return { error, count: (data || []).length };
}

/** Mark blank Attendee/Sponsor badges printed (or not) for the event (v55). */
export async function setBlankBadgesPrinted(
  supabase: any,
  courseId: string,
  kind: 'attendee' | 'sponsor',
  printed: boolean,
  sheets: number,
  by: string
) {
  const { data: course, error: rErr } = await supabase.from('cert_courses').select('blank_badges_printed').eq('id', courseId).maybeSingle();
  if (rErr) return { error: rErr, value: null };
  if (!course) return { error: { message: 'Event not found' }, value: null };
  const value = { ...(course.blank_badges_printed || {}) };
  if (printed) value[kind] = { at: new Date().toISOString(), by: by.slice(0, 80), sheets: Math.max(1, Math.min(50, Math.round(sheets) || 1)) };
  else delete value[kind];
  const { error } = await supabase.from('cert_courses').update({ blank_badges_printed: Object.keys(value).length ? value : null }).eq('id', courseId);
  return { error, value };
}
