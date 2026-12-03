import { Award, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import QRCode from 'qrcode';
import { certFontsClassName } from '@/lib/certificates/fonts';
import { SBOA_UPLOAD_URL } from '@/lib/certificates/sboa';
import { createServerSupabaseClient } from '@/lib/supabase';
import { CertificateLookupClient } from './CertificateLookupClient';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Find your training certificate · Indiana Township Association',
  description:
    'Look up your ITA training certificates by email, download PDFs, and track which ones you have uploaded to the SBOA gateway.',
};

export default async function CertificatesLookupPage() {
  const supabase = createServerSupabaseClient();
  const { data: courseRows } = await supabase
    .from('cert_courses')
    // '*' so this keeps working whether or not the v35 `hidden` column exists.
    .select('*')
    .order('course_date', { ascending: false });
  // Courses hidden from the public (e.g. test courses) are left out.
  const courses = (courseRows || []).filter((c: any) => !c.hidden).map((c: any) => ({
    id: c.id,
    course_id: c.course_id,
    name: c.name,
    course_date: c.course_date,
  }));

  // QR code for the SBOA Election Official Certification of Training Courses
  // Upload Tool. Rendered as a data URL inline so attendees can scan it
  // straight from the page to submit their training completion proof.
  const sboaQrDataUrl = await QRCode.toDataURL(SBOA_UPLOAD_URL, {
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 220,
    color: { dark: '#1B2E5B', light: '#FFFFFF' },
  }).catch(() => null);

  const heading = (
    <div>
      <h1 className="text-3xl font-bold leading-tight">Your training certificates</h1>
      <p className="text-gray-600 dark:text-gray-400 mt-2">
        Download your ITA certificates and keep track of the ones you&apos;ve uploaded to the State Board of Accounts.
      </p>
    </div>
  );

  const intro = (
    <div className="space-y-6 text-sm">
      <div>
        <h2 className="font-semibold text-gray-900 dark:text-gray-100 mb-2">How it works</h2>
        <ol className="space-y-1.5 text-gray-700 dark:text-gray-300 list-decimal pl-5 marker:text-amber-600 marker:font-bold">
          <li>Find your certificates above.</li>
          <li>Download a certificate.</li>
          <li>Upload it to the SBOA gateway.</li>
          <li>
            Click <strong>Mark uploaded</strong> so you know it&apos;s done.
          </li>
        </ol>
      </div>

      <div className="flex gap-4 items-start">
        {sboaQrDataUrl && (
          <a href={SBOA_UPLOAD_URL} target="_blank" rel="noopener noreferrer" className="flex-shrink-0" aria-label="Open the SBOA upload tool">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={sboaQrDataUrl} alt="QR code to the SBOA upload tool" width={84} height={84} style={{ display: 'block' }} />
          </a>
        )}
        <div>
          <h2 className="font-semibold text-gray-900 dark:text-gray-100">SBOA upload tool</h2>
          <a
            href={SBOA_UPLOAD_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-amber-700 dark:text-amber-400 underline"
          >
            Open the SBOA upload tool
          </a>
          <p className="text-gray-500 mt-1">Scan the code or click the link.</p>
        </div>
      </div>

      <p className="text-xs leading-relaxed text-gray-500">
        The Indiana Township Association certifies that all training courses are designed to meet applicable
        educational standards outlined in Indiana Code IC&nbsp;36-6-4-20. Attendees are responsible for submitting
        proof of training completion through the Indiana State Board of Accounts Election Official Certification of
        Training Courses Upload Tool. &ldquo;Mark uploaded&rdquo; is your own checklist; ITA can&apos;t see the SBOA
        gateway.
      </p>

      <p className="text-gray-600 dark:text-gray-400">
        Questions? Email{' '}
        <a href="mailto:registration@ita-in.org" className="text-amber-700 dark:text-amber-400 underline">
          registration@ita-in.org
        </a>
      </p>
    </div>
  );

  return (
    <div className="min-h-screen lg:h-screen bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 flex flex-col">
      <header className="flex-shrink-0 bg-white dark:bg-gray-950 border-b border-gray-100 dark:border-gray-800">
        <div className="px-4 sm:px-6 py-3 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2 hover:opacity-80">
            <Award className="w-6 h-6 text-amber-600 dark:text-amber-400" />
            <span className="font-bold">Township Tools</span>
          </Link>
          <Link
            href="/certificates/verify"
            className="inline-flex items-center gap-1.5 text-sm px-3 py-1.5 bg-gray-100 dark:bg-gray-800 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-700"
          >
            <ShieldCheck className="w-4 h-4" />
            Verify a credential ID
          </Link>
        </div>
      </header>

      <main className={`flex-1 min-h-0 bg-white dark:bg-gray-950 ${certFontsClassName}`}>
        <CertificateLookupClient availableCourses={courses} heading={heading} intro={intro} />
      </main>
    </div>
  );
}
