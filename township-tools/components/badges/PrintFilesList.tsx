"use client";

import { useCallback, useEffect, useState } from 'react';
import { Download, FileText, Loader2, Printer } from 'lucide-react';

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
 * Opens the browser's print dialog for one file, without saving it first. The file is
 * fetched into this page (so it's same-origin) and printed from a hidden frame.
 */
async function printFile(url: string, kind: 'pdf' | 'image') {
  const res = await fetch(url);
  if (!res.ok) throw new Error('Could not open the file. Try Download instead.');
  const blob = await res.blob();
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(frame);
  const cleanup = (u: string) =>
    setTimeout(() => {
      frame.remove();
      URL.revokeObjectURL(u);
    }, 60_000);
  if (kind === 'pdf') {
    const u = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
    await new Promise<void>((done) => {
      frame.onload = () => done();
      frame.src = u;
    });
    try {
      // Give the PDF viewer a moment to lay the pages out.
      await new Promise((d) => setTimeout(d, 400));
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch {
      // Some browsers (Safari) won't print a PDF from a frame: open it in a tab to print there.
      window.open(u, '_blank');
    }
    cleanup(u);
  } else {
    const u = URL.createObjectURL(blob);
    const doc = frame.contentDocument!;
    doc.open();
    doc.write(
      `<!doctype html><html><head><style>@page{margin:0.4in}html,body{margin:0;height:100%}img{max-width:100%;max-height:100vh;display:block;margin:0 auto;object-fit:contain}</style></head><body><img src="${u}"></body></html>`
    );
    doc.close();
    const img = doc.querySelector('img')!;
    await new Promise<void>((done) => {
      if (img.complete) done();
      else img.onload = () => done();
    });
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    cleanup(u);
  }
}

export function PrintFilesList({ api }: { api: string }) {
  const [files, setFiles] = useState<PrintFileRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [printing, setPrinting] = useState<string | null>(null);
  const doPrint = async (f: PrintFileRow, kind: 'pdf' | 'image') => {
    if (!f.download_url) return;
    setPrinting(f.id);
    setErr(null);
    try {
      await printFile(f.download_url, kind);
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
      <div>
        <div className="font-bold">Other files to print</div>
        <p className="text-gray-600">
          {left ? `${left} of ${files.length} still to print.` : 'All printed.'} Click <strong>Print</strong> (or Download for Word and
          other files), set the number of copies and the paper size shown, then tick <strong>Printed</strong>.
        </p>
      </div>
      <ul className="divide-y divide-gray-100 border border-gray-100 rounded-lg">
        {files.map((f) => (
          <li key={f.id} className={`px-3 py-2.5 flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-2 ${f.printed_at ? 'bg-green-50' : ''}`}>
            <FileText className="w-5 h-5 text-gray-400 flex-shrink-0 self-start sm:self-center" />
            {/* Phones: the name gets the full width; the buttons wrap onto their own row below. */}
            <div className="flex-1 min-w-0 basis-[calc(100%-2rem)] sm:basis-auto">
              <div className="font-medium break-all sm:break-words">{f.file_name}</div>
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
            <div className="flex items-center gap-2 sm:gap-3 pl-8 sm:pl-0 flex-shrink-0">
            {f.download_url && printKind(f.file_name) && (
              <button
                type="button"
                onClick={() => doPrint(f, printKind(f.file_name)!)}
                disabled={printing === f.id}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1B2E5B] text-white hover:bg-[#15244a] font-semibold flex-shrink-0 disabled:opacity-60"
                title={`Opens the print dialog. Set copies to ${f.copies}${f.paper_size ? ` and paper to ${f.paper_size}` : ''}.`}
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
