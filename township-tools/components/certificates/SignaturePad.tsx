"use client";

import { useEffect, useRef, useState } from 'react';
import { Allura, Dancing_Script, Great_Vibes, Sacramento } from 'next/font/google';
import { Eraser, PenLine, Type } from 'lucide-react';

const greatVibes = Great_Vibes({ subsets: ['latin'], weight: '400', display: 'swap' });
const dancing = Dancing_Script({ subsets: ['latin'], weight: '600', display: 'swap' });
const allura = Allura({ subsets: ['latin'], weight: '400', display: 'swap' });
const sacramento = Sacramento({ subsets: ['latin'], weight: '400', display: 'swap' });

const STYLES = [
  { id: 'vibes', font: greatVibes, weight: '400' },
  { id: 'dancing', font: dancing, weight: '600' },
  { id: 'allura', font: allura, weight: '400' },
  { id: 'sacramento', font: sacramento, weight: '400' },
];

const INK = '#16234a';

// Crop a canvas to its drawn pixels (plus a little padding) and return a PNG
// data URL, or null if nothing is drawn.
function trimmedPng(canvas: HTMLCanvasElement): string | null {
  const ctx = canvas.getContext('2d')!;
  const { width, height } = canvas;
  const px = ctx.getImageData(0, 0, width, height).data;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (px[(y * width + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const pad = 6;
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(width - 1, x1 + pad);
  y1 = Math.min(height - 1, y1 + pad);
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext('2d')!.drawImage(canvas, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}

async function typedSignaturePng(text: string, style: (typeof STYLES)[number]) {
  const family = style.font.style.fontFamily;
  const size = 120;
  try {
    await (document as any).fonts?.load(`${style.weight} ${size}px ${family}`, text);
  } catch {}
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  ctx.font = `${style.weight} ${size}px ${family}`;
  canvas.width = Math.ceil(ctx.measureText(text).width + size);
  canvas.height = Math.ceil(size * 1.8);
  ctx.font = `${style.weight} ${size}px ${family}`;
  ctx.fillStyle = INK;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, size / 2, canvas.height / 2);
  return trimmedPng(canvas);
}

// Sign by drawing (mouse, finger or pen) or by typing your name in a cursive
// style. Reports a cropped, transparent PNG data URL (or null).
export function SignaturePad({ name, onChange }: { name: string; onChange: (png: string | null) => void }) {
  const [mode, setMode] = useState<'draw' | 'type'>('type');
  const [typed, setTyped] = useState(name);
  const [styleId, setStyleId] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [hasInk, setHasInk] = useState(false);

  // Typed signature: redo the image when the text or style changes.
  useEffect(() => {
    if (mode !== 'type') return;
    const style = STYLES.find((s) => s.id === styleId);
    if (!style || !typed.trim()) {
      onChange(null);
      return;
    }
    let cancelled = false;
    typedSignaturePng(typed.trim(), style).then((png) => !cancelled && onChange(png));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, typed, styleId]);

  // Drawing canvas at device resolution.
  useEffect(() => {
    if (mode !== 'draw') return;
    const c = canvasRef.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const r = c.getBoundingClientRect();
    c.width = Math.round(r.width * dpr);
    c.height = Math.round(r.height * dpr);
    const ctx = c.getContext('2d')!;
    ctx.scale(dpr, dpr);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = INK;
    setHasInk(false);
    onChange(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    last.current = point(e);
    const ctx = e.currentTarget.getContext('2d')!;
    ctx.beginPath();
    ctx.arc(last.current.x, last.current.y, 1.2, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !last.current) return;
    const p = point(e);
    const ctx = e.currentTarget.getContext('2d')!;
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
    if (!hasInk) setHasInk(true);
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
    if (canvasRef.current) onChange(trimmedPng(canvasRef.current));
  };
  const clear = () => {
    const c = canvasRef.current;
    if (!c) return;
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
    setHasInk(false);
    onChange(null);
  };

  const tab = (m: 'draw' | 'type', icon: React.ReactNode, label: string) => (
    <button
      type="button"
      onClick={() => setMode(m)}
      aria-pressed={mode === m}
      className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-sm rounded-md ${
        mode === m
          ? 'bg-white dark:bg-gray-800 shadow-sm font-semibold text-[#2E5F7F] dark:text-[#9CC7E0]'
          : 'text-gray-600 dark:text-gray-400'
      }`}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div>
      <div className="flex gap-1 p-1 rounded-lg bg-gray-100 dark:bg-gray-900">
        {tab('type', <Type className="w-4 h-4" />, 'Type it')}
        {tab('draw', <PenLine className="w-4 h-4" />, 'Draw it')}
      </div>

      {mode === 'type' ? (
        <div className="mt-2 space-y-2">
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="Your full name"
            aria-label="Name to sign"
            className="w-full px-3 py-2 text-base bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2E5F7F]/40"
          />
          <div className="grid grid-cols-2 gap-2">
            {STYLES.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStyleId(s.id)}
                aria-pressed={styleId === s.id}
                className={`${s.font.className} h-14 px-2 rounded-lg border-2 bg-white text-[#16234a] text-2xl leading-none truncate ${
                  styleId === s.id ? 'border-[#2E5F7F] ring-2 ring-[#2E5F7F]/20' : 'border-gray-200 dark:border-gray-700 hover:border-[#2E5F7F]'
                }`}
              >
                {typed.trim() || 'Your name'}
              </button>
            ))}
          </div>
          {!styleId && <p className="text-xs text-gray-500">Pick a style to sign with.</p>}
        </div>
      ) : (
        <div className="mt-2">
          <div className="relative">
            <canvas
              ref={canvasRef}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
              className="w-full h-32 rounded-lg border-2 border-dashed border-gray-300 dark:border-gray-700 bg-white touch-none cursor-crosshair"
              aria-label="Draw your signature"
            />
            {!hasInk && (
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-gray-400">
                Sign here with your mouse or finger
              </span>
            )}
            <span className="pointer-events-none absolute left-4 right-4 bottom-6 border-b border-gray-300" />
          </div>
          {hasInk && (
            <button type="button" onClick={clear} className="mt-1 inline-flex items-center gap-1 text-sm text-gray-600 dark:text-gray-400 underline">
              <Eraser className="w-3.5 h-3.5" /> Clear
            </button>
          )}
        </div>
      )}
    </div>
  );
}
