"use client";

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Maximize, Minimize, RotateCcw, Trophy, Volume2, VolumeX, X } from 'lucide-react';
import { easternDate } from '@/lib/badges/attendance';
import type { RaffleMark, RafflePerson } from '@/lib/badges/raffle';

// Prize drawing for the projector: badge numbers and names roll, slow down and
// land on a winner, with confetti. Entries (scanner Raffle mode) and winners are
// saved on the server (v59), so any computer with the link shows the same list,
// and winners are left out of later draws.

const NAVY = '#1B2E5B';
const RED = '#C1272D';
const GOLD = '#D4A537';

type Person = RafflePerson;
type Pool = 'entries' | 'today' | 'event' | 'all';

const randomInt = (n: number) => {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] % n;
};

/* ── Sound (no files: short tones from the browser) ── */
let audio: AudioContext | null = null;
function tone(freq: number, start: number, dur: number, type: OscillatorType, vol: number) {
  if (!audio) audio = new (window.AudioContext || (window as any).webkitAudioContext)();
  const t = audio.currentTime + start;
  const o = audio.createOscillator();
  const g = audio.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(audio.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}
const tick = () => tone(1400, 0, 0.03, 'square', 0.04);
const fanfare = () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.12, i === 3 ? 0.9 : 0.25, 'triangle', 0.18));

/* ── Confetti ── */
function burst(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = (canvas.width = window.innerWidth);
  const H = (canvas.height = window.innerHeight);
  const colors = [GOLD, RED, '#ffffff', '#5B8DEF', '#F2D27A'];
  const parts = Array.from({ length: 260 }, (_, i) => {
    const fromLeft = i % 2 === 0;
    const angle = (fromLeft ? -60 : -120) * (Math.PI / 180) + (Math.random() - 0.5) * 0.9;
    const speed = 12 + Math.random() * 14;
    return {
      x: fromLeft ? 0 : W,
      y: H * 0.85,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      w: 8 + Math.random() * 8,
      h: 5 + Math.random() * 6,
      r: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.4,
      c: colors[i % colors.length],
    };
  });
  const startAt = performance.now();
  const frame = (now: number) => {
    const t = now - startAt;
    ctx.clearRect(0, 0, W, H);
    for (const p of parts) {
      p.vy += 0.32;
      p.vx *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.r += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.r);
      ctx.globalAlpha = Math.max(0, 1 - t / 5000);
      ctx.fillStyle = p.c;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)));
      ctx.restore();
    }
    if (t < 5000) requestAnimationFrame(frame);
    else ctx.clearRect(0, 0, W, H);
  };
  requestAnimationFrame(frame);
}

export function RaffleClient({ courseId, eventName, dates, backHref }: { courseId: string; eventName: string; dates: string; backHref?: string }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [days, setDays] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pool, setPool] = useState<Pool | null>(null);
  const [winners, setWinners] = useState<RaffleMark[]>([]);
  const [entries, setEntries] = useState<RaffleMark[]>([]);
  // A new raffle entry from the scanner, shown briefly on the screen.
  const [toast, setToast] = useState<{ text: string; at: number } | null>(null);
  const poolPicked = useRef(false);
  const [phase, setPhase] = useState<'idle' | 'spinning' | 'won'>('idle');
  const [shown, setShown] = useState<Person | null>(null);
  const [step, setStep] = useState(0);
  const [sound, setSound] = useState(true);
  const [full, setFull] = useState(false);
  const confetti = useRef<HTMLCanvasElement>(null);
  const today = easternDate();

  const api = `/api/scan/${courseId}/raffle`;
  const peopleRef = useRef<Person[] | null>(null);
  peopleRef.current = people;
  const entryIds = useRef<Set<string> | null>(null);

  const applyState = useCallback((json: { entries: RaffleMark[]; winners: RaffleMark[] }) => {
    const list = peopleRef.current;
    // Announce people entered since the last look (not on the first load).
    if (entryIds.current && list) {
      const fresh = json.entries.filter((e) => !entryIds.current!.has(e.registrant_id));
      const names = fresh.map((e) => list.find((p) => p.id === e.registrant_id)?.name).filter(Boolean);
      if (names.length) setToast({ text: names.length > 2 ? `${names.length} more people entered!` : `${names.join(' & ')} entered!`, at: Date.now() });
    }
    entryIds.current = new Set(json.entries.map((e) => e.registrant_id));
    setEntries(json.entries);
    setWinners(json.winners);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${api}?people=1`, { cache: 'no-store', credentials: 'same-origin' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not load the attendee list');
      peopleRef.current = json.people;
      setPeople(json.people);
      setDays(json.days || []);
      applyState(json);
      setErr(null);
    } catch (e: any) {
      setErr(e.message === 'Failed to fetch' ? 'No internet connection' : e.message);
    } finally {
      setLoading(false);
    }
  }, [api, applyState]);
  useEffect(() => {
    load();
  }, [load]);

  // New entries from the scanner show up within a few seconds; the full list
  // (new check-ins, walk-ins) every minute.
  useEffect(() => {
    let n = 0;
    const t = setInterval(async () => {
      if (++n % 8 === 0) return load();
      try {
        const res = await fetch(api, { cache: 'no-store', credentials: 'same-origin' });
        if (!res.ok) return;
        const json = await res.json();
        const known = new Set((peopleRef.current || []).map((p) => p.id));
        if (json.entries.some((e: RaffleMark) => !known.has(e.registrant_id))) return load();
        applyState(json);
      } catch {}
    }, 7500);
    return () => clearInterval(t);
  }, [api, applyState, load]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const post = useCallback(
    async (body: Record<string, unknown>) => {
      const res = await fetch(api, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, by: 'Raffle screen' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save');
      return json;
    },
    [api]
  );

  const winnerIds = useMemo(() => new Set(winners.map((w) => w.registrant_id)), [winners]);
  const enteredIds = useMemo(() => new Set(entries.map((e) => e.registrant_id)), [entries]);
  const pools = useMemo(() => {
    const list = (people || []).filter((p) => !winnerIds.has(p.id));
    return {
      entries: list.filter((p) => enteredIds.has(p.id)),
      today: list.filter((p) => p.inDates.includes(today)),
      event: list.filter((p) => p.inDates.length > 0),
      all: list.filter((p) => !p.cancelled || p.inDates.length > 0),
    } as Record<Pool, Person[]>;
  }, [people, winnerIds, enteredIds, today]);
  const isEventDay = days.includes(today);

  // Start on the raffle entries, else the people actually in the room, until someone picks.
  useEffect(() => {
    if (poolPicked.current || !people) return;
    setPool(entries.length ? 'entries' : isEventDay && pools.today.length ? 'today' : pools.event.length ? 'event' : 'all');
  }, [people, entries.length, pools, isEventDay]);
  const pickPool = (k: Pool) => {
    poolPicked.current = true;
    setPool(k);
  };

  const current = pool ? pools[pool] : [];

  const draw = useCallback(() => {
    if (phase === 'spinning' || current.length === 0) return;
    const winner = current[randomInt(current.length)];
    setPhase('spinning');
    // Fast at first, slowing down to a stop on the winner (about 5 seconds).
    const delays: number[] = [];
    for (let d = 40; d < 520; d *= 1.075) delays.push(d);
    let i = 0;
    let last = '';
    const next = () => {
      if (i >= delays.length) {
        setShown(winner);
        setStep((s) => s + 1);
        setPhase('won');
        if (sound) fanfare();
        if (confetti.current) burst(confetti.current);
        setWinners((prev) => [...prev, { registrant_id: winner.id, at: new Date().toISOString(), by: 'Raffle screen' }]);
        post({ action: 'win', registrant_id: winner.id }).catch((e) => setErr(`Winner not saved: ${e.message}`));
        return;
      }
      // Anyone in the pool except whoever is showing now (the winner too: it's all random to the room).
      let p = current[randomInt(current.length)];
      if (current.length > 1) while (p.id === last) p = current[randomInt(current.length)];
      last = p.id;
      setShown(p);
      setStep((s) => s + 1);
      if (sound) tick();
      setTimeout(next, delays[i++]);
    };
    next();
  }, [phase, current, sound, post]);

  // Space or Enter draws, so a clicker or keyboard works from the podium.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === ' ' || e.key === 'Enter') && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        draw();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draw]);

  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const toggleFull = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());

  const removeWinner = (id: string) => {
    setWinners((list) => list.filter((w) => w.registrant_id !== id));
    post({ action: 'unwin', registrant_id: id }).catch((e) => setErr(e.message));
  };
  const clearWinners = () => {
    if (!confirm('Clear the winners list? Everyone can win again.')) return;
    setWinners([]);
    post({ action: 'clear_winners' }).catch((e) => setErr(e.message));
    setPhase('idle');
    setShown(null);
  };
  // E.g. after a test run before the event: nobody is in the raffle until entered again.
  const clearEntries = () => {
    if (!confirm(`Clear all ${entries.length} raffle entries? People will need to be entered again from the scanner.`)) return;
    entryIds.current = new Set();
    setEntries([]);
    post({ action: 'clear_entries' }).catch((e) => setErr(e.message));
  };
  const personOf = (id: string) => (people || []).find((p) => p.id === id);

  const poolLabel: Record<Pool, string> = {
    entries: 'Raffle entries',
    today: 'Checked in today',
    event: 'Checked in at this event',
    all: 'Everyone registered',
  };

  return (
    <div className="fixed inset-0 z-[60] flex flex-col text-white overflow-hidden" style={{ background: `radial-gradient(ellipse at top, #2a4580 0%, ${NAVY} 55%, #0f1a36 100%)` }}>
      <style>{`
        @keyframes raffle-roll { from { transform: translateY(-40%); opacity: .2; filter: blur(3px) } to { transform: translateY(0); opacity: 1; filter: blur(0) } }
        @keyframes raffle-win { 0% { transform: scale(.85) } 55% { transform: scale(1.08) } 100% { transform: scale(1) } }
        @keyframes raffle-glow { 0%,100% { box-shadow: 0 0 40px 6px rgba(212,165,55,.55) } 50% { box-shadow: 0 0 90px 22px rgba(212,165,55,.9) } }
        @keyframes raffle-pulse { 0%,100% { transform: scale(1) } 50% { transform: scale(1.04) } }
      `}</style>
      <canvas ref={confetti} className="pointer-events-none fixed inset-0 z-[70]" />
      {toast && (
        <div key={toast.at} className="fixed top-28 left-1/2 -translate-x-1/2 z-[65] px-6 py-3 rounded-full bg-white text-2xl font-bold shadow-2xl" style={{ color: NAVY, animation: 'raffle-win .5s ease-out' }}>
          🎟️ {toast.text}
        </div>
      )}

      {/* Header */}
      <header className="flex items-center gap-4 px-8 pt-6">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/ita-logo.png" alt="" className="h-16 w-16 rounded-full bg-white p-1" />
        <div className="flex-1 min-w-0">
          <div className="text-3xl font-extrabold tracking-tight truncate">{eventName}</div>
          <div className="text-xl font-semibold" style={{ color: GOLD }}>
            {dates}
          </div>
        </div>
        <div className="text-right">
          <div className="text-5xl font-black tracking-wide" style={{ color: GOLD }}>
            PRIZE DRAWING
          </div>
        </div>
      </header>

      {/* Stage */}
      <main className="flex-1 min-h-0 flex flex-col items-center justify-center px-8">
        <div className="h-20 flex items-end">
          {phase === 'won' && (
            <div className="flex items-center gap-4 text-6xl font-black tracking-widest" style={{ color: GOLD, animation: 'raffle-pulse 1.2s ease-in-out infinite' }}>
              <Trophy className="w-14 h-14" /> WINNER! <Trophy className="w-14 h-14" />
            </div>
          )}
        </div>
        <div
          key={phase === 'won' ? 'won' : 'card'}
          className="mt-6 w-full max-w-5xl bg-white rounded-[2.5rem] px-10 py-12 text-center"
          style={phase === 'won' ? { animation: 'raffle-win .6s ease-out, raffle-glow 1.6s ease-in-out .6s infinite' } : { boxShadow: '0 20px 60px rgba(0,0,0,.35)' }}
        >
          {shown ? (
            <div key={step} style={phase === 'spinning' ? { animation: 'raffle-roll .12s ease-out' } : undefined}>
              <div className="font-black leading-none tabular-nums" style={{ color: RED, fontSize: 'clamp(5rem, 14vw, 12rem)' }}>
                {shown.badge || '—'}
              </div>
              <div className="mt-6 font-extrabold leading-tight" style={{ color: NAVY, fontSize: 'clamp(2.5rem, 6vw, 5.5rem)' }}>
                {shown.name}
              </div>
              <div className="mt-3 text-3xl text-gray-500 font-semibold min-h-[2.5rem]">{phase === 'won' ? shown.place : ''}</div>
            </div>
          ) : (
            <div className="py-10">
              <div className="font-black leading-none" style={{ color: RED, fontSize: 'clamp(5rem, 14vw, 12rem)' }}>
                ?
              </div>
              <div className="mt-6 text-5xl font-extrabold" style={{ color: NAVY }}>
                Who will win?
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={draw}
          disabled={phase === 'spinning' || current.length === 0}
          title="Space or Enter also draws. Winners can't win twice."
          className="mt-10 px-14 py-5 rounded-full text-4xl font-black text-[#1B2E5B] shadow-2xl active:scale-95 transition-transform disabled:opacity-50"
          style={{ background: `linear-gradient(180deg, #F2D27A, ${GOLD})` }}
        >
          {phase === 'spinning' ? 'Drawing…' : phase === 'won' ? 'Draw again' : 'Draw a winner'}
        </button>
        {err && <p className="mt-4 text-xl text-red-200">{err}</p>}
      </main>

      {/* Winners so far */}
      {winners.length > 0 && (
        <section className="px-8 pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-lg font-bold mr-1" style={{ color: GOLD }}>
              Winners:
            </span>
            {winners.map((w) => (
              <span key={w.registrant_id} className="group inline-flex items-center gap-2 bg-white/10 rounded-full pl-3 pr-1.5 py-1 text-lg">
                <span className="font-bold text-red-300">{personOf(w.registrant_id)?.badge}</span> {personOf(w.registrant_id)?.name || 'Someone'}
                <button type="button" onClick={() => removeWinner(w.registrant_id)} title="Take off the winners list (can win again)" className="opacity-40 group-hover:opacity-100 hover:bg-white/20 rounded-full p-0.5">
                  <X className="w-4 h-4" />
                </button>
              </span>
            ))}
          </div>
        </section>
      )}

      {/* Controls (small, for whoever runs it) */}
      <footer className="flex flex-wrap items-center gap-2 px-8 pb-5 text-sm">
        {backHref && (
          <Link href={backHref} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20">
            <ArrowLeft className="w-4 h-4" /> Back
          </Link>
        )}
        <span className="ml-2 opacity-70">Draw from:</span>
        {(['entries', 'today', 'event', 'all'] as Pool[])
          .filter((k) => (k !== 'today' || isEventDay) && (k !== 'entries' || entries.length > 0 || pool === 'entries'))
          .map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => pickPool(k)}
              disabled={phase === 'spinning'}
              className={`px-3 py-1.5 rounded-lg font-semibold ${pool === k ? 'bg-white text-[#1B2E5B]' : 'bg-white/10 hover:bg-white/20'}`}
            >
              {poolLabel[k]} ({pools[k].length})
            </button>
          ))}
        <span className="flex-1" />
        <button type="button" onClick={load} disabled={loading} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20" title="Get the latest check-ins">
          <RotateCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh list
        </button>
        {winners.length > 0 && (
          <button type="button" onClick={clearWinners} className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20">
            Clear winners
          </button>
        )}
        {entries.length > 0 && (
          <button type="button" onClick={clearEntries} className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20">
            Clear entries
          </button>
        )}
        <button type="button" onClick={() => setSound(!sound)} className="p-2 rounded-lg bg-white/10 hover:bg-white/20" title={sound ? 'Sound on' : 'Sound off'}>
          {sound ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
        </button>
        <button type="button" onClick={toggleFull} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20">
          {full ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />} {full ? 'Exit full screen' : 'Full screen'}
        </button>
      </footer>
    </div>
  );
}
