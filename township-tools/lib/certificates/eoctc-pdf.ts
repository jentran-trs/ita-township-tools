// Fills in the SBOA's fillable EOCTC form in the browser and downloads it,
// with a training log and the certificates behind the hours. The hour boxes
// are made read-only (they come from the certificates); the rest of the form
// stays fillable.
import { EOCTC_FORM_URL } from './sboa';

export type EoctcFields = {
  name: string;
  title: string;
  subdivision: string;
  ic: string;
  hours: [string, string, string, string];
  date: string;
};

export type EoctcKey = keyof Omit<EoctcFields, 'hours'> | 'h0' | 'h1' | 'h2' | 'h3';

// PDF field name and box [x1, y1, x2, y2] (points, origin bottom-left) on
// the 612×792 page, for both filling and the on-screen preview.
export const EOCTC_PAGE = { w: 612, h: 792 };
export const EOCTC_FIELDS: { key: EoctcKey; pdf: string; rect: [number, number, number, number] }[] = [
  { key: 'name', pdf: 'I', rect: [61.2, 618.12, 272.88, 637.32] },
  { key: 'title', pdf: 'the duly elected', rect: [356.76, 618.12, 523.08, 637.32] },
  { key: 'subdivision', pdf: 'for', rect: [68.4, 575.64, 285.36, 594.84] },
  { key: 'ic', pdf: 'described in IC', rect: [129, 530.4, 260.28, 549.6] },
  { key: 'h0', pdf: 'First year of term', rect: [254.88, 442.44, 390.96, 461.64] },
  { key: 'h1', pdf: 'Second year of term', rect: [254.88, 422.52, 390.96, 441.72] },
  { key: 'h2', pdf: 'Third year of term', rect: [254.88, 402.6, 390.96, 421.8] },
  { key: 'h3', pdf: 'Fourth year of term', rect: [254.88, 382.68, 390.96, 401.88] },
  { key: 'date', pdf: 'Date', rect: [102.12, 319.2, 243.24, 338.4] },
];

// Where a signature image goes: on the signature line, allowed to rise a
// little above it.
export const EOCTC_SIGNATURE_BOX: [number, number, number, number] = [306, 321, 546, 362];

// Fit an image of w×h inside the signature box, sitting on the line, centred.
export function fitSignature(w: number, h: number) {
  const [x1, y1, x2, y2] = EOCTC_SIGNATURE_BOX;
  const s = Math.min((x2 - x1) / w, (y2 - y1) / h);
  const width = w * s;
  const height = h * s;
  return { x: x1 + (x2 - x1 - width) / 2, y: y1, width, height };
}

export function eoctcValue(f: EoctcFields, key: EoctcKey) {
  return key[0] === 'h' && key.length === 2 ? f.hours[Number(key[1])] : (f as any)[key] || '';
}

// One line of the training log.
export type TrainingLogEntry = {
  termIndex: number; // 0–3: which year of the term the hours count in
  date: string; // YYYY-MM-DD
  name: string;
  provider: string;
  hours: number;
  credentialId?: string; // ITA certificates only
  attached: boolean; // its certificate is in this PDF
  preTerm: boolean; // before the term began, counted in the first year
};

export type TrainingLog = {
  termYears: number[];
  entries: TrainingLogEntry[];
  verifyBase: string; // e.g. https://…/certificates/verify
};

// A certificate from another provider, added by the person: a PDF or an image.
export type OtherCertificateFile = { kind: 'pdf' | 'jpg' | 'png'; bytes: ArrayBuffer };

const ORDINAL = ['First', 'Second', 'Third', 'Fourth'];

function fmtHours(h: number) {
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
}

// The standard PDF fonts only cover Windows-1252; swap or drop anything else.
function safe(text: string) {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\x20-\x7E\xA0-\xFF–—•…]/g, '');
}

function shortDate(iso: string) {
  const d = new Date(iso + 'T12:00:00');
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export async function buildEoctcPdf(opts: {
  fields: EoctcFields;
  signaturePng?: string | null;
  log?: TrainingLog | null;
  certificateJpegs?: string[];
  otherFiles?: OtherCertificateFile[];
}) {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const f = opts.fields;
  const bytes = await fetch(EOCTC_FORM_URL).then((r) => {
    if (!r.ok) throw new Error('Could not load the form');
    return r.arrayBuffer();
  });
  const pdf = await PDFDocument.load(bytes);
  const form = pdf.getForm();
  for (const field of EOCTC_FIELDS) {
    try {
      const tf = form.getTextField(field.pdf);
      tf.setText(eoctcValue(f, field.key));
      // Hours come from the certificates, so they can't be typed over.
      if (field.key[0] === 'h' && field.key.length === 2) tf.enableReadOnly();
    } catch {}
  }
  if (opts.signaturePng) {
    const png = await pdf.embedPng(opts.signaturePng);
    pdf.getPage(0).drawImage(png, fitSignature(png.width, png.height));
  }

  // Training log: every training behind the hours, by year of the term.
  if (opts.log && opts.log.entries.length) {
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const ink = rgb(0.1, 0.1, 0.1);
    const muted = rgb(0.4, 0.4, 0.4);
    const rule = rgb(0.8, 0.8, 0.8);
    const W = 612;
    const H = 792;
    const M = 48;
    // Columns: date, training (and provider), hours, proof.
    const col = { date: M, name: M + 78, hours: 400, proof: 440 };
    const nameWidth = col.hours - col.name - 12;
    let page = pdf.addPage([W, H]);
    let y = H - M;
    const text = (s: string, x: number, size: number, f2 = font, color = ink) =>
      page.drawText(safe(s), { x, y, size, font: f2, color });
    const fit = (s: string, size: number, width: number, f2 = font) => {
      let out = safe(s);
      if (f2.widthOfTextAtSize(out, size) <= width) return out;
      while (out.length > 1 && f2.widthOfTextAtSize(out + '…', size) > width) out = out.slice(0, -1);
      return out + '…';
    };
    const header = (cont: boolean) => {
      text(cont ? 'Training log (continued)' : 'Training log', M, 16, bold);
      y -= 18;
      text(
        [f.name, f.title, f.subdivision].filter(Boolean).join(' · ') +
          ` · Term ${opts.log!.termYears[0]}–${opts.log!.termYears[3]}`,
        M,
        10,
        font,
        muted
      );
      y -= 24;
    };
    const newPageIfNeeded = (need: number) => {
      if (y - need < M + 40) {
        page = pdf.addPage([W, H]);
        y = H - M;
        header(true);
      }
    };
    header(false);
    text('Attached to the Elected Official Certification of Training Courses (EOCTC) form.', M, 10);
    y -= 14;
    text('"ITA verified" certificates can be checked with their credential ID at:', M, 10);
    y -= 14;
    text(opts.log.verifyBase, M, 10, bold);
    y -= 26;

    opts.log.termYears.forEach((year, i) => {
      const rows = opts.log!.entries
        .filter((e) => e.termIndex === i)
        .sort((a, b) => a.date.localeCompare(b.date));
      if (!rows.length) return;
      const total = rows.reduce((t, e) => t + e.hours, 0);
      newPageIfNeeded(60);
      text(`${ORDINAL[i]} year of term · ${year}`, M, 12, bold);
      const totalText = `${fmtHours(total)} hours`;
      text(totalText, W - M - bold.widthOfTextAtSize(totalText, 12), 12, bold);
      y -= 8;
      page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: rule });
      y -= 14;
      text('Date', col.date, 8, bold, muted);
      text('Training', col.name, 8, bold, muted);
      text('Hours', col.hours, 8, bold, muted);
      text('Proof', col.proof, 8, bold, muted);
      y -= 14;
      for (const e of rows) {
        newPageIfNeeded(30);
        text(shortDate(e.date), col.date, 9);
        page.drawText(fit(e.name + (e.preTerm ? ' (before term)' : ''), 9, nameWidth, bold), {
          x: col.name,
          y,
          size: 9,
          font: bold,
          color: ink,
        });
        text(fmtHours(e.hours), col.hours, 9);
        const proof = e.credentialId ? `ITA verified · ${e.credentialId}` : 'Self-reported';
        page.drawText(fit(proof, 8, W - M - col.proof, font), { x: col.proof, y, size: 8, font, color: ink });
        y -= 11;
        page.drawText(fit(e.provider || '', 8, nameWidth), { x: col.name, y, size: 8, font, color: muted });
        page.drawText(e.attached ? 'Certificate attached' : 'No certificate attached', {
          x: col.proof,
          y,
          size: 8,
          font,
          color: muted,
        });
        y -= 14;
      }
      y -= 10;
    });
  }

  for (const dataUrl of opts.certificateJpegs || []) {
    const jpg = await pdf.embedJpg(dataUrl);
    const page = pdf.addPage([792, 612]); // 11 × 8.5 in, landscape
    page.drawImage(jpg, { x: 0, y: 0, width: 792, height: 612 });
  }

  // Certificates from other providers: PDF pages as they are, images fitted
  // on a letter page (portrait or landscape to suit).
  for (const file of opts.otherFiles || []) {
    if (file.kind === 'pdf') {
      const src = await PDFDocument.load(file.bytes, { ignoreEncryption: true });
      const pages = await pdf.copyPages(src, src.getPageIndices());
      pages.forEach((p) => pdf.addPage(p));
    } else {
      const img = file.kind === 'png' ? await pdf.embedPng(file.bytes) : await pdf.embedJpg(file.bytes);
      const landscape = img.width > img.height;
      const [pw, ph] = landscape ? [792, 612] : [612, 792];
      const page = pdf.addPage([pw, ph]);
      const m = 24;
      const s = Math.min((pw - 2 * m) / img.width, (ph - 2 * m) / img.height);
      const w = img.width * s;
      const h = img.height * s;
      page.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
    }
  }

  return pdf.save();
}

export function downloadPdf(bytes: Uint8Array, fileName: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
