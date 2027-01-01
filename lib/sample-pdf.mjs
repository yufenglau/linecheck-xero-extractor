import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '..', 'public', 'sample-invoice.pdf');

function pdfEscape(str) {
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function buildInvoiceContentStream() {
  const ops = [];

  const rectFill = (x, y, w, h, r, g, b) => {
    ops.push(`${r} ${g} ${b} rg ${x} ${y} ${w} ${h} re f`);
  };

  const line = (x1, y1, x2, y2, w = 0.7, r = 0.8, g = 0.84, b = 0.88) => {
    ops.push(`${w} w ${r} ${g} ${b} RG ${x1} ${y1} m ${x2} ${y2} l S`);
  };

  const text = (x, y, str, { font = 'F1', size = 10, r = 0.06, g = 0.09, b = 0.16 } = {}) => {
    ops.push(`BT /${font} ${size} Tf ${r} ${g} ${b} rg 1 0 0 1 ${x} ${y} Tm (${pdfEscape(str)}) Tj ET`);
  };

  const textRight = (rightX, y, str, opts = {}) => {
    const size = opts.size ?? 10;
    const avgCharW = opts.font === 'F3' ? size * 0.6 : size * 0.52;
    const x = rightX - String(str).length * avgCharW;
    text(x, y, str, opts);
  };

  // Header band
  rectFill(0, 742, 595, 100, 0.06, 0.09, 0.16);
  text(40, 804, 'APEX PRECISION COMPONENTS PTE LTD', { font: 'F2', size: 16, r: 1, g: 1, b: 1 });
  text(40, 785, '18 Tuas South Street 5, #03-04, Singapore 637794', { font: 'F1', size: 9, r: 0.79, g: 0.84, b: 0.88 });
  text(40, 771, 'Email: billing@apexprecision.sg   |   GST Reg No: 2019-48210-K', { font: 'F1', size: 9, r: 0.79, g: 0.84, b: 0.88 });

  textRight(555, 802, 'TAX INVOICE', { font: 'F2', size: 18, r: 0.2, g: 0.83, b: 0.6 });
  textRight(555, 781, 'INV-2026-08412', { font: 'F3', size: 11, r: 1, g: 1, b: 1 });

  // Bill To & Invoice Metadata cards
  rectFill(40, 636, 260, 86, 0.97, 0.98, 0.99);
  line(40, 636, 300, 636, 0.7);
  line(40, 722, 300, 722, 0.7);
  text(52, 704, 'BILL TO', { font: 'F2', size: 8, r: 0.39, g: 0.45, b: 0.55 });
  text(52, 687, 'Kestrel Automation Engineering Pte Ltd', { font: 'F2', size: 10.5 });
  text(52, 672, '42 Pioneer Road North, #02-11', { font: 'F1', size: 9, r: 0.28, g: 0.33, b: 0.41 });
  text(52, 659, 'Singapore 628478', { font: 'F1', size: 9, r: 0.28, g: 0.33, b: 0.41 });
  text(52, 646, 'Attn: Accounts Payable', { font: 'F1', size: 9, r: 0.28, g: 0.33, b: 0.41 });

  rectFill(318, 636, 237, 86, 0.97, 0.98, 0.99);
  line(318, 636, 555, 636, 0.7);
  line(318, 722, 555, 722, 0.7);
  const metaRows = [
    ['Invoice Date:', '18/12/2026'],
    ['Due Date:', '17/01/2027'],
    ['Reference / PO:', 'PO-2026-1194'],
    ['Currency:', 'SGD (Tax Exclusive)'],
    ['Payment Terms:', 'Net 30 Days']
  ];
  metaRows.forEach(([k, v], i) => {
    const yy = 704 - i * 14.5;
    text(330, yy, k, { font: 'F2', size: 8.5, r: 0.39, g: 0.45, b: 0.55 });
    textRight(543, yy, v, { font: 'F3', size: 8.5, r: 0.06, g: 0.09, b: 0.16 });
  });

  // Table header
  const tableTop = 602;
  rectFill(40, tableTop - 24, 515, 24, 0.12, 0.16, 0.23);
  text(48, tableTop - 16, 'CODE', { font: 'F2', size: 8.2, r: 1, g: 1, b: 1 });
  text(122, tableTop - 16, 'DESCRIPTION', { font: 'F2', size: 8.2, r: 1, g: 1, b: 1 });
  textRight(388, tableTop - 16, 'QTY', { font: 'F2', size: 8.2, r: 1, g: 1, b: 1 });
  textRight(465, tableTop - 16, 'UNIT (SGD)', { font: 'F2', size: 8.2, r: 1, g: 1, b: 1 });
  textRight(547, tableTop - 16, 'AMOUNT (SGD)', { font: 'F2', size: 8.2, r: 1, g: 1, b: 1 });

  // True source invoice lines (Line 3 true UnitAmount = 15.50!)
  const rows = [
    ['SS304-M8-50', 'M8x50 Stainless Steel Hex Bolts (Box of 100)', '5', '24.00', '120.00'],
    ['LNB-20-600', 'Linear Guide Rail 20mm x 600mm + Carriage Block', '4', '185.00', '740.00'],
    ['PN-VALVE-52', '5/2-Way Pneumatic Solenoid Valve 24VDC', '10', '15.50', '155.00'],
    ['PROX-M12-PNP', 'M12 Inductive Proximity Sensor PNP NO', '12', '32.50', '390.00'],
    ['DIN-PSU-24V', '24VDC 10A DIN Rail Power Supply (Mean Well)', '6', '95.00', '570.00'],
    ['FRT-LOCAL', 'Tuas Industrial Express Delivery & Handling', '1', '70.00', '70.00']
  ];

  let y = tableTop - 24;
  rows.forEach(([code, desc, qty, unit, amt], i) => {
    const rowH = 34;
    y -= rowH;
    if (i % 2 === 1) rectFill(40, y, 515, rowH, 0.98, 0.985, 0.992);
    line(40, y, 555, y, 0.5, 0.88, 0.91, 0.94);

    text(48, y + 13, code, { font: 'F3', size: 7.8, r: 0.2, g: 0.25, b: 0.33 });
    text(122, y + 13, desc, { font: 'F1', size: 8.8, r: 0.06, g: 0.09, b: 0.16 });
    textRight(388, y + 13, qty, { font: 'F3', size: 8.8 });
    textRight(465, y + 13, unit, { font: 'F3', size: 8.8 });
    textRight(547, y + 13, amt, { font: 'F3', size: 8.8 });
  });

  // Totals box
  const totalsTop = y - 24;
  rectFill(345, totalsTop - 78, 210, 78, 0.97, 0.98, 0.99);
  line(345, totalsTop, 555, totalsTop, 0.8, 0.78, 0.82, 0.88);
  line(345, totalsTop - 78, 555, totalsTop - 78, 0.8, 0.78, 0.82, 0.88);

  text(358, totalsTop - 20, 'Subtotal (Excl. GST)', { font: 'F1', size: 9, r: 0.28, g: 0.33, b: 0.41 });
  textRight(545, totalsTop - 20, '2,045.00', { font: 'F3', size: 9.5 });

  text(358, totalsTop - 39, 'GST (9%)', { font: 'F1', size: 9, r: 0.28, g: 0.33, b: 0.41 });
  textRight(545, totalsTop - 39, '184.05', { font: 'F3', size: 9.5 });

  line(355, totalsTop - 49, 545, totalsTop - 49, 0.9, 0.06, 0.09, 0.16);
  text(358, totalsTop - 66, 'TOTAL DUE (SGD)', { font: 'F2', size: 10, r: 0.06, g: 0.09, b: 0.16 });
  textRight(545, totalsTop - 66, '2,229.05', { font: 'F3', size: 11, r: 0.06, g: 0.09, b: 0.16 });

  // Bank notes
  text(40, totalsTop - 20, 'REMITTANCE DETAILS', { font: 'F2', size: 8.2, r: 0.39, g: 0.45, b: 0.55 });
  text(40, totalsTop - 35, 'Bank: DBS Bank Ltd (Singapore)', { font: 'F1', size: 8.5, r: 0.28, g: 0.33, b: 0.41 });
  text(40, totalsTop - 49, 'Account: 072-948102-3  |  PayNow UEN: 201948210K', { font: 'F1', size: 8.5, r: 0.28, g: 0.33, b: 0.41 });
  text(40, totalsTop - 63, 'Quote Invoice No. INV-2026-08412 on payment advice.', { font: 'F1', size: 8.5, r: 0.28, g: 0.33, b: 0.41 });

  // Footer
  line(40, 62, 555, 62, 0.6, 0.85, 0.88, 0.92);
  text(40, 46, 'DEMO SAMPLE INVOICE — Generated locally for LineCheck (Xero Multi-Line Bill Extractor Prototype).', {
    font: 'F1', size: 7.8, r: 0.39, g: 0.45, b: 0.55
  });
  text(40, 34, 'True source values: Line 3 PN-VALVE-52 = 10 x 15.50 = 155.00 SGD. Subtotal 2,045.00 + 9% GST 184.05 = 2,229.05 SGD.', {
    font: 'F1', size: 7.8, r: 0.39, g: 0.45, b: 0.55
  });

  return ops.join('\n') + '\n';
}

export function generateSamplePdf(targetPath = OUT_PATH) {
  const contentStream = buildInvoiceContentStream();
  const streamLen = Buffer.byteLength(contentStream, 'utf8');

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> >> /Contents 7 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    '6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>\nendobj\n',
    `7 0 obj\n<< /Length ${streamLen} >>\nstream\n${contentStream}endstream\nendobj\n`
  ];

  const chunks = ['%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'];
  let offset = Buffer.byteLength(chunks[0], 'binary');
  const offsets = [0];

  for (const obj of objects) {
    offsets.push(offset);
    chunks.push(obj);
    offset += Buffer.byteLength(obj, 'utf8');
  }

  const xrefOffset = offset;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(xref, trailer);

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const buf = Buffer.concat(chunks.map((c, idx) => Buffer.from(c, idx === 0 ? 'binary' : 'utf8')));
  fs.writeFileSync(targetPath, buf);
  return targetPath;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const written = generateSamplePdf();
  console.log(`Generated sample PDF: ${written}`);
}
