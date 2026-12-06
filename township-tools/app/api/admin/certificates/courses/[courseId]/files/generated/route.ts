import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { requireSuperadmin } from '@/lib/auth/superadmin';
import { MAX_PRINT_FILE_BYTES, PRINT_FILES_BUCKET } from '@/lib/badges/print-files';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Files to print made by the app (v57), one row per kind per event, kept up to
// date from the Setup tab, which builds each PDF in the browser:
//   ?kind=sponsor_tents — the ticked sponsors' table tents
//   ?kind=signup_sign   — the walk-in sign-up sign with its QR code
// POST starts an upload of a new version, PATCH puts it in place (the old
// version is deleted and the Printed tick cleared), DELETE removes the file.
// DELETE ?dismiss=1 is the admin removing it by hand: the row stays hidden
// (uploaded = false) with its key, so the Setup tab doesn't make it again
// until what it's built from changes or the admin adds it back.

type RouteParams = { params: { courseId: string } };
const KINDS: Record<string, { name: (count: number) => string; notes: string }> = {
  sponsor_tents: {
    name: (n) => `Sponsor table tents (${n} sponsor${n === 1 ? '' : 's'}).pdf`,
    notes: 'One-sided, portrait, 100% (not Fit to page). Fold along the navy band.',
  },
  signup_sign: {
    name: () => 'Walk-in sign-up sign.pdf',
    notes: 'One-sided, landscape, 100% (not Fit to page). Fold along the dashed line for the registration table.',
  },
};
const kindOf = (req: Request) => {
  const k = new URL(req.url).searchParams.get('kind') || '';
  return KINDS[k] ? k : null;
};
const badKind = () => NextResponse.json({ error: 'Unknown file kind' }, { status: 400 });

async function current(supabase: any, courseId: string, KIND: string) {
  const { data } = await supabase
    .from('cert_print_files')
    .select('id, storage_path, source_key, uploaded')
    .eq('course_id', courseId)
    .eq('generated', KIND)
    .maybeSingle();
  return data as { id: string; storage_path: string; source_key: string | null; uploaded: boolean } | null;
}

// GET — { source_key } of the file now in Files to print (null if none), and
// { dismissed_key } when the admin removed it by hand.
export async function GET(req: Request, { params }: RouteParams) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  const KIND = kindOf(req);
  if (!KIND) return badKind();
  const row = await current(createServerSupabaseClient(), params.courseId, KIND);
  const dismissed = !!row && !row.uploaded && row.storage_path === 'pending' && !!row.source_key;
  return NextResponse.json({ source_key: row?.uploaded ? row.source_key : null, dismissed_key: dismissed ? row!.source_key : null });
}

// POST { size_bytes } — where to upload the new version.
export async function POST(req: Request, { params }: RouteParams) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  const KIND = kindOf(req);
  if (!KIND) return badKind();
  const b = await req.json().catch(() => null);
  if ((Number(b?.size_bytes) || 0) > MAX_PRINT_FILE_BYTES) return NextResponse.json({ error: 'The file is too big' }, { status: 400 });
  const supabase = createServerSupabaseClient();
  const { data: course } = await supabase.from('cert_courses').select('id').eq('id', params.courseId).maybeSingle();
  if (!course) return NextResponse.json({ error: 'Course not found' }, { status: 404 });

  let row = await current(supabase, course.id, KIND);
  if (!row) {
    const { data, error } = await supabase
      .from('cert_print_files')
      .insert({
        course_id: course.id,
        file_name: KINDS[KIND].name(1),
        storage_path: 'pending',
        content_type: 'application/pdf',
        copies: 1,
        paper_size: 'Letter (8.5 × 11 in)',
        notes: KINDS[KIND].notes,
        generated: KIND,
      })
      .select('id, storage_path, source_key, uploaded')
      .single();
    // Another tab may have just made it.
    row = data || (await current(supabase, course.id, KIND));
    if (!row) return NextResponse.json({ error: error?.message || 'Could not save the file' }, { status: 500 });
  }
  const path = `${course.id}/${row.id}/${KIND.replace('_', '-')}-${Date.now()}.pdf`;
  const { data: up, error: upErr } = await supabase.storage.from(PRINT_FILES_BUCKET).createSignedUploadUrl(path);
  if (upErr || !up) return NextResponse.json({ error: upErr?.message || 'Could not start upload' }, { status: 500 });
  return NextResponse.json({ id: row.id, bucket: PRINT_FILES_BUCKET, path, token: up.token });
}

// PATCH { path, source_key, size_bytes, count } — the upload finished: use it.
export async function PATCH(req: Request, { params }: RouteParams) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  const KIND = kindOf(req);
  if (!KIND) return badKind();
  const b = await req.json().catch(() => null);
  const path = String(b?.path || '');
  const supabase = createServerSupabaseClient();
  const row = await current(supabase, params.courseId, KIND);
  if (!row || !path.startsWith(`${params.courseId}/${row.id}/`) || path.includes('..')) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  const count = Math.max(1, Math.round(Number(b?.count) || 1));
  const { error } = await supabase
    .from('cert_print_files')
    .update({
      storage_path: path,
      file_name: KINDS[KIND].name(count),
      size_bytes: Number(b?.size_bytes) || null,
      source_key: String(b?.source_key || '').slice(0, 200) || null,
      uploaded: true,
      // A new version needs printing again.
      printed_at: null,
      printed_by: null,
    })
    .eq('id', row.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (row.storage_path && row.storage_path !== path && row.storage_path !== 'pending') {
    await supabase.storage.from(PRINT_FILES_BUCKET).remove([row.storage_path]).catch(() => {});
  }
  return NextResponse.json({ ok: true });
}

// DELETE — take the file off Files to print (e.g. no sponsors ticked).
export async function DELETE(req: Request, { params }: RouteParams) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  const KIND = kindOf(req);
  if (!KIND) return badKind();
  const supabase = createServerSupabaseClient();
  const row = await current(supabase, params.courseId, KIND);
  if (!row) return NextResponse.json({ ok: true });
  if (row.storage_path !== 'pending') await supabase.storage.from(PRINT_FILES_BUCKET).remove([row.storage_path]).catch(() => {});
  if (new URL(req.url).searchParams.get('dismiss') === '1') {
    await supabase
      .from('cert_print_files')
      .update({ uploaded: false, storage_path: 'pending', printed_at: null, printed_by: null })
      .eq('id', row.id);
  } else {
    await supabase.from('cert_print_files').delete().eq('id', row.id);
  }
  return NextResponse.json({ ok: true });
}
