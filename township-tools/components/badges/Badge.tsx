"use client";

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { GOLD, NAVY } from '@/lib/certificates/theme';
import { extraOrganization, townshipLabel } from '@/lib/certificates/township';
import { badgeTypeStyle } from '@/lib/badges/badge-type';

// Printable 3.5" x 2.25" horizontal name badge (Avery 5390, 8 per sheet),
// sized in real inches so the browser prints it at exactly that size (print
// at 100% / Actual size). Names are for people to read on the front; the QR
// code for check-in goes on the BACK.

export type BadgeData = {
  id: string;
  firstName: string;
  lastName: string;
  title: string | null;
  township: string | null;
  county: string | null;
  registrantType: string | null;
  organization?: string | null;
  qrSrc: string; // PNG data URL of the badge_token QR code
  // Sent instead of qrSrc when the browser draws the QR codes (print page with a progress bar).
  badgeToken?: string;
  // Badge number for finding it fast at check-in (v39).
  badgeNumber?: number | null;
  walkinNumber?: number | null;
  isWalkIn?: boolean;
  // Eastern date they were first added (import or walk-in), "YYYY-MM-DD".
  addedOn?: string | null;
  // Blank template: type bar only (a walk-in's NIIMBOT label goes on it).
  blank?: boolean;
  // Marked printed on the print page (v54); null = not printed yet.
  printedAt?: string | null;
  printedBy?: string | null;
};

export type BlankPrinted = { at: string; by: string | null; sheets: number };

export type BadgeEvent = {
  // Blank badges marked printed on the print page (v55).
  blankPrinted?: { attendee?: BlankPrinted; sponsor?: BlankPrinted } | null;
  name: string;
  tagline: string | null;
  dates: string; // "December 9–10, 2026"
  times: string | null; // "9:00 AM – 4:00 PM"
  logoUrl: string;
  // Name Badge sponsor (v51): "Name badges sponsored by" + logo above the type bar on the front (badge number stays top right), under the name on the back.
  sponsorLogoUrl?: string | null;
  sponsorName?: string | null;
};

const FONT = 'var(--font-badge), Arial, Helvetica, sans-serif';
const MUTED = '#4b5563';

/** Township · County, or the company for sponsors and vendors. */
function place(b: BadgeData) {
  const twp = [townshipLabel(b.township), b.county ? `${b.county} County` : null].filter(Boolean).join(' · ');
  return twp || b.organization || '';
}

// Sizes chosen so the longest realistic text still fits the 3.16" line.
function nameSize(name: string): string {
  const n = name.length;
  return n <= 14 ? '26pt' : n <= 18 ? '22pt' : n <= 23 ? '18pt' : n <= 28 ? '15pt' : '13pt';
}
function lineSize(text: string, big: number): string {
  const n = text.length;
  return n <= 34 ? `${big}pt` : n <= 44 ? `${big - 1.5}pt` : `${big - 2.5}pt`;
}
function eventNameSize(name: string): string {
  return name.length <= 28 ? '9.5pt' : name.length <= 42 ? '8pt' : '7pt';
}

// One line, "…" if too long. The badge font's y/g/p tails hang below the line
// box, so the clip area is extended downwards (padding) without moving anything (margin).
const oneLine = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', paddingBottom: '0.15em', marginBottom: '-0.15em' } as const;

const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * One line of text that shrinks until it fits its box: starts at `max` pt and
 * steps down to `min` (only then "…"). Letter widths vary too much in the badge
 * font ("Buddenbaum" vs "Lilly") for a character count to be enough on its own.
 */
function FitLine({ text, max, min = 9, style }: { text: string; max: number; min?: number; style?: React.CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(max);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      let s = max;
      el.style.fontSize = `${s}pt`;
      while (el.scrollWidth > el.clientWidth + 0.5 && s > min) {
        s = Math.max(min, s - 0.5);
        el.style.fontSize = `${s}pt`;
      }
      setSize(s);
    };
    fit();
    // Measure again once the badge font has loaded (it is wider than the fallback).
    let alive = true;
    document.fonts?.ready.then(() => alive && fit());
    return () => {
      alive = false;
    };
  }, [text, max, min]);
  return (
    <div ref={ref} style={{ ...style, maxWidth: '100%', ...oneLine, fontSize: `${size}pt` }}>
      {text}
    </div>
  );
}

/** Blank badge: the type bar only (no logo, event name or tagline). The NIIMBOT label goes on it. */
function BlankBadgeFront({ badge }: { badge: BadgeData }) {
  const type = badgeTypeStyle(badge.registrantType);
  return (
    <div
      style={{
        width: '3.5in',
        height: '2.25in',
        boxSizing: 'border-box',
        padding: '0.08in 0.12in 0.1in',
        display: 'flex',
        flexDirection: 'column',
        fontFamily: FONT,
        color: NAVY,
        background: '#fff',
        overflow: 'hidden',
      }}
    >
      {/* Left clear for a 70 x 40 mm NIIMBOT label (2.76" x 1.57"). */}
      <div style={{ flex: 1, minHeight: 0 }} />
      <div
        style={{
          height: '0.21in',
          marginTop: '0.04in',
          borderRadius: '0.05in',
          background: type.bg,
          color: type.fg,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: '8.5pt',
          fontWeight: 800,
          letterSpacing: '0.18em',
          textTransform: 'uppercase',
          flexShrink: 0,
        }}
      >
        {type.label}
      </div>
    </div>
  );
}

export function BadgeFront({ badge, event }: { badge: BadgeData; event: BadgeEvent }) {
  if (badge.blank) return <BlankBadgeFront badge={badge} />;
  const name = `${badge.firstName} ${badge.lastName}`;
  const where = place(badge);
  const org = extraOrganization(badge);
  const when = [event.dates, event.times].filter(Boolean).join(' · ');
  const type = badgeTypeStyle(badge.registrantType);
  const num = badge.isWalkIn ? badge.walkinNumber : badge.badgeNumber;
  // Sponsor logo sits above the type bar; the badge number stays top right.
  const sponsor = !!event.sponsorLogoUrl;
  const logoSize = sponsor ? '0.36in' : '0.48in';

  return (
    <div
      style={{
        width: '3.5in',
        height: '2.25in',
        boxSizing: 'border-box',
        padding: '0.12in 0.17in 0.12in',
        display: 'flex',
        flexDirection: 'column',
        fontFamily: FONT,
        color: NAVY,
        background: '#fff',
        overflow: 'hidden',
      }}
    >
      {/* Event header: logo + event name, tagline, date and time */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.09in' }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={event.logoUrl} alt="ITA" style={{ height: logoSize, width: logoSize, objectFit: 'contain', flexShrink: 0 }} />
        <div style={{ minWidth: 0, lineHeight: 1.18 }}>
          <div style={{ fontSize: eventNameSize(event.name), fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.02em', maxHeight: '2.4em', overflow: 'hidden' }}>
            {event.name}
          </div>
          {event.tagline && <div style={{ fontSize: '7.5pt', fontWeight: 700, color: GOLD, lineHeight: 1.3, ...oneLine }}>{event.tagline}</div>}
          {when && <div style={{ fontSize: '6.5pt', fontWeight: 600, color: MUTED, whiteSpace: 'nowrap' }}>{when}</div>}
        </div>
        {/* Badge number, big and bold, for finding the badge in the box */}
        {num ? (
          <div style={{ marginLeft: 'auto', flexShrink: 0, textAlign: 'right', lineHeight: 1, paddingLeft: '0.06in' }}>
            {badge.isWalkIn && (
              <div style={{ fontSize: '6pt', fontWeight: 800, letterSpacing: '0.08em', color: MUTED }}>WALK-IN</div>
            )}
            <div style={{ fontSize: num >= 1000 ? '13pt' : '16pt', fontWeight: 800, color: '#C1272D' }}>#{num}</div>
          </div>
        ) : null}
      </div>

      <div style={{ height: '1.5px', background: GOLD, margin: '0.06in 0 0.04in' }} />

      {/* Name, organization, title — big and centred */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', textAlign: 'center' }}>
        <FitLine text={name} max={parseFloat(nameSize(name))} style={{ fontWeight: 800, lineHeight: 1.25 }} />
        {where && (
          <div style={{ fontSize: lineSize(where, 11), fontWeight: 700, marginTop: '0.01in', lineHeight: 1.3, maxWidth: '100%', ...oneLine }}>{where}</div>
        )}
        {org && <div style={{ fontSize: lineSize(org, 10), fontWeight: 700, lineHeight: 1.3, maxWidth: '100%', ...oneLine }}>{org}</div>}
        {badge.title && (
          <div style={{ fontSize: lineSize(badge.title, 10), fontWeight: 600, color: MUTED, marginTop: 0, lineHeight: 1.3, maxWidth: '100%', ...oneLine }}>
            {badge.title}
          </div>
        )}
      </div>


      {/* Name Badge sponsor logo */}
      {sponsor && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.08in', marginTop: '0.03in', flexShrink: 0 }}>
          <span style={{ fontSize: '5.5pt', fontWeight: 800, color: GOLD, letterSpacing: '0.05em', lineHeight: 1.25, textAlign: 'right' }}>
            NAME BADGES
            <br />
            SPONSORED BY
          </span>
          {/* Thin gold line between the wording and the logo */}
          <span style={{ width: '1px', alignSelf: 'stretch', background: GOLD, margin: '0.06in 0' }} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={event.sponsorLogoUrl!} alt={event.sponsorName || 'Sponsor'} style={{ height: '0.5in', maxWidth: '2.3in', objectFit: 'contain' }} />
        </div>
      )}

      {/* Registrant type bar */}
      <div
        style={{
          height: '0.21in',
          marginTop: '0.04in',
          borderRadius: '0.05in',
          background: type.bg,
          color: type.fg,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: '8.5pt',
          fontWeight: 800,
          letterSpacing: '0.18em',
          textTransform: 'uppercase',
          flexShrink: 0,
        }}
      >
        {type.label}
      </div>
    </div>
  );
}

function SponsorBlock({ event, big }: { event?: BadgeEvent; big?: boolean }) {
  if (!event?.sponsorLogoUrl) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={event.sponsorLogoUrl}
      alt={event.sponsorName || 'Sponsor'}
      style={{ height: big ? '1.6in' : '0.75in', maxWidth: '3.1in', objectFit: 'contain', objectPosition: 'center' }}
    />
  );
}

/**
 * The name on the back: a short name on one line ("Amy Lee"), a long one with
 * the last name on a second, smaller line. oneLineMax = characters that fit.
 */
function BackName({ badge, oneLineMax }: { badge: BadgeData; oneLineMax: number }) {
  const full = `${badge.firstName} ${badge.lastName}`.trim();
  if (full.length <= oneLineMax) {
    return <div style={{ fontSize: '20pt', fontWeight: 800, lineHeight: 1.1, whiteSpace: 'nowrap' }}>{full}</div>;
  }
  return (
    <>
      <div style={{ fontSize: badge.firstName.length <= 9 ? '22pt' : '16pt', fontWeight: 800, lineHeight: 1.05, wordBreak: 'break-word' }}>{badge.firstName}</div>
      <div style={{ fontSize: badge.lastName.length <= 12 ? '14pt' : '11pt', fontWeight: 800, lineHeight: 1.1, wordBreak: 'break-word' }}>{badge.lastName}</div>
    </>
  );
}

export function BadgeBack({ badge, event }: { badge: BadgeData; event?: BadgeEvent }) {
  if (badge.blank) {
    return (
      <div style={{ width: '3.5in', height: '2.25in', background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: FONT }}>
        <SponsorBlock event={event} big />
      </div>
    );
  }
  if (event?.sponsorLogoUrl) {
    // Top half: QR code with the name and "Scan to check in & out" beside it;
    // bottom half, under a thin gold line: the sponsor logo.
    const full = `${badge.firstName} ${badge.lastName}`.trim();
    const nameSize = full.length <= 14 ? '18pt' : full.length <= 19 ? '14pt' : full.length <= 24 ? '12pt' : '10.5pt';
    return (
      <div style={{ width: '3.5in', height: '2.25in', boxSizing: 'border-box', padding: '0.14in 0.18in 0.1in', display: 'flex', flexDirection: 'column', fontFamily: FONT, color: NAVY, background: '#fff', overflow: 'hidden' }}>
        {/* Top half: QR code, name and instruction. Bottom half: the logo. */}
        <div style={{ height: '0.95in', display: 'flex', alignItems: 'center', gap: '0.14in', flexShrink: 0 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={badge.qrSrc} alt="" style={{ width: '0.85in', height: '0.85in', flexShrink: 0, imageRendering: 'pixelated' }} />
          <div style={{ minWidth: 0 }}>
            <FitLine text={full} max={parseFloat(nameSize)} min={8} style={{ fontWeight: 800, lineHeight: 1.1 }} />
            <div style={{ fontSize: '11pt', fontWeight: 800, color: GOLD, lineHeight: 1.2, marginTop: '0.04in', whiteSpace: 'nowrap' }}>Scan to check in &amp; out</div>
          </div>
        </div>
        <div style={{ flex: 1, minHeight: 0, borderTop: `1.5px solid ${GOLD}`, marginTop: '0.04in', paddingTop: '0.07in', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={event.sponsorLogoUrl} alt={event.sponsorName || 'Sponsor'} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
        </div>
      </div>
    );
  }




  return (
    <div style={{ width: '3.5in', height: '2.25in', boxSizing: 'border-box', padding: '0.2in', display: 'flex', alignItems: 'center', gap: '0.18in', fontFamily: FONT, color: NAVY, background: '#fff', overflow: 'hidden' }}>
      {/* QR with its caption underneath */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 0, width: '1.45in' }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={badge.qrSrc} alt="" style={{ width: '1.45in', height: '1.45in', imageRendering: 'pixelated' }} />
        <div style={{ fontSize: '9pt', fontWeight: 700, color: NAVY, marginTop: '0.08in', whiteSpace: 'nowrap', lineHeight: 1 }}>
          Scan to check in &amp; out
        </div>
      </div>
      <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: '0.16in' }}>
        <div>
          <BackName badge={badge} oneLineMax={9} />
        </div>
      </div>
    </div>
  );
}
