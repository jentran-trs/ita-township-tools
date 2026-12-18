import ExcelJS from 'exceljs';
import { Readable } from 'stream';

export type AttendeeRow = {
  first: string;
  last: string;
  email: string;
  title: string | null;
  registrant_type: string | null;
  // AMO Organization when it isn't a township/county (e.g. a sponsor company).
  organization: string | null;
  // AMO "Balance Due" in dollars; null when the file has no such column or the cell is blank.
  balance_due: number | null;
  township: string | null;
  county: string | null;
  // AMO "Attendee ID": links a person in the attendee list to the Financial Report.
  attendee_id: string | null;
  // Diagnostic
  row_number: number;
  issues: string[];
};

type ColumnIndex = {
  first: number;
  last: number;
  email: number;
  title: number;
  registrant_type: number;
  balance_due: number;
  township: number;
  county: number;
  organization: number;
  activities: number;
  attendee_id: number;
  status: number;
  county_question: number;
};

const HEADER_ALIASES: Record<keyof ColumnIndex, string[]> = {
  first: ['firstname', 'first', 'givenname', 'fname'],
  last: ['lastname', 'last', 'surname', 'familyname', 'lname'],
  email: ['email', 'emailaddress', 'mail', 'e-mail'],
  // AMO exports use "Title". Shown on event badges.
  title: ['title', 'jobtitle', 'position'],
  // AMO "Registrant Type" (Attendee, Sponsor, ...). Badge colour bar.
  registrant_type: ['registranttype', 'attendeetype', 'registrationtype', 'badgetype'],
  // AMO "Balance Due": $0 means paid.
  balance_due: ['balancedue', 'balance', 'amountdue', 'balanceowed'],
  township: ['township', 'twp'],
  county: ['county'],
  // AMO exports combine township + county into one "Organization" column,
  // e.g. "Pleasant Township, Steuben County". Used only when there are no
  // dedicated township/county columns.
  organization: ['organization', 'org'],
  // Raw AMO attendee list: what they registered for gives the registrant type.
  activities: ['activities', 'activity'],
  attendee_id: ['attendeeid'],
  // AMO registration Status (Registered / Cancelled).
  status: ['status'],
  // Not matched by alias: any AMO custom question that mentions "county"
  // (custom fields differ from event to event), found in findColumns.
  county_question: [],
};

function normalizeHeader(h: string): string {
  return h
    .toLowerCase()
    .replace(/[\s_\-\.]+/g, '')
    .trim();
}

function valueToString(v: any): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if ('text' in v && v.text) return String(v.text).trim();
    if ('result' in v && v.result !== undefined) return valueToString(v.result);
    if ('richText' in v && Array.isArray(v.richText)) return v.richText.map((r: any) => r.text).join('').trim();
    if ('hyperlink' in v) return String(v.text || v.hyperlink || '').trim();
    return '';
  }
  return String(v).trim();
}

function findColumns(headerCells: any[]): { index: ColumnIndex & { countyQuestions: number[] }; missing: string[] } {
  const idx: ColumnIndex = {
    first: -1, last: -1, email: -1, title: -1, registrant_type: -1, balance_due: -1, township: -1, county: -1, organization: -1,
    activities: -1, attendee_id: -1, status: -1, county_question: -1,
  };
  // Custom questions about the county ("Which county are you from?", "County",
  // "What county is your township in?", …). Each event's custom fields differ;
  // other custom fields are ignored.
  const countyQuestions: number[] = [];
  for (let c = 0; c < headerCells.length; c++) {
    const norm = normalizeHeader(valueToString(headerCells[c]));
    if (!norm) continue;
    const isCustom = /^event\s*custom\b/i.test(valueToString(headerCells[c]));
    if (norm.includes('county') && (isCustom || norm !== 'county')) {
      countyQuestions.push(c);
      continue;
    }
    // Other custom questions never stand in for the standard columns.
    if (isCustom) continue;
    for (const key of Object.keys(HEADER_ALIASES) as (keyof ColumnIndex)[]) {
      if (idx[key] !== -1) continue;
      if (HEADER_ALIASES[key].includes(norm)) {
        idx[key] = c;
        break;
      }
    }
  }
  const missing: string[] = [];
  if (idx.first === -1) missing.push('First Name');
  if (idx.last === -1) missing.push('Last Name');
  if (idx.email === -1) missing.push('Email');
  idx.county_question = countyQuestions[0] ?? -1;
  return { index: { ...idx, countyQuestions }, missing };
}

function parseRows(rows: any[][]): { headerRow: number; index: ColumnIndex & { countyQuestions: number[] }; rows: any[][] } {
  // Find the first non-empty row that contains First/Last/Email-ish headers.
  for (let r = 0; r < rows.length; r++) {
    if (!rows[r] || !rows[r].length) continue;
    const probe = findColumns(rows[r]);
    if (probe.missing.length === 0) {
      return { headerRow: r, index: probe.index, rows: rows.slice(r + 1) };
    }
  }
  // Fall back to first row even if missing — caller will surface the error.
  const headerCells = rows[0] || [];
  const probe = findColumns(headerCells);
  return { headerRow: 0, index: probe.index, rows: rows.slice(1) };
}

function toCells(value: unknown): any[] {
  // ExcelJS row.values is 1-indexed (first element is undefined). Normalize.
  if (Array.isArray(value)) return value.slice(1);
  return [];
}

/** Which optional columns the file has, and whether it's an AMO Financial Report. */
export type AttendeeFileInfo = {
  hasTitle: boolean;
  hasRegistrantType: boolean;
  // Township/County or Organization column.
  hasPlace: boolean;
  hasBalance: boolean;
  // AMO event Financial Report (Fees / Net Cost / Paid / Balance columns):
  // used only to update balances, never to add people or change details.
  financialReport: boolean;
};

export async function parseAttendeeWorkbook(buffer: Buffer, filename: string): Promise<AttendeeRow[]> {
  return (await parseAttendeeFile(buffer, filename)).rows;
}

export async function parseAttendeeFile(buffer: Buffer, filename: string): Promise<{ rows: AttendeeRow[]; info: AttendeeFileInfo }> {
  const isCsv = /\.csv$/i.test(filename);
  const wb = new ExcelJS.Workbook();
  if (isCsv) {
    const stream = Readable.from([buffer.toString('utf-8')]);
    await wb.csv.read(stream);
  } else {
    // ExcelJS's TS declarations expect Node's Buffer<ArrayBuffer> shape;
    // cast away the variance since the runtime accepts any Buffer.
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  }

  const ws = wb.worksheets.find((s) => s.rowCount > 0) || wb.worksheets[0];
  if (!ws) throw new Error('No worksheet found in file');

  const raw: any[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    raw.push(toCells(row.values));
  });

  const { index, rows, headerRow } = parseRows(raw);
  const headers = new Set((raw[headerRow] || []).map((c) => normalizeHeader(valueToString(c))));
  const info: AttendeeFileInfo = {
    hasTitle: index.title >= 0,
    hasRegistrantType: index.registrant_type >= 0 || index.activities >= 0,
    hasPlace: index.township >= 0 || index.county >= 0 || index.organization >= 0,
    hasBalance: index.balance_due >= 0,
    financialReport: headers.has('paid') && (headers.has('netcost') || headers.has('fees')) && index.balance_due >= 0,
  };
  const missing: string[] = [];
  if (index.first === -1) missing.push('First Name');
  if (index.last === -1) missing.push('Last Name');
  if (index.email === -1) missing.push('Email');
  if (missing.length) {
    throw new Error(`Missing required column(s): ${missing.join(', ')}. Add a header row with at minimum First Name, Last Name, Email.`);
  }

  const out: AttendeeRow[] = [];
  let rowNumber = 1;
  for (const r of rows) {
    rowNumber += 1;
    const first = valueToString(r[index.first]);
    const last = valueToString(r[index.last]);
    const email = valueToString(r[index.email]);
    const title = index.title >= 0 ? valueToString(r[index.title]) : '';
    const rawType = index.registrant_type >= 0 ? valueToString(r[index.registrant_type]) : '';
    // No Registrant Type column (the AMO attendee list as exported): use what they registered for.
    const registrantType = rawType || (index.activities >= 0 ? typeFromActivities(valueToString(r[index.activities])) : '');
    const attendeeId = index.attendee_id >= 0 ? valueToString(r[index.attendee_id]).replace(/\.0+$/, '') : '';
    const amoStatus = index.status >= 0 ? valueToString(r[index.status]) : '';
    const balanceDue = index.balance_due >= 0 ? parseMoney(r[index.balance_due]) : null;
    let township = index.township >= 0 ? valueToString(r[index.township]) : '';
    let county = index.county >= 0 ? valueToString(r[index.county]) : '';

    // No dedicated township/county columns? Derive them from a combined
    // "Organization" column like "Pleasant Township, Steuben County".
    let organization = '';
    if (!township && !county && index.organization >= 0) {
      // AMO's free-text Organization often ends with the office: "Otter Creek Township Trustee",
      // "Veale Township Trustee Office". Drop that so the township is found.
      const org = valueToString(r[index.organization])
        .replace(/\s+(trustee'?s?\s*(office|elect)?|trustee\s*-\s*elect|elect|office)\s*$/i, '')
        .trim();
      // Only "X Township" / "Y County" parts are a place; anything else
      // ("Indiana Township Association", "Township Software Co.") is an organization.
      const isPlace = org.split(',').some((part) => /\b(township|twp\.?|county)\s*$/i.test(part.trim()));
      if (!isPlace) organization = org;
      if (isPlace) {
        const split = splitOrganization(org);
        township = split.township;
        county = split.county;
      }
    }

    // A custom county question ("Which county are you from?") when the Organization didn't say.
    for (const c of index.countyQuestions) {
      if (county) break;
      county = countyFromAnswer(valueToString(r[c]));
    }

    // Skip wholly empty rows
    if (!first && !last && !email) continue;

    const issues: string[] = [];
    if (!first) issues.push('Missing first name');
    if (!last) issues.push('Missing last name');
    if (!email) issues.push('Missing email');
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) issues.push('Invalid email format');
    if (/cancel/i.test(amoStatus)) issues.push('Cancelled in AMO');

    out.push({
      first,
      last,
      email: email.toLowerCase().trim(),
      title: title || null,
      registrant_type: registrantType || null,
      organization: organization || null,
      balance_due: balanceDue,
      // Store the bare township name ("Oregon"); the certificate appends the
      // word "Township" when displaying.
      township: stripTownshipSuffix(township) || null,
      county: stripCountySuffix(county) || null,
      attendee_id: attendeeId || null,
      row_number: rowNumber,
      issues,
    });
  }

  return { rows: out, info };
}

/**
 * Registrant type from AMO's Activities column (everything they signed up for,
 * comma-separated). Speaker wins over sponsor/vendor (a sponsor who also
 * presents is a speaker).
 */
export function typeFromActivities(activities: string): string {
  const a = activities.toLowerCase();
  if (!a) return '';
  if (/speaker|presenter/.test(a)) return 'Speaker';
  if (/resource vendor|exhibitor/.test(a)) return 'Resource Vendor';
  if (/event support|volunteer/.test(a)) return 'Event Support';
  if (/ita staff/.test(a)) return 'ITA Staff';
  if (/sponsor|booth/.test(a)) return 'Sponsor';
  return 'Attendee';
}

/**
 * Put the AMO Financial Report's balances on the attendee list's rows: by
 * Attendee ID, else by email + first + last. Returns how many matched.
 */
export function mergeBalances(people: AttendeeRow[], report: AttendeeRow[]): { matched: number; unmatched: AttendeeRow[] } {
  const byId = new Map<string, number | null>();
  const byKey = new Map<string, number | null>();
  for (const f of report) {
    if (f.attendee_id) byId.set(f.attendee_id, f.balance_due);
    byKey.set(recipientKey(f.email, f.first, f.last), f.balance_due);
  }
  let matched = 0;
  const unmatched: AttendeeRow[] = [];
  for (const p of people) {
    const key = recipientKey(p.email, p.first, p.last);
    const hit = p.attendee_id && byId.has(p.attendee_id) ? byId.get(p.attendee_id)! : byKey.has(key) ? byKey.get(key)! : undefined;
    if (hit === undefined) {
      unmatched.push(p);
      continue;
    }
    p.balance_due = hit;
    matched += 1;
  }
  return { matched, unmatched };
}

// Indiana's 92 counties, to read the "Which county are you from?" answers.
const INDIANA_COUNTY_NAMES = ['Adams', 'Allen', 'Bartholomew', 'Benton', 'Blackford', 'Boone', 'Brown', 'Carroll', 'Cass', 'Clark', 'Clay', 'Clinton', 'Crawford', 'Daviess', 'Dearborn', 'Decatur', 'DeKalb', 'Delaware', 'Dubois', 'Elkhart', 'Fayette', 'Floyd', 'Fountain', 'Franklin', 'Fulton', 'Gibson', 'Grant', 'Greene', 'Hamilton', 'Hancock', 'Harrison', 'Hendricks', 'Henry', 'Howard', 'Huntington', 'Jackson', 'Jasper', 'Jay', 'Jefferson', 'Jennings', 'Johnson', 'Knox', 'Kosciusko', 'LaGrange', 'Lake', 'LaPorte', 'Lawrence', 'Madison', 'Marion', 'Marshall', 'Martin', 'Miami', 'Monroe', 'Montgomery', 'Morgan', 'Newton', 'Noble', 'Ohio', 'Orange', 'Owen', 'Parke', 'Perry', 'Pike', 'Porter', 'Posey', 'Pulaski', 'Putnam', 'Randolph', 'Ripley', 'Rush', 'Scott', 'Shelby', 'Spencer', 'St. Joseph', 'Starke', 'Steuben', 'Sullivan', 'Switzerland', 'Tippecanoe', 'Tipton', 'Union', 'Vanderburgh', 'Vermillion', 'Vigo', 'Wabash', 'Warren', 'Warrick', 'Washington', 'Wayne', 'Wells', 'White', 'Whitley'];

const letters = (v: string) => v.toLowerCase().replace(/[^a-z]/g, '');

/** An Indiana county from a typed answer: "Hamilton", "Hamilton Co.", "St Joseph",
 *  "Wayne Township, Starke County". Anything else gives ''. */
export function countyFromAnswer(answer: string): string {
  const a = letters(answer.replace(/\bindiana\b|\bin\s*$/gi, ''));
  if (!a) return '';
  let best = '';
  for (const name of INDIANA_COUNTY_NAMES) {
    const n = letters(name);
    const hit = a === n || a === n + 'county' || a === n + 'co' || a === n + 'cnty' || a.includes(n + 'county');
    if (hit && n.length > letters(best).length) best = name;
  }
  return best;
}

function stripCountySuffix(v: string): string {
  // "Hancock County" → "Hancock"; pass through if no trailing County
  return v.replace(/\s+county\s*$/i, '').trim();
}

function stripTownshipSuffix(v: string): string {
  // "Oregon Township" → "Oregon"; pass through if no trailing Township
  return v.replace(/\s+township\s*$/i, '').trim();
}

// Split a combined "Township, County" organization string into its parts.
// "Pleasant Township, Steuben County" → { township: 'Pleasant Township',
// county: 'Steuben County' }. County suffix is stripped later by the caller.
function splitOrganization(org: string): { township: string; county: string } {
  const parts = org
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  let township = '';
  let county = '';
  for (const part of parts) {
    if (!county && /\bcounty\s*$/i.test(part)) county = part;
    else if (!township) township = part;
  }
  return { township, county };
}

/**
 * Identify duplicates *within* the upload. A row is a duplicate only when
 * email + first + last all match (case-insensitive) — two people who share an
 * email but have different names produce two separate certificates.
 *
 * Returns the second+ occurrences only; the first occurrence is kept.
 */
export function findInFileDuplicates(rows: AttendeeRow[]): Set<number> {
  const seen = new Map<string, number>();
  const dupes = new Set<number>();
  rows.forEach((row, i) => {
    if (!row.email) return;
    const key = recipientKey(row.email, row.first, row.last);
    if (seen.has(key)) dupes.add(i);
    else seen.set(key, i);
  });
  return dupes;
}

/**
 * Composite identity key for an attendee row: lowercased email + lowercased
 * first + lowercased last. Used by import and reissue logic so that a shared
 * email with different names doesn't collide.
 */
export function recipientKey(email: string, first: string, last: string): string {
  return `${(email || '').toLowerCase().trim()}|${(first || '').toLowerCase().trim()}|${(last || '').toLowerCase().trim()}`;
}

/** "$1,234.50", "1234.5", "(25.00)", 0 → number; blank or unreadable → null. */
function parseMoney(v: any): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v * 100) / 100;
  const raw = valueToString(v);
  if (!raw) return null;
  const negative = /^\(.*\)$/.test(raw) || raw.startsWith('-');
  const n = parseFloat(raw.replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(n)) return null;
  return Math.round((negative ? -n : n) * 100) / 100;
}
