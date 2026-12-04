"use client";

import { useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';

const NAVY = '#1B2E5B';
const TYPES = ['Attendee', 'Sponsor', 'Speaker', 'Resource Vendor', 'Staff'];
type Fields = { first_name: string; last_name: string; title: string; township: string; county: string; organization: string; email: string };
const EMPTY: Fields = { first_name: '', last_name: '', title: '', township: '', county: '', organization: '', email: '' };

/** Walk-in registration on the attendee's own phone. Same details as the tablet form, no payment. */
export function RegisterPhoneClient({ courseId, linkKey }: { courseId: string; linkKey: string }) {
  const [event, setEvent] = useState<{ name: string; tagline: string | null; dates: string } | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [f, setF] = useState<Fields>(EMPTY);
  const [type, setType] = useState('Attendee');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ name: string; already?: string } | null>(null);

  useEffect(() => {
    fetch(`/api/scan/${courseId}/register?k=${encodeURIComponent(linkKey)}`, { cache: 'no-store' })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'This sign-up link doesn’t work. Please ask at the Registration Table.');
        setEvent(j);
      })
      .catch((e) => setLoadErr(e.message === 'Failed to fetch' ? 'No internet connection. Please try again or ask at the Registration Table.' : e.message));
  }, [courseId, linkKey]);

  const set = (k: keyof Fields) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setErr(null);
    setF((cur) => ({ ...cur, [k]: e.target.value }));
  };
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim());
  const usesOrg = ['Sponsor', 'Speaker', 'Resource Vendor'].includes(type);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.first_name.trim() || !f.last_name.trim()) return setErr('Please fill in your first and last name.');
    if (!emailOk) return setErr('Please check your email: it should look like name@example.com.');
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/scan/${courseId}/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...f, registrant_type: type, k: linkKey }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || 'Something went wrong. Please ask at the Registration Table.');
      setDone({ name: `${f.first_name.trim()} ${f.last_name.trim()}`, already: j.already });
      window.scrollTo(0, 0);
    } catch (e: any) {
      setErr(e?.message === 'Failed to fetch' ? 'No internet connection. Please try again or ask at the Registration Table.' : e.message);
    } finally {
      setBusy(false);
    }
  };

  const header = (
    <header className="px-5 pt-6 pb-5 text-white" style={{ background: NAVY }}>
      <div className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/badges/ita-logo.png" alt="ITA" className="w-12 h-12 rounded-full bg-white shrink-0" />
        <div className="min-w-0">
          <div className="text-lg font-extrabold leading-tight uppercase tracking-wide">{event?.name || 'Walk-in registration'}</div>
          {event && <div className="text-sm opacity-90">{[event.tagline, event.dates].filter(Boolean).join(' · ')}</div>}
        </div>
      </div>
    </header>
  );

  if (loadErr) {
    return (
      <main className="min-h-dvh bg-white text-gray-900">
        {header}
        <p className="p-6 text-lg">{loadErr}</p>
      </main>
    );
  }

  if (done) {
    return (
      <main className="min-h-dvh bg-white text-gray-900">
        {header}
        <div className="px-6 py-10 text-center flex flex-col items-center gap-4">
          <CheckCircle2 className="w-20 h-20 text-green-600" />
          <p className="text-3xl font-extrabold" style={{ color: NAVY }}>
            {done.already === 'registered' ? 'You’re already registered!' : 'You’re registered!'}
          </p>
          <p className="text-2xl font-bold">{done.name}</p>
          <p className="text-lg text-gray-700">
            {done.already === 'registered'
              ? 'Go to the Registration Table to pick up your badge.'
              : 'Go to the Registration Table and give them your name to pay and pick up your badge.'}
          </p>
          <button
            type="button"
            onClick={() => {
              setDone(null);
              setF(EMPTY);
              setType('Attendee');
            }}
            className="mt-4 text-base font-semibold underline underline-offset-2"
            style={{ color: NAVY }}
          >
            Register someone else
          </button>
        </div>
      </main>
    );
  }

  const input = (k: keyof Fields, label: string, opts: { auto?: string; type?: string; req?: boolean } = {}) => (
    <label className="block">
      <span className="block text-base font-semibold mb-1">
        {label}
        {opts.req && <span className="text-[#C1272D]"> *</span>}
      </span>
      <input
        value={f[k]}
        onChange={set(k)}
        type={opts.type || 'text'}
        autoComplete={opts.auto}
        autoCapitalize={k === 'email' ? 'none' : 'words'}
        inputMode={k === 'email' ? 'email' : undefined}
        className="w-full h-12 px-3 text-lg bg-white border-2 border-gray-300 rounded-xl focus:outline-none focus:border-[#1B2E5B]"
      />
    </label>
  );

  return (
    <main className="min-h-dvh bg-white text-gray-900">
      {header}
      <form onSubmit={submit} className="px-5 py-5 space-y-4 max-w-lg mx-auto" noValidate>
        <p className="text-lg">Not registered yet? Fill this in, then go to the Registration Table to pay and pick up your badge.</p>
        <div className="grid grid-cols-2 gap-3">
          {input('first_name', 'First name', { auto: 'given-name', req: true })}
          {input('last_name', 'Last name', { auto: 'family-name', req: true })}
        </div>
        {input('email', 'Email (for your certificate)', { auto: 'email', type: 'email', req: true })}
        <label className="block">
          <span className="block text-base font-semibold mb-1">I am a…</span>
          <select
            value={type}
            onChange={(e) => setType(e.target.value)}
            className="w-full h-12 px-3 text-lg bg-white border-2 border-gray-300 rounded-xl"
          >
            {TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        {input('title', 'Title', { auto: 'organization-title' })}
        <div className="grid grid-cols-2 gap-3">
          {input('township', usesOrg ? 'Township (optional)' : 'Township')}
          {input('county', usesOrg ? 'County (optional)' : 'County')}
        </div>
        {input('organization', usesOrg ? 'Organization' : 'Organization (optional)', { auto: 'organization' })}
        {err && <p className="text-base font-semibold text-[#C1272D]">{err}</p>}
        <button
          type="submit"
          disabled={busy || !event}
          className="w-full h-14 text-xl font-extrabold text-white rounded-xl disabled:opacity-60"
          style={{ background: NAVY }}
        >
          {busy ? 'Saving…' : 'Register'}
        </button>
      </form>
    </main>
  );
}
