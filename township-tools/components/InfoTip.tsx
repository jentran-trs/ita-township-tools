"use client";

import { useEffect, useRef, useState } from 'react';
import { Info } from 'lucide-react';

/**
 * A small (i) button that shows help text when clicked, so instructions don't
 * crowd the page. Closes on a click elsewhere or Escape.
 */
export function InfoTip({ children, label = 'How this works', className = '' }: { children: React.ReactNode; label?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <span ref={ref} className={`relative inline-flex align-middle ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={label}
        title={label}
        aria-expanded={open}
        className={`p-0.5 rounded-full ${open ? 'text-[#2E5F7F]' : 'text-gray-400 hover:text-[#2E5F7F]'}`}
      >
        <Info className="w-4 h-4" />
      </button>
      {open && (
        <span
          role="note"
          className="absolute left-0 top-full mt-1 z-40 w-[min(22rem,80vw)] rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-lg p-3 text-xs font-normal leading-relaxed text-gray-700 dark:text-gray-300 whitespace-normal text-left"
        >
          {children}
        </span>
      )}
    </span>
  );
}
