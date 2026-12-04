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

// The next form due: the training year it covers and the date it's due.
export function nextEoctcDeadline(today = new Date()) {
  const y = today.getFullYear();
  const dueThisYear = new Date(y, EOCTC_DUE_MONTH - 1, EOCTC_DUE_DAY, 23, 59, 59);
  return today <= dueThisYear
    ? { trainingYear: y - 1, due: dueThisYear }
    : { trainingYear: y, due: new Date(y + 1, EOCTC_DUE_MONTH - 1, EOCTC_DUE_DAY) };
}
