// Browser helpers for the saved sponsor list (v56).

export type Sponsor = { id: string; name: string; logo_url: string; updated_at?: string };

export const SPONSORS_API = '/api/admin/certificates/sponsors';

export async function loadSponsors(): Promise<Sponsor[]> {
  const res = await fetch(SPONSORS_API, { cache: 'no-store' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Could not load sponsors');
  return json.sponsors || [];
}

/** Upload a sponsor logo (PNG, JPG or WebP, up to 2 MB) and return its URL. */
export async function uploadSponsorLogo(file: File): Promise<string> {
  const fd = new FormData();
  fd.set('file', file);
  fd.set('kind', 'logo');
  fd.set('prefix', 'certificates/sponsors');
  const res = await fetch('/api/admin/certificates/upload', { method: 'POST', body: fd });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Upload failed');
  return json.url;
}

export async function saveSponsor(method: 'POST' | 'PATCH', body: Record<string, any>): Promise<Sponsor> {
  const res = await fetch(SPONSORS_API, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Could not save');
  return json.sponsor;
}
