// Walk-in sign-up sign (v57 PDF in Files to print): a folded table tent on
// letter paper (landscape). The top half is upside down, so after folding along
// the dashed line both sides read the right way up. One half is laid out in
// HTML off-screen, captured with html2canvas, and drawn twice on a 200 dpi page
// canvas (once turned over), then saved as a one-page PDF.

import { loadFont } from '@/lib/badges/sponsor-tent-pdf';

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const CSS = `
  .ss-half { position: relative; width: 11in; height: 4.25in; padding: 0.3in 0.55in 0; box-sizing: border-box; background: #fff;
    font-family: 'Plus Jakarta Sans', Arial, Helvetica, sans-serif; color: #1B2E5B; }
  .ss-half * { box-sizing: border-box; }
  .ss-row { display: flex; align-items: center; justify-content: space-between; gap: 0.4in; height: 3.15in; }
  .ss-brand { display: flex; align-items: center; gap: 0.18in; margin: 0 0 0.1in; }
  .ss-logo { width: 0.9in; height: 0.9in; display: block; }
  .ss-pill { background: #E3A646; color: #1B2E5B; font-weight: 800; font-size: 21pt; letter-spacing: 0.04em; text-transform: uppercase; padding: 0.08in 0.26in; border-radius: 999px; line-height: 1.3; }
  .ss-h1 { font-size: 46pt; font-weight: 800; line-height: 1.05; margin: 0 0 0.1in; letter-spacing: -0.01em; }
  .ss-lead { font-size: 21pt; font-weight: 700; margin: 0 0 0.1in; line-height: 1.2; }
  .ss-sub { font-size: 18pt; font-weight: 600; color: #4a5568; margin: 0; line-height: 1.3; }
  .ss-qr { flex: 0 0 auto; width: 2.35in; height: 2.35in; padding: 0.14in; border: 1.5px solid #d5dbe4; border-radius: 0.14in; background: #fff; }
  .ss-qr img { width: 100%; height: 100%; image-rendering: pixelated; display: block; }
  .ss-bar { position: absolute; left: 0.55in; right: 0.55in; bottom: 0.4in; height: 0.2in; border-top: 0.06in solid #E3A646; background: #1B2E5B; border-radius: 0.04in; }
`;

function halfHtml({ qr, eventName, logoUrl }: { qr: string; eventName: string; logoUrl: string }) {
  return `
    <div class="ss-row">
      <div>
        <div class="ss-brand">
          <img class="ss-logo" src="${esc(logoUrl)}" alt="ITA">
          <span class="ss-pill">${esc(eventName)}</span>
        </div>
        <div class="ss-h1">Not registered?</div>
        <p class="ss-lead">Scan with your phone camera to sign up.</p>
        <p class="ss-sub">Then come to the Registration Table<br>to pay and pick up your badge.</p>
      </div>
      <div class="ss-qr"><img src="${qr}" alt="Sign-up QR code"></div>
    </div>
    <div class="ss-bar"></div>`;
}

const DPI = 200;
const px = (inches: number) => Math.round(inches * DPI);

/** The sign as a one-page landscape letter PDF. `qr` is a data URL. */
export async function buildSignupSignPdf(opts: { qr: string; eventName: string; logoUrl: string }): Promise<Blob> {
  const [{ jsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas'), loadFont()]);
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-20000px;top:0;pointer-events:none;';
  host.innerHTML = `<style>${CSS}</style><div class="ss-half">${halfHtml(opts)}</div>`;
  document.body.appendChild(host);
  try {
    const half = host.querySelector('.ss-half') as HTMLElement;
    await Promise.all(
      Array.from(half.querySelectorAll('img')).map((img) =>
        img.complete ? null : new Promise((r) => ((img.onload = r), (img.onerror = r)))
      )
    );
    const shot = await html2canvas(half, { scale: DPI / 96, backgroundColor: '#ffffff', useCORS: true, logging: false });

    const canvas = document.createElement('canvas');
    canvas.width = px(11);
    canvas.height = px(8.5);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // Top half upside down, bottom half the right way up.
    ctx.setTransform(-1, 0, 0, -1, px(11), px(4.25));
    ctx.drawImage(shot, 0, 0, px(11), px(4.25));
    ctx.setTransform(1, 0, 0, 1, 0, px(4.25));
    ctx.drawImage(shot, 0, 0, px(11), px(4.25));
    // Dashed fold line.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.strokeStyle = '#9aa8bd';
    ctx.lineWidth = Math.max(2, px(1.5 / 96));
    ctx.setLineDash([px(0.05), px(0.035)]);
    ctx.beginPath();
    ctx.moveTo(0, px(4.25));
    ctx.lineTo(px(11), px(4.25));
    ctx.stroke();

    const pdf = new jsPDF({ orientation: 'landscape', unit: 'in', format: 'letter', compress: true });
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 11, 8.5, undefined, 'FAST');
    return pdf.output('blob');
  } finally {
    host.remove();
  }
}
