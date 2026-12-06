"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Plus, Search, Trash2, Upload, X } from 'lucide-react';
import { loadSponsors, saveSponsor, Sponsor, SPONSORS_API, uploadSponsorLogo } from '@/lib/badges/sponsors-client';

const inputCls =
  'px-3 py-2 text-sm bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-500';
const btn = 'inline-flex items-center gap-2 px-3 py-2 text-sm font-semibold rounded-lg disabled:opacity-50';

/** The saved sponsor list: add, rename, replace logo, remove. */
export function SponsorsClient() {
  const [sponsors, setSponsors] = useState<Sponsor[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const load = useCallback(() => loadSponsors().then(setSponsors).catch((e) => setErr(e.message)), []);
  useEffect(() => {
    load();
  }, [load]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (sponsors || []).filter((s) => !t || s.name.toLowerCase().includes(t));
  }, [sponsors, q]);

  return (
    <div className="space-y-6">
      <p className="text-sm text-gray-600 dark:text-gray-400">
        Upload each sponsor&apos;s logo once. For an event, tick its sponsors in <strong>Sponsor table tents</strong> on the
        event&apos;s Setup tab to print their tents, or pick one as the <strong>Name Badge sponsor</strong>. A transparent PNG
        looks best; PNG, JPG or WebP up to 2 MB.
      </p>
      <AddSponsor onAdded={load} />
      {err && <p className="text-sm text-red-600">{err}</p>}
      {!sponsors ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : !sponsors.length ? (
        <p className="text-sm text-gray-500">No sponsors yet.</p>
      ) : (
        <div className="space-y-3">
          <div className="relative max-w-sm">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${sponsors.length} sponsors`} className={inputCls + ' w-full pl-9'} />
          </div>
          <ul className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {shown.map((s) => (
              <SponsorRow key={s.id} sponsor={s} onChanged={load} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function AddSponsor({ onAdded }: { onAdded: () => void }) {
  const [name, setName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!file) return setPreview(null);
    const u = URL.createObjectURL(file);
    setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setErr('Enter the sponsor name.');
    if (!file) return setErr('Choose their logo.');
    setBusy(true);
    setErr(null);
    try {
      const url = await uploadSponsorLogo(file);
      await saveSponsor('POST', { name, logo_url: url });
      setName('');
      setFile(null);
      if (fileRef.current) fileRef.current.value = '';
      onAdded();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={add} className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-3">
      <h2 className="font-bold">Add a sponsor</h2>
      <div className="flex flex-wrap items-center gap-3">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Sponsor name, e.g. NetResults" className={inputCls + ' flex-1 min-w-[14rem]'} />
        <label className={btn + ' bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 cursor-pointer'}>
          <Upload className="w-4 h-4" /> {file ? 'Change logo' : 'Choose logo'}
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => setFile(e.target.files?.[0] || null)} />
        </label>
        {preview && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt="" className="h-12 max-w-[10rem] object-contain bg-white rounded border border-gray-200 p-1" />
        )}
        <button type="submit" disabled={busy} className={btn + ' bg-violet-600 text-white hover:bg-violet-700'}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Add sponsor
        </button>
      </div>
      {err && <p className="text-sm text-red-600">{err}</p>}
    </form>
  );
}

function SponsorRow({ sponsor, onChanged }: { sponsor: Sponsor; onChanged: () => void }) {
  const [name, setName] = useState(sponsor.name);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => setName(sponsor.name), [sponsor.name]);
  const run = async (fn: () => Promise<any>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      onChanged();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-3 flex flex-col gap-2">
      <div className="h-24 flex items-center justify-center bg-white rounded-lg border border-gray-100 p-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={sponsor.logo_url} alt={sponsor.name} className="max-h-full max-w-full object-contain" />
      </div>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => name.trim() && name.trim() !== sponsor.name && run(() => saveSponsor('PATCH', { id: sponsor.id, name }))}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        className={inputCls + ' font-semibold'}
        aria-label="Sponsor name"
      />
      <div className="flex items-center gap-3 text-sm">
        <label className="inline-flex items-center gap-1.5 font-medium text-violet-700 dark:text-violet-400 hover:underline cursor-pointer">
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />} Replace logo
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) run(async () => saveSponsor('PATCH', { id: sponsor.id, logo_url: await uploadSponsorLogo(f) }));
              if (fileRef.current) fileRef.current.value = '';
            }}
          />
        </label>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            window.confirm(`Remove ${sponsor.name} from the sponsor list? Events that already use their logo keep it.`) &&
            run(async () => {
              const res = await fetch(`${SPONSORS_API}?id=${sponsor.id}`, { method: 'DELETE' });
              if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not remove');
            })
          }
          className="ml-auto inline-flex items-center gap-1 text-red-600 hover:underline"
        >
          <Trash2 className="w-3.5 h-3.5" /> Remove
        </button>
      </div>
      {err && (
        <p className="text-xs text-red-600 flex items-center gap-1">
          <X className="w-3 h-3" /> {err}
        </p>
      )}
    </li>
  );
}
