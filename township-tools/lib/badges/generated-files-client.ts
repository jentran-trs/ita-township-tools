// Browser side of the Files to print the app makes itself (v57): sponsor table
// tents and the walk-in sign-up sign. Each is rebuilt only when what it's made
// from changes (its key), then uploaded straight to storage like a hand upload.

import { getSupabaseClient } from '@/lib/supabase';

export type GeneratedKind = 'sponsor_tents' | 'signup_sign';

/** Fired on window after a generated file changes, so Files to print reloads. */
export const PRINT_FILES_CHANGED = 'print-files-changed';

const api = (courseId: string, kind: GeneratedKind) => `/api/admin/certificates/courses/${courseId}/files/generated?kind=${kind}`;

async function call(url: string, method: string, body?: any) {
  const res = await fetch(url, {
    method,
    cache: 'no-store',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Could not update Files to print');
  return json;
}

/** A short fingerprint of anything JSON-able. */
export function keyOf(v: unknown): string {
  const src = JSON.stringify(v);
  let h = 5381;
  for (let i = 0; i < src.length; i++) h = ((h << 5) + h + src.charCodeAt(i)) | 0;
  return `${(h >>> 0).toString(36)}-${src.length}`;
}

/** Rebuild and upload the file if `key` differs from the one in Files to print.
 *  'dismissed' = the admin removed this version by hand (pass force to add it back). */
export async function syncGeneratedFile(
  courseId: string,
  kind: GeneratedKind,
  key: string,
  build: () => Promise<Blob>,
  count = 1,
  force = false
): Promise<'saved' | 'same' | 'dismissed'> {
  const url = api(courseId, kind);
  const { source_key, dismissed_key } = await call(url, 'GET');
  if (source_key === key) return 'same';
  if (!force && dismissed_key === key) return 'dismissed';
  const blob = await build();
  const start = await call(url, 'POST', { size_bytes: blob.size });
  const { error } = await getSupabaseClient()
    .storage.from(start.bucket)
    .uploadToSignedUrl(start.path, start.token, blob, { contentType: 'application/pdf' });
  if (error) throw new Error(error.message);
  await call(url, 'PATCH', { path: start.path, source_key: key, size_bytes: blob.size, count });
  window.dispatchEvent(new Event(PRINT_FILES_CHANGED));
  return 'saved';
}

/** The admin doesn't need it printed: take it off Files to print and don't make it again until it changes. */
export async function dismissGeneratedFile(courseId: string, kind: GeneratedKind) {
  await call(api(courseId, kind) + '&dismiss=1', 'DELETE');
  window.dispatchEvent(new Event(PRINT_FILES_CHANGED));
}

/** Take the file off Files to print. */
export async function removeGeneratedFile(courseId: string, kind: GeneratedKind) {
  const { source_key, dismissed_key } = await call(api(courseId, kind), 'GET');
  if (source_key == null && dismissed_key == null) return;
  await call(api(courseId, kind), 'DELETE');
  window.dispatchEvent(new Event(PRINT_FILES_CHANGED));
}
