import { redirect } from 'next/navigation';
import { HeartHandshake } from 'lucide-react';
import { isSuperadmin } from '@/lib/auth/superadmin';
import { BackLink } from '../_shared/BackLink';
import { SponsorsClient } from './SponsorsClient';

export const dynamic = 'force-dynamic';

// Saved sponsors (v56): logos kept once, picked per event for table tents and the Name Badge sponsor.
export default async function SponsorsPage() {
  if (!(await isSuperadmin())) redirect('/admin/contact-verification');
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950 text-gray-900 dark:text-gray-100">
      <header className="bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex items-center gap-3">
          <BackLink href="/admin/certificates">Certificate &amp; Badge Generator</BackLink>
          <div className="flex items-center gap-2">
            <HeartHandshake className="w-6 h-6 text-violet-600 dark:text-violet-400" />
            <h1 className="text-xl font-bold">Sponsors</h1>
          </div>
        </div>
      </header>
      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8">
        <SponsorsClient />
      </main>
    </div>
  );
}
