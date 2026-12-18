"use client";

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Download, Printer, QrCode, ScanLine, Tablet, X } from 'lucide-react';
import { eventKeyFromPage, unlockEvent, withEventKey } from '@/lib/badges/event-access-client';
import { useSignupQr } from '@/app/scan/[courseId]/signup-qr';

type Info = { name: string; dates: string; times: string | null; scanning_open: boolean; has_pin?: boolean };
const NAVY = '#1B2E5B';

export function EventHomeClient({ courseId }: { courseId: string }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [phase, setPhase] = useState<'loading' | 'pin' | 'link' | 'ready' | 'closed' | 'notfound' | 'offline'>('loading');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qrOpen, setQrOpen] = useState(false);

  // Unlocked on this device already? (Any staff API answers once it is.)
  const unlocked = useCallback(async () => {
    const res = await fetch(`/api/scan/${courseId}/register-link`, { cache: 'no-store', credentials: 'same-origin' });
    return res.ok;
  }, [courseId]);

  useEffect(() => {
    eventKeyFromPage(courseId);
    (async () => {
      try {
        const res = await fetch(`/api/scan/${courseId}`, { cache: 'no-store' });
        if (res.status === 404) return setPhase('notfound');
        const i: Info = await res.json();
        setInfo(i);
        if (!i.scanning_open) return setPhase('closed');
        if (await unlocked()) return setPhase('ready');
        const u = await unlockEvent(courseId);
        if (u === 'ok') return setPhase('ready');
        setPhase(u === 'link' ? 'link' : u === 'offline' ? 'offline' : 'pin');
      } catch {
        setPhase('offline');
      }
    })();
  }, [courseId, unlocked]);

  const submitPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const u = await unlockEvent(courseId, pin);
    setBusy(false);
    if (u === 'ok') return setPhase('ready');
    setError(typeof u === 'object' ? u.error : u === 'offline' ? 'No internet connection' : 'Could not open this event');
  };

  const tiles = [
    {
      href: `/scan/${courseId}`,
      icon: <ScanLine className="w-8 h-8" />,
      title: 'Check-in desk',
      text: 'On a phone: scan badges in and out, take payments, sign up walk-ins.',
    },
    {
      href: `/scan/${courseId}/find`,
      icon: <Tablet className="w-8 h-8" />,
      title: 'Self check-in tablet',
      text: 'On a tablet at the door: attendees type their name or badge number to check in and out.',
    },
    {
      href: `/print/${courseId}`,
      icon: <Printer className="w-8 h-8" />,
      title: 'Print badges & files',
      text: 'On a computer: print the name badges and the files ITA added.',
    },
  ];

  return (
    <div className="min-h-[100dvh] bg-gray-50 text-gray-900">
      <header className="text-white px-5 py-6" style={{ background: NAVY }}>
        <div className="max-w-3xl mx-auto flex items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/badges/ita-logo.png" alt="ITA" className="h-14 w-14 flex-shrink-0 rounded-full bg-white object-contain" />
          <div className="min-w-0">
            <div className="text-xs uppercase tracking-widest opacity-80">ITA event</div>
            <h1 className="text-2xl font-bold leading-tight">{info?.name || ' '}</h1>
            {info && <div className="text-sm opacity-90 mt-0.5">{[info.dates, info.times].filter(Boolean).join(' · ')}</div>}
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-6">
        {phase === 'loading' && <p className="text-center text-gray-500 py-10">Loading…</p>}
        {phase === 'notfound' && <p className="text-center py-10">This event wasn&apos;t found. Check the link with ITA.</p>}
        {phase === 'closed' && <p className="text-center py-10">Check-in isn&apos;t turned on for this event yet. Please check with ITA.</p>}
        {phase === 'link' && <p className="text-center py-10">Please open the full event link ITA sent you.</p>}
        {phase === 'offline' && <p className="text-center py-10">No internet connection. Connect and reload this page.</p>}
        {phase === 'pin' && (
          <form onSubmit={submitPin} className="max-w-sm mx-auto space-y-3 py-6">
            <p className="text-gray-700">Enter the event PIN from ITA.</p>
            <input
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
              inputMode="numeric"
              autoFocus
              placeholder="••••"
              aria-label="Event PIN"
              className="w-full text-2xl tracking-widest text-center px-4 py-3 border border-gray-300 rounded-xl bg-white"
            />
            {error && <p className="text-red-600 text-sm">{error}</p>}
            <button type="submit" disabled={busy || pin.length < 4} className="w-full py-3.5 text-lg font-semibold text-white rounded-xl disabled:opacity-50" style={{ background: NAVY }}>
              {busy ? 'Opening…' : 'Open'}
            </button>
          </form>
        )}
        {phase === 'ready' && (
          <>
            <h2 className="text-lg font-semibold mb-3">What do you need to do?</h2>
            <div className="space-y-3">
              {tiles.map((t) => (
                <Link
                  key={t.href}
                  href={withEventKey(courseId, t.href)}
                  className="flex items-center gap-4 bg-white border border-gray-200 rounded-2xl p-4 hover:border-[#1B2E5B] hover:shadow-sm active:scale-[0.99] transition"
                >
                  <span className="flex-shrink-0 w-14 h-14 rounded-xl flex items-center justify-center text-white" style={{ background: NAVY }}>
                    {t.icon}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-lg font-bold">{t.title}</span>
                    <span className="block text-sm text-gray-600">{t.text}</span>
                  </span>
                  <ChevronRight className="w-6 h-6 text-gray-400 flex-shrink-0" />
                </Link>
              ))}
              <button
                type="button"
                onClick={() => setQrOpen(true)}
                className="w-full text-left flex items-center gap-4 bg-white border border-gray-200 rounded-2xl p-4 hover:border-[#1B2E5B] hover:shadow-sm active:scale-[0.99] transition"
              >
                <span className="flex-shrink-0 w-14 h-14 rounded-xl flex items-center justify-center text-white" style={{ background: NAVY }}>
                  <QrCode className="w-8 h-8" />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-lg font-bold">Walk-in sign-up QR code</span>
                  <span className="block text-sm text-gray-600">Walk-ins scan it and sign up on their own phone.</span>
                </span>
                <ChevronRight className="w-6 h-6 text-gray-400 flex-shrink-0" />
              </button>
            </div>
            <p className="text-xs text-gray-500 mt-6">
              This link is for ITA staff and the event team. Please don&apos;t share it with attendees.
            </p>
          </>
        )}
      </main>
      {qrOpen && <SignupQr courseId={courseId} eventName={info?.name || ''} onClose={() => setQrOpen(false)} />}
    </div>
  );
}

function SignupQr({ courseId, eventName, onClose }: { courseId: string; eventName: string; onClose: () => void }) {
  const { src, error } = useSignupQr(courseId);
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl p-6 w-full max-w-sm text-center space-y-3" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-end -mt-2 -mr-2">
          <button type="button" onClick={onClose} aria-label="Close" className="p-2 rounded-lg hover:bg-gray-100">
            <X className="w-5 h-5" />
          </button>
        </div>
        <p className="text-xl font-bold">Walk-in sign-up</p>
        <p className="text-gray-600">{eventName}</p>
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="Sign-up QR code" className="w-64 h-64 mx-auto" style={{ imageRendering: 'pixelated' }} />
        ) : (
          <div className="w-64 h-64 mx-auto bg-gray-100 rounded-xl flex items-center justify-center text-sm text-gray-500 p-4">{error || 'Loading…'}</div>
        )}
        {src && (
          <a href={src} download="walk-in-sign-up-qr.png" className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1B2E5B] hover:underline">
            <Download className="w-4 h-4" /> Download QR code
          </a>
        )}
      </div>
    </div>
  );
}
