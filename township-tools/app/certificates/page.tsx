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
      <h1 className="text-2xl font-bold leading-tight flex items-center gap-2">
        <Award className="w-7 h-7 text-amber-600 dark:text-amber-400 flex-shrink-0" />
        Find your certificates
      </h1>
      <p className="text-sm text-gray-600 dark:text-gray-400 mt-1.5">
        Look up your ITA training certificates, download PDFs, and keep track of which ones you&apos;ve uploaded to the
        State Board of Accounts.
      </p>
    </div>
  );

  const intro = (
    <>
      <h2 className="text-xs font-bold uppercase tracking-wider text-gray-500 pt-1">How it works</h2>

      <ol className="text-sm space-y-1.5">
        {[
          'Look up your certificates above.',
          'Download the PDF.',
          'Upload it to the SBOA gateway (QR code or link below).',
          <>Tick <strong>Uploaded to SBOA</strong> on that certificate so you know it&apos;s done.</>,
        ].map((t, i) => (
          <li key={i} className="flex gap-2">
            <span className="flex-shrink-0 w-5 h-5 rounded-full bg-amber-500 text-white text-xs font-bold flex items-center justify-center">
              {i + 1}
            </span>
            <span>{t}</span>
          </li>
        ))}
      </ol>

      {/* SBOA disclosure: attendees submit proof of training through the
          State Board of Accounts upload tool. The QR points at that tool. */}
      <section className="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-xl p-3.5">
        <h2 className="text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300 mb-2">
          Indiana State Board of Accounts certification
        </h2>
        <div className="flex gap-3 items-start">
          <div className="flex-1 text-xs leading-relaxed text-gray-800 dark:text-gray-200">
            The Indiana Township Association certifies that all training courses are designed to meet applicable
            educational standards outlined in <span className="font-semibold">Indiana Code IC&nbsp;36-6-4-20</span>.
            Attendees are responsible for submitting proof of training completion through the{' '}
            <span className="font-semibold">
              Indiana State Board of Accounts Election Official Certification of Training Courses Upload Tool
            </span>
            .
            <div className="mt-1.5 break-all">
              <a
                href={SBOA_UPLOAD_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-medium text-amber-800 dark:text-amber-300"
              >
                gateway.ifionline.org/sboa_EOTC/
              </a>
            </div>
          </div>
          {sboaQrDataUrl && (
            <a
              href={SBOA_UPLOAD_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-shrink-0 bg-white p-1.5 rounded-lg border border-amber-300 dark:border-amber-700"
              aria-label="Open the SBOA upload tool"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={sboaQrDataUrl} alt="QR code to the SBOA upload tool" width={88} height={88} style={{ display: 'block' }} />
            </a>
          )}
        </div>
        <p className="mt-2 text-[11px] text-gray-600 dark:text-gray-400">
          &ldquo;Uploaded to SBOA&rdquo; is your own checklist. ITA can&apos;t see the SBOA gateway, so it doesn&apos;t
          confirm the upload went through.
        </p>
      </section>

      <p className="text-xs text-gray-600 dark:text-gray-400">
        Questions about your certificates? Email{' '}
        <a href="mailto:registration@ita-in.org" className="font-medium text-amber-700 dark:text-amber-400 underline">
          registration@ita-in.org
        </a>
        .
      </p>
    </>
  );

  return (
    <div className="min-h-screen lg:h-screen bg-gray-50 dark:bg-gray-950 text-gray-900 dark:text-gray-100 flex flex-col">
      <header className="flex-shrink-0 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800">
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

      <main className={`flex-1 min-h-0 bg-white dark:bg-gray-900 ${certFontsClassName}`}>
        <CertificateLookupClient availableCourses={courses} heading={heading} intro={intro} />
      </main>
    </div>
  );
}
