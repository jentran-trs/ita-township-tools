import { GOLD, NAVY } from '@/lib/certificates/theme';

// Colour of the bar at the bottom of a badge, from the AMO "Registrant Type".
// Anything not listed uses the attendee navy.
export function badgeTypeStyle(type: string | null | undefined): { label: string; bg: string; fg: string } {
  const label = (type || '').trim() || 'Attendee';
  const t = label.toLowerCase();
  // Most common ITA types: Attendee, Sponsor, Speaker, Resource Vendor.
  if (/vendor|exhibitor/.test(t)) return { label, bg: '#2F6F5E', fg: '#ffffff' };
  if (/sponsor/.test(t)) return { label, bg: GOLD, fg: '#ffffff' };
  if (/speaker|presenter|panel/.test(t)) return { label, bg: '#7A1F2B', fg: '#ffffff' };
  if (/staff|volunteer|board|organizer|support/.test(t)) return { label, bg: '#4B5563', fg: '#ffffff' };
  return { label, bg: NAVY, fg: '#ffffff' };
}

/** Registrant types offered in every form. ITA Staff and Event Support (and
 *  Sponsors and Speakers) don't get certificates; "Staff" is township staff. */
export const REGISTRANT_TYPES = ['Attendee', 'Sponsor', 'Speaker', 'Resource Vendor', 'Staff', 'ITA Staff', 'Event Support'];

/** Sponsors, speakers, ITA staff and event support people come to work the
 *  event, not for credit: no certificate, and never in Needs review. */
export function isNoCertificateType(type: string | null | undefined): boolean {
  const t = (type || '').trim().toLowerCase();
  return /sponsor|speaker|presenter|ita staff|event support/.test(t);
}
