import { Award, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import QRCode from 'qrcode';
import { ItaEyebrow, ItaPublicHeader, itaFont, itaHeaderButton } from '@/components/certificates/ItaPublicHeader';
import { certFontsClassName } from '@/lib/certificates/fonts';
import { SBOA_UPLOAD_URL } from '@/lib/certificates/sboa';
import { createServerSupabaseClient } from '@/lib/supabase';
import { CertificateLookupClient } from './CertificateLookupClient';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Find your training certificate · Indiana Township Association',
  description:
    'Look up your ITA training certificates and hours, download them, and get your SBOA EOCTC form filled in with your training hours.',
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

  // QR code for the SBOA Elected Official Certification of Training Courses
  // (EOCTC) upload tool, where the signed form is uploaded once a year.
  const sboaQrDataUrl = await QRCode.toDataURL(SBOA_UPLOAD_URL, {
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 220,
    color: { dark: '#1B2E5B', light: '#FFFFFF' },
  }).catch(() => null);

  const heading = (
    <div>
      <ItaEyebrow />
      <h1 className="text-[34px] font-bold leading-[1.05] tracking-tight lg:whitespace-nowrap text-[#2E5F7F] dark:text-white">
        Your training <span className="text-[#8B0000] dark:text-red-300">certificates</span>
      </h1>
      <p className="text-gray-600 dark:text-gray-400 mt-2">
        Download your ITA certificates, see your training hours, and get your SBOA training form filled in.
      </p>
      <p className="text-sm text-gray-600 dark:text-gray-400 mt-2">
        Questions? Email{' '}
        <a href="mailto:registration@ita-in.org" className="text-[#2E5F7F] dark:text-[#9CC7E0] underline">
          registration@ita-in.org
        </a>
      </p>
    </div>
  );

  const intro = (
    <div className="space-y-6 text-sm">
      <div className="rounded-lg bg-[#F0AD4E]/15 dark:bg-[#F0AD4E]/10 px-4 py-3">
        <h2 className="font-semibold text-gray-900 dark:text-gray-100 mb-1">Training requirement</h2>
        <p className="text-gray-700 dark:text-gray-300 leading-relaxed">
          Under Indiana Code 36-6-4-20, township trustees elected on or after November 5, 2023 must complete 5 hours
          of training before taking office, along with 14 hours in one year and 36 hours over three years. The 5 hours before taking office count toward the 14 hours in the first year.
        </p>
      </div>

      <div>
        <h2 className="font-semibold text-gray-900 dark:text-gray-100 mb-2">How it works</h2>
        <ol className="space-y-1.5 text-gray-700 dark:text-gray-300 list-decimal pl-5 marker:text-[#8B0000] dark:marker:text-red-300 marker:font-bold">
          <li>Find your certificates above. Download them for your records.</li>
          <li>
            Click <strong>Preview &amp; download my form</strong>. We fill in the SBOA&apos;s EOCTC form with your
            ITA training hours for each year of your term.
          </li>
          <li>
            Tick the training to count and add training from other providers with their certificates. Sign it and
            download one PDF: the form, a training log and every certificate.
          </li>
          <li>
            Upload it to the SBOA gateway by <strong>March 1</strong> each year.
          </li>
          <li>
            Click <strong>Mark filed</strong> so you know it&apos;s done.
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
          <h2 className="font-semibold text-gray-900 dark:text-gray-100">SBOA upload tool (EOCTC)</h2>
          <a
            href={SBOA_UPLOAD_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#2E5F7F] dark:text-[#9CC7E0] underline"
          >
            Open the SBOA upload tool
          </a>
          <p className="text-gray-500 mt-1">Scan the code or click the link.</p>
        </div>
      </div>

      <p className="text-xs leading-relaxed text-gray-500">
        The Indiana Township Association certifies that all training courses are designed to meet applicable
        educational standards outlined in Indiana Code IC&nbsp;36-6-4-20. Elected officials are responsible for filing
        the Elected Official Certification of Training Courses (EOCTC) form with the Indiana State Board of Accounts
        each year. Please check the filled-in form before you sign it. &ldquo;Mark filed&rdquo; is your own checklist;
        ITA can&apos;t see the SBOA gateway.
      </p>

    </div>
  );

  return (
    <div className={`${itaFont.className} min-h-screen lg:h-screen bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 flex flex-col`}>
      <ItaPublicHeader
        action={
          <Link href="/certificates/verify" className={itaHeaderButton}>
            <ShieldCheck className="w-4 h-4" />
            Verify a credential ID
          </Link>
        }
      />

      <main className={`flex-1 min-h-0 bg-white dark:bg-gray-950 ${certFontsClassName}`}>
        <CertificateLookupClient availableCourses={courses} heading={heading} intro={intro} />
      </main>
    </div>
  );
}
