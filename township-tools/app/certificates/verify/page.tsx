import { Award } from 'lucide-react';
import Link from 'next/link';
import { VerifyByCredentialClient } from './VerifyByCredentialClient';
import { ItaEyebrow, ItaPublicHeader, itaFont, itaHeaderButton } from '@/components/certificates/ItaPublicHeader';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Verify a credential · Indiana Township Association',
  description:
    'Paste a credential ID to verify an ITA training certificate. Confirms recipient, course, date, hours, and status.',
};

export default function VerifyPage() {
  return (
    <div className={`${itaFont.className} min-h-screen bg-[#FBF8EF] dark:bg-gray-950 text-gray-900 dark:text-gray-100 flex flex-col`}>
      <ItaPublicHeader
        action={
          <Link href="/certificates" className={itaHeaderButton}>
            <Award className="w-4 h-4" />
            Find your certificates
          </Link>
        }
      />

      <main className="flex-1 max-w-3xl mx-auto px-4 sm:px-6 py-12 w-full">
        <div className="mb-8">
          <ItaEyebrow />
          <h1 className="text-[34px] font-bold leading-[1.05] tracking-tight text-[#2E5F7F] dark:text-white mb-3">
            Verify a <span className="text-[#8B0000] dark:text-red-300">credential</span>
          </h1>
          <p className="text-base text-gray-600 dark:text-gray-400 max-w-xl">
            Paste a credential ID from an ITA training certificate to confirm its recipient, course, and status.
          </p>
        </div>

        <VerifyByCredentialClient />
      </main>
    </div>
  );
}
