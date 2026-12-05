// Printable walk-in sign-up sign: a folded table tent on letter paper
// (landscape). The top half is printed upside down, so after folding along the
// dashed line both sides read the right way up.

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function signupSignHtml({ qr, eventName, logoUrl }: { qr: string; eventName: string; logoUrl: string }): string {
  const half = `
      <div class="row">
        <div class="text">
          <div class="brand">
            <img class="logo" src="${esc(logoUrl)}" alt="ITA">
            <span class="pill">${esc(eventName)}</span>
          </div>
          <h1>Not registered?</h1>
          <p class="lead">Scan with your phone camera to sign up.</p>
          <p class="sub">Then come to the Registration Table<br>to pay and pick up your badge.</p>
        </div>
        <div class="qr"><img src="${qr}" alt="Sign-up QR code"></div>
      </div>
      <div class="bar"></div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Walk-in sign-up</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap" rel="stylesheet">
<style>
  @page { size: letter landscape; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: 'Plus Jakarta Sans', Arial, Helvetica, sans-serif; color: #1B2E5B; -webkit-print-color-adjust: exact; print-color-adjust: exact; background: #fff; }
  .page { width: 11in; height: 8.5in; position: relative; overflow: hidden; }
  .half { position: absolute; left: 0; width: 11in; height: 4.25in; padding: 0.3in 0.55in 0; }
  .half.top { top: 0; transform: rotate(180deg); }
  .half.bottom { top: 4.25in; }
  .fold { position: absolute; left: 0; right: 0; top: 4.25in; border-top: 1.5px dashed #9aa8bd; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 0.4in; height: 3.15in; }
  .brand { display: flex; align-items: center; gap: 0.18in; margin-bottom: 0.1in; }
  .logo { width: 0.9in; height: 0.9in; }
  .pill { background: #E3A646; color: #1B2E5B; font-weight: 800; font-size: 21pt; letter-spacing: 0.04em; text-transform: uppercase; padding: 0.08in 0.26in; border-radius: 999px; }
  h1 { font-size: 46pt; font-weight: 800; line-height: 1.05; margin: 0 0 0.1in; letter-spacing: -0.01em; }
  .lead { font-size: 21pt; font-weight: 700; margin: 0 0 0.1in; line-height: 1.2; }
  .sub { font-size: 18pt; font-weight: 600; color: #4a5568; margin: 0; line-height: 1.3; }
  .qr { flex: 0 0 auto; width: 2.35in; height: 2.35in; padding: 0.14in; border: 1.5px solid #d5dbe4; border-radius: 0.14in; background: #fff; }
  .qr img { width: 100%; height: 100%; image-rendering: pixelated; display: block; }
  .bar { position: absolute; left: 0.55in; right: 0.55in; bottom: 0.4in; height: 0.2in; border-top: 0.06in solid #E3A646; background: #1B2E5B; border-radius: 0.04in; }
  @media screen { body { background: #e5e7eb; } .page { margin: 0.3in auto; background: #fff; box-shadow: 0 2px 12px rgba(0,0,0,.15); } }
</style></head><body>
  <div class="page">
    <div class="half top">${half}</div>
    <div class="fold"></div>
    <div class="half bottom">${half}</div>
  </div>
</body></html>`;
}
