// Printable sponsor table tents (v56): one folded tent per sponsor on letter
// paper (portrait), the ITA design. Each half has the sponsor's logo large in
// the middle and a footer with the ITA seal, the event name (navy) and the
// dates (gold). A navy band with a gold dashed line marks the fold; the top
// half is printed upside down so both sides read the right way up once folded.

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export type TentSponsor = { name: string; logo_url: string };

export function sponsorTentsHtml({
  sponsors,
  eventName,
  dates,
  sealUrl,
}: {
  sponsors: TentSponsor[];
  eventName: string;
  dates: string;
  sealUrl: string;
}): string {
  const half = (s: TentSponsor) => `
      <div class="logo"><img src="${esc(s.logo_url)}" alt="${esc(s.name)}"></div>
      <div class="foot">
        <img class="seal" src="${esc(sealUrl)}" alt="ITA">
        <span class="event">${esc(eventName)}</span>
        ${dates ? `<span class="dates">${esc(dates)}</span>` : ''}
      </div>`;
  const pages = sponsors
    .map(
      (s) => `
  <div class="page">
    <div class="half top">${half(s)}</div>
    <div class="band"><div class="dash"></div></div>
    <div class="half bottom">${half(s)}</div>
  </div>`
    )
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(eventName)} – Sponsor table tents</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@600;700;800&display=swap" rel="stylesheet">
<style>
  @page { size: letter portrait; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: 'Plus Jakarta Sans', Arial, Helvetica, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; background: #fff; }
  .page { width: 8.5in; height: 11in; position: relative; overflow: hidden; break-after: page; page-break-after: always; }
  .page:last-child { break-after: auto; page-break-after: auto; }
  .half { position: absolute; left: 0; width: 8.5in; height: 5.25in; }
  .half.top { top: 0; transform: rotate(180deg); }
  .half.bottom { top: 5.75in; }
  .band { position: absolute; left: 0; right: 0; top: 5.25in; height: 0.5in; background: #13274A; }
  .dash { position: absolute; left: 0; right: 0; top: 50%; border-top: 1.5px dashed #C9A029; }
  .logo { position: absolute; left: 1in; right: 1in; top: 0.55in; height: 3.4in; display: flex; align-items: center; justify-content: center; }
  .logo img { max-width: 100%; max-height: 100%; object-fit: contain; display: block; }
  .foot { position: absolute; left: 0.5in; right: 0.5in; top: 4.15in; display: flex; align-items: center; justify-content: center; gap: 0.17in; white-space: nowrap; }
  .seal { width: 0.54in; height: 0.54in; object-fit: contain; }
  .event { color: #13274A; font-weight: 700; font-size: 14.5pt; }
  .dates { color: #7C6204; font-weight: 600; font-size: 14.5pt; margin-left: 0.05in; }
  @media screen { body { background: #e5e7eb; } .page { margin: 0.3in auto; background: #fff; box-shadow: 0 2px 12px rgba(0,0,0,.15); } }
</style></head><body>${pages}
</body></html>`;
}
