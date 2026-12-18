import { inPlaceOf } from '@/lib/badges/registrant-edit';
import ExcelJS from 'exceljs';
import { requireSuperadmin } from '@/lib/auth/superadmin';
import { loadCourseAttendance } from '@/lib/badges/admin-attendance';
import { createServerSupabaseClient } from '@/lib/supabase';
import { easternDate, easternTime } from '@/lib/badges/attendance';
import { badgeNumberLabel } from '@/lib/badges/badge-numbers';
import { formatCourseDates } from '@/lib/certificates/date-range';
import { townshipLabel } from '@/lib/certificates/township';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STATUS = { attended: 'Attended', review: 'Needs review', no_show: 'No show', cancelled: 'Cancelled' } as const;

// GET — Excel file of everyone's check-in and check-out times per day (Eastern).
export async function GET(_req: Request, { params }: { params: { courseId: string } }) {
  const sErr = await requireSuperadmin();
  if (sErr) return sErr;
  const data = await loadCourseAttendance(params.courseId);
  if (!data) return new Response('Course not found', { status: 404 });
  const { course, days, rows } = data;

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Attendance');
  const dayLabel = (d: string) => formatCourseDates(d, null, 'short');
  ws.addRow([`${course.name} (${course.course_id})`]).font = { bold: true, size: 13 };
  ws.addRow([`${formatCourseDates(course.course_date, course.course_end_date)} · times are Eastern`]);
  ws.addRow([]);
  const header = [
    'Badge #', 'Last Name', 'First Name', 'Email', 'Title', 'Township', 'County', 'Walk-in', 'In place of (registrant)',
    ...days.flatMap((d) => [`${dayLabel(d)} In`, `${dayLabel(d)} Out`]),
    'Status', 'Needs review because', 'Payment', 'Owes from past event', 'Credit Hours', 'Hours Attended', 'Notes',
  ];
  const SOURCE: Record<string, string> = { scan: 'Badge scan', name_search: 'Name search', manual: 'Entered by hand', self: 'Self check-in tablet' };
  const shortDay = (d: string) => formatCourseDates(d, null, 'short').replace(/, \d{4}$/, '');
  // Every note on someone's record: hand-entered times and removed times.
  const notesFor = (r: (typeof rows)[number]) =>
    r.log
      .flatMap((e) => {
        const what = `${shortDay(e.date)} ${e.direction === 'in' ? 'check-in' : 'check-out'} ${easternTime(e.at)}`;
        const out: string[] = [];
        if (e.source === 'manual') out.push(`${what} entered by hand${e.by ? ` by ${e.by}` : ''}${e.note ? `: ${e.note}` : ''}`);
        if (e.voided_at) out.push(`${what} removed${e.voided_by ? ` by ${e.voided_by}` : ''}${e.void_note ? `: ${e.void_note}` : ''}`);
        return out;
      })
      .concat(
        (r as any).reviewed_at
          ? [`Reviewed${(r as any).reviewed_by ? ` by ${(r as any).reviewed_by}` : ''}${(r as any).review_note ? `: ${(r as any).review_note}` : ''}`]
          : []
      )
      .join('\n');
  const METHOD: Record<string, string> = { check: 'check', card: 'credit card', admin: 'marked paid', amo: 'AMO', waived: 'fee waived' };
  const paymentText = (r: any) =>
    r.payment_status === 'due'
      ? `Due${r.balance_due ? ` $${Number(r.balance_due).toFixed(2)}` : ''}`
      : r.payment_status === 'paid'
        ? `Paid (${METHOD[r.payment_method] || 'paid'})`
        : '';
  const h = ws.addRow(header);
  h.font = { bold: true };
  h.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5E7EB' } };

  for (const r of rows) {
    const row = ws.addRow([
      badgeNumberLabel(r as any), r.last_name, r.first_name, r.email, r.title || '', townshipLabel(r.township) || '',
      r.county ? `${r.county} County` : '', r.is_walk_in ? 'Yes' : '',
      inPlaceOf(r as any) ? `${inPlaceOf(r as any)}${(r as any).substituted_for?.email ? ` (${(r as any).substituted_for.email})` : ''}` : '',
      ...r.attendance.days.flatMap((d) => [d.checkIn ? easternTime(d.checkIn) : '', d.checkOut ? easternTime(d.checkOut) + (d.autoOut ? ' (auto)' : '') : '']),
      r.status === 'no_show' && !data.event_over ? 'Not checked in' : STATUS[r.status], r.status === 'review' ? r.reasons.join('; ') : r.status === 'cancelled' && (r as any).cancel_note ? (r as any).cancel_note : '', paymentText(r),
      r.prior_unpaid.map((d) => `${d.balance_due ? `$${Number(d.balance_due).toFixed(2)} ` : ''}from ${d.course_name}${d.matched_by === 'name' ? ' (name match)' : ''}`).join('; '),
      r.credit_hours, r.hours_attended, notesFor(r),
    ]);
    row.getCell(header.length).alignment = { wrapText: true, vertical: 'top' };
    if (r.status === 'review') row.getCell(header.length - 6).font = { color: { argb: 'FFB45309' }, bold: true };
  }
  ws.columns.forEach((c, i) => (c.width = i === 0 ? 12 : i < 4 ? 22 : i < 8 ? 18 : i === 8 ? 30 : i === header.length - 5 || i === header.length - 3 ? 36 : i === header.length - 1 ? 60 : 14));
  ws.views = [{ state: 'frozen', ySplit: 4, xSplit: 3 }];

  // Second sheet: every check-in/out entry, oldest first, nothing left out.
  const log = wb.addWorksheet('Check-in log');
  log.addRow([`${course.name} (${course.course_id}) · every check-in and check-out, including removed ones · times are Eastern`]).font = { bold: true };
  log.addRow([]);
  const lh = log.addRow(['Last Name', 'First Name', 'Day', 'In/Out', 'Time', 'How', 'Recorded by', 'Note', 'Removed', 'Removed by', 'Why removed']);
  lh.font = { bold: true };
  lh.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5E7EB' } };
  const entries = rows
    .flatMap((r) => r.log.map((e) => ({ r, e })))
    .sort((a, b) => a.e.at.localeCompare(b.e.at));
  for (const { r, e } of entries) {
    const lr = log.addRow([
      r.last_name, r.first_name, shortDay(e.date), e.direction === 'in' ? 'In' : 'Out', easternTime(e.at),
      SOURCE[e.source] || e.source, e.by || '', e.note || '',
      e.voided_at ? `${shortDay(easternDate(e.voided_at))} ${easternTime(e.voided_at)}` : '', e.voided_by || '', e.void_note || '',
    ]);
    if (e.voided_at) lr.font = { color: { argb: 'FF9CA3AF' }, strike: false };
  }
  log.columns.forEach((c, i) => (c.width = [18, 16, 10, 8, 10, 16, 26, 40, 16, 26, 40][i] || 14));
  log.views = [{ state: 'frozen', ySplit: 3 }];

  // Third sheet (v63): everything the scanners showed, saved or not.
  const supabase = createServerSupabaseClient();
  const { data: attempts } = await supabase
    .from('cert_scan_attempts')
    .select('*')
    .eq('course_id', course.id)
    .order('attempted_at', { ascending: true });
  const bl = wb.addWorksheet('Scanner backlog');
  bl.addRow([`${course.name} · every result the scanners showed, including tries where nothing was saved · times are Eastern`]).font = { bold: true };
  bl.addRow([]);
  const bh = bl.addRow(['Day', 'Time', 'Person', 'Mode', 'What the scanner showed', 'Details', 'Saved a check-in/out', 'Scanning as', 'Phone']);
  bh.font = { bold: true };
  bh.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5E7EB' } };
  for (const a of attempts || []) {
    const row = bl.addRow([
      shortDay(easternDate(a.attempted_at)), easternTime(a.attempted_at), a.person_name || '',
      a.mode === 'in' ? 'Check in' : a.mode === 'out' ? 'Check out' : a.mode || '', a.title, a.detail || '',
      a.recorded ? 'Yes' : 'No', a.device_label || '', a.device || '',
    ]);
    if (!a.recorded && (a.kind === 'error' || a.kind === 'warn')) row.font = { color: { argb: 'FFB91C1C' } };
  }
  bl.columns.forEach((c, i) => (c.width = [10, 10, 26, 10, 50, 60, 12, 20, 28][i] || 14));
  bl.views = [{ state: 'frozen', ySplit: 3 }];

  const buf = await wb.xlsx.writeBuffer();
  const safe = `${course.course_id}-attendance`.replace(/[^A-Za-z0-9_-]+/g, '-');
  return new Response(buf as ArrayBuffer, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${safe}.xlsx"`,
    },
  });
}
