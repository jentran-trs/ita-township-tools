"use client";

import { useEffect, useMemo, useRef, useState } from 'react';
import { Award, CalendarDays, Check, ChevronDown, Clock, ExternalLink, FileText, Loader2, Mail, Search, User, X } from 'lucide-react';
import { CertificateDownloadButton } from '@/components/certificates/CertificateDownloadButton';
import { townshipLabel } from '@/lib/certificates/township';
import { formatCourseDates } from '@/lib/certificates/date-range';
import {
  EOCTC_FIRST_YEAR,
  EOCTC_FORM_URL,
  EOCTC_IC,
  SBOA_UPLOAD_URL,
  nextEoctcDeadline,
  termStartFor,
} from '@/lib/certificates/sboa';
import type { EoctcFields } from '@/lib/certificates/eoctc-pdf';
import { EoctcEditor, isPreOffice } from '@/components/certificates/EoctcEditor';

type Sig = {
  signer_name: string;
  signer_title: string;
  signature_image_url: string;
  signer_organization?: string | null;
};

type CertCard = {
  credential_id: string;
  payment_hold?: boolean;
  missing_checkout?: string[];
  sboa_uploaded_at?: string | null;
  attendee_first: string;
  attendee_last: string;
  attendee_email: string;
  attendee_township: string | null;
  attendee_county: string | null;
  issued_at: string;
  course: {
    course_id: string;
    name: string;
    hours: number;
    method: 'in_person' | 'online' | 'hybrid';
    course_date: string;
    course_end_date?: string | null;
    cert_type?: 'training' | 'participation';
    participation_statement?: string | null;
    show_sboa?: boolean;
    sboa_text?: string | null;
    org_name: string;
    logo_url: string;
  };
  signatures: Sig[];
};

type AvailableCourse = {
  id: string;
  course_id: string;
  name: string;
  course_date: string;
};

const EMAIL_KEY = 'ita_cert_lookup_email';

function certHours(c: CertCard) {
  return c.course.cert_type === 'participation' ? 0 : Number(c.course.hours) || 0;
}
function yearOf(c: CertCard) {
  return /^(\d{4})/.exec(c.course.course_date)?.[1] || 'Other';
}
function fmtHours(h: number) {
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
}
function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
function longDate(d: Date) {
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}
const ORDINAL = ['First', 'Second', 'Third', 'Fourth'];

// A year counts as filed when every certificate in it is ticked.
function filedInfo(certs: CertCard[]) {
  const ticked = certs.filter((c) => c.sboa_uploaded_at);
  const latest = ticked.map((c) => c.sboa_uploaded_at!).sort().pop() || null;
  return { filedAt: ticked.length === certs.length && certs.length ? latest : null };
}
function personKey(c: { attendee_first: string; attendee_last: string }) {
  return `${c.attendee_first}|${c.attendee_last}`.toLowerCase().replace(/\s+/g, ' ').trim();
}
function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

export function CertificateLookupClient({
  availableCourses = [],
  heading,
  intro,
}: {
  availableCourses?: AvailableCourse[];
  heading?: React.ReactNode;
  intro?: React.ReactNode;
}) {
  const [mode, setMode] = useState<'email' | 'name'>('email');
  const [email, setEmail] = useState('');
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [searchedLabel, setSearchedLabel] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<CertCard[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [year, setYear] = useState('all');
  const [query, setQuery] = useState('');
  const [savingYear, setSavingYear] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  // The lookup the results came from; sent again to save a tick.
  const [searchedBody, setSearchedBody] = useState<Record<string, string> | null>(null);
  const resultsRef = useRef<HTMLElement>(null);
  // Both panes scroll on their own on wide screens: show a "More below" cue
  // until each is scrolled to the end.
  const asideRef = useRef<HTMLElement>(null);
  const moreBelow = useMoreBelow(asideRef, []);
  const moreResults = useMoreBelow(resultsRef, [results, year, query]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(EMAIL_KEY);
      if (saved) setEmail(saved);
    } catch {}
  }, []);

  // Several people can share one email (e.g. a trustee and their deputy).
  // Each has their own EOCTC form, so the page shows one person at a time.
  const people = useMemo(() => {
    const map = new Map<string, { key: string; name: string; count: number; latest: string }>();
    for (const c of results) {
      const key = personKey(c);
      const cur = map.get(key) || { key, name: `${c.attendee_first} ${c.attendee_last}`.trim(), count: 0, latest: '' };
      cur.count++;
      if ((c.course.course_date || '') > cur.latest) cur.latest = c.course.course_date || '';
      map.set(key, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.latest.localeCompare(a.latest) || a.name.localeCompare(b.name));
  }, [results]);
  const [person, setPerson] = useState<string | null>(null);
  const activePerson = people.length > 1 ? (people.find((x) => x.key === person) || people[0]).key : null;
  const mine = useMemo(
    () => (activePerson ? results.filter((c) => personKey(c) === activePerson) : results),
    [results, activePerson]
  );

  const years = useMemo(() => Array.from(new Set(mine.map(yearOf))).sort((a, b) => b.localeCompare(a)), [mine]);

  const totals = useMemo(
    () => ({ count: mine.length, hours: mine.reduce((s, c) => s + certHours(c), 0) }),
    [mine]
  );

  const certsByYear = useMemo(() => {
    const map = new Map<string, CertCard[]>();
    for (const c of mine) map.set(yearOf(c), [...(map.get(yearOf(c)) || []), c]);
    return map;
  }, [mine]);

  // EOCTC: the next form due, and the term it belongs to.
  const deadline = useMemo(() => nextEoctcDeadline(), []);
  const termStart = termStartFor(deadline.trainingYear);
  const termYears = [0, 1, 2, 3].map((i) => termStart + i);
  const hoursFor = (y: number) => (certsByYear.get(String(y)) || []).reduce((s, c) => s + certHours(c), 0);
  const dueYearCerts = certsByYear.get(String(deadline.trainingYear)) || [];
  const dueFiled = filedInfo(dueYearCerts).filedAt;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return mine.filter((c) => {
      if (year !== 'all' && yearOf(c) !== year) return false;
      if (q && !`${c.course.name} ${c.attendee_first} ${c.attendee_last} ${c.credential_id}`.toLowerCase().includes(q))
        return false;
      return true;
    });
  }, [mine, year, query]);

  const byYear = useMemo(() => {
    const map = new Map<string, CertCard[]>();
    for (const c of filtered) map.set(yearOf(c), [...(map.get(yearOf(c)) || []), c]);
    return Array.from(map.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([y, certs]) => ({
        year: y,
        hours: certs.reduce((s, c) => s + certHours(c), 0),
        certs: certs.sort((a, b) => (b.course.course_date || '').localeCompare(a.course.course_date || '')),
      }));
  }, [filtered]);

  const multipleNames = useMemo(() => new Set(mine.map(personKey)).size > 1, [mine]);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const body: Record<string, string> =
      mode === 'email' ? { email: email.trim() } : { first: first.trim(), last: last.trim() };
    if (mode === 'email' ? !body.email : !body.first || !body.last) return;
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/certificates/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Lookup failed');
      setResults(json.certificates || []);
      setPerson(null);
      setSearchedLabel(mode === 'email' ? email.trim() : `${first.trim()} ${last.trim()}`);
      setSearchedBody(body);
      setSubmitted(true);
      setEditing(false);
      setYear('all');
      setQuery('');
      if (window.innerWidth < 1024) {
        setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
      }
      if (mode === 'email' && (json.certificates || []).length) {
        try {
          localStorage.setItem(EMAIL_KEY, email.trim());
        } catch {}
      }
    } catch (e: any) {
      setError(e.message || 'Lookup failed');
    } finally {
      setLoading(false);
    }
  };

  const saveFiled = async (y: string, filed: boolean) => {
    const certs = certsByYear.get(y) || [];
    if (!searchedBody || !certs.length) return;
    setSavingYear(y);
    setError(null);
    try {
      const res = await fetch('/api/certificates/eoctc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...searchedBody, filed, credential_ids: certs.map((c) => c.credential_id) }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save');
      const done = new Set<string>(json.credential_ids || []);
      setResults((rs) => rs.map((r) => (done.has(r.credential_id) ? { ...r, sboa_uploaded_at: json.sboa_uploaded_at } : r)));
    } catch (e: any) {
      setError(`Couldn't save that. ${e.message || ''}`.trim());
    } finally {
      setSavingYear(null);
    }
  };

  // Certificates behind the term's ITA hours, to add after the form as proof.
  const termCerts = useMemo(
    () =>
      mine
        .filter((c) => termYears.includes(Number(yearOf(c))) && certHours(c) > 0)
        .sort((a, b) => (a.course.course_date || '').localeCompare(b.course.course_date || '')),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mine, termStart]
  );
  const stageOf = (c: CertCard) => ({
          year: Number(yearOf(c)),
          data: {
            recipient: {
              first: c.attendee_first,
              last: c.attendee_last,
              township: c.attendee_township,
              county: c.attendee_county,
            },
            course: c.course,
            credential_id: c.credential_id,
            signatures: c.signatures,
            org_name: c.course.org_name,
            logo_url: c.course.logo_url,
          },
          verifyUrl: `${typeof window !== 'undefined' ? window.location.origin : ''}/certificates/verify/${encodeURIComponent(c.credential_id)}`,
        });
  // Training in the year before the term starts (e.g. 2026 for 2027–2030),
  // e.g. New Trustee Training in December before a January 1 start.
  const preTermCerts = useMemo(
    () =>
      mine
        .filter(
          (c) =>
            !c.payment_hold &&
            certHours(c) > 0 &&
            c.course.course_date >= `${termStart - 1}-01-01` &&
            c.course.course_date <= `${termStart - 1}-12-31`
        )
        .sort((a, b) => (a.course.course_date || '').localeCompare(b.course.course_date || ''))
        .map((c) => ({ ...stageOf(c), hours: certHours(c) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mine, termStart]
  );
  // Pre-office training (New Trustee Training before the term) counts toward
  // the first year's hours under IC 36-6-4-20.
  const preOfficeHours = preTermCerts.filter((p) => isPreOffice(p.data.course.name)).reduce((t, p) => t + p.hours, 0);
  const termHours = (y: number) => hoursFor(y) + (y === termStart ? preOfficeHours : 0);
  // Every ITA certificate that can count on the form: the year before the
  // term (first year) and each year of it.
  const itaTrainings = useMemo(
    () => [
      ...preTermCerts.map((p) => ({ ...p, termIndex: 0, preTerm: true })),
      ...termCerts
        .filter((c) => !c.payment_hold)
        .map((c) => ({ ...stageOf(c), hours: certHours(c), termIndex: Number(yearOf(c)) - termStart, preTerm: false })),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [preTermCerts, termCerts, termStart]
  );
  // Waiting on payment: in the term, or the year before it (e.g. New Trustee
  // Training in December, which counts toward the first year).
  const heldYears = [
    ...mine
      .filter((c) => c.payment_hold && c.course.course_date >= `${termStart - 1}-01-01` && c.course.course_date <= `${termStart - 1}-12-31`)
      .map((c) => Number(yearOf(c))),
    ...termCerts.filter((c) => c.payment_hold).map((c) => Number(yearOf(c))),
  ];

  // The form as ITA would fill it in: name and place from the latest
  // certificate, ITA hours for each year of the term.
  const latest = useMemo(
    () => [...mine].sort((a, b) => (b.course.course_date || '').localeCompare(a.course.course_date || ''))[0],
    [mine]
  );
  const formInitial: EoctcFields | null = latest
    ? {
        name: `${latest.attendee_first} ${latest.attendee_last}`.trim(),
        title: 'Township Trustee',
        subdivision: [
          townshipLabel(latest.attendee_township),
          latest.attendee_county ? `${latest.attendee_county} County` : '',
        ]
          .filter(Boolean)
          .join(', '),
        ic: EOCTC_IC,
        // Only years up to the one being filed; later years start blank.
        hours: termYears.map((y) =>
          y <= deadline.trainingYear && termHours(y) ? fmtHours(termHours(y)) : ''
        ) as EoctcFields['hours'],
        date: '',
      }
    : null;

  return (
    <div className="lg:grid lg:grid-cols-[500px_1fr] lg:h-full lg:min-h-0">
      {/* Left: look up + how it works. */}
      <aside ref={asideRef} className="bg-[#FBF8EF] dark:bg-gray-900 lg:overflow-y-auto lg:min-h-0 px-5 sm:px-8 py-6 space-y-6 border-b lg:border-b-0 lg:border-r border-gray-100 dark:border-gray-800">
        {heading}

        <form onSubmit={onSubmit} className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            {(['email', 'name'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                aria-pressed={mode === m}
                className={`inline-flex items-center justify-center gap-2 px-3 py-2.5 text-sm rounded-lg border-2 transition-colors ${
                  mode === m
                    ? 'border-[#2E5F7F] bg-[#2E5F7F]/10 text-[#2E5F7F] dark:border-[#9CC7E0] dark:bg-[#9CC7E0]/10 dark:text-[#9CC7E0] font-semibold'
                    : 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 text-gray-600 dark:text-gray-300 hover:border-[#2E5F7F]'
                }`}
              >
                {m === 'email' ? <Mail className="w-4 h-4" /> : <User className="w-4 h-4" />}
                {m === 'email' ? 'Use my email' : 'Use my name'}
              </button>
            ))}
          </div>
          {mode === 'email' ? (
            <div className="relative">
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Your email"
                autoComplete="email"
                aria-label="Your email"
                className="w-full pl-3.5 pr-11 py-3 text-base bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2E5F7F]/40 dark:focus:ring-[#9CC7E0]/50"
              />
              {email && (
                // Clears the box and forgets the email saved in this browser
                // (shared office computers: the next person starts blank).
                <button
                  type="button"
                  onClick={() => {
                    setEmail('');
                    try {
                      localStorage.removeItem(EMAIL_KEY);
                    } catch {}
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full text-gray-400 hover:text-gray-700 hover:bg-gray-100 dark:hover:text-gray-200 dark:hover:bg-gray-800"
                  title="Forget this email"
                  aria-label="Forget this email"
                >
                  <X className="w-5 h-5" />
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={first}
                onChange={(e) => setFirst(e.target.value)}
                placeholder="First name"
                autoComplete="given-name"
                className="w-full px-3.5 py-3 text-base bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2E5F7F]/40 dark:focus:ring-[#9CC7E0]/50"
              />
              <input
                type="text"
                value={last}
                onChange={(e) => setLast(e.target.value)}
                placeholder="Last name"
                autoComplete="family-name"
                className="w-full px-3.5 py-3 text-base bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2E5F7F]/40 dark:focus:ring-[#9CC7E0]/50"
              />
            </div>
          )}
          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-base font-semibold bg-[#2E5F7F] text-white rounded-lg hover:bg-[#244B65] dark:bg-[#3A7699] dark:hover:bg-[#2E5F7F] disabled:opacity-60"
          >
            {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Search className="w-5 h-5" />}
            Show my certificates
          </button>
          {mode === 'name' && (
            <p className="text-xs text-gray-500">Use the name you registered with.</p>
          )}
        </form>

        {intro}

        <MoreBelowCue show={moreBelow} target={asideRef} fade="from-[#FBF8EF] via-[#FBF8EF]/90 dark:from-gray-900 dark:via-gray-900/90" />
      </aside>

      {/* Right: the list. Scrolls on its own on larger screens. */}
      <section ref={resultsRef} className="lg:overflow-y-auto lg:min-h-0 px-5 sm:px-8 py-6">
        {error && (
          <div className="mb-4 text-sm text-red-700 dark:text-red-300 flex items-center gap-2">
            <X className="w-4 h-4" /> {error}
          </div>
        )}

        {!submitted || loading ? (
          <div className="h-full min-h-[240px] flex items-center justify-center text-center">
            {loading ? (
              <Loader2 className="w-8 h-8 animate-spin text-[#2E5F7F] dark:text-[#9CC7E0]" />
            ) : (
              <div className="max-w-sm text-gray-500">
                <Award className="w-10 h-10 mx-auto text-gray-300 mb-3" />
                Your certificates and training hours will show here.
              </div>
            )}
          </div>
        ) : results.length === 0 ? (
          <div className="max-w-lg mx-auto text-center py-16">
            <Award className="w-10 h-10 mx-auto text-gray-300 mb-3" />
            <div className="font-semibold text-lg mb-1">No certificates found</div>
            <p className="text-gray-600 dark:text-gray-400">
              We couldn&apos;t find any certificates for <strong>{searchedLabel}</strong>. If you think this is wrong,
              email{' '}
              <a href="mailto:registration@ita-in.org" className="text-[#2E5F7F] dark:text-[#9CC7E0] underline">
                registration@ita-in.org
              </a>
              .
            </p>
          </div>
        ) : (
          <>
            {/* Shared email: pick whose certificates and form to show. */}
            {people.length > 1 && (
              <div className="mb-5">
                <div className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                  {people.length} people use this email. Whose certificates?
                </div>
                <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Whose certificates">
                  {people.map((x) => {
                    const on = x.key === activePerson;
                    return (
                      <button
                        key={x.key}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => {
                          setPerson(x.key);
                          setYear('all');
                          setQuery('');
                          setEditing(false);
                        }}
                        className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg border-2 text-base font-semibold ${
                          on
                            ? 'border-[#2E5F7F] bg-[#2E5F7F] text-white dark:border-[#3A7699] dark:bg-[#3A7699]'
                            : 'border-gray-300 dark:border-gray-700 text-gray-800 dark:text-gray-200 hover:border-[#2E5F7F]'
                        }`}
                      >
                        <User className="w-4 h-4" />
                        {x.name}
                        <span className={`text-sm font-medium ${on ? 'text-white/80' : 'text-gray-500'}`}>{x.count}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Plain-language summary. */}
            <div className="mb-5">
              <div className="text-sm text-gray-500 mb-1">{searchedLabel}</div>
              <div className="text-2xl sm:text-3xl font-bold text-[#2E5F7F] dark:text-gray-100">
                {plural(totals.count, 'certificate')} · {fmtHours(totals.hours)} training hours
              </div>
            </div>

            <EoctcPanel
              deadline={deadline}
              dueFiled={dueFiled}
              hasDueYear={dueYearCerts.length > 0}
              termYears={termYears}
              hoursFor={termHours}
              preOfficeHours={preOfficeHours}
              onOpen={() => setEditing(true)}
              filedControl={
                deadline.yearOver && dueYearCerts.length ? (
                  <FiledToggle
                    year={String(deadline.trainingYear)}
                    certs={dueYearCerts}
                    saving={savingYear === String(deadline.trainingYear)}
                    onSet={(v) => saveFiled(String(deadline.trainingYear), v)}
                  />
                ) : null
              }
            />
            {editing && formInitial && latest && (
              <EoctcEditor
                initial={formInitial}
                termYears={termYears}
                filingYear={deadline.trainingYear}
                storageKey={`ita_eoctc_${searchedLabel.toLowerCase()}${activePerson ? `_${activePerson}` : ''}_${termStart}`}
                ita={itaTrainings}
                heldYears={heldYears}
                onClose={() => setEditing(false)}
              />
            )}

            {/* Year filter + search. */}
            {(years.length > 1 || mine.length > 12) && (
              <div className="flex flex-col sm:flex-row gap-2 mt-5">
                {mine.length > 12 && (
                  <label className="relative flex-1">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
                    <input
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search your training by name"
                      aria-label="Search your training"
                      className="w-full pl-9 pr-3 py-2.5 text-base bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2E5F7F]/40 focus:border-[#2E5F7F]"
                    />
                  </label>
                )}
                {years.length > 1 && (
                  <select
                    value={year}
                    onChange={(e) => setYear(e.target.value)}
                    className={`${mine.length > 12 ? 'sm:w-48' : 'sm:w-64'} pl-3 pr-9 py-2.5 text-base font-medium bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg text-gray-800 dark:text-gray-200 cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#2E5F7F]/40 focus:border-[#2E5F7F]`}
                    aria-label="Year"
                  >
                    <option value="all">All years</option>
                    {years.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            {filtered.length === 0 ? (
              <p className="py-10 text-center text-gray-500">
                Nothing to show here.
              </p>
            ) : (
              <div>
                {/* Column labels (larger screens). */}
                <div className="hidden md:grid grid-cols-[1fr_70px_130px] gap-4 px-1 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-gray-800 dark:text-gray-200">
                  <div>Training</div>
                  <div className="text-center">Hours</div>
                  <div>Certificate</div>
                </div>
                {byYear.map((g) => (
                  <div key={g.year} className="mt-6 first:mt-3">
                    {/* Year band: tinted, and pinned while scrolling through that year. */}
                    <div className="lg:sticky lg:top-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg bg-[#E8F0F5] dark:bg-[#1C3444] px-4 py-2.5">
                      <span className="text-xl font-bold text-[#2E5F7F] dark:text-white">{g.year}</span>
                      <span className="text-sm font-medium text-[#2E5F7F] dark:text-[#9CC7E0]">
                        {plural(g.certs.length, 'certificate')} · {fmtHours(g.hours)} hours
                      </span>
                      {/* Filing applies from 2027, once the year is over. */}
                      {Number(g.year) >= EOCTC_FIRST_YEAR && Number(g.year) < new Date().getFullYear() && (
                      <span className="ml-auto">
                        <FiledToggle
                          year={g.year}
                          certs={certsByYear.get(g.year) || g.certs}
                          saving={savingYear === g.year}
                          onSet={(v) => saveFiled(g.year, v)}
                        />
                      </span>
                      )}
                    </div>
                    <ul className="divide-y divide-gray-100 dark:divide-gray-800 border-t border-gray-100 dark:border-gray-800">
                      {g.certs.map((c) => (
                        <Row key={c.credential_id} cert={c} showName={multipleNames} />
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
        <MoreBelowCue show={moreResults} target={resultsRef} fade="from-white via-white/90 dark:from-gray-950 dark:via-gray-950/90" />
      </section>

    </div>
  );
}

function Row({ cert, showName }: { cert: CertCard; showName: boolean }) {
  const verifyUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/certificates/verify/${encodeURIComponent(cert.credential_id)}`
      : `/certificates/verify/${encodeURIComponent(cert.credential_id)}`;
  const participation = cert.course.cert_type === 'participation';
  const place = [townshipLabel(cert.attendee_township), cert.attendee_county && `${cert.attendee_county} County`]
    .filter(Boolean)
    .join(', ');

  return (
    <li className="py-3 px-1 md:grid md:grid-cols-[1fr_70px_130px] md:gap-4 md:items-center">
      <div className="min-w-0">
        <div className="font-semibold leading-snug">{cert.course.name}</div>
        <div className="text-sm text-gray-500">
          {formatCourseDates(cert.course.course_date, cert.course.course_end_date)}
          <span className="md:hidden"> · {participation ? 'Participation' : `${fmtHours(cert.course.hours)} hours`}</span>
          {showName && (
            <>
              {' · '}
              <span className="text-gray-700 dark:text-gray-300">
                {cert.attendee_first} {cert.attendee_last}
              </span>
            </>
          )}
          {showName && place && <span className="hidden xl:inline"> · {place}</span>}
        </div>
        {!!cert.missing_checkout?.length && (
          <div className="mt-1.5 text-sm rounded-md bg-amber-50 dark:bg-amber-900/20 text-amber-900 dark:text-amber-200 px-2.5 py-1.5">
            You checked in on{' '}
            {cert.missing_checkout.map((d) => formatCourseDates(d, null, 'short').replace(/, \d{4}$/, '')).join(' and ')} but
            didn&apos;t check out, so {cert.missing_checkout.length === 1 ? 'that day isn\u2019t' : 'those days aren\u2019t'} counted
            in your hours. To get this fixed, email{' '}
            <a
              href={`mailto:registration@ita-in.org?subject=${encodeURIComponent(`Missing check-out: ${cert.course.name}`)}`}
              className="underline font-semibold"
            >
              registration@ita-in.org
            </a>
            .
          </div>
        )}
      </div>

      <div className="hidden md:block text-center font-semibold tabular-nums">
        {participation ? <span className="text-gray-400 font-normal text-sm">—</span> : fmtHours(cert.course.hours)}
      </div>

      <div className="mt-2 md:mt-0 flex md:block items-center gap-4">
        {cert.payment_hold ? (
          <span
            className="inline-flex items-center gap-1 text-sm text-gray-500"
            title="Your payment for this training still needs to be completed. Once ITA records it, you can download the certificate here."
          >
            <Clock className="w-4 h-4" /> After payment
          </span>
        ) : (
          <CertificateDownloadButton
            data={{
              recipient: {
                first: cert.attendee_first,
                last: cert.attendee_last,
                township: cert.attendee_township,
                county: cert.attendee_county,
              },
              course: cert.course,
              credential_id: cert.credential_id,
              signatures: cert.signatures,
              org_name: cert.course.org_name,
              logo_url: cert.course.logo_url,
            }}
            verifyUrl={verifyUrl}
            onDownloaded={() =>
              fetch(`/api/certificates/${encodeURIComponent(cert.credential_id)}/touch`, { method: 'POST' }).catch(
                () => {}
              )
            }
            label="Download"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#2E5F7F] dark:text-[#9CC7E0] hover:underline disabled:opacity-60"
          />
        )}
      </div>
    </li>
  );
}

// "Filed my EOCTC form" for one year — the person's own checklist.
function FiledToggle({
  year,
  certs,
  saving,
  onSet,
}: {
  year: string;
  certs: CertCard[];
  saving: boolean;
  onSet: (filed: boolean) => void;
}) {
  if (saving) return <Loader2 className="w-4 h-4 animate-spin text-gray-400" />;
  const { filedAt } = filedInfo(certs);
  if (filedAt) {
    return (
      <span className="flex items-center gap-2 text-sm">
        <span className="inline-flex items-center gap-1 text-green-700 dark:text-green-400 font-semibold">
          <Check className="w-4 h-4" /> {year} form filed {shortDate(filedAt)}
        </span>
        <button type="button" onClick={() => onSet(false)} className="text-xs text-gray-500 hover:text-gray-800 dark:hover:text-gray-200 underline">
          Undo
        </button>
      </span>
    );
  }
  return (
    <span className="flex items-center gap-2 text-sm">
      <button
        type="button"
        onClick={() => onSet(true)}
        className="px-3 py-1 rounded-full border border-[#2E5F7F]/40 dark:border-[#9CC7E0]/40 bg-white dark:bg-gray-950 text-[#2E5F7F] dark:text-[#9CC7E0] hover:border-green-600 hover:text-green-700 dark:hover:text-green-400 font-medium whitespace-nowrap"
      >
        Mark {year} form filed
      </button>
    </span>
  );
}

// The SBOA Elected Official Certification of Training Courses form: hours
// per year of the term, filled in from ITA certificates, due March 1.
function EoctcPanel({
  deadline,
  dueFiled,
  hasDueYear,
  termYears,
  hoursFor,
  preOfficeHours,
  onOpen,
  filedControl,
}: {
  deadline: { trainingYear: number; due: Date; yearOver: boolean; first: boolean };
  dueFiled: string | null;
  hasDueYear: boolean;
  termYears: number[];
  hoursFor: (y: number) => number;
  preOfficeHours: number;
  onOpen: () => void;
  filedControl: React.ReactNode;
}) {
  const step = (n: number) => (
    <span className="shrink-0 w-5 h-5 rounded-full bg-[#2E5F7F] dark:bg-[#3A7699] text-white text-xs font-bold flex items-center justify-center">
      {n}
    </span>
  );
  return (
    <div className="rounded-xl bg-[#FBF8EF] dark:bg-gray-900 px-5 py-4">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h2 className="text-lg font-bold text-[#2E5F7F] dark:text-white">Your EOCTC form</h2>
        <span className="text-sm text-gray-600 dark:text-gray-400">SBOA&apos;s Elected Official Certification of Training Courses</span>
      </div>

      {/* Reminder for the next form due. */}
      <p className="mt-1.5 text-sm text-gray-600 dark:text-gray-400">
        {dueFiled ? (
          <span className="inline-flex items-center gap-1 text-base font-semibold text-green-700 dark:text-green-400">
            <Check className="w-4 h-4" /> Your {deadline.trainingYear} form is filed.
          </span>
        ) : (
          <span
            className={`inline-flex items-center gap-1.5 text-base font-semibold ${
              deadline.yearOver ? 'text-[#8B0000] dark:text-red-300' : 'text-[#2E5F7F] dark:text-[#9CC7E0]'
            }`}
          >
            <CalendarDays className="w-4 h-4" />
            {deadline.yearOver ? 'Upload your' : 'Your'} {deadline.trainingYear} form {deadline.yearOver ? 'by' : 'is due'}{' '}
            {longDate(deadline.due)}.
          </span>
        )}{' '}
        {dueFiled
          ? `Your ${deadline.trainingYear + 1} form is due March 1, ${deadline.due.getFullYear() + 1}.`
          : deadline.yearOver && !hasDueYear
            ? `No ITA training on file for ${deadline.trainingYear}.`
            : deadline.first
              ? `Starting with ${deadline.trainingYear}, every township trustee must file it each year.`
              : 'One form each year, due March 1.'}
      </p>

      {/* ITA hours per year of the term, on one line. */}
      <div className="mt-3 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm">
        <span className="text-xs font-semibold uppercase tracking-wide text-gray-600 dark:text-gray-400">
          ITA hours · Term {termYears[0]}–{termYears[3]}
        </span>
        {termYears.map((y, i) => {
          const due = !dueFiled && y === deadline.trainingYear;
          const future = y > deadline.trainingYear;
          return (
            <span key={y} className={future ? 'opacity-60' : ''} title={`${ORDINAL[i]} year of term`}>
              <span className={due ? 'font-semibold text-[#B07A1E]' : 'text-gray-600 dark:text-gray-400'}>{y}</span>
              <span className="mx-1.5 text-gray-400">–</span>
              <span className="text-lg font-bold tabular-nums text-[#2E5F7F] dark:text-white">{fmtHours(hoursFor(y))}</span>{' '}
              <span className="text-gray-500">hrs</span>
              {i === 0 && preOfficeHours > 0 && (
                <span className="text-xs text-gray-500"> (incl. {fmtHours(preOfficeHours)} New Trustee Training)</span>
              )}
            </span>
          );
        })}
      </div>

      {/* Two steps: get the form, then upload it. */}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="inline-flex items-center gap-2">
          {step(1)}
          <button
            type="button"
            onClick={onOpen}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2E5F7F] text-white font-semibold hover:bg-[#244B65] dark:bg-[#3A7699] dark:hover:bg-[#2E5F7F]"
          >
            <FileText className="w-4 h-4" />
            Preview &amp; download my form
          </button>
        </span>
        <span className="inline-flex items-center gap-2">
          {step(2)}
          <a
            href={SBOA_UPLOAD_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg border-2 border-[#2E5F7F] dark:border-[#9CC7E0] text-[#2E5F7F] dark:text-[#9CC7E0] font-semibold hover:bg-[#2E5F7F]/10"
          >
            Upload at the SBOA gateway <ExternalLink className="w-4 h-4" />
          </a>
        </span>
        {filedControl}
      </div>
      <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
        We fill in your details and ITA hours and attach your certificates as proof. Add other training, sign, upload
        by March 1{filedControl ? ', then mark it filed' : ''}.{' '}
        <a href={EOCTC_FORM_URL} target="_blank" rel="noopener noreferrer" className="underline text-[#2E5F7F] dark:text-[#9CC7E0]">
          Blank form
        </a>
      </p>
    </div>
  );
}

// True while a pane that scrolls on its own has more content below.
function useMoreBelow(ref: React.RefObject<HTMLElement>, deps: unknown[]) {
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 24);
    check();
    el.addEventListener('scroll', check, { passive: true });
    const ro = new ResizeObserver(check);
    ro.observe(el);
    Array.from(el.children).forEach((c) => ro.observe(c));
    window.addEventListener('resize', check);
    return () => {
      el.removeEventListener('scroll', check);
      ro.disconnect();
      window.removeEventListener('resize', check);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return more;
}

// "More below" button pinned to the bottom of a scrolling pane (wide screens).
// Must be the pane's last child; the pane has px-5 sm:px-8 py-6.
function MoreBelowCue({ show, target, fade }: { show: boolean; target: React.RefObject<HTMLElement>; fade: string }) {
  return (
    <div className={`hidden lg:block sticky bottom-0 h-0 !mt-0 transition-opacity ${show ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
      <div className={`absolute inset-x-0 bottom-0 -mx-5 sm:-mx-8 -mb-6 h-24 bg-gradient-to-t ${fade} to-transparent flex items-end justify-center pb-4 pointer-events-none`}>
        <button
          type="button"
          tabIndex={show ? 0 : -1}
          onClick={() => target.current?.scrollBy({ top: target.current.clientHeight * 0.7, behavior: 'smooth' })}
          className="pointer-events-auto inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-white dark:bg-gray-800 shadow-md ring-1 ring-black/5 text-sm font-semibold text-[#2E5F7F] dark:text-[#9CC7E0] hover:bg-[#E8F0F5] dark:hover:bg-gray-700"
        >
          More below <ChevronDown className="w-4 h-4 animate-bounce" />
        </button>
      </div>
    </div>
  );
}
