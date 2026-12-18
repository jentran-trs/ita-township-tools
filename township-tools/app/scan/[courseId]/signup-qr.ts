"use client";

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

/**
 * The walk-in sign-up link as a QR code image, for a device unlocked with the
 * event link or PIN (check-in desk, self check-in tablet or event page). The link is kept on the
 * device so the QR still shows without signal.
 */
export function useSignupQr(courseId: string) {
  const key = `tt_signup_url_${courseId}`;
  const [url, setUrl] = useState<string | null>(() => {
    try {
      return typeof window !== 'undefined' ? localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  });
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/scan/${courseId}/register-link`, { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('unavailable'))))
      .then((j) => {
        if (!j.url) return;
        setUrl(j.url);
        try {
          localStorage.setItem(key, j.url);
        } catch {}
      })
      .catch(() => setError((cur) => cur || "Couldn't load the sign-up code. Check the internet connection."));
  }, [courseId, key]);

  useEffect(() => {
    if (!url) return;
    setError(null);
    QRCode.toDataURL(url, { margin: 1, width: 600, errorCorrectionLevel: 'M' })
      .then(setSrc)
      .catch(() => setSrc(null));
  }, [url]);

  return { src, url, error: src ? null : error };
}
