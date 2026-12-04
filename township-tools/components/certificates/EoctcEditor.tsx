"use client";

import { useEffect, useState } from 'react';
import { Download, ExternalLink, Loader2, RotateCcw, X } from 'lucide-react';
import {
  EOCTC_FIELDS,
  EOCTC_PAGE,
  EoctcFields,
  EoctcKey,
  downloadFilledEoctc,
  eoctcValue,
} from '@/lib/certificates/eoctc-pdf';
import { EOCTC_POSITIONS, SBOA_UPLOAD_URL } from '@/lib/certificates/sboa';

const ORDINAL = ['First', 'Second', 'Third', 'Fourth'];

function fmt(h: number) {
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
}

// Preview of the SBOA's EOCTC form, filled in from ITA certificates, with
// every field editable before it's downloaded. Edits are remembered in this
// browser (per person and term) so added hours aren't lost.
export function EoctcEditor({
  initial,
  itaHours,
  termYears,
  storageKey,
  fileName,
  onClose,
}: {
  initial: EoctcFields;
  itaHours: number[];
  termYears: number[];
  storageKey: string;
  fileName: string;
  onClose: () => void;
}) {
  const [f, setF] = useState<EoctcFields>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) return { ...initial, ...JSON.parse(saved) };
    } catch {}
    return initial;
  });
  const [focus, setFocus] = useState<EoctcKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(f));
    } catch {}
  }, [f, storageKey]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const set = (key: EoctcKey, v: string) =>
    setF((cur) => {
      if (key[0] === 'h' && key.length === 2) {
        const hours = [...cur.hours] as EoctcFields['hours'];
        hours[Number(key[1])] = v;
        return { ...cur, hours };
      }
      return { ...cur, [key]: v };
    });

  const edited = JSON.stringify(f) !== JSON.stringify(initial);

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      await downloadFilledEoctc(f, fileName);
    } catch (e: any) {
      setError(e.message || 'Could not make the form');
    } finally {
      setBusy(false);
    }
  };

  const input = (key: EoctcKey, label: string, hint?: React.ReactNode, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block">
      <span className="flex items-baseline justify-between gap-2 text-sm font-semibold text-gray-800 dark:text-gray-200">
        {label}
        {hint && <span className="text-xs font-normal text-gray-500">{hint}</span>}
      </span>
      <input
        value={eoctcValue(f, key)}
        onChange={(e) => set(key, e.target.value)}
        onFocus={() => setFocus(key)}
        onBlur={() => setFocus(null)}
        className="mt-1 w-full px-3 py-2 text-base bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2E5F7F]/40 dark:focus:ring-[#9CC7E0]/50"
        {...props}
      />
    </label>
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-stretch sm:items-center justify-center sm:p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      role="dialog"
      aria-modal="true"
      aria-label="Your EOCTC form"
    >
      <div className="bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 w-full max-w-5xl sm:rounded-xl shadow-xl flex flex-col max-h-full sm:max-h-[94vh]">
        <div className="flex items-center gap-3 px-5 py-3 border-b border-gray-200 dark:border-gray-800">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-[#2E5F7F] dark:text-white">Check your EOCTC form</h2>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              Change anything that&apos;s wrong and add training from other providers. The preview updates as you type.
            </p>
          </div>
          <button type="button" onClick={onClose} className="ml-auto p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto md:grid md:grid-cols-[1fr_340px]">
          {/* Preview of the real form. */}
          <div className="bg-gray-100 dark:bg-gray-900 p-4 md:p-6 md:overflow-y-auto">
            <div
              className="relative mx-auto max-w-[560px] bg-white shadow ring-1 ring-black/5"
              style={{ containerType: 'inline-size' }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/forms/EOCTC-preview.png" alt="SBOA EOCTC form" className="w-full block" />
              {EOCTC_FIELDS.map(({ key, rect: [x1, y1, x2, y2] }) => {
                const v = eoctcValue(f, key);
                return (
                  <div
                    key={key}
                    className={`absolute flex items-end justify-center text-black leading-none overflow-hidden whitespace-nowrap rounded-sm ${
                      focus === key ? 'bg-yellow-200/80 ring-1 ring-yellow-500' : v ? 'bg-sky-100/60' : ''
                    }`}
                    style={{
                      left: `${(x1 / EOCTC_PAGE.w) * 100}%`,
                      top: `${((EOCTC_PAGE.h - y2) / EOCTC_PAGE.h) * 100}%`,
                      width: `${((x2 - x1) / EOCTC_PAGE.w) * 100}%`,
                      height: `${((y2 - y1) / EOCTC_PAGE.h) * 100}%`,
                      fontSize: `${(11 / EOCTC_PAGE.w) * 100}cqw`,
                      fontFamily: 'Helvetica, Arial, sans-serif',
                      paddingBottom: '0.35cqw',
                    }}
                  >
                    {v}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Fields. */}
          <div className="p-5 space-y-3 md:overflow-y-auto">
            {input('name', 'Your name')}
            <label className="block">
              <span className="text-sm font-semibold text-gray-800 dark:text-gray-200">Official position</span>
              <select
                value={EOCTC_POSITIONS.some((p) => p.title === f.title) ? f.title : ''}
                onChange={(e) => {
                  const pos = EOCTC_POSITIONS.find((p) => p.title === e.target.value);
                  setF((cur) => ({ ...cur, title: pos?.title || '', ic: pos?.ic || '' }));
                }}
                onFocus={() => setFocus('title')}
                onBlur={() => setFocus(null)}
                className="mt-1 w-full px-3 py-2 text-base bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2E5F7F]/40 dark:focus:ring-[#9CC7E0]/50"
              >
                <option value="">Select official position</option>
                {EOCTC_POSITIONS.map((p) => (
                  <option key={p.title} value={p.title}>
                    {p.title}
                  </option>
                ))}
              </select>
            </label>
            {input('subdivision', 'Political subdivision', 'e.g. Center Township, Marion County')}
            <div>
              <span className="text-sm font-semibold text-gray-800 dark:text-gray-200">Indiana Code</span>
              <div className="mt-1 px-3 py-2 text-base rounded-lg bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-800 text-gray-700 dark:text-gray-300">
                {f.ic ? `IC ${f.ic}` : <span className="text-gray-400">Pick your position</span>}
              </div>
              <div className="text-xs text-gray-500 mt-0.5">Filled in from your position.</div>
            </div>
            <div className="pt-1">
              <div className="text-sm font-semibold text-gray-800 dark:text-gray-200">Training hours</div>
              <div className="grid grid-cols-2 gap-3 mt-1">
                {termYears.map((y, i) => (
                  <div key={y}>
                    {input(`h${i}` as EoctcKey, `${ORDINAL[i]} year · ${y}`, undefined, { inputMode: 'decimal' })}
                    <div className="text-xs text-gray-500 mt-0.5">ITA: {fmt(itaHours[i] || 0)} hrs</div>
                  </div>
                ))}
              </div>
            </div>
            {input('date', 'Date', 'optional — or write it when you sign')}
            <p className="text-xs text-gray-500">Sign the form after you download it, then upload it at the SBOA gateway.</p>
            {edited && (
              <button
                type="button"
                onClick={() => setF(initial)}
                className="inline-flex items-center gap-1 text-sm text-gray-600 dark:text-gray-400 underline"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Start over with my ITA details
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 px-5 py-3 border-t border-gray-200 dark:border-gray-800">
          {error && <span className="text-sm text-red-700 dark:text-red-300 mr-2">{error}</span>}
          <a
            href={SBOA_UPLOAD_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="hidden sm:inline-flex items-center gap-1 text-sm text-[#2E5F7F] dark:text-[#9CC7E0] underline"
          >
            SBOA gateway <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto px-4 py-2 rounded-lg border border-gray-300 dark:border-gray-700 font-medium hover:bg-gray-50 dark:hover:bg-gray-900"
          >
            Close
          </button>
          <button
            type="button"
            onClick={download}
            disabled={busy}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2E5F7F] text-white font-semibold hover:bg-[#244B65] dark:bg-[#3A7699] dark:hover:bg-[#2E5F7F] disabled:opacity-60"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Download PDF
          </button>
        </div>
      </div>
    </div>
  );
}
