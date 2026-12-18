"use client";

import { useEffect, useState } from 'react';

/**
 * Dark backdrop for the scanner's pop-ups. On phones the on-screen keyboard
 * covers the bottom of the page without resizing it, so a pop-up pinned to the
 * bottom ended up behind the keyboard. This follows the part of the screen
 * that is actually visible (window.visualViewport), so the pop-up sits just
 * above the keyboard. Children should use a percentage max height (e.g.
 * max-h-[92%]) so they fit in what's left.
 */
export default function Overlay({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const [area, setArea] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!vv) return;
    const update = () => setArea({ top: vv.offsetTop, height: vv.height });
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);
  return (
    <div
      className="fixed inset-x-0 top-0 h-[100dvh] z-40 bg-black/40 flex items-end sm:items-center justify-center"
      style={area ? { top: area.top, height: area.height } : undefined}
      onClick={onClose}
    >
      {children}
    </div>
  );
}
