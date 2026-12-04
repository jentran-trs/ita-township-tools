// Fills in the SBOA's fillable EOCTC form in the browser and downloads it.
// The form stays fillable, so people can still change it, date and sign it
// before they upload it.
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

// The filled-in form, followed by one landscape page per certificate image
// (JPEG data URLs from captureCertificate) as proof of the hours. The form
// fields stay fillable.
export async function downloadFilledEoctc(
  f: EoctcFields,
  fileName: string,
  certificateJpegs: string[] = [],
  signaturePng: string | null = null
) {
  const { PDFDocument } = await import('pdf-lib');
  const bytes = await fetch(EOCTC_FORM_URL).then((r) => {
    if (!r.ok) throw new Error('Could not load the form');
    return r.arrayBuffer();
  });
  const pdf = await PDFDocument.load(bytes);
  const form = pdf.getForm();
  for (const field of EOCTC_FIELDS) {
    try {
      form.getTextField(field.pdf).setText(eoctcValue(f, field.key));
    } catch {}
  }
  if (signaturePng) {
    const png = await pdf.embedPng(signaturePng);
    pdf.getPage(0).drawImage(png, fitSignature(png.width, png.height));
  }
  for (const dataUrl of certificateJpegs) {
    const jpg = await pdf.embedJpg(dataUrl);
    const page = pdf.addPage([792, 612]); // 11 × 8.5 in, landscape
    page.drawImage(jpg, { x: 0, y: 0, width: 792, height: 612 });
  }
  const out = await pdf.save();
  const url = URL.createObjectURL(new Blob([out as BlobPart], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
