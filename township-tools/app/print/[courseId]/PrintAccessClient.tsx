"use client";

import { useCallback, useEffect, useState } from 'react';
import { BadgePrintClient } from '@/app/admin/certificates/[courseId]/badges/print/BadgePrintClient';
import type { BadgeData, BadgeEvent } from '@/components/badges/Badge';
import { eventKeyFromPage, unlockEvent } from '@/lib/badges/event-access-client';

type Info = { name: string; dates: string; times: string | null; scanning_open: boolean };
// Loading a long list: first the list itself, then the QR codes, drawn here a few at a time.
type Progress = { step: 'list' | 'qr'; done: number; total: number };

export function PrintAccessClient({ courseId }: { courseId: string }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [data, setData] = useState<{ event: BadgeEvent; badges: BadgeData[] } | null>(null);
  const [phase, setPhase] = useState<'loading' | 'pin' | 'link' | 'ready' | 'closed' | 'notfound'>('loading');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  // A link like /print/<id>?from=251&to=260 prints only those badge numbers.
  const [rangeQuery] = useState(() => {
    if (typeof window === 'undefined') return '';
    const q = new URLSearchParams(window.location.search);
    const p = new URLSearchParams();
    if (q.get('from')) p.set('from', q.get('from')!);
    if (q.get('to')) p.set('to', q.get('to')!);
    return p.toString() ? `?${p}` : '';
  });

  // Already unlocked on this computer (cookie)? Load straight away.
  const loadBadges = useCallback(async (): Promise<boolean> => {
    setProgress({ step: 'list', done: 0, total: 0 });
    try {
      const q = new URLSearchParams(rangeQuery);
      q.set('qr', 'client');
      const res = await fetch(`/api/scan/${courseId}/badges?${q}`, { cache: 'no-store', credentials: 'same-origin' });
      if (!res.ok) return false;
      const json: { event: BadgeEvent; badges: BadgeData[] } = await res.json();
      // Draw the QR codes in small batches so the bar can move between them.
      const QRCode = (await import('qrcode')).default;
      const total = json.badges.length;
      setProgress({ step: 'qr', done: 0, total });
      const badges: BadgeData[] = [];
      for (let i = 0; i < total; i++) {
        const b = json.badges[i];
        badges.push(
          b.badgeToken && !b.qrSrc
            ? { ...b, qrSrc: await QRCode.toDataURL(b.badgeToken, { margin: 0, width: 480, errorCorrectionLevel: 'M' }) }
            : b
        );
        if (i % 10 === 9 || i === total - 1) {
          setProgress({ step: 'qr', done: i + 1, total });
          await new Promise((done) => setTimeout(done, 0));
        }
      }
      setData({ event: json.event, badges });
      setPhase('ready');
      return true;
    } finally {
      setProgress(null);
    }
  }, [courseId, rangeQuery]);

  useEffect(() => {
    // Opened from the event link: keep its key on this computer, out of the address bar.
    eventKeyFromPage(courseId);
    (async () => {
      try {
        const res = await fetch(`/api/scan/${courseId}`, { cache: 'no-store' });
        if (res.status === 404) return setPhase('notfound');
        const i: Info = await res.json();
        setInfo(i);
        if (!i.scanning_open) return setPhase('closed');
        if (await loadBadges()) return;
        // Not unlocked yet: the event link's key opens it when there's no PIN.
        const u = await unlockEvent(courseId);
        if (u === 'ok' && (await loadBadges())) return;
        setPhase(u === 'link' ? 'link' : 'pin');
      } catch {
        setPhase('pin');
        setError('No internet connection');
      }
    })();
  }, [courseId, loadBadges]);

  const unlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/scan/${courseId}/unlock`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not unlock');
      if (!(await loadBadges())) throw new Error('Unlocked, but the badges did not load. Please try again.');
    } catch (err: any) {
      setError(err.message === 'Failed to fetch' ? 'No internet connection' : err.message);
    } finally {
      setBusy(false);
    }
  };

  if (phase === 'ready' && data) return <BadgePrintClient courseId={courseId} badges={data.badges} event={data.event} filesApi={`/api/scan/${courseId}/files`} printedApi={`/api/scan/${courseId}/badges`} range={(() => { const q = new URLSearchParams(rangeQuery); const f = parseInt(q.get('from') || '', 10) || null; const t = parseInt(q.get('to') || '', 10) || null; return f || t ? { from: f, to: t } : undefined; })()} />;

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <header className="bg-[#1B2E5B] text-white px-5 py-5">
        <div className="text-xs uppercase tracking-wide opacity-80">ITA name badges</div>
        {info && <h1 className="text-xl font-bold leading-tight mt-1">{info.name}</h1>}
        {info && <div className="text-sm opacity-90 mt-0.5">{[info.dates, info.times].filter(Boolean).join(' · ')}</div>}
      </header>
      <main className="max-w-md mx-auto px-5 py-8">
        {progress ? (
          <LoadingBar progress={progress} />
        ) : (
          phase === 'loading' && <p className="text-center text-gray-500">Loading…</p>
        )}
        {phase === 'notfound' && <p className="text-center">Event not found. Check the link with ITA.</p>}
        {phase === 'closed' && <p className="text-center">Badges aren&apos;t available for this event yet. Please check with ITA.</p>}
        {phase === 'link' && <p className="text-center">Open this page from the event link ITA sent you.</p>}
        {phase === 'pin' && !progress && (
          <form onSubmit={unlock} className="space-y-4">
            <p className="text-gray-700">Enter the event PIN from ITA to print the badges.</p>
            <input
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={8}
              autoFocus
              placeholder="••••"
              aria-label="Event PIN"
              className="w-full text-2xl tracking-widest text-center px-4 py-3 border border-gray-300 rounded-xl bg-white"
            />
            {error && <p className="text-red-600 text-sm">{error}</p>}
            <button type="submit" disabled={busy || !pin} className="w-full py-3.5 text-lg font-semibold bg-[#1B2E5B] text-white rounded-xl disabled:opacity-50">
              {busy ? 'Opening…' : 'Open badges'}
            </button>
          </form>
        )}
      </main>
    </div>
  );
}

/** Shows how far the badges have loaded, so a long list doesn't look frozen. */
function LoadingBar({ progress }: { progress: Progress }) {
  const pct = progress.step === 'qr' && progress.total ? Math.round((progress.done / progress.total) * 100) : null;
  return (
    <div className="space-y-3" role="status" aria-live="polite">
      <p className="text-lg font-semibold text-gray-900">
        {progress.step === 'list'
          ? 'Getting the badge list…'
          : `Preparing badges: ${progress.done} of ${progress.total}`}
      </p>
      <div className="h-3 w-full bg-gray-200 rounded-full overflow-hidden">
        {pct === null ? (
          <div className="h-full w-1/3 bg-[#1B2E5B] rounded-full animate-[tt-slide_1.2s_ease-in-out_infinite]" />
        ) : (
          <div className="h-full bg-[#1B2E5B] rounded-full transition-[width] duration-200" style={{ width: `${pct}%` }} />
        )}
      </div>
      <p className="text-sm text-gray-500">
        {pct === null ? 'This can take a little while for a long list.' : `${pct}% · Please keep this page open.`}
      </p>
      <style>{`@keyframes tt-slide { 0% { transform: translateX(-100%); } 100% { transform: translateX(300%); } }`}</style>
    </div>
  );
}
