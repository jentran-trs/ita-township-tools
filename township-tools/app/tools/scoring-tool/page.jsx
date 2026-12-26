import Link from "next/link";
import { ArrowLeft, ExternalLink } from "lucide-react";
import MergerTimeline from "@/components/MergerTimeline";

// The SB 270 Scoring Tool was turned off on 2026-12-23, when the DLGF released
// its official township scores. This page stays up because old emails and
// newsletters link to it, and it still shows the merger timeline. The tool
// itself is still in components/ScoringTool.jsx.
export const metadata = {
  title: "SEA 270 Merger Timeline — Township Tools",
  description: "The DLGF has released its official SEA 270 township scores. The scoring tool is closed; the merger timeline is still here.",
};

const DLGF_SCORES_URL = "https://www.in.gov/dlgf/reports-and-data/reports/";
const MERGER_MEETINGS_URL =
  "https://www.ita-in.org/site_page.cfm?pk_association_webpage_menu=10936&pk_association_webpage=28984";
const MERGER_EMAIL = "lwales@ita-in.org";

export default function ScoringToolPage() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white shadow-sm">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center gap-4">
          <Link
            href="/"
            className="flex items-center gap-2 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors text-base font-medium"
          >
            <ArrowLeft className="w-4 h-4" />
            Home
          </Link>
          <div className="border-l border-slate-300 pl-4 flex items-center gap-2.5">
            <img src="/ita-logo.png" alt="Indiana Township Association" className="w-9 h-9" />
            <span className="font-medium">SEA 270 Merger Timeline</span>
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-12 sm:py-16">
        <div className="bg-white border-2 border-slate-200 rounded-2xl p-7 sm:p-10 text-center">
          <h1 className="text-2xl sm:text-3xl font-bold mb-4">The SB 270 Scoring Tool is now closed</h1>
          <p className="text-lg text-slate-700 mb-7">
            The Indiana Department of Local Government Finance (DLGF) has released its official
            initial township scores under SEA 270. Please use the DLGF&apos;s list to find your
            township&apos;s score.
          </p>
          <a
            href={DLGF_SCORES_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-6 py-3.5 bg-red-900 text-white rounded-lg text-lg font-semibold hover:bg-red-800 transition-colors"
          >
            View the Official DLGF Scores
            <ExternalLink className="w-5 h-5" />
          </a>
          <p className="text-base text-slate-600 mt-3">
            The list is in the SEA 270 section at the top of the DLGF page.
          </p>
          <div className="border-t border-slate-200 mt-8 pt-6 text-base text-slate-700 space-y-2">
            <p>
              <a
                href={MERGER_MEETINGS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-red-900 underline hover:text-red-700"
              >
                See when the ITA will be in your county
              </a>
            </p>
            <p>
              Merger questions? Email{" "}
              <a
                href={`mailto:${MERGER_EMAIL}?subject=SEA%20270%20Merger%20Question`}
                className="whitespace-nowrap font-semibold text-red-900 underline hover:text-red-700"
              >
                {MERGER_EMAIL}
              </a>
            </p>
          </div>
        </div>
        <MergerTimeline />
      </main>
    </div>
  );
}
