"use client";

import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Certificate, type CertificateData } from './Certificate';
import { captureCertificate } from './CertificateDownloadButton';
import { CERT_HEIGHT, CERT_WIDTH } from '@/lib/certificates/theme';
import { SBOA_UPLOAD_URL } from '@/lib/certificates/sboa';

export type StagedCertificate = { data: Omit<CertificateData, 'qrDataUrl'>; verifyUrl: string };

// Renders several certificates off-screen so they can be captured as images
// one after another (e.g. to put them behind the EOCTC form). Returns the
// hidden stage to mount and a capture function.
export function useCertificateStage(items: StagedCertificate[]) {
  const nodes = useRef<(HTMLDivElement | null)[]>([]);
  const [qr, setQr] = useState<Record<string, string>>({});
  const [sboaQr, setSboaQr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      items.map((it) =>
        QRCode.toDataURL(it.verifyUrl, {
          errorCorrectionLevel: 'M',
          margin: 1,
          color: { dark: '#11204A', light: '#00000000' },
          width: 240,
        }).then((url) => [it.data.credential_id, url] as const)
      )
    )
      .then((pairs) => !cancelled && setQr(Object.fromEntries(pairs)))
      .catch(() => {});
    QRCode.toDataURL(SBOA_UPLOAD_URL, {
      errorCorrectionLevel: 'M',
      margin: 1,
      color: { dark: '#11204A', light: '#FFFFFF' },
      width: 200,
    })
      .then((url) => !cancelled && setSboaQr(url))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [items]);

  // Capture the staged certificates in order (only those in `only`, if given).
  const capture = async (onProgress?: (done: number, total: number) => void, only?: Set<string>) => {
    const picked = items.map((it, i) => [it, i] as const).filter(([it]) => !only || only.has(it.data.credential_id));
    const out: string[] = [];
    for (let k = 0; k < picked.length; k++) {
      onProgress?.(k, picked.length);
      const node = nodes.current[picked[k][1]];
      if (!node) throw new Error('Certificates not ready');
      out.push(await captureCertificate(node));
    }
    onProgress?.(picked.length, picked.length);
    return out;
  };

  const render = (it: StagedCertificate) => (
    <Certificate
      data={{ ...it.data, qrDataUrl: qr[it.data.credential_id] || null, sboaQrDataUrl: sboaQr, verifyUrl: it.verifyUrl }}
    />
  );

  const stage = (
    <div
      aria-hidden
      style={{ position: 'fixed', left: -99999, top: 0, width: CERT_WIDTH, pointerEvents: 'none', opacity: 0 }}
    >
      {items.map((it, i) => (
        <div
          key={it.data.credential_id}
          ref={(el) => {
            nodes.current[i] = el;
          }}
          style={{ width: CERT_WIDTH, height: CERT_HEIGHT }}
        >
          {render(it)}
        </div>
      ))}
    </div>
  );

  return { stage, capture, render, ready: Object.keys(qr).length === items.length };
}

// A certificate shrunk to fit the width of its container (for previews).
export function ScaledCertificate({ children }: { children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / CERT_WIDTH));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} className="relative overflow-hidden" style={{ aspectRatio: `${CERT_WIDTH} / ${CERT_HEIGHT}` }}>
      {scale > 0 && (
        <div
          style={{ width: CERT_WIDTH, height: CERT_HEIGHT, transform: `scale(${scale})`, transformOrigin: 'top left' }}
          className="absolute left-0 top-0 pointer-events-none"
        >
          {children}
        </div>
      )}
    </div>
  );
}
