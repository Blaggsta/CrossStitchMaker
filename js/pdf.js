// Minimal PDF writer: one JPEG image per page, scaled to fit the page.
// Pages are drawn on canvas first, so any symbol the screen can show prints the same.

export const A4 = { w: 595.28, h: 841.89 }; // points

const enc = new TextEncoder();

/**
 * @param {{jpeg:Uint8Array, width:number, height:number}[]} images pixel sizes
 * @param {{pageW?:number, pageH?:number, margin?:number, title?:string}} [opts]
 * @returns {Uint8Array} PDF file bytes
 */
export function buildPdf(images, opts = {}) {
  const { pageW = A4.w, pageH = A4.h, margin = 28, title = "Cross stitch chart" } = opts;
  const chunks = [];
  let offset = 0;
  const offsets = [];
  const push = (data) => {
    const bytes = typeof data === "string" ? enc.encode(data) : data;
    chunks.push(bytes);
    offset += bytes.length;
  };
  const startObj = (num) => { offsets[num] = offset; push(`${num} 0 obj\n`); };

  // Object numbers: 1 catalog, 2 pages, 3 info, then 3 per page (page, content, image).
  const pageObj = (i) => 4 + i * 3;
  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

  startObj(1);
  push("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  startObj(2);
  const kids = images.map((_, i) => `${pageObj(i)} 0 R`).join(" ");
  push(`<< /Type /Pages /Kids [${kids}] /Count ${images.length} >>\nendobj\n`);

  startObj(3);
  push(`<< /Title (${pdfString(title)}) /Producer (Cross Stitch Maker) >>\nendobj\n`);

  images.forEach((img, i) => {
    const p = pageObj(i), c = p + 1, x = p + 2;
    const availW = pageW - 2 * margin, availH = pageH - 2 * margin;
    const scale = Math.min(availW / img.width, availH / img.height);
    const w = img.width * scale, h = img.height * scale;
    const left = (pageW - w) / 2;
    const bottom = pageH - margin - h; // top-aligned

    startObj(p);
    push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(pageW)} ${num(pageH)}] ` +
      `/Resources << /XObject << /Im${i} ${x} 0 R >> >> /Contents ${c} 0 R >>\nendobj\n`
    );

    const content = `q ${num(w)} 0 0 ${num(h)} ${num(left)} ${num(bottom)} cm /Im${i} Do Q\n`;
    startObj(c);
    push(`<< /Length ${enc.encode(content).length} >>\nstream\n${content}endstream\nendobj\n`);

    startObj(x);
    push(
      `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.jpeg.length} >>\nstream\n`
    );
    push(img.jpeg);
    push("\nendstream\nendobj\n");
  });

  const count = 4 + images.length * 3;
  const xrefAt = offset;
  let xref = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let n = 1; n < count; n++) xref += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  push(xref);
  push(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);

  const out = new Uint8Array(offset);
  let o = 0;
  for (const ch of chunks) { out.set(ch, o); o += ch.length; }
  return out;
}

function num(v) {
  return Number(v.toFixed(2)).toString();
}

function pdfString(s) {
  // Keep to printable ASCII; escape PDF string delimiters.
  return s.replace(/[^\x20-\x7E]/g, "").replace(/([\\()])/g, "\\$1");
}
