'use client';

// Browser side of the one-link-per-event access. The event link carries ?k=KEY.
// The first page opened with it keeps the key on this device and takes it out
// of the address bar, then unlocks the event (sets the session cookie). Every
// staff page (check-in desk, self check-in tablet, print) does the same,
// so any of them can also be opened straight from a link with ?k=.

const storeKey = (courseId: string) => `tt_event_key_${courseId}`;

/** The event key from the address bar (saved, then removed from the URL) or saved earlier on this device. */
export function eventKeyFromPage(courseId: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const url = new URL(window.location.href);
    const k = url.searchParams.get('k');
    if (k) {
      try {
        localStorage.setItem(storeKey(courseId), k);
      } catch {}
      url.searchParams.delete('k');
      window.history.replaceState(window.history.state, '', url.pathname + (url.search || '') + url.hash);
      return k;
    }
  } catch {}
  try {
    return localStorage.getItem(storeKey(courseId));
  } catch {
    return null;
  }
}

export type UnlockResult = 'ok' | 'pin' | 'link' | 'closed' | 'notfound' | 'offline' | { error: string };

/** Unlock this event on this device with the saved key (and the PIN, if the event has one). */
export async function unlockEvent(courseId: string, pin?: string): Promise<UnlockResult> {
  const key = eventKeyFromPage(courseId);
  try {
    const res = await fetch(`/api/scan/${courseId}/unlock`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, pin: pin || undefined }),
    });
    if (res.ok) return 'ok';
    const json = await res.json().catch(() => ({}));
    if (res.status === 404) return 'notfound';
    if (res.status === 409) return 'closed';
    if (res.status === 401 && pin && json.code === 'pin') return { error: json.error || 'Wrong PIN' };
    if (res.status === 401) return json.code === 'pin' ? 'pin' : 'link';
    return { error: json.error || 'Could not open this page' };
  } catch {
    return 'offline';
  }
}

/** Add the saved key to a link to another of this event's staff pages, so it works when shared. */
export function withEventKey(courseId: string, path: string): string {
  let k: string | null = null;
  try {
    k = localStorage.getItem(storeKey(courseId));
  } catch {}
  return k ? `${path}${path.includes('?') ? '&' : '?'}k=${encodeURIComponent(k)}` : path;
}
