// Indiana State Board of Accounts "Elected Official Certification of Training
// Courses" (EOCTC). Elected officials don't upload certificates: once a year
// they fill in the EOCTC form (hours per year of their term), sign it and
// upload it here.
export const SBOA_UPLOAD_URL = 'https://gateway.ifionline.org/sboa_EOTC/';

// The SBOA's fillable form, copied into public/ so we can fill it in.
export const EOCTC_FORM_URL = '/forms/EOCTC.pdf';

// Township trustees: IC 36-6-4-20. Due March 1 for the year before.
export const EOCTC_IC = '36-6-4-20';
export const EOCTC_DUE_MONTH = 3; // March
export const EOCTC_DUE_DAY = 1;

// Township trustee terms are four years starting Jan 1, 2023, 2027, ...
const TERM_ANCHOR = 2023;
export function termStartFor(year: number) {
  return year - ((((year - TERM_ANCHOR) % 4) + 4) % 4);
}

// The form is first required for 2027 training (due March 1, 2028).
export const EOCTC_FIRST_YEAR = 2027;

// The next form due: the training year it covers, the date it's due, and
// whether that year is over (time to file) or still going.
export function nextEoctcDeadline(today = new Date()) {
  const y = today.getFullYear();
  const dueThisYear = new Date(y, EOCTC_DUE_MONTH - 1, EOCTC_DUE_DAY, 23, 59, 59);
  let trainingYear = today <= dueThisYear ? y - 1 : y;
  if (trainingYear < EOCTC_FIRST_YEAR) trainingYear = EOCTC_FIRST_YEAR;
  return {
    trainingYear,
    due: new Date(trainingYear + 1, EOCTC_DUE_MONTH - 1, EOCTC_DUE_DAY),
    yearOver: y > trainingYear,
    first: trainingYear === EOCTC_FIRST_YEAR,
  };
}
