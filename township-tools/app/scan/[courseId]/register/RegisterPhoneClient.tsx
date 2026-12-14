"use client";

import { useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { REGISTRANT_TYPES } from '@/lib/badges/badge-type';

const NAVY = '#1B2E5B';
const TYPES = REGISTRANT_TYPES;
type Done = { name: string; place: string; number: number | null; already?: string; badge?: number | null };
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
  const [done, setDoneRaw] = useState<Done | null>(null);
  // Kept on the phone, so the screen is still there after it locks or the page reloads.
  const doneKey = `tt_signup_done_${courseId}`;
  const setDone = (d: Done | null) => {
    setDoneRaw(d);
    try {
      if (d) localStorage.setItem(doneKey, JSON.stringify(d));
      else localStorage.removeItem(doneKey);
    } catch {}
  };
  useEffect(() => {
    try {
      const saved = localStorage.getItem(doneKey);
      if (saved) setDoneRaw(JSON.parse(saved));
    } catch {}
  }, [doneKey]);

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
      const twp = f.township.trim().replace(/\s+township$/i, '');
      const cty = f.county.trim().replace(/\s+county$/i, '');
      const place = [twp ? `${twp} Township` : '', cty ? `${cty} County` : ''].filter(Boolean).join(', ') || f.organization.trim();
      setDone({ name: `${f.first_name.trim()} ${f.last_name.trim()}`, place, number: j.walkin_number ?? null, already: j.already, badge: j.badge_number ?? null });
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
    const pre = done.already === 'registered';
    return (
      <main className="min-h-dvh bg-white text-gray-900">
        {header}
        <div className="px-5 py-6 flex flex-col items-center text-center gap-4 max-w-lg mx-auto">
          <div className="flex items-center gap-2 text-2xl font-extrabold text-green-700">
            <CheckCircle2 className="w-8 h-8" /> {pre ? 'You’re already registered' : 'You’re registered!'}
          </div>
          {pre ? (
            <p className="text-lg text-gray-700">Show this screen at the Registration Table to pick up your badge.</p>
          ) : (
            <p className="text-lg text-gray-700">
              We have your registration. Show this screen at registration table to pay and get your badge.
            </p>
          )}
          {/* Big, so the desk can read it at a glance. */}
          <div className="w-full rounded-2xl border-4 px-4 py-6" style={{ borderColor: NAVY }}>
            <p className="text-sm font-bold tracking-widest text-gray-500">{pre ? 'REGISTERED' : 'WALK-IN'}</p>
            <p className="mt-1 text-4xl font-extrabold leading-tight break-words" style={{ color: NAVY }}>
              {done.name}
            </p>
            {done.place && <p className="mt-2 text-xl text-gray-700">{done.place}</p>}
            {done.number != null && <p className="mt-3 text-4xl font-extrabold text-[#C1272D]">Walk-in #{done.number}</p>}
            {pre && done.badge != null && (
              <>
                <p className="mt-4 text-sm font-bold tracking-widest text-gray-500">YOUR BADGE</p>
                <p className="text-6xl font-extrabold leading-none text-[#C1272D]">#{done.badge}</p>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setDone(null);
              setF(EMPTY);
              setType('Attendee');
            }}
            className="mt-2 text-base font-semibold underline underline-offset-2"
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
