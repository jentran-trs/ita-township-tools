// Indiana State Board of Accounts "Elected Official Certification of Training
// Courses" (EOCTC). Elected officials don't upload certificates: once a year
// they fill in the EOCTC form (hours per year of their term), sign it and
// upload it here.
export const SBOA_UPLOAD_URL = 'https://gateway.ifionline.org/sboa_EOTC/';

// The SBOA's fillable form, copied into public/ so we can fill it in.
export const EOCTC_FORM_URL = '/forms/EOCTC.pdf';

// The official positions SBOA's upload tool lets people pick, with the
// Indiana Code each one cites on the form. Due March 1 for the year before.
export const EOCTC_POSITIONS: { title: string; ic: string }[] = [
  { title: 'County Auditor', ic: '36-2-9-2.5' },
  { title: 'County Treasurer', ic: '36-2-10-2.5' },
  { title: 'County Recorder', ic: '36-2-11-2.5' },
  { title: 'County Clerk', ic: '33-32-2-9' },
  { title: 'City Clerk Treasurer/Controller', ic: '36-4-10-8' },
  { title: 'Town Clerk Treasurer', ic: '36-5-6-10' },
  { title: 'Township Trustee', ic: '36-6-4-20' },
];
export const EOCTC_IC = '36-6-4-20'; // Township Trustee
export const EOCTC_DUE_MONTH = 3; // March
export const EOCTC_DUE_DAY = 1;

// Township trustee terms are four years starting Jan 1, 2023, 2027, ...
const TERM_ANCHOR = 2023;
export function termStartFor(year: number) {
  return year - ((((year - TERM_ANCHOR) % 4) + 4) % 4);
}

// Every township trustee must file it starting with 2027 training (due
// March 1, 2028).
export const EOCTC_FIRST_YEAR = 2027;

// Trustees file for the first three years of the term only. The term ends
// after the November election in its fourth year, so that year is never filed
// (2027-2030 term: forms due March 1 of 2028, 2029 and 2030).
export function isLastTermYear(year: number) {
  return year - termStartFor(year) === 3;
}

// The next form due: the training year it covers, the date it's due, and
// whether that year is over (time to file) or still going.
export function nextEoctcDeadline(today = new Date()) {
  const y = today.getFullYear();
  const dueThisYear = new Date(y, EOCTC_DUE_MONTH - 1, EOCTC_DUE_DAY, 23, 59, 59);
  let trainingYear = today <= dueThisYear ? y - 1 : y;
  if (isLastTermYear(trainingYear)) {
    // During the last year itself, the third year's form is still the latest
    // one; once the new term starts in January, look at its first year.
    trainingYear = y > trainingYear ? trainingYear + 1 : trainingYear - 1;
  }
  if (trainingYear < EOCTC_FIRST_YEAR) trainingYear = EOCTC_FIRST_YEAR;
  return {
    trainingYear,
    due: new Date(trainingYear + 1, EOCTC_DUE_MONTH - 1, EOCTC_DUE_DAY),
    yearOver: y > trainingYear,
    first: trainingYear === EOCTC_FIRST_YEAR,
    // The third year's form is the last one of the term.
    lastOfTerm: isLastTermYear(trainingYear + 1),
  };
}
