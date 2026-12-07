import type { Metadata } from 'next';
import { RaffleAccess } from './RaffleAccess';

export const metadata: Metadata = {
  title: 'Prize drawing · Township Tools',
  robots: { index: false, follow: false },
};

// Shareable raffle screen for the projector (e.g. Lydia's laptop). Same event
// PIN as the scanner; no Township Tools login.
export default function RafflePinPage({ params }: { params: { courseId: string } }) {
  return <RaffleAccess courseId={params.courseId} />;
}
