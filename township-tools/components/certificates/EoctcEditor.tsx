"use client";

import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, ExternalLink, FileText, Loader2, Paperclip, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import {
  EOCTC_FIELDS,
  EOCTC_PAGE,
  EoctcFields,
  EoctcKey,
  OtherCertificateFile,
  TrainingLogEntry,
  buildEoctcPdf,
  downloadPdf,
  eoctcValue,
  fitSignature,
} from '@/lib/certificates/eoctc-pdf';
import { EOCTC_POSITIONS, SBOA_UPLOAD_URL } from '@/lib/certificates/sboa';
import { ScaledCertificate, useCertificateStage, type StagedCertificate } from './CertificateStage';
import { SignaturePad } from './SignaturePad';

const ORDINAL = ['First', 'Second', 'Third', 'Fourth'];
const MAX_FILE_MB = 20;
// IC 36-6-4-20: 14 hours in the first year, 36 over three years.
const FIRST_YEAR_HOURS = 14;
const THREE_YEAR_HOURS = 36;

export function isPreOffice(courseName: string) {
  return /new (trustee|elected|official)/i.test(courseName);
}

function fmt(h: number) {
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
}

function shortDate(iso: string) {
  const d = new Date(iso + 'T12:00:00');
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// An ITA certificate that can count toward the form.
export type ItaTraining = StagedCertificate & {
  year: number; // calendar year of the training
  hours: number;
  termIndex: number; // 0–3: which year of the term its hours count in
  preTerm: boolean; // before the term began (counts in the first year)
};

// Training from another provider, added by the person. Self-reported.
type OtherTraining = { id: string; name: string; provider: string; date: string; hours: string; fileName?: string };
type OtherFile = OtherCertificateFile & { name: string; pages?: number; previewUrl?: string };

const newId = () => Math.random().toString(36).slice(2, 10);

// Read a certificate file people pick: PDFs as they are, JPG/PNG as images,
// other image types converted to JPG in the browser. Nothing is uploaded.
async function readCertificateFile(file: File): Promise<OtherFile> {
  if (file.size > MAX_FILE_MB * 1024 * 1024) throw new Error(`That file is over ${MAX_FILE_MB} MB.`);
  const lower = file.name.toLowerCase();
  if (file.type === 'application/pdf' || lower.endsWith('.pdf')) {
    const bytes = await file.arrayBuffer();
    const { PDFDocument } = await import('pdf-lib');
    try {
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
      return { kind: 'pdf', bytes, name: file.name, pages: doc.getPageCount() };
    } catch {
      throw new Error("That PDF couldn't be opened. Try saving it again, or use a photo of the certificate.");
    }
  }
  if (file.type === 'image/jpeg' || /\.jpe?g$/.test(lower)) {
    return { kind: 'jpg', bytes: await file.arrayBuffer(), name: file.name, previewUrl: URL.createObjectURL(file) };
  }
  if (file.type === 'image/png' || lower.endsWith('.png')) {
    return { kind: 'png', bytes: await file.arrayBuffer(), name: file.name, previewUrl: URL.createObjectURL(file) };
  }
  if (file.type.startsWith('image/')) {
    try {
      const bmp = await createImageBitmap(file);
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(bmp, 0, 0);
      const blob: Blob = await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej()), 'image/jpeg', 0.9));
      return { kind: 'jpg', bytes: await blob.arrayBuffer(), name: file.name, previewUrl: URL.createObjectURL(blob) };
    } catch {}
  }
  throw new Error('Use a PDF, JPG or PNG file.');
}

// The SBOA's EOCTC form, filled in from the training people tick: their ITA
// certificates and any training from other providers they add (with that
// certificate). Downloads one PDF: form, training log, ITA certificates,
// other certificates. What they change is remembered in this browser (per
// person and term); added files are not.
export function EoctcEditor({
  initial,
  termYears,
  filingYear,
  storageKey,
  ita,
  heldYears,
  onClose,
}: {
  initial: EoctcFields;
  termYears: number[];
  // The year the next form covers; ITA training up to it is ticked to start.
  filingYear: number;
  storageKey: string;
  // ITA certificates from the term and the year before it.
  ita: ItaTraining[];
  // Years with certificates still waiting on payment (can't be added yet).
  heldYears: number[];
  onClose: () => void;
}) {
  const defaultPicked = useMemo(
    () =>
      new Set(
        ita.filter((t) => (t.preTerm ? isPreOffice(t.data.course.name) : t.year <= filingYear)).map((t) => t.data.credential_id)
      ),
    [ita, filingYear]
  );
  const saved = useMemo(() => {
    try {
      const s = JSON.parse(localStorage.getItem(storageKey) || 'null');
      return s && (s.v === 3 || s.v === 2) ? s : null;
    } catch {
      return null;
    }
  }, [storageKey]);

  const [f, setF] = useState<EoctcFields>(() => ({ ...initial, ...(saved?.fields || {}) }));
  const [picked, setPicked] = useState<Set<string>>(() => {
    const s = new Set(defaultPicked);
    if (saved?.v === 3) {
      for (const id of saved.on || []) if (ita.some((t) => t.data.credential_id === id)) s.add(id);
      for (const id of saved.off || []) s.delete(id);
    }
    return s;
  });
  const [others, setOthers] = useState<OtherTraining[]>(() => (saved?.v === 3 && Array.isArray(saved.others) ? saved.others : []));
  const [files, setFiles] = useState<Record<string, OtherFile>>({});
  const [focus, setFocus] = useState<EoctcKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [sig, setSig] = useState<{ png: string; w: number; h: number } | null>(null);

  // Which year of the term a date's hours count in (-1: outside the term).
  const termIndexOf = (date: string) => {
    const y = Number(date.slice(0, 4));
    if (y === termYears[0] - 1) return 0;
    return termYears.indexOf(y);
  };
  const otherValid = (o: OtherTraining) =>
    o.name.trim() !== '' && Number(o.hours) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(o.date) && termIndexOf(o.date) >= 0;

  // Hours for each year of the term: ticked ITA training + other training.
  const itaTotals = termYears.map((_, i) =>
    ita.filter((t) => t.termIndex === i && picked.has(t.data.credential_id)).reduce((s, t) => s + t.hours, 0)
  );
  const otherTotals = termYears.map((_, i) =>
    others.filter((o) => otherValid(o) && termIndexOf(o.date) === i).reduce((s, o) => s + Number(o.hours), 0)
  );
  const totals = termYears.map((_, i) => itaTotals[i] + otherTotals[i]);
  const formFields: EoctcFields = {
    ...f,
    hours: totals.map((t) => (t ? fmt(t) : '')) as EoctcFields['hours'],
  };

  const pickedIta = ita.filter((t) => picked.has(t.data.credential_id));
  const { stage, capture, render } = useCertificateStage(ita);

  const toggle = (id: string) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Remember only what the person changed.
  useEffect(() => {
    try {
      const fields: Partial<EoctcFields> = {};
      for (const k of ['name', 'title', 'subdivision', 'ic'] as const) if (f[k] !== initial[k]) fields[k] = f[k];
      const on = Array.from(picked).filter((id) => !defaultPicked.has(id));
      const off = Array.from(defaultPicked).filter((id) => !picked.has(id));
      localStorage.setItem(storageKey, JSON.stringify({ v: 3, fields, on, off, others }));
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f, picked, others, storageKey]);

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

  // Free image previews when the editor closes.
  const filesRef = useRef(files);
  filesRef.current = files;
  useEffect(
    () => () => Object.values(filesRef.current).forEach((x) => x.previewUrl && URL.revokeObjectURL(x.previewUrl)),
    []
  );

  const onSignature = (png: string | null) => {
    if (!png) return setSig(null);
    const img = new Image();
    img.onload = () => setSig({ png, w: img.naturalWidth, h: img.naturalHeight });
    img.src = png;
    setF((cur) =>
      cur.date ? cur : { ...cur, date: new Date().toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' }) }
    );
  };

  // Adding other training.
  const blank = { name: '', provider: '', date: '', hours: '' };
  const [draft, setDraft] = useState(blank);
  const [draftFile, setDraftFile] = useState<OtherFile | null>(null);
  const [adding, setAdding] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [fileBusy, setFileBusy] = useState(false);
  const pickFile = async (file: File | undefined, apply: (x: OtherFile) => void) => {
    if (!file) return;
    setFileBusy(true);
    setDraftError(null);
    try {
      apply(await readCertificateFile(file));
    } catch (e: any) {
      setDraftError(e.message || "That file couldn't be added.");
    } finally {
      setFileBusy(false);
    }
  };
  const addOther = () => {
    const o: OtherTraining = { id: newId(), ...draft, name: draft.name.trim(), provider: draft.provider.trim() };
    if (!o.name) return setDraftError('Add the name of the training.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(o.date)) return setDraftError('Add the date of the training.');
    if (termIndexOf(o.date) < 0)
      return setDraftError(`Pick a date from ${termYears[0] - 1} to ${termYears[3]} (this term, or the year before it).`);
    if (!(Number(o.hours) > 0)) return setDraftError('Add the training hours.');
    if (draftFile) {
      o.fileName = draftFile.name;
      setFiles((cur) => ({ ...cur, [o.id]: draftFile }));
    }
    setOthers((cur) => [...cur, o]);
    setDraft(blank);
    setDraftFile(null);
    setDraftError(null);
    setAdding(false);
  };
  const removeOther = (id: string) => {
    setOthers((cur) => cur.filter((o) => o.id !== id));
    setFiles((cur) => {
      const { [id]: gone, ...rest } = cur;
      if (gone?.previewUrl) URL.revokeObjectURL(gone.previewUrl);
      return rest;
    });
  };
  const attachTo = (id: string, file: File | undefined) =>
    pickFile(file, (x) => {
      setFiles((cur) => ({ ...cur, [id]: x }));
      setOthers((cur) => cur.map((o) => (o.id === id ? { ...o, fileName: x.name } : o)));
    });

  const validOthers = others.filter(otherValid);
  const logEntries: TrainingLogEntry[] = [
    ...pickedIta.map((t) => ({
      termIndex: t.termIndex,
      date: t.data.course.course_date,
      name: t.data.course.name,
      provider: t.data.org_name || 'Indiana Township Association',
      hours: t.hours,
      credentialId: t.data.credential_id,
      attached: true,
      preTerm: t.preTerm,
    })),
    ...validOthers.map((o) => ({
      termIndex: termIndexOf(o.date),
      date: o.date,
      name: o.name,
      provider: o.provider,
      hours: Number(o.hours),
      attached: !!files[o.id],
      preTerm: Number(o.date.slice(0, 4)) === termYears[0] - 1,
    })),
  ];

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const jpegs = pickedIta.length
        ? await capture(
            (done, total) => setProgress(done < total ? `Adding certificate ${done + 1} of ${total}…` : 'Saving…'),
            new Set(pickedIta.map((t) => t.data.credential_id))
          )
        : [];
      setProgress('Saving…');
      const out = await buildEoctcPdf({
        fields: formFields,
        signaturePng: sig?.png || null,
        log: { termYears, entries: logEntries, verifyBase: `${window.location.origin}/certificates/verify` },
        certificateJpegs: jpegs,
        otherFiles: validOthers.filter((o) => files[o.id]).map((o) => files[o.id]),
      });
      const who = f.name.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim();
      // The year being filed goes in the name so SBOA can tell which year it is for.
      // The last year of the term is the full-term filing, so it names every year.
      const years = filingYear >= termYears[3] ? `${termYears[0]}-${termYears[3]}` : `${filingYear}`;
      downloadPdf(out, `EOCTC ${years} training${who ? ` - ${who}` : ''}.pdf`);
    } catch (e: any) {
      setError(e.message || 'Could not make the PDF');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const reset = () => {
    setF(initial);
    setPicked(new Set(defaultPicked));
  };
  const changed =
    (['name', 'title', 'subdivision', 'ic'] as const).some((k) => f[k] !== initial[k]) ||
    picked.size !== defaultPicked.size ||
    Array.from(picked).some((id) => !defaultPicked.has(id));

  const inputCls =
    'mt-1 w-full px-3 py-2 text-base bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2E5F7F]/40 dark:focus:ring-[#9CC7E0]/50';
  const input = (key: EoctcKey, label: string, hint?: React.ReactNode, hintBelow?: React.ReactNode) => (
    <label className="block">
      <span className="flex items-baseline justify-between gap-2 text-sm font-semibold text-gray-800 dark:text-gray-200">
        {label}
        {hint && <span className="text-xs font-normal text-gray-500">{hint}</span>}
      </span>
      {hintBelow && <span className="block text-xs text-gray-500">{hintBelow}</span>}
      <input
        value={eoctcValue(f, key)}
        onChange={(e) => setF((cur) => ({ ...cur, [key]: e.target.value }))}
        onFocus={() => setFocus(key)}
        onBlur={() => setFocus(null)}
        className={inputCls}
      />
    </label>
  );
  const sectionTitle = (t: string, sub?: React.ReactNode) => (
    <div className="pt-3">
      <div className="text-sm font-semibold text-gray-800 dark:text-gray-200">{t}</div>
      {sub && <div className="text-xs text-gray-500">{sub}</div>}
    </div>
  );

  // ITA training grouped: the year before the term, then each year of it.
  const itaGroups = [
    { label: `${termYears[0] - 1}, before your term · counts in your first year`, items: ita.filter((t) => t.preTerm) },
    ...termYears.map((y, i) => ({ label: `${ORDINAL[i]} year · ${y}`, items: ita.filter((t) => !t.preTerm && t.termIndex === i) })),
  ].filter((g) => g.items.length);
  const heldInTerm = heldYears.length;
  const threeYear = totals[0] + totals[1] + totals[2];
  const missingMail = `mailto:registration@ita-in.org?subject=${encodeURIComponent(
    'Missing ITA training certificate'
  )}&body=${encodeURIComponent(`Name: ${f.name}\nTownship: ${f.subdivision}\nTraining I attended (name and date): \n`)}`;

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
              Tick the training to count and add training from other providers with their certificates. You get one PDF
              to upload to the SBOA.
            </p>
          </div>
          <button type="button" onClick={onClose} className="ml-auto p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto md:grid md:grid-cols-[1fr_440px]">
          {/* Preview: the pages of the PDF, in order. */}
          <div className="bg-gray-100 dark:bg-gray-900 p-4 md:p-6 md:overflow-y-auto">
            <p className="mx-auto max-w-[620px] mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">The form</p>
            <div className="relative mx-auto max-w-[620px] bg-white shadow ring-1 ring-black/5" style={{ containerType: 'inline-size' }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/forms/EOCTC-preview.png" alt="SBOA EOCTC form" className="w-full block" />
              {EOCTC_FIELDS.map(({ key, rect: [x1, y1, x2, y2] }) => {
                const v = eoctcValue(formFields, key);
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

            {/* Training log page. */}
            {logEntries.length > 0 && (
              <>
                <p className="mx-auto max-w-[620px] mt-6 mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
                  Training log
                </p>
                <div className="mx-auto max-w-[620px] bg-white text-gray-900 shadow ring-1 ring-black/5 px-6 py-5 text-[13px]">
                  <div className="text-lg font-bold">Training log</div>
                  <div className="text-gray-500 text-xs">
                    {[f.name, f.title, f.subdivision].filter(Boolean).join(' · ')} · Term {termYears[0]}–{termYears[3]}
                  </div>
                  {termYears.map((y, i) => {
                    const rows = logEntries.filter((e) => e.termIndex === i).sort((a, b) => a.date.localeCompare(b.date));
                    if (!rows.length) return null;
                    return (
                      <div key={y} className="mt-4">
                        <div className="flex justify-between font-bold border-b border-gray-300 pb-1">
                          <span>
                            {ORDINAL[i]} year of term · {y}
                          </span>
                          <span>{fmt(totals[i])} hours</span>
                        </div>
                        {rows.map((e, k) => (
                          <div key={k} className="grid grid-cols-[84px_1fr_44px_130px] gap-2 py-1.5 border-b border-gray-100">
                            <span className="text-gray-600">{shortDate(e.date)}</span>
                            <span>
                              <span className="font-semibold">{e.name}</span>
                              {e.preTerm && <span className="text-gray-500"> (before term)</span>}
                              {e.provider && <span className="block text-xs text-gray-500">{e.provider}</span>}
                            </span>
                            <span className="tabular-nums">{fmt(e.hours)}</span>
                            <span className="text-xs">
                              {e.credentialId ? (
                                <span className="text-green-700">ITA verified · {e.credentialId}</span>
                              ) : (
                                <span className="text-gray-600">Self-reported</span>
                              )}
                              <span className="block text-gray-500">{e.attached ? 'Certificate attached' : 'No certificate attached'}</span>
                            </span>
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {/* ITA certificates (tick to count and attach). */}
            {ita.length > 0 && (
              <div className="mx-auto max-w-[620px] mt-6 space-y-5">
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                  ITA certificates · {pickedIta.length} of {ita.length} attached
                </p>
                {ita.map((it) => {
                  const id = it.data.credential_id;
                  const on = picked.has(id);
                  return (
                    <div key={id}>
                      <label className="flex items-center gap-2.5 mb-1.5 cursor-pointer">
                        <input type="checkbox" checked={on} onChange={() => toggle(id)} className="w-4 h-4 accent-[#2E5F7F]" />
                        <span className={`text-sm ${on ? 'font-semibold text-gray-800 dark:text-gray-200' : 'text-gray-500'}`}>
                          {it.data.course.name}
                        </span>
                        <span className="text-xs text-gray-500">
                          {on ? `${fmt(it.hours)} hrs · attached` : 'Not counted'}
                        </span>
                      </label>
                      <div
                        onClick={() => toggle(id)}
                        className={`cursor-pointer bg-white shadow ring-1 ring-black/5 transition-opacity ${on ? '' : 'opacity-30 grayscale'}`}
                      >
                        <ScaledCertificate>{render(it)}</ScaledCertificate>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Certificates from other providers. */}
            {validOthers.some((o) => files[o.id]) && (
              <div className="mx-auto max-w-[620px] mt-6 space-y-5">
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Other certificates</p>
                {validOthers
                  .filter((o) => files[o.id])
                  .map((o) => {
                    const file = files[o.id];
                    return (
                      <div key={o.id}>
                        <p className="text-sm font-semibold text-gray-800 dark:text-gray-200 mb-1.5">{o.name}</p>
                        {file.previewUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={file.previewUrl} alt={o.name} className="w-full bg-white shadow ring-1 ring-black/5" />
                        ) : (
                          <div className="flex items-center gap-3 bg-white dark:bg-gray-950 shadow ring-1 ring-black/5 px-4 py-6">
                            <FileText className="w-8 h-8 text-[#2E5F7F] dark:text-[#9CC7E0]" />
                            <div className="text-sm">
                              <div className="font-semibold">{file.name}</div>
                              <div className="text-gray-500">
                                PDF · {file.pages} {file.pages === 1 ? 'page' : 'pages'}, added as is
                              </div>
                            </div>
                          </div>
                        )}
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
                className={inputCls}
              >
                <option value="">Select official position</option>
                {EOCTC_POSITIONS.map((p) => (
                  <option key={p.title} value={p.title}>
                    {p.title}
                  </option>
                ))}
              </select>
            </label>
            {input('subdivision', 'Political subdivision', undefined, 'e.g. Center Township, Marion County')}
            <div>
              <span className="text-sm font-semibold text-gray-800 dark:text-gray-200">Indiana Code</span>
              <div className="mt-1 px-3 py-2 text-base rounded-lg bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-800 text-gray-700 dark:text-gray-300">
                {f.ic ? `IC ${f.ic}` : <span className="text-gray-400">Pick your position</span>}
              </div>
              <div className="text-xs text-gray-500 mt-0.5">Filled in from your position.</div>
            </div>

            {/* Signature and date go on the form, the first page. */}
            <div className="pt-3">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-semibold text-gray-800 dark:text-gray-200">Signature</span>
                <span className="text-xs text-gray-500">optional — or sign it after printing</span>
              </div>
              <div className="mt-1">
                <SignaturePad name={f.name} onChange={onSignature} />
              </div>
            </div>
            {input('date', 'Date', sig ? 'filled in when you signed' : 'optional')}

            {/* ITA training. */}
            {sectionTitle('ITA training', 'Ticked training counts and its certificate is attached as proof.')}
            {itaGroups.length ? (
              <div className="space-y-2">
                {itaGroups.map((g) => (
                  <div key={g.label}>
                    <div className="text-sm font-bold text-[#8B0000] dark:text-red-300">{g.label}</div>
                    <ul className="mt-0.5 space-y-1">
                      {g.items.map((t) => (
                        <li key={t.data.credential_id}>
                          <label className="flex items-start gap-2 text-sm cursor-pointer">
                            <input
                              type="checkbox"
                              checked={picked.has(t.data.credential_id)}
                              onChange={() => toggle(t.data.credential_id)}
                              className="mt-0.5 w-4 h-4 accent-[#2E5F7F]"
                            />
                            <span>
                              {t.data.course.name}
                              <span className="text-gray-500">
                                {' '}
                                · {shortDate(t.data.course.course_date)} · {fmt(t.hours)} hrs
                              </span>
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-gray-500">No ITA training in this term yet.</p>
            )}
            {heldInTerm > 0 && (
              <p className="text-xs text-[#8B0000] dark:text-red-300">
                Some certificates are waiting on payment and can&apos;t be added yet.
              </p>
            )}
            <p className="text-xs text-gray-500">
              New Trustee Training counts toward your first year&apos;s 14 hours (IC 36-6-4-20). ITA training missing?{' '}
              <a href={missingMail} className="underline text-[#2E5F7F] dark:text-[#9CC7E0]">
                Email ITA
              </a>
            </p>

            {/* Other providers. */}
            {sectionTitle(
              'Training from other providers',
              'Training from SBOA, AIM, DLGF or others. Add each one with its certificate. It is marked as self-reported.'
            )}
            <p className="text-xs text-gray-600 dark:text-gray-400 -mt-1">
              We don&apos;t upload or save your certificates. They are only added to the PDF you download.
            </p>
            {others.length > 0 && (
              <ul className="space-y-2">
                {others.map((o) => {
                  const valid = otherValid(o);
                  const file = files[o.id];
                  return (
                    <li key={o.id} className="rounded-lg bg-gray-50 dark:bg-gray-900 px-3 py-2 text-sm">
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold">{o.name}</div>
                          <div className="text-xs text-gray-500">
                            {[o.provider, shortDate(o.date), `${o.hours} hrs`].filter(Boolean).join(' · ')}
                            {valid && ` · ${ORDINAL[termIndexOf(o.date)]} year`}
                          </div>
                          {!valid && <div className="text-xs text-[#8B0000] dark:text-red-300">Not in this term, so not counted.</div>}
                          <div className="mt-1 text-xs">
                            {file ? (
                              <span className="inline-flex items-center gap-1 text-green-700 dark:text-green-400">
                                <Paperclip className="w-3 h-3" /> {file.name}
                              </span>
                            ) : (
                              <label className="inline-flex items-center gap-1 text-[#2E5F7F] dark:text-[#9CC7E0] underline cursor-pointer">
                                <Paperclip className="w-3 h-3" />
                                {o.fileName ? `Add ${o.fileName} again` : 'Attach its certificate'}
                                <input
                                  type="file"
                                  accept="application/pdf,image/*"
                                  className="sr-only"
                                  onChange={(e) => attachTo(o.id, e.target.files?.[0])}
                                />
                              </label>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeOther(o.id)}
                          className="p-1 text-gray-500 hover:text-[#8B0000]"
                          aria-label={`Remove ${o.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {adding ? (
              <div className="rounded-lg border border-gray-200 dark:border-gray-800 p-3 space-y-2">
                <label className="block text-sm font-semibold">
                  Training name
                  <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={inputCls} />
                </label>
                <label className="block text-sm font-semibold">
                  Provider
                  <input
                    value={draft.provider}
                    onChange={(e) => setDraft({ ...draft, provider: e.target.value })}
                    placeholder="e.g. State Board of Accounts"
                    className={inputCls}
                  />
                </label>
                <div className="grid grid-cols-[1fr_100px] gap-2">
                  <label className="block text-sm font-semibold">
                    Date
                    <input
                      type="date"
                      value={draft.date}
                      min={`${termYears[0] - 1}-01-01`}
                      max={`${termYears[3]}-12-31`}
                      onChange={(e) => setDraft({ ...draft, date: e.target.value })}
                      className={inputCls}
                    />
                  </label>
                  <label className="block text-sm font-semibold">
                    Hours
                    <input
                      inputMode="decimal"
                      value={draft.hours}
                      onChange={(e) => setDraft({ ...draft, hours: e.target.value.replace(/[^\d.]/g, '') })}
                      className={inputCls}
                    />
                  </label>
                </div>
                <div className="text-sm">
                  <span className="font-semibold">Certificate</span>
                  <span className="text-xs text-gray-500"> · PDF, JPG or PNG; a phone photo works</span>
                  <div className="mt-1">
                    {draftFile ? (
                      <span className="inline-flex items-center gap-2 text-green-700 dark:text-green-400">
                        <Paperclip className="w-4 h-4" /> {draftFile.name}
                        <button type="button" onClick={() => setDraftFile(null)} className="text-xs text-gray-500 underline">
                          Remove
                        </button>
                      </span>
                    ) : (
                      <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 cursor-pointer hover:border-[#2E5F7F]">
                        {fileBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Paperclip className="w-4 h-4" />}
                        Choose file
                        <input
                          type="file"
                          accept="application/pdf,image/*"
                          className="sr-only"
                          onChange={(e) => pickFile(e.target.files?.[0], setDraftFile)}
                        />
                      </label>
                    )}
                  </div>
                  <p className="text-xs text-gray-500 mt-1">Your file stays on your computer or phone.</p>
                </div>
                {draftError && <p className="text-sm text-[#8B0000] dark:text-red-300">{draftError}</p>}
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={addOther}
                    className="px-4 py-2 rounded-lg bg-[#2E5F7F] text-white font-semibold hover:bg-[#244B65] dark:bg-[#3A7699]"
                  >
                    Add training
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAdding(false);
                      setDraft(blank);
                      setDraftFile(null);
                      setDraftError(null);
                    }}
                    className="px-4 py-2 rounded-lg border border-gray-300 dark:border-gray-700"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border-2 border-[#2E5F7F] dark:border-[#9CC7E0] text-[#2E5F7F] dark:text-[#9CC7E0] text-sm font-semibold hover:bg-[#2E5F7F]/10"
              >
                <Plus className="w-4 h-4" /> Add other training
              </button>
            )}
            {!adding && draftError && <p className="text-sm text-[#8B0000] dark:text-red-300">{draftError}</p>}

            {/* Hours: worked out from the training above, not typed. */}
            {sectionTitle('Training hours', 'Added up from the training you ticked and added above.')}
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              {termYears.map((y, i) => (
                <div key={y} className="rounded-lg bg-gray-50 dark:bg-gray-900 px-3 py-2">
                  <div className="text-xs text-gray-600 dark:text-gray-400">
                    {ORDINAL[i]} year · {y}
                  </div>
                  <div className="text-xl font-bold tabular-nums text-[#2E5F7F] dark:text-white">
                    {fmt(totals[i])} <span className="text-sm font-medium text-gray-500">hrs</span>
                  </div>
                  <div className="text-xs text-gray-500">
                    ITA {fmt(itaTotals[i])}
                    {otherTotals[i] > 0 && ` + other ${fmt(otherTotals[i])}`}
                  </div>
                </div>
              ))}
            </div>
            <div className="text-xs space-y-0.5">
              <div className={totals[0] >= FIRST_YEAR_HOURS ? 'text-green-700 dark:text-green-400' : 'text-gray-600 dark:text-gray-400'}>
                {totals[0] >= FIRST_YEAR_HOURS ? '✓ ' : ''}First year: {fmt(totals[0])} of {FIRST_YEAR_HOURS} hours
                {totals[0] < FIRST_YEAR_HOURS && ` (${fmt(FIRST_YEAR_HOURS - totals[0])} to go)`}
              </div>
              <div className={threeYear >= THREE_YEAR_HOURS ? 'text-green-700 dark:text-green-400' : 'text-gray-600 dark:text-gray-400'}>
                {threeYear >= THREE_YEAR_HOURS ? '✓ ' : ''}First three years: {fmt(threeYear)} of {THREE_YEAR_HOURS} hours
              </div>
            </div>

            <p className="text-xs text-gray-500">
              The PDF has the form, a training log, then every certificate. Files you add stay on this device; ITA
              doesn&apos;t receive them. {sig ? 'Download it, then upload it at the SBOA gateway.' : 'Sign it above or after you download it, then upload it at the SBOA gateway.'}
            </p>
            {changed && (
              <button type="button" onClick={reset} className="inline-flex items-center gap-1 text-sm text-gray-600 dark:text-gray-400 underline">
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
            disabled={busy || fileBusy}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2E5F7F] text-white font-semibold hover:bg-[#244B65] dark:bg-[#3A7699] dark:hover:bg-[#2E5F7F] disabled:opacity-60"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Download PDF for SBOA
          </button>
        </div>
      </div>
      {stage}
    </div>
  );
}
