"use client";

import Link from 'next/link';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Eye, Pencil, Plus, UserPlus, ChevronLeft, ChevronRight, Download, FileUp, Loader2, MoreHorizontal, Printer, RotateCcw, Search, Tag, Trash2, Upload, X, Copy, CreditCard } from 'lucide-react';
import { deliverLabel, renderNiimbotLabel } from '@/lib/badges/niimbot-label';
import { badgeNumberLabel } from '@/lib/badges/badge-numbers';
import { inPlaceOf } from '@/lib/badges/registrant-edit';
import { getSupabaseClient } from '@/lib/supabase';
import { fileSize, printKind, printedWhen } from '@/components/badges/PrintFilesList';
import { PaperSizeSelect } from '@/components/badges/PaperSize';
import { townshipLabel } from '@/lib/certificates/township';
import { formatCourseDates } from '@/lib/certificates/date-range';
import { easternDate, easternTime, easternToUtc, eventDays, formatEventTimes } from '@/lib/badges/attendance';
import { buildSignupSignPdf } from '@/lib/badges/signup-sign';
import { isAnyDayCredit } from '@/lib/certificates/day-hours';
import { InfoTip } from '@/components/InfoTip';
import { AdminCertificateDownload } from '@/components/certificates/AdminCertificateDownload';
import { buildSponsorTentsPdf } from '@/lib/badges/sponsor-tent-pdf';
import { dismissGeneratedFile, GeneratedKind, keyOf, PRINT_FILES_CHANGED, removeGeneratedFile, syncGeneratedFile } from '@/lib/badges/generated-files-client';
import { loadSponsors, saveSponsor, Sponsor, uploadSponsorLogo } from '@/lib/badges/sponsors-client';
import { REGISTRANT_TYPES, isNewTrusteeCourse, NEW_TRUSTEE_MIN_HOURS } from '@/lib/badges/badge-type';

type Course = {
  id: string;
  course_id: string;
  name: string;
  hours: number;
  cert_type: string;
  course_date: string;
  course_end_date: string | null;
  badge_checkin_enabled: boolean;
  event_start_time: string | null;
  lunch_minutes?: number | null;
  lunch_start_time?: string | null;
  event_end_time: string | null;
  badge_tagline: string | null;
  has_pin: boolean;
  // The current scanner PIN (superadmin only); null if set before it was saved.
  pin?: string | null;
  // Hours per event day for multi-day courses (v38); null = all days for full hours.
  day_hours?: Record<string, number> | null;
  // Registration fee (v48): what a walk-in owes; null = not set.
  registration_fee?: number | string | null;
  // Name Badge sponsor (v51).
  badge_sponsor_logo_url?: string | null;
  badge_sponsor_name?: string | null;
  // Saved sponsors ticked for this event's table tents (v56).
  tent_sponsor_ids?: string[] | null;
};

type Registrant = {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  title: string | null;
  registrant_type: string | null;
  organization: string | null;
  township: string | null;
  county: string | null;
  badge_token: string;
  is_walk_in: boolean;
  day_hours: Record<string, number> | null;
  certificate_id: string | null;
  badge_number?: number | null;
  walkin_number?: number | null;
  // Someone else is attending on this registration (v44): the original registrant.
  substituted_for?: { first_name: string; last_name: string; email: string | null } | null;
  // Registration cancelled (v45).
  cancelled_at?: string | null;
  cancel_note?: string | null;
  payment_status?: 'paid' | 'due' | null;
  balance_due?: number | string | null;
  // Note for the check-in desk (v53), shown on the scanner.
  desk_note?: string | null;
  ask_note?: string | null;
  ask_note_by?: string | null;
  ask_note_at?: string | null;
  ask_answer?: string | null;
  ask_answered_by?: string | null;
  ask_answered_at?: string | null;
  // Badge marked printed on the print page (v54).
  badge_printed_at?: string | null;
  badge_printed_by?: string | null;
  // Someone else at this event is paying for them (v58, set on the scanner).
  paid_by_id?: string | null;
  paid_by_set_by?: string | null;
};

type PreviewRow = {
  first: string;
  last: string;
  email: string;
  title: string | null;
  registrant_type: string | null;
  organization: string | null;
  township: string | null;
  county: string | null;
  balance_due: number | null;
  row_number: number;
  issues: string[];
  inFileDuplicate: boolean;
  alreadyRegistered: boolean;
};

type Preview = {
  rows: PreviewRow[];
  summary: {
    total: number;
    new: number;
    alreadyRegistered: number;
    inFileDupes: number;
    missingFields: number;
    missingTitle: number;
    balanceDue?: number;
    // AMO Financial Report: only balances of people already on the list update.
    balancesOnly?: boolean;
    notOnList?: number;
    // Attendee list + Financial Report uploaded together.
    merged?: { report: string; matched: number; unmatched: { first: string; last: string; email: string }[] } | null;
  };
};

const card = 'bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-5';
// Setup & import: each section has its own soft color so they're easy to tell apart.
const tone = {
  amber: 'bg-amber-50 border border-amber-200 dark:bg-amber-950/20 dark:border-amber-900/60 rounded-xl p-4',
  violet: 'bg-violet-50 border border-violet-200 dark:bg-violet-950/20 dark:border-violet-900/60 rounded-xl p-4',
  sky: 'bg-sky-50 border border-sky-200 dark:bg-sky-950/20 dark:border-sky-900/60 rounded-xl p-4',
  emerald: 'bg-emerald-50 border border-emerald-200 dark:bg-emerald-950/20 dark:border-emerald-900/60 rounded-xl p-4',
  rose: 'bg-rose-50 border border-rose-200 dark:bg-rose-950/20 dark:border-rose-900/60 rounded-xl p-4',
};
const inputCls =
  'px-3 py-2 text-sm bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500';
const btn = 'inline-flex items-center gap-2 px-3 py-2 text-sm font-semibold rounded-lg disabled:opacity-50';
const hhmm = (t: string | null) => (t ? t.slice(0, 5) : '');

type Tab = 'setup' | 'registrants' | 'attendance' | 'certificates' | 'settings';
const PAGE_SIZE = 50;

/** Lower-case text to match a search box against. */
const haystack = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' ').toLowerCase();
/** Every word typed must appear somewhere ("clay trustee" finds Clay Township trustees). */
const matches = (text: string, q: string) => q.trim().toLowerCase().split(/\s+/).every((w) => text.includes(w));

export function BadgesClient({
  courseId,
  settingsTab,
  manualHref,
  certificateCount = 0,
}: {
  courseId: string;
  // The course's own settings form, shown as the last tab.
  settingsTab?: React.ReactNode;
  // The secondary page: manual import + every issued certificate.
  manualHref?: string;
  certificateCount?: number;
}) {
  const [course, setCourse] = useState<Course | null>(null);
  const [registrants, setRegistrants] = useState<Registrant[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [att, setAtt] = useState<{ rows: AttRow[]; days: string[]; eventOver: boolean; early: { scans: number; people: number } } | null>(null);
  const [attError, setAttError] = useState<string | null>(null);
  const [tab, setTabState] = useState<Tab | null>(null);
  const [attFilter, setAttFilter] = useState<Filter>('all');
  // One search shared by the Registrants and Attendance lists.
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/certificates/courses/${courseId}/badges`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load');
      setCourse(json.course);
      setRegistrants(json.registrants);
      setLoadError(null);
    } catch (e: any) {
      setLoadError(e.message || 'Failed to load');
    }
  }, [courseId]);

  const loadAtt = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/certificates/courses/${courseId}/attendance`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load attendance');
      setAtt({ rows: json.rows, days: json.days, eventOver: !!json.event_over, early: { scans: json.early_scans || 0, people: json.early_people || 0 } });
      setAttError(null);
    } catch (e: any) {
      setAttError(e.message);
    }
  }, [courseId]);

  useEffect(() => {
    load();
  }, [load]);

  const enabled = !!course?.badge_checkin_enabled;
  const hasPeople = registrants.length > 0;
  useEffect(() => {
    if (enabled && hasPeople) loadAtt();
  }, [enabled, hasPeople, registrants.length, loadAtt]);

  // During the event, keep the numbers live (every minute).
  const today = easternDate();
  const eventToday = !!course && eventDays(course.course_date, course.course_end_date).includes(today);
  useEffect(() => {
    if (!enabled || !hasPeople || !eventToday) return;
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') loadAtt();
    }, 60000);
    return () => clearInterval(t);
  }, [enabled, hasPeople, eventToday, loadAtt]);

  // Remember the open tab per course (and allow #attendance-style links).
  const tabKey = `tt_badges_tab_${courseId}`;
  const setTab = (t: Tab) => {
    // Leaving Course settings: reload so saved changes (e.g. hours per day) show.
    if (tab === 'settings' && t !== 'settings') {
      load();
      loadAtt();
    }
    setTabState(t);
    try {
      localStorage.setItem(tabKey, t);
    } catch {}
  };
  useEffect(() => {
    if (!course || tab) return;
    let t: Tab | null = null;
    const hash = window.location.hash.replace('#', '') as Tab;
    if (['setup', 'registrants', 'attendance', 'certificates', 'settings'].includes(hash)) t = hash;
    if (!t) {
      try {
        t = localStorage.getItem(tabKey) as Tab | null;
      } catch {}
    }
    // Registrants and Attendance are now one tab (Attendees).
    if (t === 'registrants') t = 'attendance';
    // Badges off: Setup. No one imported yet: Attendees, where the import is.
    if (!course.badge_checkin_enabled && t !== 'settings') t = 'setup';
    else if (course.badge_checkin_enabled && !hasPeople && t !== 'settings' && t !== 'setup') t = 'attendance';
    // Hash links (#attendance) are one-off; clear so a refresh uses the remembered tab.
    if (hash) history.replaceState(null, '', window.location.pathname + window.location.search);
    setTabState(t || 'attendance');
  }, [course, tab, tabKey, hasPeople]);

  const stats = useMemo(() => {
    const rows = att?.rows || [];
    const c = { review: 0, payment: 0, attended: 0, no_show: 0, cancelled: 0, inNow: 0, outToday: 0 };
    rows.forEach((r) => {
      c[r.status] += 1;
      if (r.payment_status === 'due' && r.status !== 'cancelled') c.payment += 1;
      const d = r.attendance.days.find((x) => x.date === today);
      if (d?.checkIn && !d.checkOut) c.inNow += 1;
      if (d?.checkOut) c.outToday += 1;
    });
    return { ...c, tracksPayment: rows.some((r) => r.payment_status), issued: registrants.filter((r) => r.certificate_id).length };
  }, [att, today, registrants]);

  if (loadError) {
    return (
      <div className="bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-red-800 dark:text-red-300 text-sm rounded-lg px-4 py-3">
        {loadError}. If this is the first time using badges, make sure{' '}
        <code className="font-mono">supabase-schema-v33-badges-attendance.sql</code> has been run.
      </div>
    );
  }
  if (!course || !tab) {
    return (
      <div className="flex items-center gap-2 text-sm text-gray-500">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading…
      </div>
    );
  }

  const goAttendance = (f: Filter) => {
    setAttFilter(f);
    setTab('attendance');
  };
  const TABS: { id: Tab; label: string; badge?: number; disabled?: boolean }[] = [
    { id: 'setup', label: 'Setup' },
    { id: 'attendance', label: `Attendees (${registrants.length})`, badge: stats.review || undefined, disabled: !enabled },
    { id: 'certificates', label: 'Certificates', disabled: !enabled || !hasPeople },
    ...(settingsTab ? [{ id: 'settings' as Tab, label: 'Course settings' }] : []),
  ];

  return (
    <>
      {!enabled && certificateCount > 0 && manualHref && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200 text-sm rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <span>
            This course has <strong>{certificateCount}</strong> certificate{certificateCount === 1 ? '' : 's'} issued by
            manual import (no badges).
          </span>
          <Link href={manualHref} className={btn + ' bg-amber-500 text-white hover:bg-amber-600'}>
            View issued certificates
          </Link>
        </div>
      )}
      {enabled && hasPeople && (att?.rows || []).some((r) => (r.prior_unpaid || []).length) && (
        <div className="bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-red-800 dark:text-red-300 text-sm rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <span>
            <strong>{(att?.rows || []).filter((r) => (r.prior_unpaid || []).length).length}</strong> registered
            {(att?.rows || []).filter((r) => (r.prior_unpaid || []).length).length === 1 ? ' person still owes' : ' people still owe'} for a
            previous event. The scanner asks the check-in team to collect it.
          </span>
          <button type="button" onClick={() => goAttendance('prior')} className={btn + ' bg-red-600 text-white hover:bg-red-700'}>
            See who
          </button>
        </div>
      )}
      {enabled && hasPeople && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <StatTile
            label="Registered"
            value={registrants.filter((r) => !r.cancelled_at).length}
            sub={registrants.some((r) => r.cancelled_at) ? `${registrants.filter((r) => r.cancelled_at).length} cancelled` : undefined}
            onClick={() => goAttendance('all')}
          />
          {eventToday ? (
            <StatTile label="Checked in now" value={stats.inNow} sub={`${stats.outToday} checked out today`} tone="blue" onClick={() => goAttendance('all')} />
          ) : (
            <StatTile label={att?.eventOver ? 'No show' : 'Not checked in'} value={stats.no_show} onClick={() => goAttendance('no_show')} />
          )}
          <StatTile label="Attended" value={stats.attended} tone="green" onClick={() => goAttendance('attended')} />
          <StatTile label="Needs review" value={stats.review} tone={stats.review ? 'amber' : undefined} onClick={() => goAttendance('review')} />
          {stats.tracksPayment ? (
            <StatTile label="Payment due" value={stats.payment} tone={stats.payment ? 'red' : undefined} onClick={() => goAttendance('payment')} />
          ) : (
            <StatTile label="Walk-ins" value={registrants.filter((r) => r.is_walk_in).length} onClick={() => goAttendance('walkin')} />
          )}
          <StatTile label="Certificates issued" value={stats.issued} onClick={() => setTab('certificates')} />
        </div>
      )}

      <div className="border-b border-gray-200 dark:border-gray-800 flex gap-1 overflow-x-auto" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            disabled={t.disabled}
            onClick={() => setTab(t.id)}
            className={`px-4 py-2.5 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px disabled:opacity-40 disabled:cursor-not-allowed ${
              tab === t.id
                ? 'border-amber-500 text-amber-700 dark:text-amber-400'
                : 'border-transparent text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100'
            }`}
          >
            {t.label}
            {t.badge ? (
              <span className="ml-1.5 inline-block min-w-[1.25rem] px-1.5 rounded-full bg-amber-500 text-white text-xs">{t.badge}</span>
            ) : null}
          </button>
        ))}
      </div>

      {tab === 'setup' && (
        <div className="space-y-4">
          {/* Both columns end level: the last box in each stretches to the bottom. */}
          <div className="grid lg:grid-cols-2 gap-4 [&>*>*:last-child]:flex-1">
            <div className="flex flex-col gap-4">
              <SettingsCard course={course} onSaved={load} />
              {enabled && <BadgeSponsorField course={course} onSaved={load} />}
            </div>
            <div className="flex flex-col">
            {enabled && <ScannerLink courseId={course.id} eventName={course.name} hasPin={course.has_pin} />}
            </div>
          </div>
          {!enabled && (
            <div className="bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 text-blue-900 dark:text-blue-200 text-sm rounded-lg px-4 py-3">
              Tick <strong>Use badges and QR check-in for this course</strong> and click <strong>Save settings</strong>. Then
              you can import registrants on the Attendees tab, print badges, scan people in and out, and issue certificates from
              attendance.{manualHref && (
                <>
                  {' '}
                  To skip badges and issue certificates straight from a list, use{' '}
                  <Link href={manualHref} className="font-semibold underline">
                    Manual import &amp; issued certificates
                  </Link>
                  .
                </>
              )}
            </div>
          )}
          {enabled && hasPeople && (
            <BadgesPrintedLine courseId={courseId} registrants={registrants} onShowUnprinted={() => goAttendance('unprinted')} />
          )}
          {enabled && <SponsorTentsCard course={course} onSaved={load} />}
          {enabled && <PrintFilesCard courseId={courseId} />}
        </div>
      )}
      {tab === 'attendance' && enabled && (
        <ImportSection
          courseId={courseId}
          startOpen={!hasPeople}
          fee={course.registration_fee != null ? String(Number(course.registration_fee)) : ''}
          onImported={() => {
            load();
            setAttFilter('all');
          }}
        />
      )}
      {tab === 'attendance' && enabled && hasPeople && (
        <AttendanceCard
          course={course}
          rows={att?.rows || null}
          days={att?.days || []}
          eventOver={!!att?.eventOver}
          early={att?.early || null}
          loadError={attError}
          reload={loadAtt}
          filter={attFilter}
          setFilter={setAttFilter}
          registrants={registrants}
          live={eventToday}
          query={query}
          setQuery={setQuery}
          onChanged={load}
        />
      )}
      {tab === 'settings' && settingsTab}
      {tab === 'certificates' && enabled && hasPeople && (
        <IssueCard
          course={course}
          manualHref={manualHref}
          onIssued={() => {
            load();
            loadAtt();
          }}
        />
      )}
    </>
  );
}

function StatTile({
  label,
  value,
  sub,
  tone,
  onClick,
}: {
  label: string;
  value: number;
  sub?: string;
  tone?: 'green' | 'amber' | 'red' | 'blue';
  onClick: () => void;
}) {
  const color =
    tone === 'green'
      ? 'text-green-700 dark:text-green-400'
      : tone === 'amber'
        ? 'text-amber-700 dark:text-amber-400'
        : tone === 'red'
          ? 'text-red-700 dark:text-red-400'
          : tone === 'blue'
            ? 'text-blue-700 dark:text-blue-400'
            : 'text-gray-900 dark:text-gray-100';
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-left bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl px-4 py-3 hover:border-amber-400 transition-colors"
    >
      <div className="text-xs text-gray-500">{label}</div>
      <div className={`text-2xl font-bold ${color}`}>{value}</div>
      {sub && <div className="text-xs text-gray-500">{sub}</div>}
    </button>
  );
}

/** Search box + optional extra controls, used above the long lists. */
function ListToolbar({
  query,
  setQuery,
  placeholder,
  children,
}: {
  query: string;
  setQuery: (q: string) => void;
  placeholder: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 mb-3">
      <div className="relative flex-1 min-w-[14rem]">
        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setQuery('');
          }}
          placeholder={placeholder}
          className={inputCls + ' w-full pl-9' + (query ? ' pr-24' : '')}
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 px-2.5 py-1 text-sm font-semibold rounded-md bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-700"
          >
            <X className="w-3.5 h-3.5" /> Clear
          </button>
        )}
      </div>
      {children}
    </div>
  );
}

/** "Showing 51–100 of 312" with previous/next. Renders nothing for one page. */
function Pager({ page, setPage, total }: { page: number; setPage: (p: number) => void; total: number }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (total <= PAGE_SIZE) return null;
  const from = page * PAGE_SIZE + 1;
  const to = Math.min(total, (page + 1) * PAGE_SIZE);
  return (
    <div className="flex items-center justify-between gap-3 mt-3 text-sm">
      <span className="text-gray-500">
        Showing {from}–{to} of {total}
      </span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => setPage(page - 1)}
          disabled={page === 0}
          className={btn + ' bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700'}
        >
          <ChevronLeft className="w-4 h-4" /> Previous
        </button>
        <span className="px-2 text-gray-500">
          Page {page + 1} of {pages}
        </span>
        <button
          type="button"
          onClick={() => setPage(page + 1)}
          disabled={page >= pages - 1}
          className={btn + ' bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700'}
        >
          Next <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

function SettingsCard({ course, onSaved }: { course: Course; onSaved: () => void }) {
  const [enabled, setEnabled] = useState(course.badge_checkin_enabled);
  const [start, setStart] = useState(hhmm(course.event_start_time));
  const [end, setEnd] = useState(hhmm(course.event_end_time));
  const [tagline, setTagline] = useState(course.badge_tagline || '');
  const [fee, setFee] = useState(course.registration_fee != null ? String(Number(course.registration_fee)) : '');
  const [lunch, setLunch] = useState(course.lunch_minutes ? String(course.lunch_minutes) : '');
  const [lunchStart, setLunchStart] = useState(hhmm(course.lunch_start_time ?? null));
  const [pin, setPin] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pinMsg, setPinMsg] = useState<string | null>(null);
  const save = async () => {
    setSaving(true);
    setMsg(null);
    setPinMsg(null);
    try {
      const body: Record<string, any> = {
        badge_checkin_enabled: enabled,
        event_start_time: start || null,
        event_end_time: end || null,
        badge_tagline: tagline,
        registration_fee: fee.trim() === '' ? null : fee.trim(),
        lunch_minutes: lunch.trim() === '' ? null : Number(lunch),
        lunch_start_time: lunchStart || null,
      };
      const newPin = !!pin.trim();
      if (newPin) body.scanner_pin = pin.trim();
      const res = await fetch(`/api/admin/certificates/courses/${course.id}/badges`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Save failed');
      setPin('');
      setMsg({ ok: true, text: 'Saved' });
      setPinMsg(newPin ? 'New PIN saved. Phones and the print page need to unlock again with it.' : null);
      onSaved();
    } catch (e: any) {
      setMsg({ ok: false, text: e.message || 'Save failed' });
    } finally {
      setSaving(false);
    }
  };
  const removePin = async () => {
    if (!window.confirm('Remove the event PIN? The event link alone will open the team’s pages.')) return;
    setSaving(true);
    setPinMsg(null);
    try {
      const res = await fetch(`/api/admin/certificates/courses/${course.id}/badges`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scanner_pin: null }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Save failed');
      setPinMsg('PIN removed. The event link opens the pages without one.');
      onSaved();
    } catch (e: any) {
      setMsg({ ok: false, text: e.message || 'Save failed' });
    } finally {
      setSaving(false);
    }
  };

  const times = formatEventTimes(course.event_start_time, course.event_end_time);

  return (
    <section className={tone.amber}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 mb-3">
        <h2 className="text-base font-bold">Event settings</h2>
        <span className="text-xs text-gray-600 dark:text-gray-400">
          {formatCourseDates(course.course_date, course.course_end_date)}
          {times ? ` · ${times}` : ''} · Eastern
        </span>
      </div>

      <label className="flex items-start gap-2.5 mb-3 cursor-pointer">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="mt-0.5 h-4 w-4 accent-amber-500" />
        <span className="text-sm">
          <span className="font-semibold">Use badges and QR check-in for this course</span>
        </span>
      </label>

      <div className="grid sm:grid-cols-2 gap-x-4 gap-y-3">
        <label className="text-sm sm:col-span-2">
          <span className="block font-medium mb-1">
            Badge tagline <span className="font-normal text-xs text-gray-500">· gold line under the event name</span>
          </span>
          <input
            type="text"
            maxLength={80}
            value={tagline}
            onChange={(e) => setTagline(e.target.value)}
            placeholder="Optional, e.g. Ready Today, Resilient Tomorrow"
            className={inputCls + ' w-full'}
          />
        </label>
        <label className="text-sm">
          <span className="block font-medium mb-1">Event start time</span>
          <input type="time" value={start} onChange={(e) => setStart(e.target.value)} className={inputCls + ' w-full'} />
        </label>
        <label className="text-sm">
          <span className="block font-medium mb-1">Event end time</span>
          <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} className={inputCls + ' w-full'} />
        </label>
        <label className="text-sm">
          <span className="flex items-center gap-1 font-medium mb-1">
            Lunch break (minutes)
            <InfoTip>Taken out of everyone&apos;s hours for the time they were there during lunch.</InfoTip>
          </span>
          <input
            type="text"
            inputMode="numeric"
            value={lunch}
            onChange={(e) => setLunch(e.target.value.replace(/\D/g, '').slice(0, 3))}
            placeholder="e.g. 45"
            className={inputCls + ' w-full'}
          />
        </label>
        <label className="text-sm">
          <span className="flex items-center gap-1 font-medium mb-1">
            Lunch starts
            <InfoTip>Optional. Not set: lunch is counted in the middle of the day.</InfoTip>
          </span>
          <input type="time" value={lunchStart} onChange={(e) => setLunchStart(e.target.value)} className={inputCls + ' w-full'} />
        </label>
        <label className="text-sm">
          <span className="flex items-center gap-1 font-medium mb-1">
            Registration fee
            <InfoTip>What a walk-in owes. People imported from AMO keep their AMO balance.</InfoTip>
          </span>
          <span className="flex items-center gap-1">
            <span className="text-gray-500">$</span>
            <input
              type="text"
              inputMode="decimal"
              value={fee}
              onChange={(e) => setFee(e.target.value.replace(/[^0-9.]/g, ''))}
              placeholder="e.g. 100"
              className={inputCls + ' w-full'}
            />
          </span>
        </label>
        <label className="text-sm">
          <span className="flex items-center gap-1 font-medium mb-1">
            Event PIN <span className="font-normal text-gray-500">(optional)</span>
            {course.has_pin && <span className="text-green-600 font-normal">· set</span>}
            <InfoTip>
              Not needed: the event link alone opens the team&apos;s pages. Set a PIN if you want them to type it too (numbers
              only). Setting, changing or removing it signs out every phone and tablet.
            </InfoTip>
          </span>
          <span className="flex gap-2">
            <input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              pattern="[0-9]*"
              maxLength={8}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && pin) {
                  e.preventDefault();
                  save();
                }
              }}
              placeholder={course.has_pin ? 'New PIN to change it' : 'No PIN (4–8 numbers)'}
              className={inputCls + ' w-full min-w-0'}
            />
            <button
              type="button"
              onClick={save}
              disabled={saving || !pin}
              className={btn + ' bg-amber-500 text-white hover:bg-amber-600 disabled:opacity-40 shrink-0'}
              title={pin ? 'Save the new PIN (and the other settings)' : 'Type a new PIN first'}
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Save PIN
            </button>
          </span>
          {pinMsg && <span className="block text-xs font-semibold text-green-700 dark:text-green-400 mt-1">{pinMsg}</span>}
          {course.has_pin && <CurrentPin pin={course.pin ?? null} onRemove={removePin} />}
        </label>
      </div>

      <div className="flex items-center gap-3 mt-4">
        <button type="button" onClick={save} disabled={saving} className={btn + ' bg-amber-500 text-white hover:bg-amber-600'}>
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
          Save settings
        </button>
        {msg && <span className={`text-sm ${msg.ok ? 'text-green-600' : 'text-red-600'}`}>{msg.text}</span>}
      </div>
    </section>
  );
}

/** Optional Name Badge sponsor: logo on the front (small) and back (larger) of every badge. Saves right away. */
function BadgeSponsorField({ course, onSaved }: { course: Course; onSaved: () => void }) {
  const [name, setName] = useState(course.badge_sponsor_name || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const save = async (body: Record<string, any>) => {
    const res = await fetch(`/api/admin/certificates/courses/${course.id}/badges`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not save');
    onSaved();
  };
  // Saved sponsors (v56) to pick from.
  const [saved, setSaved] = useState<Sponsor[]>([]);
  useEffect(() => {
    loadSponsors().then(setSaved).catch(() => {});
  }, []);
  const pick = async (id: string) => {
    const sp = saved.find((x) => x.id === id);
    if (!sp) return;
    setBusy(true);
    setErr(null);
    try {
      await save({ badge_sponsor_logo_url: sp.logo_url, badge_sponsor_name: sp.name });
      setName(sp.name);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const upload = async (file: File) => {
    if (!name.trim()) {
      setErr('Type the sponsor name first, so the logo is saved to the sponsor list too.');
      if (fileRef.current) fileRef.current.value = '';
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      // Logos are shared with the sponsor list, so the old one isn't deleted.
      const url = await uploadSponsorLogo(file);
      await saveSponsor('POST', { name, logo_url: url }).catch(() => null);
      loadSponsors().then(setSaved).catch(() => {});
      await save({ badge_sponsor_logo_url: url, badge_sponsor_name: name });
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };
  const remove = async () => {
    if (!window.confirm('Remove the sponsor logo from the badges?')) return;
    setBusy(true);
    try {
      await save({ badge_sponsor_logo_url: null, badge_sponsor_name: null });
      setName('');
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const logo = course.badge_sponsor_logo_url;
  return (
    <section className={tone.violet + ' text-sm'}>
      <h2 className="text-base font-bold mb-2 flex items-center gap-1.5">
        Name Badge sponsor <span className="text-sm font-normal text-gray-500">· optional</span>
        <InfoTip>
          Their logo prints on the front (&ldquo;Name badges sponsored by&rdquo;) and on the back of every badge. PNG, JPG or WebP up
          to 2 MB; a transparent PNG looks best. Saves right away.
        </InfoTip>
      </h2>
      {saved.length > 0 && (
        <label className="flex flex-wrap items-center gap-2 mb-2">
          <span className="font-medium">Choose a saved sponsor</span>
          <select
            value={saved.find((x) => x.logo_url === logo)?.id || ''}
            onChange={(e) => e.target.value && pick(e.target.value)}
            disabled={busy}
            className={inputCls + ' flex-1 min-w-[12rem]'}
          >
            <option value="">{logo ? 'Other (uploaded below)' : 'Pick one…'}</option>
            {saved.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {logo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logo} alt={name || 'Sponsor logo'} className="h-12 max-w-[10rem] object-contain bg-white rounded border border-gray-200 p-1" />
        )}
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => logo && name.trim() !== (course.badge_sponsor_name || '') && save({ badge_sponsor_name: name }).catch((e) => setErr(e.message))}
          placeholder="Sponsor name, e.g. Summit Insurance Group"
          className={inputCls + ' flex-1 min-w-[12rem]'}
        />
        <label className={btn + ' bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 cursor-pointer'}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
          {logo ? 'Replace logo' : 'Upload logo'}
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            disabled={busy}
            onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
          />
        </label>
        {logo && (
          <button type="button" onClick={remove} disabled={busy} className="text-red-600 hover:underline text-sm">
            Remove
          </button>
        )}
      </div>
      {err && <p className="text-sm text-red-600 mt-2">{err}</p>}
      {logo && <p className="text-xs text-green-700 dark:text-green-400 mt-2">On every badge. Reprint badges already printed if you want the logo on them.</p>}
    </section>
  );
}

/**
 * Sponsor table tents (v56): tick this event's sponsors from the saved list,
 * then print one folded tent per sponsor (the ITA design, lib/badges/sponsor-tent.ts).
 */
/** Setup tab: how many badges the printer has marked printed (v54), who last
 *  marked some, and links to the ones still to print. Cancelled people get no badge. */
function BadgesPrintedLine({ courseId, registrants, onShowUnprinted }: { courseId: string; registrants: Registrant[]; onShowUnprinted: () => void }) {
  const need = registrants.filter((r) => !r.cancelled_at);
  const printed = need.filter((r) => r.badge_printed_at);
  const left = need.length - printed.length;
  const last = printed.reduce<Registrant | null>((m, r) => (!m || r.badge_printed_at! > m.badge_printed_at! ? r : m), null);
  if (!need.length) return null;
  return (
    <section className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl px-4 py-3 text-sm flex flex-wrap items-center gap-x-4 gap-y-2">
      <span className="inline-flex items-center gap-2 font-bold">
        <Printer className="w-4 h-4 text-[#1B2E5B] dark:text-blue-300" />
        Badges printed: {printed.length} of {need.length}
      </span>
      {last ? (
        <span className="text-gray-600 dark:text-gray-400">
          Last marked{last.badge_printed_by ? ` by ${last.badge_printed_by}` : ''}, {printedWhen(last.badge_printed_at!)}
        </span>
      ) : (
        <span className="text-gray-500">None marked printed yet.</span>
      )}
      {left > 0 && printed.length > 0 && (
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <button type="button" onClick={onShowUnprinted} className="font-semibold text-amber-700 dark:text-amber-400 hover:underline">
            See the {left} not printed yet
          </button>
          <Link href={`/admin/certificates/${courseId}/badges/print`} className="font-semibold text-amber-700 dark:text-amber-400 hover:underline">
            Print them
          </Link>
        </span>
      )}
      {left === 0 && (
        <span className="inline-flex items-center gap-1 font-semibold text-green-700 dark:text-green-400">
          <Check className="w-4 h-4" /> All printed
        </span>
      )}
    </section>
  );
}

function SponsorTentsCard({ course, onSaved }: { course: Course; onSaved: () => void }) {
  const [sponsors, setSponsors] = useState<Sponsor[] | null>(null);
  const [picked, setPicked] = useState<string[]>(course.tent_sponsor_ids || []);
  const [q, setQ] = useState('');
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    loadSponsors().then(setSponsors).catch((e) => setErr(e.message));
  }, []);
  useEffect(() => setPicked(course.tent_sponsor_ids || []), [course.tent_sponsor_ids]);
  const save = async (ids: string[]) => {
    setPicked(ids);
    setErr(null);
    const res = await fetch(`/api/admin/certificates/courses/${course.id}/badges`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tent_sponsor_ids: ids }),
    });
    if (!res.ok) setErr((await res.json().catch(() => ({}))).error || 'Could not save');
    else onSaved();
  };
  const toggle = (id: string) => save(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const chosen = (sponsors || []).filter((x) => picked.includes(x.id));
  const shown = (sponsors || []).filter((x) => !q.trim() || x.name.toLowerCase().includes(q.trim().toLowerCase()));

  // The tents PDF in Files to print follows the ticks: rebuilt a moment after
  // they change (or when a ticked sponsor's logo, the event name or dates
  // change), removed when nothing is ticked.
  const dates = formatCourseDates(course.course_date, course.course_end_date);
  const key = chosen.length ? keyOf([chosen.map((x) => [x.id, x.logo_url]), course.name, dates]) : '';
  const latest = useRef({ chosen, key, name: course.name, dates });
  latest.current = { chosen, key, name: course.name, dates };
  const running = useRef(false);
  const again = useRef(false);
  const [fileStatus, setFileStatus] = useState<'idle' | 'updating' | 'saved' | 'dismissed' | 'error'>('idle');
  const force = useRef(false);
  const syncFile = useCallback(async () => {
    if (running.current) {
      again.current = true;
      return;
    }
    running.current = true;
    try {
      do {
        again.current = false;
        const cur = latest.current;
        if (!cur.chosen.length) {
          await removeGeneratedFile(course.id, 'sponsor_tents');
          setFileStatus('idle');
        } else {
          setFileStatus('updating');
          const forced = force.current;
          force.current = false;
          const r = await syncGeneratedFile(
            course.id,
            'sponsor_tents',
            cur.key,
            () =>
              buildSponsorTentsPdf({
                sponsors: cur.chosen,
                eventName: cur.name,
                dates: cur.dates,
                sealUrl: `${window.location.origin}/certificates/ita-logo.png`,
              }),
            cur.chosen.length,
            forced
          );
          setFileStatus(r === 'dismissed' ? 'dismissed' : 'saved');
        }
      } while (again.current);
      setErr(null);
    } catch (e: any) {
      setErr(e.message);
      setFileStatus('error');
    } finally {
      running.current = false;
    }
  }, [course.id]);
  useEffect(() => {
    if (!sponsors) return;
    const t = setTimeout(syncFile, 1200);
    return () => clearTimeout(t);
  }, [sponsors, key, syncFile]);
  // Removed (or changed) from Files to print: show where it stands.
  useEffect(() => {
    if (!sponsors) return;
    window.addEventListener(PRINT_FILES_CHANGED, syncFile);
    return () => window.removeEventListener(PRINT_FILES_CHANGED, syncFile);
  }, [sponsors, syncFile]);

  return (
    <section className={tone.violet + ' text-sm'}>
      <h2 className="text-base font-bold mb-2 flex items-center gap-1.5">
        Sponsor table tents
        <InfoTip>
          Tick this event&apos;s sponsors. Their tents (one folded tent per sponsor on letter paper, with their logo, the
          event name and dates) go into <strong>Files to print</strong> as one PDF, and it updates when you tick or untick
          sponsors. Add or change logos on the{' '}
          <Link href="/admin/certificates/sponsors" className="font-semibold underline">
            Sponsors
          </Link>{' '}
          page.
        </InfoTip>
      </h2>
      {!sponsors ? (
        <p className="text-gray-500">{err || 'Loading…'}</p>
      ) : !sponsors.length ? (
        <p className="text-gray-600 dark:text-gray-400">
          No saved sponsors yet.{' '}
          <Link href="/admin/certificates/sponsors" className="font-semibold underline">
            Add sponsors
          </Link>
          .
        </p>
      ) : (
        <>
          {sponsors.length > 8 && (
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search sponsors" className={inputCls + ' w-full mb-2'} />
          )}
          <ul className="max-h-64 overflow-y-auto grid sm:grid-cols-2 gap-1.5 pr-1">
            {shown.map((x) => (
              <li key={x.id}>
                <label className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 cursor-pointer">
                  <input type="checkbox" checked={picked.includes(x.id)} onChange={() => toggle(x.id)} className="h-4 w-4 accent-violet-600" />
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={x.logo_url} alt="" className="h-7 w-14 object-contain flex-shrink-0" />
                  <span className="truncate">{x.name}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-3 mt-3">
            <span className="font-medium">
              {chosen.length ? `${chosen.length} sponsor${chosen.length === 1 ? '' : 's'} ticked` : 'No sponsors ticked'}
            </span>
            {fileStatus === 'updating' ? (
              <span className="inline-flex items-center gap-1.5 text-violet-700 dark:text-violet-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Updating the tents file…
              </span>
            ) : fileStatus === 'error' ? (
              <button type="button" onClick={syncFile} className="font-semibold text-red-600 hover:underline">
                Try again
              </button>
            ) : fileStatus === 'dismissed' && chosen.length ? (
              <span className="text-gray-600 dark:text-gray-400">
                Removed from Files to print.{' '}
                <button
                  type="button"
                  onClick={() => {
                    force.current = true;
                    syncFile();
                  }}
                  className="font-semibold text-violet-700 dark:text-violet-400 hover:underline"
                >
                  Add it back
                </button>
              </span>
            ) : chosen.length ? (
              <span className="inline-flex items-center gap-1 text-green-700 dark:text-green-400">
                <Check className="w-3.5 h-3.5" /> In Files to print below
              </span>
            ) : null}
            {chosen.length > 0 && (
              <button type="button" onClick={() => save([])} className="text-gray-600 dark:text-gray-400 hover:underline">
                Clear ticks
              </button>
            )}
          </div>

        </>
      )}
      {err && sponsors && <p className="text-red-600 mt-2">{err}</p>}
    </section>
  );
}

/** The event PIN, hidden until "Show", so it isn't forgotten. */
function CurrentPin({ pin, onRemove }: { pin: string | null; onRemove: () => void }) {
  const [show, setShow] = useState(false);
  const [copied, setCopied] = useState(false);
  const remove = (
    <button type="button" onClick={onRemove} className="text-xs text-red-600 hover:underline">
      Remove PIN
    </button>
  );
  if (!pin) {
    return (
      <span className="block text-xs text-amber-700 dark:text-amber-400 mt-1">
        This PIN was set before PINs were saved, so it can&apos;t be shown. Enter it again (or a new one) and save to
        see it here. {remove}
      </span>
    );
  }
  return (
    <span className="flex items-center gap-2 mt-2 text-sm">
      <span className="text-gray-500">Current PIN:</span>
      <span className="font-mono font-bold tracking-widest">{show ? pin : '•'.repeat(pin.length)}</span>
      <button type="button" onClick={() => setShow((v) => !v)} className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline">
        {show ? 'Hide' : 'Show'}
      </button>
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(pin);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          } catch {
            window.prompt('Event PIN:', pin);
          }
        }}
        className="text-xs text-gray-600 dark:text-gray-300 hover:underline"
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
      {remove}
    </span>
  );
}

type AdminPrintFile = {
  id: string;
  file_name: string;
  size_bytes: number | null;
  copies: number;
  paper_size: string | null;
  notes: string | null;
  printed_at: string | null;
  printed_by: string | null;
  download_url: string | null;
  preview_url: string | null;
  // Made by the app (v57): 'sponsor_tents' | 'signup_sign'.
  generated?: string | null;
};

/** Files for whoever prints (Lydia) to download, print N copies of, and tick "Printed". */
/** One file on the Setup tab: printed tick, name, then notes, copies and paper
 *  size, saved together with the Save button (lit up once something changed). */
function PrintFileRow({
  f,
  patch,
  onPreview,
  onRemove,
}: {
  f: AdminPrintFile;
  patch: (id: string, body: Record<string, any>) => Promise<boolean>;
  onPreview: () => void;
  onRemove: () => void;
}) {
  const [notes, setNotes] = useState(f.notes || '');
  const [copies, setCopies] = useState(String(f.copies));
  const [paper, setPaper] = useState<string | null>(f.paper_size);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  // Pick up the saved values after a reload (e.g. another tab saved them).
  useEffect(() => {
    setNotes(f.notes || '');
    setCopies(String(f.copies));
    setPaper(f.paper_size);
  }, [f.notes, f.copies, f.paper_size]);

  const n = parseInt(copies, 10);
  const copiesOk = Number.isFinite(n) && n >= 0 && n <= 10000;
  const dirty = notes.trim() !== (f.notes || '') || (copiesOk && n !== f.copies) || (paper || null) !== (f.paper_size || null);
  const save = async () => {
    if (!dirty || !copiesOk || saving) return;
    setSaving(true);
    const ok = await patch(f.id, { notes: notes.trim() || null, copies: n, paper_size: paper || null });
    setSaving(false);
    if (ok) {
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    }
  };
  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') save();
  };

  return (
    <li className="px-3 py-2.5 space-y-2">
      <div className="flex items-center gap-3">
        <input
          type="checkbox"
          checked={!!f.printed_at}
          onChange={() => patch(f.id, { printed: !f.printed_at })}
          className="h-4 w-4 accent-green-600 cursor-pointer flex-shrink-0"
          title={f.printed_at ? `Printed ${printedWhen(f.printed_at)}${f.printed_by ? ` by ${f.printed_by}` : ''}` : 'Not printed yet'}
          aria-label={`Printed: ${f.file_name}`}
        />
        <div className="flex-1 min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1">
          {f.download_url ? (
            <a href={f.download_url} className="font-medium hover:underline [overflow-wrap:anywhere]">
              {f.file_name}
            </a>
          ) : (
            <span className="font-medium [overflow-wrap:anywhere]">{f.file_name}</span>
          )}
          {f.preview_url && printKind(f.file_name) && (
            <button
              type="button"
              onClick={onPreview}
              className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold border border-gray-300 dark:border-gray-700 rounded-md hover:bg-gray-50 dark:hover:bg-gray-800"
              title="Preview this file"
            >
              <Eye className="w-3.5 h-3.5" /> Preview
            </button>
          )}
          <span className="text-xs text-gray-500 whitespace-nowrap">
            {fileSize(f.size_bytes)}
            {f.printed_at && <span className="text-green-700 dark:text-green-400 font-semibold"> · Printed {printedWhen(f.printed_at)}</span>}
          </span>
        </div>
        {f.generated && (
          <span
            className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 flex-shrink-0"
            title={f.generated === 'sponsor_tents' ? 'Updates when you tick sponsors in Sponsor table tents.' : 'Made from the walk-in sign-up QR code.'}
          >
            Made automatically
          </span>
        )}
        <button type="button" onClick={onRemove} className="text-red-600 hover:text-red-700 flex-shrink-0" aria-label={`Remove ${f.file_name}`} title="Remove">
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2 pl-7">
        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onKeyDown={onEnter}
          placeholder="Notes for the printer (e.g. color, staple)"
          className={inputCls + ' w-64 max-w-full py-1.5'}
          aria-label={`Notes for ${f.file_name}`}
        />
        <label className="flex items-center gap-1.5">
          <span className="text-xs text-gray-500">Copies</span>
          <input
            type="number"
            min={0}
            max={10000}
            value={copies}
            onChange={(e) => setCopies(e.target.value)}
            onKeyDown={onEnter}
            className={inputCls + ' w-20 py-1.5'}
          />
        </label>
        <PaperSizeSelect value={paper} onChange={setPaper} compact live />
        <button
          type="button"
          onClick={save}
          disabled={!dirty || !copiesOk || saving}
          className={
            'inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-semibold rounded-lg ' +
            (dirty && copiesOk ? 'bg-amber-500 text-white hover:bg-amber-600' : 'border border-gray-200 dark:border-gray-700 text-gray-400')
          }
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : saved && !dirty ? <Check className="w-4 h-4" /> : null}
          {saving ? 'Saving…' : saved && !dirty ? 'Saved' : 'Save'}
        </button>
      </div>
    </li>
  );
}

function PrintFilesCard({ courseId }: { courseId: string }) {
  const api = `/api/admin/certificates/courses/${courseId}/files`;
  const [files, setFiles] = useState<AdminPrintFile[] | null>(null);
  const [copies, setCopies] = useState('1');
  // Paper size for the next upload(s) (v50).
  const [paper, setPaper] = useState<string | null>('Letter (8.5 × 11 in)');
  const [uploading, setUploading] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // File open in the Preview window.
  const [previewing, setPreviewing] = useState<AdminPrintFile | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(api, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not load files');
      setFiles(json.files);
    } catch (e: any) {
      setErr(e.message);
    }
  }, [api]);
  useEffect(() => {
    load();
    // Sponsor tents / sign-up sign rebuilt elsewhere on the Setup tab.
    window.addEventListener(PRINT_FILES_CHANGED, load);
    return () => window.removeEventListener(PRINT_FILES_CHANGED, load);
  }, [load]);

  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    setErr(null);
    for (const file of Array.from(list)) {
      setUploading(file.name);
      try {
        const res = await fetch(api, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ file_name: file.name, size_bytes: file.size, content_type: file.type, copies: parseInt(copies, 10) || 1, paper_size: paper }),
        });
        const start = await res.json();
        if (!res.ok) throw new Error(start.error || 'Could not upload');
        // Straight to storage (bypasses the 4.5 MB limit on server functions).
        const { error } = await getSupabaseClient()
          .storage.from(start.bucket)
          .uploadToSignedUrl(start.path, start.token, file, { contentType: file.type || 'application/octet-stream' });
        if (error) {
          await fetch(`${api}?id=${start.id}`, { method: 'DELETE' });
          throw new Error(error.message);
        }
        await fetch(api, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: start.id, uploaded: true }) });
      } catch (e: any) {
        setErr(`${file.name}: ${e.message}`);
      }
    }
    setUploading(null);
    if (fileInput.current) fileInput.current.value = '';
    load();
  };

  const patch = async (id: string, body: Record<string, any>) => {
    const res = await fetch(api, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...body }) });
    if (!res.ok) setErr((await res.json().catch(() => ({}))).error || 'Could not save');
    else setErr(null);
    await load();
    return res.ok;
  };
  const remove = async (f: AdminPrintFile) => {
    if (f.generated) {
      const where = f.generated === 'sponsor_tents' ? 'Sponsor table tents' : 'Event link for the team';
      if (!window.confirm(`Remove "${f.file_name}" from Files to print? It disappears from the print page too, and won't be made again unless something in it changes. You can add it back in ${where}.`)) return;
      try {
        await dismissGeneratedFile(courseId, f.generated as GeneratedKind);
      } catch (e: any) {
        setErr(e.message);
      }
      load();
      return;
    }
    if (!window.confirm(`Remove "${f.file_name}"? It disappears from the print page too.`)) return;
    await fetch(`${api}?id=${f.id}`, { method: 'DELETE' });
    load();
  };

  return (
    <section className={tone.rose}>
      <h2 className="text-base font-bold mb-3 flex items-center gap-1.5">
        Files to print
        <InfoTip>
          Agendas, handouts, sign-in sheets… They show on the print page (Print badges &amp; files on the event link), where
          the printer downloads each one and ticks <strong>Printed</strong>. Up to 50 MB each. Preview works for PDFs and
          pictures; to check a Word or Excel file, click its name to download it.
        </InfoTip>
      </h2>
      <div className="flex flex-wrap items-end gap-3 mb-3">
        <label className="text-sm">
          <span className="block font-medium mb-1">Copies of each</span>
          <input
            type="number"
            min={1}
            max={10000}
            value={copies}
            onChange={(e) => setCopies(e.target.value)}
            className={inputCls + ' w-24'}
          />
        </label>
        <div className="text-sm">
          <span className="block font-medium mb-1">Paper size</span>
          <PaperSizeSelect value={paper} onChange={setPaper} />
        </div>
        <label className={btn + ' bg-amber-500 text-white hover:bg-amber-600 cursor-pointer'}>
          {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
          {uploading ? `Uploading ${uploading}…` : 'Upload files'}
          <input ref={fileInput} type="file" multiple className="hidden" disabled={!!uploading} onChange={(e) => upload(e.target.files)} />
        </label>
      </div>
      {err && <p className="text-sm text-red-600 mb-3">{err}</p>}
      {!files ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : !files.length ? (
        <p className="text-sm text-gray-500">No files yet.</p>
      ) : (
        <ul className="divide-y divide-gray-100 dark:divide-gray-800 border border-gray-200 dark:border-gray-800 rounded-lg text-sm bg-white dark:bg-gray-900">
          {files.map((f) => (
            <PrintFileRow key={f.id} f={f} patch={patch} onPreview={() => setPreviewing(f)} onRemove={() => remove(f)} />
          ))}
        </ul>
      )}
      {previewing && <FilePreview file={previewing} onClose={() => setPreviewing(null)} />}
    </section>
  );
}

/** Full-screen look at an uploaded file (PDF or picture), to check it's the right one. */
function FilePreview({ file, onClose }: { file: AdminPrintFile; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const kind = printKind(file.file_name);
  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-2 sm:p-6" onClick={onClose}>
      <div className="bg-white dark:bg-gray-900 w-full max-w-5xl h-full rounded-xl flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 px-4 py-2.5 border-b border-gray-200 dark:border-gray-800">
          <div className="flex-1 min-w-0">
            <div className="font-semibold truncate">{file.file_name}</div>
            <div className="text-xs text-red-600">
              {file.copies} {file.copies === 1 ? 'copy' : 'copies'}
              {file.paper_size ? ` · ${file.paper_size}` : ''}
              {file.notes ? <span className="text-gray-500"> · {file.notes}</span> : null}
            </div>
          </div>
          {file.preview_url && (
            <a href={file.preview_url} target="_blank" rel="noreferrer" className="text-sm font-medium hover:underline whitespace-nowrap">
              Open in new tab
            </a>
          )}
          <button type="button" onClick={onClose} aria-label="Close preview" className="p-1 hover:bg-gray-100 dark:hover:bg-gray-800 rounded">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="flex-1 min-h-0 bg-gray-100 dark:bg-gray-950">
          {kind === 'pdf' ? (
            <iframe src={file.preview_url || ''} title={file.file_name} className="w-full h-full border-0" />
          ) : (
            <div className="w-full h-full overflow-auto flex items-start justify-center p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={file.preview_url || ''} alt={file.file_name} className="max-w-full h-auto shadow" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Attendees tab: Import registrants, open when nobody is on the list yet,
 *  otherwise behind a button so the list keeps its room. */
function ImportSection({
  courseId,
  startOpen,
  fee,
  onImported,
}: {
  courseId: string;
  startOpen: boolean;
  fee: string;
  onImported: () => void;
}) {
  const [open, setOpen] = useState(startOpen);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const addButton = (
    <button type="button" onClick={() => setAdding(true)} className={btn + ' bg-white dark:bg-gray-900 border border-emerald-600 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-900/20'}>
      <UserPlus className="w-4 h-4" /> Add registrant
    </button>
  );
  const addDialog = (
    <>
      {added && (
        <p className="mb-2 text-sm text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
          <Check className="w-4 h-4" /> {added}
        </p>
      )}
      {adding && (
        <EditRegistrant
          addTo={courseId}
          fee={fee}
          onClose={() => setAdding(false)}
          onSaved={(t) => {
            setAdding(false);
            setAdded(t);
            onImported();
          }}
        />
      )}
    </>
  );
  useEffect(() => {
    if (startOpen) setOpen(true);
  }, [startOpen]);
  if (!open)
    return (
      <div className="mb-3">
        {addDialog}
        <div className="flex justify-end gap-2">
          {addButton}
          <button type="button" onClick={() => setOpen(true)} className={btn + ' bg-emerald-600 text-white hover:bg-emerald-700'}>
            <FileUp className="w-4 h-4" /> Import registrants
          </button>
        </div>
      </div>
    );
  return (
    <div className="mb-4 relative">
      {!startOpen && (
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="absolute top-3 right-3 text-gray-500 hover:text-gray-800 dark:hover:text-gray-200"
          aria-label="Close import"
          title="Close"
        >
          <X className="w-4 h-4" />
        </button>
      )}
      <ImportCard courseId={courseId} onImported={onImported} />
      {addDialog}
      <div className="mt-2 flex items-center justify-end gap-2 text-sm text-gray-500">
        Just one or two people? {addButton}
      </div>
    </div>
  );
}

function ImportCard({ courseId, onImported }: { courseId: string; onImported: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (mode: 'preview' | 'commit', fs: File[] = files) => {
    if (!fs.length) return;
    setLoading(true);
    setError(null);
    try {
      const fd = new FormData();
      fs.forEach((f) => fd.append('file', f));
      fd.set('mode', mode);
      const res = await fetch(`/api/admin/certificates/courses/${courseId}/registrants/import`, { method: 'POST', body: fd });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Import failed');
      if (mode === 'preview') {
        setPreview(json);
        setDone(null);
      } else {
        const w = json.written;
        setDone(
          json.balancesOnly
            ? `Updated balances for ${w.updated_count} ${w.updated_count === 1 ? 'person' : 'people'}` +
                (w.skipped_count ? `; ${w.skipped_count} in the report aren't on this list (not added)` : '') +
                '.'
            : `Added ${w.inserted_count}, updated ${w.updated_count}` + (w.skipped_count ? `, skipped ${w.skipped_count}` : '') + '.'
        );
        setPreview(null);
        setFiles([]);
        if (inputRef.current) inputRef.current.value = '';
        onImported();
      }
    } catch (e: any) {
      setError(e.message || 'Import failed');
    } finally {
      setLoading(false);
    }
  };

  const reset = () => {
    setFiles([]);
    setPreview(null);
    setError(null);
    if (inputRef.current) inputRef.current.value = '';
  };

  const merged = preview?.summary.merged;
  return (
    <section className={tone.emerald}>
      <h2 className="text-base font-bold mb-1 flex items-center gap-1.5">
        Import registrants
        <InfoTip>
          Choose both files from AMO as they are, together: the event&apos;s <strong>Attendee List</strong> and its{' '}
          <strong>Financial Report</strong>. You get everyone with their type (from what they registered for) and what they
          still owe. Re-uploading updates people already on the list and keeps their badges and QR codes; people you edited
          by hand keep your changes (only payments update). The Financial Report on its own only updates payments. Payments
          taken at the door or marked by you stay paid.
        </InfoTip>
      </h2>
      <p className="text-xs text-gray-600 dark:text-gray-400 mb-3">AMO Attendee List + Financial Report (choose both at once).</p>

      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".xlsx,.csv"
          onChange={(e) => {
            const fs = Array.from(e.target.files || []).slice(0, 2);
            setFiles(fs);
            setPreview(null);
            setDone(null);
            if (fs.length) submit('preview', fs);
          }}
          className="text-sm"
        />
        {loading && <Loader2 className="w-4 h-4 animate-spin text-gray-500" />}
        {done && (
          <span className="inline-flex items-center gap-1 text-sm text-green-600">
            <Check className="w-4 h-4" /> {done}
          </span>
        )}
      </div>
      {error && <p className="text-sm text-red-600 mt-3">{error}</p>}

      {preview && (
        <div className="mt-5 space-y-3">
          {preview.summary.balancesOnly && (
            <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/20 px-4 py-3 text-sm text-blue-900 dark:text-blue-200">
              <strong>Financial Report only: payments only.</strong> Balances update for people already on this list. Nobody is
              added and no details change. To add people too, choose the Attendee List with it.
            </div>
          )}
          {merged && (
            <div className="text-sm">
              <span className="text-green-700 dark:text-green-400">
                Payments from the Financial Report matched for <strong>{merged.matched}</strong> of {preview.summary.total}.
              </span>
              {merged.unmatched.length > 0 && (
                <span className="text-amber-700 dark:text-amber-400">
                  {' '}
                  Not in the report (payment left as it is):{' '}
                  {merged.unmatched.map((u) => `${u.first} ${u.last}`).join(', ')}.
                </span>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-4 text-sm">
            {preview.summary.balancesOnly ? (
              <>
                <span><strong>{preview.summary.alreadyRegistered}</strong> on the list (balance will be updated)</span>
                {!!preview.summary.notOnList && (
                  <span className="text-amber-600"><strong>{preview.summary.notOnList}</strong> not on this list (not added)</span>
                )}
              </>
            ) : (
              <>
                <span><strong>{preview.summary.new}</strong> new</span>
                <span><strong>{preview.summary.alreadyRegistered}</strong> already registered (will be updated)</span>
              </>
            )}
            {preview.summary.missingFields > 0 && (
              <span className="text-red-600"><strong>{preview.summary.missingFields}</strong> with problems (skipped)</span>
            )}
            {preview.summary.inFileDupes > 0 && (
              <span className="text-amber-600"><strong>{preview.summary.inFileDupes}</strong> duplicates in file (skipped)</span>
            )}
            {!!preview.summary.balanceDue && (
              <span className="text-red-600"><strong>{preview.summary.balanceDue}</strong> with a balance due</span>
            )}
            {preview.summary.missingTitle > 0 && !preview.summary.balancesOnly && (
              <span className="text-amber-600"><strong>{preview.summary.missingTitle}</strong> without a title</span>
            )}
          </div>
          <div className="max-h-80 overflow-auto border border-gray-200 dark:border-gray-800 rounded-lg">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-800 sticky top-0">
                <tr className="text-left">
                  <th className="px-3 py-2">Row</th>
                  <th className="px-3 py-2">Name</th>
                  <th className="px-3 py-2">Title</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2">Balance due</th>
                  <th className="px-3 py-2">Township / County / Org</th>
                  <th className="px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.row_number} className="border-t border-gray-100 dark:border-gray-800">
                    <td className="px-3 py-1.5 text-gray-500">{r.row_number}</td>
                    <td className="px-3 py-1.5">
                      {r.first} {r.last}
                      <div className="text-xs text-gray-500">{r.email}</div>
                    </td>
                    <td className="px-3 py-1.5">{r.title || <span className="text-amber-600">—</span>}</td>
                    <td className="px-3 py-1.5">{r.registrant_type || <span className="text-gray-400">Attendee</span>}</td>
                    <td className="px-3 py-1.5">
                      {r.balance_due == null ? (
                        <span className="text-gray-400">—</span>
                      ) : r.balance_due > 0 ? (
                        <span className="text-red-600 font-semibold">${r.balance_due.toFixed(2)}</span>
                      ) : (
                        <span className="text-green-600">Paid</span>
                      )}
                    </td>
                    <td className="px-3 py-1.5">
                      {[townshipLabel(r.township), r.county ? `${r.county} County` : null].filter(Boolean).join(', ') || r.organization || '—'}
                    </td>
                    <td className="px-3 py-1.5">
                      {r.issues.length ? (
                        <span className="inline-flex items-center gap-1 text-red-600">
                          <AlertTriangle className="w-3.5 h-3.5" /> {r.issues.join('; ')}
                        </span>
                      ) : r.inFileDuplicate ? (
                        <span className="text-amber-600">Duplicate in file</span>
                      ) : r.alreadyRegistered ? (
                        <span className="text-gray-500">{preview.summary.balancesOnly ? 'Update balance' : 'Update'}</span>
                      ) : preview.summary.balancesOnly ? (
                        <span className="text-amber-600">Not on this list</span>
                      ) : (
                        <span className="text-green-600">New</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => submit('commit')} disabled={loading} className={btn + ' bg-amber-500 text-white hover:bg-amber-600'}>
              <Upload className="w-4 h-4" /> {preview.summary.balancesOnly ? 'Update balances' : 'Save registrants'}
            </button>
            <button type="button" onClick={reset} disabled={loading} className={btn + ' bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700'}>
              <RotateCcw className="w-4 h-4" /> Start over
            </button>
          </div>
        </div>
      )}
      {!preview && !files.length && !done && (
        <p className="mt-3 inline-flex items-center gap-1 text-xs text-gray-500">
          <FileUp className="w-3.5 h-3.5" /> You see a preview first; nothing is saved until you confirm.
        </p>
      )}
    </section>
  );
}

const TYPES = REGISTRANT_TYPES;

/** Edit one person's details. Kept by later AMO imports; copied to their certificate. */
function EditRegistrant({
  registrant,
  addTo,
  fee,
  onClose,
  onSaved,
}: {
  registrant?: Registrant;
  // Add a new registrant to this event instead of editing one.
  addTo?: string;
  // The event's registration fee: the starting amount owed for someone added by hand.
  fee?: string;
  onClose: () => void;
  onSaved: (notice: string) => void;
}) {
  const adding = !registrant;
  const r = registrant || ({ first_name: '', last_name: '', email: '', registrant_type: 'Attendee', payment_status: 'due' } as unknown as Registrant);
  const [f, setF] = useState({
    first_name: r.first_name || '',
    last_name: r.last_name || '',
    email: r.email || '',
    title: r.title || '',
    registrant_type: r.registrant_type || 'Attendee',
    township: r.township || '',
    county: r.county || '',
    organization: r.organization || '',
  });
  // Amount owed (only while they still owe): e.g. a sponsor's fee.
  const owes = r.payment_status === 'due';
  const [owed, setOwed] = useState(adding ? fee || '' : r.balance_due != null ? String(Number(r.balance_due)) : '');
  const [deskNote, setDeskNote] = useState(r.desk_note || '');
  const [askNote, setAskNote] = useState(r.ask_note || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // "Someone else is attending": the registration becomes them; the original is kept.
  const [substitute, setSubstitute] = useState(false);
  const original = inPlaceOf(r);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const types = TYPES.includes(f.registrant_type) ? TYPES : [f.registrant_type, ...TYPES];
  const toggleSubstitute = (on: boolean) => {
    setSubstitute(on);
    setF((x) =>
      on
        ? { ...x, first_name: '', last_name: '', email: '', title: '' }
        : { ...x, first_name: r.first_name || '', last_name: r.last_name || '', email: r.email || '', title: r.title || '' }
    );
  };
  const undoSubstitute = async () => {
    if (!window.confirm(`Put ${original} back as the person attending? ${r.first_name} ${r.last_name}'s name comes off this registration.`)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/certificates/registrants/${r.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ undo_substitute: true }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not save');
      onSaved(`${original} is back on this registration. Reprint their badge if needed.`);
    } catch (e: any) {
      setErr(e.message);
      setBusy(false);
    }
  };
  const badgeChanged =
    f.first_name !== (r.first_name || '') ||
    f.last_name !== (r.last_name || '') ||
    f.title !== (r.title || '') ||
    f.registrant_type !== (r.registrant_type || 'Attendee') ||
    f.township !== (r.township || '') ||
    f.county !== (r.county || '') ||
    f.organization !== (r.organization || '');

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    if (adding) {
      try {
        const res = await fetch(`/api/admin/certificates/courses/${addTo}/registrants`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...f, balance_due: owed.trim() === '' ? null : owed.trim(), desk_note: deskNote, ask_note: askNote }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Could not add');
        onSaved(`Added ${f.first_name} ${f.last_name}. Print their badge from the print page when you are ready.`);
      } catch (e: any) {
        setErr(e.message);
        setBusy(false);
      }
      return;
    }
    try {
      const res = await fetch(`/api/admin/certificates/registrants/${r.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(substitute ? { ...f, substitute: true } : f), ...(owes ? { balance_due: owed.trim() === '' ? null : owed.trim() } : {}), desk_note: deskNote, ask_note: askNote }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not save');
      onSaved(
        (substitute
          ? `Saved: ${f.first_name} ${f.last_name} is attending in place of ${original || `${r.first_name} ${r.last_name}`}.`
          : `Saved ${f.first_name} ${f.last_name}.`) +
          (json.certificate_updated ? ' Their certificate shows the new details too.' : '') +
          (badgeChanged ? ' Reprint their badge to show the change.' : '')
      );
    } catch (e: any) {
      setErr(e.message);
      setBusy(false);
    }
  };

  const field = (k: keyof typeof f, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block text-sm">
      <span className="block font-medium mb-1">{label}</span>
      <input value={f[k]} onChange={set(k)} className={inputCls + ' w-full'} {...props} />
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <form
        onSubmit={save}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-white dark:bg-gray-900 rounded-xl shadow-xl p-5 space-y-3 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold">{adding ? 'Add registrant' : substitute ? 'Someone else is attending' : 'Edit registrant'}</h3>
          <button type="button" onClick={onClose} className="p-1 text-gray-500 hover:text-gray-900" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>
        {original ? (
          <div className="rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 px-3 py-2 text-sm">
            Attending in place of <strong>{original}</strong>
            {r.substituted_for?.email ? ` (${r.substituted_for.email})` : ''}, whose registration this is.{' '}
            <button type="button" onClick={undoSubstitute} disabled={busy} className="font-semibold text-amber-800 dark:text-amber-300 underline">
              Undo: {original} is attending
            </button>
          </div>
        ) : (
          !adding && !r.is_walk_in && (
            <label className="flex items-start gap-2 text-sm rounded-lg border border-gray-200 dark:border-gray-700 px-3 py-2 cursor-pointer">
              <input type="checkbox" checked={substitute} onChange={(e) => toggleSubstitute(e.target.checked)} className="mt-0.5 h-4 w-4" />
              <span>
                <span className="font-medium">Someone else is attending</span> in place of {r.first_name} {r.last_name}. Enter
                the person attending; {r.first_name} {r.last_name} stays on record as the registrant.
              </span>
            </label>
          )
        )}
        <div className="grid grid-cols-2 gap-3">
          {field('first_name', 'First name *', { required: true, autoFocus: true })}
          {field('last_name', 'Last name *', { required: true })}
        </div>
        {field('email', adding ? 'Email *' : substitute ? 'Email * (for their certificate)' : 'Email', { type: 'email', required: substitute || adding })}
        <div className="grid grid-cols-2 gap-3">
          {field('title', 'Title')}
          <label className="block text-sm">
            <span className="block font-medium mb-1">Type</span>
            <select value={f.registrant_type} onChange={set('registrant_type')} className={inputCls + ' w-full'}>
              {types.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {field('township', 'Township', { placeholder: 'e.g. Clay' })}
          {field('county', 'County', { placeholder: 'e.g. Boone' })}
        </div>
        {field('organization', 'Organization (company or agency)', { placeholder: 'e.g. Indiana Township Association' })}
        {owes && (
          <label className="block text-sm">
            <span className="block font-medium mb-1">Amount owed</span>
            <span className="flex items-center gap-1">
              <span className="text-gray-500">$</span>
              <input
                type="text"
                inputMode="decimal"
                value={owed}
                onChange={(e) => setOwed(e.target.value.replace(/[^0-9.]/g, ''))}
                placeholder="e.g. 1500"
                className={inputCls + ' w-36'}
              />
            </span>
            <span className="block text-xs text-gray-500 mt-1">
              {adding ? 'Leave empty if they have nothing to pay. ' : ''}For someone who owes a different amount than the registration fee (e.g. a sponsor). A later AMO import replaces it
              with AMO&apos;s balance due for people in the AMO file.
            </span>
          </label>
        )}
        <label className="block text-sm">
          <span className="block font-medium mb-1">Note for check-in</span>
          <textarea
            value={deskNote}
            onChange={(e) => setDeskNote(e.target.value.slice(0, 300))}
            rows={2}
            placeholder="e.g. Payment arranged with the trustee, don't collect at the door"
            className={inputCls + ' w-full'}
          />
          <span className="block text-xs text-gray-500 mt-1">The check-in team sees this on the scanner when they find or scan this person.</span>
        </label>
        <label className="block text-sm">
          <span className="block font-medium mb-1 text-red-700 dark:text-red-400">Question to ask at their next check-in</span>
          <textarea
            value={askNote}
            onChange={(e) => setAskNote(e.target.value.slice(0, 300))}
            rows={2}
            placeholder="e.g. Ask if they want a vegetarian lunch tomorrow"
            className={inputCls + ' w-full'}
          />
          <span className="block text-xs text-gray-500 mt-1">
            Shown in red on the scanner until the desk marks it asked (they can add the answer). Changing the question asks it again.
          </span>
          {r.ask_answered_at && r.ask_note && askNote.trim() === r.ask_note && (
            <span className="block text-xs text-green-800 dark:text-green-400 mt-1">
              Asked{r.ask_answered_by ? ` by ${r.ask_answered_by}` : ''}: {r.ask_answer || 'no answer noted'}
            </span>
          )}
        </label>
        <p className="text-xs text-gray-500">
          The badge shows Township &amp; County when filled in; otherwise the Organization.
          {adding
            ? ' If they are in a later AMO import with the same email and name, the import updates them instead of adding them twice.'
            : ' Your changes are kept when you re-import the AMO file.'}
          {r.certificate_id ? ' Their issued certificate is updated too.' : ''}
        </p>
        {err && <p className="text-sm text-red-600">{err}</p>}
        <div className="flex gap-2 justify-end">
          <button type="button" onClick={onClose} className={btn + ' bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700'}>
            Cancel
          </button>
          <button type="submit" disabled={busy} className={btn + ' bg-amber-500 text-white hover:bg-amber-600'}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : adding ? <Plus className="w-4 h-4" /> : <Check className="w-4 h-4" />} {adding ? 'Add' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  );
}

/** How badge numbers work, plus "number now" / "start over" before printing. */
function BadgeNumberNote({
  courseId,
  registrants,
  onDone,
  onError,
}: {
  courseId: string;
  registrants: Registrant[];
  onDone: (text: string) => void;
  onError: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const pre = registrants.filter((r) => !r.is_walk_in);
  const numbered = pre.filter((r) => r.badge_number != null).length;
  const highest = pre.reduce((m, r) => Math.max(m, r.badge_number || 0), 0);
  const fresh = pre.length - numbered;
  const printHref = (f: number, t: number) => `/admin/certificates/${courseId}/badges/print?from=${f}&to=${t}`;
  // Late registrants (e.g. Monday's import): number them after everyone else and print only them.
  const printNew = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/certificates/courses/${courseId}/registrants/renumber`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'assign' }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not number badges');
      window.location.href = printHref(highest + 1, highest + fresh);
    } catch (e: any) {
      onError(e.message);
      setBusy(false);
    }
  };
  const run = async (mode: 'assign' | 'renumber') => {
    if (
      mode === 'renumber' &&
      !window.confirm(
        'Start the badge numbers over in last-name order?\n\nOnly do this if the badges have NOT been printed yet. Printed badges would show the wrong numbers.'
      )
    )
      return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/certificates/courses/${courseId}/registrants/renumber`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not number badges');
      onDone(mode === 'renumber' ? 'Badge numbers start over in last-name order.' : 'Badge numbers added.');
    } catch (e: any) {
      onError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="text-xs text-gray-500 mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
      <span>
        <strong className="text-gray-700 dark:text-gray-300">Badge #</strong> is printed big on the front. Numbers go in
        last-name order and are set the first time badges are opened for printing; people added later get the next
        numbers. Walk-ins are numbered separately (Walk-in #1, #2…).
        {numbered > 0 && numbered < pre.length && ` ${pre.length - numbered} not numbered yet.`}
      </span>
      {fresh > 0 && numbered > 0 && (
        <button
          type="button"
          disabled={busy}
          onClick={printNew}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 text-white font-semibold hover:bg-amber-600"
          title={`Gives the ${fresh} new people #${highest + 1}–#${highest + fresh} and opens the print page with only their badges`}
        >
          <Printer className="w-3.5 h-3.5" /> Number &amp; print the {fresh} new badge{fresh === 1 ? '' : 's'} (#{highest + 1}–#{highest + fresh})
        </button>
      )}
      {fresh > 0 && numbered === 0 && (
        <button type="button" disabled={busy} onClick={() => run('assign')} className="font-semibold text-amber-700 dark:text-amber-400 hover:underline">
          Number them now
        </button>
      )}
      {numbered > 0 && (
        <span className="inline-flex items-center gap-1">
          Print only #
          <input value={from} onChange={(e) => setFrom(e.target.value.replace(/\D/g, ''))} className={inputCls + ' w-16 py-1'} placeholder="from" aria-label="From badge number" />
          to #
          <input value={to} onChange={(e) => setTo(e.target.value.replace(/\D/g, ''))} className={inputCls + ' w-16 py-1'} placeholder="to" aria-label="To badge number" />
          {from && (
            <Link href={printHref(parseInt(from, 10), parseInt(to || String(highest), 10))} className="font-semibold text-amber-700 dark:text-amber-400 hover:underline">
              Print
            </Link>
          )}
        </span>
      )}
      {numbered > 0 && (
        <button type="button" disabled={busy} onClick={() => run('renumber')} className="text-gray-600 dark:text-gray-300 hover:underline">
          Start numbers over (before printing only)
        </button>
      )}
    </div>
  );
}

/** Small "⋯" menu for less-used row actions. */
function RowMenu({
  items,
  disabled,
}: {
  items: { label: string; onClick: () => void; icon?: React.ReactNode; danger?: boolean }[];
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // Screen position of the menu: fixed, so the table's scroll box can't clip it.
  const [pos, setPos] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const place = useCallback(() => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const right = Math.max(8, window.innerWidth - r.right);
    // Not enough room below: open upwards.
    setPos(window.innerHeight - r.bottom < 260 ? { bottom: window.innerHeight - r.top + 4, right } : { top: r.bottom + 4, right });
  }, []);
  const toggle = () => {
    if (open) return setOpen(false);
    place();
    setOpen(true);
  };
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    // Scrolling keeps the menu next to its button.
    document.addEventListener('mousedown', close);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('mousedown', close);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, place]);
  return (
    <div ref={ref} className="relative inline-block text-left">
      <button
        type="button"
        ref={btnRef}
        disabled={disabled}
        onClick={toggle}
        className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300 disabled:opacity-50"
        aria-label="More actions"
        title="More actions"
      >
        {disabled ? <Loader2 className="w-4 h-4 animate-spin" /> : <MoreHorizontal className="w-4 h-4" />}
      </button>
      {open && (
        <div
          className="fixed z-50 w-max min-w-[12rem] max-w-[calc(100vw-1rem)] rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-lg py-1"
          style={pos ? { top: pos.top, bottom: pos.bottom, right: pos.right } : undefined}
        >
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              onClick={() => {
                setOpen(false);
                it.onClick();
              }}
              className={`w-full flex items-center gap-2 px-3 py-2 text-sm text-left whitespace-nowrap hover:bg-gray-50 dark:hover:bg-gray-800 ${
                it.danger ? 'text-red-600' : ''
              }`}
            >
              {it.icon}
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const dayLabel = (d: string) => formatCourseDates(d, null, 'short').replace(/, \d{4}$/, '');

function ScannerLink({ courseId, eventName, hasPin }: { courseId: string; eventName: string; hasPin: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    fetch(`/api/admin/certificates/courses/${courseId}/event-link`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.url && setUrl(j.url))
      .catch(() => {});
  }, [courseId]);
  return (
    <section className={tone.sky + ' text-sm space-y-3'}>
      <h2 className="text-base font-bold flex items-center gap-1.5">
        Event link for the team
        <InfoTip>
          One link for everyone working the event; no Township Tools login. It opens a page where they choose:{' '}
          <strong>Check-in desk</strong> (phone: scan badges, take payments, walk-ins), <strong>Self check-in tablet</strong>{' '}
          (attendees type their name or badge number to check in and out), <strong>Print badges &amp; files</strong>, or the{' '}
          <strong>walk-in sign-up QR code</strong>. Open the check-in desk once while online before the event; after that it
          works without signal.{' '}
          {hasPin
            ? 'This event has a PIN, so they also need the PIN (send it separately).'
            : 'Anyone with the link can open it, so send it only to the team. To ask for a PIN too, set one in Event settings.'}
        </InfoTip>
      </h2>
      {url ? (
        <ShareLinkRow title="" url={url} note={hasPin ? 'They also need the event PIN.' : ''} />
      ) : (
        <p className="text-xs text-gray-500">Loading the link…</p>
      )}
      <SignupLinkRow courseId={courseId} eventName={eventName} />
    </section>
  );
}

/** Walk-in sign-up on their own phone: the link, its QR code and a sign to print for the registration table. */
function SignupLinkRow({ courseId, eventName }: { courseId: string; eventName: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    fetch(`/api/admin/certificates/courses/${courseId}/register-link`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.url && setUrl(j.url))
      .catch(() => {});
  }, [courseId]);
  useEffect(() => {
    if (!url) return;
    import('qrcode')
      .then((m) => m.default.toDataURL(url, { margin: 1, width: 800, errorCorrectionLevel: 'M' }))
      .then(setQr)
      .catch(() => setQr(null));
  }, [url]);
  // The sign goes into Files to print as soon as the QR code exists (and is
  // rebuilt if the link or the event name changes).
  const [signStatus, setSignStatus] = useState<'idle' | 'updating' | 'saved' | 'dismissed' | 'error'>('idle');
  const signBusy = useRef(false);
  const syncSign = useCallback(
    async (force = false) => {
      if (!qr || !url || signBusy.current) return;
      signBusy.current = true;
      try {
        const r = await syncGeneratedFile(
          courseId,
          'signup_sign',
          keyOf([url, eventName]),
          () => {
            setSignStatus('updating');
            return buildSignupSignPdf({ qr, eventName, logoUrl: `${window.location.origin}/certificates/ita-logo.png` });
          },
          1,
          force
        );
        setSignStatus(r === 'dismissed' ? 'dismissed' : 'saved');
      } catch {
        setSignStatus('error');
      } finally {
        signBusy.current = false;
      }
    },
    [courseId, qr, url, eventName]
  );
  useEffect(() => {
    syncSign();
    const again = () => syncSign();
    window.addEventListener(PRINT_FILES_CHANGED, again);
    return () => window.removeEventListener(PRINT_FILES_CHANGED, again);
  }, [syncSign]);
  if (!url) return null;
  return (
    <div>
      <ShareLinkRow
        title="Walk-in sign-up (QR code)"
        url={url}
        note="Walk-ins scan it and sign up on their own phone; they show in the scanner's Pending Walk-in. Also on the event link page and the check-in desk."
      />
      {qr && (
        <div className="mt-2 flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt="Sign-up QR code" className="w-20 h-20 border border-gray-200 bg-white" style={{ imageRendering: 'pixelated' }} />
          <div className="flex flex-col items-start gap-1.5">
            {signStatus === 'updating' ? (
              <span className="inline-flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Adding the table sign to Files to print…
              </span>
            ) : signStatus === 'error' ? (
              <button type="button" onClick={() => syncSign()} className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 hover:underline">
                Couldn&apos;t add the table sign to Files to print. Try again
              </button>
            ) : signStatus === 'dismissed' ? (
              <span className="text-xs text-gray-600 dark:text-gray-400">
                Table sign removed from Files to print.{' '}
                <button type="button" onClick={() => syncSign(true)} className="font-semibold text-amber-700 dark:text-amber-400 hover:underline">
                  Add it back
                </button>
              </span>
            ) : signStatus === 'saved' ? (
              <span className="inline-flex items-center gap-1.5 text-xs text-green-700 dark:text-green-400">
                <Check className="w-3.5 h-3.5" /> Table sign is in Files to print
              </span>
            ) : null}
            <a href={qr} download="walk-in-sign-up-qr.png" className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline">
              <Download className="w-3.5 h-3.5" /> Download QR code
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

function ShareLinkRow({ title, url, note }: { title: string; url: string; note: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        {title && <span className="font-semibold">{title}</span>}
        <code className="font-mono text-xs break-all text-gray-600 dark:text-gray-400">{url}</code>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            } catch {
              window.prompt('Copy this link:', url);
            }
          }}
          className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline"
        >
          {copied ? 'Copied' : 'Copy link'}
        </button>
        <a href={url} target="_blank" rel="noopener noreferrer" className="text-xs text-gray-600 dark:text-gray-300 hover:underline">
          Open
        </a>
      </div>
      {note && <p className="text-xs text-gray-500 mt-0.5">{note}</p>}
    </div>
  );
}

type DayAtt = { date: string; checkIn: string | null; checkOut: string | null; complete: boolean; autoOut?: boolean };
type LogEntry = {
  id: string;
  date: string;
  direction: 'in' | 'out';
  at: string;
  source: 'scan' | 'name_search' | 'manual' | 'self';
  by: string | null;
  device?: string | null;
  note: string | null;
  voided_at: string | null;
  voided_by: string | null;
  void_note: string | null;
};
type PayLogEntry = { id: string; method: string; recorded_by: string | null; recorded_at: string; device: string | null; voided_at: string | null };
const SOURCE_LABEL: Record<LogEntry['source'], string> = { scan: 'Badge scan', name_search: 'Name search', manual: 'Entered by hand', self: 'Self check-in tablet' };
type Payment = {
  id: string;
  method: 'check' | 'card' | 'admin';
  recorded_by: string | null;
  recorded_at: string;
};
type AttRow = {
  id: string;
  first_name: string;
  last_name: string;
  title: string | null;
  township: string | null;
  is_walk_in: boolean;
  day_hours: Record<string, number> | null;
  status: 'attended' | 'review' | 'no_show' | 'cancelled';
  // Accepted by the office from Needs review (v47).
  reviewed_at?: string | null;
  reviewed_by?: string | null;
  review_note?: string | null;
  reasons: string[];
  credit_hours: number;
  cert_hours_override?: number | null;
  hours_attended?: number;
  no_certificate?: boolean;
  day_hours_attended?: Record<string, number>;
  below_state_min?: boolean;
  attended_marked_at?: string | null;
  attempts?: AttemptEntry[];
  attended_marked_by?: string | null;
  days_attended?: number;
  prior_unpaid?: { registrant_id: string; course_id: string; course_name: string; balance_due: number | null; matched_by: 'email' | 'name' }[];
  balance_due: number | null;
  payment_status: 'paid' | 'due' | null;
  payment_method: string | null;
  payment: Payment | null;
  payments?: PayLogEntry[];
  attendance: { days: DayAtt[] };
  log?: LogEntry[];
};
type Filter = 'review' | 'payment' | 'paid' | 'prior' | 'attended' | 'no_show' | 'not_out' | 'cancelled' | 'walkin' | 'unprinted' | 'all';

const STATUS_LABEL: Record<AttRow['status'], string> = { attended: 'Attended', review: 'Needs review', no_show: 'No show', cancelled: 'Cancelled' };
const FILTER_LABEL: Record<Filter, string> = { review: 'Needs review', payment: 'Payment due', paid: 'Paid', prior: 'Owes from past event', attended: 'Attended', no_show: 'No show', not_out: 'Not checked out', cancelled: 'Cancelled', walkin: 'Walk-ins', unprinted: 'Badge not printed', all: 'Everyone' };
const STATUS_CLS: Record<AttRow['status'], string> = {
  attended: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
  review: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
  no_show: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400',
  cancelled: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300',
};
const METHOD_LABEL: Record<string, string> = { check: 'Check', card: 'Credit card', admin: 'Marked by ITA', amo: 'AMO', waived: 'Fee waived' };
const money = (n: number | null | undefined) => (n == null ? '' : `$${Number(n).toFixed(2)}`);

function AttendanceCard({
  course,
  rows,
  days,
  eventOver,
  early,
  loadError,
  reload,
  filter,
  setFilter,
  registrants,
  live,
  query,
  setQuery,
  onChanged,
}: {
  course: Course;
  rows: AttRow[] | null;
  days: string[];
  // Past the end time on the last day: never checked in = "No show".
  eventOver: boolean;
  // Check-ins/outs from before the first event day (test scans), which can be cleared.
  early: { scans: number; people: number } | null;
  loadError: string | null;
  reload: () => Promise<void> | void;
  filter: Filter;
  setFilter: (f: Filter) => void;
  registrants: Registrant[];
  live: boolean;
  query: string;
  setQuery: (q: string) => void;
  // Someone was edited or removed: refresh the registrant list too.
  onChanged: () => void;
}) {
  const [actionError, setError] = useState<string | null>(null);
  const error = actionError || loadError;
  const noShow = eventOver ? 'No show' : 'Not checked in';
  const statusLabel = (st: AttRow['status']) => (st === 'no_show' ? noShow : STATUS_LABEL[st]);
  const filterLabel = (f: Filter) => (f === 'no_show' ? noShow : FILTER_LABEL[f]);
  const [notice, setNotice] = useState<string | null>(null);
  const multiDay = days.length > 1;
  const regById = useMemo(() => new Map(registrants.map((r) => [r.id, r])), [registrants]);
  const [typeFilter, setTypeFilter] = useState('');
  const types = useMemo(() => Array.from(new Set(registrants.map((r) => r.registrant_type || 'Attendee'))).sort(), [registrants]);
  // Edits to someone's registration (details, cancel, lost badge…).
  const [busy, setBusy] = useState<string | null>(null);
  const [editingReg, setEditingReg] = useState<Registrant | null>(null);
  const changed = () => {
    onChanged();
    load();
  };
  const call = async (id: string, init: RequestInit, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/certificates/registrants/${id}`, {
        headers: { 'Content-Type': 'application/json' },
        ...init,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Update failed');
      changed();
    } catch (e: any) {
      setError(e.message || 'Update failed');
    } finally {
      setBusy(null);
    }
  };
  const [massNotice, setMassNotice] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const clearEarly = async () => {
    if (!early?.scans) return;
    const first = days[0] ? new Date(`${days[0]}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }) : 'the event';
    if (
      !window.confirm(
        `Clear ${early.scans} check-in${early.scans === 1 ? '' : 's'}/out${early.scans === 1 ? '' : 's'} from before ${first} (${early.people} ${early.people === 1 ? 'person' : 'people'})?\n\nUse this to remove test scans. They stay in each person's History as removed. Check-ins on the event days are not touched.`
      )
    )
      return;
    setClearing(true);
    try {
      const res = await fetch(`/api/admin/certificates/courses/${course.id}/attendance?early=1`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not clear them');
      setError(null);
      setMassNotice(`Cleared ${json.cleared} test check-in${json.cleared === 1 ? '' : 's'} from before the event.`);
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setClearing(false);
    }
  };
  // Accept someone in Needs review (they move to Attended), or undo that.
  const [reviewBusy, setReviewBusy] = useState<string | null>(null);
  const setReview = async (r: AttRow, body: Record<string, any>) => {
    setReviewBusy(r.id);
    try {
      const res = await fetch(`/api/admin/certificates/registrants/${r.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not save');
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setReviewBusy(null);
    }
  };
  const markReviewed = (r: AttRow) => {
    const note = window.prompt(
      `Mark ${r.first_name} ${r.last_name} as reviewed?\n\nThey'll leave Needs review, and a day with only a check-in or only a check-out counts as the full day. Payment is still tracked separately.\n\nNote (optional, e.g. "Left early, approved by John"):`
    );
    if (note === null) return;
    setReview(r, { action: 'mark_reviewed', note });
  };
  // Several at once: everyone ticked who is in Needs review (reviewTargets, below).
  const markManyReviewed = async () => {
    const n = reviewTargets.length;
    const note = window.prompt(
      `Mark ${n} ${n === 1 ? 'person' : 'people'} as reviewed?\n\nThey'll leave Needs review, and a day with only a check-in or only a check-out counts as the full day. Payment is still tracked separately.\n\nNote for all of them (optional):`
    );
    if (note === null) return;
    setReviewBusy('bulk');
    let failed = 0;
    for (const r of reviewTargets) {
      try {
        const res = await fetch(`/api/admin/certificates/registrants/${r.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'mark_reviewed', note }),
        });
        if (!res.ok) failed += 1;
      } catch {
        failed += 1;
      }
    }
    setReviewBusy(null);
    setPicked(new Set());
    setMassNotice(`Marked ${n - failed} reviewed.${failed ? ` ${failed} could not be saved; try again.` : ''}`);
    await load();
  };
  const undoReviewed = (r: AttRow) => {
    if (!window.confirm(`Undo the review for ${r.first_name} ${r.last_name}? They go back to Needs review.`)) return;
    setReview(r, { action: 'unmark_reviewed' });
  };
  const [editing, setEditing] = useState<{ id: string; date: string; direction: 'in' | 'out' } | null>(null);
  const [payingId, setPayingId] = useState<string | null>(null);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [takersOpen, setTakersOpen] = useState(false);
  const [page, setPage] = useState(0);
  const load = reload;

  const counts = useMemo(() => {
    const c = { review: 0, payment: 0, paid: 0, prior: 0, attended: 0, no_show: 0, not_out: 0, cancelled: 0, walkin: 0, unprinted: 0, printed: 0, all: rows?.length || 0 };
    rows?.forEach((r) => {
      c[r.status] += 1;
      const reg = regById.get(r.id);
      if (reg?.badge_printed_at) c.printed += 1;
      else if (r.status !== 'cancelled') c.unprinted += 1;
      if (r.is_walk_in) c.walkin += 1;
      if (notOut(r)) c.not_out += 1;
      if (r.payment_status === 'due' && r.status !== 'cancelled') c.payment += 1;
      if (r.payment_status === 'paid') c.paid += 1;
      if ((r.prior_unpaid || []).length) c.prior += 1;
    });
    return c;
  }, [rows, regById]);
  // Search uses the fuller registrant record (email, county, organization).
  const searchText = useMemo(() => {
    const m = new Map<string, string>();
    registrants.forEach((r) =>
      m.set(r.id, haystack(r.first_name, r.last_name, r.email, r.title, r.registrant_type, r.organization, townshipLabel(r.township), r.county, badgeNumberLabel(r), inPlaceOf(r)))
    );
    return m;
  }, [registrants]);
  // Every note on someone: check-in note, cancel and review notes, and the notes on
  // hand-entered or removed check-in times. Searched with the "Search notes" box.
  const [noteQuery, setNoteQuery] = useState('');
  const notesFor = useCallback(
    (r: AttRow) => {
      const reg = regById.get(r.id);
      const out: { label: string; text: string }[] = [];
      if (reg?.ask_note) out.push({ label: 'Ask at check-in', text: reg.ask_note });
      if (reg?.ask_answer) out.push({ label: 'Answer', text: reg.ask_answer });
      if (reg?.desk_note) out.push({ label: 'Note for check-in', text: reg.desk_note });
      if (reg?.cancel_note) out.push({ label: 'Cancelled', text: reg.cancel_note });
      if (r.review_note) out.push({ label: 'Reviewed', text: r.review_note });
      (r.log || []).forEach((e) => {
        if (e.note) out.push({ label: `Check-${e.direction} ${e.date}`, text: e.note });
        if (e.void_note) out.push({ label: `Removed check-${e.direction} ${e.date}`, text: e.void_note });
      });
      return out;
    },
    [regById]
  );
  const noteHits = useCallback(
    (r: AttRow) => {
      const words = noteQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
      if (!words.length) return [];
      return notesFor(r).filter((n) => words.every((w) => n.text.toLowerCase().includes(w)));
    },
    [noteQuery, notesFor]
  );
  const tracksPayment = (rows || []).some((r) => r.payment_status);
  // "Under N hours": people who came (any check-in/out) and get a certificate,
  // with less than N hours of credit. Works with the other filters.
  const [underHours, setUnderHours] = useState('');
  const underN = underHours.trim() === '' ? null : Number(underHours);
  const isUnder = (r: AttRow) =>
    underN != null &&
    !r.no_certificate &&
    r.attendance.days.some((d) => d.checkIn || d.checkOut) &&
    (Number(r.credit_hours) || 0) < underN;
  const underCount = underN == null ? 0 : (rows || []).filter(isUnder).length;
  const shown = (rows || []).filter(
    (r) =>
      (underN == null || isUnder(r)) &&
      (filter === 'all'
        ? true
        : filter === 'payment'
          ? r.payment_status === 'due' && r.status !== 'cancelled'
          : filter === 'paid'
            ? r.payment_status === 'paid'
          : filter === 'prior'
            ? (r.prior_unpaid || []).length > 0
            : filter === 'walkin'
              ? r.is_walk_in
              : filter === 'not_out'
                ? notOut(r)
                : filter === 'unprinted'
                  ? r.status !== 'cancelled' && !regById.get(r.id)?.badge_printed_at
                  : r.status === filter) &&
      (!typeFilter ||
        (typeFilter === 'walkin' ? r.is_walk_in : (regById.get(r.id)?.registrant_type || 'Attendee') === typeFilter)) &&
      (!query.trim() || matches(searchText.get(r.id) || haystack(r.first_name, r.last_name, r.title, r.township), query)) &&
      (!noteQuery.trim() || noteHits(r).length > 0)
  );
  useEffect(() => setPage(0), [query, filter, typeFilter, noteQuery, underHours]);
  // Needs review: how many people for each kind of reason ("Left early", "No check-out"…).
  const reviewSummary = useMemo(() => {
    const kind = (x: string) =>
      x.startsWith('Left early')
        ? 'Left early'
        : x.startsWith('No check-out')
          ? 'Checked in but no check-out'
          : x.startsWith('No check-in')
            ? 'Checked out but no check-in'
            : x.startsWith('Not scanned on')
              ? 'Missed a day (multi-day event)'
              : x.startsWith('Payment')
                ? 'Payment not completed'
                : x.startsWith('Checked in, not out yet')
                  ? 'Still here today (not checked out yet)'
                  : x.startsWith('Still to come')
                    ? 'Event days still to come'
                    : x;
    const m = new Map<string, number>();
    (rows || [])
      .filter((r) => r.status === 'review')
      .forEach((r) => new Set(r.reasons.map(kind)).forEach((k) => m.set(k, (m.get(k) || 0) + 1)));
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1]);
  }, [rows]);
  // Copy every email in the current filter + search (for a BCC list).
  const emailById = useMemo(() => new Map(registrants.map((r) => [r.id, (r.email || '').trim()])), [registrants]);
  // Ticked people (kept while switching filters); none ticked = copy everyone shown.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const pickedShown = shown.filter((r) => picked.has(r.id));
  const reviewTargets = pickedShown.filter((r) => r.status === 'review');
  const copyFrom = pickedShown.length ? pickedShown : shown;
  const shownEmails = Array.from(new Set(copyFrom.map((r) => (emailById.get(r.id) || '').toLowerCase()).filter(Boolean)));
  const allPicked = shown.length > 0 && pickedShown.length === shown.length;
  const togglePick = (id: string) =>
    setPicked((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const toggleAll = () =>
    setPicked((cur) => {
      const n = new Set(cur);
      if (allPicked) shown.forEach((r) => n.delete(r.id));
      else shown.forEach((r) => n.add(r.id));
      return n;
    });
  // Check out everyone (or the ticked people) who forgot to check out.
  const outTargets = (pickedShown.length ? pickedShown : shown).filter(notOut);
  const [massOut, setMassOut] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const copyEmails = async () => {
    const text = shownEmails.join(', ');
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const t = document.createElement('textarea');
      t.value = text;
      document.body.appendChild(t);
      t.select();
      try {
        document.execCommand('copy');
      } catch {}
      document.body.removeChild(t);
    }
    const withEmail = copyFrom.filter((r) => emailById.get(r.id)).length;
    const missing = copyFrom.length - withEmail;
    const shared = withEmail - shownEmails.length;
    setCopied(
      `Copied ${shownEmails.length} email${shownEmails.length === 1 ? '' : 's'} for ${copyFrom.length} ${copyFrom.length === 1 ? 'person' : 'people'}` +
        [shared ? `${shared} shared address${shared === 1 ? '' : 'es'} listed once` : '', missing ? `${missing} without an email` : '']
          .filter(Boolean)
          .map((x) => ` (${x})`)
          .join('')
    );
    setTimeout(() => setCopied(null), 4000);
  };
  const pageRows = shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  // Height of the scrolling list: from its top (with the page scrolled to the top) to the
  // bottom of the window, leaving room for the page buttons. Never shorter than 18rem.
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [frameH, setFrameH] = useState<number | null>(null);
  useEffect(() => {
    const measure = () => {
      const el = frameRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      setFrameH(Math.max(288, window.innerHeight - top - (shown.length > PAGE_SIZE ? 76 : 24)));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  });

  const voidTime = async (r: AttRow, date: string, direction: 'in' | 'out') => {
    const why = window.prompt(
      `Remove ${r.first_name} ${r.last_name}'s check-${direction} on ${dayLabel(date)}?\n\nWhy? (required, kept on their record)`
    );
    if (why === null) return;
    if (!why.trim()) {
      setError('Removing a time needs a reason. Nothing was changed.');
      return;
    }
    const qs = new URLSearchParams({ registrant_id: r.id, scan_date: date, direction, note: why.trim() });
    const res = await fetch(`/api/admin/certificates/courses/${course.id}/attendance?${qs}`, { method: 'DELETE' });
    if (!res.ok) setError((await res.json().catch(() => ({}))).error || 'Could not remove');
    load();
  };

  // Clear every check-in/out of the people ticked (e.g. test scans, or scanned by mistake).
  const [clearingPicked, setClearingPicked] = useState(false);
  const clearPicked = async () => {
    const people = pickedShown;
    if (!people.length) return;
    const names = people.slice(0, 5).map((r) => `${r.first_name} ${r.last_name}`).join(', ') + (people.length > 5 ? ` and ${people.length - 5} more` : '');
    const why = window.prompt(
      `Clear every check-in and check-out for ${people.length} ${people.length === 1 ? 'person' : 'people'} (${names})?\n\nThey go back to not checked in. The times stay in each person's History as removed.\n\nWhy? (required)`,
      'Test check-in'
    );
    if (why === null) return;
    if (!why.trim()) {
      setError('Clearing check-ins needs a reason. Nothing was changed.');
      return;
    }
    setClearingPicked(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/certificates/courses/${course.id}/attendance`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ registrant_ids: people.map((r) => r.id), note: why.trim() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not clear');
      setPicked(new Set());
      setMassNotice(`Cleared ${json.cleared} check-in${json.cleared === 1 ? '' : 's'}/out${json.cleared === 1 ? '' : 's'} for ${people.length} ${people.length === 1 ? 'person' : 'people'}.`);
      load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setClearingPicked(false);
    }
  };

  const [removing, setRemoving] = useState<string | null>(null);
  const removePerson = async (r: AttRow) => {
    if (
      !window.confirm(
        `Delete ${r.first_name} ${r.last_name} from this event?\n\nThis removes them from the list along with their check-ins and payments. It can't be undone. (To keep them on the list without a badge, use Mark registration cancelled in the ⋯ menu instead.)`
      )
    )
      return;
    setRemoving(r.id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/certificates/registrants/${r.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not delete');
      changed();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setRemoving(null);
    }
  };

  const deletePicked = async () => {
    const n = pickedShown.length;
    if (!n) return;
    if (
      !window.confirm(
        `Delete ${n} ${n === 1 ? 'person' : 'people'} from this event?\n\nTheir badges stop working and their check-in/out records are deleted. Anyone who already has a certificate is skipped.`
      )
    )
      return;
    setBusy('bulk');
    setError(null);
    try {
      const res = await fetch(`/api/admin/certificates/courses/${course.id}/registrants/bulk-delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: pickedShown.map((r) => r.id) }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Delete failed');
      setPicked(new Set());
      setMassNotice(
        `Deleted ${json.deleted}.` + (json.skipped?.length ? ` Skipped ${json.skipped.length} with certificates: ${json.skipped.join(', ')}.` : '')
      );
      changed();
    } catch (e: any) {
      setError(e.message || 'Delete failed');
    } finally {
      setBusy(null);
    }
  };

  const undoPayment = async (r: AttRow) => {
    if (!window.confirm(`Undo ${r.first_name} ${r.last_name}'s payment? They'll show as owing again, and an issued certificate goes back on hold.`)) return;
    const res = await fetch(`/api/admin/certificates/registrants/${r.id}/payment`, { method: 'DELETE' });
    if (!res.ok) setError((await res.json().catch(() => ({}))).error || 'Could not undo');
    load();
  };

  return (
    <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div>
          <h2 className="text-base font-bold flex items-center gap-1.5">
            Attendees ({registrants.length})
            <InfoTip label="How attendance and credit work">
              Attended = checked in and checked out on every day{tracksPayment ? ', with payment recorded' : ''}. Times are
              Eastern.{live ? ' The list updates every minute during the event.' : ''}{' '}
              Credit is the time each person was actually there: from the event start (or their check-in, if later) to their
        check-out (or the event end, if earlier){course.lunch_minutes ? ', less the lunch break' : ''}
        {multiDay ? (isAnyDayCredit(course.day_hours, course.hours) ? '; their best day counts (the same session each day)' : ', added up over the days') : ''}
        {course.event_start_time && course.event_end_time ? '.' : `, up to ${Number(course.hours)} hours.`}
        {isNewTrusteeCourse(course.name) && <> New trustees need at least {NEW_TRUSTEE_MIN_HOURS} hours before taking office.</>}
            </InfoTip>
          </h2>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/admin/certificates/${course.id}/badges/print`} className={btn + ' bg-amber-500 text-white hover:bg-amber-600'}>
            <Printer className="w-4 h-4" /> Print all badges
          </Link>
          <button type="button" onClick={load} className={btn + ' bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700'}>
            <RotateCcw className="w-4 h-4" /> Refresh
          </button>
          <a href={`/api/admin/certificates/courses/${course.id}/attendance/export`} className={btn + ' bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700'}>
            <Download className="w-4 h-4" /> Excel
          </a>
          <Link href={`/admin/certificates/${course.id}/badges/amo-checklist`} className={btn + ' bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700'}>
            <Printer className="w-4 h-4" /> AMO checklist
          </Link>
          {tracksPayment && (
            <button type="button" onClick={() => setTakersOpen((v) => !v)} className={btn + ' bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700'}>
              <CreditCard className="w-4 h-4" /> {takersOpen ? 'Hide who took payments' : 'Who took payments'}
            </button>
          )}
        </div>
      </div>
      {takersOpen && <PaymentTakers rows={rows || []} />}

      <ListToolbar
        query={query}
        setQuery={(q) => {
          // Starting a search looks through everyone, not just the current filter.
          if (!query.trim() && q.trim()) setFilter('all');
          setQuery(q);
        }}
        placeholder="Find someone by name, badge #, email, township, organization…"
      >
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className={inputCls}>
          <option value="">All types</option>
          {types.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
          <option value="walkin">Walk-ins only</option>
        </select>
        <div className="relative min-w-[14rem]">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-amber-500" />
          <input
            type="text"
            value={noteQuery}
            onChange={(e) => {
              // Searching notes looks through everyone, not just the current filter.
              if (!noteQuery.trim() && e.target.value.trim()) setFilter('all');
              setNoteQuery(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setNoteQuery('');
            }}
            placeholder="Search notes…"
            title="Find words in any note: check-in notes, cancel and review notes, and notes on check-in times"
            className={inputCls + ' w-full pl-9' + (noteQuery ? ' pr-9' : '')}
          />
          {noteQuery && (
            <button
              type="button"
              onClick={() => setNoteQuery('')}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-gray-500 hover:text-gray-900 dark:hover:text-gray-100"
              aria-label="Clear note search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </ListToolbar>
      {noteQuery.trim() && (
        <p className="text-sm text-amber-800 dark:text-amber-300 mb-3">
          {shown.length} {shown.length === 1 ? 'person has' : 'people have'} a note with &ldquo;{noteQuery.trim()}&rdquo;.
        </p>
      )}
      <BadgeNumberNote
        courseId={course.id}
        registrants={registrants}
        onDone={(text) => {
          setNotice(text);
          changed();
        }}
        onError={setError}
      />
      <div className="flex flex-wrap gap-1 mb-3">
        {(['review', ...(tracksPayment ? ['payment', 'paid'] : []), ...(counts.prior ? ['prior'] : []), 'attended', 'no_show', ...(counts.not_out ? ['not_out'] : []), ...(counts.cancelled ? ['cancelled'] : []), ...(counts.walkin ? ['walkin'] : []), ...(counts.printed || filter === 'unprinted' ? ['unprinted'] : []), 'all'] as Filter[]).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
            className={`px-3 py-1.5 text-sm rounded-full border ${
              filter === f ? 'bg-amber-500 border-amber-500 text-white' : 'border-gray-300 dark:border-gray-700'
            }`}
          >
            {filterLabel(f)} ({counts[f]})
          </button>
        ))}
        <label
          className={`inline-flex items-center gap-1.5 px-3 py-1 text-sm rounded-full border ${
            underN != null ? 'bg-red-50 border-red-400 text-red-800 dark:bg-red-900/30 dark:text-red-200' : 'border-gray-300 dark:border-gray-700'
          }`}
          title="People who came and get a certificate, with less than this many hours of credit"
        >
          Under
          <input
            type="text"
            inputMode="decimal"
            value={underHours}
            onChange={(e) => setUnderHours(e.target.value.replace(/[^0-9.]/g, '').slice(0, 5))}
            placeholder={isNewTrusteeCourse(course.name) ? String(NEW_TRUSTEE_MIN_HOURS) : 'N'}
            className="w-10 bg-transparent border-b border-current text-center focus:outline-none"
            aria-label="Under this many training hours"
          />
          hours{underN != null && ` (${underCount})`}
          {underN != null && (
            <button type="button" onClick={() => setUnderHours('')} className="ml-0.5" aria-label="Clear the hours filter">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </label>
      </div>
      {underN != null && (
        <p className="text-sm text-red-800 dark:text-red-300 mb-3">
          {underCount} {underCount === 1 ? 'person who came has' : 'people who came have'} under {underN} hours of credit
          {filter !== 'all' ? ` (showing those in ${filterLabel(filter)}; pick Everyone to see all of them)` : ''}. Sponsors, speakers and
          staff are left out.
        </p>
      )}
      {filter === 'review' && reviewSummary.length > 0 && (
        <div className="mb-3 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
          <div className="font-bold mb-1">Why people need review</div>
          <ul className="space-y-0.5">
            {reviewSummary.map(([why, n]) => (
              <li key={why}>
                <strong>{n}</strong> · {why}
              </li>
            ))}
          </ul>
          <p className="text-xs mt-2 opacity-80">
            Each person&apos;s reason is under their status below. Fix a time with the in/out links, or accept it with Mark reviewed (tick several people to mark them all at once).
          </p>
        </div>
      )}
      {/* Actions on the people listed: their own row, on the left above the table. */}
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <button
          type="button"
          onClick={copyEmails}
          disabled={!shownEmails.length}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-semibold rounded-lg bg-[#1B2E5B] text-white hover:bg-[#15244a] disabled:opacity-40"
          title="Tick people to copy just theirs; with none ticked, copies everyone shown (this filter and search). Separated by commas."
        >
          <Copy className="w-4 h-4" /> {pickedShown.length ? 'Copy selected emails' : 'Copy all emails'} ({shownEmails.length}
          {shownEmails.length !== copyFrom.length ? ` for ${copyFrom.length} people` : ''})
        </button>
        {reviewTargets.length > 0 && (
          <button
            type="button"
            onClick={markManyReviewed}
            disabled={reviewBusy === 'bulk'}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-semibold rounded-lg bg-green-600 text-white hover:bg-green-700 disabled:opacity-50"
          >
            {reviewBusy === 'bulk' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Mark {reviewTargets.length} reviewed
          </button>
        )}
        {filter === 'not_out' && outTargets.length > 0 && (
          <button
            type="button"
            onClick={() => setMassOut(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700"
          >
            Check out {outTargets.length} {outTargets.length === 1 ? 'person' : 'people'}
          </button>
        )}
        {pickedShown.length > 0 && (
          <button
            type="button"
            onClick={clearPicked}
            disabled={clearingPicked}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-semibold rounded-lg bg-gray-100 dark:bg-gray-800 text-gray-800 dark:text-gray-100 hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-50"
            title="Removes every check-in and check-out of the people ticked. Kept in their History as removed."
          >
            {clearingPicked ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />} Clear check-ins for {pickedShown.length}
          </button>
        )}
        {pickedShown.length > 0 && (
          <button
            type="button"
            onClick={deletePicked}
            disabled={busy === 'bulk'}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
          >
            {busy === 'bulk' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />} Delete {pickedShown.length}
          </button>
        )}
        {pickedShown.length > 0 && (
          <button
            type="button"
            onClick={() => setPicked(new Set())}
            className="px-3 py-1.5 text-sm rounded-full text-gray-600 dark:text-gray-300 hover:underline"
          >
            Clear selection ({pickedShown.length})
          </button>
        )}
      </div>
      {copied && <p className="text-sm text-green-600 mb-3">{copied}. Paste into the To or BCC field.</p>}
      {massOut && (
        <MassCheckOut
          courseId={course.id}
          people={outTargets}
          defaultTime={course.event_end_time?.slice(0, 5) || '16:00'}
          onClose={() => setMassOut(false)}
          onDone={(n) => {
            setMassOut(false);
            setPicked(new Set());
            setError(null);
            setMassNotice(`Checked out ${n} ${n === 1 ? 'person' : 'people'}. Each shows "entered by hand" with your note in their History.`);
            load();
          }}
        />
      )}
      {!!early?.scans && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-3 text-sm">
          <span className="text-amber-700 dark:text-amber-400 font-medium">
            {early.scans} check-in{early.scans === 1 ? '' : 's'}/out{early.scans === 1 ? '' : 's'} from before the event ({early.people}{' '}
            {early.people === 1 ? 'person' : 'people'}), e.g. testing the scanner.
          </span>
          <button
            type="button"
            onClick={clearEarly}
            disabled={clearing}
            className={btn + ' bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-50'}
          >
            <RotateCcw className="w-4 h-4" /> {clearing ? 'Clearing…' : 'Clear test check-ins'}
          </button>
        </div>
      )}
      {massNotice && <p className="text-sm text-green-600 mb-3">{massNotice}</p>}

      {notice && <p className="text-sm text-green-600 mb-3">{notice}</p>}
      {error && <p className="text-sm text-red-600 mb-3">{error}</p>}
      {!rows ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-gray-500">
          {query.trim() ? `No one matches "${query.trim()}" in ${filterLabel(filter)}.` : filter === 'review' ? 'Nothing to review.' : 'No one here.'}
          {query.trim() && filter !== 'all' && (
            <button type="button" onClick={() => setFilter('all')} className="ml-2 font-semibold text-amber-700 dark:text-amber-400 hover:underline">
              Search everyone
            </button>
          )}
        </p>
      ) : (
        // The list scrolls inside its own frame, sized to fill the window below the search,
        // filters and actions, so they stay in view.
        <div
          ref={frameRef}
          style={{ maxHeight: frameH ? `${frameH}px` : undefined }}
          className="overflow-auto border border-gray-200 dark:border-gray-800 rounded-lg"
        >
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-white dark:bg-gray-900 shadow-[0_1px_0_0_rgb(229,231,235)] dark:shadow-[0_1px_0_0_rgb(31,41,55)]">
              <tr className="text-left text-gray-500">
                <th className="py-2 pl-3 pr-2 w-6">
                  <input
                    type="checkbox"
                    checked={allPicked}
                    onChange={toggleAll}
                    aria-label="Select everyone shown"
                    title={`Select all ${shown.length} shown (every page)`}
                    className="h-4 w-4 align-middle"
                  />
                </th>
                <th className="py-2 pr-2 whitespace-nowrap" title="Badge number, printed big on the front of the badge">#</th>
                <th className="py-2 pr-3">Name</th>
                {days.map((d) => (
                  <th key={d} className="py-2 pr-3 whitespace-nowrap">{formatCourseDates(d, null, 'short').replace(/, \d{4}$/, '')}</th>
                ))}
                <th className="py-2 pr-3">Status</th>
                {tracksPayment && <th className="py-2 pr-3">Payment</th>}
                <th className="py-2 pr-3">Credit</th>
                <th className="py-2"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((r) => {
                const reg = regById.get(r.id);
                return (
                <Fragment key={r.id}>
                <tr className="border-b border-gray-100 dark:border-gray-800 align-top">
                  <td className="py-2 pl-3 pr-2">
                    <input
                      type="checkbox"
                      checked={picked.has(r.id)}
                      onChange={() => togglePick(r.id)}
                      aria-label={`Select ${r.first_name} ${r.last_name}`}
                      className="h-4 w-4 mt-0.5"
                    />
                  </td>
                  <td className="py-2 pr-3 whitespace-nowrap font-bold text-[#1B2E5B] dark:text-blue-300">
                    {(reg && badgeNumberLabel(reg)) || <span className="font-normal text-xs text-gray-400" title="Numbered when the badges are first opened for printing">—</span>}
                    {reg?.badge_printed_at && (
                      <Printer
                        className="inline-block w-3.5 h-3.5 ml-1 -mt-0.5 text-green-600 dark:text-green-400"
                        aria-label="Badge printed"
                      >
                        <title>{`Badge printed ${printedWhen(reg.badge_printed_at)}${reg.badge_printed_by ? ` by ${reg.badge_printed_by}` : ''}`}</title>
                      </Printer>
                    )}
                  </td>
                  <td className="py-2 pr-3 min-w-[11rem]">
                    <div className="font-medium">
                      {r.first_name} {r.last_name}
                      {r.is_walk_in && (
                        <span className="ml-2 text-xs text-amber-600">{(r as any).self_registered_at ? 'walk-in (tablet)' : 'walk-in'}</span>
                      )}
                    </div>
                    {inPlaceOf(r as any) && (
                      <div className="text-xs font-semibold text-amber-700 dark:text-amber-400">In place of {inPlaceOf(r as any)}</div>
                    )}
                    {(r as any).cancelled_at && (
                      <div className="text-xs font-semibold text-red-700 dark:text-red-400">
                        <span className="inline-block px-1.5 rounded bg-red-100 dark:bg-red-900/40 mr-1">CANCELLED</span>
                        {(r as any).cancel_note || ''}
                      </div>
                    )}
                    <div className="text-xs text-gray-500">
                      {[
                        reg?.title || r.title,
                        reg?.registrant_type || 'Attendee',
                        reg
                          ? [townshipLabel(reg.township), reg.county ? `${reg.county} County` : null].filter(Boolean).join(', ') || reg.organization
                          : townshipLabel(r.township),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                    {reg?.ask_note && !reg.ask_answered_at && <div className="text-xs font-semibold text-red-700 dark:text-red-400">Ask at check-in: {reg.ask_note}</div>}
                    {reg?.ask_note && reg.ask_answered_at && (
                      <div className="text-xs text-green-800 dark:text-green-400">
                        Asked: {reg.ask_note} → <span className="font-semibold">{reg.ask_answer || 'no answer noted'}</span>
                        {reg.ask_answered_by ? ` (${reg.ask_answered_by})` : ''}
                      </div>
                    )}
                    {reg?.desk_note && <div className="text-xs font-semibold text-amber-700 dark:text-amber-400">Note: {reg.desk_note}</div>}
                    {noteHits(r)
                      .filter((n) => n.label !== 'Note for check-in' && n.label !== 'Ask at check-in' && n.label !== 'Answer')
                      .map((n, i) => (
                        <div key={i} className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 rounded px-1.5 py-0.5 mt-0.5">
                          <span className="font-semibold">{n.label}:</span> {n.text}
                        </div>
                      ))}
                    {reg?.paid_by_id && r.payment_status === 'due' && regById.get(reg.paid_by_id) && (
                      <div className="text-xs font-semibold text-amber-700 dark:text-amber-400" title={reg.paid_by_set_by ? `Set by ${reg.paid_by_set_by}` : undefined}>
                        {regById.get(reg.paid_by_id)!.first_name} {regById.get(reg.paid_by_id)!.last_name} will pay for them
                      </div>
                    )}
                    {(() => {
                      const covers = registrants.filter((x) => x.paid_by_id === r.id && x.payment_status === 'due' && !x.cancelled_at);
                      return covers.length ? (
                        <div className="text-xs font-semibold text-red-700 dark:text-red-400">
                          Paying for {covers.map((x) => `${x.first_name} ${x.last_name}`).join(', ')}
                        </div>
                      ) : null;
                    })()}
                    {emailById.get(r.id) ? (
                      <div className="text-xs text-gray-500 break-all">{emailById.get(r.id)}</div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          const email = window.prompt(`Email for ${r.first_name} ${r.last_name} (needed to look up their certificate):`);
                          if (email) call(r.id, { method: 'PATCH', body: JSON.stringify({ email }) });
                        }}
                        className="block text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline"
                      >
                        Add email
                      </button>
                    )}
                    {(r.prior_unpaid || []).map((d) => (
                      <a
                        key={d.registrant_id}
                        href={`/admin/certificates/${d.course_id}#attendance`}
                        className="block text-xs font-semibold text-red-700 dark:text-red-400 hover:underline"
                        title={d.matched_by === 'name' ? 'Matched by name only. Check it is the same person.' : 'Matched by email'}
                      >
                        Owes {d.balance_due ? `$${Number(d.balance_due).toFixed(2)} ` : ''}from {d.course_name}
                        {d.matched_by === 'name' ? ' (name match)' : ''}
                      </a>
                    ))}
                    {((r.log?.length || 0) > 0 || (r.payments?.length || 0) > 0) && (() => {
                      const noted = (r.log || []).filter((e) => e.source === 'manual' || e.voided_at).length;
                      return (
                        <button
                          type="button"
                          onClick={() => setHistoryId(historyId === r.id ? null : r.id)}
                          className="mt-1 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline"
                        >
                          {historyId === r.id ? 'Hide history' : noted ? `History · ${noted} note${noted === 1 ? '' : 's'}` : 'History'}
                        </button>
                      );
                    })()}
                  </td>
                  {r.attendance.days.map((d) => (
                    <td key={d.date} className="py-2 pr-3 whitespace-nowrap">
                      {(['in', 'out'] as const).map((dir) => {
                        const t = dir === 'in' ? d.checkIn : d.checkOut;
                        const isEditing = editing?.id === r.id && editing.date === d.date && editing.direction === dir;
                        if (isEditing) {
                          return (
                            <ManualTimeForm
                              key={dir}
                              courseId={course.id}
                              registrantId={r.id}
                              date={d.date}
                              direction={dir}
                              defaultTime={(dir === 'in' ? course.event_start_time : course.event_end_time)?.slice(0, 5) || (dir === 'in' ? '09:00' : '16:00')}
                              onDone={() => {
                                setEditing(null);
                                load();
                              }}
                            />
                          );
                        }
                        return (
                          <div key={dir} className="flex items-center gap-1">
                            <span className="text-gray-500 w-7">{dir === 'in' ? 'In' : 'Out'}</span>
                            {t ? (
                              <>
                                <span>{easternTime(t)}</span>
                                {dir === 'out' && d.autoOut ? (
                                  <>
                                    <span
                                      className="text-[10px] font-semibold uppercase px-1 rounded bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300"
                                      title="Not an attendee: checked out automatically at the event end time"
                                    >
                                      auto
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setEditing({ id: r.id, date: d.date, direction: 'out' })}
                                      className="text-xs text-gray-400 hover:underline"
                                    >
                                      change
                                    </button>
                                  </>
                                ) : (
                                  <>
                                {(() => {
                                  const m = (r.log || []).find((e) => !e.voided_at && e.source === 'manual' && e.date === d.date && e.direction === dir && e.at === t);
                                  return m ? (
                                    <span
                                      className="text-[10px] font-semibold uppercase px-1 rounded bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300"
                                      title={`Entered by hand${m.by ? ` by ${m.by}` : ''}${m.note ? `: ${m.note}` : ''}`}
                                    >
                                      by hand
                                    </span>
                                  ) : null;
                                })()}
                                <button type="button" onClick={() => voidTime(r, d.date, dir)} className="text-gray-400 hover:text-red-600" title="Remove this time">
                                  <X className="w-3 h-3" />
                                </button>
                                  </>
                                )}
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setEditing({ id: r.id, date: d.date, direction: dir })}
                                className={`text-xs hover:underline ${d.checkIn || d.checkOut ? 'text-amber-700 dark:text-amber-400 font-semibold' : 'text-gray-400'}`}
                              >
                                {d.checkIn || d.checkOut ? 'Missing · add' : 'add'}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </td>
                  ))}
                  <td className="py-2 pr-3">
                    <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-semibold ${STATUS_CLS[r.status]}`}>{statusLabel(r.status)}</span>
                    {r.no_certificate && <div className="mt-0.5 text-[11px] text-gray-500">No certificate</div>}
                    {r.no_certificate && !r.attendance.days.some((d) => d.checkIn || d.checkOut) && (
                      r.attended_marked_at ? (
                        <div className="mt-0.5 text-[11px] text-gray-500">
                          Marked by {r.attended_marked_by || 'ITA'} ·{' '}
                          <button
                            type="button"
                            disabled={reviewBusy === r.id}
                            onClick={() => setReview(r, { action: 'unmark_attended' })}
                            className="underline hover:text-gray-800 dark:hover:text-gray-200"
                          >
                            Undo
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={reviewBusy === r.id}
                          onClick={() => setReview(r, { action: 'mark_attended' })}
                          className="mt-1 inline-flex items-center gap-1 rounded-md border border-green-600 px-2 py-0.5 text-xs font-semibold text-green-700 dark:text-green-400 hover:bg-green-50 dark:hover:bg-green-900/30 disabled:opacity-50"
                        >
                          {reviewBusy === r.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />} Mark attended
                        </button>
                      )
                    )}
                    {r.status === 'review' && r.reasons.length > 0 && (
                      <div className="mt-1.5 rounded-md bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 px-2 py-1.5">
                        <div className="text-xs font-bold text-amber-900 dark:text-amber-200">Why:</div>
                        <ul className="text-sm text-amber-900 dark:text-amber-200 space-y-0.5">
                          {r.reasons.map((x) => (
                            <li key={x}>• {x}</li>
                          ))}
                        </ul>
                        <button
                          type="button"
                          onClick={() => markReviewed(r)}
                          disabled={reviewBusy === r.id}
                          className="mt-1.5 inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md bg-green-600 text-white hover:bg-green-700 disabled:opacity-50"
                        >
                          {reviewBusy === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Mark reviewed
                        </button>
                      </div>
                    )}
                    {r.reviewed_at && r.status !== 'review' && r.status !== 'no_show' && r.status !== 'cancelled' && (
                      <div className="mt-1.5 rounded-md bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 px-2 py-1.5 text-xs text-green-900 dark:text-green-200">
                        <div className="font-bold">
                          Reviewed{r.reviewed_by ? ` by ${r.reviewed_by}` : ''} · {new Date(r.reviewed_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                        </div>
                        {r.review_note && <div>Note: {r.review_note}</div>}
                        {r.reasons.filter((x) => !x.startsWith('Payment')).length > 0 && (
                          <div className="opacity-80">Was: {r.reasons.filter((x) => !x.startsWith('Payment')).join('; ')}</div>
                        )}
                        <button
                          type="button"
                          onClick={() => undoReviewed(r)}
                          disabled={reviewBusy === r.id}
                          className="mt-0.5 font-semibold underline underline-offset-2 disabled:opacity-50"
                        >
                          Undo review
                        </button>
                      </div>
                    )}
                  </td>
                  {tracksPayment && (
                    <td className="py-2 pr-3 min-w-[8rem]">
                      {payingId === r.id || payingId === `change:${r.id}` ? (
                        <MarkPaidForm
                          registrantId={r.id}
                          current={payingId === `change:${r.id}` ? r.payment?.method || r.payment_method : undefined}
                          onDone={(changed) => {
                            setPayingId(null);
                            if (changed) load();
                          }}
                        />
                      ) : (
                        <PaymentCell
                          r={r}
                          onMarkPaid={() => setPayingId(r.id)}
                          onChange={() => setPayingId(`change:${r.id}`)}
                          onUndo={() => undoPayment(r)}
                        />
                      )}
                    </td>
                  )}
                  <td className="py-2 pr-3 whitespace-nowrap">
                    {r.credit_hours} hrs
                    {r.below_state_min && (
                      <span className="block text-xs font-semibold text-red-600 dark:text-red-400">
                        Under {NEW_TRUSTEE_MIN_HOURS} hrs (state minimum)
                      </span>
                    )}
                    {(r.hours_attended || 0) > 0 && (
                      <div
                        className="text-xs text-gray-500"
                        title={`Time there, counted from the event start (or their check-in, if later) to their check-out (or the event end, if earlier).${
                          Object.keys(r.day_hours_attended || {}).length > 1
                            ? ' ' + Object.entries(r.day_hours_attended || {}).map(([d, h]) => `${dayLabel(d)}: ${hoursText(h)}`).join(', ')
                            : ''
                        }`}
                      >
                        Was there {hoursText(r.hours_attended || 0)}
                      </div>
                    )}
                  </td>
                  <td className="py-1 pl-1 pr-2 whitespace-nowrap">
                    <div className="flex items-center justify-end gap-0.5">
                    {reg && (
                      <>
                        <button
                          type="button"
                          onClick={() => setEditingReg(reg)}
                          className="p-1.5 rounded-md text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-900/30"
                          title="Edit: fix their name, email, title, type, township/county or organization"
                          aria-label={`Edit ${r.first_name} ${r.last_name}`}
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <Link
                          href={`/admin/certificates/${course.id}/badges/print?ids=${r.id}`}
                          className="p-1.5 rounded-md text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800"
                          title="Print or reprint this person's badge"
                          aria-label={`Print ${r.first_name} ${r.last_name}'s badge`}
                        >
                          <Printer className="w-4 h-4" />
                        </Link>
                        {reg.certificate_id && (
                          <AdminCertificateDownload
                            certificateId={reg.certificate_id}
                            iconOnly
                            className="p-1.5 rounded-md text-[#2E5F7F] dark:text-[#9CC7E0] hover:bg-sky-50 dark:hover:bg-sky-950/40 disabled:opacity-50"
                          />
                        )}
                        <RowMenu
                          items={[
                            {
                              label: 'NIIMBOT label',
                              icon: <Tag className="w-3.5 h-3.5" />,
                              onClick: async () => {
                                try {
                                  const blob = await renderNiimbotLabel({
                                    numberLabel: badgeNumberLabel(reg) || null,
                                    firstName: reg.first_name,
                                    lastName: reg.last_name,
                                    title: reg.title,
                                    township: reg.township,
                                    county: reg.county,
                                    organization: reg.organization,
                                    badgeToken: reg.badge_token,
                                    eventName: course.name,
                                    tagline: course.badge_tagline,
                                  });
                                  await deliverLabel(blob, `label-${reg.last_name}-${reg.first_name}.png`.replace(/\s+/g, '-'));
                                } catch (e: any) {
                                  setError(e.message || 'Could not make the label');
                                }
                              },
                            },
                            reg.cancelled_at
                              ? {
                                  label: 'Undo cancellation',
                                  onClick: () =>
                                    call(
                                      r.id,
                                      { method: 'PATCH', body: JSON.stringify({ action: 'restore_registration' }) },
                                      `${r.first_name} ${r.last_name} is coming after all? Their registration goes back to normal.`
                                    ),
                                }
                              : {
                                  label: 'Mark registration cancelled',
                                  onClick: () => {
                                    const note = window.prompt(
                                      `Mark ${r.first_name} ${r.last_name}'s registration as cancelled?\n\nThey stay on the list marked Cancelled: no badge printed, not counted as a no-show, not on the badge-number kiosk.\n\nNote (optional, e.g. "Called 11/17, refund requested"):`
                                    );
                                    if (note === null) return;
                                    call(r.id, { method: 'PATCH', body: JSON.stringify({ action: 'cancel_registration', note }) });
                                  },
                                },
                            {
                              label: 'Cancel badge (lost badge: new QR code)',
                              onClick: () =>
                                call(
                                  r.id,
                                  { method: 'PATCH', body: JSON.stringify({ action: 'cancel_badge' }) },
                                  `Cancel ${r.first_name} ${r.last_name}'s badge? The old QR code stops working and you'll need to reprint it.`
                                ),
                            },
                          ]}
                          disabled={busy === r.id}
                        />
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => removePerson(r)}
                      disabled={removing === r.id}
                      className="p-1.5 rounded-md text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30 disabled:opacity-50"
                      title={`Delete ${r.first_name} ${r.last_name} from this event`}
                      aria-label={`Delete ${r.first_name} ${r.last_name} from this event`}
                    >
                      {removing === r.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                    </button>
                    </div>
                  </td>
                </tr>
                {historyId === r.id && (
                  <tr className="border-b border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/40">
                    <td colSpan={days.length + 6 + (tracksPayment ? 1 : 0)} className="px-3 py-3">
                      <ScanHistory log={r.log || []} payments={r.payments || []} attempts={r.attempts || []} />
                    </td>
                  </tr>
                )}
                </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Pager page={page} setPage={setPage} total={shown.length} />
      {editingReg && (
        <EditRegistrant
          registrant={editingReg}
          onClose={() => setEditingReg(null)}
          onSaved={(text) => {
            setEditingReg(null);
            setNotice(text);
            changed();
          }}
        />
      )}
    </section>
  );
}

/** Every check-in/out entry for one person, with who recorded it and any notes. */
type AttemptEntry = { id: string; mode: string | null; kind: string | null; title: string; detail: string | null; recorded: boolean; attempted_at: string; device_label: string | null; device: string | null };

function ScanHistory({ log, payments = [], attempts = [] }: { log: LogEntry[]; payments?: PayLogEntry[]; attempts?: AttemptEntry[] }) {
  return (
    <div className="space-y-3">
      {attempts.length > 0 && (
        <div>
          <div className="text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">Everything the scanner showed for them (Eastern time)</div>
          <ul className="text-xs space-y-1">
            {attempts.map((a) => (
              <li key={a.id}>
                <span className="font-medium">
                  {dayLabel(easternDate(a.attempted_at))} {easternTime(a.attempted_at)}
                </span>{' '}
                · {a.title}
                {a.detail ? <span className="text-gray-500"> · {a.detail}</span> : null}
                {a.device_label ? ` · by ${a.device_label}` : ''}
                {a.device ? <span className="text-gray-500"> · on {a.device}</span> : null}
                {a.recorded ? (
                  <span className="text-green-700 dark:text-green-400"> · saved</span>
                ) : a.kind === 'error' || a.kind === 'warn' ? (
                  <span className="text-red-700 dark:text-red-400"> · nothing saved</span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )}
      {log.length ? <CheckLog log={log} /> : <p className="text-xs text-gray-500">No check-ins or check-outs yet.</p>}
      {payments.length > 0 && (
        <div>
          <div className="text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">Payments recorded (Eastern time)</div>
          <ul className="text-xs space-y-1">
            {payments.map((p) => (
              <li key={p.id} className={p.voided_at ? 'text-gray-400' : ''}>
                <span className={p.voided_at ? 'line-through' : 'font-medium'}>
                  {METHOD_LABEL[p.method] || p.method} · {dayLabel(easternDate(p.recorded_at))} {easternTime(p.recorded_at)}
                </span>
                {p.recorded_by ? ` · by ${p.recorded_by}` : ''}
                {p.device ? <span className="text-gray-500"> · on {p.device}</span> : null}
                {p.voided_at && <span className="text-red-700 dark:text-red-400"> · replaced/undone</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function CheckLog({ log }: { log: LogEntry[] }) {
  return (
    <div>
      <div className="text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">Every entry (Eastern time)</div>
      <ul className="text-xs space-y-1">
        {log.map((e) => (
          <li key={e.id} className={e.voided_at ? 'text-gray-400' : ''}>
            <span className={e.voided_at ? 'line-through' : 'font-medium'}>
              {dayLabel(e.date)} · {e.direction === 'in' ? 'Check-in' : 'Check-out'} {easternTime(e.at)}
            </span>{' '}
            · {SOURCE_LABEL[e.source] || e.source}
            {e.by ? ` by ${e.by}` : ''}
            {e.device ? <span className="text-gray-500"> · on {e.device}</span> : null}
            {e.note && <span className="text-blue-800 dark:text-blue-300"> · Note: {e.note}</span>}
            {e.voided_at && (
              <span className="text-red-700 dark:text-red-400">
                {' '}
                · Removed {dayLabel(easternDate(e.voided_at))} {easternTime(e.voided_at)}
                {e.voided_by ? ` by ${e.voided_by}` : ''}
                {e.void_note ? `: ${e.void_note}` : ''}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Door payments (check/card) grouped by the name typed on the scanner and the
 *  phone (v61), with each person, so the office can match checks to who took them. */
function PaymentTakers({ rows }: { rows: AttRow[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const groups = new Map<string, { by: string; device: string | null; items: { name: string; place: string | null; method: string; at: string }[] }>();
  rows.forEach((r) =>
    (r.payments || [])
      .filter((p) => !p.voided_at && (p.method === 'check' || p.method === 'card'))
      .forEach((p) => {
        const key = `${p.recorded_by || 'Unknown'}|${p.device || ''}`;
        const g = groups.get(key) || { by: p.recorded_by || 'Unknown', device: p.device, items: [] };
        g.items.push({ name: `${r.first_name} ${r.last_name}`, place: r.township, method: p.method, at: p.recorded_at });
        groups.set(key, g);
      })
  );
  const list = Array.from(groups.entries()).sort((a, b) => a[1].by.localeCompare(b[1].by));
  return (
    <div className="mb-4 rounded-lg border border-gray-200 dark:border-gray-700 p-3">
      <div className="text-sm font-semibold mb-2 flex items-center gap-1.5">
        Who took payments at the door
        <InfoTip>By the name typed on the scanner and the phone. Payments from before phones were recorded show the name only.</InfoTip>
      </div>
      {!list.length && <p className="text-sm text-gray-500">No check or card payments recorded on the scanner.</p>}
      <ul className="space-y-1">
        {list.map(([key, g]) => {
          const checks = g.items.filter((i) => i.method === 'check').length;
          const cards = g.items.length - checks;
          return (
            <li key={key}>
              <button type="button" onClick={() => setOpen(open === key ? null : key)} className="text-sm text-left hover:underline">
                <span className="font-semibold">{g.by}</span>
                {g.device && <span className="text-gray-500"> · {g.device}</span>}
                {' · '}
                {checks} check{checks === 1 ? '' : 's'}, {cards} card
              </button>
              {open === key && (
                <ul className="ml-4 mt-1 mb-2 text-xs space-y-0.5">
                  {g.items
                    .slice()
                    .sort((a, b) => a.method.localeCompare(b.method) || a.at.localeCompare(b.at))
                    .map((i, n) => (
                      <li key={n}>
                        {METHOD_LABEL[i.method]} · {dayLabel(easternDate(i.at))} {easternTime(i.at)} · <span className="font-medium">{i.name}</span>
                        {i.place ? ` · ${i.place}` : ''}
                      </li>
                    ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** 6.2 hours → "6 h 12 min (6.20)". */
function hoursText(h: number) {
  const mins = Math.round(h * 60);
  return `${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, '0')} min (${h.toFixed(2)})`;
}

function PaymentCell({ r, onMarkPaid, onChange, onUndo }: { r: AttRow; onMarkPaid: () => void; onChange: () => void; onUndo: () => void }) {
  if (!r.payment_status) return <span className="text-xs text-gray-400">Not tracked</span>;
  if (r.payment_status === 'due') {
    return (
      <div>
        <span className="inline-block px-2 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300">
          Due{r.balance_due ? ` ${money(r.balance_due)}` : ''}
        </span>
        <button type="button" onClick={onMarkPaid} className="ml-2 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline">
          Mark paid
        </button>
      </div>
    );
  }
  const p = r.payment;
  const method = METHOD_LABEL[p?.method || r.payment_method || 'amo'] || 'Paid';
  return (
    <div className="text-xs space-y-0.5">
      <span className="inline-block px-2 py-0.5 rounded-full font-semibold bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300">
        Paid · {method}
      </span>
      {p && (
        <div className="text-gray-500">
          {p.recorded_by || 'Recorded'} · {new Date(p.recorded_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' })}
        </div>
      )}
      <div className="flex gap-3">
        <button type="button" onClick={onChange} className="font-semibold text-amber-700 dark:text-amber-400 hover:underline">
          Change
        </button>
        {r.payment_method !== 'amo' && (
          <button type="button" onClick={onUndo} className="text-gray-500 hover:underline">
            Undo
          </button>
        )}
      </div>
    </div>
  );
}

function MarkPaidForm({
  registrantId,
  current,
  onDone,
}: {
  registrantId: string;
  // Already paid: change how (e.g. entered as card by mistake, really a check).
  current?: string | null;
  onDone: (changed: boolean) => void;
}) {
  const changing = current !== undefined;
  const [method, setMethod] = useState<'admin' | 'check' | 'card' | 'waived' | 'amo'>(
    current && ['admin', 'check', 'card', 'waived', 'amo'].includes(current) ? (current as any) : 'admin'
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/admin/certificates/registrants/${registrantId}/payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, ...(changing ? { change: true } : {}) }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Save failed');
      onDone(true);
    } catch (e: any) {
      setErr(e.message);
      setBusy(false);
    }
  };
  return (
    <div className="p-2 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 space-y-1 w-56 whitespace-normal">
      <div className="text-xs font-semibold">{changing ? 'Change how they paid' : 'Mark paid'}</div>
      <select value={method} onChange={(e) => setMethod(e.target.value as any)} className={inputCls + ' block w-full min-w-0 text-xs'}>
        {changing && <option value="amo">Paid in AMO</option>}
        <option value="admin">Paid (matched in AMO)</option>
        <option value="check">Paid by check</option>
        <option value="card">Paid by card via Square</option>
        <option value="waived">Waive fee</option>
      </select>
      {err && <div className="text-xs text-red-600">{err}</div>}
      <div className="flex gap-3 text-xs">
        <button type="button" onClick={save} disabled={busy} className="font-semibold text-amber-700 hover:underline">
          Save
        </button>
        <button type="button" onClick={() => onDone(false)} className="text-gray-500 hover:underline">
          Cancel
        </button>
      </div>
      <div className="text-[11px] text-gray-500">
        {changing ? 'The earlier entry is kept in the record, marked replaced.' : 'An issued certificate becomes downloadable right away.'}
      </div>
    </div>
  );
}

function ManualTimeForm({
  courseId,
  registrantId,
  date,
  direction,
  defaultTime,
  onDone,
}: {
  courseId: string;
  registrantId: string;
  date: string;
  direction: 'in' | 'out';
  defaultTime: string;
  onDone: () => void;
}) {
  const [time, setTime] = useState(defaultTime);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/admin/certificates/courses/${courseId}/attendance`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ registrant_id: registrantId, date, direction, time, note }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Save failed');
      onDone();
    } catch (e: any) {
      setErr(e.message);
      setBusy(false);
    }
  };
  return (
    <div className="my-1 p-2 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 space-y-1 w-56 whitespace-normal overflow-hidden">
      <div className="text-xs font-semibold">Manual check-{direction}</div>
      <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={inputCls + ' block w-full min-w-0 box-border'} />
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="How you verified (optional)" className={inputCls + ' block w-full min-w-0 box-border text-xs'} />
      {err && <div className="text-xs text-red-600">{err}</div>}
      <div className="flex gap-3 text-xs">
        <button type="button" onClick={save} disabled={busy || !time} className="font-semibold text-amber-700 hover:underline disabled:opacity-40">
          Save
        </button>
        <button type="button" onClick={onDone} className="text-gray-500 hover:underline">
          Cancel
        </button>
      </div>
    </div>
  );
}

type IssuePreview = {
  course_hours: number;
  no_certificate?: number;
  rows: {
    id: string;
    name: string;
    credit_hours: number;
    // Hours on the certificate already issued, and whether it no longer matches.
    cert_hours?: number | null;
    cert_changed?: boolean;
    partial: boolean;
    issued: boolean;
    has_email: boolean;
    payment_due: boolean;
    eligible: boolean;
    reason?: string;
  }[];

};

function IssueCard({ course, onIssued, manualHref }: { course: Course; onIssued: () => void; manualHref?: string }) {
  const [preview, setPreview] = useState<IssuePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [force, setForce] = useState<Set<string>>(new Set());
  const [list, setList] = useState<'ready' | 'held'>('ready');
  const [query, setQuery] = useState('');

  const check = async (keepMsg = false) => {
    setBusy(true);
    if (!keepMsg) setMsg(null);
    setForce(new Set());
    try {
      const res = await fetch(`/api/admin/certificates/courses/${course.id}/attendance/issue`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed');
      setPreview(json);
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };
  // Load the list as soon as the tab opens.
  useEffect(() => {
    check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [course.id]);

  // forceIds = held people Jen has checked herself and wants issued anyway.
  const issue = async (forceIds: string[] = []) => {
    if (forceIds.length && !window.confirm(`Issue certificates to ${forceIds.length} ${forceIds.length === 1 ? 'person who is' : 'people who are'} not ready?\n\nThey get only the hours they were there (a day with no check-out adds nothing), even though their check-in/out isn't complete. To count a day in full, use Mark reviewed on the Attendees tab instead. Anyone who still owes gets theirs on payment hold.\n\nDo this only after you've checked they attended.`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/certificates/courses/${course.id}/attendance/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force_ids: forceIds }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed');
      const parts = [`Issued ${json.issued} certificate${json.issued === 1 ? '' : 's'}`];
      if (json.linked) parts.push(`linked ${json.linked} existing`);
      if (json.on_hold) parts.push(`${json.on_hold} on payment hold (downloadable once paid)`);
      if (json.failed?.length) parts.push(`${json.failed.length} failed: ${json.failed.map((f: any) => f.name).join(', ')}`);
      setMsg({ ok: !json.failed?.length, text: parts.join(' · ') + '.' });
      setForce(new Set());
      onIssued();
      await check(true);
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };

  // Issued certificates whose hours (or payment hold) changed since: update them in one go.
  const changed = preview?.rows.filter((r) => r.issued && r.cert_changed) || [];
  const updateIssued = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/certificates/courses/${course.id}/attendance/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ update_only: true }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed');
      setMsg({ ok: true, text: `Updated ${changed.length} certificate${changed.length === 1 ? '' : 's'}. They show the new hours right away (same credential ID).` });
      onIssued();
      await check(true);
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const ready = preview?.rows.filter((r) => r.eligible) || [];
  const held = preview?.rows.filter((r) => !r.eligible && !r.issued) || [];
  const done = preview?.rows.filter((r) => r.issued) || [];
  const holdNote = (r: { payment_due: boolean }) =>
    r.payment_due ? <span className="text-red-700 dark:text-red-400"> · on payment hold</span> : null;
  const source = list === 'ready' ? ready : held;
  const shown = query.trim() ? source.filter((r) => matches(r.name.toLowerCase(), query)) : source;
  const shownForceable = shown.filter((r) => r.has_email && !r.issued && !r.eligible);
  const allShownForced = shownForceable.length > 0 && shownForceable.every((r) => force.has(r.id));
  const toggleForce = (id: string) =>
    setForce((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const LISTS = [
    { id: 'ready' as const, label: 'Ready', n: ready.length, cls: 'text-green-700 dark:text-green-400' },
    { id: 'held' as const, label: 'Not ready', n: held.length, cls: 'text-amber-700 dark:text-amber-400' },
  ];

  return (
    <section className={card + ' lg:flex lg:items-start lg:gap-6'}>
      {/* Left: what happens + the buttons. Stays in view while the list scrolls. */}
      <div className="lg:w-1/3 lg:min-w-[18rem] lg:sticky lg:top-4 space-y-4 mb-5 lg:mb-0">
        <div>
          <h2 className="text-base font-bold flex items-center gap-1.5">
            Issue certificates
            <InfoTip>
              <strong>Ready</strong> = checked in and out, with no day left half-done; each gets the hours they were actually
              there{course.event_start_time && course.event_end_time ? '' : `, up to ${Number(course.hours)}`}. Anyone who still
              owes gets theirs on <strong>payment hold</strong>: they see it in the public lookup with a note to complete
              payment, and can download it once you mark them paid. Nobody gets two certificates.
            </InfoTip>
          </h2>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {LISTS.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => setList(l.id)}
              className={`rounded-lg border px-2 py-2 text-center ${list === l.id ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/30' : 'border-gray-200 dark:border-gray-800'}`}
            >
              <div className={`text-xl font-bold ${l.cls}`}>{preview ? l.n : '–'}</div>
              <div className="text-xs text-gray-500">{l.label}</div>
            </button>
          ))}
          {manualHref ? (
            <Link
              href={manualHref}
              className="rounded-lg border border-gray-200 dark:border-gray-800 px-2 py-2 text-center hover:border-amber-400"
              title="See every issued certificate on the Manual import & issued certificates page"
            >
              <div className="text-xl font-bold text-gray-600 dark:text-gray-300">{preview ? done.length : '–'}</div>
              <div className="text-xs text-gray-500">Issued →</div>
            </Link>
          ) : (
            <div className="rounded-lg border border-gray-200 dark:border-gray-800 px-2 py-2 text-center">
              <div className="text-xl font-bold text-gray-600 dark:text-gray-300">{preview ? done.length : '–'}</div>
              <div className="text-xs text-gray-500">Issued</div>
            </div>
          )}
        </div>
        {!!preview?.no_certificate && (
          <p className="text-xs text-gray-500">
            {preview.no_certificate} {preview.no_certificate === 1 ? 'person is' : 'people are'} left out because they&apos;re a sponsor, resource vendor, speaker, ITA
            staff or event support, who don&apos;t get certificates. To give one a certificate, change their type to Attendee on the Attendees tab.
          </p>
        )}
        <div className="flex flex-col gap-2">
          <button type="button" onClick={() => issue()} disabled={busy || !ready.length} className={btn + ' justify-center bg-amber-500 text-white hover:bg-amber-600'}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Issue {ready.length} ready
          </button>
          {force.size > 0 && (
            <button type="button" onClick={() => issue(Array.from(force))} disabled={busy} className={btn + ' justify-center bg-[#1B2E5B] text-white hover:opacity-90'}>
              <Check className="w-4 h-4" /> Issue {force.size} selected anyway
            </button>
          )}
          <button type="button" onClick={() => check()} disabled={busy} className={btn + ' justify-center bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700'}>
            <RotateCcw className="w-4 h-4" /> Refresh lists
          </button>
        </div>
        {changed.length > 0 && (
          <div className="text-sm bg-amber-50 dark:bg-amber-950/30 rounded-lg px-4 py-3 space-y-2">
            <div className="font-semibold flex items-center gap-1.5">
              {changed.length} issued certificate{changed.length === 1 ? ' has' : 's have'} changed since
              <InfoTip>Their check-in/out times or payment changed after the certificate was issued. Updating keeps the same credential ID.</InfoTip>
            </div>
            <ul className="text-xs space-y-0.5 max-h-48 overflow-y-auto">
              {changed.map((r) => (
                <li key={r.id}>
                  {r.name}:{' '}
                  {r.cert_hours != null && Math.abs(r.cert_hours - r.credit_hours) > 0.001 ? (
                    <>
                      {r.cert_hours} → <strong>{r.credit_hours} hrs</strong>
                    </>
                  ) : (
                    <>{r.payment_due ? 'goes on payment hold' : 'payment hold comes off'}</>
                  )}
                </li>
              ))}
            </ul>
            <button type="button" onClick={updateIssued} disabled={busy} className={btn + ' w-full justify-center bg-amber-500 text-white hover:bg-amber-600'}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Update {changed.length} certificate{changed.length === 1 ? '' : 's'}
            </button>
          </div>
        )}
        {held.length > 0 && list !== 'held' && (
          <p className="text-xs text-gray-500">
            {held.length} {held.length === 1 ? 'person is' : 'people are'} not ready (missing a check-in or check-out, or
            no email). Open <strong>Not ready</strong> to see why and what you can do.
          </p>
        )}
        {preview && list === 'held' && held.length > 0 && (
          <div className="text-sm bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 text-blue-900 dark:text-blue-200 rounded-lg px-4 py-3 space-y-2">
            <p>
              <strong>These people aren&apos;t ready yet.</strong> The reason is next to each name on the right. You have two options:
            </p>
            <ol className="list-decimal pl-5 space-y-1">
              <li>
                <strong>Fix the record</strong> (best): add the missing check-in or check-out time on the Attendees tab,
                or use Mark reviewed there. They then move to Ready.
              </li>
              <li>
                <strong>Issue anyway:</strong> tick them and click <strong>Issue selected anyway</strong>. Use this only
                after you&apos;ve confirmed they attended. What happens:
                <ul className="list-disc pl-5 mt-1 space-y-0.5">
                  <li>
                    They get a certificate for the hours they were there; a day with no check-out adds nothing.
                  </li>
                  <li>Their check-in/out records aren&apos;t changed, so the gap still shows on the Attendees tab.</li>
                  <li>If they still owe, the certificate is on payment hold until you mark them paid.</li>
                  <li>They can look it up right away. You can revoke it later on the Manual import page.</li>
                </ul>
              </li>
            </ol>
            <p className="text-xs">People with no email can&apos;t be ticked. Add their email on the Attendees tab first.</p>
          </div>
        )}
        {msg && <p className={`text-sm ${msg.ok ? 'text-green-600' : 'text-red-600'}`}>{msg.text}</p>}
        {manualHref && (
          <p className="text-xs text-gray-500 border-t border-gray-200 dark:border-gray-800 pt-3">
            To download, edit or revoke a certificate, or add someone by hand, open{' '}
            <Link href={manualHref} className="font-semibold text-amber-700 dark:text-amber-400 hover:underline">
              Manual import &amp; issued certificates
            </Link>
            .
          </p>
        )}
      </div>

      {/* Right: one list at a time, searchable, scrolls on its own. */}
      <div className="lg:flex-1 lg:min-w-0">
        <ListToolbar query={query} setQuery={setQuery} placeholder={`Search ${LISTS.find((l) => l.id === list)!.label.toLowerCase()} by name…`}>
          {list === 'held' && shownForceable.length > 0 && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={allShownForced}
                onChange={() =>
                  setForce((cur) => {
                    const next = new Set(cur);
                    shownForceable.forEach((r) => (allShownForced ? next.delete(r.id) : next.add(r.id)));
                    return next;
                  })
                }
                className="h-4 w-4 accent-amber-500"
              />
              Select all {shownForceable.length}
            </label>
          )}
        </ListToolbar>
        {!preview ? (
          <p className="text-sm text-gray-500 flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Checking who is ready…
          </p>
        ) : shown.length === 0 ? (
          <p className="text-sm text-gray-500">
            {query.trim() ? 'No one matches.' : list === 'ready' ? 'No one is ready right now.' : 'Everyone else is issued or ready.'}
          </p>
        ) : (
          <ul className="text-sm divide-y divide-gray-100 dark:divide-gray-800 max-h-[65vh] overflow-y-auto border border-gray-100 dark:border-gray-800 rounded-lg">
            {shown.map((r) => (
              <li key={r.id} className="flex items-start gap-2 px-3 py-2">
                {list === 'held' && (
                  <input
                    type="checkbox"
                    disabled={!r.has_email}
                    checked={force.has(r.id)}
                    onChange={() => toggleForce(r.id)}
                    aria-label={`Select ${r.name}`}
                    title={r.has_email ? 'Select to issue anyway' : 'Add an email first (Attendees tab)'}
                    className="h-4 w-4 mt-0.5 accent-amber-500 disabled:opacity-40"
                  />
                )}
                <span className="flex-1">
                  <span className="font-medium">{r.name}</span>
                  {list === 'held' ? (
                    <span className="text-amber-700 dark:text-amber-400"> · {r.reason}</span>
                  ) : (
                    <span className="text-gray-500">
                      {' '}
                      · {r.credit_hours} hrs
                    </span>
                  )}
                  {holdNote(r)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {preview && shown.length > 0 && (
          <p className="text-xs text-gray-500 mt-2">
            {shown.length} {shown.length === 1 ? 'person' : 'people'}
            {query.trim() ? ' match' : ''} · in last-name order
          </p>
        )}
      </div>
    </section>
  );
}

/** Checked in on some day but no check-out that day. */
// Attendees only: sponsors, speakers, staff etc. (no certificate) don't need a check-out.
function notOut(r: AttRow): boolean {
  return !r.no_certificate && r.attendance.days.some((d) => d.checkIn && !d.checkOut);
}

/** Add a check-out time for everyone who forgot (kept as hand-entered, with the note). */
function MassCheckOut({
  courseId,
  people,
  defaultTime,
  onClose,
  onDone,
}: {
  courseId: string;
  people: AttRow[];
  defaultTime: string;
  onClose: () => void;
  onDone: (count: number) => void;
}) {
  const [time, setTime] = useState(defaultTime);
  const [note, setNote] = useState('Forgot to check out (didn\'t return badge)');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // One check-out per day they checked in without checking out; skip a day when
  // the chosen time is before their check-in.
  const entries = people.flatMap((r) =>
    r.attendance.days
      .filter((d) => d.checkIn && !d.checkOut)
      .filter((d) => easternTime(d.checkIn!) && easternToUtc(d.date, time).getTime() > new Date(d.checkIn!).getTime())
      .map((d) => ({ registrant_id: r.id, date: d.date, direction: 'out' as const, time }))
  );
  const skipped = people.reduce((n, r) => n + r.attendance.days.filter((d) => d.checkIn && !d.checkOut).length, 0) - entries.length;
  const save = async () => {
    if (!note.trim()) return setErr('Add a note (it is kept on each record).');
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/admin/certificates/courses/${courseId}/attendance`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries, note: note.trim() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save');
      onDone(new Set(entries.map((e) => e.registrant_id)).size);
    } catch (e: any) {
      setErr(e.message);
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md bg-white dark:bg-gray-900 rounded-xl shadow-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold">
            Check out {people.length} {people.length === 1 ? 'person' : 'people'}
          </h3>
          <button type="button" onClick={onClose} className="p-1 text-gray-500 hover:text-gray-900" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Adds a check-out time on each day they checked in but never checked out. It&apos;s saved as entered by hand, with your
          note, in each person&apos;s History and the Excel check-in log.
        </p>
        <label className="block text-sm">
          <span className="block font-medium mb-1">Check-out time (Eastern)</span>
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={inputCls + ' w-40'} />
        </label>
        <label className="block text-sm">
          <span className="block font-medium mb-1">Note *</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} className={inputCls + ' w-full'} />
        </label>
        {skipped > 0 && (
          <p className="text-sm text-amber-700 dark:text-amber-400">
            {skipped} day{skipped === 1 ? '' : 's'} skipped: the person checked in after this time.
          </p>
        )}
        {err && <p className="text-sm text-red-600">{err}</p>}
        <div className="flex gap-2 justify-end">
          <button type="button" onClick={onClose} className={btn + ' bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700'}>
            Cancel
          </button>
          <button type="button" onClick={save} disabled={busy || !entries.length} className={btn + ' bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50'}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Check out {new Set(entries.map((e) => e.registrant_id)).size}
          </button>
        </div>
      </div>
    </div>
  );
}
