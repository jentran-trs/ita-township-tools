"use client";

import { useCallback, useEffect, useState } from 'react';
import { RaffleClient } from '@/app/admin/certificates/[courseId]/raffle/RaffleClient';

type Info = { name: string; dates: string; scanning_open: boolean };

export function RaffleAccess({ courseId }: { courseId: string }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [phase, setPhase] = useState<'loading' | 'pin' | 'ready' | 'closed' | 'notfound'>('loading');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Unlocked on this computer already (cookie), or the superadmin?
  const check = useCallback(async () => {
    const res = await fetch(`/api/scan/${courseId}/raffle`, { cache: 'no-store', credentials: 'same-origin' });
    return res.ok;
  }, [courseId]);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/scan/${courseId}`, { cache: 'no-store' });
        if (res.status === 404) return setPhase('notfound');
        const i: Info = await res.json();
        setInfo(i);
        if (await check()) return setPhase('ready');
        setPhase(i.scanning_open ? 'pin' : 'closed');
      } catch {
        setPhase('pin');
        setError('No internet connection');
      }
    })();
  }, [courseId, check]);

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
      setPhase('ready');
    } catch (err: any) {
      setError(err.message === 'Failed to fetch' ? 'No internet connection' : err.message);
    } finally {
      setBusy(false);
    }
  };

  if (phase === 'ready' && info) return <RaffleClient courseId={courseId} eventName={info.name} dates={info.dates} />;

  return (
    <div className="fixed inset-0 z-[60] bg-[#1B2E5B] text-white flex flex-col items-center justify-center p-6 text-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/ita-logo.png" alt="" className="h-20 w-20 rounded-full bg-white p-1 mb-4" />
      <div className="text-sm uppercase tracking-widest opacity-80">Prize drawing</div>
      {info && <h1 className="text-3xl font-bold mt-1">{info.name}</h1>}
      {info?.dates && <div className="opacity-90 mt-1">{info.dates}</div>}
      <div className="mt-8 w-full max-w-sm">
        {phase === 'loading' && <p className="opacity-80">Loading…</p>}
        {phase === 'notfound' && <p>Event not found. Check the link with ITA.</p>}
        {phase === 'closed' && <p>The raffle isn&apos;t open for this event yet. Please check with ITA.</p>}
        {phase === 'pin' && (
          <form onSubmit={unlock} className="space-y-3">
            <p className="opacity-90">Enter the event PIN from ITA.</p>
            <input
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
              inputMode="numeric"
              autoFocus
              placeholder="PIN"
              className="w-full text-center text-3xl tracking-[0.4em] px-4 py-3 rounded-xl text-gray-900"
            />
            {error && <p className="text-red-200">{error}</p>}
            <button type="submit" disabled={busy || pin.length < 4} className="w-full py-3 rounded-xl bg-[#D4A537] text-[#1B2E5B] text-xl font-bold disabled:opacity-60">
              {busy ? 'Checking…' : 'Open the raffle'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
