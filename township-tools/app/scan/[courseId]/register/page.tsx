import type { Metadata, Viewport } from 'next';
import { RegisterPhoneClient } from './RegisterPhoneClient';

export const metadata: Metadata = {
  title: 'Walk-in registration',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#1B2E5B',
};

// Walk-ins scan the QR code on the registration sign and fill this in on
// their own phone, so nobody waits for the tablet. They then show up in the
// scanner's "Pending walk-in registrations" for payment and their label.
export default function RegisterPhonePage({ params, searchParams }: { params: { courseId: string }; searchParams: { k?: string } }) {
  return (
    <>
      <style>{`button.fixed.bottom-4.right-4.z-50 { display: none !important; }`}</style>
      <RegisterPhoneClient courseId={params.courseId} linkKey={searchParams.k || ''} />
    </>
  );
}
