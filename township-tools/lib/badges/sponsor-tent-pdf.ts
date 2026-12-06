// Sponsor table tents PDF (v56/v57), built in the browser: one folded tent per
// sponsor on letter paper (portrait), the ITA design. Each half has the
// sponsor's logo large in the middle and a footer with the ITA seal, the event
// name (navy) and the dates (gold). A navy band with a gold dashed line marks
// the fold; the top half is upside down so both sides read the right way up
// once folded. Each page is drawn on a canvas at 200 dpi and placed in a PDF
// (jsPDF), which the Setup tab uploads to Files to print.

export type TentSponsor = { id: string; name: string; logo_url: string };

const DPI = 200;
const px = (inches: number) => Math.round(inches * DPI);
const PT = DPI / 72; // one point in pixels
const NAVY = '#13274A';
const GOLD_LINE = '#C9A029';
const GOLD_TEXT = '#7C6204';
const FONT = '"Plus Jakarta Sans", Arial, Helvetica, sans-serif';

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load the logo ${url.split('/').pop()}`));
    img.src = url;
  });
}

/** Plus Jakarta Sans (500–800) in this page, for drawing on canvases. */
export async function loadFont() {
  if (typeof document === 'undefined') return;
  const id = 'tent-font-plus-jakarta';
  if (!document.getElementById(id)) {
    const link = document.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap';
    document.head.appendChild(link);
    await new Promise((r) => {
      link.onload = r;
      link.onerror = r;
      setTimeout(r, 4000);
    });
  }
  await Promise.all([500, 600, 700, 800].map((w) => document.fonts.load(`${w} 40px ${FONT}`))).catch(() => {});
}

/** One half of the tent, drawn in its own 8.5 × 5.25 in box. */
function drawHalf(ctx: CanvasRenderingContext2D, logo: HTMLImageElement, seal: HTMLImageElement | null, eventName: string, dates: string) {
  // Logo: 1 in in from each side, 0.55 in from the top, 3.4 in tall, fitted.
  const bx = px(1), by = px(0.55), bw = px(6.5), bh = px(3.4);
  const r = Math.min(bw / logo.naturalWidth, bh / logo.naturalHeight);
  const w = logo.naturalWidth * r, h = logo.naturalHeight * r;
  ctx.drawImage(logo, bx + (bw - w) / 2, by + (bh - h) / 2, w, h);

  // Footer row centred at 4.15 in + half the seal: seal, event name, dates.
  const sealSize = px(0.54);
  const gap = px(0.17);
  const maxW = px(7.5);
  let size = 14.5 * PT;
  const measure = () => {
    ctx.font = `700 ${size}px ${FONT}`;
    const ew = ctx.measureText(eventName).width;
    ctx.font = `600 ${size}px ${FONT}`;
    const dw = dates ? ctx.measureText(dates).width : 0;
    return { ew, dw, total: (seal ? sealSize + gap : 0) + ew + (dates ? gap + px(0.05) + dw : 0) };
  };
  let m = measure();
  while (m.total > maxW && size > 8 * PT) {
    size -= 0.5 * PT;
    m = measure();
  }
  const cy = px(4.15) + sealSize / 2;
  let x = (px(8.5) - m.total) / 2;
  if (seal) {
    const sr = Math.min(sealSize / seal.naturalWidth, sealSize / seal.naturalHeight);
    const sw = seal.naturalWidth * sr, sh = seal.naturalHeight * sr;
    ctx.drawImage(seal, x + (sealSize - sw) / 2, cy - sh / 2, sw, sh);
    x += sealSize + gap;
  }
  ctx.textBaseline = 'middle';
  ctx.fillStyle = NAVY;
  ctx.font = `700 ${size}px ${FONT}`;
  ctx.fillText(eventName, x, cy);
  if (dates) {
    x += m.ew + gap + px(0.05);
    ctx.fillStyle = GOLD_TEXT;
    ctx.font = `600 ${size}px ${FONT}`;
    ctx.fillText(dates, x, cy);
  }
}

/** The tents for these sponsors as a PDF, one page each. */
export async function buildSponsorTentsPdf({
  sponsors,
  eventName,
  dates,
  sealUrl,
}: {
  sponsors: TentSponsor[];
  eventName: string;
  dates: string;
  sealUrl: string;
}): Promise<Blob> {
  const [{ jsPDF }] = await Promise.all([import('jspdf'), loadFont()]);
  const seal = await loadImage(sealUrl).catch(() => null);
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'in', format: 'letter', compress: true });
  const canvas = document.createElement('canvas');
  canvas.width = px(8.5);
  canvas.height = px(11);
  const ctx = canvas.getContext('2d')!;
  for (let i = 0; i < sponsors.length; i++) {
    const logo = await loadImage(sponsors[i].logo_url).catch(() => {
      throw new Error(`Could not load ${sponsors[i].name}'s logo`);
    });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // Top half, upside down (turned about its centre).
    ctx.setTransform(-1, 0, 0, -1, px(8.5), px(5.25));
    drawHalf(ctx, logo, seal, eventName, dates);
    // Bottom half, the right way up, below the band.
    ctx.setTransform(1, 0, 0, 1, 0, px(5.75));
    drawHalf(ctx, logo, seal, eventName, dates);
    // Fold band with a gold dashed line through the middle.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = NAVY;
    ctx.fillRect(0, px(5.25), px(8.5), px(0.5));
    ctx.strokeStyle = GOLD_LINE;
    ctx.lineWidth = Math.max(2, px(1.5 / 96));
    ctx.setLineDash([px(0.05), px(0.035)]);
    ctx.beginPath();
    ctx.moveTo(0, px(5.5));
    ctx.lineTo(px(8.5), px(5.5));
    ctx.stroke();
    ctx.setLineDash([]);
    if (i > 0) pdf.addPage('letter', 'portrait');
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 8.5, 11, undefined, 'FAST');
  }
  return pdf.output('blob');
}
