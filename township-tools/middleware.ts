import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

// Routes that should be public (accessible without auth)
const isPublicRoute = createRouteMatcher([
  '/sign-in(.*)',
  '/sign-up(.*)',
  '/contribute(.*)',
  '/verify-contacts(.*)',
  '/api/verify(.*)',
  '/api/health(.*)',
  '/api/projects/share(.*)',
  '/api/contribute(.*)',
  '/api/asset-collection(.*)',
  '/api/submissions(.*)',
  '/api/projects(.*)',
  '/api/certificates(.*)',
  '/api/live-qa(.*)',
  '/tools/scoring-tool(.*)',
  '/certificates(.*)',
  // Public forms (e.g. the SBOA EOCTC form the certificate page fills in).
  '/forms(.*)',
  '/qa(.*)',
  // Badge scanner: volunteers use it without a Township Tools login; the
  // per-event PIN (checked in /api/scan) is the gate.
  '/scan(.*)',
  // Badge print page for whoever prints the badges; same event PIN.
  '/print(.*)',
  // The one link per event for ITA staff (choose check-in desk, self check-in
  // tablet or printing); its key or the optional PIN is checked in /api/scan.
  '/event(.*)',
  '/api/scan(.*)',
  '/api/merger-map(.*)',
  '/',
]);

// Use Clerk middleware - development keys work in production (with limits)
export default clerkMiddleware(async (auth, req) => {
  // Public routes don't require authentication
  if (isPublicRoute(req)) {
    return;
  }
  // For non-public routes, protect them (but this is handled by the client-side)
});

export const config = {
  matcher: [
    // Exclude scoring tool entirely from middleware — no Clerk overhead for public tool.
    // `/certificates` (public lookup + verify) is also excluded so signed-out users
    // don't get redirected. The /admin/certificates routes still go through Clerk.
    // `/scan`, `/print` and `/event/` (event staff pages, gated in /api/scan) are excluded for the same reason.
    "/((?!_next|tools/scoring-tool|certificates|qa|scan|print|event/|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|pdf|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
