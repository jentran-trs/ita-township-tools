// Fills in the SBOA's fillable EOCTC form in the browser and downloads it.
// The form stays fillable, so people can add training from other providers,
// date and sign it before they upload it.
import { EOCTC_FORM_URL } from './sboa';

export type EoctcFields = {
  name: string;
  title: string;
  subdivision: string;
  ic: string;
  hours: [string, string, string, string];
  fileName: string;
};

export async function downloadFilledEoctc(f: EoctcFields) {
  const { PDFDocument } = await import('pdf-lib');
  const bytes = await fetch(EOCTC_FORM_URL).then((r) => {
    if (!r.ok) throw new Error('Could not load the form');
    return r.arrayBuffer();
  });
  const pdf = await PDFDocument.load(bytes);
  const form = pdf.getForm();
  const set = (field: string, value: string) => {
    try {
      form.getTextField(field).setText(value);
    } catch {}
  };
  set('I', f.name);
  set('the duly elected', f.title);
  set('for', f.subdivision);
  set('described in IC', f.ic);
  set('First year of term', f.hours[0]);
  set('Second year of term', f.hours[1]);
  set('Third year of term', f.hours[2]);
  set('Fourth year of term', f.hours[3]);
  const out = await pdf.save();
  const url = URL.createObjectURL(new Blob([out as BlobPart], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = f.fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
