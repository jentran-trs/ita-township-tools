"use client";

import { useEffect, useMemo, useRef, useState } from 'react';
import { Award, Check, Clock, ExternalLink, Loader2, Mail, Search, User, X } from 'lucide-react';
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

type AvailableCourse = {
  id: string;
  course_id: string;
  name: string;
  course_date: string;
};

type Show = 'all' | 'todo' | 'done';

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
  const [show, setShow] = useState<Show>('all');
  const [year, setYear] = useState('all');
  const [query, setQuery] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  // The lookup the results came from; sent again to save a tick.
  const [searchedBody, setSearchedBody] = useState<Record<string, string> | null>(null);
  const resultsRef = useRef<HTMLElement>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(EMAIL_KEY);
      if (saved) setEmail(saved);
    } catch {}
  }, []);

  const years = useMemo(() => Array.from(new Set(results.map(yearOf))).sort((a, b) => b.localeCompare(a)), [results]);

  const totals = useMemo(() => {
    const done = results.filter((c) => c.sboa_uploaded_at);
    return {
      count: results.length,
      hours: results.reduce((s, c) => s + certHours(c), 0),
      done: done.length,
      todo: results.length - done.length,
    };
  }, [results]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return results.filter((c) => {
      if (show === 'done' && !c.sboa_uploaded_at) return false;
      if (show === 'todo' && c.sboa_uploaded_at) return false;
      if (year !== 'all' && yearOf(c) !== year) return false;
      if (q && !`${c.course.name} ${c.attendee_first} ${c.attendee_last} ${c.credential_id}`.toLowerCase().includes(q))
        return false;
      return true;
    });
  }, [results, show, year, query]);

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

  const multipleNames = useMemo(
    () => new Set(results.map((r) => `${r.attendee_first}|${r.attendee_last}`.toLowerCase().trim())).size > 1,
    [results]
  );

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
      setSearchedLabel(mode === 'email' ? email.trim() : `${first.trim()} ${last.trim()}`);
      setSearchedBody(body);
      setSubmitted(true);
      setShow('all');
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

  const saveUploaded = async (cert: CertCard, uploaded: boolean) => {
    if (!searchedBody) return;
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
      setResults((rs) =>
        rs.map((r) => (r.credential_id === cert.credential_id ? { ...r, sboa_uploaded_at: json.sboa_uploaded_at } : r))
      );
    } catch (e: any) {
      setError(`Couldn't save that. ${e.message || ''}`.trim());
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="lg:grid lg:grid-cols-[500px_1fr] lg:h-full lg:min-h-0">
      {/* Left: look up + how it works. */}
      <aside className="bg-[#FBF8EF] dark:bg-gray-900 lg:overflow-y-auto lg:min-h-0 px-5 sm:px-8 py-6 space-y-6 border-b lg:border-b-0 lg:border-r border-gray-100 dark:border-gray-800">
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
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Your email"
              autoComplete="email"
              aria-label="Your email"
              className="w-full px-3.5 py-3 text-base bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2E5F7F]/40 dark:focus:ring-[#9CC7E0]/50"
            />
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
            {/* Plain-language summary. */}
            <div className="mb-5">
              <div className="text-sm text-gray-500 mb-1">{searchedLabel}</div>
              <div className="text-2xl sm:text-3xl font-bold text-[#2E5F7F] dark:text-gray-100">
                {plural(totals.count, 'certificate')} · {fmtHours(totals.hours)} training hours
              </div>
              <div className="mt-1 text-base text-gray-600 dark:text-gray-400">
                <span className="text-green-700 dark:text-green-400 font-semibold">{totals.done} uploaded to SBOA</span>
                {' · '}
                <span className={totals.todo ? 'text-[#8B0000] dark:text-red-300 font-semibold' : ''}>
                  {totals.todo} still to upload
                </span>
              </div>
            </div>

            {/* Show: All / Still to upload / Uploaded, plus year. */}
            <div className="flex flex-wrap items-center gap-2 mb-3">
              {(
                [
                  ['all', `All (${totals.count})`],
                  ['todo', `Still to upload (${totals.todo})`],
                  ['done', `Uploaded (${totals.done})`],
                ] as [Show, string][]
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setShow(k)}
                  aria-pressed={show === k}
                  className={`px-4 py-2 text-sm rounded-lg border-2 transition-colors ${
                    show === k
                      ? 'border-[#2E5F7F] bg-[#2E5F7F] text-white font-semibold dark:border-[#9CC7E0] dark:bg-[#9CC7E0] dark:text-gray-950'
                      : 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 text-gray-700 dark:text-gray-300 hover:border-[#2E5F7F]'
                  }`}
                >
                  {label}
                </button>
              ))}
              <div className="ml-auto flex items-center gap-3">
                {years.length > 1 && (
                  <select
                    value={year}
                    onChange={(e) => setYear(e.target.value)}
                    className="text-sm bg-transparent border-0 text-gray-700 dark:text-gray-300 focus:ring-0 cursor-pointer"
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
                {results.length > 12 && (
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search"
                    className="text-sm w-36 px-2 py-1 bg-transparent border-b border-gray-300 focus:outline-none focus:border-[#2E5F7F]"
                  />
                )}
              </div>
            </div>

            {filtered.length === 0 ? (
              <p className="py-10 text-center text-gray-500">
                {show === 'todo' ? 'Nothing left to upload. Nice work!' : 'Nothing to show here.'}
              </p>
            ) : (
              <div>
                {/* Column labels (larger screens). */}
                <div className="hidden md:grid grid-cols-[1fr_70px_130px_290px] gap-4 px-1 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-gray-800 dark:text-gray-200">
                  <div>Training</div>
                  <div className="text-center">Hours</div>
                  <div>Certificate</div>
                  <div>Uploaded to SBOA?</div>
                </div>
                {byYear.map((g) => (
                  <div key={g.year} className="mt-6 first:mt-3">
                    {/* Year band: tinted, and pinned while scrolling through that year. */}
                    <div className="lg:sticky lg:top-0 z-10 flex items-baseline justify-between gap-3 rounded-lg bg-[#E8F0F5] dark:bg-[#1C3444] px-4 py-2.5">
                      <span className="text-xl font-bold text-[#2E5F7F] dark:text-white">{g.year}</span>
                      <span className="text-sm font-medium text-[#2E5F7F] dark:text-[#9CC7E0]">
                        {plural(g.certs.length, 'certificate')} · {fmtHours(g.hours)} hours ·{' '}
                        {g.certs.filter((c) => c.sboa_uploaded_at).length} uploaded
                      </span>
                    </div>
                    <ul className="divide-y divide-gray-100 dark:divide-gray-800 border-t border-gray-100 dark:border-gray-800">
                      {g.certs.map((c) => (
                        <Row
                          key={c.credential_id}
                          cert={c}
                          showName={multipleNames}
                          saving={savingId === c.credential_id}
                          onSet={(v) => saveUploaded(c, v)}
                        />
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </section>

    </div>
  );
}

function Row({
  cert,
  showName,
  saving,
  onSet,
}: {
  cert: CertCard;
  showName: boolean;
  saving: boolean;
  onSet: (uploaded: boolean) => void;
}) {
  const verifyUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/certificates/verify/${encodeURIComponent(cert.credential_id)}`
      : `/certificates/verify/${encodeURIComponent(cert.credential_id)}`;
  const participation = cert.course.cert_type === 'participation';
  const place = [townshipLabel(cert.attendee_township), cert.attendee_county && `${cert.attendee_county} County`]
    .filter(Boolean)
    .join(', ');

  return (
    <li className="py-3 px-1 md:grid md:grid-cols-[1fr_70px_130px_290px] md:gap-4 md:items-center">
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
        <div className="md:hidden ml-auto">
          <SboaCell cert={cert} saving={saving} onSet={onSet} />
        </div>
      </div>

      <div className="hidden md:block">
        <SboaCell cert={cert} saving={saving} onSet={onSet} />
      </div>
    </li>
  );
}

function SboaCell({ cert, saving, onSet }: { cert: CertCard; saving: boolean; onSet: (v: boolean) => void }) {
  if (saving) return <Loader2 className="w-4 h-4 animate-spin text-gray-400" />;
  if (cert.sboa_uploaded_at) {
    return (
      <div className="flex items-center gap-2 text-sm">
        <span className="inline-flex items-center gap-1 text-green-700 dark:text-green-400 font-semibold">
          <Check className="w-4 h-4" /> Yes, {shortDate(cert.sboa_uploaded_at)}
        </span>
        <button type="button" onClick={() => onSet(false)} className="text-xs text-gray-400 hover:text-gray-700 underline">
          Undo
        </button>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 text-sm">
      {!cert.payment_hold && (
        <a
          href={SBOA_UPLOAD_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#2E5F7F] text-white font-medium hover:bg-[#244B65] dark:bg-[#3A7699] dark:hover:bg-[#2E5F7F] whitespace-nowrap"
          title="Open the SBOA upload tool in a new tab"
        >
          Upload to SBOA <ExternalLink className="w-3.5 h-3.5" />
        </a>
      )}
      <button
        type="button"
        onClick={() => onSet(true)}
        className="px-3 py-1.5 rounded-full border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:border-green-600 hover:text-green-700 dark:hover:text-green-400 font-medium whitespace-nowrap"
      >
        Mark uploaded
      </button>
    </div>
  );
}
