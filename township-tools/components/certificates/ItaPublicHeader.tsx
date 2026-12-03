import Link from 'next/link';
import { Instrument_Sans } from 'next/font/google';
import { Award } from 'lucide-react';

// ITA website look for the public certificate pages (/certificates and
// /certificates/verify): steel blue #2E5F7F, gold #F0AD4E, dark red #8B0000,
// cream #FBF8EF and the site's Instrument Sans.
export const itaFont = Instrument_Sans({ subsets: ['latin'], display: 'swap' });

export function ItaPublicHeader({ action }: { action?: React.ReactNode }) {
  return (
    <header className="flex-shrink-0 bg-white dark:bg-gray-950 border-b-2 border-[#F0AD4E]">
      <div className="px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
        <Link href="/" className="flex items-center gap-2 hover:opacity-80">
          <Award className="w-6 h-6 text-[#2E5F7F] dark:text-[#9CC7E0]" />
          <span className="font-bold text-[#2E5F7F] dark:text-white">Township Tools</span>
        </Link>
        {action}
      </div>
    </header>
  );
}

export const itaHeaderButton =
  'inline-flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 text-[#2E5F7F] dark:text-[#9CC7E0] hover:border-[#2E5F7F] dark:hover:border-[#9CC7E0]';

// Gold rule + small caps label above page titles, as on ita-in.org.
export function ItaEyebrow() {
  return (
    <div className="flex items-center gap-2.5 mb-3">
      <span className="inline-block w-9 h-0.5 bg-[#F0AD4E]" />
      <span className="text-[11px] font-semibold uppercase tracking-[0.2em] whitespace-nowrap text-[#B07A1E] dark:text-[#F0AD4E]">
        Indiana Township Association
      </span>
    </div>
  );
}
