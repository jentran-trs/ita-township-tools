"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle2, ChevronRight, ChevronUp, Delete, Loader2, LogIn, LogOut, Maximize, Minimize, Search, UserPlus, X } from 'lucide-react';
import { RegisterForm } from './RegisterForm';
import { useSignupQr } from '../signup-qr';
import { eventKeyFromPage, unlockEvent } from '@/lib/badges/event-access-client';

type Person = { id: string; first: string; last: string; place: string; number: number | null; walkin?: number | null };
// Where they are today, from the server (needs signal).
type Status = { id: string; name: string; in_at: string | null; out_at: string | null; see_table: string | null };
type Outcome =
  | { kind: 'in' | 'out'; name: string; at: string; noCheckIn?: boolean; already?: boolean; badge?: string }
  | { kind: 'table'; name: string; why: string | null }
  | { kind: 'error'; text: string };
type Data = { event: { name: string }; people: Person[]; savedAt: number };

const CLEAR_AFTER_MS = 7_000; // after the last touch or key press
const CLEAR_PERSON_AFTER_MS = 6_000; // a person on screen (tapped or the only match), waiting for Check in / Check out
const CLEAR_DONE_AFTER_MS = 6_000; // the "You're checked in" screen
const REFRESH_EVERY_MS = 3 * 60_000; // pick up late additions
const MIN_LETTERS = 2;
const MAX_SHOWN = 6;
const NAVY = '#1B2E5B';
// Badge numbers are red, matching the number printed on the badge.
const RED = '#C1272D';
const GREEN = '#15803D';

const storeKey = (courseId: string) => `tt_find_v2_${courseId}`;
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
const numberLabel = (p: Person) => (p.number != null ? `#${p.number}` : p.walkin != null ? `Walk-in #${p.walkin}` : '');

export function FindBadgeClient({ courseId }: { courseId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [eventName, setEventName] = useState('');
  const [phase, setPhase] = useState<'loading' | 'pin' | 'link' | 'ready' | 'closed' | 'notfound'>('loading');
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  // Our own letters-only keyboard (the tablet's keyboard covers half the screen).
  const [kbOpen, setKbOpen] = useState(true);
  // Walk-in self-registration form (instead of the search).
  const [registering, setRegistering] = useState(false);
  // The person they tapped, their status today, and what happened.
  const [picked, setPicked] = useState<Person | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [statusError, setStatusError] = useState(false);
  const [acting, setActing] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  // ---------- data ----------
  const fetchList = useCallback(async (): Promise<'ok' | 'pin' | 'offline'> => {
    try {
      const res = await fetch(`/api/scan/${courseId}/lookup`, { cache: 'no-store', credentials: 'same-origin' });
      if (res.status === 401) return 'pin';
      if (!res.ok) return 'offline';
      const json = await res.json();
      const next: Data = { ...json, savedAt: Date.now() };
      setData(next);
      try {
        localStorage.setItem(storeKey(courseId), JSON.stringify(next));
      } catch {}
      return 'ok';
    } catch {
      return 'offline';
    }
  }, [courseId]);

  useEffect(() => {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/scan-sw.js', { scope: '/scan/' }).catch(() => {});
    // Opened from the event link: keep its key on this tablet, out of the address bar.
    eventKeyFromPage(courseId);
    (async () => {
      // Last saved list first, so the screen works with no internet.
      try {
        const saved = localStorage.getItem(storeKey(courseId));
        if (saved) {
          setData(JSON.parse(saved));
          setPhase('ready');
        }
      } catch {}
      try {
        const res = await fetch(`/api/scan/${courseId}`, { cache: 'no-store' });
        if (res.status === 404) return setPhase('notfound');
        const info = await res.json();
        setEventName(info.name || '');
        if (!info.scanning_open) return setPhase('closed');
      } catch {}
      let r = await fetchList();
      if (r === 'pin') {
        // The event link's key opens it when there's no PIN.
        const u = await unlockEvent(courseId);
        if (u === 'ok') r = await fetchList();
        else if (u === 'link') return setPhase('link');
      }
      if (r === 'ok') setPhase('ready');
      else if (r === 'pin') setPhase('pin');
      else setPhase((p) => (p === 'loading' ? 'pin' : p));
    })();
  }, [courseId, fetchList]);

  useEffect(() => {
    if (phase !== 'ready') return;
    const t = setInterval(async () => {
      if ((await fetchList()) !== 'pin') return;
      if ((await unlockEvent(courseId)) === 'ok') fetchList();
      else setPhase('pin');
    }, REFRESH_EVERY_MS);
    return () => clearInterval(t);
  }, [phase, fetchList, courseId]);

  const unlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setPinError(null);
    try {
      const u = await unlockEvent(courseId, pin);
      if (u !== 'ok') throw new Error(typeof u === 'object' ? u.error : u === 'offline' ? 'No internet connection' : 'Could not unlock');
      setPin('');
      const r = await fetchList();
      if (r !== 'ok') throw new Error('Could not load the list. Check the internet connection.');
      setPhase('ready');
    } catch (err: any) {
      setPinError(err.message);
    } finally {
      setBusy(false);
    }
  };

  // ---------- auto-clear 7 seconds after the last touch / key ----------
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearName = useCallback(() => {
    setQ('');
    setKbOpen(true);
    setPicked(null);
    setStatus(null);
    setStatusError(false);
    setOutcome(null);
  }, []);
  const press = useCallback((key: string) => {
    setKbOpen(true);
    setPicked(null);
    setStatus(null);
    setOutcome(null);
    setQ((cur) => (key === 'back' ? cur.slice(0, -1) : (cur + key).slice(0, 30)));
  }, []);
  // A real keyboard works too (handy for a laptop, and for testing).
  useEffect(() => {
    if (phase !== 'ready' || registering) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Backspace') press('back');
      else if (e.key === 'Escape') clearName();
      else if (/^[a-zA-Z0-9' -]$/.test(e.key)) press(e.key.toUpperCase());
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, registering, press, clearName]);

  // ---------- search ----------
  const term = q.trim().toLowerCase().replace(/\s+/g, ' ');
  const matches = useMemo(() => {
    if (!data) return [];
    // Their badge number.
    if (/^\d+$/.test(term)) return data.people.filter((p) => p.number === Number(term));
    if (term.replace(/[^a-z]/g, '').length < MIN_LETTERS) return [];
    const hits = data.people.filter((p) => {
      const first = p.first.toLowerCase();
      const last = p.last.toLowerCase();
      return last.startsWith(term) || `${first} ${last}`.includes(term) || `${last} ${first}`.startsWith(term);
    });
    // Last names that start with what they typed come first.
    return hits.sort((a, b) => Number(!b.last.toLowerCase().startsWith(term)) - Number(!a.last.toLowerCase().startsWith(term)));
  }, [data, term]);

  // Matches on screen: fold the keyboard away after a pause in typing so the numbers and the
  // instruction line show. One match folds sooner; several wait a little longer in case
  // they're still typing. "Show keyboard" (or tapping the name box) brings it back.
  useEffect(() => {
    if (!matches.length) return;
    const t = setTimeout(() => setKbOpen(false), matches.length === 1 ? 1200 : 2000);
    return () => clearTimeout(t);
  }, [matches.length, term]);

  // One match: that's them.
  const only = matches.length === 1 ? matches[0] : null;
  const current = picked || only;
  // Their status today (check in or check out?).
  useEffect(() => {
    if (!current || outcome) return;
    let stop = false;
    setStatus(null);
    setStatusError(false);
    fetch(`/api/scan/${courseId}/self?id=${encodeURIComponent(current.id)}`, { cache: 'no-store', credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: Status) => !stop && setStatus(j))
      .catch(() => !stop && setStatusError(true));
    return () => {
      stop = true;
    };
  }, [current, outcome, courseId]);

  // ---------- auto-clear ----------
  // A person on screen (tapped, or the only match) gets the longer wait, counted again
  // once their Check in / Check out button shows (the status can take a moment).
  const waitMs = outcome ? CLEAR_DONE_AFTER_MS : current ? CLEAR_PERSON_AFTER_MS : CLEAR_AFTER_MS;
  const poke = useCallback(() => {
    if (clearTimer.current) clearTimeout(clearTimer.current);
    clearTimer.current = setTimeout(clearName, waitMs);
  }, [clearName, waitMs]);
  // Start the countdown when the screen changes too (e.g. right after checking in).
  useEffect(() => {
    if (phase === 'ready' && !registering && (current || outcome)) poke();
  }, [phase, registering, current, outcome, status, poke]);
  useEffect(() => {
    if (phase !== 'ready' || registering) return;
    const events = ['pointerdown', 'keydown', 'input', 'touchstart'] as const;
    events.forEach((ev) => window.addEventListener(ev, poke, { passive: true }));
    return () => {
      events.forEach((ev) => window.removeEventListener(ev, poke));
      if (clearTimer.current) clearTimeout(clearTimer.current);
    };
  }, [phase, registering, poke]);

  const act = async (direction: 'in' | 'out') => {
    if (!current || acting) return;
    setActing(true);
    try {
      const res = await fetch(`/api/scan/${courseId}/self`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: current.id, direction }),
      });
      const j = await res.json().catch(() => ({}));
      const name = current.first;
      if (!res.ok) setOutcome({ kind: 'error', text: j.error || 'That didn’t work. Please see the Registration Table.' });
      else if (j.see_table) setOutcome({ kind: 'table', name, why: j.see_table });
      else setOutcome({ kind: direction, name, at: j.at, noCheckIn: !!j.no_check_in, already: !!j.already, badge: numberLabel(current) });
      setKbOpen(false);
    } catch {
      setOutcome({ kind: 'error', text: 'No internet connection. Please see the Registration Table.' });
    } finally {
      setActing(false);
    }
  };

  // Full screen on the tablet, and a clear way back out of it.
  const [isFull, setIsFull] = useState(false);
  useEffect(() => {
    const d: any = document;
    const update = () => setIsFull(!!(d.fullscreenElement || d.webkitFullscreenElement));
    update();
    document.addEventListener('fullscreenchange', update);
    document.addEventListener('webkitfullscreenchange', update as any);
    return () => {
      document.removeEventListener('fullscreenchange', update);
      document.removeEventListener('webkitfullscreenchange', update as any);
    };
  }, []);
  const fullscreen = () => {
    const d: any = document;
    if (d.fullscreenElement || d.webkitFullscreenElement) {
      (d.exitFullscreen || d.webkitExitFullscreen)?.call(d);
      return;
    }
    const el: any = document.documentElement;
    (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el);
  };

  // ---------- screens ----------
  if (phase === 'loading') return <Frame><p className="text-3xl text-gray-500 text-center py-24">Loading…</p></Frame>;
  if (phase === 'notfound') return <Frame><p className="text-3xl text-center py-24">This event wasn&apos;t found.</p></Frame>;
  if (phase === 'closed') {
    return (
      <Frame>
        <p className="text-3xl text-center py-24">Check-in isn&apos;t open for this event.</p>
      </Frame>
    );
  }
  if (phase === 'link') {
    return (
      <Frame>
        <p className="text-3xl text-center py-24">Staff: open this screen from the event link ITA sent you.</p>
      </Frame>
    );
  }
  if (phase === 'pin') {
    return (
      <Frame>
        <form onSubmit={unlock} className="max-w-md mx-auto py-16 space-y-4">
          <h1 className="text-2xl font-bold" style={{ color: NAVY }}>
            Set up the self check-in screen
          </h1>
          <p className="text-gray-600">{eventName}</p>
          <p className="text-gray-600">Staff: enter the event PIN.</p>
          <input
            type="password"
            inputMode="numeric"
            autoComplete="off"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            placeholder="••••"
            className="w-full px-4 py-4 text-3xl tracking-widest text-center border-2 border-gray-300 rounded-xl"
          />
          {pinError && <p className="text-red-600">{pinError}</p>}
          <button type="submit" disabled={busy || pin.length < 4} className="w-full py-4 text-xl font-bold text-white rounded-xl disabled:opacity-50" style={{ background: NAVY }}>
            {busy ? 'Opening…' : 'Open check-in screen'}
          </button>
        </form>
      </Frame>
    );
  }

  const name = data?.event.name || eventName;
  const typed = term.replace(/[^a-z0-9]/g, '').length >= (/^\d+$/.test(term) ? 1 : MIN_LETTERS);
  return (
    <div className="h-[100dvh] flex flex-col bg-gray-50 text-gray-900 overflow-hidden">
      {/* Compact header so the search and results stay above the on-screen keyboard. */}
      <header className="flex items-center gap-2 sm:gap-4 px-3 sm:px-4 py-2 sm:py-3 text-white flex-shrink-0" style={{ background: NAVY }}>
        {!registering && (
          <div className="flex items-center gap-3 flex-shrink-0">
          <button
            type="button"
            onClick={() => {
              clearName();
              setRegistering(true);
            }}
            className="flex items-center gap-2 sm:gap-3 px-3 sm:px-7 py-2 sm:py-4 rounded-xl sm:rounded-2xl bg-white text-lg sm:text-3xl font-extrabold shadow-lg active:scale-95 transition-transform"
            style={{ color: NAVY }}
          >
            <UserPlus className="w-6 h-6 sm:w-9 sm:h-9" /> Register
          </button>
          <SignupQr courseId={courseId} />
          </div>
        )}
        {registering && (
          <button
            type="button"
            onClick={() => setRegistering(false)}
            className="flex-shrink-0 flex items-center gap-2 px-3 sm:px-5 py-2 sm:py-3.5 rounded-xl sm:rounded-2xl bg-white text-base sm:text-xl font-bold shadow-lg active:scale-95 transition-transform"
            style={{ color: NAVY }}
          >
            <ArrowLeft className="w-5 h-5 sm:w-7 sm:h-7" /> <span className="sm:hidden">Back</span><span className="hidden sm:inline">Back to check-in</span>
          </button>
        )}
        {/* Logo, title and event name together in the middle of the banner. */}
        <div className="flex-1 flex items-center justify-center gap-4 min-w-0 text-center sm:text-left">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/badges/ita-logo.png" alt="ITA" className="hidden sm:block h-12 w-12 flex-shrink-0 rounded-full bg-white object-contain" />
          <div className="min-w-0">
            <h1 className="text-[15px] sm:text-4xl font-extrabold sm:tracking-wide leading-tight sm:leading-none whitespace-nowrap">
              {registering ? 'REGISTER' : 'CHECK IN · CHECK OUT'}
            </h1>
            {name && <div className="text-xs sm:text-base opacity-80 truncate mt-0.5 sm:mt-1">{name}</div>}
          </div>
        </div>
        <button
          type="button"
          onClick={fullscreen}
          className={`flex-shrink-0 flex items-center gap-2 rounded-lg ${
            isFull ? 'px-3 py-2 bg-white/15 hover:bg-white/25 text-base font-semibold' : 'p-2 hover:bg-white/10'
          }`}
          aria-label={isFull ? 'Exit full screen' : 'Full screen'}
          title={isFull ? 'Exit full screen' : 'Full screen'}
        >
          {isFull ? (
            <>
              <Minimize className="w-6 h-6" /> Exit full screen
            </>
          ) : (
            <Maximize className="w-6 h-6" />
          )}
        </button>
      </header>

      {registering ? (
        <RegisterForm courseId={courseId} eventName={name} onDone={() => setRegistering(false)} />
      ) : (
      <>
      <div className="px-3 sm:px-6 pt-3 sm:pt-4 flex-shrink-0">
        <div className="flex items-stretch gap-2 sm:gap-3">
          {/* Looks like a search box but isn't a text field, so the tablet's keyboard never opens. */}
          <div
            role="textbox"
            aria-label="Your last name or badge number"
            onClick={() => setKbOpen(true)}
            className="relative flex-1 min-w-0 flex items-center pl-11 sm:pl-20 pr-3 sm:pr-4 py-3 sm:py-4 bg-white border-[3px] sm:border-4 rounded-xl sm:rounded-2xl cursor-text"
            style={{ borderColor: NAVY }}
          >
            <Search className="w-6 h-6 sm:w-9 sm:h-9 absolute left-3 sm:left-5 top-1/2 -translate-y-1/2 text-gray-400" />
            {q ? (
              <span className="text-2xl sm:text-4xl font-semibold tracking-wide whitespace-pre truncate">{q}</span>
            ) : (
              <span className="text-lg sm:text-4xl font-semibold text-gray-400 truncate">Last name or badge #</span>
            )}
            {kbOpen && <span className="ml-0.5 w-[3px] h-7 sm:h-10 flex-shrink-0 animate-pulse" style={{ background: NAVY }} />}
          </div>
          <button
            type="button"
            onClick={clearName}
            className="flex-shrink-0 flex items-center gap-1 sm:gap-2 px-3 sm:px-7 text-lg sm:text-2xl font-bold text-white rounded-xl sm:rounded-2xl active:scale-95 transition-transform"
            style={{ background: RED }}
          >
            <X className="w-6 h-6 sm:w-8 sm:h-8" /> Clear
          </button>
        </div>
      </div>

      <main className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-3 sm:py-4">
        {outcome ? (
          <Done outcome={outcome} onClose={clearName} />
        ) : current ? (
          <PersonCard
            p={current}
            status={status}
            statusError={statusError}
            acting={acting}
            onAct={act}
            onBack={matches.length > 1 ? () => setPicked(null) : undefined}
          />
        ) : !typed ? (
          <Welcome />
        ) : matches.length === 0 ? (
          <NotFound byNumber={/^\d+$/.test(term)} />
        ) : (
          <>
            <p className="text-2xl sm:text-3xl font-bold text-center mb-3 sm:mb-4" style={{ color: NAVY }}>
              Tap your name
            </p>
            <div className={`grid gap-3 sm:gap-4 grid-cols-1 ${matches.length <= 4 ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-3'}`}>
              {matches.slice(0, MAX_SHOWN).map((p) => (
                <button
                  type="button"
                  key={p.id}
                  onClick={() => {
                    setPicked(p);
                    setKbOpen(false);
                  }}
                  className="text-left bg-white rounded-2xl border-2 border-gray-200 p-4 sm:p-5 flex flex-col gap-3 sm:gap-4 active:scale-[0.98] active:border-[#1B2E5B] transition"
                >
                  <div className="min-w-0">
                    <div className={`font-bold leading-tight text-2xl ${matches.length <= 4 ? 'sm:text-3xl' : ''}`}>
                      {p.first} {p.last}
                    </div>
                    {p.place && <div className={`text-gray-600 leading-snug text-lg ${matches.length <= 4 ? 'sm:text-xl' : ''}`}>{p.place}</div>}
                  </div>
                  {/* Looks like a button so it's clear the card is tapped. The badge number
                      only shows once they've checked in, so the desk knows they did. */}
                  <span
                    className={`mt-auto flex items-center justify-center gap-2 rounded-xl py-3 px-3 font-bold text-white text-center text-base ${matches.length <= 4 ? 'sm:text-2xl' : 'sm:text-xl'}`}
                    style={{ background: NAVY }}
                  >
                    View badge number &amp; check in/out <ChevronRight className="w-5 h-5 sm:w-7 sm:h-7 flex-shrink-0" strokeWidth={2.5} />
                  </span>
                </button>
              ))}
            </div>
            {matches.length > MAX_SHOWN && (
              <p className="text-lg sm:text-xl text-gray-500 text-center mt-4">More names match. Keep typing your last name.</p>
            )}
          </>
        )}
      </main>

      {kbOpen && !outcome ? (
        <LetterKeyboard onKey={press} />
      ) : !outcome ? (
        <button
          type="button"
          onClick={() => setKbOpen(true)}
          className="flex-shrink-0 flex items-center justify-center gap-2 py-3 sm:py-4 text-xl sm:text-2xl font-bold text-white"
          style={{ background: NAVY }}
        >
          <ChevronUp className="w-7 h-7" /> Show keyboard
        </button>
      ) : null}
      </>
      )}
    </div>
  );
}

const ROWS = ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];

/** Big letters-only keyboard. Keys react on touch-down so fast typing works. */
function LetterKeyboard({ onKey }: { onKey: (key: string) => void }) {
  const tap = (key: string) => (e: React.PointerEvent) => {
    e.preventDefault();
    onKey(key);
  };
  const keyCls =
    'flex items-center justify-center rounded-xl bg-white border-b-4 border-gray-300 font-bold text-gray-900 shadow-sm active:bg-gray-200 active:border-b-2 active:translate-y-[2px] select-none';
  const h = 'h-[clamp(2.5rem,6vh,4rem)] sm:h-[clamp(2.75rem,7vh,4.5rem)]';
  return (
    <div className="flex-shrink-0 bg-gray-200 px-1.5 sm:px-3 pt-2 sm:pt-3 pb-3 sm:pb-4 space-y-1.5 sm:space-y-2" style={{ touchAction: 'manipulation' }}>
      {ROWS.map((row, i) => (
        <div key={row} className="flex gap-1 sm:gap-2 justify-center" style={{ paddingLeft: `${Math.max(0, i - 1) * 3}%`, paddingRight: `${Math.max(0, i - 1) * 3}%` }}>
          {row.split('').map((k) => (
            <button key={k} type="button" onPointerDown={tap(k)} className={`${keyCls} ${h} flex-1 max-w-[7rem] text-[clamp(1.5rem,3.6vh,2.25rem)]`}>
              {k}
            </button>
          ))}
          {i === 3 && (
            <button type="button" onPointerDown={tap('back')} aria-label="Delete" className={`${keyCls} ${h} flex-[2.2] max-w-[14rem] bg-gray-100 gap-2 text-[clamp(1.25rem,3vh,1.875rem)]`}>
              <Delete className="w-7 h-7 sm:w-8 sm:h-8 flex-shrink-0" /> <span className="hidden sm:inline">Delete</span>
            </button>
          )}
        </div>
      ))}
      <div className="flex gap-2 justify-center px-[9%]">
        <button type="button" onPointerDown={tap("'")} className={`${keyCls} ${h} w-24 text-3xl`}>
          &apos;
        </button>
        <button type="button" onPointerDown={tap('-')} className={`${keyCls} ${h} w-24 text-3xl`}>
          -
        </button>
        <button type="button" onPointerDown={tap(' ')} className={`${keyCls} ${h} flex-1 text-[clamp(1.5rem,3.6vh,2.25rem)]`}>
          Space
        </button>
      </div>
    </div>
  );
}

/** The person they picked and one big Check in / Check out button. Their badge number
 *  shows after they check in (Done), so nobody gets a number without checking in. */
function PersonCard({
  p,
  status,
  statusError,
  acting,
  onAct,
  onBack,
}: {
  p: Person;
  status: Status | null;
  statusError: boolean;
  acting: boolean;
  onAct: (direction: 'in' | 'out') => void;
  onBack?: () => void;
}) {
  const isIn = !!status?.in_at && !status?.out_at;
  // Which button was tapped, so only that one spins.
  const [which, setWhich] = useState<'in' | 'out' | null>(null);
  const go = (d: 'in' | 'out') => {
    setWhich(d);
    onAct(d);
  };
  const spin = (d: 'in' | 'out') => acting && which === d;
  const bigBtn = 'w-full flex items-center justify-center gap-3 sm:gap-4 py-5 sm:py-7 rounded-2xl sm:rounded-3xl text-3xl sm:text-5xl font-extrabold text-white shadow-lg active:scale-[0.98] transition-transform disabled:opacity-60';
  return (
    <div className="bg-white rounded-2xl sm:rounded-3xl border-[3px] sm:border-4 p-4 sm:p-7" style={{ borderColor: NAVY }}>
      <div className="flex flex-col sm:flex-row items-center gap-6">
        <div className="flex-1 min-w-0 text-center sm:text-left">
          <div className="text-3xl sm:text-5xl font-extrabold leading-tight">
            {p.first} {p.last}
          </div>
          {p.place && <div className="text-xl sm:text-3xl text-gray-600 mt-1 sm:mt-2">{p.place}</div>}
        </div>
      </div>

      <div className="mt-4">
        {statusError ? (
          <p className="text-xl sm:text-3xl text-center font-bold text-amber-700">No internet connection. Please see the Registration Table.</p>
        ) : !status ? (
          <p className="text-2xl sm:text-3xl text-center text-gray-500 flex items-center justify-center gap-3 py-5 sm:py-7">
            <Loader2 className="w-9 h-9 animate-spin" /> One moment…
          </p>
        ) : isIn ? (
          <>
            <p className="text-lg sm:text-2xl text-center text-gray-600 mb-2 sm:mb-3">Checked in today at {timeOf(status.in_at!)}</p>
            <button type="button" disabled={acting} onClick={() => go('out')} className={bigBtn} style={{ background: RED }}>
              {spin('out') ? <Loader2 className="w-9 h-9 sm:w-12 sm:h-12 animate-spin" /> : <LogOut className="w-9 h-9 sm:w-12 sm:h-12" />} Check out
            </button>
          </>
        ) : status.see_table ? (
          <TableNotice why={status.see_table} />
        ) : (
          <>
            <p className="text-lg sm:text-2xl text-center text-gray-600 mb-2 sm:mb-3">
              {status.out_at ? `Checked out today at ${timeOf(status.out_at)}` : 'Not checked in yet today'}
            </p>
            <button type="button" disabled={acting} onClick={() => go('in')} className={bigBtn} style={{ background: GREEN }}>
              {spin('in') ? <Loader2 className="w-9 h-9 sm:w-12 sm:h-12 animate-spin" /> : <LogIn className="w-9 h-9 sm:w-12 sm:h-12" />} {status.out_at ? 'Check in again' : 'Check in'}
            </button>
            {/* Leaving but never checked in today (forgot, or missed at the desk): they can still
                check out; the confirmation asks them to stop by the table so their hours count. */}
            {!status.out_at && (
              <button
                type="button"
                disabled={acting}
                onClick={() => go('out')}
                className="mt-3 mx-auto flex items-center justify-center gap-2 sm:gap-3 px-6 sm:px-10 py-3 sm:py-3.5 rounded-2xl text-xl sm:text-3xl font-extrabold text-white shadow active:scale-95 transition-transform disabled:opacity-60"
                style={{ background: RED }}
              >
                {spin('out') ? <Loader2 className="w-6 h-6 sm:w-8 sm:h-8 animate-spin" /> : <LogOut className="w-6 h-6 sm:w-8 sm:h-8" />} Leaving? Check out
              </button>
            )}
          </>
        )}
      </div>
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="mt-3 mx-auto flex items-center gap-2 px-5 sm:px-8 py-2.5 sm:py-3 rounded-2xl border-[3px] bg-white text-lg sm:text-2xl font-bold active:scale-95 transition-transform"
          style={{ borderColor: NAVY, color: NAVY }}
        >
          <ArrowLeft className="w-5 h-5 sm:w-7 sm:h-7" /> Not me? Pick another name
        </button>
      )}
    </div>
  );
}

function TableNotice({ why }: { why: string | null }) {
  return (
    <div className="rounded-2xl sm:rounded-3xl bg-amber-50 border-[3px] sm:border-4 border-amber-300 p-4 sm:p-6 text-center">
      <AlertTriangle className="w-10 h-10 sm:w-14 sm:h-14 mx-auto text-amber-600" />
      <p className="text-2xl sm:text-4xl font-extrabold mt-2" style={{ color: NAVY }}>
        Please see the Registration Table
      </p>
      <p className="text-lg sm:text-2xl text-gray-700 mt-2">
        {why === 'payment' ? 'to finish checking in. There is a payment to take care of.' : 'to finish checking in.'}
      </p>
    </div>
  );
}

/** After Check in / Check out. Clears by itself after a few seconds. */
function Done({ outcome, onClose }: { outcome: Outcome; onClose: () => void }) {
  if (outcome.kind === 'table') return <TableNotice why={outcome.why} />;
  if (outcome.kind === 'error') {
    return (
      <div className="rounded-2xl sm:rounded-3xl bg-amber-50 border-[3px] sm:border-4 border-amber-300 p-5 sm:p-8 text-center">
        <AlertTriangle className="w-10 h-10 sm:w-14 sm:h-14 mx-auto text-amber-600" />
        <p className="text-xl sm:text-3xl font-bold mt-2">{outcome.text}</p>
      </div>
    );
  }
  const isIn = outcome.kind === 'in';
  return (
    <button type="button" onClick={onClose} className="w-full rounded-2xl sm:rounded-3xl border-[3px] sm:border-4 p-5 sm:p-8 text-center bg-white" style={{ borderColor: isIn ? GREEN : NAVY }}>
      <CheckCircle2 className="w-16 h-16 sm:w-24 sm:h-24 mx-auto" style={{ color: isIn ? GREEN : NAVY }} />
      <p className="text-3xl sm:text-5xl font-extrabold mt-2 sm:mt-3" style={{ color: NAVY }}>
        {isIn ? (outcome.already ? `You're already checked in, ${outcome.name}` : `You're checked in, ${outcome.name}!`) : `You're checked out, ${outcome.name}.`}
      </p>
      <p className="text-2xl sm:text-4xl text-gray-700 mt-2 sm:mt-3">
        {isIn ? (outcome.already ? `Since ${timeOf(outcome.at)}` : timeOf(outcome.at)) : `${timeOf(outcome.at)}. Thank you for coming!`}
      </p>
      {outcome.noCheckIn && (
        <p className="text-lg sm:text-2xl font-semibold text-amber-700 mt-3 sm:mt-4">
          We don&apos;t have your check-in today. Please stop by the Registration Table so your hours count.
        </p>
      )}
      {isIn && !outcome.already && <p className="text-xl sm:text-3xl font-bold mt-3 sm:mt-4" style={{ color: NAVY }}>Pick up your badge and remember to check out when you leave.</p>}
      {outcome.badge && (
        <div className="mt-4 sm:mt-5">
          <div className="text-lg sm:text-2xl font-bold tracking-widest text-gray-500">{outcome.badge.startsWith('#') ? 'YOUR BADGE' : 'WALK-IN'}</div>
          <div className="font-extrabold leading-none" style={{ color: RED, fontSize: 'clamp(4.5rem, 16vw, 8rem)' }}>
            {outcome.badge.replace(/^Walk-in /, '')}
          </div>
        </div>
      )}
    </button>
  );
}

function Welcome() {
  return (
    <div className="text-center pt-4">
      <p className="text-2xl sm:text-4xl font-extrabold" style={{ color: NAVY }}>
        Type your last name or badge number
      </p>
      <p className="text-xl sm:text-3xl text-gray-600 mt-2 sm:mt-3">to check in or check out.</p>
    </div>
  );
}

/** No match: send them to the desk to sign up. */
function NotFound({ byNumber }: { byNumber?: boolean }) {
  return (
    <div className="text-center pt-6">
      <p className="text-2xl sm:text-4xl font-bold" style={{ color: NAVY }}>
        {byNumber ? 'No badge with that number.' : <>Can&apos;t find your name?</>}
      </p>
      <p className="text-xl sm:text-3xl text-gray-700 mt-2 sm:mt-3">
        {byNumber ? 'Try your last name, or ' : 'Please '}go to the Registration Table{byNumber ? '.' : ' to sign up.'}
      </p>
    </div>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-[100dvh] bg-gray-50 text-gray-900">
      <header className="px-6 py-4 text-white" style={{ background: NAVY }}>
        <h1 className="text-3xl font-extrabold tracking-wide">CHECK IN · CHECK OUT</h1>
      </header>
      <div className="px-6">{children}</div>
    </div>
  );
}

/** The walk-in sign-up QR code, next to Register, so walk-ins can sign up on their own phone. */
function SignupQr({ courseId }: { courseId: string }) {
  const { src } = useSignupQr(courseId);
  if (!src) return null;
  return (
    <div className="hidden sm:flex items-center gap-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="Sign-up QR code" className="w-[76px] h-[76px] rounded-lg bg-white p-1" />
      <span className="text-sm font-semibold leading-tight">
        Or scan to
        <br />
        register on
        <br />
        your phone
      </span>
    </div>
  );
}
