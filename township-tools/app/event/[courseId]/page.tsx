import type { Metadata, Viewport } from 'next';
import { EventHomeClient } from './EventHomeClient';

export const metadata: Metadata = {
  title: 'Event · ITA',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#1B2E5B',
};

// The one link per event that ITA sends its staff: pick the check-in desk,
// the self check-in tablet, printing or the walk-in sign-up code. No Township
// Tools login; the link's key (or the optional event PIN) unlocks it.
export default function EventHomePage({ params }: { params: { courseId: string } }) {
  return (
    <>
      <style>{`button.fixed.bottom-4.right-4.z-50 { display: none !important; }`}</style>
      <EventHomeClient courseId={params.courseId} />
    </>
  );
}
