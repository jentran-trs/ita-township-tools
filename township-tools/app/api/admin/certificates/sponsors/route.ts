import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { requireSuperadmin } from '@/lib/auth/superadmin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Saved sponsors (v56): name + logo, reused across events for table tents and
// the Name Badge sponsor. Logos are uploaded first via /api/admin/certificates/upload
// (kind 'logo', prefix 'certificates/sponsors'), then saved here by URL.

const cleanName = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
const okUrl = (v: unknown) => typeof v === 'string' && /^https:\/\//.test(v.trim());

// GET — every saved sponsor, A–Z.
export async function GET() {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  const { data, error } = await createServerSupabaseClient().from('cert_sponsors').select('id, name, logo_url, updated_at').order('name');
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ sponsors: data || [] });
}

// POST { name, logo_url } — add a sponsor. If one with the same name exists,
// its logo is updated instead (so re-uploading doesn't make duplicates).
export async function POST(req: Request) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  const b = await req.json().catch(() => null);
  const name = cleanName(b?.name);
  if (!name) return NextResponse.json({ error: 'Sponsor name is required' }, { status: 400 });
  if (!okUrl(b?.logo_url)) return NextResponse.json({ error: 'Upload a logo first' }, { status: 400 });
  const supabase = createServerSupabaseClient();
  const { data: same } = await supabase.from('cert_sponsors').select('id').ilike('name', name).limit(1);
  const q = same?.length
    ? supabase.from('cert_sponsors').update({ logo_url: b.logo_url.trim(), updated_at: new Date().toISOString() }).eq('id', same[0].id)
    : supabase.from('cert_sponsors').insert({ name, logo_url: b.logo_url.trim() });
  const { data, error } = await q.select('id, name, logo_url, updated_at').single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ sponsor: data });
}

// PATCH { id, name?, logo_url? } — rename or replace the logo.
export async function PATCH(req: Request) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  const b = await req.json().catch(() => null);
  if (!b?.id) return NextResponse.json({ error: 'Missing sponsor' }, { status: 400 });
  const patch: Record<string, any> = { updated_at: new Date().toISOString() };
  if ('name' in b) {
    const name = cleanName(b.name);
    if (!name) return NextResponse.json({ error: 'Sponsor name is required' }, { status: 400 });
    patch.name = name;
  }
  if ('logo_url' in b) {
    if (!okUrl(b.logo_url)) return NextResponse.json({ error: 'Upload a logo first' }, { status: 400 });
    patch.logo_url = b.logo_url.trim();
  }
  const { data, error } = await createServerSupabaseClient()
    .from('cert_sponsors')
    .update(patch)
    .eq('id', String(b.id))
    .select('id, name, logo_url, updated_at')
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Sponsor not found' }, { status: 404 });
  return NextResponse.json({ sponsor: data });
}

// DELETE ?id= — remove from the list. The logo file is kept, since past
// events' badges may still use it.
export async function DELETE(req: Request) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Missing sponsor' }, { status: 400 });
  const { error } = await createServerSupabaseClient().from('cert_sponsors').delete().eq('id', id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
