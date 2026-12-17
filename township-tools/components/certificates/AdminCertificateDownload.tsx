"use client";

import { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { CertificateDownloadButton } from './CertificateDownloadButton';

// Admin "Download certificate": loads the certificate's details, then draws and
// saves the same PDF the attendee gets from the public lookup. Works even while
// the certificate is on payment hold. Doesn't count as the attendee downloading it.
export function AdminCertificateDownload({
  certificateId,
  className,
  label = 'Download certificate',
  iconOnly,
  onDone,
}: {
  certificateId: string;
  className?: string;
  label?: string;
  // Just the icon (e.g. in a table row's icon buttons).
  iconOnly?: boolean;
  onDone?: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/certificates/certificates/${certificateId}/data`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not load the certificate');
      setData(json);
    } catch (e: any) {
      setError(e.message);
      setLoading(false);
    }
  };

  const busy = loading || !!data;
  return (
    <>
      <button
        type="button"
        onClick={start}
        disabled={busy}
        className={className || 'inline-flex items-center gap-1 px-2 py-1 text-xs text-[#2E5F7F] dark:text-[#9CC7E0] hover:bg-sky-50 dark:hover:bg-sky-950/40 rounded-md disabled:opacity-50'}
        title="Download this certificate as a PDF"
        aria-label="Download certificate"
      >
        {busy ? <Loader2 className={`${iconOnly ? 'w-4 h-4' : 'w-3 h-3'} animate-spin`} /> : <Download className={iconOnly ? 'w-4 h-4' : 'w-3 h-3'} />}
        {iconOnly ? null : busy ? 'Preparing…' : label}
      </button>
      {error && <span className="text-xs text-red-600 ml-1">{error}</span>}
      {/* Its own button stays hidden; its off-screen certificate must not be
          inside a hidden parent, or there is nothing to capture. */}
      {data && (
        <>
          <CertificateDownloadButton
            autoStart
            className="hidden"
            data={{
              recipient: data.recipient,
              course: data.course,
              credential_id: data.credential_id,
              signatures: data.signatures,
              org_name: data.org_name,
              logo_url: data.logo_url,
            }}
            verifyUrl={`${window.location.origin}/certificates/verify/${encodeURIComponent(data.credential_id)}`}
            onFinished={(err) => {
              setData(null);
              setLoading(false);
              if (err) setError(err);
              onDone?.();
            }}
          />
        </>
      )}
    </>
  );
}
