"use client";

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Clock,
  ExternalLink,
  Filter,
  GraduationCap,
  Loader2,
  Mail,
  Search,
  User,
  Users,
  X,
} from 'lucide-react';
import { CertificateDownloadButton } from '@/components/certificates/CertificateDownloadButton';
import { townshipLabel } from '@/lib/certificates/township';
import { formatCourseDates } from '@/lib/certificates/date-range';
import { SBOA_UPLOAD_URL } from '@/lib/certificates/sboa';

type Sig = {
  signer_name: string;
  signer_title: string;
  signature_image_url: string;
  signer_organization?: string | null;
};

type CertCard = {
  credential_id: string;
  payment_hold?: boolean;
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

const METHOD_LABEL: Record<CertCard['course']['method'], string> = {
  in_person: 'In-Person',
  online: 'Online',
  hybrid: 'Hybrid',
};

type AvailableCourse = {
  id: string;
  course_id: string;
  name: string;
  course_date: string;
};

type SboaFilter = 'all' | 'todo' | 'done';

const EMAIL_KEY = 'ita_cert_lookup_email';

// Training hours a certificate counts for (participation certificates have none).
function certHours(c: CertCard) {
  return c.course.cert_type === 'participation' ? 0 : Number(c.course.hours) || 0;
}
function yearOf(c: CertCard) {
  return /^(\d{4})/.exec(c.course.course_date)?.[1] || 'Other';
}
function fmtHours(h: number) {
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
}

export function CertificateLookupClient({
  availableCourses = [],
  heading,
  intro,
}: {
  availableCourses?: AvailableCourse[];
  // Server-rendered title, shown above the lookup form.
  heading?: React.ReactNode;
  // Server-rendered heading, contact line and SBOA box for the left column.
  intro?: React.ReactNode;
}) {
  const [mode, setMode] = useState<'email' | 'name'>('email');
  const [email, setEmail] = useState('');
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [preCourseFilter, setPreCourseFilter] = useState<string>('all');
  const [preYearFilter, setPreYearFilter] = useState<string>('all');
  const [submitted, setSubmitted] = useState(false);
  const [searchedLabel, setSearchedLabel] = useState('');
  // The lookup the results came from; sent again to save "Uploaded to SBOA".
  const [searchedBody, setSearchedBody] = useState<Record<string, string> | null>(null);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<CertCard[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [courseFilter, setCourseFilter] = useState<string>('all');
  const [yearFilter, setYearFilter] = useState<string>('all');
  const [sboaFilter, setSboaFilter] = useState<SboaFilter>('all');
  const [savingId, setSavingId] = useState<string | null>(null);
  const resultsRef = useRef<HTMLElement>(null);

  // Remember the email on this device so coming back to tick uploads is quick.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(EMAIL_KEY);
      if (saved) setEmail(saved);
    } catch {}
  }, []);

  const availableYears = useMemo(() => {
    const set = new Set<string>();
    for (const c of availableCourses) {
      const m = /^(\d{4})/.exec(c.course_date);
      if (m) set.add(m[1]);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [availableCourses]);

  const visibleCourses = useMemo(() => {
    if (preYearFilter === 'all') return availableCourses;
    return availableCourses.filter((c) => c.course_date.startsWith(preYearFilter));
  }, [availableCourses, preYearFilter]);

  const courseOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of results) if (!map.has(c.course.course_id)) map.set(c.course.course_id, c.course.name);
    return Array.from(map.entries())
      .map(([course_id, name]) => ({ course_id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [results]);

  const yearOptions = useMemo(
    () => Array.from(new Set(results.map(yearOf))).sort((a, b) => b.localeCompare(a)),
    [results]
  );

  // Totals across everything found (not just the filtered view).
  const totals = useMemo(() => {
    let hours = 0;
    let doneHours = 0;
    let done = 0;
    for (const c of results) {
      hours += certHours(c);
      if (c.sboa_uploaded_at) {
        done += 1;
        doneHours += certHours(c);
      }
    }
    return { count: results.length, hours, done, doneHours, todo: results.length - done, todoHours: hours - doneHours };
  }, [results]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return results.filter((c) => {
      if (courseFilter !== 'all' && c.course.course_id !== courseFilter) return false;
      if (yearFilter !== 'all' && yearOf(c) !== yearFilter) return false;
      if (sboaFilter === 'done' && !c.sboa_uploaded_at) return false;
      if (sboaFilter === 'todo' && c.sboa_uploaded_at) return false;
      if (!q) return true;
      return [
        c.course.name,
        c.course.course_id,
        c.credential_id,
        `${c.attendee_first} ${c.attendee_last}`,
        c.course.course_date,
        c.attendee_township || '',
        c.attendee_county || '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [results, filter, courseFilter, yearFilter, sboaFilter]);

  // Grouped by year (newest first) with hours per year; newest course first within.
  const groupedByYear = useMemo(() => {
    const map = new Map<string, CertCard[]>();
    for (const c of filtered) {
      const y = yearOf(c);
      map.set(y, [...(map.get(y) || []), c]);
    }
    return Array.from(map.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([year, certs]) => {
        certs.sort(
          (a, b) =>
            (b.course.course_date || '').localeCompare(a.course.course_date || '') ||
            `${a.attendee_last} ${a.attendee_first}`.localeCompare(`${b.attendee_last} ${b.attendee_first}`)
        );
        return {
          year,
          certs,
          hours: certs.reduce((s, c) => s + certHours(c), 0),
          done: certs.filter((c) => c.sboa_uploaded_at).length,
        };
      });
  }, [filtered]);

  const multipleNames = useMemo(
    () =>
      new Set(results.map((r) => `${r.attendee_first.trim().toLowerCase()}|${r.attendee_last.trim().toLowerCase()}`))
        .size > 1,
    [results]
  );

  const filtersActive =
    courseFilter !== 'all' || yearFilter !== 'all' || sboaFilter !== 'all' || filter.trim() !== '';

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const emailV = email.trim();
    const firstV = first.trim();
    const lastV = last.trim();
    let body: Record<string, string>;
    let label: string;
    if (mode === 'email') {
      if (!emailV) return;
      body = { email: emailV };
      label = emailV;
    } else {
      if (!firstV || !lastV) return;
      body = { first: firstV, last: lastV };
      label = `${firstV} ${lastV}`;
    }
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
      setSearchedLabel(label);
      setSearchedBody(body);
      setSubmitted(true);
      setCourseFilter(preCourseFilter);
      setYearFilter(preYearFilter);
      setSboaFilter('all');
      setFilter('');
      // Phones: results sit under the instructions, so bring them into view.
      if (window.innerWidth < 1024) {
        setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
      }
      if (mode === 'email' && (json.certificates || []).length) {
        try {
          localStorage.setItem(EMAIL_KEY, emailV);
        } catch {}
      }
    } catch (e: any) {
      setError(e.message || 'Lookup failed');
    } finally {
      setLoading(false);
    }
  };

  const setUploaded = async (cert: CertCard, uploaded: boolean) => {
    if (!searchedBody) return;
    const before = cert.sboa_uploaded_at || null;
    const optimistic = uploaded ? new Date().toISOString() : null;
    const patch = (v: string | null) =>
      setResults((rs) => rs.map((r) => (r.credential_id === cert.credential_id ? { ...r, sboa_uploaded_at: v } : r)));
    patch(optimistic);
    setSavingId(cert.credential_id);
    setError(null);
    try {
      const res = await fetch(`/api/certificates/${encodeURIComponent(cert.credential_id)}/sboa`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...searchedBody, uploaded }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save');
      patch(json.sboa_uploaded_at ?? optimistic);
    } catch (e: any) {
      patch(before);
      setError(`Couldn't save that. ${e.message || ''}`.trim());
    } finally {
      setSavingId(null);
    }
  };

  const inputCls =
    'w-full px-3 py-2 text-sm bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400';
  const smallSelect =
    'px-2.5 py-1.5 text-sm bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-400';

  return (
    <div className="lg:grid lg:grid-cols-[minmax(340px,400px)_1fr] lg:h-full lg:min-h-0">
      {/* Left: instructions + lookup. */}
      <aside className="lg:overflow-y-auto lg:min-h-0 border-b lg:border-b-0 lg:border-r border-gray-200 dark:border-gray-800 px-4 sm:px-6 py-5 space-y-4">
        {heading}

        <form
          onSubmit={onSubmit}
          className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 shadow-sm space-y-3"
        >
          <div className="grid grid-cols-2 rounded-lg border border-gray-300 dark:border-gray-700 p-0.5 bg-gray-100 dark:bg-gray-800">
            {(['email', 'name'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`inline-flex items-center justify-center gap-1.5 px-2 py-1.5 text-sm font-medium rounded-md ${
                  mode === m
                    ? 'bg-white dark:bg-gray-900 shadow-sm text-gray-900 dark:text-gray-100'
                    : 'text-gray-500 dark:text-gray-400'
                }`}
              >
                {m === 'email' ? <Mail className="w-4 h-4" /> : <User className="w-4 h-4" />}
                {m === 'email' ? 'By email' : 'By name'}
              </button>
            ))}
          </div>

          {mode === 'email' ? (
            <div>
              <label htmlFor="lookup-email" className="block text-sm font-medium mb-1">
                Your email
              </label>
              <input
                id="lookup-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                className={inputCls}
              />
            </div>
          ) : (
            <div>
              <label className="block text-sm font-medium mb-1">Your name</label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={first}
                  onChange={(e) => setFirst(e.target.value)}
                  placeholder="First name"
                  autoComplete="given-name"
                  className={inputCls}
                />
                <input
                  type="text"
                  value={last}
                  onChange={(e) => setLast(e.target.value)}
                  placeholder="Last name"
                  autoComplete="family-name"
                  className={inputCls}
                />
              </div>
              <p className="mt-1 text-xs text-gray-500">Exactly as you registered for the training.</p>
            </div>
          )}

          {availableCourses.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
                Training <span className="text-gray-400">(optional)</span>
              </label>
              <div className="flex gap-2">
                {availableYears.length > 1 && (
                  <select
                    value={preYearFilter}
                    onChange={(e) => {
                      setPreYearFilter(e.target.value);
                      if (preCourseFilter !== 'all' && e.target.value !== 'all') {
                        const stillVisible = availableCourses.some(
                          (c) => c.course_id === preCourseFilter && c.course_date.startsWith(e.target.value)
                        );
                        if (!stillVisible) setPreCourseFilter('all');
                      }
                    }}
                    className={`${smallSelect} w-24`}
                    aria-label="Filter by year"
                  >
                    <option value="all">All years</option>
                    {availableYears.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  value={preCourseFilter}
                  onChange={(e) => setPreCourseFilter(e.target.value)}
                  className={`${smallSelect} flex-1 min-w-0`}
                  aria-label="Filter by course"
                >
                  <option value="all">All trainings</option>
                  {visibleCourses.map((c) => (
                    <option key={c.course_id} value={c.course_id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold bg-amber-500 text-white rounded-lg hover:bg-amber-600 disabled:opacity-60"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Find my certificates
          </button>
        </form>

        {intro}
      </aside>

      {/* Right: results, scrolls on its own on larger screens. */}
      <section ref={resultsRef} className="lg:overflow-y-auto lg:min-h-0 bg-gray-50 dark:bg-gray-950">
        {error && (
          <div className="mx-4 sm:mx-6 mt-4 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-800 dark:text-red-300 text-sm rounded-lg px-4 py-2.5">
            {error}
          </div>
        )}

        {!submitted || loading ? (
          <StartState loading={loading} />
        ) : results.length === 0 ? (
          <div className="p-4 sm:p-6">
            <EmptyState label={searchedLabel} />
          </div>
        ) : (
          <>
            {/* Summary + filters stay at the top while the list scrolls. */}
            <div className="lg:sticky lg:top-0 z-10 bg-gray-50/95 dark:bg-gray-950/95 backdrop-blur border-b border-gray-200 dark:border-gray-800 px-4 sm:px-6 py-3 space-y-2.5">
              <div className="flex items-baseline justify-between gap-3 flex-wrap">
                <div className="text-sm text-gray-600 dark:text-gray-400">
                  Certificates for <strong className="text-gray-900 dark:text-gray-100">{searchedLabel}</strong>
                </div>
                {multipleNames && (
                  <div className="text-xs text-blue-800 dark:text-blue-300 inline-flex items-center gap-1">
                    <Users className="w-3.5 h-3.5" /> Shared email: each card shows whose certificate it is.
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <Tile label="Certificates" value={String(totals.count)} />
                <Tile label="Training hours" value={fmtHours(totals.hours)} />
                <Tile
                  label="Uploaded to SBOA"
                  value={`${totals.done}`}
                  sub={`${fmtHours(totals.doneHours)} hrs`}
                  tone="green"
                  active={sboaFilter === 'done'}
                  onClick={() => setSboaFilter(sboaFilter === 'done' ? 'all' : 'done')}
                />
                <Tile
                  label="Not uploaded yet"
                  value={`${totals.todo}`}
                  sub={`${fmtHours(totals.todoHours)} hrs`}
                  tone="amber"
                  active={sboaFilter === 'todo'}
                  onClick={() => setSboaFilter(sboaFilter === 'todo' ? 'all' : 'todo')}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Filter className="w-4 h-4 text-gray-400" />
                {yearOptions.length > 1 && (
                  <select value={yearFilter} onChange={(e) => setYearFilter(e.target.value)} className={smallSelect} aria-label="Year">
                    <option value="all">All years</option>
                    {yearOptions.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                )}
                {courseOptions.length > 1 && (
                  <select
                    value={courseFilter}
                    onChange={(e) => setCourseFilter(e.target.value)}
                    className={`${smallSelect} max-w-[16rem]`}
                    aria-label="Training"
                  >
                    <option value="all">All trainings</option>
                    {courseOptions.map((c) => (
                      <option key={c.course_id} value={c.course_id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  value={sboaFilter}
                  onChange={(e) => setSboaFilter(e.target.value as SboaFilter)}
                  className={smallSelect}
                  aria-label="SBOA upload"
                >
                  <option value="all">Uploaded or not</option>
                  <option value="todo">Not uploaded yet</option>
                  <option value="done">Uploaded to SBOA</option>
                </select>
                <div className="relative flex-1 min-w-[160px]">
                  <input
                    type="search"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder="Search…"
                    className={`${smallSelect} w-full pr-8`}
                  />
                  {filter && (
                    <button
                      type="button"
                      onClick={() => setFilter('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
                      aria-label="Clear search"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
                {filtersActive && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilter('');
                      setCourseFilter('all');
                      setYearFilter('all');
                      setSboaFilter('all');
                    }}
                    className="text-xs text-amber-700 dark:text-amber-400 hover:underline"
                  >
                    Clear filters
                  </button>
                )}
              </div>
            </div>

            <div className="px-4 sm:px-6 py-4 space-y-5">
              {groupedByYear.length === 0 ? (
                <div className="bg-white dark:bg-gray-900 border-2 border-dashed border-gray-200 dark:border-gray-800 rounded-xl p-6 text-center text-sm text-gray-500">
                  No certificates match these filters.
                </div>
              ) : (
                groupedByYear.map((g) => (
                  <section key={g.year}>
                    <div className="flex items-baseline gap-3 mb-2">
                      <h2 className="text-lg font-bold">{g.year}</h2>
                      <span className="text-xs text-gray-500">
                        {g.certs.length} certificate{g.certs.length === 1 ? '' : 's'} · {fmtHours(g.hours)} hrs ·{' '}
                        {g.done} of {g.certs.length} uploaded to SBOA
                      </span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                      {g.certs.map((c) => (
                        <CertificateCard
                          key={c.credential_id}
                          cert={c}
                          showName={multipleNames}
                          saving={savingId === c.credential_id}
                          onUploaded={(v) => setUploaded(c, v)}
                        />
                      ))}
                    </div>
                  </section>
                ))
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function Tile({
  label,
  value,
  sub,
  tone,
  active,
  onClick,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: 'green' | 'amber';
  active?: boolean;
  onClick?: () => void;
}) {
  const toneCls =
    tone === 'green'
      ? 'text-green-700 dark:text-green-400'
      : tone === 'amber'
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-gray-900 dark:text-gray-100';
  const Cmp: any = onClick ? 'button' : 'div';
  return (
    <Cmp
      {...(onClick ? { type: 'button', onClick, title: active ? 'Show all' : `Show only: ${label}` } : {})}
      className={`text-left bg-white dark:bg-gray-900 border rounded-lg px-3 py-1.5 ${
        active ? 'border-amber-400 ring-2 ring-amber-300' : 'border-gray-200 dark:border-gray-800'
      } ${onClick ? 'hover:border-gray-400' : ''}`}
    >
      <div className="text-[11px] uppercase tracking-wide text-gray-500">{label}</div>
      <div className={`text-lg font-bold leading-tight ${toneCls}`}>
        {value}
        {sub && <span className="ml-1.5 text-xs font-medium text-gray-500">{sub}</span>}
      </div>
    </Cmp>
  );
}

function StartState({ loading }: { loading: boolean }) {
  return (
    <div className="h-full min-h-[240px] flex items-center justify-center p-6">
      {loading ? (
        <Loader2 className="w-8 h-8 animate-spin text-amber-500" />
      ) : (
        <div className="max-w-md text-center text-sm text-gray-600 dark:text-gray-400">
          <Award className="w-10 h-10 mx-auto text-gray-300 dark:text-gray-700 mb-3" />
          <div className="font-semibold text-gray-900 dark:text-gray-100 mb-1">Your certificates will show here</div>
          Look up your email to see every ITA certificate and your total training hours. After you upload a certificate to
          the SBOA gateway, tick <strong>Uploaded to SBOA</strong> on it, and it will be remembered the next time you look
          up — no account needed.
        </div>
      )}
    </div>
  );
}

function EmptyState({ label }: { label: string }) {
  return (
    <div className="bg-white dark:bg-gray-900 border-2 border-dashed border-gray-200 dark:border-gray-800 rounded-xl p-8 text-center">
      <Award className="w-10 h-10 mx-auto text-gray-300 dark:text-gray-700 mb-3" />
      <div className="font-semibold mb-1">No certificates found</div>
      <p className="text-sm text-gray-600 dark:text-gray-400 max-w-md mx-auto">
        We couldn&apos;t find any active certificates for {label ? <strong>{label}</strong> : 'that search'}. If you believe
        this is an error, please email{' '}
        <a href="mailto:registration@ita-in.org" className="font-medium text-amber-700 dark:text-amber-400 underline">
          registration@ita-in.org
        </a>{' '}
        so we can check your registration.
      </p>
    </div>
  );
}

function CertificateCard({
  cert,
  showName,
  saving,
  onUploaded,
}: {
  cert: CertCard;
  showName: boolean;
  saving: boolean;
  onUploaded: (uploaded: boolean) => void;
}) {
  const fullName = `${cert.attendee_first} ${cert.attendee_last}`.trim();
  const verifyUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/certificates/verify/${encodeURIComponent(cert.credential_id)}`
      : `/certificates/verify/${encodeURIComponent(cert.credential_id)}`;
  const onDownloaded = () => {
    fetch(`/api/certificates/${encodeURIComponent(cert.credential_id)}/touch`, { method: 'POST' }).catch(() => {});
  };
  const uploaded = !!cert.sboa_uploaded_at;
  const place = [townshipLabel(cert.attendee_township), cert.attendee_county && `${cert.attendee_county} County`]
    .filter(Boolean)
    .join(', ');
  const participation = cert.course.cert_type === 'participation';

  return (
    <article
      className={`bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 border-l-4 ${
        uploaded ? 'border-l-green-500' : 'border-l-amber-400'
      } rounded-lg px-3 py-2.5 shadow-sm flex flex-col gap-1.5`}
    >
      <div className="min-w-0">
        <h3 className="text-[15px] font-bold leading-snug line-clamp-2" title={cert.course.name}>
          {cert.course.name}
        </h3>
        <div className="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5">
          {formatCourseDates(cert.course.course_date, cert.course.course_end_date)}
          {' · '}
          {participation ? (
            'Participation'
          ) : (
            <strong className="text-gray-900 dark:text-gray-100">{fmtHours(cert.course.hours)} hrs</strong>
          )}
          {' · '}
          {METHOD_LABEL[cert.course.method]}
        </div>
        {(showName || place) && (
          <div className="text-xs text-gray-500 mt-0.5 truncate">
            {showName && <span className="font-semibold text-gray-800 dark:text-gray-200">{fullName}</span>}
            {showName && place && ' · '}
            {place}
          </div>
        )}
        <div className="text-[11px] text-gray-400 font-mono mt-0.5">ID {cert.credential_id}</div>
      </div>

      <div className="flex items-center gap-2 flex-wrap mt-auto pt-1.5 border-t border-gray-100 dark:border-gray-800">
        {cert.payment_hold ? (
          <span className="text-xs text-amber-800 dark:text-amber-300 inline-flex items-center gap-1" title="Your payment for this training still needs to be completed before you can download it. Once ITA records your payment, a Download button will appear here.">
            <Clock className="w-3.5 h-3.5" /> Download after payment is recorded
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
            onDownloaded={onDownloaded}
            label="PDF"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold bg-amber-500 text-white rounded-md hover:bg-amber-600 disabled:opacity-60"
          />
        )}

        {!uploaded && !cert.payment_hold && (
            <a
              href={SBOA_UPLOAD_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-0.5"
              title="Open the SBOA upload tool"
            >
              Upload <ExternalLink className="w-3 h-3" />
            </a>
          )}
          <label
            className={`ml-auto inline-flex items-center gap-1.5 text-xs font-medium rounded-md px-2 py-1 cursor-pointer select-none ${
              uploaded
                ? 'bg-green-50 dark:bg-green-900/30 text-green-800 dark:text-green-300'
                : 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300'
            }`}
            title={uploaded ? 'Untick if you haven’t uploaded it yet' : 'Tick once you’ve uploaded this certificate to the SBOA gateway'}
          >
            {saving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <input
                type="checkbox"
                checked={uploaded}
                onChange={(e) => onUploaded(e.target.checked)}
                className="w-3.5 h-3.5 accent-green-600"
              />
            )}
            {uploaded ? (
              <span className="inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Uploaded{' '}
                {new Date(cert.sboa_uploaded_at!).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
              </span>
            ) : (
              'Uploaded to SBOA'
            )}
          </label>
      </div>
    </article>
  );
}
