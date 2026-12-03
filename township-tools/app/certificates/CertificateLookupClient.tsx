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
  // This browser confirmed the certificate's email with a code.
  can_track?: boolean;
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
  // Certificate waiting on an email code before its tick can be saved.
  const [verifyFor, setVerifyFor] = useState<CertCard | null>(null);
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
    const body =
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
    if (!cert.can_track) {
      setVerifyFor(cert);
      return;
    }
    setSavingId(cert.credential_id);
    setError(null);
    try {
      const res = await fetch(`/api/certificates/${encodeURIComponent(cert.credential_id)}/sboa`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploaded }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 401) {
        markVerified(cert.attendee_email, false);
        setVerifyFor(cert);
        return;
      }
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

  const markVerified = (addr: string, value: boolean) => {
    const a = (addr || '').trim().toLowerCase();
    setResults((rs) => rs.map((r) => ((r.attendee_email || '').trim().toLowerCase() === a ? { ...r, can_track: value } : r)));
  };

  return (
    <div className="lg:grid lg:grid-cols-[minmax(320px,380px)_1fr] lg:h-full lg:min-h-0">
      {/* Left: look up + how it works. */}
      <aside className="lg:overflow-y-auto lg:min-h-0 px-5 sm:px-8 py-6 space-y-6 border-b lg:border-b-0 lg:border-r border-gray-100 dark:border-gray-800">
        {heading}

        <form onSubmit={onSubmit} className="space-y-3">
          <div className="flex gap-4 text-sm">
            {(['email', 'name'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`inline-flex items-center gap-1.5 pb-1 border-b-2 ${
                  mode === m
                    ? 'border-amber-500 text-gray-900 dark:text-gray-100 font-semibold'
                    : 'border-transparent text-gray-500 hover:text-gray-800'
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
              className="w-full px-3.5 py-3 text-base bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
            />
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={first}
                onChange={(e) => setFirst(e.target.value)}
                placeholder="First name"
                autoComplete="given-name"
                className="w-full px-3.5 py-3 text-base bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
              <input
                type="text"
                value={last}
                onChange={(e) => setLast(e.target.value)}
                placeholder="Last name"
                autoComplete="family-name"
                className="w-full px-3.5 py-3 text-base bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>
          )}
          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-base font-semibold bg-amber-500 text-white rounded-lg hover:bg-amber-600 disabled:opacity-60"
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
              <Loader2 className="w-8 h-8 animate-spin text-amber-500" />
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
              <a href="mailto:registration@ita-in.org" className="text-amber-700 underline">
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
              <div className="text-2xl sm:text-3xl font-bold">
                {plural(totals.count, 'certificate')} · {fmtHours(totals.hours)} training hours
              </div>
              <div className="mt-1 text-base text-gray-600 dark:text-gray-400">
                <span className="text-green-700 dark:text-green-400 font-semibold">{totals.done} uploaded to SBOA</span>
                {' · '}
                <span className={totals.todo ? 'text-amber-700 dark:text-amber-400 font-semibold' : ''}>
                  {totals.todo} still to upload
                </span>
              </div>
            </div>

            {/* Show: All / Still to upload / Uploaded, plus year. */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mb-2 border-b border-gray-200 dark:border-gray-800">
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
                  className={`pb-2 -mb-px text-sm border-b-2 ${
                    show === k
                      ? 'border-amber-500 font-semibold text-gray-900 dark:text-gray-100'
                      : 'border-transparent text-gray-500 hover:text-gray-800'
                  }`}
                >
                  {label}
                </button>
              ))}
              <div className="ml-auto flex items-center gap-3 pb-2">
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
                    className="text-sm w-36 px-2 py-1 bg-transparent border-b border-gray-300 focus:outline-none focus:border-amber-500"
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
                <div className="hidden md:grid grid-cols-[1fr_70px_130px_210px] gap-4 px-1 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-gray-800 dark:text-gray-200">
                  <div>Training</div>
                  <div className="text-right">Hours</div>
                  <div>Certificate</div>
                  <div>Uploaded to SBOA?</div>
                </div>
                {byYear.map((g) => (
                  <div key={g.year} className="mt-3">
                    <div className="flex items-baseline gap-3 px-1 py-1.5">
                      <span className="text-lg font-bold">{g.year}</span>
                      <span className="text-sm text-gray-500">
                        {plural(g.certs.length, 'certificate')} · {fmtHours(g.hours)} hours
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

      {verifyFor && (
        <VerifyDialog
          cert={verifyFor}
          onClose={() => setVerifyFor(null)}
          onVerified={() => {
            const cert = verifyFor;
            markVerified(cert.attendee_email, true);
            setVerifyFor(null);
            // Save the tick they were trying to make.
            saveUploaded({ ...cert, can_track: true }, !cert.sboa_uploaded_at);
          }}
        />
      )}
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
    <li className="py-3 px-1 md:grid md:grid-cols-[1fr_70px_130px_210px] md:gap-4 md:items-center">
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

      <div className="hidden md:block text-right font-semibold tabular-nums">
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
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-amber-700 dark:text-amber-400 hover:underline disabled:opacity-60"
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
    <div className="flex items-center gap-3 text-sm">
      <button
        type="button"
        onClick={() => onSet(true)}
        className="px-3 py-1.5 rounded-full border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:border-green-600 hover:text-green-700 font-medium"
      >
        Mark uploaded
      </button>
      {!cert.payment_hold && (
        <a
          href={SBOA_UPLOAD_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="text-gray-500 hover:text-gray-800 inline-flex items-center gap-0.5"
          title="Open the SBOA upload tool"
        >
          SBOA <ExternalLink className="w-3.5 h-3.5" />
        </a>
      )}
    </div>
  );
}

// One-time code sent to the email on the certificate, so only its owner can
// keep its checklist. After that, this device is remembered.
function VerifyDialog({
  cert,
  onClose,
  onVerified,
}: {
  cert: CertCard;
  onClose: () => void;
  onVerified: () => void;
}) {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch('/api/certificates/sboa/send-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential_id: cert.credential_id }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not send the code');
      setSentTo(json.sent_to);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch('/api/certificates/sboa/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential_id: cert.credential_id, code }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'That code did not work');
      onVerified();
    } catch (e: any) {
      setErr(e.message);
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="w-full max-w-md bg-white dark:bg-gray-900 rounded-2xl shadow-xl p-6"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <div className="flex items-start justify-between gap-3 mb-2">
          <h2 className="text-xl font-bold">Confirm it&apos;s you</h2>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-700" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>
        {!sentTo ? (
          <>
            <p className="text-gray-600 dark:text-gray-400 mb-5">
              To keep your SBOA checklist private, we&apos;ll email a 6-digit code to the address on this certificate. You
              only need to do this once on this device.
            </p>
            {err && <p className="text-sm text-red-600 mb-3">{err}</p>}
            <button
              type="button"
              onClick={send}
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 font-semibold bg-amber-500 text-white rounded-lg hover:bg-amber-600 disabled:opacity-60"
            >
              {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Mail className="w-5 h-5" />}
              Email me a code
            </button>
          </>
        ) : (
          <form onSubmit={verify}>
            <p className="text-gray-600 dark:text-gray-400 mb-4">
              We sent a code to <strong className="text-gray-900 dark:text-gray-100">{sentTo}</strong>. Enter it below.
            </p>
            <input
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              placeholder="123456"
              className="w-full text-center text-3xl tracking-[0.5em] font-bold px-3 py-3 border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
            />
            {err && <p className="text-sm text-red-600 mt-3">{err}</p>}
            <button
              type="submit"
              disabled={busy || code.length !== 6}
              className="mt-4 w-full inline-flex items-center justify-center gap-2 px-5 py-3 font-semibold bg-amber-500 text-white rounded-lg hover:bg-amber-600 disabled:opacity-60"
            >
              {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Check className="w-5 h-5" />}
              Confirm
            </button>
            <button
              type="button"
              onClick={send}
              disabled={busy}
              className="mt-3 w-full text-sm text-gray-500 hover:text-gray-800 underline"
            >
              Send a new code
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
