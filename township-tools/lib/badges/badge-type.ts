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

/** Registrant types offered in every form. Attendees and Township Staff get
 *  certificates; the rest don't. "Staff" from an AMO file is saved as
 *  Township Staff (xlsx-import). */
export const REGISTRANT_TYPES = ['Attendee', 'Township Staff', 'Sponsor', 'Resource Vendor', 'Speaker', 'ITA Staff', 'Event Support'];

/** Sponsors, resource vendors, speakers, ITA staff and event support people
 *  come to work the event, not for credit: no certificate, never in Needs review. */
export function isNoCertificateType(type: string | null | undefined): boolean {
  const t = (type || '').trim().toLowerCase();
  return /sponsor|vendor|exhibitor|speaker|presenter|ita staff|event support/.test(t);
}

// New Trustee (or New Official) training: the state requires 5 hours before taking office.
export const NEW_TRUSTEE_MIN_HOURS = 5;
export function isNewTrusteeCourse(name: string | null | undefined) {
  return /new\s+(trustee|official)/i.test(name || '');
}
