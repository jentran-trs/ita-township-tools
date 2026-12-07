"use client";

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Maximize, Minimize, RotateCcw, Trophy, Volume2, VolumeX, X } from 'lucide-react';
import { easternDate } from '@/lib/badges/attendance';
import { badgeNumberLabel } from '@/lib/badges/badge-numbers';
import { townshipLabel } from '@/lib/certificates/township';

// Prize drawing for the projector: badge numbers and names roll, slow down and
// land on a winner, with confetti. Winners are remembered on this computer and
// left out of later draws.

const NAVY = '#1B2E5B';
const RED = '#C1272D';
const GOLD = '#D4A537';

type Person = { id: string; badge: string; name: string; place: string; inDates: string[]; cancelled: boolean };
type Winner = { id: string; badge: string; name: string; at: string };
type Pool = 'today' | 'event' | 'all';

const winnersKey = (courseId: string) => `tt_raffle_${courseId}`;
const loadWinners = (courseId: string): Winner[] => {
  try {
    return JSON.parse(localStorage.getItem(winnersKey(courseId)) || '[]');
  } catch {
    return [];
  }
};
const saveWinners = (courseId: string, w: Winner[]) => {
  try {
    localStorage.setItem(winnersKey(courseId), JSON.stringify(w));
  } catch {}
};

const randomInt = (n: number) => {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] % n;
};

function toPerson(r: any): Person {
  const place =
    [townshipLabel(r.township), r.county ? `${r.county} County` : null].filter(Boolean).join(', ') || r.organization || '';
  return {
    id: r.id,
    badge: badgeNumberLabel(r),
    name: `${r.first_name} ${r.last_name}`.trim(),
    place,
    inDates: (r.attendance?.days || []).filter((d: any) => d.checkIn).map((d: any) => d.date),
    cancelled: !!r.cancelled_at,
  };
}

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

export function RaffleClient({ courseId, eventName, dates }: { courseId: string; eventName: string; dates: string }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [days, setDays] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pool, setPool] = useState<Pool | null>(null);
  const [winners, setWinners] = useState<Winner[]>([]);
  const [phase, setPhase] = useState<'idle' | 'spinning' | 'won'>('idle');
  const [shown, setShown] = useState<Person | null>(null);
  const [step, setStep] = useState(0);
  const [sound, setSound] = useState(true);
  const [full, setFull] = useState(false);
  const confetti = useRef<HTMLCanvasElement>(null);
  const today = easternDate();

  useEffect(() => setWinners(loadWinners(courseId)), [courseId]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/certificates/courses/${courseId}/attendance`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not load the attendee list');
      setPeople((json.rows || []).map(toPerson));
      setDays(json.days || []);
      setErr(null);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [courseId]);
  useEffect(() => {
    load();
  }, [load]);

  const winnerIds = useMemo(() => new Set(winners.map((w) => w.id)), [winners]);
  const pools = useMemo(() => {
    const list = (people || []).filter((p) => !winnerIds.has(p.id));
    return {
      today: list.filter((p) => p.inDates.includes(today)),
      event: list.filter((p) => p.inDates.length > 0),
      all: list.filter((p) => !p.cancelled || p.inDates.length > 0),
    } as Record<Pool, Person[]>;
  }, [people, winnerIds, today]);
  const isEventDay = days.includes(today);

  // Start on the people actually in the room.
  useEffect(() => {
    if (pool || !people) return;
    setPool(isEventDay && pools.today.length ? 'today' : pools.event.length ? 'event' : 'all');
  }, [people, pool, pools, isEventDay]);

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
        const w: Winner = { id: winner.id, badge: winner.badge, name: winner.name, at: new Date().toISOString() };
        setWinners((prev) => {
          const list = [...prev, w];
          saveWinners(courseId, list);
          return list;
        });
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
  }, [phase, current, sound, courseId]);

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
    const list = winners.filter((w) => w.id !== id);
    setWinners(list);
    saveWinners(courseId, list);
  };
  const clearWinners = () => {
    if (!confirm('Clear the winners list? Everyone can win again.')) return;
    setWinners([]);
    saveWinners(courseId, []);
    setPhase('idle');
    setShown(null);
  };

  const poolLabel: Record<Pool, string> = {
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
              <span key={w.id} className="group inline-flex items-center gap-2 bg-white/10 rounded-full pl-3 pr-1.5 py-1 text-lg">
                <span className="font-bold text-red-300">{w.badge}</span> {w.name}
                <button type="button" onClick={() => removeWinner(w.id)} title="Take off the winners list (can win again)" className="opacity-40 group-hover:opacity-100 hover:bg-white/20 rounded-full p-0.5">
                  <X className="w-4 h-4" />
                </button>
              </span>
            ))}
          </div>
        </section>
      )}

      {/* Controls (small, for whoever runs it) */}
      <footer className="flex flex-wrap items-center gap-2 px-8 pb-5 text-sm">
        <Link href={`/admin/certificates/${courseId}`} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20">
          <ArrowLeft className="w-4 h-4" /> Back
        </Link>
        <span className="ml-2 opacity-70">Draw from:</span>
        {(['today', 'event', 'all'] as Pool[])
          .filter((k) => k !== 'today' || isEventDay)
          .map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setPool(k)}
              disabled={phase === 'spinning'}
              className={`px-3 py-1.5 rounded-lg font-semibold ${pool === k ? 'bg-white text-[#1B2E5B]' : 'bg-white/10 hover:bg-white/20'}`}
            >
              {poolLabel[k]} ({pools[k].length})
            </button>
          ))}
        <span className="flex-1" />
        <span className="opacity-60 hidden md:inline">Space or Enter draws · winners can&apos;t win twice</span>
        <button type="button" onClick={load} disabled={loading} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20" title="Get the latest check-ins">
          <RotateCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh list
        </button>
        {winners.length > 0 && (
          <button type="button" onClick={clearWinners} className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20">
            Clear winners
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
