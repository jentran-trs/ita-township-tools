"use client";

import { useEffect, useMemo, useState } from 'react';
import { Download, ExternalLink, Loader2, RotateCcw, X } from 'lucide-react';
import {
  EOCTC_FIELDS,
  EOCTC_PAGE,
  EoctcFields,
  EoctcKey,
  downloadFilledEoctc,
  eoctcValue,
  fitSignature,
} from '@/lib/certificates/eoctc-pdf';
import { EOCTC_POSITIONS, SBOA_UPLOAD_URL } from '@/lib/certificates/sboa';
import { ScaledCertificate, useCertificateStage, type StagedCertificate } from './CertificateStage';
import { SignaturePad } from './SignaturePad';

const ORDINAL = ['First', 'Second', 'Third', 'Fourth'];

export function isPreOffice(courseName: string) {
  return /new (trustee|elected|official)/i.test(courseName);
}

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
  proof,
  heldYears,
  preTerm,
  onClose,
}: {
  initial: EoctcFields;
  itaHours: number[];
  termYears: number[];
  storageKey: string;
  // ITA certificates in the term, added behind the form as proof for the
  // years that have hours on the form.
  proof: (StagedCertificate & { year: number })[];
  // Years of certificates in the term still waiting on payment (not added).
  heldYears: number[];
  // Training after the election but before the term began (e.g. New Trustee
  // Training in December); people choose which to add.
  preTerm: (StagedCertificate & { hours: number })[];
  onClose: () => void;
}) {
  // Only what the person changed is remembered (hours by calendar year), so
  // next year the form still fills in the new year's ITA hours.
  const [f, setF] = useState<EoctcFields>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
      if (saved && saved.v === 2) {
        const hours = initial.hours.map((h, i) => saved.hours?.[termYears[i]] ?? h) as EoctcFields['hours'];
        return { ...initial, ...saved.fields, hours };
      }
    } catch {}
    return initial;
  });
  const [focus, setFocus] = useState<EoctcKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Attach certificates only for the years with hours filled in on the form.
  const filledYears = termYears.filter((_, i) => f.hours[i].trim() !== '');
  const filledKey = filledYears.join(',');
  const [prePicked, setPrePicked] = useState<Set<string>>(
    () =>
      new Set(
        // Pre-office training (New Trustee/Official) is ticked by default:
        // under IC 36-6-4-20 it counts toward the first year's 14 hours.
        preTerm.filter((p) => isPreOffice(p.data.course.name)).map((p) => p.data.credential_id)
      )
  );
  const preKey = Array.from(prePicked).sort().join(',');
  // First-year ITA hours: that year's training plus the ticked training from
  // before the term.
  const firstYearIta = (picked: Set<string>) =>
    (itaHours[0] || 0) + preTerm.filter((p) => picked.has(p.data.credential_id)).reduce((t, p) => t + p.hours, 0);
  const prePickedHours = firstYearIta(prePicked) - (itaHours[0] || 0);
  // Every certificate offered as proof; people can untick any of them.
  const proofOffered = useMemo(
    () => [
      ...preTerm.filter((p) => prePicked.has(p.data.credential_id)),
      ...proof.filter((p) => filledYears.includes(p.year)),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [proof, preTerm, filledKey, preKey]
  );
  const [leftOut, setLeftOut] = useState<Set<string>>(() => new Set());
  const proofNow = useMemo(
    () => proofOffered.filter((p) => !leftOut.has(p.data.credential_id)),
    [proofOffered, leftOut]
  );
  const toggleLeftOut = (id: string) =>
    setLeftOut((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const heldCount = heldYears.filter((y) => filledYears.includes(y)).length;
  const [withProof, setWithProof] = useState(true);
  const [progress, setProgress] = useState<string | null>(null);
  // Signature image (PNG data URL) and its pixel size; never saved.
  const [sig, setSig] = useState<{ png: string; w: number; h: number } | null>(null);
  const onSignature = (png: string | null) => {
    if (!png) return setSig(null);
    const img = new Image();
    img.onload = () => setSig({ png, w: img.naturalWidth, h: img.naturalHeight });
    img.src = png;
    // Date it today when they sign, unless they've typed a date.
    setF((cur) =>
      cur.date ? cur : { ...cur, date: new Date().toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' }) }
    );
  };
  const { stage, capture, render } = useCertificateStage(proofOffered);

  useEffect(() => {
    try {
      const fields: Partial<EoctcFields> = {};
      for (const k of ['name', 'title', 'subdivision', 'ic'] as const) if (f[k] !== initial[k]) fields[k] = f[k];
      const hours: Record<number, string> = {};
      termYears.forEach((y, i) => {
        if (f.hours[i] !== initial.hours[i]) hours[y] = f.hours[i];
      });
      localStorage.setItem(storageKey, JSON.stringify({ v: 2, fields, hours }));
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      const jpegs =
        withProof && proofNow.length
          ? await capture(
              (done, total) => setProgress(done < total ? `Adding certificate ${done + 1} of ${total}…` : 'Saving…'),
              new Set(proofNow.map((p) => p.data.credential_id))
            )
          : [];
      // e.g. "EOCTC 2027-2030 Jane Smith.pdf", from the name on the form.
      const who = f.name.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim();
      const fileName = `EOCTC ${termYears[0]}-${termYears[3]}${who ? ` ${who}` : ''}.pdf`;
      await downloadFilledEoctc(f, fileName, jpegs, sig?.png || null);
    } catch (e: any) {
      setError(e.message || 'Could not make the form');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const input = (
    key: EoctcKey,
    label: string,
    hint?: React.ReactNode,
    props: React.InputHTMLAttributes<HTMLInputElement> = {},
    // A longer hint on its own line under the label.
    hintBelow?: React.ReactNode
  ) => (
    <label className="block">
      <span className="flex items-baseline justify-between gap-2 text-sm font-semibold text-gray-800 dark:text-gray-200">
        {label}
        {hint && <span className="text-xs font-normal text-gray-500">{hint}</span>}
      </span>
      {hintBelow && <span className="block text-xs text-gray-500">{hintBelow}</span>}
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
      className="fixed inset-0 z-[60] bg-black/50 flex items-stretch sm:items-center justify-center sm:p-3"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      role="dialog"
      aria-modal="true"
      aria-label="Your EOCTC form"
    >
      <div className="bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 w-full max-w-[1200px] sm:rounded-xl shadow-xl flex flex-col max-h-full sm:max-h-[94vh]">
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

        <div className="flex-1 min-h-0 overflow-y-auto md:grid md:grid-cols-[1fr_440px]">
          {/* Preview of the real form. */}
          <div className="bg-gray-100 dark:bg-gray-900 p-4 md:p-6 md:overflow-y-auto">
            <div
              className="relative mx-auto max-w-[620px] bg-white shadow ring-1 ring-black/5"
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
              {sig &&
                (() => {
                  const b = fitSignature(sig.w, sig.h);
                  return (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={sig.png}
                      alt="Your signature"
                      className="absolute"
                      style={{
                        left: `${(b.x / EOCTC_PAGE.w) * 100}%`,
                        top: `${((EOCTC_PAGE.h - b.y - b.height) / EOCTC_PAGE.h) * 100}%`,
                        width: `${(b.width / EOCTC_PAGE.w) * 100}%`,
                        height: `${(b.height / EOCTC_PAGE.h) * 100}%`,
                      }}
                    />
                  );
                })()}
            </div>
            {/* The certificates offered as proof, each with a tick box. */}
            {withProof && proofOffered.length > 0 && (
              <div className="mx-auto max-w-[620px] mt-6 space-y-5">
                <div>
                  <p className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                    Attached as proof ({proofNow.length} of {proofOffered.length})
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">Untick any certificate you don&apos;t want to attach.</p>
                </div>
                {proofOffered.map((it) => {
                  const id = it.data.credential_id;
                  const on = !leftOut.has(id);
                  const page = on ? proofNow.findIndex((p) => p.data.credential_id === id) + 2 : null;
                  return (
                    <div key={id}>
                      <label className="flex items-center gap-2.5 mb-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => toggleLeftOut(id)}
                          className="w-4 h-4 accent-[#2E5F7F]"
                        />
                        <span className={`text-sm ${on ? 'font-semibold text-gray-800 dark:text-gray-200' : 'text-gray-500'}`}>
                          {it.data.course.name}
                        </span>
                        <span className="text-xs text-gray-500">{on ? `Page ${page}` : 'Not attached'}</span>
                      </label>
                      <div
                        onClick={() => toggleLeftOut(id)}
                        className={`cursor-pointer bg-white shadow ring-1 ring-black/5 transition-opacity ${on ? '' : 'opacity-30 grayscale'}`}
                      >
                        <ScaledCertificate>{render(it)}</ScaledCertificate>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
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
            {input(
              'subdivision',
              'Political subdivision',
              undefined,
              {},
              'e.g. Center Township, Marion County'
            )}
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
                    <div className="text-xs text-gray-500 mt-0.5">
                      ITA: {fmt(i === 0 ? firstYearIta(prePicked) : itaHours[i] || 0)} hrs
                      {i === 0 && prePickedHours > 0 && ` (incl. ${fmt(prePickedHours)} before your term)`}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="pt-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-semibold text-gray-800 dark:text-gray-200">Signature</span>
                <span className="text-xs text-gray-500">optional — or sign it after printing</span>
              </div>
              <div className="mt-1">
                <SignaturePad name={f.name} onChange={onSignature} />
              </div>
            </div>
            {input('date', 'Date', sig ? 'filled in when you signed' : 'optional')}
            <label className="flex items-start gap-2.5 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={withProof}
                onChange={(e) => setWithProof(e.target.checked)}
                disabled={!proofOffered.length}
                className="mt-1 w-4 h-4 accent-[#2E5F7F]"
              />
              <span className="text-sm">
                <span className="font-semibold text-gray-800 dark:text-gray-200">
                  Add my ITA certificates as proof ({proofNow.length})
                </span>
                <span className="block text-xs text-gray-500">
                  One PDF: the form first, then your ITA certificates for each year with hours on the form
                  {filledYears.length ? ` (${filledYears.join(', ')})` : ''}
                  {prePicked.size > 0 ? ', plus the training before your term you tick below' : ''}.
                  {heldCount > 0 &&
                    ` ${heldCount} certificate${heldCount === 1 ? ' is' : 's are'} waiting on payment and can't be added yet.`}
                </span>
              </span>
            </label>
            {withProof && preTerm.length > 0 && (
              <div className="pl-[26px] -mt-1">
                <div className="text-sm font-semibold text-gray-800 dark:text-gray-200">
                  {termYears[0] - 1} training, before your term began
                </div>
                <div className="text-xs text-gray-500 mb-1">
                  New Trustee Training counts toward your first year&apos;s 14 hours (IC 36-6-4-20). Ticked hours are added to
                  your first year.
                </div>
                <ul className="space-y-1">
                  {preTerm.map((p) => {
                    const id = p.data.credential_id;
                    return (
                      <li key={id}>
                        <label className="flex items-start gap-2 text-sm cursor-pointer">
                          <input
                            type="checkbox"
                            checked={prePicked.has(id)}
                            onChange={(e) => {
                              const next = new Set(prePicked);
                              if (e.target.checked) next.add(id);
                              else next.delete(id);
                              setPrePicked(next);
                              // Keep the first year's hours in step, unless they typed their own.
                              const before = fmt(firstYearIta(prePicked));
                              const after = fmt(firstYearIta(next));
                              setF((cur) =>
                                cur.hours[0] === before || (before === '0' && cur.hours[0] === '')
                                  ? { ...cur, hours: [after === '0' ? '' : after, cur.hours[1], cur.hours[2], cur.hours[3]] }
                                  : cur
                              );
                            }}
                            className="mt-0.5 w-4 h-4 accent-[#2E5F7F]"
                          />
                          <span>
                            {p.data.course.name}
                            <span className="text-gray-500">
                              {' '}
                              · {new Date(p.data.course.course_date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} · {fmt(p.hours)} hrs
                            </span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            <p className="text-xs text-gray-500">
              {sig ? 'Download it, then upload the PDF at the SBOA gateway.' : 'Sign it above, or after you download it. Then upload the PDF at the SBOA gateway.'}
            </p>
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
          {progress && <span className="text-sm text-gray-600 dark:text-gray-400 mr-2">{progress}</span>}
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
            {withProof && proofNow.length ? 'Download form + certificates' : 'Download form'}
          </button>
        </div>
      </div>
      {withProof && stage}
    </div>
  );
}
