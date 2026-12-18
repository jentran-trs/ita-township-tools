import type { Metadata, Viewport } from 'next';
import { FindBadgeClient } from './FindBadgeClient';

export const metadata: Metadata = {
  title: 'Check in · Check out',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: '#1B2E5B',
};

// Self check-in tablet: attendees type their last name or badge number and
// check themselves in or out. Opened once from the event link (or the PIN).
// Anyone who owes is sent to the Registration Table.
export default function FindBadgePage({ params }: { params: { courseId: string } }) {
  return (
    <>
      {/* No site-wide dark-mode button on a public kiosk screen. */}
      <style>{`button.fixed.bottom-4.right-4.z-50 { display: none !important; }`}</style>
      <FindBadgeClient courseId={params.courseId} />
    </>
  );
}
