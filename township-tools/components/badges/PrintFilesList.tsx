"use client";

import { useCallback, useEffect, useState } from 'react';
import { Download, FileText, Loader2, Printer, X } from 'lucide-react';

// Files to print for the event, on the badge print page (Lydia's PIN link and
// the admin print page): copies needed, Download, and a "Printed" tick.

export type PrintFileRow = {
  id: string;
  file_name: string;
  size_bytes: number | null;
  copies: number;
  paper_size?: string | null;
  notes?: string | null;
  printed_at: string | null;
  printed_by: string | null;
  download_url: string | null;
};

export const fileSize = (n: number | null) =>
  n == null ? '' : n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

export const printedWhen = (at: string) =>
  new Date(at).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

// Files the browser can print itself: PDFs and pictures. Word/Excel etc. need downloading.
export const printKind = (name: string): 'pdf' | 'image' | null => {
  const ext = name.toLowerCase().split('.').pop() || '';
  if (ext === 'pdf') return 'pdf';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) return 'image';
  return null;
};

/**
 * Fetches the file into this page (so it's same-origin and the viewer can print it) and
 * returns a blob URL. The file is then shown full-window in PrintViewer, which stays open
 * until the person closes it: printer drivers like Kyocera's can take minutes in their
 * own dialog, and a hidden frame that disappears mid-dialog cancels the print.
 */
async function loadForPrint(url: string, kind: 'pdf' | 'image') {
  const res = await fetch(url);
  if (!res.ok) throw new Error('Could not open the file. Try Download instead.');
  const blob = await res.blob();
  if (kind === 'pdf') return URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
  const img = URL.createObjectURL(blob);
  const html = `<!doctype html><html><head><style>@page{margin:0.4in}html,body{margin:0;height:100%}img{max-width:100%;max-height:100vh;display:block;margin:0 auto;object-fit:contain}</style></head><body><img src="${img}"></body></html>`;
  return URL.createObjectURL(new Blob([html], { type: 'text/html' }));
}

type Viewing = { file: PrintFileRow; kind: 'pdf' | 'image'; url: string };

function PrintViewer({ v, onClose }: { v: Viewing; onClose: () => void }) {
  const [frame, setFrame] = useState<HTMLIFrameElement | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => () => URL.revokeObjectURL(v.url), [v.url]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  const print = () => {
    try {
      frame?.contentWindow?.focus();
      frame?.contentWindow?.print();
    } catch {
      setBlocked(true);
    }
  };
  const f = v.file;
  return (
    <div className="fixed inset-0 z-[100] bg-black/70 flex flex-col p-3 sm:p-6">
      <div className="bg-white rounded-t-xl px-4 py-3 flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-[12rem]">
          <div className="font-bold [overflow-wrap:anywhere]">{f.file_name}</div>
          <div className="text-sm text-red-600 font-semibold">
            Set copies to {f.copies}
            {f.paper_size ? ` and paper to ${f.paper_size}` : ''} in the print window.
          </div>
        </div>
        <button
          type="button"
          onClick={print}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1B2E5B] text-white hover:bg-[#15244a] font-semibold disabled:opacity-60"
        >
          {loaded ? <Printer className="w-4 h-4" /> : <Loader2 className="w-4 h-4 animate-spin" />} Print
        </button>
        {f.download_url && (
          <a href={f.download_url} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-gray-100 hover:bg-gray-200 font-semibold">
            <Download className="w-4 h-4" /> Download
          </a>
        )}
        <button type="button" onClick={onClose} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-gray-100 hover:bg-gray-200 font-semibold">
          <X className="w-4 h-4" /> Close
        </button>
        {blocked && (
          <p className="basis-full text-sm text-gray-700">
            This browser won&apos;t print from here. Use the printer icon in the file&apos;s own toolbar below, or Download.
          </p>
        )}
      </div>
      <iframe
        ref={setFrame}
        src={v.url}
        title={f.file_name}
        onLoad={() => setLoaded(true)}
        className="flex-1 w-full bg-white rounded-b-xl border-0"
      />
    </div>
  );
}

export function PrintFilesList({ api }: { api: string }) {
  const [files, setFiles] = useState<PrintFileRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [printing, setPrinting] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const closeViewer = useCallback(() => setViewing(null), []);
  const doPrint = async (f: PrintFileRow, kind: 'pdf' | 'image') => {
    if (!f.download_url) return;
    setPrinting(f.id);
    setErr(null);
    try {
      setViewing({ file: f, kind, url: await loadForPrint(f.download_url, kind) });
    } catch (e: any) {
      setErr(e.message || 'Could not print. Try Download instead.');
    } finally {
      setPrinting(null);
    }
  };

  const load = useCallback(async () => {
    try {
      const res = await fetch(api, { cache: 'no-store', credentials: 'same-origin' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not load files');
      setFiles(json.files);
      setErr(null);
    } catch (e: any) {
      setErr(e.message);
    }
  }, [api]);
  useEffect(() => {
    load();
  }, [load]);

  const toggle = async (f: PrintFileRow) => {
    setBusy(f.id);
    try {
      const res = await fetch(api, {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: f.id, printed: !f.printed_at }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not save');
      await load();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(null);
    }
  };

  if (err) return <p className="text-sm text-red-600">{err}</p>;
  if (!files) return <p className="text-sm text-gray-500">Loading files…</p>;
  if (!files.length) return null;

  const left = files.filter((f) => !f.printed_at).length;
  return (
    <div className="bg-white rounded-xl p-5 text-sm space-y-3">
      {viewing && <PrintViewer v={viewing} onClose={closeViewer} />}
      <div>
        <div className="font-bold">Other files to print</div>
        <p className="text-gray-600">
          {left ? `${left} of ${files.length} still to print.` : 'All printed.'} Click <strong>Print</strong> (or Download for Word and
          other files), set the number of copies and the paper size shown, then tick <strong>Printed</strong>.
        </p>
      </div>
      <ul className="divide-y divide-gray-100 border border-gray-100 rounded-lg">
        {files.map((f) => (
          <li key={f.id} className={`px-3 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 ${f.printed_at ? 'bg-green-50' : ''}`}>
            <FileText className="w-5 h-5 text-gray-400 flex-shrink-0 self-start sm:self-center" />
            {/* The name keeps at least 13rem; when the column is narrower the buttons wrap onto their own row below. */}
            <div className="flex-1 min-w-[13rem]">
              <div className="font-medium [overflow-wrap:anywhere]">{f.file_name}</div>
              <div className="text-xs text-gray-500">
                <strong className="text-red-600 text-sm">
                  {f.copies} cop{f.copies === 1 ? 'y' : 'ies'}
                  {f.paper_size ? ` · ${f.paper_size}` : ''}
                </strong>
                {f.size_bytes ? ` · ${fileSize(f.size_bytes)}` : ''}
                {f.printed_at ? ` · Printed ${printedWhen(f.printed_at)}` : ''}
              </div>
              {f.notes && <div className="mt-1 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-2 py-1 whitespace-pre-wrap">Note: {f.notes}</div>}
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            {f.download_url && printKind(f.file_name) && (
              <button
                type="button"
                onClick={() => doPrint(f, printKind(f.file_name)!)}
                disabled={printing === f.id}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1B2E5B] text-white hover:bg-[#15244a] font-semibold flex-shrink-0 disabled:opacity-60"
                title={`Opens the file with a Print button. Set copies to ${f.copies}${f.paper_size ? ` and paper to ${f.paper_size}` : ''}.`}
              >
                {printing === f.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />} Print
              </button>
            )}
            {f.download_url && (
              <a
                href={f.download_url}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 font-semibold flex-shrink-0"
              >
                <Download className="w-4 h-4" /> Download
              </a>
            )}
            <label className="flex items-center gap-1.5 font-semibold flex-shrink-0 cursor-pointer">
              {busy === f.id ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <input type="checkbox" checked={!!f.printed_at} onChange={() => toggle(f)} className="h-5 w-5 accent-green-600" />
              )}
              Printed
            </label>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
