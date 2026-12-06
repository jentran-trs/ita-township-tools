"use client";

import { useState } from 'react';
import { Check, Copy, CreditCard, FileCheck2, Globe, StickyNote, UserCheck, X } from 'lucide-react';

// How someone paid at the door. Only the method is recorded — no check
// photos or check/card details, since those are sensitive.
export type DoorPayment = { method: 'check' | 'card' | 'amo' };

/** "Paid by check" / "Paid by card via Square" / "Paid in AMO". */
export const DOOR_METHOD_LABEL: Record<DoorPayment['method'], string> = {
  check: 'Paid by check',
  card: 'Paid by card via Square',
  amo: 'Paid in AMO',
};

const money = (n: number | null | undefined) => (n == null ? '' : `$${Number(n).toFixed(2)}`);

/**
 * Shown when someone who owes checks in: paid by check, paid by card via Square,
 * or check in without payment (they're then listed for Jen's follow-up).
 */
export function PaymentSheet({
  name,
  balance,
  onDone,
  onCancel,
  paymentOnly,
  note,
  email,
}: {
  name: string;
  balance: number | null | undefined;
  email?: string | null;
  // The office's note for the desk (v53), e.g. "Payment arranged, don't collect".
  note?: string | null;
  onDone: (payment: DoorPayment | null) => void;
  onCancel: () => void;
  // Recording a payment ahead of time (e.g. a trustee paying for staff): no check-in.
  paymentOnly?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-40 bg-black/40 flex items-end sm:items-center justify-center" onClick={onCancel}>
      <div className="bg-white w-full sm:max-w-md max-h-[92dvh] rounded-t-2xl sm:rounded-2xl flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between px-4 py-3 border-b">
          <div>
            <div className="text-xs font-bold uppercase tracking-wide text-red-600">Payment due{balance ? ` · ${money(balance)}` : ''}</div>
            <h2 className="font-bold text-lg leading-tight">{name}</h2>
          </div>
          <button type="button" onClick={onCancel} aria-label="Cancel" className="p-1">
            <X className="w-6 h-6" />
          </button>
        </div>
        <div className="overflow-y-auto p-4 space-y-3">
          <DeskNote note={note} />
          <EmailCopy email={email} />
          <BigChoice icon={<FileCheck2 className="w-6 h-6" />} label="Paid by check" onClick={() => onDone({ method: 'check' })} />
          <BigChoice icon={<CreditCard className="w-6 h-6" />} label="Paid by card via Square" onClick={() => onDone({ method: 'card' })} />
          <BigChoice
            icon={<Globe className="w-6 h-6" />}
            label="Paid in AMO"
            hint="Paid online; not yet in the list we imported"
            onClick={() => onDone({ method: 'amo' })}
          />
          {paymentOnly ? (
            <p className="text-sm text-gray-600">
              Records the payment only. They are <strong>not</strong> checked in; scan their badge when they arrive.
            </p>
          ) : (
            <BigChoice
              icon={<UserCheck className="w-6 h-6" />}
              label="Check in without payment"
              hint="They'll be listed for follow-up"
              onClick={() => onDone(null)}
              quiet
            />
          )}
        </div>
      </div>
    </div>
  );
}

function BigChoice({ icon, label, hint, onClick, quiet }: { icon: React.ReactNode; label: string; hint?: string; onClick: () => void; quiet?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full flex items-center gap-3 px-4 py-4 rounded-xl text-left border-2 ${
        quiet ? 'border-gray-200 text-gray-700' : 'border-[#1B2E5B] text-[#1B2E5B]'
      }`}
    >
      {icon}
      <span>
        <span className="block text-lg font-bold">{label}</span>
        {hint && <span className="block text-sm text-gray-500">{hint}</span>}
      </span>
    </button>
  );
}

/**
 * Someone at this event still owes for an earlier one: collect it at the door
 * (check or card, marks the earlier event paid), or check in without
 * collecting (the flag stays for follow-up).
 */
export function PriorDebtSheet({
  name,
  debts,
  onDone,
  onCancel,
  paymentOnly,
  alsoDue,
  note,
  email,
}: {
  name: string;
  note?: string | null;
  email?: string | null;
  // They also owe for this event: taken on the next screen.
  alsoDue?: number | null | false;
  debts: { course_name: string; balance_due: number | null; matched_by: 'email' | 'name' }[];
  onDone: (payment: DoorPayment | null) => void;
  onCancel: () => void;
  // Recording the payment ahead of check-in.
  paymentOnly?: boolean;
}) {
  const total = debts.reduce((sum, d) => sum + (d.balance_due || 0), 0);
  return (
    <div className="fixed inset-0 z-40 bg-black/40 flex items-end sm:items-center justify-center" onClick={onCancel}>
      <div className="bg-white w-full sm:max-w-md max-h-[92dvh] rounded-t-2xl sm:rounded-2xl flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between px-4 py-3 border-b">
          <div>
            <div className="text-xs font-bold uppercase tracking-wide text-red-600">
              Unpaid from a previous event{total ? ` · ${money(total)}` : ''}
            </div>
            <h2 className="font-bold text-lg leading-tight">{name}</h2>
          </div>
          <button type="button" onClick={onCancel} aria-label="Cancel" className="p-1">
            <X className="w-6 h-6" />
          </button>
        </div>
        <div className="overflow-y-auto p-4 space-y-3">
          <DeskNote note={note} />
          <ul className="text-sm text-gray-800 space-y-1">
            {debts.map((d, i) => (
              <li key={i}>
                • <strong>{d.course_name}</strong>
                {d.balance_due ? ` · ${money(d.balance_due)} due` : ''}
                {d.matched_by === 'name' && <span className="text-gray-500"> (matched by name — confirm it&apos;s them)</span>}
              </li>
            ))}
          </ul>
          <p className="text-sm text-gray-600">Please collect this before checking them in.</p>
          <EmailCopy email={email} />
          {alsoDue !== undefined && alsoDue !== false && (
            <p className="text-sm font-semibold text-amber-700">
              Also owes {alsoDue ? money(alsoDue) : 'a balance'} for this event. You&apos;ll take that on the next screen.
            </p>
          )}
          <BigChoice icon={<FileCheck2 className="w-6 h-6" />} label="Collected by check" onClick={() => onDone({ method: 'check' })} />
          <BigChoice icon={<CreditCard className="w-6 h-6" />} label="Collected by card via Square" onClick={() => onDone({ method: 'card' })} />
          <BigChoice icon={<Globe className="w-6 h-6" />} label="Already paid in AMO" onClick={() => onDone({ method: 'amo' })} />
          {!paymentOnly && (
            <BigChoice
              icon={<UserCheck className="w-6 h-6" />}
              label="Check in without collecting"
              hint="It stays flagged for follow-up"
              onClick={() => onDone(null)}
              quiet
            />
          )}
        </div>
      </div>
    </div>
  );
}

/** The office's note for the check-in desk (v53), shown above the payment choices. */
export function DeskNote({ note }: { note?: string | null }) {
  if (!note) return null;
  return (
    <div className="flex items-start gap-2 text-xl font-bold leading-snug rounded-xl bg-yellow-100 px-3 py-2.5">
      <StickyNote className="w-6 h-6 mt-0.5 flex-shrink-0 text-orange-600" />
      <span>
        <span className="text-orange-600 uppercase tracking-wide">Note:</span> <span className="text-gray-900">{note}</span>
      </span>
    </div>
  );
}

/** Copy to the clipboard (e.g. an email into the Square card reader). */
export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Older browsers: copy through a hidden field.
      const t = document.createElement('textarea');
      t.value = text;
      t.style.position = 'fixed';
      t.style.opacity = '0';
      document.body.appendChild(t);
      t.select();
      try {
        document.execCommand('copy');
      } catch {}
      document.body.removeChild(t);
    }
    setDone(true);
    setTimeout(() => setDone(false), 1500);
  };
  return (
    <button
      type="button"
      onClick={copy}
      className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-lg font-bold ${done ? 'bg-green-600 text-white' : 'bg-gray-200 text-gray-900 active:bg-gray-300'}`}
      aria-label={`${label} ${text}`}
    >
      {done ? <Check className="w-5 h-5" /> : <Copy className="w-5 h-5" />}
      {done ? 'Copied' : label}
    </button>
  );
}

/** Their email with a Copy button, for typing into the card reader. */
export function EmailCopy({ email }: { email?: string | null }) {
  if (!email) return null;
  return (
    <div>
      <div className="text-base font-semibold text-gray-600 mb-1">Email (for the card reader)</div>
      <div className="flex items-center gap-2">
        <div className="flex-1 min-w-0 px-3 py-2.5 bg-gray-100 rounded-xl text-lg break-all">{email}</div>
        <CopyButton text={email} />
      </div>
    </div>
  );
}
