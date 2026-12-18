"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp, CheckCircle2, ChevronRight, Delete } from 'lucide-react';
import { REGISTRANT_TYPES } from '@/lib/badges/badge-type';

const NAVY = '#1B2E5B';
const IDLE_MS = 30_000; // walked away mid-form: back to the check-in screen 30 s after the last touch
const THANKS_MS = 5_000; // thank-you, then straight back to the check-in screen
const TYPES = REGISTRANT_TYPES;

type FieldKey = 'first_name' | 'last_name' | 'title' | 'township' | 'county' | 'organization' | 'email';
// Order the "Next" key moves through.
const ORDER: FieldKey[] = ['first_name', 'last_name', 'title', 'township', 'county', 'organization', 'email'];
const MAX: Record<FieldKey, number> = { first_name: 60, last_name: 60, title: 80, township: 60, county: 60, organization: 100, email: 120 };

/**
 * Self-registration on the check-in tablet for walk-ins. Same details as the
 * desk's walk-in form, minus payment (the desk does that). Uses its own
 * on-screen keyboard and number pad (no text inputs), so the tablet's keyboard
 * never opens and the whole form stays on screen.
 */
export function RegisterForm({ courseId, onDone }: { courseId: string; eventName?: string; onDone: () => void }) {
  const [f, setF] = useState<Record<FieldKey, string>>({ first_name: '', last_name: '', title: '', township: '', county: '', organization: '', email: '' });
  const [type, setType] = useState('Attendee');
  const [active, setActive] = useState<FieldKey>('first_name');
  const [shift, setShift] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [thanks, setThanks] = useState<string | null>(null);
  // Already registered ahead: their badge number, shown on the thank-you screen.
  const [preBadge, setPreBadge] = useState<number | null>(null);

  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  // After submitting: thank-you, then back to the check-in screen after 5 s,
  // whatever is tapped meanwhile.
  useEffect(() => {
    if (!thanks) return;
    const t = setTimeout(() => doneRef.current(), THANKS_MS);
    return () => clearTimeout(t);
  }, [thanks]);

  // Leave the form if nobody touches it for a while.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const poke = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => doneRef.current(), IDLE_MS);
  }, []);
  useEffect(() => {
    if (thanks) return;
    poke();
    const events = ['pointerdown', 'keydown'] as const;
    events.forEach((ev) => window.addEventListener(ev, poke, { passive: true }));
    return () => {
      events.forEach((ev) => window.removeEventListener(ev, poke));
      if (timer.current) clearTimeout(timer.current);
    };
  }, [poke, thanks]);

  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim());
  const ok = !!(f.first_name.trim() && f.last_name.trim() && emailOk);

  // Typing: names and places capitalise each word; the email stays lowercase.
  const type1 = useCallback(
    (key: string) => {
      setErr(null);
      setF((cur) => {
        const v = cur[active];
        if (key === 'back') return { ...cur, [active]: v.slice(0, -1) };
        let ch = key;
        if (active === 'email') ch = ch.toLowerCase();
        else if (/^[a-z]$/i.test(ch)) {
          const startOfWord = v === '' || /[\s\-']$/.test(v);
          ch = startOfWord || shift ? ch.toUpperCase() : ch.toLowerCase();
        }
        if (active === 'email' && ch === ' ') return cur;
        return { ...cur, [active]: (v + ch).slice(0, MAX[active]) };
      });
      if (key !== 'back') setShift(false);
    },
    [active, shift]
  );
  const next = useCallback(() => setActive((a) => ORDER[(ORDER.indexOf(a) + 1) % ORDER.length]), []);

  const submit = useCallback(async () => {
    if (!ok) {
      setErr('Please fill in your first name, last name and email.');
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/scan/${courseId}/register`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...f, registrant_type: type }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Something went wrong. Please ask at the Registration Table.');
      setPreBadge(json.already === 'registered' ? json.badge_number ?? null : null);
      setThanks(json.first_name || f.first_name.trim());
    } catch (e: any) {
      setErr(e?.message === 'Failed to fetch' ? 'No internet connection. Please ask at the Registration Table.' : e.message);
    } finally {
      setBusy(false);
    }
  }, [courseId, f, ok, type]);

  // On a phone the keyboard covers the lower fields: keep the one being typed in visible.
  useEffect(() => {
    document.querySelector(`[data-field="${active}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [active]);

  // A real keyboard works too (laptop, testing).
  useEffect(() => {
    if (thanks) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement)?.tagName === 'SELECT') return;
      if (e.key === 'Backspace') type1('back');
      else if (e.key === 'Tab') next();
      else if (e.key === 'Enter') submit();
      else if (e.key.length === 1) {
        // Keep the capital letters someone types on a real keyboard.
        if (/^[A-Z]$/.test(e.key) && active !== 'email') setShift(true);
        type1(e.key);
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [thanks, type1, next, submit, active]);

  if (thanks) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-center px-4 sm:px-8 gap-4 sm:gap-6">
        <CheckCircle2 className="w-20 h-20 sm:w-28 sm:h-28 text-green-600" />
        <p className="text-3xl sm:text-5xl font-extrabold" style={{ color: NAVY }}>
          Thank you, {thanks}!
        </p>
        {preBadge != null ? (
          <>
            <p className="text-gray-700 max-w-4xl leading-snug text-[clamp(1.25rem,2.5vw,2.25rem)]">
              You&rsquo;re already registered. Go to the Registration Table to get your badge.
            </p>
            <div className="text-center">
              <div className="text-lg sm:text-2xl font-bold tracking-widest text-gray-500">YOUR BADGE</div>
              <div className="font-extrabold leading-none text-[#C1272D]" style={{ fontSize: 'clamp(5rem, 14vw, 10rem)' }}>
                #{preBadge}
              </div>
            </div>
          </>
        ) : (
          <p className="text-gray-700 max-w-4xl leading-snug text-[clamp(1.25rem,2.5vw,2.25rem)]">
            We have your registration. Go to the Registration Table to pay and get your badge.
          </p>
        )}
        <button type="button" onClick={onDone} className="mt-2 sm:mt-4 px-10 py-4 sm:py-5 text-xl sm:text-2xl font-bold text-white rounded-2xl" style={{ background: NAVY }}>
          Done
        </button>
      </div>
    );
  }

  const usesOrg = ['Sponsor', 'Speaker', 'Resource Vendor'].includes(type);
  const box = (k: FieldKey, label: string, className = '') => {
    const on = active === k;
    return (
      <div data-field={k} className={`min-w-0 ${className}`}>
        <div className="text-base sm:text-xl font-bold mb-1 whitespace-nowrap truncate">{label}</div>
        <div
          role="textbox"
          aria-label={label}
          onPointerDown={(e) => {
            e.preventDefault();
            setActive(k);
          }}
          className={`h-12 sm:h-16 flex items-center px-3 sm:px-4 bg-white rounded-xl border-[3px] cursor-text overflow-hidden ${on ? '' : 'border-gray-300'}`}
          style={on ? { borderColor: NAVY } : undefined}
        >
          <span className="text-xl sm:text-3xl whitespace-pre truncate">{f[k]}</span>
          {on && <span className="ml-0.5 w-[3px] h-7 sm:h-9 flex-shrink-0 animate-pulse" style={{ background: NAVY }} />}
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 pt-3 sm:pt-4 pb-2 space-y-3">
        <div className="grid grid-cols-12 gap-3">
          {box('first_name', 'First name *', 'col-span-6 sm:col-span-3')}
          {box('last_name', 'Last name *', 'col-span-6 sm:col-span-3')}
          {box('title', 'Title', 'col-span-6 sm:col-span-3')}
          <div className="col-span-6 sm:col-span-3 min-w-0">
            <div className="text-base sm:text-xl font-bold mb-1">I am a…</div>
            <select
              value={type}
              onChange={(e) => setType(e.target.value)}
              aria-label="I am a"
              className="w-full h-12 sm:h-16 px-2 sm:px-3 text-lg sm:text-3xl bg-white border-[3px] border-gray-300 rounded-xl"
            >
              {TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-12 gap-3">
          {box('township', usesOrg ? 'Township (optional)' : 'Township', 'col-span-6 sm:col-span-3')}
          {box('county', usesOrg ? 'County (optional)' : 'County', 'col-span-6 sm:col-span-3')}
          {box('organization', usesOrg ? 'Organization' : 'Organization (optional)', 'col-span-12 sm:col-span-6')}
        </div>
        <div className="grid grid-cols-12 gap-3 items-end">
          {box('email', 'Email * (for your certificate)', 'col-span-12 sm:col-span-8')}
          <button
            type="button"
            onClick={submit}
            disabled={busy}
            className="col-span-12 sm:col-span-4 h-12 sm:h-16 text-2xl sm:text-3xl font-extrabold text-white rounded-xl disabled:opacity-50"
            style={{ background: ok ? NAVY : '#94a3b8' }}
          >
            {busy ? 'Saving…' : 'Register'}
          </button>
        </div>
        <p className={`text-base sm:text-xl ${err || (f.email && !emailOk) ? 'text-red-600' : 'text-gray-600'}`}>
          {err ||
            (f.email && !emailOk
              ? 'Please check your email: it should look like name@example.com.'
              : 'Then go to the Registration Table to pay and pick up your badge.')}
        </p>
      </div>
      <FullKeyboard onKey={type1} onNext={next} shift={shift} setShift={setShift} lower={active === 'email'} />
    </div>
  );
}

const ROWS = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];

/** Letters, symbols for names/emails, and a number pad on the right. Keys react on touch-down. */
function FullKeyboard({
  onKey,
  onNext,
  shift,
  setShift,
  lower,
}: {
  onKey: (key: string) => void;
  onNext: () => void;
  shift: boolean;
  setShift: (v: boolean) => void;
  lower: boolean;
}) {
  const tap = (fn: () => void) => (e: React.PointerEvent) => {
    e.preventDefault();
    fn();
  };
  const keyCls =
    'flex items-center justify-center rounded-xl bg-white border-b-4 border-gray-300 font-bold text-gray-900 shadow-sm active:bg-gray-200 active:border-b-2 active:translate-y-[2px] select-none';
  const h = 'h-[clamp(2.5rem,6vh,4rem)] sm:h-[clamp(3rem,7.6vh,4.5rem)]';
  const txt = 'text-[clamp(1.4rem,3.4vh,2.1rem)]';
  const label = (k: string) => (lower ? k.toLowerCase() : k);
  return (
    <div className="flex-shrink-0 bg-gray-200 px-1.5 sm:px-3 pt-2 sm:pt-3 pb-3 sm:pb-4 flex gap-4" style={{ touchAction: 'manipulation' }}>
      {/* Letters */}
      <div className="flex-1 min-w-0 space-y-1.5 sm:space-y-2">
        {/* Phones: numbers as a row on top (no room for the number pad). */}
        <div className="flex gap-1 sm:hidden">
          {'1234567890'.split('').map((k) => (
            <button key={k} type="button" onPointerDown={tap(() => onKey(k))} className={`${keyCls} ${h} flex-1 ${txt}`}>
              {k}
            </button>
          ))}
        </div>
        {ROWS.map((row, i) => (
          <div key={row} className="flex gap-1 sm:gap-2 justify-center" style={{ paddingLeft: `${i * 2.5}%`, paddingRight: i === 2 ? 0 : `${i * 2.5}%` }}>
            {i === 2 && (
              <button
                type="button"
                onPointerDown={tap(() => setShift(!shift))}
                aria-label="Capital letter"
                className={`${keyCls} ${h} flex-[1.4] ${shift ? '!bg-[#1B2E5B] !text-white' : 'bg-gray-100'}`}
              >
                <ArrowUp className="w-6 h-6 sm:w-8 sm:h-8" />
              </button>
            )}
            {row.split('').map((k) => (
              <button key={k} type="button" onPointerDown={tap(() => onKey(k))} className={`${keyCls} ${h} flex-1 ${txt}`}>
                {label(k)}
              </button>
            ))}
            {i === 2 && (
              <button type="button" onPointerDown={tap(() => onKey('back'))} aria-label="Delete" className={`${keyCls} ${h} flex-[2] bg-gray-100 gap-2 text-2xl`}>
                <Delete className="w-6 h-6 sm:w-8 sm:h-8 flex-shrink-0" /> <span className="hidden sm:inline">Delete</span>
              </button>
            )}
          </div>
        ))}
        <div className="flex gap-1 sm:gap-2">
          {['@', '.', '_', '-', "'"].map((k) => (
            <button key={k} type="button" onPointerDown={tap(() => onKey(k))} className={`${keyCls} ${h} flex-1 ${txt}`}>
              {k}
            </button>
          ))}
          <button type="button" onPointerDown={tap(() => onKey(' '))} className={`${keyCls} ${h} flex-[3] sm:flex-[4] text-lg sm:text-2xl`}>
            Space
          </button>
          <button type="button" onPointerDown={tap(onNext)} className={`${keyCls} ${h} flex-[2] gap-0.5 sm:gap-1 text-base sm:text-2xl !bg-[#1B2E5B] !text-white !border-[#0f1d3d]`}>
            Next <ChevronRight className="w-5 h-5 sm:w-7 sm:h-7" />
          </button>
        </div>
      </div>
      {/* Number pad */}
      <div className="hidden sm:grid w-[24%] max-w-[18rem] grid-cols-3 gap-2 content-start">
        {['7', '8', '9', '4', '5', '6', '1', '2', '3'].map((k) => (
          <button key={k} type="button" onPointerDown={tap(() => onKey(k))} className={`${keyCls} ${h} ${txt}`}>
            {k}
          </button>
        ))}
        <button type="button" onPointerDown={tap(() => onKey('0'))} className={`${keyCls} ${h} col-span-3 ${txt}`}>
          0
        </button>
      </div>
    </div>
  );
}
