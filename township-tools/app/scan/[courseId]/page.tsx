import type { Metadata, Viewport } from 'next';
import { ScannerClient } from './ScannerClient';

export const metadata: Metadata = {
  title: 'Badge scanner · Township Tools',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  themeColor: '#1B2E5B',
};

// Public, PIN-gated badge scanner for door volunteers. No Township Tools login.
export default function ScanPage({ params }: { params: { courseId: string } }) {
  return (
    <>
      {/* The site-wide dark-mode button would cover the scanner's bottom sheets on phones. */}
      <style>{`button.fixed.bottom-4.right-4.z-50 { display: none !important; }`}</style>
      {/* Every font on the scanner 1pt smaller than the Tailwind size it names (spacing unchanged). */}
      <style>{`.scanner-text { font-size: calc(1rem - 1pt); } .scanner-text .text-xs { font-size: calc(0.75rem - 1pt); } .scanner-text .text-sm { font-size: calc(0.875rem - 1pt); } .scanner-text .text-base { font-size: calc(1rem - 1pt); } .scanner-text .text-lg { font-size: calc(1.125rem - 1pt); } .scanner-text .text-xl { font-size: calc(1.25rem - 1pt); } .scanner-text .text-2xl { font-size: calc(1.5rem - 1pt); } .scanner-text .text-3xl { font-size: calc(1.875rem - 1pt); } .scanner-text .text-4xl { font-size: calc(2.25rem - 1pt); } .scanner-text .text-5xl { font-size: calc(3rem - 1pt); }`}</style>
      <div className="scanner-text">
        <ScannerClient courseId={params.courseId} />
      </div>
    </>
  );
}
