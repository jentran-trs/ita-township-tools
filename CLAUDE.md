# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repo layout

The Next.js application lives in `township-tools/`. **All `npm` commands must be run from that directory**, not the repo root.

Other top-level entries are non-code artifacts:
- `Contact Verification Lists/` — source `.xlsx` workbooks for each Indiana ITA region. These are uploaded through the Contact Verification admin import flow (see `app/api/admin/contact-verification/import/route.ts`).
- `township tools screenshots/` — UI screenshots, not used at runtime.
- `SB0270.05.COMH.pdf` — the Indiana state bill the SB 270 Scoring Tool is built around.
- `ITA_certtool_SOW.md` — scope document for a planned training-certificate tool (not yet implemented).

## Commands

Run from `township-tools/`:

```bash
npm install
npm run dev      # next dev — http://localhost:3000
npm run build    # next build
npm run start    # next start (production)
npm run lint     # next lint
```

There is no configured test framework.

## Required environment variables

Place in `township-tools/.env.local`:

| Var | Used by |
| --- | --- |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Clerk auth (everywhere) |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser Supabase client |
| `SUPABASE_SERVICE_ROLE_KEY` | `createServerSupabaseClient()` in API routes — bypasses RLS |
| `RESEND_API_KEY`, optional `DIGEST_FROM_EMAIL` | Weekly Contact Verification digest email |
| `CRON_SECRET` | Authorizes `/api/cron/*` (Vercel sends as `Authorization: Bearer …`) |
| `CV_SUPERADMIN_PASSWORD` | Optional override of the hardcoded fallback (`TownshipVerify@2026`) for the password-cookie path to ITA superadmin |
| `MERGER_MAP_PASSCODE` | Passcode that unlocks editing on the merger meeting map (ITA site and `/admin/merger-map`); editing is disabled if unset |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID` | Optional GA4 tag in `app/layout.tsx` |

## High-level architecture

This is a multi-tool SaaS for Indiana townships. The tools share auth, database, and layout but are otherwise independent.

### Tools (one entry per `app/tools/*` and a few siblings)

| Tool | Path | Access |
| --- | --- | --- |
| SB 270 Scoring Tool | `/tools/scoring-tool` | Public, **completely bypasses Clerk middleware** |
| Merger Meeting Map | ITA website (AMO paste block) + `/admin/merger-map` | The AMO page holds only `<div id="ita-merger-map">` + `<script src=".../merger-map/embed.js">` (AMO's CKEditor mangles inline scripts containing `<`). `public/merger-map/embed.js` is generated from `lib/merger-map/amo/amo-template.html` by `build-amo.mjs` — rerun it after editing the template — and reads `/api/merger-map/data` (public, CORS `*`). `/admin/merger-map` is a superadmin-only copy. Editing unlocks with `MERGER_MAP_PASSCODE` (sent per request in the `x-merger-map-passcode` header, not a cookie, since the ITA site is a different origin). Data in `merger_map_counties` / `merger_map_settings` (v31, v32) |
| Verify Contacts Portal | `/verify-contacts/...` | Public; reviewer enters name+email, no auth |
| Asset Collection Form | `/contribute/[shareId]`, `/asset-collection` | Public via project share link |
| Report Builder | `/tools/report-builder` | Clerk org admin only |
| Email Template Builder | `/tools/email-builder` | Clerk org member |
| Project Workspace | `/projects/...`, `/submissions/...` | Clerk org member; design service for non-admins |
| Org Members admin | `/admin` | Clerk org admin only |
| Contact Verification admin | `/admin/contact-verification/...` | ITA superadmin only (see below) |

### Three auth layers — get them right

1. **Clerk users** — `ClerkProvider` wraps the app in `app/layout.tsx`; `middleware.ts` runs `clerkMiddleware()` on all non-public routes.
2. **Clerk organization role** — Each township is a Clerk Organization. Inside React, use `useOrganization()` + `useAuth()`; the canonical admin check is `membership?.role === 'org:admin' || orgRole === 'org:admin'`. Server-side, `lib/auth/isAdmin.ts` reads `authData.sessionClaims.o.rol`.
3. **ITA superadmin** — independent of Clerk org roles, used only for the cross-township Contact Verification admin. See `lib/auth/superadmin.ts`. A request is superadmin if **either**:
   - The `cv_superadmin` cookie matches the SHA-256 hash of `CV_SUPERADMIN_PASSWORD` (set by POST to `/api/admin/contact-verification/auth`), **or**
   - The Clerk user has `privateMetadata.role === 'superadmin'` (set in the Clerk dashboard).
   - Server route guard: `const sErr = await requireSuperadmin(); if (sErr) return sErr;`

### Middleware gotchas (`middleware.ts`)

- New public routes must be added to the `isPublicRoute` matcher list **and** the `config.matcher` exclusion if applicable, or Clerk will redirect.
- `/tools/scoring-tool` is excluded from the matcher entirely so it carries zero Clerk overhead — keep it that way for the public quiz.

### Supabase — dual-client pattern

`lib/supabase.js` exports two clients:

- `getSupabaseClient()` / `supabase` — browser client with the anon key. Subject to RLS.
- `createServerSupabaseClient()` — server-only, uses `SUPABASE_SERVICE_ROLE_KEY` and bypasses RLS. Always paired with `export const runtime = 'nodejs'` on API routes that import it.

**Convention:** all writes go through server-side API routes using the service-role client. RLS policies for `anon`/`authenticated` are read-only. Don't try to write from the browser client — it will fail or surface raw RLS errors.

### Database schemas (`township-tools/supabase-schema*.sql`)

Numbered files are sequential migrations applied to a single Supabase project. Skim the latest few before changing the data model. They split into two largely independent feature areas:

**Report Builder / Asset Collection** (`assets`, `reports`, `report_projects`, `report_submissions`, `report_sections`, `report_section_stats`, `report_drafts`, `contributor_sessions`, `notifications`):
- `report_projects` is an org-owned workspace with a short `share_id`. Contributors submit assets at `/contribute/[shareId]` without logging in. `contributor_sessions.draft_data` lets them resume.
- `report_submissions` → `report_sections` → `report_section_stats` holds the collected content from contributors. Each submission also carries cover/letter/footer metadata.
- `app/api/projects/[id]/generate-report/route.js` aggregates all submissions for a project, calls `node-vibrant` server-side on the logo to extract a four-color theme, and returns a positioned-blocks document for the Report Builder canvas. Contributors can embed `[CARD]...[/CARD]` blocks inside section content; the generator parses these into separate card elements.
- Finalizing a project (`/api/projects/[id]/finalize`) flips status to `completed` and freezes further submissions.

**Contact Verification** (tables prefixed `cv_`):
- Hierarchy: `cv_regions → cv_counties → cv_townships → cv_contacts`. Schema v7 introduces this; later migrations add review semantics.
- `cv_audit_log` records every reviewer action; the weekly digest cron only emails on rows with `action IN ('create','update','mark_for_removal','address_update')`.
- `cv_settings` is a singleton row (`id=1`) holding the global `verification_deadline` and digest config.
- **Time-windowed lock**: `lib/contact-verification/portal-lock.ts#isPortalLocked()` rejects all public writes (returns HTTP 423) between midnight ET the day after the deadline and midnight ET one month later — the window the superadmin uses to sync verified contacts into AMO. Every public mutation in `app/api/verify/**` calls `rejectIfLocked()` first.
- `lib/contact-verification/cutoff.ts#getRecentChangesCutoff()` suppresses "new since last visit" admin pills during that same window so the superadmin isn't spammed by activity in the closing days of the cycle.
- xlsx import: `lib/contact-verification/xlsx.js` parses one workbook per ITA region (one sheet per county) with a townships-banner / contacts-table layout. Used by the superadmin import page.
- v14 flipped `cv_completion_stats` to `SECURITY INVOKER` — if you add new views, do the same to avoid Supabase's "Security Definer View" lint.

**Badges & QR check-in** (extends the Certificate & Badge Generator; opt-in per course via `cert_courses.badge_checkin_enabled`, migrations v33–v51):
- The course page `/admin/certificates/[courseId]` is the badge flow (`badges/BadgesClient.tsx`: Setup & import / Attendees / Certificates / Course settings tabs; the Attendees list scrolls in its own frame sized to the window, with a sticky header, so the search, filters and actions stay in view; Attendees is the old Registrants and Attendance tabs combined in `AttendanceCard`: one row per person with badge #, name, title · type · place, desk note, day in/out, status, payment, credit/partial credit, then icon buttons (edit, print badge, ⋯ menu, delete) so it fits without sideways scrolling; old `#registrants` links and remembered tabs open Attendees). Setup & import is a compact two-column grid of color-coded sections (`tone` in BadgesClient): Event settings (amber), Name Badge sponsor (violet), Links for the event team (sky), Import registrants (emerald), Files to print (rose). The old direct import + full list of issued certificates is the secondary page `/admin/certificates/[courseId]/manual`; `/badges` redirects to the course page.
- `cert_registrants` (imported from the AMO export, or walk-ins) each carry an opaque `badge_token` printed as a QR code on the back of a 3.5"×2.25" Avery 5390 badge (`components/badges/Badge.tsx`, print page `/admin/certificates/[courseId]/badges/print`). `cert_attendance_scans` is an append-only in/out log; manual entries and voids are marked, never deleted. Manual entries require a note (`entered_by`, `note`); removing a time requires a reason (`voided_by`, `void_note`, v37). Both show in the Attendees tab's per-person History and the Excel export's "Check-in log" sheet.
- Registrants can be edited by hand (Attendees tab → Edit; PATCH `/api/admin/certificates/registrants/[id]`). v41: `edited_at` makes later AMO imports keep the hand-edited details (only balance/payment update), and `original_key` (AMO's email+first+last before the first edit) keeps the import matching the same person. Imports only overwrite the columns the file has (no Title column → titles kept). An AMO event Financial Report (CSV/xlsx with Paid + Net Cost/Fees + Balance; `parseAttendeeFile` → `info.financialReport`) is imported as-is in balances-only mode: payments update for people already on the list, nobody is added, no details change. Edits are copied to a linked certificate. The scanner can also fix name/title/place ("Fix name & reprint" → `/api/scan/[courseId]/edit`, event PIN; shared logic in `lib/badges/registrant-edit.ts`) and then offers a NIIMBOT label with the same QR code.
- Substitutes (v44): "Someone else is attending" (scanner search row, or the admin Edit checkbox) renames the registration to the person attending and keeps the original registrant in `cert_registrants.substituted_for` (jsonb; `substituted_at`/`substituted_by`). Same badge number, QR and payment; requires the attendee's email. Shown as "In place of …" on the scanner, Attendees tab, Excel export and AMO checklist ("registered as …"); searching the original name finds them. Admin Edit can undo it (restores the original). Helpers in `lib/badges/registrant-edit.ts`.
- Cancelled registrations (v45): `cert_registrants.cancelled_at` / `cancelled_by` / `cancel_note`, set from the Attendees tab row ⋯ menu ("Mark registration cancelled" / "Undo cancellation"). Cancelled people stay on the list but get no badge number or printed badge (`print-data.ts`, `badge-numbers.ts`), aren't on the kiosk lookup, aren't flagged as owing at later events (`prior-unpaid.ts`), and get attendance status `cancelled` instead of `no_show` (only when never scanned; a cancelled person who comes anyway is checked in normally, with a warning on the scanner). Separate from "Cancel badge" (new QR code for a lost badge).
- Note for check-in (v53): `cert_registrants.desk_note`, set in Attendees → Edit ("Note for check-in", e.g. payment arranged ahead) and shown on the Registrants row. The roster sends it to the scanner, which shows it on search results, above the payment screens, and in the check-in message. The scanner can add, change or remove it too ("Add note"/"Edit note" on a search result → POST `/api/scan/[courseId]/note`, event PIN). Information only: the desk still chooses how to check them in. AMO imports don't touch it.
- Registration fee (v48): `cert_courses.registration_fee`, set in Event settings on the Setup tab (the scanner PIN has its own Save PIN button). Walk-ins (scanner sync and kiosk register) get it as `balance_due` when the event tracks payment; saving the fee also fills it in for anyone `due` with no balance; Unpaid across events falls back to it. AMO-imported people keep their AMO Balance Due. A person's own amount (e.g. a sponsor) can be set in Attendees → Edit ("Amount owed", while they owe) or by clicking the amount on the Unpaid page (PATCH registrant `balance_due`). Payment method `waived` (v49) = "Waive fee".
- Name Badge sponsor (v51): `cert_courses.badge_sponsor_logo_url` / `badge_sponsor_name`, set in Event settings (uploads via `/api/admin/certificates/upload`, kind `logo`, prefix `badge-sponsors`). `BadgeEvent.sponsorLogoUrl` prints "Name badges sponsored by" (gold, a thin gold line, then the logo) on the front just above the type bar; the badge number stays in the top-right corner. On the back the top half has the QR code (0.85in) with the name and "Scan to check in & out" (gold) beside it; the bottom half, under a thin gold line, is the sponsor logo, and it is large and centred on the back of blank badges.
- Badges printed (v54): `cert_registrants.badge_printed_at` / `badge_printed_by`. The print page defaults to 2-sided ("Print 2-sided" is the main button; "1. Print fronts" / "2. Print backs" for one-sided printers). On the print page (admin and PIN), "Mark these N badges as printed" (`setBadgesPrinted` in `lib/badges/print-data.ts`; PATCH `/api/scan/[courseId]/badges` or `/api/admin/certificates/courses/[courseId]/badges-printed`, `{ ids, printed }`) marks the selected badges, with Undo. Each choice in Which badges shows " · all printed" / " · 2 of 6 printed". Blank badges can be marked printed too (v55 `cert_courses.blank_badges_printed` jsonb `{ attendee, sponsor }` each `{ at, by, sheets }`; same PATCH routes with `{ blank, printed, sheets }`, `setBlankBadgesPrinted`; passed as `BadgeEvent.blankPrinted`). Once any are marked, Which badges gets "Not printed yet (N)" and the page opens on it, so after a later import the printer gets only the new badges. The admin sees it too: the Setup tab's "Badges printed: X of Y" line (`BadgesPrintedLine`: last marked by whom/when, "See the N not printed yet", "Print them"), a green printer icon by the badge number on Attendees rows, and the Attendees filter "Badge not printed" (shown once any are marked; cancelled people excluded).
- Saved sponsors (v56): `cert_sponsors` (name, logo_url; logos in `report-assets` under `certificates/sponsors/`, never deleted since events may still use them), managed on `/admin/certificates/sponsors` (linked from the course list; "Choose logos" takes several files at once, each name guessed from its file name and editable before "Add N sponsors"; API `/api/admin/certificates/sponsors`, helpers `lib/badges/sponsors-client.ts`). The Setup tab's "Sponsor table tents" (violet, full width just above Files to print) ticks this event's sponsors (`cert_courses.tent_sponsor_ids` jsonb, via the badges PATCH) and keeps one PDF of their tents in Files to print (v57, below), one folded tent per sponsor (`lib/badges/sponsor-tent-pdf.ts`, drawn on a 200 dpi canvas + jsPDF: portrait letter, top half upside down, navy fold band with a gold dashed line, big logo, footer with ITA seal, event name navy, dates gold; matches ITA's 2026 New Trustee Training tents). Sponsor names on the Sponsors page save with their own Save button (Enter saves). Name Badge sponsor has "Choose a saved sponsor"; uploading a new logo there needs the name and saves it to the list too.
- Badge numbers (v39, `lib/badges/badge-numbers.ts`): `badge_number` in last-name order, set the first time badges load for printing (later additions continue at the end, never renumbered automatically); walk-ins get `walkin_number` ("Walk-in #2") on upload. Printed on the badge front (top right), NIIMBOT label, scanner search and Attendees tab.
- Scanner: public `/scan/[courseId]` (excluded from Clerk middleware), unlocked with a per-event PIN (checked against `scanner_pin_hash`; also stored AES-GCM-encrypted in `scanner_pin_enc`, v40, so the superadmin sees it on the Setup tab); session cookie is HMAC-signed and tied to `scanner_pin_version` (`lib/badges/scan-session.ts`). Works offline: roster + queue in localStorage (`lib/badges/scanner-store.ts`), service worker `public/scan-sw.js` scoped to `/scan/`. Uploads are idempotent on `client_scan_id`. Self-serve "Find my badge number" kiosk for tablets at check-in: `/scan/[courseId]/find` (same PIN; `/api/scan/[courseId]/lookup` returns only name, township/company and badge number; clears 7 s after the last touch; records nothing). The kiosk also has a \"Register\" button (corner of the banner; when no name matches it shows the sign-up QR code instead) for walk-ins to sign themselves up (`find/RegisterForm.tsx` → POST `/api/scan/[courseId]/register`; no payment; saves a walk-in with `self_registered_at`, v46). Walk-ins can also sign up on their own phone: the sign-up QR code (on the kiosk's \"Can't find your name?\", the scanner's \"Walk-in sign-up QR code\", and the Setup tab, whose table sign (a folded tent on landscape letter, top half upside down, `lib/badges/signup-sign.ts`, html2canvas of one half drawn twice) goes into Files to print automatically as soon as the QR code is made) opens `/scan/[courseId]/register?k=…` (`register/RegisterPhoneClient.tsx`; no PIN, the link's key is `registerKey()` in `lib/badges/scan-session.ts`, an HMAC of the course id that doesn't change with the PIN; links from `/api/scan/[courseId]/register-link` and `/api/admin/certificates/courses/[courseId]/register-link`). The register route skips anyone already on the list (same email + first + last) and returns the walk-in number, which the phone's done screen shows big with their name (kept in localStorage) to show at the desk. On the scanner both kinds appear under \"Pending Walk-in (N)\" until checked in; tapping it lists them, and tapping one opens the Finish sheet (copy email for the card reader, payment, check in); \"Check in & print label\" sends the NIIMBOT label and goes back to the list for the next one. The roster sends registrant type only for these self-registered walk-ins; it sends everyone's email, shown with a Copy button on search results and the payment screens for the card reader. Scanner search also matches township/organization; "Record payment" on someone who owes records a check/card payment without checking them in (e.g. a trustee paying for staff ahead of time). The scanner header has Refresh (reloads the page; queued scans stay in localStorage; asks first when offline) next to Share. A scan can be undone from its confirmation: dropped if not uploaded, otherwise queued as a void (`pendingVoids`, voided with a note on sync).
- Files to print (v43): `cert_print_files` + private storage bucket `event-print-files` (`lib/badges/print-files.ts`). The admin uploads on the Setup tab (browser uploads straight to storage via a signed upload URL, bypassing Vercel's body limit) with a copies count; the print page (admin and Lydia's PIN link `/print/[courseId]`, via `/api/scan/[courseId]/files`) lists them with signed download links; the PIN print page loads badges with `?qr=client` (tokens, no QR images) and draws the QR codes in the browser behind a progress bar, and a "Printed" tick. PDFs and images also have a Print button (`components/badges/PrintFilesList.tsx` fetches the signed URL into a blob and prints from a hidden iframe; Safari falls back to a new tab); copies and paper size show in red. The Setup tab's Files to print has a Preview button for PDFs and pictures (`preview_url`, a signed link without download disposition) that opens the file in a window to check it's the right one. Each file has a paper size (v50 `paper_size`; standard sizes or Custom typed in, `components/badges/PaperSize.tsx`), shown to the printer next to the copies. Files also take notes for the printer (v51 `notes`). Made-automatically files (v57 `cert_print_files.generated` = `sponsor_tents` | `signup_sign`, `source_key` fingerprint; one per kind per event): the Setup tab builds the PDF in the browser and `syncGeneratedFile` (`lib/badges/generated-files-client.ts`) uploads a new version only when the key changes (ticked sponsors and their logos + event name/dates; sign-up link + event name), via `/api/admin/certificates/courses/[courseId]/files/generated?kind=` (GET key, POST upload URL, PATCH commit: old object deleted, Printed tick cleared; DELETE when no sponsors are ticked). These rows show "Made automatically" instead of a trash button; copies, paper and notes stay editable. On the Setup tab each file row (`PrintFileRow`) saves notes, copies and paper size together with its Save button (lit once something changed; Enter saves); the paper picker there is `PaperSizeSelect compact live`. Blank badges: "Which badges" → Blank badges · Attendee/Sponsor prints the type bar only (`badge.blank`), leaving room for a 70×40 mm NIIMBOT label (`lib/badges/niimbot-label.ts`: header with ITA logo, event name, tagline and the badge number top-right).
- Unpaid across events (`lib/badges/prior-unpaid.ts`): a registrant is flagged when the same person (email, else first+last name) is still `payment_status = 'due'` at an earlier badge course (by `course_date`). Shown on the scanner (search line + a collect-first sheet at check-in; collecting posts a door payment against the EARLIER registration, which `/api/scan/[courseId]/payments` accepts only for a flagged debt) and on the admin course page (banner, Attendees "Owes from past event" filter, Excel column). Computed on the fly; no table. `/admin/certificates/unpaid` ("Unpaid across events", linked from the course list; GET `/api/admin/certificates/unpaid`) lists every registration still `due` at any event, the latest included, grouped by person (email, else name), with came/didn't-check-in, totals, copy emails and Mark paid (POST `registrants/[id]/payment`, methods check/card/amo/admin).
- Public certificate lookup `/certificates`: instructions + lookup on the left, results on the right (own scroll area on lg screens) as a plain list grouped by year (totals, year filter). Elected officials don't upload certificates to SBOA: once a year (due March 1 for the year before; first required for 2027 training, due March 1, 2028, `EOCTC_FIRST_YEAR`) they upload SBOA's Elected Official Certification of Training Courses (EOCTC) form, hours per year of their 4-year term (trustee terms start 2023, 2027, …). Several people can share one email: a "Whose certificates?" picker (by first+last name) then scopes the list, totals, form and proof to that person. "Your EOCTC form" panel (`lib/certificates/sboa.ts` deadline/term helpers) shows the next deadline and ITA hours per term year, and opens `components/certificates/EoctcEditor.tsx`. Hours are not typed: each year's box is the ticked ITA certificates (`ita`: the term plus the calendar year before it, which counts in the first year; New Trustee/Official training is pre-ticked, IC 36-6-4-20; other training up to the year being filed is pre-ticked) plus "Training from other providers" the person adds (name, provider, date, hours, optional PDF/JPG/PNG certificate read in the browser, never uploaded; listed as self-reported). Progress against 14 first-year / 36 three-year hours is shown. Position from SBOA's list `EOCTC_POSITIONS` sets the IC. Download (`buildEoctcPdf` in `lib/certificates/eoctc-pdf.ts`, pdf-lib) is one PDF: SBOA's fillable form (`public/forms/EOCTC.pdf`; hour fields read-only), a training log page (ITA verified with credential ID vs self-reported), the ticked ITA certificates (captured off-screen via `components/certificates/CertificateStage.tsx` → `captureCertificate`; payment-held ones skipped), then the other certificates. Optional signature (`SignaturePad.tsx`, draw or cursive font; signing fills Date). localStorage v3 keeps only the person's changes (fields, ticks on/off vs defaults, other-training entries without files). Each year band has a self-reported "Mark {year} form filed" tick (POST `/api/certificates/eoctc` with the year's credential_ids plus the lookup email or first+last, which must match each certificate), stored as v52 `certificates.sboa_uploaded_at` on that year's certificates. ITA can't see the SBOA gateway, so it confirms nothing; no codes or accounts. `/certificates` and `/certificates/verify` share the ITA website look (`components/certificates/ItaPublicHeader.tsx`).
- Attendance rule (`lib/badges/attendance.ts`): checked in AND out on every event day, Eastern time. Checking out more than 30 minutes before the course's `event_end_time` puts the person in Needs review ("Left early …"). The Attendees tab's "Not checked out" filter (checked in on a day with no check-out) has a "Check out N people" button that posts `{ entries, note }` to the attendance route, saved as hand-entered times with the note. Ticking people shows "Clear check-ins for N" (DELETE attendance with JSON `{ registrant_ids, note }`, reason required): voids all their scans, kept in History. Each Attendees row has a delete (trash) button that removes the person from the event (DELETE registrant; their scans and payments go with them; refused once a certificate is issued). Check-ins/outs dated before the first event day (scanner tests) show as a count above the list with "Clear test check-ins" (DELETE `attendance?early=1`, voided with a note, kept in History). "Mark reviewed" on a Needs review row (PATCH registrant `action: 'mark_reviewed'`, optional note; v47 `reviewed_at`/`reviewed_by`/`review_note`) accepts their attendance: status becomes attended with full credit (multi-day: each day they came), shown as "Reviewed by … · Was: …" with Undo; the note goes in the Excel Notes column. Never scanned = status `no_show`, labelled "Not checked in" until the last day's `event_end_time` passes (Eastern; end of day if unset), then "No show" (`isEventOver`, computed on the fly; `event_over` in the attendance API). Multi-day training courses set hours per day in Course settings (`cert_courses.day_hours`, v38; the course total is their sum): then each day with an in AND out earns that day's hours (`lib/badges/admin-attendance.ts`, which sets `cert_hours_override` for issuing). The course hours cap what anyone earns: "Same hours for one day or every day" in the course form (e.g. New Trustee training, the same session on two days) stores each day at N hours with `cert_courses.hours = N`, so one day or both earns N (`courseHoursFor` / `isAnyDayCredit` in `lib/certificates/day-hours.ts`; no extra column). Partial credit = `cert_registrants.day_hours`; issued certificates carry `certificates.hours_override` (NULL = course hours), read by the lookup/verify routes.

### Cron

`vercel.json` schedules `/api/cron/contact-verification-digest` weekly (Monday 13:00 UTC). Authorization is `Authorization: Bearer ${CRON_SECRET}` (Vercel automatic) or `?secret=` for manual previews. The route silently skips when digest is disabled, no recipient is configured, or no relevant activity occurred in the past 7 days.

### Big client components — dynamic import with `ssr: false`

`ReportBuilder.jsx`, `EmailBuilder.jsx`, and `ScoringTool.jsx` all rely on browser-only APIs (canvas, blob URLs, html2canvas/jspdf lazy-loaded for PDF export, color extraction). Their pages import them via `next/dynamic` with `ssr: false`. Follow the same pattern for any new heavy client-only component or builds will break with `window is not defined`.

### Theming

- Tailwind dark mode uses the `class` strategy. `ThemeToggle.jsx` writes `tt_theme` to localStorage. A small synchronous script in `app/layout.tsx`'s `<head>` applies the class before hydration to prevent a flash of the wrong theme — don't move this script into a component.
- Every tool with branding has the same four-color palette shape: `{ primary, primaryDark, accent, gold }`. The Report Builder extracts these from a logo two ways: client-side via canvas histogram (`components/ReportBuilder.jsx`) and server-side via `node-vibrant` (`api/projects/[id]/generate-report/route.js`). Defaults: `#2B3E50 / #1a2633 / #C1272D / #D4B896`.

### Conventions

- Mixed `.tsx` / `.jsx` / `.js` is intentional — newer pages and `lib/` are TypeScript; many older components are plain JSX. Don't bulk-rewrite working JS to TS.
- TS path alias: `@/*` resolves to `township-tools/` root, so `@/components/...` and `@/lib/...` work from anywhere.
- API routes that use Supabase service role, ExcelJS, Resend, or other Node-only libs must declare `export const runtime = 'nodejs'`.
- The `report-assets` Supabase storage bucket is shared across logo uploads, report images, email-builder logos. Many routes pass `oldUrl` when re-uploading so the previous file is deleted.

## Deployment

Deployed to Vercel. After deploying:
1. Add the Vercel URL to Clerk Dashboard → Configure → Domains, or sign-in flows will reject the origin.
2. Run the `supabase-schema*.sql` migrations against the Supabase project in numerical order if upgrading from an older version.
3. Confirm `CRON_SECRET` is set in Vercel env so the weekly digest can authorize.

## Notes for editing

- Don't introduce a CLAUDE.md duplicate inside `township-tools/`. There used to be one; it was outdated and consolidated here.
- When adding a new public route, update **both** `isPublicRoute` and `config.matcher` in `middleware.ts`.
- When changing the contact-verification schema, also update `cv_completion_stats` if your change affects `contact_total` / `contact_reviewed` definitions, and keep `security_invoker = true` on it.
