"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, Plus, Search, Trash2, Upload, X } from 'lucide-react';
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
        looks best; PNG, JPG or WebP up to 2 MB each.
      </p>
      <AddSponsor sponsors={sponsors || []} onAdded={load} />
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

/** A name to start from, guessed from the logo's file name ("acme-bank_logo.png" → "Acme Bank"). */
function nameFromFile(fileName: string) {
  const base = fileName
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[_\-.]+/g, ' ')
    .replace(/\b(logo|logos|final|color|colour|rgb|cmyk|transparent|hi ?res|copy)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return base.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

type Pending = { key: string; file: File; preview: string; name: string; err?: string };

/** Add one or many sponsors: choose logos (several at once is fine), check each
 *  name (guessed from the file name), then add them all. */
function AddSponsor({ sponsors, onAdded }: { sponsors: Sponsor[]; onAdded: () => void }) {
  const [items, setItems] = useState<Pending[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  useEffect(() => () => itemsRef.current.forEach((i) => URL.revokeObjectURL(i.preview)), []);
  const existing = useMemo(() => new Set(sponsors.map((s) => s.name.trim().toLowerCase())), [sponsors]);

  const choose = (list: FileList | null) => {
    if (!list?.length) return;
    setErr(null);
    const added = Array.from(list).map((file, i) => ({
      key: `${Date.now()}-${i}-${file.name}`,
      file,
      preview: URL.createObjectURL(file),
      name: nameFromFile(file.name),
    }));
    setItems((cur) => [...cur, ...added]);
    if (fileRef.current) fileRef.current.value = '';
  };
  const drop = (key: string) =>
    setItems((cur) => {
      const it = cur.find((i) => i.key === key);
      if (it) URL.revokeObjectURL(it.preview);
      return cur.filter((i) => i.key !== key);
    });
  const setName = (key: string, name: string) => setItems((cur) => cur.map((i) => (i.key === key ? { ...i, name, err: undefined } : i)));

  const addAll = async () => {
    if (!items.length) return;
    if (items.some((i) => !i.name.trim())) return setErr('Every logo needs a sponsor name.');
    setErr(null);
    let any = false;
    for (const it of items) {
      setBusy(it.name);
      try {
        const url = await uploadSponsorLogo(it.file);
        await saveSponsor('POST', { name: it.name.trim(), logo_url: url });
        any = true;
        drop(it.key);
      } catch (e: any) {
        setItems((cur) => cur.map((i) => (i.key === it.key ? { ...i, err: e.message } : i)));
      }
    }
    setBusy(null);
    if (any) onAdded();
  };

  return (
    <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-bold">Add sponsors</h2>
        <label className={btn + ' bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 cursor-pointer'}>
          <Upload className="w-4 h-4" /> {items.length ? 'Choose more logos' : 'Choose logos'}
          <input
            ref={fileRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            disabled={!!busy}
            onChange={(e) => choose(e.target.files)}
          />
        </label>
        <span className="text-xs text-gray-500">You can pick several logos at once. Check each name, then add them.</span>
      </div>
      {items.length > 0 && (
        <>
          <ul className="divide-y divide-gray-100 dark:divide-gray-800 border border-gray-200 dark:border-gray-800 rounded-lg">
            {items.map((it) => {
              const dup = existing.has(it.name.trim().toLowerCase());
              return (
                <li key={it.key} className="flex flex-wrap items-center gap-3 px-3 py-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={it.preview} alt="" className="h-12 w-32 object-contain bg-white rounded border border-gray-200 p-1" />
                  <div className="flex-1 min-w-[14rem]">
                    <input
                      value={it.name}
                      onChange={(e) => setName(it.key, e.target.value)}
                      placeholder="Sponsor name"
                      disabled={!!busy}
                      className={inputCls + ' w-full'}
                      aria-label={`Sponsor name for ${it.file.name}`}
                    />
                    <div className="text-xs text-gray-500 mt-0.5 [overflow-wrap:anywhere]">
                      {it.file.name}
                      {dup && <span className="text-amber-700 dark:text-amber-400 font-semibold"> · Already on the list: this replaces their logo</span>}
                      {it.err && <span className="text-red-600 font-semibold"> · {it.err}</span>}
                    </div>
                  </div>
                  <button type="button" onClick={() => drop(it.key)} disabled={!!busy} className="text-gray-400 hover:text-red-600" aria-label="Don't add this one" title="Don't add this one">
                    <X className="w-4 h-4" />
                  </button>
                </li>
              );
            })}
          </ul>
          <button type="button" onClick={addAll} disabled={!!busy} className={btn + ' bg-violet-600 text-white hover:bg-violet-700'}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            {busy ? `Adding ${busy}…` : `Add ${items.length} sponsor${items.length === 1 ? '' : 's'}`}
          </button>
        </>
      )}
      {err && <p className="text-sm text-red-600">{err}</p>}
    </div>
  );
}

function SponsorRow({ sponsor, onChanged }: { sponsor: Sponsor; onChanged: () => void }) {
  const [name, setName] = useState(sponsor.name);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [savedName, setSavedName] = useState(false);
  useEffect(() => setName(sponsor.name), [sponsor.name]);
  const run = async (fn: () => Promise<any>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      onChanged();
      return true;
    } catch (e: any) {
      setErr(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const nameDirty = !!name.trim() && name.trim() !== sponsor.name;
  const saveName = async () => {
    if (!nameDirty || busy) return;
    if (await run(() => saveSponsor('PATCH', { id: sponsor.id, name: name.trim() }))) {
      setSavedName(true);
      setTimeout(() => setSavedName(false), 2000);
    }
  };
  return (
    <li className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-3 flex flex-col gap-2">
      <div className="h-24 flex items-center justify-center bg-white rounded-lg border border-gray-100 p-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={sponsor.logo_url} alt={sponsor.name} className="max-h-full max-w-full object-contain" />
      </div>
      <div className="flex items-center gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && saveName()}
          className={inputCls + ' font-semibold flex-1 min-w-0'}
          aria-label="Sponsor name"
        />
        <button
          type="button"
          onClick={saveName}
          disabled={!nameDirty || busy}
          className={
            'inline-flex items-center gap-1 px-3 py-2 text-sm font-semibold rounded-lg flex-shrink-0 ' +
            (nameDirty ? 'bg-violet-600 text-white hover:bg-violet-700' : 'border border-gray-200 dark:border-gray-700 text-gray-400')
          }
        >
          {savedName && !nameDirty ? (
            <>
              <Check className="w-4 h-4" /> Saved
            </>
          ) : (
            'Save'
          )}
        </button>
      </div>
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
