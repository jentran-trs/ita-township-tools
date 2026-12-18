"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import { Camera, Flashlight, SwitchCamera, Check, CheckCircle2, CloudOff, Copy, LogIn, LogOut, QrCode, RefreshCw, RotateCw, Search, StickyNote, BarChart3, UserPlus, X, XCircle, AlertTriangle } from 'lucide-react';
import { easternDate, easternTime, easternToUtc } from '@/lib/badges/attendance';
import { isBadgeToken } from '@/lib/badges/token';
import { extraOrganization, townshipLabel } from '@/lib/certificates/township';
import { badgeNumberLabel } from '@/lib/badges/badge-numbers';
import { formatCourseDates } from '@/lib/certificates/date-range';
import { deliverLabel, renderNiimbotLabel } from '@/lib/badges/niimbot-label';
import { AskNote, CopyButton, DeskNote, DOOR_METHOD_LABEL, DoorPayment, PaymentSheet, PriorDebtSheet } from './PaymentFields';
import { useSignupQr } from './signup-qr';
import {
  ScannerState,
  RosterPerson,
  ScanRecord,
  AttemptRecord,
  WalkInRecord,
  PaymentRecord,
  emptyState,
  loadState,
  mergeServer,
  randomBadgeToken,
  randomId,
  saveState,
  thisDevice,
} from '@/lib/badges/scanner-store';
import { REGISTRANT_TYPES } from '@/lib/badges/badge-type';
import { eventKeyFromPage, unlockEvent } from '@/lib/badges/event-access-client';

type Info = { id: string; name: string; dates: string; times: string | null; scanning_open: boolean; has_pin?: boolean };
type Phase = 'loading' | 'notfound' | 'closed' | 'pin' | 'link' | 'scan';
type Mode = 'in' | 'out';
// out: a check-out confirmation (blue instead of green; not red, so it isn't mistaken for an error).
// undoAlso: a second scan undone with it (the estimated check-in added at check-out).
type Result = { kind: 'ok' | 'warn' | 'error'; title: string; detail?: string; at: number; undoScanId?: string; undoAlso?: string; out?: boolean; ask?: RosterPerson; person?: RosterPerson };


// Payment at a glance for the desk: "Payment due · $85.00", "Paid · Check", "Fee waived".
const PAID_HOW: Record<string, string> = { check: 'Check', card: 'Card', amo: 'AMO', admin: 'Marked by ITA', waived: 'Fee waived' };
function paymentText(p: { payment_status?: string | null; payment_method?: string | null; balance_due?: number | null }): string {
  if (p.payment_status === 'due') return `Payment due${p.balance_due ? ` · $${Number(p.balance_due).toFixed(2)}` : ''}`;
  if (p.payment_status === 'paid') {
    if (p.payment_method === 'waived') return 'Fee waived';
    return `Paid${p.payment_method && PAID_HOW[p.payment_method] ? ` · ${PAID_HOW[p.payment_method]}` : ''}`;
  }
  return 'Nothing to pay';
}

const SYNC_EVERY_MS = 15_000;

export function ScannerClient({ courseId }: { courseId: string }) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [info, setInfo] = useState<Info | null>(null);
  const [state, setStateRaw] = useState<ScannerState>(emptyState);
  const stateRef = useRef(state);
  const [online, setOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const setState = useCallback(
    (fn: (s: ScannerState) => ScannerState) => {
      const next = fn(stateRef.current);
      stateRef.current = next;
      saveState(courseId, next);
      setStateRaw(next);
    },
    [courseId]
  );

  const fetchRoster = useCallback(async (): Promise<'ok' | 'pin' | 'offline' | 'closed'> => {
    try {
      const res = await fetch(`/api/scan/${courseId}/roster`, { cache: 'no-store', credentials: 'same-origin' });
      if (res.status === 401) return 'pin';
      if (res.status === 409) return 'closed';
      if (!res.ok) return 'offline';
      const json = await res.json();
      setState((s) => mergeServer(s, json));
      setOnline(true);
      return 'ok';
    } catch {
      setOnline(false);
      return 'offline';
    }
  }, [courseId, setState]);

  // Payments (method only) upload after their person exists on the server.
  // Returns false when the phone is offline or signed out, so the rest wait.
  const syncPayments = useCallback(async (): Promise<boolean> => {
    for (const pay of stateRef.current.pendingPayments || []) {
      try {
        const res = await fetch(`/api/scan/${courseId}/payments`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(pay),
        });
        if (res.status === 401) {
          setPhase('pin');
          return false;
        }
        const json = await res.json().catch(() => ({}));
        if (!res.ok && !json.rejected) throw new Error(json.error || 'Upload failed');
        if (json.rejected) setSyncError('A payment could not be saved (person removed from the event).');
        setState((cur) => ({ ...cur, pendingPayments: cur.pendingPayments.filter((x) => x.client_payment_id !== pay.client_payment_id) }));
      } catch {
        setOnline(false);
        return false;
      }
    }
    return true;
  }, [courseId, setState]);

  // The backlog of scanner results (v63). Never blocks scans; retried next sync.
  const syncAttempts = useCallback(async () => {
    const list = stateRef.current.pendingAttempts || [];
    if (!list.length) return;
    try {
      const res = await fetch(`/api/scan/${courseId}/attempts`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ attempts: list.slice(0, 1000) }),
      });
      if (!res.ok) return;
      const sent = new Set(list.slice(0, 1000).map((a) => a.client_id));
      setState((cur) => ({ ...cur, pendingAttempts: (cur.pendingAttempts || []).filter((a) => !sent.has(a.client_id)) }));
    } catch {
      // Offline: try again next time.
    }
  }, [courseId, setState]);

  const sync = useCallback(async () => {
    const s = stateRef.current;
    void syncAttempts();
    if (!s.pendingScans.length && !s.pendingWalkIns.length && !(s.pendingVoids || []).length) {
      // Nothing else to send; upload any payments, then refresh the roster so
      // walk-ins and payments from other phones show up.
      if ((s.pendingPayments || []).length) {
        setSyncing(true);
        const ok = await syncPayments();
        setSyncing(false);
        if (!ok) return;
      }
      const r = await fetchRoster();
      if (r === 'pin') setPhase('pin');
      return;
    }
    setSyncing(true);
    try {
      const res = await fetch(`/api/scan/${courseId}/sync`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ walk_ins: s.pendingWalkIns, scans: s.pendingScans, voids: s.pendingVoids || [] }),
      });
      if (res.status === 401) {
        setPhase('pin');
        return;
      }
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Upload failed');
      const json = await res.json();
      // Accepted and rejected items both leave the queue; rejected ones would
      // fail forever (e.g. a person removed by the admin).
      const sentScans = new Set(s.pendingScans.map((x) => x.client_scan_id));
      const sentWalkIns = new Set(s.pendingWalkIns.map((x) => x.id));
      const sentVoids = new Set((s.pendingVoids || []).map((x) => x.client_scan_id));
      setState((cur) => ({
        ...cur,
        pendingVoids: (cur.pendingVoids || []).filter((x) => !sentVoids.has(x.client_scan_id)),
        pendingScans: cur.pendingScans.filter((x) => !sentScans.has(x.client_scan_id)),
        pendingWalkIns: cur.pendingWalkIns.filter((x) => !sentWalkIns.has(x.id)),
      }));
      setSyncError(json.rejected?.length ? `${json.rejected.length} item(s) could not be saved` : null);
      setOnline(true);
      // Walk-ins exist on the server now, so their payments can follow.
      await syncPayments();
      await fetchRoster();
    } catch {
      // Network down: keep everything queued and try again shortly.
      setOnline(false);
    } finally {
      setSyncing(false);
    }
  }, [courseId, fetchRoster, setState, syncPayments]);

  // Signed out while scanning (cookie expired or the PIN changed): with no PIN,
  // the event link's key saved on this phone signs it straight back in.
  useEffect(() => {
    if (phase !== 'pin' || !info || info.has_pin) return;
    let stop = false;
    unlockEvent(courseId).then(async (u) => {
      if (stop) return;
      if (u === 'ok' && (await fetchRoster()) === 'ok') setPhase('scan');
      else if (u === 'pin') setInfo((x) => (x ? { ...x, has_pin: true } : x));
      else if (u !== 'offline') setPhase('link');
    });
    return () => {
      stop = true;
    };
  }, [phase, info, courseId, fetchRoster]);

  // Let the scanner page itself open with no signal after the first visit.
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/scan-sw.js', { scope: '/scan/' }).catch(() => {});
    }
  }, []);

  // Boot: event info, then the saved roster (works offline), then refresh.
  useEffect(() => {
    const saved = loadState(courseId);
    stateRef.current = saved;
    setStateRaw(saved);
    // Opened from the event link: keep its key on this phone, out of the address bar.
    eventKeyFromPage(courseId);
    (async () => {
      let i: Info | null = null;
      try {
        const res = await fetch(`/api/scan/${courseId}`, { cache: 'no-store' });
        if (res.status === 404) return setPhase('notfound');
        if (res.ok) i = await res.json();
      } catch {}
      if (i) {
        setInfo(i);
        if (!i.scanning_open) return setPhase('closed');
      }
      let r = await fetchRoster();
      // Not unlocked yet (or the PIN changed): the event link's key unlocks it when there's no PIN.
      if (r === 'pin' && i) {
        const u = await unlockEvent(courseId);
        if (u === 'ok') r = await fetchRoster();
      }
      if (r === 'ok') return setPhase('scan');
      if (r === 'closed') return setPhase('closed');
      if (r === 'pin') return setPhase(i && !i.has_pin ? 'link' : 'pin');
      // No signal: scan with the saved list if this phone has one.
      if (saved.event) return setPhase('scan');
      setOnline(false);
      setPhase(i && !i.has_pin ? 'link' : 'pin');
    })();
  }, [courseId, fetchRoster]);

  // Background upload while scanning.
  useEffect(() => {
    if (phase !== 'scan') return;
    sync();
    const t = setInterval(sync, SYNC_EVERY_MS);
    const onOnline = () => sync();
    window.addEventListener('online', onOnline);
    return () => {
      clearInterval(t);
      window.removeEventListener('online', onOnline);
    };
  }, [phase, sync]);

  // Upload new scans right away (debounced) instead of waiting for the timer.
  const pendingCount =
    state.pendingScans.length + state.pendingWalkIns.length + (state.pendingPayments || []).length + (state.pendingVoids || []).length;
  useEffect(() => {
    if (phase !== 'scan' || !pendingCount) return;
    const t = setTimeout(sync, 800);
    return () => clearTimeout(t);
  }, [phase, pendingCount, sync]);

  if (phase === 'loading') return <Shell><p className="text-center text-gray-500 py-20">Loading…</p></Shell>;
  if (phase === 'notfound') return <Shell><Notice title="Event not found" body="Check the scanner link with the event organizer." /></Shell>;
  if (phase === 'closed')
    return (
      <Shell title={info?.name}>
        <Notice title="Scanning is off for this event" body="The organizer hasn't turned on check-in yet." />
      </Shell>
    );
  if (phase === 'link')
    return (
      <Shell title={info?.name}>
        <Notice
          title={online ? 'Open the event link' : 'No internet connection'}
          body={
            online
              ? 'Open this page from the event link ITA sent you. After that it works on this phone, even without signal.'
              : 'Connect to the internet and open the event link from ITA once. After that it works without signal.'
          }
        />
      </Shell>
    );
  if (phase === 'pin')
    return (
      <Shell title={info?.name} subtitle={info ? [info.dates, info.times].filter(Boolean).join(' · ') : undefined}>
        <PinScreen
          courseId={courseId}
          offline={!online}
          initialLabel={state.deviceLabel}
          onUnlocked={async (label) => {
            setState((s) => ({ ...s, deviceLabel: label }));
            const r = await fetchRoster();
            if (r === 'ok') setPhase('scan');
            return r;
          }}
        />
      </Shell>
    );

  return (
    <ScanScreen
      state={state}
      setState={setState}
      online={online}
      syncing={syncing}
      syncError={syncError}
      onSync={sync}
    />
  );
}

/* ───────────────────────────── PIN screen ───────────────────────────── */

function PinScreen({
  courseId,
  offline,
  initialLabel,
  onUnlocked,
}: {
  courseId: string;
  offline: boolean;
  initialLabel: string;
  onUnlocked: (label: string) => Promise<'ok' | 'pin' | 'offline' | 'closed'>;
}) {
  const [pin, setPin] = useState('');
  const [label, setLabel] = useState(initialLabel);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim()) {
      setError('Enter your name, so each check-in shows who scanned it.');
      return;
    }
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
      const r = await onUnlocked(label.trim());
      if (r !== 'ok') throw new Error('Unlocked, but the attendee list did not load. Check the connection and try again.');
    } catch (e: any) {
      setError(e.message === 'Failed to fetch' ? 'No internet connection' : e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4 pt-4">
      {offline && (
        <div className="flex gap-2 items-start bg-amber-50 border border-amber-200 text-amber-900 text-sm rounded-xl p-3">
          <CloudOff className="w-5 h-5 shrink-0" />
          <span>No connection. Unlock the scanner once while online, before the event. After that it works without signal.</span>
        </div>
      )}
      <label className="block">
        <span className="block text-base font-semibold mb-1">Event PIN</span>
        <input
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={8}
          autoComplete="one-time-code"
          autoFocus
          className="w-full text-2xl tracking-widest text-center px-4 py-3 border border-gray-300 rounded-xl"
          placeholder="••••"
        />
      </label>
      <label className="block">
        <span className="block text-base font-semibold mb-1">Your name *</span>
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          required
          autoCapitalize="words"
          className="w-full px-4 py-3 border border-gray-300 rounded-xl"
          placeholder="e.g. Lydia – front door"
        />
        <span className="block text-sm text-gray-500 mt-1">Saved with each scan so Jen knows who scanned.</span>
      </label>
      {error && <p className="text-red-600 text-sm">{error}</p>}
      <button
        type="submit"
        disabled={busy || !pin.trim()}
        className="w-full py-3.5 text-lg font-semibold bg-[#1B2E5B] text-white rounded-xl disabled:opacity-50"
      >
        {busy ? 'Unlocking…' : 'Unlock scanner'}
      </button>
    </form>
  );
}

/* ───────────────────────────── Scan screen ───────────────────────────── */

function ScanScreen({
  state,
  setState,
  online,
  syncing,
  syncError,
  onSync,
}: {
  state: ScannerState;
  setState: (fn: (s: ScannerState) => ScannerState) => void;
  online: boolean;
  syncing: boolean;
  syncError: string | null;
  onSync: () => void;
}) {
  const event = state.event!;
  const [mode, setMode] = useState<Mode>(() => {
    try {
      return (localStorage.getItem('tt_scan_mode') as Mode) || 'in';
    } catch {
      return 'in';
    }
  });
  const [result, setResult] = useState<Result | null>(null);
  const [sheet, setSheet] = useState<null | 'walkin'>(null);
  // Last walk-in added, or someone whose details were just fixed: offer their NIIMBOT label.
  const [lastWalkIn, setLastWalkIn] = useState<RosterPerson | null>(null);
  const [fixFor, setFixFor] = useState<RosterPerson | null>(null);
  // true = "Someone else is attending" on this registration.
  const [fixSub, setFixSub] = useState(false);
  // Editing someone's note for check-in.
  const [noteFor, setNoteFor] = useState<RosterPerson | null>(null);
  const [askFor, setAskFor] = useState<RosterPerson | null>(null);
  // Checking out someone with no check-in today: ask when they arrived first.
  const [arrivalFor, setArrivalFor] = useState<{ person: RosterPerson; source: 'scan' | 'name_search'; opts?: any } | null>(null);
  // Paying ahead of check-in (e.g. a trustee paying for their staff).
  const [payOnlyFor, setPayOnlyFor] = useState<RosterPerson | null>(null);
  // Owes for an earlier event: collect at check-in (or record ahead with payOnly).
  const [priorFor, setPriorFor] = useState<{ person: RosterPerson; source: 'scan' | 'name_search'; opts?: any; payOnly?: boolean } | null>(null);
  // Someone who owes, waiting for the team to choose check / card / no payment.
  const [paymentFor, setPaymentFor] = useState<{ person: RosterPerson; source: 'scan' | 'name_search' } | null>(null);
  // Choosing who will pay for someone (v58); checkIn = check them in after.
  const [payerFor, setPayerFor] = useState<{ person: RosterPerson; source: 'scan' | 'name_search'; checkIn: boolean } | null>(null);
  const nameOf = (id?: string | null) => {
    const x = id ? state.roster.find((r) => r.id === id) : null;
    return x ? `${x.first_name} ${x.last_name}` : null;
  };
  // People at this event this person said they'd pay for, still owing.
  const payingFor = useCallback(
    (id: string) => state.roster.filter((r) => r.paid_by_id === id && r.payment_status === 'due' && !r.cancelled),
    [state.roster]
  );
  // Others registered with the same email (e.g. a trustee and their staff) who
  // still owe and aren't already down as paid by someone else.
  const groupOf = useCallback(
    (person: RosterPerson) => {
      const e = (person.email || '').trim().toLowerCase();
      if (!e) return [];
      return state.roster.filter(
        (r) =>
          r.id !== person.id &&
          (r.email || '').trim().toLowerCase() === e &&
          r.payment_status === 'due' &&
          !r.cancelled &&
          !r.paid_by_id
      );
    },
    [state.roster]
  );
  const asLine = (o: RosterPerson) => ({ id: o.id, name: `${o.first_name} ${o.last_name}`, balance: o.balance_due });
  // This event tracks payment if anyone imported with a Balance Due.
  const tracksPayment = useMemo(() => state.roster.some((p) => p.payment_status), [state.roster]);
  // Walk-ins who registered on the tablet and haven't been checked in yet.
  const waiting = useMemo(() => {
    const scanned = new Set(state.scans.map((x) => x.registrant_id));
    return state.roster.filter((p) => p.self_registered && !scanned.has(p.id) && !p.cancelled);
  }, [state.roster, state.scans]);
  const [finishFor, setFinishFor] = useState<RosterPerson | null>(null);
  // The list of pending walk-ins (tablet or phone sign-ups), and the sign-up QR code.
  const [pendingOpen, setPendingOpen] = useState(false);
  const [signupOpen, setSignupOpen] = useState(false);
  // Their NIIMBOT label (shared to the NIIMBOT app, or downloaded).
  const saveLabel = async (p: RosterPerson) => {
    try {
      const fresh = state.roster.find((x) => x.id === p.id) || p;
      const blob = await renderNiimbotLabel({
        numberLabel: badgeNumberLabel(fresh) || null,
        firstName: fresh.first_name,
        lastName: fresh.last_name,
        title: fresh.title,
        township: fresh.township,
        county: fresh.county,
        organization: fresh.organization,
        badgeToken: fresh.badge_token,
        eventName: event.name,
        tagline: event.tagline ?? null,
      });
      await deliverLabel(blob, `label-${fresh.last_name}-${fresh.first_name}.png`.replace(/\s+/g, '-'));
    } catch (e: any) {
      show({ kind: 'error', title: 'Could not make the label', detail: e.message });
    }
  };
  const audio = useRef<AudioContext | null>(null);
  const today = easternDate(new Date());
  const isEventDay = event.days.includes(today);

  useEffect(() => {
    try {
      localStorage.setItem('tt_scan_mode', mode);
    } catch {}
  }, [mode]);

  const byToken = useMemo(() => new Map(state.roster.map((p) => [p.badge_token, p])), [state.roster]);
  const todays = useMemo(() => state.scans.filter((x) => x.scan_date === today), [state.scans, today]);
  const counts = useMemo(() => {
    const ins = new Set(todays.filter((x) => x.direction === 'in').map((x) => x.registrant_id));
    const outs = new Set(todays.filter((x) => x.direction === 'out').map((x) => x.registrant_id));
    // Sponsors (not cancelled): how many checked in today out of those registered.
    const sponsors = state.roster.filter((p) => !p.cancelled && (p.is_sponsor || /sponsor/i.test(p.registrant_type || '')));
    return {
      ins: ins.size,
      outs: outs.size,
      total: state.roster.length,
      sponsors: sponsors.length,
      sponsorsIn: sponsors.filter((p) => ins.has(p.id)).length,
      // Sponsor organizations: checked in when anyone from it checked in today.
      // Same organization name (any capitals/spacing) = one; no organization = the person on their own.
      ...(() => {
        const orgKey = (p: RosterPerson) => (p.organization || '').trim().toLowerCase().replace(/\s+/g, ' ') || `person:${p.id}`;
        const all = new Set(sponsors.map(orgKey));
        const inOrgs = new Set(sponsors.filter((p) => ins.has(p.id)).map(orgKey));
        return { sponsorOrgs: all.size, sponsorOrgsIn: inOrgs.size };
      })(),
    };
  }, [todays, state.roster]);

  const beep = useCallback((kind: Result['kind']) => {
    try {
      const ctx = audio.current;
      if (ctx) {
        const tones = kind === 'ok' ? [880] : kind === 'warn' ? [660, 660] : [220];
        tones.forEach((f, i) => {
          const o = ctx.createOscillator();
          const g = ctx.createGain();
          o.frequency.value = f;
          o.connect(g);
          g.connect(ctx.destination);
          const t = ctx.currentTime + i * 0.18;
          g.gain.setValueAtTime(0.25, t);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
          o.start(t);
          o.stop(t + 0.16);
        });
      }
      navigator.vibrate?.(kind === 'ok' ? 80 : [80, 60, 80]);
    } catch {}
  }, []);

  // Every result is also kept in the backlog (v63), recorded or not.
  const logAttempt = useCallback(
    (a: { person?: RosterPerson; kind: string; title: string; detail?: string; recorded?: boolean }) => {
      const rec: AttemptRecord = {
        client_id: randomId(),
        registrant_id: a.person?.id,
        person_name: a.person ? `${a.person.first_name} ${a.person.last_name}` : undefined,
        mode,
        kind: a.kind,
        title: a.title,
        detail: a.detail,
        recorded: !!a.recorded,
        attempted_at: new Date().toISOString(),
        device_label: state.deviceLabel || undefined,
        device: thisDevice() || undefined,
      };
      setState((s) => ({ ...s, pendingAttempts: [...(s.pendingAttempts || []), rec].slice(-2000) }));
    },
    [mode, setState, state.deviceLabel]
  );
  const show = useCallback(
    (r: Omit<Result, 'at'>) => {
      setResult({ ...r, at: Date.now() });
      beep(r.kind);
      logAttempt({ person: r.person, kind: r.kind, title: r.title, detail: r.detail, recorded: !!r.undoScanId });
    },
    [beep, logAttempt]
  );
  const showResult = show;
  // "Details / Edit" on a scan result: open that person in the lookup list
  // (same buttons as searching for them).
  const [focus, setFocus] = useState<{ id: string; at: number } | null>(null);

  const queuePayment = useCallback(
    (personId: string, pay: DoorPayment) => {
      const rec: PaymentRecord = {
        client_payment_id: randomId(),
        registrant_id: personId,
        method: pay.method,
        recorded_at: new Date().toISOString(),
        device_label: state.deviceLabel || undefined,
        device: thisDevice() || undefined,
      };
      setState((s) => ({
        ...s,
        pendingPayments: [...(s.pendingPayments || []), rec],
        roster: s.roster.map((p) => (p.id === personId ? { ...p, payment_status: 'paid', payment_method: pay.method } : p)),
      }));
    },
    [setState, state.deviceLabel]
  );

  const record = useCallback(
    (
      person: RosterPerson,
      source: 'scan' | 'name_search',
      opts?: { skipPayment?: boolean; skipPrior?: boolean; paidBy?: 'check' | 'card' | 'amo' | 'none'; extra?: string; arrivedAt?: string }
    ) => {
      const name = `${person.first_name} ${person.last_name}`;
      // Question to ask them (v60): shown big on whatever this scan shows.
      const ask = person.ask_note ? person : undefined;
      const show = (r: Omit<Result, 'at'>) => showResult({ ...r, person });
      const mine = state.scans.filter((x) => x.registrant_id === person.id && x.scan_date === today);
      const same = mine.filter((x) => x.direction === mode).sort((a, b) => a.scanned_at.localeCompare(b.scanned_at));
      if (same.length) {
        const first = same[0];
        if (mode === 'in') {
          return show({
            kind: 'warn',
            title: `${name} is already checked in`,
            detail: [`Checked in at ${easternTime(first.scanned_at)}. Nothing recorded.`, tracksPayment ? paymentText(person) : null].filter(Boolean).join(' · '),
            ask,
          });
        }
        // A later check-out replaces the time (the latest one counts), but a
        // badge held in front of the camera shouldn't record again and again.
        const latest = same[same.length - 1];
        if (Date.now() - new Date(latest.scanned_at).getTime() < 2 * 60_000) {
          return show({
            kind: 'warn',
            title: `${name} is already checked out`,
            detail: [`Checked out at ${easternTime(latest.scanned_at)}. Nothing recorded.`, tracksPayment ? paymentText(person) : null].filter(Boolean).join(' · '),
            ask,
          });
        }
      }
      // Checking out someone with no check-in today: ask them about what time
      // they arrived, save that as a hand-entered check-in, then check them out.
      const hadIn = mine.some((x) => x.direction === 'in');
      if (mode === 'out' && !hadIn && !opts?.arrivedAt) {
        setArrivalFor({ person, source, opts });
        logAttempt({ person, kind: 'info', title: `Check-out started for ${name}: no check-in today, asked when they arrived`, detail: 'Nothing saved yet.' });
        beep('warn');
        return;
      }
      // Still owes for an earlier event: ask to collect that first.
      if (mode === 'in' && (person.prior_unpaid || []).length && !opts?.skipPrior) {
        setPriorFor({ person, source, opts });
        logAttempt({ person, kind: 'info', title: `Check-in started for ${name}: asked to collect for a previous event`, detail: 'Nothing saved yet.' });
        beep('warn');
        return;
      }
      // Owes and checking in: ask about payment first.
      if (mode === 'in' && (person.payment_status === 'due' || payingFor(person.id).length > 0 || groupOf(person).length > 0) && !opts?.skipPayment) {
        setPaymentFor({ person, source });
        logAttempt({ person, kind: 'info', title: `Check-in started for ${name}: payment screen opened`, detail: 'Nothing saved yet.' });
        beep('warn');
        return;
      }
      const now = new Date();
      const rec: ScanRecord = {
        client_scan_id: randomId(),
        registrant_id: person.id,
        direction: mode,
        scanned_at: now.toISOString(),
        scan_date: easternDate(now),
        source,
        device_label: state.deviceLabel || undefined,
        device: thisDevice() || undefined,
      };
      // Their estimated arrival, entered by hand at check-out (shown in History with the note).
      const arrived: ScanRecord | null =
        mode === 'out' && !hadIn && opts?.arrivedAt
          ? {
              client_scan_id: randomId(),
              registrant_id: person.id,
              direction: 'in',
              scanned_at: easternToUtc(today, opts.arrivedAt).toISOString(),
              scan_date: today,
              source: 'manual',
              note: 'Arrival time the attendee gave at check-out (no check-in recorded)',
              device_label: state.deviceLabel || undefined,
              device: thisDevice() || undefined,
            }
          : null;
      const added = arrived ? [arrived, rec] : [rec];
      setState((s) => ({ ...s, scans: [...s.scans, ...added], pendingScans: [...s.pendingScans, ...added] }));
      const deskNote = mode === 'in' && person.desk_note ? `Note: ${person.desk_note}` : null;
      if (arrived) {
        show({
          kind: ask ? 'warn' : 'ok',
          out: true,
          title: `${name} checked out`,
          detail: `Check-in added at ${easternTime(arrived.scanned_at)} (their estimate) · Check-out at ${easternTime(now)}`,
          undoScanId: rec.client_scan_id,
          undoAlso: arrived.client_scan_id,
          ask,
        });
      } else if (mode === 'out' && same.length) {
        show({ kind: ask ? 'warn' : 'ok', title: `${name} checked out again`, detail: `Check-out time updated to ${easternTime(now)}.`, undoScanId: rec.client_scan_id, out: true, ask });
      } else if (mode === 'in' && opts?.paidBy === 'none') {
        show({
          kind: 'warn',
          title: `${name} checked in`,
          detail: [deskNote, opts?.extra || 'No payment collected. They will be listed for follow-up.'].filter(Boolean).join(' · '),
          undoScanId: rec.client_scan_id,
          ask,
        });
      } else {
        const paid = opts?.paidBy && opts.paidBy !== 'none' ? DOOR_METHOD_LABEL[opts.paidBy] : null;
        const owes = mode === 'out' && person.payment_status === 'due' ? 'Payment still due' : null;
        // Paid already (e.g. in AMO): say how, so the desk sees it at a glance.
        const paidBefore = !paid && !owes && tracksPayment && person.payment_status === 'paid' ? paymentText(person) : null;
        const cancelledNote = mode === 'in' && person.cancelled ? 'Their registration was marked CANCELLED. Checked in anyway' : null;
        show({
          kind: owes || cancelledNote || ask ? 'warn' : 'ok',
          out: mode === 'out',
          title: `${name} ${mode === 'in' ? 'checked in' : 'checked out'}`,
          detail: [deskNote, cancelledNote, mode === 'in' ? (badgeNumberLabel(person) ? `Badge ${badgeNumberLabel(person)}` : null) : null, paid, paidBefore, opts?.extra, owes, person.title, townshipLabel(person.township)].filter(Boolean).join(' · ') || undefined,
          undoScanId: rec.client_scan_id,
          ask,
        });
      }
    },
    [beep, groupOf, logAttempt, mode, payingFor, setState, showResult, state.deviceLabel, state.scans, today, tracksPayment]
  );

  // Undo a scan made by mistake. Not uploaded yet: just drop it. Uploaded:
  // queue it to be marked void on the server (kept in the record with a note).
  const undoScan = useCallback(
    (scanId: string, alsoId?: string) => {
      const rec = state.scans.find((x) => x.client_scan_id === scanId);
      if (!rec) return;
      const person = state.roster.find((p) => p.id === rec.registrant_id);
      const ids = alsoId ? [scanId, alsoId] : [scanId];
      const notUploaded = state.pendingScans.some((x) => x.client_scan_id === scanId);
      const uploaded = ids.filter((id) => !state.pendingScans.some((x) => x.client_scan_id === id) && state.scans.some((x) => x.client_scan_id === id));
      setState((s) => ({
        ...s,
        scans: s.scans.filter((x) => !ids.includes(x.client_scan_id)),
        pendingScans: s.pendingScans.filter((x) => !ids.includes(x.client_scan_id)),
        pendingVoids: [...(s.pendingVoids || []), ...uploaded.map((id) => ({ client_scan_id: id, device_label: s.deviceLabel || undefined }))],
      }));
      setResult({
        kind: 'warn',
        title: `Undone: ${person ? `${person.first_name} ${person.last_name}'s` : 'the'} check-${rec.direction}`,
        detail: notUploaded ? 'Removed. Nothing was saved.' : 'Removed. Their history will show it was undone on the scanner.',
        at: Date.now(),
      });
    },
    [setState, state]
  );

  const lastCode = useRef<{ code: string; at: number } | null>(null);
  const onCode = useCallback(
    (code: string) => {
      const now = Date.now();
      // The camera sees the same badge many times a second; act once.
      if (lastCode.current && lastCode.current.code === code && now - lastCode.current.at < 4000) return;
      lastCode.current = { code, at: now };
      const token = code.trim();
      if (!isBadgeToken(token)) return show({ kind: 'error', title: 'Not an ITA badge', detail: 'This QR code is not a Township Tools badge.' });
      const person = byToken.get(token);
      if (!person)
        return show({ kind: 'error', title: 'Badge not recognized', detail: 'It may be cancelled or from another event. Look them up by name below.' });
      record(person, 'scan');
    },
    [byToken, record, show]
  );

  const pending = state.pendingScans.length + state.pendingWalkIns.length;
  // QR code of this scanner's link, to bring another team member on board.
  const [shareOpen, setShareOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);

  if (!state.deviceLabel?.trim()) {
    return (
      <Shell title={event.name}>
        <NameScreen onSave={(label) => setState((s) => ({ ...s, deviceLabel: label }))} />
      </Shell>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-gray-100 text-gray-900 flex flex-col">
      <header className="bg-[#1B2E5B] text-white px-4 pt-3 pb-3 relative">
        {/* Reload the page if the screen seems stuck. Scans waiting to upload are kept on the phone. */}
        <button
          type="button"
          onClick={() => {
            if (
              !online &&
              !window.confirm('No signal right now. The page may not load again until you have signal. Refresh anyway? Your scans are kept.')
            )
              return;
            window.location.reload();
          }}
          className="absolute top-3 right-3 flex flex-col items-center gap-0.5 px-2.5 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-semibold"
          aria-label="Refresh the page"
        >
          <RotateCw className="w-7 h-7" />
          Refresh
        </button>
        <div className="font-semibold leading-tight truncate pr-20">{event.name}</div>
        {event.days.length > 0 && <div className="text-sm opacity-80 truncate pr-20">{eventDatesLabel(event.days)}</div>}
        <button type="button" onClick={onSync} className="mt-1 inline-flex items-center gap-1.5 text-xs opacity-90">
          {syncing ? (
            <><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Uploading…</>
          ) : !online ? (
            <><CloudOff className="w-3.5 h-3.5" /> Offline · {pending} waiting to upload</>
          ) : pending ? (
            <><RefreshCw className="w-3.5 h-3.5" /> {pending} waiting to upload · tap to retry</>
          ) : (
            <><CheckCircle2 className="w-3.5 h-3.5" /> All scans uploaded</>
          )}
        </button>
        {syncError && <div className="text-xs text-amber-200 mt-1">{syncError}</div>}
      </header>

      {!isEventDay && (
        <div className="bg-amber-100 text-amber-900 text-sm px-4 py-2">
          Not an event day. Scans won&apos;t count toward attendance.
        </div>
      )}

      {/* Who is scanning: saved with each check-in and payment. Change it when the phone is handed over. */}
      <div className="px-3 pt-3">
        <button
          type="button"
          onClick={() => {
            if (window.confirm(`Scanning as ${state.deviceLabel}. Handing the phone to someone else? They'll type their name, and it's saved with each check-in and payment.`))
              setState((s) => ({ ...s, deviceLabel: '' }));
          }}
          className="w-full flex items-center justify-between gap-3 pl-4 pr-2 py-2 bg-white rounded-xl shadow-sm text-left"
        >
          <span className="min-w-0 truncate text-xl">
            Scanning as <strong>{state.deviceLabel}</strong>
          </span>
          <span className="shrink-0 px-4 py-1.5 rounded-lg border-2 border-[#1B2E5B] text-[#1B2E5B] text-lg font-bold">Change</span>
        </button>
      </div>

      <div className="grid grid-cols-2 gap-1.5 px-3 pt-2 pb-3">
        <ModeButton active={mode === 'in'} onClick={() => setMode('in')} icon={<LogIn className="w-6 h-6" />} label="Check IN" color="green" />
        <ModeButton active={mode === 'out'} onClick={() => setMode('out')} icon={<LogOut className="w-6 h-6" />} label="Check OUT" color="red" />
      </div>

      <div className="px-3">
        <CameraView paused={sheet !== null} onCode={onCode} onStart={() => {
          if (!audio.current) {
            try {
              const Ctx = window.AudioContext || (window as any).webkitAudioContext;
              audio.current = new Ctx();
            } catch {}
          }
          audio.current?.resume?.();
        }} mode={mode} />
      </div>

      {/* Search sits right under the camera: look up the badge #, then scan it. */}
      <div className="pt-2">
        <NameLookup
          roster={state.roster}
          todays={todays}
          mode={mode}
          onCheck={(p) => record(p, 'name_search')}
          onAddWalkIn={() => setSheet('walkin')}
          onFix={(p) => {
            setFixSub(false);
            setFixFor(p);
          }}
          onSubstitute={(p) => {
            setFixSub(true);
            setFixFor(p);
          }}
          onNote={(p) => setNoteFor(p)}
          onAsk={(p) => setAskFor(p)}
          onPay={(p) => ((p.prior_unpaid || []).length ? setPriorFor({ person: p, source: 'name_search', payOnly: true }) : setPayOnlyFor(p))}
          payingFor={payingFor}
          groupOf={groupOf}
          nameOf={nameOf}
          focus={focus}
        />
      </div>

      {result && (
        <div className="px-3 pt-2">
          <ResultCard result={result} onUndo={result.undoScanId ? () => undoScan(result.undoScanId!, result.undoAlso) : undefined} onAsk={(p) => setAskFor(p)} onDetails={(p) => setFocus({ id: p.id, at: Date.now() })} />
        </div>
      )}

      {/* One Walk-ins button: add one, the sign-up QR code, and people who signed up waiting to check in. */}
      <div className="px-3 pt-2">
        <button
          type="button"
          onClick={() => setPendingOpen(true)}
          className={`w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl text-left ${
            waiting.length ? 'bg-amber-50 border-2 border-amber-400 text-amber-900' : 'bg-white shadow-sm text-gray-900'
          }`}
        >
          <span className="flex items-center gap-2.5 text-2xl font-bold">
            <UserPlus className="w-7 h-7 shrink-0" /> Walk-ins
          </span>
          {waiting.length > 0 && (
            <span className="shrink-0 px-3 py-1 rounded-full text-center text-base font-extrabold bg-amber-500 text-white">{waiting.length} waiting</span>
          )}
        </button>
      </div>

      <div className="px-3 pt-2">
        <button
          type="button"
          onClick={() => setStatsOpen(true)}
          className="w-full flex items-center justify-center gap-2 py-2 text-lg font-semibold text-[#1B2E5B] underline underline-offset-2"
        >
          <BarChart3 className="w-5 h-5" /> View event statistics
        </button>
        <button
          type="button"
          onClick={() => setShareOpen(true)}
          className="w-full flex items-center justify-center gap-2 py-2 text-lg font-semibold text-[#1B2E5B] underline underline-offset-2"
        >
          <QrCode className="w-5 h-5" /> Share scanner QR code
        </button>
      </div>

      {lastWalkIn && (
        <div className="px-3 pt-2">
          <button
            type="button"
            onClick={() => saveLabel(lastWalkIn)}
            className="w-full py-3 px-4 bg-amber-500 text-white rounded-xl text-center leading-snug"
          >
            <span className="block font-semibold">Save NIIMBOT label with QR code</span>
            <span className="block text-sm opacity-90">
              {lastWalkIn.first_name} {lastWalkIn.last_name}
            </span>
          </button>
        </div>
      )}

      {/* Room for the floating dark-mode button */}
      <div className="pb-20" />

      {finishFor && (
        <FinishWalkInSheet
          person={finishFor}
          tracksPayment={tracksPayment}
          onClose={() => setFinishFor(null)}
          onFix={() => {
            const p = finishFor;
            setFinishFor(null);
            setFixSub(false);
            setFixFor(p);
          }}
          onDone={(checkIn, pay) => {
            const person = finishFor;
            setFinishFor(null);
            // Save their label now, then back to the list for the next one.
            const left = waiting.filter((x) => x.id !== person.id).length + (checkIn ? 0 : 1);
            saveLabel(person).finally(() => {
              if (left > 0) setPendingOpen(true);
            });
            if (pay) queuePayment(person.id, pay);
            setLastWalkIn(person);
            if (checkIn) {
              const now = new Date();
              const rec: ScanRecord = {
                client_scan_id: randomId(),
                registrant_id: person.id,
                direction: 'in',
                scanned_at: now.toISOString(),
                scan_date: easternDate(now),
                source: 'name_search',
                device_label: state.deviceLabel || undefined,
                device: thisDevice() || undefined,
              };
              setState((st) => ({ ...st, scans: [...st.scans, rec], pendingScans: [...st.pendingScans, rec] }));
            }
            show({
              kind: tracksPayment && !pay && person.payment_status === 'due' ? 'warn' : 'ok',
              title: `${person.first_name} ${person.last_name} ${checkIn ? 'checked in' : 'saved'}`,
              detail:
                (tracksPayment && !pay && person.payment_status === 'due' ? 'No payment collected; listed for follow-up. ' : '') +
                'Label sent to NIIMBOT. To print it again, use the button below.',
            });
          }}
        />
      )}

      {pendingOpen && (
        <PendingWalkInsSheet
          people={waiting}
          onClose={() => setPendingOpen(false)}
          onPick={(p) => {
            setPendingOpen(false);
            setFinishFor(p);
          }}
          onShowQr={() => {
            setPendingOpen(false);
            setSignupOpen(true);
          }}
          onAdd={() => {
            setPendingOpen(false);
            setSheet('walkin');
          }}
        />
      )}

      {statsOpen && (() => {
        // Everyone who had to pay (owes now, or paid; fee waived and cancelled left out).
        const owing = tracksPayment ? state.roster.filter((p) => !p.cancelled && (p.payment_status === 'due' || (p.payment_status === 'paid' && p.payment_method !== 'waived'))) : [];
        const paidN = owing.filter((p) => p.payment_status === 'paid').length;
        const rows: [string, React.ReactNode, boolean?][] = [
          ['Registered', counts.total],
          ['Checked in today', counts.ins],
          ['Checked out today', counts.outs],
          ...(waiting.length ? ([['Walk-ins waiting', waiting.length]] as [string, React.ReactNode][]) : []),
          ...(counts.sponsors > 0
            ? ([
                ['Sponsors checked in', `${counts.sponsorsIn} of ${counts.sponsors}`],
                ['Sponsor organizations checked in', `${counts.sponsorOrgsIn} of ${counts.sponsorOrgs}`],
              ] as [string, React.ReactNode][])
            : []),
          ...(tracksPayment
            ? ([
                ['Paid', `${paidN} of ${owing.length}`],
                ['Still owe', owing.length - paidN, owing.length - paidN > 0],
              ] as [string, React.ReactNode, boolean][])
            : []),
        ];
        return (
          <Sheet title="Event statistics" onClose={() => setStatsOpen(false)}>
            <table className="w-full text-lg">
              <tbody>
                {rows.map(([label, value, red]) => (
                  <tr key={label} className="border-b last:border-0">
                    <td className="py-2.5 pr-3 text-gray-700">{label}</td>
                    <td className={`py-2.5 text-right font-bold tabular-nums whitespace-nowrap ${red ? 'text-red-700' : ''}`}>{value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-sm text-gray-500">From this phone&apos;s list; updates as scans sync.</p>
          </Sheet>
        );
      })()}

      {signupOpen && <SignupQrSheet courseId={event.id} eventName={event.name} onClose={() => setSignupOpen(false)} />}

      {shareOpen && <ShareScannerSheet courseId={event.id} eventName={event.name} onClose={() => setShareOpen(false)} />}

      {noteFor && (
        <NoteSheet
          courseId={event.id}
          person={noteFor}
          onClose={() => setNoteFor(null)}
          onSaved={(note) => {
            const p = noteFor;
            setState((st) => ({ ...st, roster: st.roster.map((x) => (x.id === p.id ? { ...x, desk_note: note } : x)) }));
            setNoteFor(null);
            show({ kind: 'ok', title: note ? `Note saved for ${p.first_name} ${p.last_name}` : `Note removed for ${p.first_name} ${p.last_name}`, detail: note || undefined });
          }}
        />
      )}

      {arrivalFor && (
        <ArrivalSheet
          person={arrivalFor.person}
          today={today}
          onClose={() => {
            const p = arrivalFor.person;
            logAttempt({ person: p, kind: 'warn', title: `Closed without checking out ${p.first_name} ${p.last_name}`, detail: 'Asked when they arrived (no check-in today). Nothing saved.' });
            setArrivalFor(null);
          }}
          onDone={(time) => {
            const { person, source, opts } = arrivalFor;
            setArrivalFor(null);
            record(person, source, { ...opts, arrivedAt: time });
          }}
        />
      )}

      {askFor && (
        <AskSheet
          courseId={event.id}
          person={askFor}
          by={state.deviceLabel || ''}
          onClose={() => setAskFor(null)}
          onSaved={(note, done) => {
            const p = askFor;
            setState((st) => ({ ...st, roster: st.roster.map((x) => (x.id === p.id ? { ...x, ask_note: note, ask_done: done } : x)) }));
            setAskFor(null);
            const who = `${p.first_name} ${p.last_name}`;
            show(
              done
                ? { kind: 'ok', title: `Answer saved for ${who}`, detail: done.answer ? `${done.question} → ${done.answer}` : done.question }
                : { kind: 'ok', title: note ? `Question saved for ${who}` : `Question removed for ${who}`, detail: note || undefined }
            );
          }}
        />
      )}

      {fixFor && (
        <FixDetailsSheet
          courseId={event.id}
          person={fixFor}
          substitute={fixSub}
          onClose={() => setFixFor(null)}
          onSaved={(updated) => {
            setState((st) => ({ ...st, roster: st.roster.map((x) => (x.id === updated.id ? { ...x, ...updated } : x)) }));
            setFixFor(null);
            setLastWalkIn(updated);
            // Someone else is attending: they're here, so check them in now
            // (unless they're already in today, or the scanner is on check-out).
            if (fixSub && mode === 'in' && !todays.some((x) => x.registrant_id === updated.id && x.direction === 'in')) {
              record({ ...fixFor, ...updated }, 'name_search', {
                extra: `Attending for ${updated.in_place_of || `${fixFor.first_name} ${fixFor.last_name}`}. Print their NIIMBOT label below (same QR code as the original badge).`,
              });
              return;
            }
            show(
              fixSub
                ? {
                    kind: 'ok',
                    title: `${updated.first_name} ${updated.last_name} is attending for ${updated.in_place_of || `${fixFor.first_name} ${fixFor.last_name}`}`,
                    detail: 'Print their NIIMBOT label below, then scan it to check them in. Same QR code as the original badge.',
                  }
                : { kind: 'ok', title: `Saved ${updated.first_name} ${updated.last_name}`, detail: 'Print their new NIIMBOT label below. Same QR code, so either badge scans.' }
            );
          }}
        />
      )}

      {priorFor && (
        <PriorDebtSheet
          name={`${priorFor.person.first_name} ${priorFor.person.last_name}`}
          debts={priorFor.person.prior_unpaid || []}
          paymentOnly={priorFor.payOnly}
          alsoDue={priorFor.person.payment_status === 'due' && (priorFor.person.balance_due ?? null)}
          note={priorFor.person.desk_note}
          email={priorFor.person.email}
          onCancel={() => {
            logAttempt({ person: priorFor.person, kind: 'warn', title: `Closed without checking in ${priorFor.person.first_name} ${priorFor.person.last_name}`, detail: 'Previous-event payment screen closed. Nothing saved.' });
            setPriorFor(null);
          }}
          onDone={(pay) => {
            const { person, source, opts, payOnly } = priorFor;
            setPriorFor(null);
            let next = person;
            if (pay) {
              // Marks the earlier event's registration paid (releases its held certificate).
              (person.prior_unpaid || []).forEach((d) => queuePayment(d.registrant_id, pay));
              next = { ...person, prior_unpaid: [] };
              setState((st) => ({ ...st, roster: st.roster.map((x) => (x.id === person.id ? { ...x, prior_unpaid: [] } : x)) }));
            }
            if (payOnly) {
              if (pay) {
                show({
                  kind: 'ok',
                  title: `Collected for ${person.first_name} ${person.last_name}'s previous event`,
                  detail: `${DOOR_METHOD_LABEL[pay.method]} · not checked in yet.`,
                });
              }
              // Then this event's balance, as the sheet said.
              if (person.payment_status === 'due' || payingFor(person.id).length || groupOf(person).length) setPayOnlyFor(person);
              return;
            }
            record(next, source, { ...(opts || {}), skipPrior: true });
            if (!pay) {
              show({
                kind: 'warn',
                title: `${person.first_name} ${person.last_name} checked in`,
                detail: `Still owes ${(person.prior_unpaid || []).map((d) => `${d.balance_due ? `$${Number(d.balance_due).toFixed(2)} ` : ''}from ${d.course_name}`).join('; ')}. Flagged for follow-up.`,
              });
            }
          }}
        />
      )}

      {payOnlyFor && (
        <PaymentSheet
          key={`pay-${payOnlyFor.id}`}
          name={`${payOnlyFor.first_name} ${payOnlyFor.last_name}`}
          balance={payOnlyFor.balance_due}
          note={payOnlyFor.desk_note}
          email={payOnlyFor.email}
          ownDue={payOnlyFor.payment_status === 'due'}
          others={payingFor(payOnlyFor.id).map(asLine)}
          group={groupOf(payOnlyFor).map(asLine)}
          payerName={nameOf(payOnlyFor.paid_by_id)}
          onSomeoneElse={() => {
            setPayerFor({ person: payOnlyFor, source: 'name_search', checkIn: false });
            setPayOnlyFor(null);
          }}
          paymentOnly
          canCheckIn={mode === 'in' && !todays.some((x) => x.registrant_id === payOnlyFor.id && x.direction === 'in')}
          onCancel={() => {
            logAttempt({ person: payOnlyFor, kind: 'warn', title: `Record payment closed for ${payOnlyFor.first_name} ${payOnlyFor.last_name}`, detail: 'Nothing saved.' });
            setPayOnlyFor(null);
          }}
          onDone={(pay, others, checkInToo) => {
            const person = payOnlyFor;
            setPayOnlyFor(null);
            if (!pay) return;
            if (person.payment_status === 'due') queuePayment(person.id, pay);
            others.forEach((id) => queuePayment(id, pay));
            const also = others.map((id) => nameOf(id)).filter(Boolean);
            if (checkInToo) {
              record({ ...person, payment_status: person.payment_status === 'due' ? 'paid' : person.payment_status }, 'name_search', {
                skipPayment: true,
                skipPrior: true,
                paidBy: pay.method === 'check' || pay.method === 'card' || pay.method === 'amo' ? pay.method : undefined,
                extra: also.length ? `Also paid for ${also.join(', ')}` : undefined,
              });
              return;
            }
            show({
              kind: 'ok',
              title: `${person.first_name} ${person.last_name} paid${also.length ? ` for ${also.length + (person.payment_status === 'due' ? 1 : 0)} people` : ''}`,
              detail: [DOOR_METHOD_LABEL[pay.method], also.length ? `Also covers ${also.join(', ')}` : null, 'Not checked in yet. Scan their badge when they arrive.']
                .filter(Boolean)
                .join(' · '),
            });
          }}
        />
      )}

      {paymentFor && (
        <PaymentSheet
          key={`due-${paymentFor.person.id}`}
          name={`${paymentFor.person.first_name} ${paymentFor.person.last_name}`}
          balance={paymentFor.person.balance_due}
          note={paymentFor.person.desk_note}
          email={paymentFor.person.email}
          ownDue={paymentFor.person.payment_status === 'due'}
          others={payingFor(paymentFor.person.id).map(asLine)}
          group={groupOf(paymentFor.person).map(asLine)}
          payerName={nameOf(paymentFor.person.paid_by_id)}
          onSomeoneElse={() => {
            setPayerFor({ ...paymentFor, checkIn: true });
            setPaymentFor(null);
          }}
          onCancel={() => {
            logAttempt({ person: paymentFor.person, kind: 'warn', title: `Closed without checking in ${paymentFor.person.first_name} ${paymentFor.person.last_name}`, detail: 'Payment screen closed. Nothing saved.' });
            setPaymentFor(null);
          }}
          onDone={(pay, others) => {
            const { person, source } = paymentFor;
            setPaymentFor(null);
            const ownDue = person.payment_status === 'due';
            if (pay && ownDue) queuePayment(person.id, pay);
            if (pay) others.forEach((id) => queuePayment(id, pay));
            const also = others.map((id) => nameOf(id)).filter(Boolean);
            const left = payingFor(person.id).filter((o) => !others.includes(o.id));
            record({ ...person, payment_status: ownDue ? (pay ? 'paid' : 'due') : person.payment_status }, source, {
              skipPayment: true,
              skipPrior: true,
              paidBy: pay ? pay.method : ownDue || left.length ? 'none' : undefined,
              extra:
                [
                  also.length ? `Also paid for ${also.join(', ')}` : null,
                  left.length ? `Still to pay for ${left.map((o) => `${o.first_name} ${o.last_name}`).join(', ')}` : null,
                  !pay && ownDue ? 'No payment collected. Listed for follow-up.' : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || undefined,
            });
          }}
        />
      )}

      {payerFor && (
        <PayerSheet
          courseId={state.event?.id || ''}
          person={payerFor.person}
          roster={state.roster}
          by={state.deviceLabel}
          online={online}
          onCancel={() => setPayerFor(null)}
          onSaved={(payerId) => {
            const { person, source, checkIn } = payerFor;
            setPayerFor(null);
            setState((st) => ({ ...st, roster: st.roster.map((x) => (x.id === person.id ? { ...x, paid_by_id: payerId } : x)) }));
            const who = payerId ? nameOf(payerId) : null;
            const name = `${person.first_name} ${person.last_name}`;
            if (checkIn) {
              record({ ...person, paid_by_id: payerId }, source, {
                skipPayment: true,
                skipPrior: true,
                paidBy: 'none',
                extra: who ? `${who} will pay for them. You'll be asked to collect it when ${who} checks in.` : undefined,
              });
            } else {
              show({
                kind: 'ok',
                title: who ? `${who} will pay for ${name}` : `${name} pays for themselves again`,
                detail: who ? `You'll be asked to collect it when ${who} checks in, or use Record payment on ${who}.` : undefined,
              });
            }
          }}
        />
      )}
      {sheet === 'walkin' && (
        <WalkInSheet
          mode={mode}
          tracksPayment={tracksPayment}
          onClose={() => setSheet(null)}
          onSave={(w, checkIn, pay) => {
            const person: RosterPerson = {
              id: w.id,
              first_name: w.first_name,
              last_name: w.last_name,
              title: w.title || null,
              township: w.township || null,
              county: w.county || null,
              organization: w.organization || null,
              badge_token: w.badge_token,
              email: w.email || undefined,
              is_walk_in: true,
              payment_status: tracksPayment ? (pay ? 'paid' : 'due') : null,
            };
            const walkIn = { ...w, payment_status: person.payment_status };
            setState((s) => ({ ...s, roster: [...s.roster, person], pendingWalkIns: [...s.pendingWalkIns, walkIn] }));
            if (pay) queuePayment(person.id, pay);
            setSheet(null);
            setLastWalkIn(person);
            if (checkIn) {
              // record() reads state from props; queue the check-in directly.
              const now = new Date();
              const rec: ScanRecord = {
                client_scan_id: randomId(),
                registrant_id: person.id,
                direction: 'in',
                scanned_at: now.toISOString(),
                scan_date: easternDate(now),
                source: 'name_search',
                device_label: state.deviceLabel || undefined,
                device: thisDevice() || undefined,
              };
              setState((s) => ({ ...s, scans: [...s.scans, rec], pendingScans: [...s.pendingScans, rec] }));
              show({
                kind: tracksPayment && !pay ? 'warn' : 'ok',
                title: `${person.first_name} ${person.last_name} added and checked in`,
                detail: (tracksPayment && !pay ? 'No payment collected; listed for follow-up. ' : '') + 'Print their NIIMBOT label below.',
              });
            } else {
              show({ kind: 'ok', title: `${person.first_name} ${person.last_name} added`, detail: 'Print their NIIMBOT label below.' });
            }
          }}
        />
      )}
    </div>
  );
}

function ModeButton({ active, onClick, icon, label, color }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string; color: 'green' | 'red' | 'violet' }) {
  const on =
    color === 'green'
      ? 'bg-green-600 text-white border-green-600'
      : color === 'violet'
        ? 'bg-violet-600 text-white border-violet-600'
        : 'bg-red-600 text-white border-red-600';
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`flex items-center justify-center gap-1.5 py-2.5 px-1 rounded-xl text-2xl leading-8 font-bold whitespace-nowrap border-2 ${active ? on : 'bg-white text-gray-500 border-gray-200'}`}
    >
      {icon} {label}
    </button>
  );
}

function ResultCard({ result, onUndo, onAsk, onDetails }: { result: Result; onUndo?: () => void; onAsk?: (p: RosterPerson) => void; onDetails?: (p: RosterPerson) => void }) {
  const styles = {
    ok: result.out ? 'bg-blue-600 text-white' : 'bg-green-600 text-white',
    warn: 'bg-amber-400 text-amber-950',
    error: 'bg-red-600 text-white',
  }[result.kind];
  const Icon = result.kind === 'ok' ? CheckCircle2 : result.kind === 'warn' ? AlertTriangle : XCircle;
  return (
    <div key={result.at} className={`rounded-xl p-4 flex flex-wrap gap-3 items-start ${styles}`} role="status" aria-live="assertive">
      <Icon className="w-7 h-7 shrink-0" />
      <div className="flex-1 min-w-0">
        <div className="text-lg font-bold leading-tight">{result.title}</div>
        {result.detail && <div className="text-sm opacity-90 mt-0.5">{result.detail}</div>}
      </div>
      {(onUndo || (result.person && onDetails)) && (
        <div className="shrink-0 self-center flex flex-col gap-2">
          {result.person && onDetails && (
            <button
              type="button"
              onClick={() => onDetails(result.person!)}
              className="px-3 py-2 rounded-lg bg-white/90 text-gray-900 text-sm font-bold active:bg-white whitespace-nowrap"
            >
              Details / Edit
            </button>
          )}
          {onUndo && (
            <button
              type="button"
              onClick={onUndo}
              className="px-3 py-2 rounded-lg bg-white/90 text-gray-900 text-sm font-bold active:bg-white"
            >
              Undo
            </button>
          )}
        </div>
      )}
      {result.ask?.ask_note && (
        <div className="basis-full w-full mt-1 space-y-2">
          <div className="animate-pulse [animation-iteration-count:3]">
            <AskNote note={result.ask.ask_note} />
          </div>
          {onAsk && (
            <button
              type="button"
              onClick={() => onAsk(result.ask!)}
              className="w-full py-3 rounded-xl bg-white text-gray-900 text-lg font-bold inline-flex items-center justify-center gap-2"
            >
              <Check className="w-5 h-5" /> Asked? Add their answer
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/* ───────────────────────────── Camera ───────────────────────────── */

// Phones with several back cameras (most Samsung Galaxy models) often hand the browser
// the ultra-wide or a lens that can't focus up close for "environment", so badges look
// small and blurry. Prefer the main back camera, let the desk switch lenses, and
// remember the choice on this phone.
const CAMERA_KEY = 'tt_scanner_camera';
const savedCamera = () => {
  try {
    return localStorage.getItem(CAMERA_KEY) || '';
  } catch {
    return '';
  }
};
const saveCamera = (id: string) => {
  try {
    localStorage.setItem(CAMERA_KEY, id);
  } catch {}
};

async function backCameras(): Promise<MediaDeviceInfo[]> {
  const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  const back = all.filter((d) => /back|rear|environment|world/i.test(d.label));
  const list = back.length ? back : all;
  // Android labels look like "camera2 0, facing back": the lowest number is the main lens.
  const num = (d: MediaDeviceInfo) => {
    const m = d.label.match(/camera2?\s*(\d+)/i);
    return m ? Number(m[1]) : 99;
  };
  return [...list].sort((x, y) => num(x) - num(y));
}

type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };
let nativeDetector: Detector | null | undefined;
async function getNativeDetector(): Promise<Detector | null> {
  if (nativeDetector !== undefined) return nativeDetector;
  nativeDetector = null;
  try {
    const BD = (window as any).BarcodeDetector;
    if (BD && (await BD.getSupportedFormats?.())?.includes('qr_code')) nativeDetector = new BD({ formats: ['qr_code'] });
  } catch {}
  return nativeDetector ?? null;
}

function CameraView({ paused, onCode, onStart, mode, ring: ringOverride }: { paused: boolean; onCode: (code: string) => void; onStart: () => void; mode: Mode; ring?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const [status, setStatus] = useState<'idle' | 'starting' | 'running' | 'denied' | 'error'>('idle');
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [cameraId, setCameraId] = useState('');
  const [torch, setTorch] = useState<boolean | null>(null); // null = phone has no light
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;

  const stop = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);

  const open = useCallback(async (deviceId?: string) => {
    const size = { width: { ideal: 1920 }, height: { ideal: 1080 } };
    // Many Android phones can't open a second camera while one is running.
    stop();
    const s = await navigator.mediaDevices.getUserMedia({
      video: deviceId ? { deviceId: { exact: deviceId }, ...size } : { facingMode: { ideal: 'environment' }, ...size },
      audio: false,
    });
    stream.current = s;
    const track = s.getVideoTracks()[0];
    // Keep refocusing as badges move closer and further away.
    try {
      const caps: any = track.getCapabilities?.() || {};
      if (caps.focusMode?.includes('continuous')) await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as any] });
      setTorch(caps.torch ? false : null);
    } catch {
      setTorch(null);
    }
    if (video.current) {
      video.current.srcObject = s;
      await video.current.play();
    }
    return track.getSettings().deviceId || '';
  }, [stop]);

  const start = useCallback(async () => {
    onStart();
    setStatus('starting');
    try {
      let id = await open(savedCamera() || undefined).catch(() => open());
      // Labels are only readable once the camera is allowed, so pick the main lens now.
      const list = await backCameras().catch(() => []);
      setCameras(list);
      if (!savedCamera() && list.length > 1 && list[0].deviceId && list[0].deviceId !== id) {
        id = await open(list[0].deviceId).catch(() => open(id));
      }
      setCameraId(id);
      setStatus('running');
    } catch (e: any) {
      setStatus(e?.name === 'NotAllowedError' ? 'denied' : 'error');
    }
  }, [onStart, open]);

  const switchCamera = async () => {
    if (cameras.length < 2) return;
    const i = cameras.findIndex((c) => c.deviceId === cameraId);
    const next = cameras[(i + 1) % cameras.length];
    try {
      const id = await open(next.deviceId);
      setCameraId(id);
      saveCamera(id);
    } catch {
      setStatus('error');
    }
  };

  const toggleTorch = async () => {
    const track = stream.current?.getVideoTracks()[0];
    if (!track || torch === null) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: !torch } as any] });
      setTorch(!torch);
    } catch {
      setTorch(null);
    }
  };

  useEffect(() => stop, [stop]);

  // Decode a frame every ~150 ms while running and not paused. Only the middle square
  // (the white guide) is read, at full detail, so small or distant badges still scan.
  useEffect(() => {
    if (status !== 'running' || paused) return;
    let alive = true;
    const tick = async () => {
      if (!alive) return;
      const v = video.current;
      if (v && v.readyState >= 2 && v.videoWidth) {
        const vw = v.videoWidth;
        const vh = v.videoHeight;
        const side = Math.min(vw, vh) * 0.9;
        const sx = (vw - side) / 2;
        const sy = (vh - side) / 2;
        const out = Math.round(Math.min(side, 800));
        if (!canvas.current) canvas.current = document.createElement('canvas');
        const c = canvas.current;
        c.width = out;
        c.height = out;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(v, sx, sy, side, side, 0, 0, out, out);
          let code = '';
          const native = await getNativeDetector();
          if (native) {
            try {
              code = (await native.detect(c))[0]?.rawValue || '';
            } catch {}
          }
          if (!code) {
            const img = ctx.getImageData(0, 0, out, out);
            code = jsQR(img.data, out, out, { inversionAttempts: 'dontInvert' })?.data || '';
          }
          if (code && alive) onCodeRef.current(code);
        }
      }
      if (alive) setTimeout(() => requestAnimationFrame(tick), 150);
    };
    tick();
    return () => {
      alive = false;
    };
  }, [status, paused]);

  const ring = ringOverride || (mode === 'in' ? 'ring-green-500' : 'ring-red-500');

  return (
    <div
      className={`relative bg-black rounded-2xl overflow-hidden ring-4 ${ring} ${
        status === 'denied' || status === 'error' ? 'min-h-[13rem]' : 'aspect-[2/1]'
      }`}
    >
      <video ref={video} playsInline muted className="absolute inset-0 w-full h-full object-cover" />
      {status === 'running' && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="h-[84%] aspect-square border-4 border-white/80 rounded-2xl" />
        </div>
      )}
      {status === 'running' && torch !== null && (
        <button
          type="button"
          onClick={toggleTorch}
          className={`absolute top-2 left-2 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold ${torch ? 'bg-yellow-300 text-gray-900' : 'bg-black/60 text-white'}`}
        >
          <Flashlight className="w-4 h-4" /> Light
        </button>
      )}
      {status === 'running' && cameras.length > 1 && (
        <button
          type="button"
          onClick={switchCamera}
          className="absolute top-2 right-2 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-black/60 text-white text-xs font-semibold"
        >
          <SwitchCamera className="w-4 h-4" /> Switch camera
        </button>
      )}
      {status !== 'running' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-white text-center p-4 gap-3">
          {status === 'denied' ? (
            <>
              <p className="font-semibold">Camera access was blocked.</p>
              <p className="text-sm opacity-80">Allow the camera for this site in your browser settings, then tap below. You can still look people up by name below.</p>
            </>
          ) : status === 'error' ? (
            <p className="text-sm opacity-80">Couldn&apos;t start the camera. Look them up by name below, or try again.</p>
          ) : null}
          <button type="button" onClick={start} disabled={status === 'starting'} className="inline-flex items-center gap-2 px-5 py-3 bg-white text-gray-900 rounded-xl font-semibold">
            <Camera className="w-5 h-5" /> {status === 'starting' ? 'Starting…' : 'Start camera'}
          </button>
        </div>
      )}
    </div>
  );
}

/* ───────────────────────────── Sheets ───────────────────────────── */

/** Phone unlocked before a name was required: ask for it once. */
function NameScreen({ onSave }: { onSave: (label: string) => void }) {
  const [label, setLabel] = useState('');
  return (
    <form
      className="space-y-4 pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (label.trim()) onSave(label.trim().slice(0, 60));
      }}
    >
      <p className="text-lg">Who&apos;s scanning on this phone? Your name is saved with each check-in so the office knows who scanned it.</p>
      <label className="block">
        <span className="block text-base font-semibold mb-1">Your name *</span>
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          required
          autoFocus
          autoCapitalize="words"
          className="w-full px-4 py-3 text-lg border border-gray-300 rounded-xl"
          placeholder="e.g. Lydia – front door"
        />
      </label>
      <button type="submit" disabled={!label.trim()} className="w-full py-3.5 text-xl font-bold bg-[#1B2E5B] text-white rounded-xl disabled:opacity-50">
        Start scanning
      </button>
    </form>
  );
}


/** Finish a walk-in who registered on the tablet: payment, check-in, then their label. */
function FinishWalkInSheet({
  person,
  tracksPayment,
  onClose,
  onFix,
  onDone,
}: {
  person: RosterPerson;
  tracksPayment: boolean;
  onClose: () => void;
  onFix: () => void;
  onDone: (checkIn: boolean, pay: DoorPayment | null) => void;
}) {
  const owes = tracksPayment && person.payment_status === 'due';
  const [payMethod, setPayMethod] = useState<'none' | 'check' | 'card' | 'amo'>('none');
  const [checkIn, setCheckIn] = useState(true);
  const place = [townshipLabel(person.township), person.county ? `${person.county} County` : null].filter(Boolean).join(', ');
  return (
    <Sheet title="Finish walk-in" onClose={onClose}>
      <div className="space-y-4">
        <div>
          <div className="text-3xl font-bold leading-tight">
            {person.first_name} {person.last_name}
          </div>
          {[person.title, person.registrant_type && person.registrant_type !== 'Attendee' ? person.registrant_type : null].filter(Boolean).length > 0 && (
            <div className="text-lg text-gray-700">
              {[person.title, person.registrant_type && person.registrant_type !== 'Attendee' ? person.registrant_type : null].filter(Boolean).join(' · ')}
            </div>
          )}
          {place && <div className="text-lg text-gray-700">{place}</div>}
          {person.organization && <div className="text-lg text-gray-700">{person.organization}</div>}
          {badgeNumberLabel(person) && <div className="text-lg font-bold text-[#C1272D]">{badgeNumberLabel(person)}</div>}
        </div>
        {person.email && (
          <div>
            <div className="text-base font-semibold text-gray-600 mb-1">Email</div>
            <div className="flex items-center gap-2">
              <div className="flex-1 min-w-0 px-3 py-2.5 bg-gray-100 rounded-xl text-lg break-all">{person.email}</div>
              <CopyButton text={person.email} />
            </div>
          </div>
        )}
        <button type="button" onClick={onFix} className="text-lg font-semibold text-[#1B2E5B] underline underline-offset-2">
          Fix a typo in their details
        </button>
        <label className="flex items-center gap-3 text-xl font-semibold py-1">
          <input type="checkbox" checked={checkIn} onChange={(e) => setCheckIn(e.target.checked)} className="h-7 w-7 shrink-0" />
          Check them in now
        </label>
        {owes && (
          <fieldset className="space-y-1">
            <legend className="text-xl font-bold mb-1">Payment</legend>
            {([
              ['check', 'Paid by check'],
              ['card', 'Paid by card via Square'],
              ['amo', 'Paid in AMO'],
              ['none', 'Not paid yet (listed for follow-up)'],
            ] as const).map(([v, label]) => (
              <label key={v} className="flex items-center gap-3 text-xl py-1.5">
                <input type="radio" name="finish-pay" checked={payMethod === v} onChange={() => setPayMethod(v)} className="h-7 w-7 shrink-0" />
                {label}
              </label>
            ))}
          </fieldset>
        )}
        <button
          type="button"
          onClick={() => onDone(checkIn, owes && payMethod !== 'none' ? { method: payMethod } : null)}
          className="w-full py-3.5 text-2xl font-bold bg-[#1B2E5B] text-white rounded-xl"
        >
          {checkIn ? 'Check in & print label' : 'Save & print label'}
        </button>
      </div>
    </Sheet>
  );
}

/** Walk-ins who signed up on the tablet or their phone: pick one to take payment, check in and print their label. */
function PendingWalkInsSheet({
  people,
  onClose,
  onPick,
  onShowQr,
  onAdd,
}: {
  people: RosterPerson[];
  onClose: () => void;
  onPick: (p: RosterPerson) => void;
  onShowQr: () => void;
  onAdd: () => void;
}) {
  return (
    <Sheet title="Walk-ins" onClose={onClose}>
      <div className="grid grid-cols-2 gap-2 mb-4">
        <button type="button" onClick={onAdd} className="flex items-center justify-center gap-2 py-3 bg-[#1B2E5B] text-white rounded-xl text-lg font-bold">
          <UserPlus className="w-5 h-5" /> Add walk-in
        </button>
        <button type="button" onClick={onShowQr} className="flex items-center justify-center gap-2 py-3 border-2 border-[#1B2E5B] text-[#1B2E5B] rounded-xl text-lg font-bold">
          <QrCode className="w-5 h-5" /> Sign-up QR
        </button>
      </div>
      <h3 className="text-lg font-bold mb-1">Waiting to check in ({people.length})</h3>
      {people.length ? (
        <>
          <p className="text-base text-gray-600 mb-3">Signed up on the tablet or their phone. Tap a name to take payment, check in and print their label.</p>
          <div className="flex flex-col gap-2">
            {people.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onPick(p)}
                className="w-full flex items-center justify-between gap-3 px-4 py-3 bg-white border-2 border-amber-300 rounded-xl text-left"
              >
                <span className="min-w-0">
                  <span className="block text-xl font-bold leading-tight">
                    {p.first_name} {p.last_name}
                  </span>
                  <span className="block text-base text-gray-600">
                    {[p.registrant_type && p.registrant_type !== 'Attendee' ? p.registrant_type : null, townshipLabel(p.township) || p.organization]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                {badgeNumberLabel(p) && <span className="flex-shrink-0 text-lg font-extrabold text-[#C1272D]">{badgeNumberLabel(p)}</span>}
              </button>
            ))}
          </div>
        </>
      ) : (
        <p className="text-base text-gray-600">No one right now. Walk-ins who sign up on the tablet or their phone show up here within a few seconds.</p>
      )}
    </Sheet>
  );
}

/** Big QR code for walk-ins to sign up on their own phone. Kept on the phone for when there's no signal. */
function SignupQrSheet({ courseId, eventName, onClose }: { courseId: string; eventName: string; onClose: () => void }) {
  const { src, error } = useSignupQr(courseId);
  return (
    <Sheet title="Walk-in sign-up" onClose={onClose}>
      <div className="text-center space-y-3">
        <div>
          <p className="text-2xl font-bold">Not registered?</p>
          <p className="text-xl">Scan to sign up on your phone</p>
          <p className="text-base text-gray-600 truncate">{eventName}</p>
        </div>
        <div className="flex justify-center">
          {src ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={src} alt="QR code to sign up" className="w-80 h-80 max-w-full" style={{ imageRendering: 'pixelated' }} />
          ) : (
            <div className="w-80 h-80 max-w-full bg-gray-100 rounded-xl flex items-center justify-center p-6 text-lg text-gray-600">
              {error || 'Loading…'}
            </div>
          )}
        </div>
        <p className="text-base text-gray-600">Then come to the desk to pay and get your badge.</p>
      </div>
    </Sheet>
  );
}

/** Big QR code of this scanner's link: a team member scans it, then enters the event PIN. */
function ShareScannerSheet({ courseId, eventName, onClose }: { courseId: string; eventName: string; onClose: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  // The event PIN (needs internet); undefined while loading, null if unavailable.
  const [pin, setPin] = useState<string | null | undefined>(undefined);
  // The event link's key: with no PIN, the QR code alone opens the scanner on their phone.
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => {
    fetch(`/api/scan/${courseId}/pin`, { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { pin: null }))
      .then((j) => {
        setPin(j.pin || null);
        setKey(j.key || null);
      })
      .catch(() => setPin(null));
  }, [courseId]);
  const base = typeof window !== 'undefined' ? window.location.origin + window.location.pathname : '';
  const url = key ? `${base}?k=${key}` : base;
  useEffect(() => {
    if (pin === undefined) return;
    QRCode.toDataURL(url, { margin: 1, width: 600, errorCorrectionLevel: 'M' })
      .then(setSrc)
      .catch(() => setSrc(null));
  }, [url, pin]);
  return (
    <Sheet title="Help scan" onClose={onClose}>
      <div className="text-center space-y-3">
        <div>
          <p className="text-xl">Scan to help check in attendees for</p>
          <p
            className={`font-bold whitespace-nowrap overflow-hidden text-ellipsis ${
              eventName.length <= 24 ? 'text-2xl' : eventName.length <= 30 ? 'text-xl' : eventName.length <= 36 ? 'text-lg' : 'text-base'
            }`}
          >
            {eventName}
          </p>
        </div>
        <div className="flex justify-center">
          {src ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={src} alt="QR code for the scanner link" className="w-72 h-72 max-w-full" style={{ imageRendering: 'pixelated' }} />
          ) : (
            <div className="w-72 h-72 bg-gray-100 rounded-xl" />
          )}
        </div>
        {pin ? (
          <div className="text-5xl font-extrabold text-[#1B2E5B]">
            PIN: <span className="tracking-[0.15em]">{pin}</span>
          </div>
        ) : pin === undefined ? (
          <div className="text-lg text-gray-600">Loading…</div>
        ) : !key ? (
          <div className="text-lg text-gray-600">No connection. Use the event link from the course page&apos;s Setup tab.</div>
        ) : null}
        <p className="text-sm text-gray-500 break-all">{base}</p>
      </div>
    </Sheet>
  );
}

/** Fix someone's name/title/township on the spot, then print a new NIIMBOT label. */
function FixDetailsSheet({
  courseId,
  person,
  substitute = false,
  onClose,
  onSaved,
}: {
  courseId: string;
  person: RosterPerson;
  // Someone else is attending on this registration: start with a blank name.
  substitute?: boolean;
  onClose: () => void;
  onSaved: (p: RosterPerson) => void;
}) {
  const [f, setF] = useState({
    first_name: substitute ? '' : person.first_name || '',
    last_name: substitute ? '' : person.last_name || '',
    email: '',
    title: substitute ? '' : person.title || '',
    township: person.township || '',
    county: person.county || '',
    organization: person.organization || '',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const field = (k: keyof typeof f, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block">
      <span className="block text-base font-semibold mb-1">{label}</span>
      <input value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} className="w-full px-3 py-3 text-lg border border-gray-300 rounded-xl" {...props} />
    </label>
  );
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.first_name.trim() || !f.last_name.trim()) return setErr('First and last name are required.');
    if (substitute && !f.email.trim()) return setErr('Email is required, so they can get their certificate.');
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/scan/${courseId}/edit`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          substitute ? { registrant_id: person.id, substitute: true, ...f } : { registrant_id: person.id, ...f, email: undefined }
        ),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save');
      onSaved(json.person);
    } catch (e: any) {
      setErr(e?.message === 'Failed to fetch' ? 'No connection. Try again when the phone is back online.' : e.message);
      setBusy(false);
    }
  };
  return (
    <Sheet title={substitute ? 'Someone else is attending' : 'Fix name & reprint label'} onClose={onClose}>
      <form onSubmit={save} className="space-y-3">
        {substitute && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-sm">
            Registration of <strong>{person.in_place_of || `${person.first_name} ${person.last_name}`}</strong>
            {badgeNumberLabel(person) ? ` (${badgeNumberLabel(person)})` : ''}. Enter the person who&apos;s attending instead.
            {person.in_place_of ? '' : ` ${person.first_name} ${person.last_name} stays on record as the registrant.`}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          {field('first_name', 'First name *', { autoCapitalize: 'words', autoFocus: substitute })}
          {field('last_name', 'Last name *', { autoCapitalize: 'words' })}
        </div>
        {substitute && field('email', 'Email * (for their certificate)', { type: 'email', inputMode: 'email', autoCapitalize: 'none' })}
        {field('title', 'Title', { autoCapitalize: 'words' })}
        <div className="grid grid-cols-2 gap-3">
          {field('township', 'Township', { autoCapitalize: 'words' })}
          {field('county', 'County', { autoCapitalize: 'words' })}
        </div>
        {field('organization', 'Organization (sponsors, speakers, vendors)', { autoCapitalize: 'words' })}
        {err && <p className="text-base text-red-600">{err}</p>}
        <button type="submit" disabled={busy} className="w-full py-3.5 text-lg font-semibold bg-[#1B2E5B] text-white rounded-xl disabled:opacity-50">
          {busy ? 'Saving…' : substitute ? 'Save and make their label' : 'Save and make new label'}
        </button>
        <p className="text-sm text-gray-500">
          {substitute
            ? 'Needs internet. They use this registration (badge number, QR code and payment). The original registrant is kept on record, and an AMO re-import won\'t undo it.'
            : 'Needs internet. Their badge number and QR code stay the same, so the old badge still scans. The fix is kept when the AMO list is imported again.'}
        </p>
      </form>
    </Sheet>
  );
}

function NoteSheet({
  courseId,
  person,
  onClose,
  onSaved,
}: {
  courseId: string;
  person: RosterPerson;
  onClose: () => void;
  onSaved: (note: string | null) => void;
}) {
  const [note, setNote] = useState(person.desk_note || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async (value: string) => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/scan/${courseId}/note`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ registrant_id: person.id, desk_note: value }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save');
      onSaved(json.desk_note ?? null);
    } catch (e: any) {
      setErr(e?.message === 'Failed to fetch' ? 'No connection. Try again when the phone is back online.' : e.message);
      setBusy(false);
    }
  };
  return (
    <Sheet title={`Note for ${person.first_name} ${person.last_name}`} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save(note);
        }}
        className="space-y-3"
      >
        <label className="block">
          <span className="block text-base font-semibold mb-1">Note for check-in</span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={300}
            rows={4}
            autoFocus
            placeholder="e.g. Paid by check in advance"
            className="w-full px-3 py-3 text-lg border border-gray-300 rounded-xl"
          />
        </label>
        {err && <p className="text-base text-red-600">{err}</p>}
        <button type="submit" disabled={busy} className="w-full py-3.5 text-lg font-semibold bg-[#1B2E5B] text-white rounded-xl disabled:opacity-50">
          {busy ? 'Saving…' : 'Save note'}
        </button>
        {person.desk_note && (
          <button type="button" disabled={busy} onClick={() => save('')} className="w-full py-3 text-lg font-semibold border-2 border-red-300 text-red-700 rounded-xl disabled:opacity-50">
            Remove note
          </button>
        )}
        <p className="text-sm text-gray-500">Needs internet. Same note as Attendees → Edit on the admin page. Other phones get it at their next sync.</p>
      </form>
    </Sheet>
  );
}

/** Checking out someone with no check-in today: ask them about what time they
 *  arrived. That time is saved as a hand-entered check-in, then the check-out. */
function ArrivalSheet({ person, today, onClose, onDone }: { person: RosterPerson; today: string; onClose: () => void; onDone: (time: string) => void }) {
  const [time, setTime] = useState('');
  const nowHM = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
  const late = !!time && time >= nowHM;
  return (
    <Sheet title="No check-in today" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (time && !late) onDone(time);
        }}
        className="space-y-3"
      >
        <p className="text-lg">
          <strong>
            {person.first_name} {person.last_name}
          </strong>{' '}
          didn&apos;t check in today. Ask them about what time they arrived.
        </p>
        <label className="block">
          <span className="block text-base font-semibold mb-1">They arrived at about</span>
          <input
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            max={nowHM}
            required
            className="w-full px-3 py-3 text-2xl border border-gray-300 rounded-xl"
          />
        </label>
        {late && <p className="text-base text-red-600">Pick a time before now.</p>}
        <button type="submit" disabled={!time || late} className="w-full py-3.5 text-lg font-semibold bg-red-600 text-white rounded-xl disabled:opacity-50">
          {time && !late ? `Check in at ${easternTime(easternToUtc(today, time))} & check out` : 'Check in & check out'}
        </button>
      </form>
    </Sheet>
  );
}

/** Question to ask them at their next check-in (v60): save their answer once
 *  asked, or add/change the question. Needs internet. */
function AskSheet({
  courseId,
  person,
  by,
  onClose,
  onSaved,
}: {
  courseId: string;
  person: RosterPerson;
  by: string;
  onClose: () => void;
  onSaved: (note: string | null, done: RosterPerson['ask_done']) => void;
}) {
  const [note, setNote] = useState(person.ask_note || '');
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const post = async (payload: Record<string, unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/scan/${courseId}/ask`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ registrant_id: person.id, by, ...payload }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save');
      onSaved(json.ask_note ?? null, json.ask_done ?? null);
    } catch (e: any) {
      setErr(e?.message === 'Failed to fetch' ? 'No connection. Try again when the phone is back online.' : e.message);
      setBusy(false);
    }
  };
  return (
    <Sheet title={`Ask ${person.first_name} ${person.last_name}`} onClose={onClose}>
      <div className="space-y-4">
        {person.ask_note && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              post({ action: 'resolve', answer });
            }}
            className="space-y-3"
          >
            <AskNote note={person.ask_note} />
            <label className="block">
              <span className="block text-base font-semibold mb-1">Their answer</span>
              <textarea
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                maxLength={300}
                rows={3}
                autoFocus
                placeholder="e.g. Yes, vegetarian"
                className="w-full px-3 py-3 text-lg border border-gray-300 rounded-xl"
              />
            </label>
            <button type="submit" disabled={busy} className="w-full py-3.5 text-lg font-semibold bg-green-600 text-white rounded-xl disabled:opacity-50 inline-flex items-center justify-center gap-2">
              <Check className="w-5 h-5" />
              {busy ? 'Saving…' : answer.trim() ? 'Asked, save answer' : 'Asked, no answer to note'}
            </button>
          </form>
        )}
        {!person.ask_note && person.ask_done && (
          <div className="rounded-xl bg-green-50 border border-green-200 px-3 py-2.5 text-lg">
            <div className="font-semibold text-green-800">Already asked{person.ask_done.by ? ` by ${person.ask_done.by}` : ''}</div>
            <div className="text-gray-800">{person.ask_done.question}</div>
            {person.ask_done.answer && <div className="text-gray-900 font-semibold">Answer: {person.ask_done.answer}</div>}
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            post({ ask_note: note });
          }}
          className={`space-y-3 ${person.ask_note ? 'pt-3 border-t border-gray-200' : ''}`}
        >
          <label className="block">
            <span className="block text-base font-semibold mb-1">{person.ask_note ? 'Or change the question' : 'Question to ask at their next check-in'}</span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={300}
              rows={3}
              autoFocus={!person.ask_note}
              placeholder="e.g. Ask if they want a vegetarian lunch tomorrow"
              className="w-full px-3 py-3 text-lg border border-gray-300 rounded-xl"
            />
          </label>
          <button type="submit" disabled={busy || note.trim() === (person.ask_note || '')} className="w-full py-3 text-lg font-semibold bg-[#1B2E5B] text-white rounded-xl disabled:opacity-40">
            {busy ? 'Saving…' : note.trim() ? (person.ask_note ? 'Save new question' : 'Save question') : 'Remove the question'}
          </button>
        </form>
        {err && <p className="text-base text-red-600">{err}</p>}
        <p className="text-sm text-gray-500">
          While there is a question, it shows in red whenever anyone finds or scans them. Needs internet. Other phones get it at their next sync.
        </p>
      </div>
    </Sheet>
  );
}

/** "Someone else will pay for them" (v58): pick the person at this event who
 *  pays (e.g. their trustee). The desk is asked to collect it when that person
 *  checks in, or from their Record payment. Needs internet. */
function PayerSheet({
  courseId,
  person,
  roster,
  by,
  online,
  onCancel,
  onSaved,
}: {
  courseId: string;
  person: RosterPerson;
  roster: RosterPerson[];
  by: string;
  online: boolean;
  onCancel: () => void;
  onSaved: (payerId: string | null) => void;
}) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Same email first: often the trustee who registered them.
  const email = (person.email || '').trim().toLowerCase();
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    const others = roster.filter((r) => r.id !== person.id && !r.cancelled);
    const hits = t
      ? others.filter(
          (r) =>
            `${r.first_name} ${r.last_name}`.toLowerCase().includes(t) ||
            `${r.last_name} ${r.first_name}`.toLowerCase().includes(t) ||
            (t.length >= 3 && `${r.township || ''} ${r.organization || ''}`.toLowerCase().includes(t))
        )
      : email
        ? others.filter((r) => (r.email || '').trim().toLowerCase() === email)
        : [];
    return hits.slice(0, 20);
  }, [q, roster, person.id, email]);
  const save = async (payerId: string | null) => {
    setBusy(payerId || 'none');
    setErr(null);
    try {
      const res = await fetch(`/api/scan/${courseId}/paid-by`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ registrant_id: person.id, payer_id: payerId, by }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save');
      onSaved(payerId);
    } catch (e: any) {
      setErr(e?.message === 'Failed to fetch' ? 'No connection. Try again when the phone is back online, or add a note instead.' : e.message);
      setBusy(null);
    }
  };
  return (
    <Sheet title={`Who will pay for ${person.first_name} ${person.last_name}?`} onClose={onCancel}>
      <div className="space-y-3">
        {!online && <p className="text-base text-amber-700">This needs internet. The phone looks offline right now.</p>}
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoFocus
          placeholder="Search name or township…"
          className="w-full px-3 py-3 text-lg border border-gray-300 rounded-xl"
        />
        {!q.trim() && list.length > 0 && <p className="text-sm text-gray-500">Registered with the same email:</p>}
        {q.trim() && !list.length && <p className="text-base text-gray-500">No one on this event&apos;s list matches.</p>}
        <ul className="space-y-2">
          {list.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                disabled={!!busy}
                onClick={() => save(r.id)}
                className="w-full text-left px-4 py-3 rounded-xl border-2 border-[#1B2E5B] text-[#1B2E5B] disabled:opacity-50"
              >
                <span className="block text-xl font-bold">
                  {busy === r.id ? 'Saving…' : `${r.first_name} ${r.last_name}`}
                </span>
                {(r.title || townshipLabel(r.township) || r.organization) && (
                  <span className="block text-base text-gray-600">{[r.title, townshipLabel(r.township) || r.organization].filter(Boolean).join(' · ')}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
        {person.paid_by_id && (
          <button
            type="button"
            disabled={!!busy}
            onClick={() => save(null)}
            className="w-full py-3 text-lg font-semibold border-2 border-gray-300 text-gray-700 rounded-xl disabled:opacity-50"
          >
            No one. They&apos;ll pay for themselves
          </button>
        )}
        {err && <p className="text-base text-red-600">{err}</p>}
        <p className="text-sm text-gray-500">
          The person paying must be on this event&apos;s list. When they check in (or you use Record payment on them), you&apos;re
          asked to collect for both.
        </p>
      </div>
    </Sheet>
  );
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 bg-black/40 flex items-end sm:items-center justify-center" onClick={onClose}>
      <div className="bg-white w-full sm:max-w-md max-h-[90dvh] rounded-t-2xl sm:rounded-2xl flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b">
          <h2 className="font-bold text-lg">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1">
            <X className="w-6 h-6" />
          </button>
        </div>
        <div className="overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}

/**
 * Search box on the scanner screen: type a last name to see the badge number
 * (to pull the badge from the box) and today's status. Typing records nothing;
 * "Check in"/"Check out" on a row is for someone without their badge.
 */
/** The event's days for the scanner header: "December 9, 2026", "December 9 – 10, 2026", or "Dec 9, Dec 11, 2026" when not back to back. */
function eventDatesLabel(days: string[]): string {
  const d = [...days].sort();
  const oneDay = 86_400_000;
  const back2back = d.every((x, i) => i === 0 || Date.parse(x) - Date.parse(d[i - 1]) === oneDay);
  if (back2back) return formatCourseDates(d[0], d.length > 1 ? d[d.length - 1] : null);
  return d.map((x) => formatCourseDates(x, null, 'short')).join(', ');
}

/** "Clay Township, Boone County", else the organization. */
function placeOf(p: RosterPerson): string | null {
  return [townshipLabel(p.township), p.county ? `${p.county} County` : null].filter(Boolean).join(', ') || p.organization || null;
}

function NameLookup({
  roster,
  todays,
  mode,
  onCheck,
  onAddWalkIn,
  onFix,
  onSubstitute,
  onNote,
  onAsk,
  onPay,
  payingFor,
  groupOf,
  nameOf,
  focus,
}: {
  focus?: { id: string; at: number } | null;
  payingFor: (id: string) => RosterPerson[];
  groupOf: (p: RosterPerson) => RosterPerson[];
  nameOf: (id?: string | null) => string | null;
  roster: RosterPerson[];
  todays: ScanRecord[];
  mode: Mode;
  onCheck: (p: RosterPerson) => void;
  onAddWalkIn: () => void;
  onFix: (p: RosterPerson) => void;
  onSubstitute: (p: RosterPerson) => void;
  onNote: (p: RosterPerson) => void;
  onAsk: (p: RosterPerson) => void;
  onPay: (p: RosterPerson) => void;
}) {
  const [q, setQ0] = useState('');
  // Opened from "Details / Edit" on a scan result: only that person is listed.
  const [only, setOnly] = useState<string | null>(null);
  // Results are short (name, title, place); "View" opens one person's details and buttons.
  const [openId, setOpenId] = useState<string | null>(null);
  const setQ = (v: string) => {
    setOnly(null);
    setOpenId(null);
    setQ0(v);
  };
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    const p = roster.find((x) => x.id === focus.id);
    if (!p) return;
    setQ0(`${p.first_name} ${p.last_name}`);
    setOnly(p.id);
    setTimeout(() => boxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);
  // The event tracks payment (anyone has a payment status): show it on every result.
  const tracksPayment = useMemo(() => roster.some((p) => p.payment_status), [roster]);
  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return [];
    if (only) return roster.filter((p) => p.id === only);
    return roster
      .filter(
        (p) =>
          `${p.first_name} ${p.last_name}`.toLowerCase().includes(t) ||
          `${p.last_name} ${p.first_name}`.toLowerCase().includes(t) ||
          // The original registrant's name finds who's attending in their place.
          (!!p.in_place_of && p.in_place_of.toLowerCase().includes(t)) ||
          (/^#?\d+$/.test(t) && !p.is_walk_in && String(p.badge_number ?? '') === t.replace('#', '')) ||
          // Township or organization, e.g. "Ohio" lists everyone from Ohio Township
          // (a trustee paying for their staff).
          (t.length >= 3 && `${p.township || ''} ${p.organization || ''}`.toLowerCase().includes(t))
      )
      .slice(0, 25);
  }, [q, roster, only]);
  // Today: checked in (green) / checked out (grey) / nothing yet.
  const stateFor = (id: string): 'in' | 'out' | null => {
    const mine = todays.filter((x) => x.registrant_id === id).sort((a, b) => a.scanned_at.localeCompare(b.scanned_at));
    if (!mine.length) return null;
    return mine[mine.length - 1].direction === 'out' ? 'out' : 'in';
  };
  const statusFor = (id: string) => {
    const mine = todays.filter((x) => x.registrant_id === id).sort((a, b) => a.scanned_at.localeCompare(b.scanned_at));
    const ins = mine.filter((x) => x.direction === 'in');
    const outs = mine.filter((x) => x.direction === 'out');
    return [ins.length ? `In ${easternTime(ins[0].scanned_at)}` : null, outs.length ? `Out ${easternTime(outs[outs.length - 1].scanned_at)}` : null]
      .filter(Boolean)
      .join(' · ');
  };
  return (
    <div className="px-3 scroll-mt-2" ref={boxRef}>
      <div className="relative">
        <Search className="w-6 h-6 absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Last name, township or #"
          autoComplete="off"
          className={`w-full pl-11 ${q ? 'pr-[6.5rem]' : 'pr-4'} py-4 text-xl bg-white border-2 border-gray-300 rounded-xl focus:outline-none focus:border-[#1B2E5B] [&::-webkit-search-cancel-button]:appearance-none`}
        />
        {q && (
          <button
            type="button"
            onClick={() => setQ('')}
            className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5 px-2 py-2 rounded-lg bg-gray-200 active:bg-gray-300 text-gray-800 text-base font-bold"
            aria-label="Clear search"
          >
            <X className="w-4 h-4" /> Clear
          </button>
        )}
      </div>
      {q.trim() && (
        <div className="mt-2 bg-white rounded-xl shadow-sm px-4">
          {!matches.length ? (
            <div className="py-4 flex flex-col gap-3">
              <p className="text-lg text-gray-700">
                No one by that name, so they&apos;re a walk-in.
              </p>
              <button
                type="button"
                onClick={() => {
                  setQ('');
                  onAddWalkIn();
                }}
                className="w-full flex items-center justify-center gap-2.5 py-3 bg-[#1B2E5B] text-white rounded-xl font-bold text-2xl"
              >
                <UserPlus className="w-7 h-7" /> Add walk-in
              </button>
            </div>
          ) : (
            <ul className="divide-y-2 divide-gray-200">
              {matches.map((p) => {
                const st = stateFor(p.id);
                const covers = payingFor(p.id);
                const payer = p.payment_status === 'due' ? nameOf(p.paid_by_id) : null;
                const group = groupOf(p);
                const groupDue = group.reduce((n, g) => n + (Number(g.balance_due) || 0), 0);
                const owes = p.payment_status === 'due' || (p.prior_unpaid || []).length > 0 || covers.length > 0 || group.length > 0;
                const action = 'w-full py-3.5 px-4 rounded-xl text-xl font-bold text-left border-2 bg-white border-[#1B2E5B] text-[#1B2E5B]';
                // One match (or opened from Details / Edit): show everything straight away.
                const onlyOne = matches.length === 1;
                const open = onlyOne || openId === p.id;
                return (
                  <li key={p.id} className="py-3">
                    <div className="flex items-center gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="font-bold text-2xl leading-tight">
                          {p.first_name} {p.last_name}
                        </div>
                      </div>
                      <div className="flex-shrink-0 flex items-center gap-3">
                        {badgeNumberLabel(p) ? (
                          <span className={`font-extrabold text-[#C1272D] text-right leading-none ${p.is_walk_in ? 'text-lg' : 'text-3xl'}`}>{badgeNumberLabel(p)}</span>
                        ) : p.is_walk_in ? (
                          <span className="text-lg font-extrabold text-[#1B2E5B] text-right">Walk-in</span>
                        ) : null}
                        {!onlyOne && (
                          <button
                            type="button"
                            onClick={() => setOpenId(open ? null : p.id)}
                            className={`px-4 py-2 rounded-xl text-lg font-bold border-2 border-[#1B2E5B] ${open ? 'bg-white text-[#1B2E5B]' : 'bg-[#1B2E5B] text-white'}`}
                          >
                            {open ? 'Hide' : 'View'}
                          </button>
                        )}
                      </div>
                    </div>
                    {/* Place on one line under the name, full width: township, county (else organization), plus any other organization. */}
                    {placeOf(p) && <div className="-mt-0.5 text-sm text-gray-600 leading-snug truncate">{[placeOf(p), extraOrganization(p)].filter(Boolean).join(' · ')}</div>}
                    {open && (
                      <>
                        {st && (
                          <div className="mt-2 flex items-center gap-2 whitespace-nowrap">
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-base font-bold text-white ${st === 'in' ? 'bg-green-600' : 'bg-gray-500'}`}
                            >
                              {st === 'in' ? 'Checked in' : 'Checked out'}
                            </span>
                            {statusFor(p.id) && <span className="text-lg font-semibold text-gray-800">{statusFor(p.id)}</span>}
                          </div>
                        )}
                    {(p.cancelled || tracksPayment) && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {p.cancelled && <span className="px-3 py-1 rounded-full text-base font-bold bg-red-600 text-white">CANCELLED</span>}
                        {tracksPayment && (
                          <span
                            className={`px-3 py-1 rounded-full text-base font-bold border ${
                              p.payment_status === 'due'
                                ? 'bg-red-100 text-red-700 border-red-300'
                                : p.payment_status === 'paid'
                                  ? 'bg-green-100 text-green-800 border-green-300'
                                  : 'bg-gray-100 text-gray-700 border-gray-300'
                            }`}
                          >
                            {paymentText(p)}
                          </span>
                        )}
                      </div>
                    )}
                    {p.in_place_of && <div className="mt-1 text-lg font-semibold text-amber-700">In place of {p.in_place_of}</div>}
                    {payer && <div className="mt-1 text-lg font-semibold text-amber-700">{payer} will pay for them</div>}
                    {covers.length > 0 && (
                      <div className="mt-1 text-lg font-semibold text-red-700">
                        Paying for {covers.map((c) => `${c.first_name} ${c.last_name}`).join(', ')}
                      </div>
                    )}
                    {group.length > 0 && (
                      <div className="mt-1 text-lg font-semibold text-amber-700">
                        Same email, also unpaid: {group.map((g) => `${g.first_name} ${g.last_name}`).join(', ')}
                        {groupDue ? ` · $${groupDue.toFixed(2)}` : ''}
                      </div>
                    )}
                    {p.email && (
                      <div className="mt-2 flex items-center gap-2">
                        <span className="flex-1 min-w-0 text-lg text-gray-700 break-all">{p.email}</span>
                        <CopyButton text={p.email} label="Copy email" />
                      </div>
                    )}
                    {p.ask_note && (
                      <button type="button" onClick={() => onAsk(p)} className="mt-2 block w-full text-left">
                        <AskNote note={p.ask_note} />
                      </button>
                    )}
                    {!p.ask_note && p.ask_done && (
                      <div className="mt-2 text-base text-green-800">
                        Asked: {p.ask_done.question}
                        {p.ask_done.answer ? <span className="font-semibold"> → {p.ask_done.answer}</span> : null}
                      </div>
                    )}
                    {p.desk_note && (
                      <div className="mt-2">
                        <DeskNote note={p.desk_note} />
                      </div>
                    )}
                    {p.cancelled && <div className="mt-1 text-base text-red-700">Came anyway? Check them in as usual.</div>}
                    {(p.prior_unpaid || []).map((d, i) => (
                      <div key={i} className="mt-1 text-lg font-semibold text-red-700">
                        Owes {d.balance_due ? `$${Number(d.balance_due).toFixed(2)} ` : ''}from {d.course_name}
                      </div>
                    ))}
                    <div className="mt-3 flex flex-col gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onCheck(p);
                          setQ('');
                        }}
                        className={action}
                      >
                        {mode === 'in' ? 'Check in without badge' : 'Check out without badge'}
                      </button>
                      {!p.is_walk_in && (
                        <button
                          type="button"
                          onClick={() => {
                            onSubstitute(p);
                            setQ('');
                          }}
                          className={action}
                        >
                          Someone else is attending
                        </button>
                      )}
                      {owes && (
                        <button type="button" onClick={() => onPay(p)} className={action}>
                          Record payment
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onFix(p);
                          setQ('');
                        }}
                        className={action}
                      >
                        Fix name &amp; reprint
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onNote(p);
                          setQ('');
                        }}
                        className={`${action} inline-flex items-center gap-2`}
                      >
                        <StickyNote className="w-5 h-5" />
                        {p.desk_note ? 'Edit note' : 'Add note'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onAsk(p);
                          setQ('');
                        }}
                        className={`${action} inline-flex items-center gap-2`}
                      >
                        <AlertTriangle className="w-5 h-5" />
                        {p.ask_note ? 'Asked? Add their answer' : 'Add question to ask'}
                      </button>
                    </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function WalkInSheet({
  mode,
  tracksPayment,
  onSave,
  onClose,
}: {
  mode: Mode;
  tracksPayment: boolean;
  onSave: (w: WalkInRecord, checkIn: boolean, payment: DoorPayment | null) => void;
  onClose: () => void;
}) {
  const [payMethod, setPayMethod] = useState<'none' | 'check' | 'card' | 'amo'>('none');
  const [f, setF] = useState({ first_name: '', last_name: '', title: '', township: '', county: '', organization: '', email: '', registrant_type: 'Attendee' });
  // Checked by default (most walk-ins are checking in); untick to only add them.
  const [checkIn, setCheckIn] = useState(true);
  const field = (k: keyof typeof f, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block">
      <span className="block text-base font-semibold mb-1">{label}</span>
      <input value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} className="w-full px-3 py-3 text-lg border border-gray-300 rounded-xl" {...props} />
    </label>
  );
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim());
  const ok = f.first_name.trim() && f.last_name.trim() && emailOk;
  // Sponsors, speakers and vendors come from a company, not a township.
  const usesOrg = ['Sponsor', 'Speaker', 'Resource Vendor'].includes(f.registrant_type);
  return (
    <Sheet title="Add walk-in" onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
            if (!ok) return;
          onSave(
            {
              id: randomId(),
              badge_token: randomBadgeToken(),
              first_name: f.first_name.trim(),
              last_name: f.last_name.trim(),
              title: f.title.trim() || undefined,
              registrant_type: f.registrant_type,
              township: f.township.trim() || undefined,
              county: f.county.trim() || undefined,
              organization: f.organization.trim() || undefined,
              email: f.email.trim(),
            },
            checkIn,
            tracksPayment && payMethod !== 'none' ? { method: payMethod } : null
          );
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          {field('first_name', 'First name *', { autoFocus: true, autoCapitalize: 'words' })}
          {field('last_name', 'Last name *', { autoCapitalize: 'words' })}
        </div>
        <div className="grid grid-cols-2 gap-3">
          {field('title', 'Title', { autoCapitalize: 'words' })}
          <label className="block">
            <span className="block text-base font-semibold mb-1">Type</span>
            <select
              value={f.registrant_type}
              onChange={(e) => setF((x) => ({ ...x, registrant_type: e.target.value }))}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-xl bg-white"
            >
              {REGISTRANT_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
        </div>
        {/* Sponsors, speakers and vendors: organization first; everyone can have both. */}
        {usesOrg && field('organization', 'Organization', { autoCapitalize: 'words', placeholder: 'Company or agency name' })}
        <div className="grid grid-cols-2 gap-3">
          {field('township', usesOrg ? 'Township (optional)' : 'Township', { autoCapitalize: 'words' })}
          {field('county', usesOrg ? 'County (optional)' : 'County', { autoCapitalize: 'words' })}
        </div>
        {!usesOrg && field('organization', 'Organization (optional)', { autoCapitalize: 'words', placeholder: 'Company or agency name' })}
        <div className="relative">
          {field('email', 'Email * (for their certificate)', { type: 'email', inputMode: 'email', autoCapitalize: 'none', required: true })}
          {f.email.trim() && (
            <div className="absolute right-2 bottom-2">
              <CopyButton text={f.email.trim()} />
            </div>
          )}
        </div>
        {f.email.trim() && !emailOk && <p className="text-sm text-red-600 -mt-2">Check the email: it should look like name@example.com.</p>}
        <label className="flex items-center gap-3 text-xl font-semibold py-1">
          <input type="checkbox" checked={checkIn} onChange={(e) => setCheckIn(e.target.checked)} className="h-7 w-7 shrink-0" />
          Check them in now
        </label>
        {tracksPayment && (
          <fieldset className="space-y-1">
            <legend className="text-xl font-bold mb-1">Payment</legend>
            {([
              ['check', 'Paid by check'],
              ['card', 'Paid by card via Square'],
              ['amo', 'Paid in AMO'],
              ['none', 'Not paid yet (listed for follow-up)'],
            ] as const).map(([v, label]) => (
              <label key={v} className="flex items-center gap-3 text-xl py-1.5">
                <input type="radio" name="walkin-pay" checked={payMethod === v} onChange={() => setPayMethod(v)} className="h-7 w-7 shrink-0" />
                {label}
              </label>
            ))}
          </fieldset>
        )}
        <button type="submit" disabled={!ok} className="w-full py-3.5 text-lg font-semibold bg-[#1B2E5B] text-white rounded-xl disabled:opacity-50">
          Add walk-in
        </button>
        {!ok && <p className="text-sm text-gray-500 text-center">First name, last name and email are required.</p>}
        <p className="text-sm text-gray-500">Works offline. It uploads with the scans when the phone is back online.</p>
      </form>
    </Sheet>
  );
}

/* ───────────────────────────── Layout bits ───────────────────────────── */

function Shell({ title, subtitle, children }: { title?: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="min-h-[100dvh] bg-gray-50 text-gray-900">
      <header className="bg-[#1B2E5B] text-white px-5 py-5">
        <div className="text-xs uppercase tracking-wide opacity-80">ITA badge scanner</div>
        {title && <h1 className="text-xl font-bold leading-tight mt-1">{title}</h1>}
        {subtitle && <div className="text-sm opacity-90 mt-0.5">{subtitle}</div>}
      </header>
      <main className="max-w-md mx-auto px-5 py-4">{children}</main>
    </div>
  );
}

function Notice({ title, body }: { title: string; body: string }) {
  return (
    <div className="text-center py-16">
      <h2 className="text-lg font-bold">{title}</h2>
      <p className="text-gray-600 mt-2">{body}</p>
    </div>
  );
}
