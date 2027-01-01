import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { round2 } from './xero.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SAMPLES_DIR = path.resolve(__dirname, '..', 'public', 'samples');

function pdfEscape(str) {
  return String(str)
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function makeCanvas() {
  const ops = [];
  const rectFill = (x, y, w, h, r, g, b) => {
    ops.push(`${r} ${g} ${b} rg ${x} ${y} ${w} ${h} re f`);
  };
  const line = (x1, y1, x2, y2, w = 0.7, r = 0.8, g = 0.84, b = 0.88) => {
    ops.push(`${w} w ${r} ${g} ${b} RG ${x1} ${y1} m ${x2} ${y2} l S`);
  };
  const text = (x, y, str, { font = 'F1', size = 9, r = 0.06, g = 0.09, b = 0.16 } = {}) => {
    ops.push(`BT /${font} ${size} Tf ${r} ${g} ${b} rg 1 0 0 1 ${x} ${y} Tm (${pdfEscape(str)}) Tj ET`);
  };
  const textRight = (rightX, y, str, opts = {}) => {
    const size = opts.size ?? 9;
    const avgCharW = opts.font === 'F3' ? size * 0.6 : size * 0.51;
    text(rightX - String(str).length * avgCharW, y, str, opts);
  };
  const wrapText = (str, maxChars) => {
    const words = String(str).split(/\s+/);
    const out = [];
    let cur = '';
    for (const w of words) {
      if ((cur ? cur + ' ' + w : w).length <= maxChars) {
        cur = cur ? cur + ' ' + w : w;
      } else {
        if (cur) out.push(cur);
        cur = w;
      }
    }
    if (cur) out.push(cur);
    return out;
  };
  return { ops, rectFill, line, text, textRight, wrapText, toStream: () => ops.join('\n') + '\n' };
}

export function buildMultiPagePdf(pageStreams) {
  const n = pageStreams.length;
  // Object layout:
  // 1: Catalog
  // 2: Pages
  // 3..5: Fonts F1 (Helvetica), F2 (Helvetica-Bold), F3 (Courier-Bold)
  // For page i (0..n-1): Page obj = 6 + i*2, Content obj = 7 + i*2
  const objects = [];
  const pageRefs = [];
  for (let i = 0; i < n; i++) {
    pageRefs.push(`${6 + i * 2} 0 R`);
  }

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${pageRefs.join(' ')}] /Count ${n} >>\nendobj\n`);
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n');
  objects.push('5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>\nendobj\n');

  for (let i = 0; i < n; i++) {
    const pageObjId = 6 + i * 2;
    const contentObjId = 7 + i * 2;
    const stream = pageStreams[i];
    const len = Buffer.byteLength(stream, 'utf8');
    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${len} >>\nstream\n${stream}endstream\nendobj\n`
    );
  }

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

  return Buffer.concat(chunks.map((c, idx) => Buffer.from(c, idx === 0 ? 'binary' : 'utf8')));
}

function fmt(n) {
  return Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function drawStandardHeader(c, { title, vendor, address, taxId, docNo, date, dueDate, po, currency, accent = [0.2, 0.83, 0.6], pageNum, pageCount }) {
  c.rectFill(0, 748, 595, 94, 0.06, 0.09, 0.16);
  c.text(36, 808, vendor.toUpperCase(), { font: 'F2', size: 13.5, r: 1, g: 1, b: 1 });
  c.text(36, 790, address, { font: 'F1', size: 8.2, r: 0.78, g: 0.83, b: 0.88 });
  c.text(36, 776, taxId, { font: 'F1', size: 8.2, r: 0.78, g: 0.83, b: 0.88 });
  c.textRight(559, 808, title, { font: 'F2', size: 15, r: accent[0], g: accent[1], b: accent[2] });
  c.textRight(559, 788, docNo, { font: 'F3', size: 10, r: 1, g: 1, b: 1 });
  c.textRight(559, 772, `Page ${pageNum} of ${pageCount}`, { font: 'F1', size: 8, r: 0.78, g: 0.83, b: 0.88 });

  c.rectFill(36, 666, 250, 68, 0.97, 0.98, 0.99);
  c.line(36, 666, 286, 666, 0.6);
  c.line(36, 734, 286, 734, 0.6);
  c.text(46, 718, 'BILL TO', { font: 'F2', size: 7.5, r: 0.39, g: 0.45, b: 0.55 });
  c.text(46, 703, 'Kestrel Automation Engineering Pte Ltd', { font: 'F2', size: 9.2 });
  c.text(46, 689, '42 Pioneer Road North, #02-11', { font: 'F1', size: 8.2, r: 0.28, g: 0.33, b: 0.41 });
  c.text(46, 677, 'Singapore 628478 | Attn: Accounts Payable', { font: 'F1', size: 8.2, r: 0.28, g: 0.33, b: 0.41 });

  c.rectFill(302, 666, 257, 68, 0.97, 0.98, 0.99);
  c.line(302, 666, 559, 666, 0.6);
  c.line(302, 734, 559, 734, 0.6);
  const meta = [
    ['Invoice / Doc Date:', date],
    ['Due Date:', dueDate],
    ['PO / Reference:', po],
    ['Currency:', currency]
  ];
  meta.forEach(([k, v], idx) => {
    const yy = 718 - idx * 14;
    c.text(314, yy, k, { font: 'F2', size: 8, r: 0.39, g: 0.45, b: 0.55 });
    c.textRight(547, yy, v, { font: 'F3', size: 8 });
  });
}

// ---------- CASE 1: 3-Page, 22-Line Multi-Page Industrial Invoice ----------
const CASE1_LINES = [
  // Page 1 (8 lines -> 4820.00)
  { code: 'BRG-6205-2RS', desc: 'Deep Groove Ball Bearing 6205-2RS', qty: 20, unit: 12.50, disc: 0, total: 250.00, page: 1 },
  { code: 'BLT-M10-40', desc: 'Hex Bolt M10x40 SS316 (Pack of 50)', qty: 15, unit: 28.00, disc: 0, total: 420.00, page: 1 },
  { code: 'VLV-BALL-1IN', desc: '1" SS316 Full-Port Ball Valve', qty: 8, unit: 95.00, disc: 0, total: 760.00, page: 1 },
  { code: 'CBL-4C-15', desc: 'Shielded Control Cable 4C x 1.5mm2 (100m)', qty: 6, unit: 145.00, disc: 0, total: 870.00, page: 1 },
  { code: 'RLY-24V-4PDT', desc: 'Plug-In Relay 24VDC 4PDT + Socket', qty: 30, unit: 14.00, disc: 0, total: 420.00, page: 1 },
  { code: 'FRL-G14-AUTO', desc: 'Pneumatic Air FRL Unit G1/4 Auto Drain', qty: 5, unit: 110.00, disc: 0, total: 550.00, page: 1 },
  { code: 'TUB-PU-8MM', desc: 'Polyurethane Tubing 8x5.5mm Blue (200m)', qty: 4, unit: 125.00, disc: 0, total: 500.00, page: 1 },
  { code: 'GKT-FF-DN50', desc: 'Spiral Wound Gasket DN50 PN40', qty: 35, unit: 30.00, disc: 0, total: 1050.00, page: 1 },
  // Page 2 (8 lines -> 4795.50, running 9615.50)
  { code: 'SRV-400W', desc: 'AC Servo Motor Cable Set 5m', qty: 6, unit: 165.00, disc: 0, total: 990.00, page: 2 },
  { code: 'ENC-OPT-1024', desc: 'Incremental Optical Encoder 1024 PPR', qty: 3, unit: 240.00, disc: 0, total: 720.00, page: 2 },
  { code: 'THM-K-300', desc: 'Type-K Thermocouple Probe 300mm', qty: 12, unit: 38.50, disc: 0, total: 462.00, page: 2 },
  { code: 'FLG-DN80-SS', desc: 'Weld Neck Flange DN80 PN16 SS316', qty: 10, unit: 68.00, disc: 0, total: 680.00, page: 2 },
  { code: 'DIN-RAIL-1M', desc: 'Slotted Aluminum DIN Rail 35mm x 1m', qty: 25, unit: 8.50, disc: 0, total: 212.50, page: 2 },
  { code: 'TB-4MM-GY', desc: 'Feed-Through Terminal Block 4mm2 Grey', qty: 120, unit: 1.80, disc: 0, total: 216.00, page: 2 },
  { code: 'CB-MCB-16A', desc: 'Miniature Circuit Breaker 2P 16A Curve C', qty: 18, unit: 27.50, disc: 0, total: 495.00, page: 2 },
  { code: 'PS-24V-20A', desc: 'Industrial Switching PSU 24VDC 20A', qty: 4, unit: 255.00, disc: 0, total: 1020.00, page: 2 },
  // Page 3 (6 lines -> 2865.00, running 12480.50)
  { code: 'LUB-ISO68', desc: 'Hydraulic Oil ISO VG 68 (20L Pail)', qty: 5, unit: 138.00, disc: 0, total: 690.00, page: 3 },
  { code: 'FIL-HYD-10U', desc: 'Return-Line Hydraulic Filter 10um', qty: 8, unit: 64.50, disc: 0, total: 516.00, page: 3 },
  { code: 'SEAL-VIT-32', desc: 'Viton Oil Seal 32x52x10mm', qty: 24, unit: 11.50, disc: 0, total: 276.00, page: 3 },
  { code: 'GSK-NBR-SHEET', desc: 'Nitrile Rubber Sheet 3mm (1m x 2m)', qty: 3, unit: 85.00, disc: 0, total: 255.00, page: 3 },
  { code: 'CLB-CERT-SG', desc: 'Factory Calibration & Material Test Cert', qty: 2, unit: 420.00, disc: 0, total: 840.00, page: 3 },
  { code: 'DEL-TUAS-HVY', desc: 'Heavy Pallet Freight Delivery (Tuas Site)', qty: 1, unit: 287.50, disc: 0, total: 287.50, page: 3 }
];

function buildCase1Pdf() {
  const p1Sum = round2(CASE1_LINES.filter((l) => l.page === 1).reduce((s, l) => s + l.total, 0));
  const p2Sum = round2(p1Sum + CASE1_LINES.filter((l) => l.page === 2).reduce((s, l) => s + l.total, 0));
  const totalSub = round2(CASE1_LINES.reduce((s, l) => s + l.total, 0));
  const tax = round2(totalSub * 0.09);
  const grand = round2(totalSub + tax);
  assert.equal(p1Sum, 4820.00);
  assert.equal(p2Sum, 9615.50);
  assert.equal(totalSub, 12480.00);
  assert.equal(tax, 1123.20);
  assert.equal(grand, 13603.20);

  const drawRows = (c, rows, startY, rowH = 44) => {
    let y = startY;
    rows.forEach((r, idx) => {
      y -= rowH;
      if (idx % 2 === 1) c.rectFill(36, y, 523, rowH, 0.98, 0.985, 0.992);
      c.line(36, y, 559, y, 0.5, 0.88, 0.91, 0.94);
      c.text(44, y + rowH / 2 - 3, r.code, { font: 'F3', size: 7.4, r: 0.2, g: 0.25, b: 0.33 });
      c.text(122, y + rowH / 2 - 3, r.desc, { font: 'F1', size: 8.3 });
      c.textRight(392, y + rowH / 2 - 3, String(r.qty), { font: 'F3', size: 8.3 });
      c.textRight(468, y + rowH / 2 - 3, fmt(r.unit), { font: 'F3', size: 8.3 });
      c.textRight(551, y + rowH / 2 - 3, fmt(r.total), { font: 'F3', size: 8.3 });
    });
    return y;
  };

  // Page 1 (with header)
  const c1 = makeCanvas();
  drawStandardHeader(c1, {
    title: 'TAX INVOICE',
    vendor: 'Pacific Industrial Supply Pte Ltd',
    address: '25 Gul Crescent, Singapore 629532  |  sales@pacificind.sg',
    taxId: 'UEN / GST Reg: 2014-88321-C',
    docNo: 'INV-PIS-2026-4419',
    date: '14/12/2026',
    dueDate: '13/01/2027',
    po: 'PO-2026-2088',
    currency: 'SGD (Tax Exclusive)',
    pageNum: 1,
    pageCount: 3
  });
  c1.rectFill(36, 622, 523, 22, 0.12, 0.16, 0.23);
  c1.text(44, 629, 'CODE', { font: 'F2', size: 7.8, r: 1, g: 1, b: 1 });
  c1.text(122, 629, 'DESCRIPTION', { font: 'F2', size: 7.8, r: 1, g: 1, b: 1 });
  c1.textRight(392, 629, 'QTY', { font: 'F2', size: 7.8, r: 1, g: 1, b: 1 });
  c1.textRight(468, 629, 'UNIT (SGD)', { font: 'F2', size: 7.8, r: 1, g: 1, b: 1 });
  c1.textRight(551, 629, 'AMOUNT (SGD)', { font: 'F2', size: 7.8, r: 1, g: 1, b: 1 });
  let y1 = drawRows(c1, CASE1_LINES.filter((l) => l.page === 1), 622, 48);
  c1.rectFill(36, y1 - 30, 523, 26, 0.94, 0.96, 0.98);
  c1.text(44, y1 - 21, 'Subtotal Carried Forward (Continued on Page 2)', { font: 'F2', size: 8.5, r: 0.28, g: 0.33, b: 0.41 });
  c1.textRight(551, y1 - 21, fmt(p1Sum), { font: 'F3', size: 9, r: 0.2, g: 0.25, b: 0.33 });
  c1.text(36, 36, 'Pacific Industrial Supply Pte Ltd  —  INV-PIS-2026-4419  —  Page 1 of 3', { font: 'F1', size: 7.5, r: 0.45, g: 0.5, b: 0.58 });

  // Page 2 (INTENTIONALLY NO REPEATED COLUMN HEADER!)
  const c2 = makeCanvas();
  c2.rectFill(0, 796, 595, 46, 0.06, 0.09, 0.16);
  c2.text(36, 815, 'PACIFIC INDUSTRIAL SUPPLY PTE LTD  |  INV-PIS-2026-4419 (CONT.)', { font: 'F2', size: 10, r: 1, g: 1, b: 1 });
  c2.textRight(559, 815, 'Page 2 of 3', { font: 'F1', size: 8.5, r: 0.78, g: 0.83, b: 0.88 });
  c2.rectFill(36, 748, 523, 26, 0.94, 0.96, 0.98);
  c2.text(44, 757, 'Balance Brought Forward from Page 1', { font: 'F2', size: 8.5, r: 0.28, g: 0.33, b: 0.41 });
  c2.textRight(551, 757, fmt(p1Sum), { font: 'F3', size: 9, r: 0.2, g: 0.25, b: 0.33 });
  let y2 = drawRows(c2, CASE1_LINES.filter((l) => l.page === 2), 744, 58);
  c2.rectFill(36, y2 - 30, 523, 26, 0.94, 0.96, 0.98);
  c2.text(44, y2 - 21, 'Subtotal Carried Forward (Continued on Page 3)', { font: 'F2', size: 8.5, r: 0.28, g: 0.33, b: 0.41 });
  c2.textRight(551, y2 - 21, fmt(p2Sum), { font: 'F3', size: 9, r: 0.2, g: 0.25, b: 0.33 });
  c2.text(36, 36, 'Pacific Industrial Supply Pte Ltd  —  INV-PIS-2026-4419  —  Page 2 of 3', { font: 'F1', size: 7.5, r: 0.45, g: 0.5, b: 0.58 });

  // Page 3
  const c3 = makeCanvas();
  c3.rectFill(0, 796, 595, 46, 0.06, 0.09, 0.16);
  c3.text(36, 815, 'PACIFIC INDUSTRIAL SUPPLY PTE LTD  |  INV-PIS-2026-4419 (CONT.)', { font: 'F2', size: 10, r: 1, g: 1, b: 1 });
  c3.textRight(559, 815, 'Page 3 of 3', { font: 'F1', size: 8.5, r: 0.78, g: 0.83, b: 0.88 });
  c3.rectFill(36, 748, 523, 26, 0.94, 0.96, 0.98);
  c3.text(44, 757, 'Balance Brought Forward from Page 2', { font: 'F2', size: 8.5, r: 0.28, g: 0.33, b: 0.41 });
  c3.textRight(551, 757, fmt(p2Sum), { font: 'F3', size: 9, r: 0.2, g: 0.25, b: 0.33 });
  let y3 = drawRows(c3, CASE1_LINES.filter((l) => l.page === 3), 744, 52);

  const ty = y3 - 26;
  c3.rectFill(336, ty - 78, 223, 78, 0.97, 0.98, 0.99);
  c3.line(336, ty, 559, ty, 0.8, 0.75, 0.8, 0.86);
  c3.line(336, ty - 78, 559, ty - 78, 0.8, 0.75, 0.8, 0.86);
  c3.text(348, ty - 20, 'Final Subtotal (Excl. GST)', { font: 'F1', size: 8.8 });
  c3.textRight(549, ty - 20, fmt(totalSub), { font: 'F3', size: 9.2 });
  c3.text(348, ty - 39, 'GST (9%)', { font: 'F1', size: 8.8 });
  c3.textRight(549, ty - 39, fmt(tax), { font: 'F3', size: 9.2 });
  c3.line(346, ty - 49, 549, ty - 49, 0.9, 0.06, 0.09, 0.16);
  c3.text(348, ty - 66, 'TOTAL DUE (SGD)', { font: 'F2', size: 9.8 });
  c3.textRight(549, ty - 66, fmt(grand), { font: 'F3', size: 10.5 });

  c3.text(36, ty - 24, 'REMITTANCE: OCBC Bank Singapore | Acc: 681-409211-001', { font: 'F2', size: 8, r: 0.3, g: 0.35, b: 0.43 });
  c3.text(36, ty - 40, 'Note: Carry-forward rows on pages 1-3 are subtotals, NOT billable items.', { font: 'F1', size: 7.8, r: 0.45, g: 0.5, b: 0.58 });
  c3.text(36, 36, 'Pacific Industrial Supply Pte Ltd  —  INV-PIS-2026-4419  —  Page 3 of 3', { font: 'F1', size: 7.5, r: 0.45, g: 0.5, b: 0.58 });

  return buildMultiPagePdf([c1.toStream(), c2.toStream(), c3.toStream()]);
}

// ---------- CASE 2: Mixed Tax (9% + 0% Exempt) + % Line Discounts + Global Rebate ----------
const CASE2_ITEMS = [
  { code: 'PLC-CPU-1214', desc: 'Compact PLC Controller 14DI/10DO', qty: 2, unit: 680.00, disc: 0, taxLabel: '9%', exempt: false, total: 1360.00 },
  { code: 'HMI-TP700', desc: '7-Inch Industrial Touch Panel HMI', qty: 3, unit: 520.00, disc: 5, taxLabel: '9%', exempt: false, total: 1482.00 },
  { code: 'VFD-2K2-3P', desc: 'AC Variable Frequency Drive 2.2kW 400V', qty: 4, unit: 400.00, disc: 12.5, taxLabel: '9%', exempt: false, total: 1400.00 },
  { code: 'ENC-CAB-800', desc: 'IP66 Stainless Control Enclosure 800x600', qty: 2, unit: 490.00, disc: 0, taxLabel: '9%', exempt: false, total: 980.00 },
  { code: 'SW-IND-8P', desc: 'Managed Industrial Ethernet Switch 8-Port', qty: 2, unit: 345.00, disc: 0, taxLabel: '9%', exempt: false, total: 690.00 },
  { code: 'CBL-M12-10M', desc: 'M12 A-Coded Sensor Cable 10m', qty: 15, unit: 22.00, disc: 0, taxLabel: '9%', exempt: false, total: 330.00 },
  { code: 'INST-COMM-DAY', desc: 'On-Site Commissioning & FAT Support', qty: 2, unit: 650.00, disc: 0, taxLabel: '9%', exempt: false, total: 1300.00 },
  { code: 'FRT-INTL-AIR', desc: 'Intl Air Freight (Frankfurt -> SIN) [ZR]', qty: 1, unit: 1140.00, disc: 0, taxLabel: '0% Exempt', exempt: true, total: 1140.00 },
  { code: 'CUST-DUTY-DISB', desc: 'Customs Duty & Port Disbursement [OS]', qty: 1, unit: 318.50, disc: 0, taxLabel: '0% Exempt', exempt: true, total: 318.50 },
  { code: 'INS-CARGO-ZR', desc: 'Marine Cargo Transit Insurance [ZR]', qty: 1, unit: 95.00, disc: 0, taxLabel: '0% Exempt', exempt: true, total: 95.00 }
];
const CASE2_REBATE = -285.00;

function buildCase2Pdf() {
  const taxableRaw = round2(CASE2_ITEMS.filter((i) => !i.exempt).reduce((s, i) => s + i.total, 0));
  const exemptSum = round2(CASE2_ITEMS.filter((i) => i.exempt).reduce((s, i) => s + i.total, 0));
  const taxableNet = round2(taxableRaw + CASE2_REBATE);
  const totalSub = round2(taxableNet + exemptSum);
  const gst = round2(taxableNet * 0.09);
  const grand = round2(totalSub + gst);
  assert.equal(taxableNet, 7257.00);
  assert.equal(exemptSum, 1553.50);
  assert.equal(totalSub, 8810.50);
  assert.equal(gst, 653.13);
  assert.equal(grand, 9463.63);

  const c = makeCanvas();
  drawStandardHeader(c, {
    title: 'TAX INVOICE',
    vendor: 'Meridian Automation & Logistics Pte Ltd',
    address: '9 Changi North Way, #04-02, Singapore 498772',
    taxId: 'UEN / GST Reg: 2016-55904-H',
    docNo: 'MAL-88201',
    date: '21/12/2026',
    dueDate: '20/01/2027',
    po: 'PO-2026-2104',
    currency: 'SGD (Tax Exclusive)',
    pageNum: 1,
    pageCount: 1
  });
  c.rectFill(36, 622, 523, 22, 0.12, 0.16, 0.23);
  c.text(42, 629, 'CODE', { font: 'F2', size: 7.4, r: 1, g: 1, b: 1 });
  c.text(112, 629, 'DESCRIPTION', { font: 'F2', size: 7.4, r: 1, g: 1, b: 1 });
  c.textRight(326, 629, 'QTY', { font: 'F2', size: 7.4, r: 1, g: 1, b: 1 });
  c.textRight(386, 629, 'UNIT', { font: 'F2', size: 7.4, r: 1, g: 1, b: 1 });
  c.textRight(432, 629, 'DISC%', { font: 'F2', size: 7.4, r: 1, g: 1, b: 1 });
  c.textRight(490, 629, 'GST', { font: 'F2', size: 7.4, r: 1, g: 1, b: 1 });
  c.textRight(553, 629, 'NET (SGD)', { font: 'F2', size: 7.4, r: 1, g: 1, b: 1 });

  let y = 622;
  CASE2_ITEMS.forEach((r, idx) => {
    const rowH = 34;
    y -= rowH;
    if (idx % 2 === 1) c.rectFill(36, y, 523, rowH, 0.98, 0.985, 0.992);
    c.line(36, y, 559, y, 0.5, 0.88, 0.91, 0.94);
    c.text(42, y + 13, r.code, { font: 'F3', size: 6.9, r: 0.2, g: 0.25, b: 0.33 });
    c.text(112, y + 13, r.desc, { font: 'F1', size: 7.7 });
    c.textRight(326, y + 13, String(r.qty), { font: 'F3', size: 7.7 });
    c.textRight(386, y + 13, fmt(r.unit), { font: 'F3', size: 7.7 });
    c.textRight(432, y + 13, r.disc ? `${r.disc}%` : '-', { font: 'F3', size: 7.7 });
    c.textRight(490, y + 13, r.taxLabel, { font: 'F2', size: 6.9, r: r.exempt ? 0.55 : 0.05, g: r.exempt ? 0.32 : 0.45, b: r.exempt ? 0.08 : 0.32 });
    c.textRight(553, y + 13, fmt(r.total), { font: 'F3', size: 7.7 });
  });

  // Tax breakdown & global rebate block
  const ty = y - 18;
  c.rectFill(36, ty - 96, 260, 96, 0.97, 0.98, 0.99);
  c.line(36, ty, 296, ty, 0.6);
  c.line(36, ty - 96, 296, ty - 96, 0.6);
  c.text(46, ty - 18, 'TAX BREAKDOWN SUMMARY', { font: 'F2', size: 7.6, r: 0.39, g: 0.45, b: 0.55 });
  c.text(46, ty - 35, `Standard-Rated Supplies (before rebate):`, { font: 'F1', size: 7.8 });
  c.textRight(286, ty - 35, fmt(taxableRaw), { font: 'F3', size: 7.8 });
  c.text(46, ty - 50, `Less: Q4 Volume Rebate (9% GST adj.):`, { font: 'F2', size: 7.8, r: 0.72, g: 0.11, b: 0.11 });
  c.textRight(286, ty - 50, fmt(CASE2_REBATE), { font: 'F3', size: 7.8, r: 0.72, g: 0.11, b: 0.11 });
  c.text(46, ty - 65, `Net Taxable Amount (9% GST):`, { font: 'F1', size: 7.8 });
  c.textRight(286, ty - 65, fmt(taxableNet), { font: 'F3', size: 7.8 });
  c.text(46, ty - 80, `Zero-Rated / Exempt Supplies (0%):`, { font: 'F1', size: 7.8 });
  c.textRight(286, ty - 80, fmt(exemptSum), { font: 'F3', size: 7.8 });

  c.rectFill(316, ty - 96, 243, 96, 0.97, 0.98, 0.99);
  c.line(316, ty, 559, ty, 0.8);
  c.line(316, ty - 96, 559, ty - 96, 0.8);
  c.text(328, ty - 20, 'Gross Items Subtotal', { font: 'F1', size: 8.4 });
  c.textRight(549, ty - 20, fmt(round2(taxableRaw + exemptSum)), { font: 'F3', size: 8.5 });
  c.text(328, ty - 37, 'Less: Q4 Volume Rebate (Global)', { font: 'F2', size: 8.2, r: 0.72, g: 0.11, b: 0.11 });
  c.textRight(549, ty - 37, fmt(CASE2_REBATE), { font: 'F3', size: 8.5, r: 0.72, g: 0.11, b: 0.11 });
  c.text(328, ty - 54, 'Net Subtotal (Excl. GST)', { font: 'F2', size: 8.4 });
  c.textRight(549, ty - 54, fmt(totalSub), { font: 'F3', size: 8.5 });
  c.text(328, ty - 70, 'GST (9% on 7,257.00 only)', { font: 'F1', size: 8.2 });
  c.textRight(549, ty - 70, fmt(gst), { font: 'F3', size: 8.5 });
  c.line(326, ty - 77, 549, ty - 77, 0.9, 0.06, 0.09, 0.16);
  c.text(328, ty - 89, 'TOTAL DUE (SGD)', { font: 'F2', size: 9.2 });
  c.textRight(549, ty - 89, fmt(grand), { font: 'F3', size: 9.6 });

  return buildMultiPagePdf([c.toStream()]);
}

// ---------- CASE 3: Supplier Credit Note (Returns + Positive Restocking Fee) ----------
const CASE3_LINES = [
  { code: 'ACT-LIN-300', desc: 'Linear Actuator 300mm Stroke (Returned Unopened)', qty: 2, unit: -410.00, total: -820.00 },
  { code: 'DRV-STEP-5A', desc: 'Digital Stepper Drive 5.0A 24-48VDC (Defective RMA)', qty: 3, unit: -128.00, total: -384.00 },
  { code: 'GEAR-PL-10', desc: 'Planetary Gearbox Ratio 10:1 NEMA23 (Wrong Spec)', qty: 1, unit: -295.00, total: -295.00 },
  { code: 'BRK-MNT-23', desc: 'Motor Mounting Bracket Kit NEMA23 (Returned)', qty: 4, unit: -28.50, total: -114.00 },
  { code: 'FEE-RSTK', desc: 'Restocking & Inspection Fee (Non-Refundable Charge)', qty: 1, unit: 45.00, total: 45.00 }
];

function buildCase3Pdf() {
  const sub = round2(CASE3_LINES.reduce((s, l) => s + l.total, 0));
  const gst = round2(sub * 0.09);
  const grand = round2(sub + gst);
  assert.equal(sub, -1568.00);
  assert.equal(gst, -141.12);
  assert.equal(grand, -1709.12);

  const c = makeCanvas();
  drawStandardHeader(c, {
    title: 'CREDIT NOTE',
    vendor: 'Vanguard Motion Controls Pte Ltd',
    address: '12 Boon Lay Way, #01-88, Singapore 609966',
    taxId: 'UEN / GST Reg: 2018-77129-D  |  Orig Inv: INV-VM-2026-3910',
    docNo: 'CN-2026-0094',
    date: '28/12/2026',
    dueDate: '28/12/2026',
    po: 'RMA-2026-041',
    currency: 'SGD (Credit to Account)',
    accent: [0.98, 0.45, 0.45],
    pageNum: 1,
    pageCount: 1
  });
  c.rectFill(36, 616, 523, 28, 0.99, 0.94, 0.94);
  c.text(46, 626, 'THIS IS A CREDIT NOTE (REFUND/OFFSET AGAINST ACCOUNT BALANCE) — NOT A BILL PAYABLE', { font: 'F2', size: 8, r: 0.72, g: 0.11, b: 0.11 });

  c.rectFill(36, 584, 523, 22, 0.12, 0.16, 0.23);
  c.text(44, 591, 'CODE', { font: 'F2', size: 7.8, r: 1, g: 1, b: 1 });
  c.text(122, 591, 'DESCRIPTION', { font: 'F2', size: 7.8, r: 1, g: 1, b: 1 });
  c.textRight(392, 591, 'QTY', { font: 'F2', size: 7.8, r: 1, g: 1, b: 1 });
  c.textRight(468, 591, 'UNIT (SGD)', { font: 'F2', size: 7.8, r: 1, g: 1, b: 1 });
  c.textRight(551, 591, 'AMOUNT (SGD)', { font: 'F2', size: 7.8, r: 1, g: 1, b: 1 });

  let y = 584;
  CASE3_LINES.forEach((r, idx) => {
    const rowH = 44;
    y -= rowH;
    if (idx % 2 === 1) c.rectFill(36, y, 523, rowH, 0.98, 0.985, 0.992);
    c.line(36, y, 559, y, 0.5, 0.88, 0.91, 0.94);
    const isNeg = r.total < 0;
    c.text(44, y + 18, r.code, { font: 'F3', size: 7.4, r: 0.2, g: 0.25, b: 0.33 });
    c.text(122, y + 18, r.desc, { font: 'F1', size: 8.1 });
    c.textRight(392, y + 18, String(r.qty), { font: 'F3', size: 8.3 });
    c.textRight(468, y + 18, fmt(r.unit), { font: 'F3', size: 8.3, r: isNeg ? 0.72 : 0.06, g: isNeg ? 0.11 : 0.09, b: isNeg ? 0.11 : 0.16 });
    c.textRight(551, y + 18, fmt(r.total), { font: 'F3', size: 8.3, r: isNeg ? 0.72 : 0.06, g: isNeg ? 0.11 : 0.09, b: isNeg ? 0.11 : 0.16 });
  });

  const ty = y - 28;
  c.rectFill(328, ty - 78, 231, 78, 0.99, 0.96, 0.96);
  c.line(328, ty, 559, ty, 0.8, 0.95, 0.7, 0.7);
  c.line(328, ty - 78, 559, ty - 78, 0.8, 0.95, 0.7, 0.7);
  c.text(340, ty - 20, 'Net Credit Subtotal', { font: 'F1', size: 8.8 });
  c.textRight(549, ty - 20, fmt(sub), { font: 'F3', size: 9.2, r: 0.72, g: 0.11, b: 0.11 });
  c.text(340, ty - 39, 'GST Adjustment (9%)', { font: 'F1', size: 8.8 });
  c.textRight(549, ty - 39, fmt(gst), { font: 'F3', size: 9.2, r: 0.72, g: 0.11, b: 0.11 });
  c.line(338, ty - 49, 549, ty - 49, 0.9, 0.72, 0.11, 0.11);
  c.text(340, ty - 66, 'TOTAL CREDIT (SGD)', { font: 'F2', size: 9.6, r: 0.72, g: 0.11, b: 0.11 });
  c.textRight(549, ty - 66, fmt(grand), { font: 'F3', size: 10.2, r: 0.72, g: 0.11, b: 0.11 });

  return buildMultiPagePdf([c.toStream()]);
}

// ---------- CASE 4: Tax-Inclusive Hardware Invoice (Fractional Qty + Quotes/Commas + Wrapped Desc) ----------
const CASE4_LINES = [
  { code: 'VLV-BRS-34', desc: '3/4" BSP Brass Ball Valve, Heavy-Duty "Type B"', qty: 2, unit: 42.50, total: 85.00 },
  { code: 'TUBE-CU-15', desc: 'Soft Copper Tubing 15mm OD x 1.0mm Wall (Cut Length, Per Meter)', qty: 2.5, unit: 18.40, total: 46.00 },
  { code: 'GSK-EPDM-4', desc: 'EPDM Flange Gasket Sheet, Oil-Resistant "Grade A" (Per Sq Meter)', qty: 1.75, unit: 64.00, total: 112.00 },
  { code: 'STR-SS-12', desc: 'M12x1000mm Threaded Rod, SS316 "A4-80", DIN 975 Standard', qty: 12.5, unit: 14.00, total: 175.00 },
  { code: 'SLN-RTV-CLR', desc: 'High-Temp RTV Silicone Sealant, Clear 300ml (Industrial Grade)', qty: 6, unit: 12.80, total: 76.80 },
  { code: 'SLV-HEAT-BLK', desc: 'Dual-Wall Heat Shrink Tubing, 3:1 Ratio 19/6mm (Per Meter)', qty: 0.5, unit: 24.00, total: 12.00 },
  { code: 'GRD-WHL-125', desc: '125mm x 1.0mm Inox Cutting Disc, "Fast-Cut" Box of 25', qty: 3, unit: 36.50, total: 109.50 },
  { code: 'GLV-CUT5-L', desc: 'Cut-Resistant Nitrile Gloves Level 5, Size L (Pack of 12)', qty: 4, unit: 48.00, total: 192.00 },
  { code: 'TAPE-PTFE-H', desc: 'High-Density PTFE Thread Seal Tape, 19mm x 15m (Yellow Gas)', qty: 10, unit: 4.90, total: 49.00 },
  { code: 'ANCH-WEDGE-10', desc: 'SS304 Wedge Anchor M10 x 90mm, Expansion Type (Box of 50)', qty: 2, unit: 54.50, total: 109.00 },
  { code: 'LUB-ANTI-SZ', desc: 'Copper Anti-Seize Compound, 500g Brush-Top Tin "High-Temp"', qty: 1, unit: 41.20, total: 41.20 },
  { code: 'FRT-URG-SITE', desc: 'Same-Day Urgent Site Runner Delivery (Jurong Island Gate)', qty: 1, unit: 82.50, total: 82.50 }
];

function buildCase4Pdf() {
  const totalIncl = round2(CASE4_LINES.reduce((s, l) => s + l.total, 0));
  const includedGst = round2((totalIncl * 9) / 109);
  assert.equal(totalIncl, 1090.00);
  assert.equal(includedGst, 90.00);

  const c = makeCanvas();
  drawStandardHeader(c, {
    title: 'TAX INVOICE',
    vendor: 'Jurong Hardware & Fasteners Trading Pte Ltd',
    address: '38 Jurong Port Road, #01-12, Singapore 619111',
    taxId: 'UEN / GST Reg: 2011-30442-M',
    docNo: 'JHF-2026-9910',
    date: '29/12/2026',
    dueDate: '28/01/2027',
    po: 'SITE-JI-07',
    currency: 'SGD (GST INCLUSIVE)',
    pageNum: 1,
    pageCount: 1
  });
  c.rectFill(36, 636, 523, 20, 1, 0.96, 0.85);
  c.text(46, 643, 'NOTICE: ALL UNIT PRICES AND LINE AMOUNTS SHOWN BELOW ARE INCLUSIVE OF 9% GST.', { font: 'F2', size: 7.8, r: 0.58, g: 0.31, b: 0.04 });

  c.rectFill(36, 608, 523, 22, 0.12, 0.16, 0.23);
  c.text(42, 615, 'SKU', { font: 'F2', size: 7.5, r: 1, g: 1, b: 1 });
  c.text(114, 615, 'ITEM DESCRIPTION (INCL. GST)', { font: 'F2', size: 7.5, r: 1, g: 1, b: 1 });
  c.textRight(392, 615, 'QTY', { font: 'F2', size: 7.5, r: 1, g: 1, b: 1 });
  c.textRight(468, 615, 'UNIT (INCL.)', { font: 'F2', size: 7.5, r: 1, g: 1, b: 1 });
  c.textRight(553, 615, 'TOTAL (INCL.)', { font: 'F2', size: 7.5, r: 1, g: 1, b: 1 });

  let y = 608;
  CASE4_LINES.forEach((r, idx) => {
    const wrapped = c.wrapText(r.desc, 43);
    const rowH = wrapped.length > 1 ? 37 : 28;
    y -= rowH;
    if (idx % 2 === 1) c.rectFill(36, y, 523, rowH, 0.98, 0.985, 0.992);
    c.line(36, y, 559, y, 0.5, 0.88, 0.91, 0.94);
    c.text(42, y + rowH - 13, r.code, { font: 'F3', size: 6.9, r: 0.2, g: 0.25, b: 0.33 });
    wrapped.forEach((ln, li) => {
      c.text(114, y + rowH - 12 - li * 10.5, ln, { font: 'F1', size: 7.8 });
    });
    c.textRight(392, y + rowH - 13, String(r.qty), { font: 'F3', size: 7.8 });
    c.textRight(468, y + rowH - 13, fmt(r.unit), { font: 'F3', size: 7.8 });
    c.textRight(553, y + rowH - 13, fmt(r.total), { font: 'F3', size: 7.8 });
  });

  const ty = y - 16;
  c.rectFill(328, ty - 68, 231, 68, 0.97, 0.98, 0.99);
  c.line(328, ty, 559, ty, 0.8);
  c.line(328, ty - 68, 559, ty - 68, 0.8);
  c.text(340, ty - 18, 'Net Before GST (Memo)', { font: 'F1', size: 8.2, r: 0.39, g: 0.45, b: 0.55 });
  c.textRight(549, ty - 18, fmt(round2(totalIncl - includedGst)), { font: 'F3', size: 8.5, r: 0.39, g: 0.45, b: 0.55 });
  c.text(340, ty - 34, 'Includes 9% GST of', { font: 'F1', size: 8.2, r: 0.39, g: 0.45, b: 0.55 });
  c.textRight(549, ty - 34, fmt(includedGst), { font: 'F3', size: 8.5, r: 0.39, g: 0.45, b: 0.55 });
  c.line(338, ty - 42, 549, ty - 42, 0.9, 0.06, 0.09, 0.16);
  c.text(340, ty - 57, 'TOTAL INCL. GST (SGD)', { font: 'F2', size: 9.2 });
  c.textRight(549, ty - 57, fmt(totalIncl), { font: 'F3', size: 9.8 });

  return buildMultiPagePdf([c.toStream()]);
}

// ---------- CASE 5: USD Foreign Currency + DD-MMM-YYYY Dates + 14 Small-Unit BOM Lines (Rounding Trap) ----------
const CASE5_LINES = [
  { code: 'STM32F407VET6', desc: 'MCU 32-Bit ARM Cortex-M4 168MHz LQFP100', qty: 37, unit: 4.17, exempt: false },
  { code: 'ADS1115IDGSR', desc: '16-Bit 4-Ch I2C ADC VSSOP-10', qty: 64, unit: 1.33, exempt: false },
  { code: 'LM2596S-5.0', desc: 'Step-Down Voltage Regulator 5V 3A TO-263', qty: 113, unit: 0.89, exempt: false },
  { code: 'SN65HVD230DR', desc: '3.3V CAN Transceiver SOIC-8', qty: 85, unit: 0.74, exempt: false },
  { code: 'INA219AIDCNR', desc: 'Zero-Drift I2C Current Sensor SOT-23-8', qty: 47, unit: 1.62, exempt: false },
  { code: 'W25Q128JVSIQ', desc: 'NOR Flash Memory 128Mbit SPI SOIC-8', qty: 92, unit: 0.68, exempt: false },
  { code: 'TPS63020DSJR', desc: 'High-Eff Buck-Boost Converter VSON-14', qty: 41, unit: 2.13, exempt: false },
  { code: 'CP2102N-A02', desc: 'USB to UART Bridge QFN-28', qty: 53, unit: 1.29, exempt: false },
  { code: 'BNO055', desc: '9-DOF Absolute Orientation IMU LGA-28', qty: 19, unit: 6.45, exempt: false },
  { code: 'IRLML6344TRPBF', desc: 'N-Ch Logic MOSFET 30V 5A SOT-23', qty: 240, unit: 0.21, exempt: false },
  { code: 'SS34-SMA', desc: 'Schottky Rectifier Diode 40V 3A SMA', qty: 180, unit: 0.14, exempt: false },
  { code: 'XTAL-8MHZ-HC49', desc: 'Quartz Crystal 8.000MHz 18pF SMD', qty: 75, unit: 0.37, exempt: false },
  { code: 'HDR-2X20-254', desc: 'Pin Header 2x20 2.54mm Straight Gold', qty: 58, unit: 0.54, exempt: false },
  { code: 'FEE-WIRE-USD', desc: 'Intl Wire Transfer & Handling Fee [Exempt]', qty: 1, unit: 35.00, exempt: true }
].map((l) => ({ ...l, total: round2(l.qty * l.unit) }));

function buildCase5Pdf() {
  const taxableSub = round2(CASE5_LINES.filter((l) => !l.exempt).reduce((s, l) => s + l.total, 0));
  const exemptSub = round2(CASE5_LINES.filter((l) => l.exempt).reduce((s, l) => s + l.total, 0));
  const totalSub = round2(taxableSub + exemptSub);
  const lumpGst = round2(taxableSub * 0.09);
  const lineByLineGst = round2(CASE5_LINES.filter((l) => !l.exempt).reduce((s, l) => s + round2(l.total * 0.09), 0));
  const grand = round2(totalSub + lumpGst);

  const c = makeCanvas();
  drawStandardHeader(c, {
    title: 'COMMERCIAL INVOICE',
    vendor: 'Semicon Direct Components Inc.',
    address: '2150 Junction Ave, Suite 300, San Jose, CA 95131, USA',
    taxId: 'Tax ID: 84-2910442  |  Import GST Applied at 9% (Wire Fee Exempt)',
    docNo: 'SDC-2027-0102',
    date: '02-Jan-2027',
    dueDate: '01-Feb-2027',
    po: 'BOM-REV4-PCB',
    currency: 'USD (Tax Exclusive)',
    pageNum: 1,
    pageCount: 1
  });
  c.rectFill(36, 626, 523, 22, 0.12, 0.16, 0.23);
  c.text(42, 633, 'MPN', { font: 'F2', size: 7.4, r: 1, g: 1, b: 1 });
  c.text(128, 633, 'COMPONENT DESCRIPTION', { font: 'F2', size: 7.4, r: 1, g: 1, b: 1 });
  c.textRight(368, 633, 'QTY', { font: 'F2', size: 7.4, r: 1, g: 1, b: 1 });
  c.textRight(430, 633, 'UNIT (USD)', { font: 'F2', size: 7.4, r: 1, g: 1, b: 1 });
  c.textRight(484, 633, 'TAX', { font: 'F2', size: 7.4, r: 1, g: 1, b: 1 });
  c.textRight(553, 633, 'AMOUNT (USD)', { font: 'F2', size: 7.4, r: 1, g: 1, b: 1 });

  let y = 626;
  CASE5_LINES.forEach((r, idx) => {
    const rowH = 30;
    y -= rowH;
    if (idx % 2 === 1) c.rectFill(36, y, 523, rowH, 0.98, 0.985, 0.992);
    c.line(36, y, 559, y, 0.5, 0.88, 0.91, 0.94);
    c.text(42, y + 11, r.code, { font: 'F3', size: 6.7, r: 0.2, g: 0.25, b: 0.33 });
    c.text(128, y + 11, r.desc, { font: 'F1', size: 7.6 });
    c.textRight(368, y + 11, String(r.qty), { font: 'F3', size: 7.6 });
    c.textRight(430, y + 11, fmt(r.unit), { font: 'F3', size: 7.6 });
    c.textRight(484, y + 11, r.exempt ? 'Exempt' : '9%', { font: 'F2', size: 6.8, r: r.exempt ? 0.55 : 0.05, g: r.exempt ? 0.32 : 0.45, b: r.exempt ? 0.08 : 0.32 });
    c.textRight(553, y + 11, fmt(r.total), { font: 'F3', size: 7.6 });
  });

  const ty = y - 16;
  c.rectFill(316, ty - 84, 243, 84, 0.97, 0.98, 0.99);
  c.line(316, ty, 559, ty, 0.8);
  c.line(316, ty - 84, 559, ty - 84, 0.8);
  c.text(328, ty - 18, 'Subtotal (Excl. Tax)', { font: 'F1', size: 8.5 });
  c.textRight(549, ty - 18, fmt(totalSub), { font: 'F3', size: 8.8 });
  c.text(328, ty - 35, `Tax (9% on ${fmt(taxableSub)})`, { font: 'F1', size: 8.2 });
  c.textRight(549, ty - 35, fmt(lumpGst), { font: 'F3', size: 8.8 });
  c.text(328, ty - 50, `Per-line rounded tax sum: ${fmt(lineByLineGst)}`, { font: 'F1', size: 6.9, r: 0.45, g: 0.5, b: 0.58 });
  c.line(326, ty - 58, 549, ty - 58, 0.9, 0.06, 0.09, 0.16);
  c.text(328, ty - 73, 'TOTAL DUE (USD)', { font: 'F2', size: 9.4 });
  c.textRight(549, ty - 73, fmt(grand), { font: 'F3', size: 9.9 });

  return {
    pdfBuffer: buildMultiPagePdf([c.toStream()]),
    taxableSub,
    exemptSub,
    totalSub,
    lumpGst,
    lineByLineGst,
    grand
  };
}

function buildRegistry() {
  const c5 = buildCase5Pdf();

  return [
    {
      id: 'multipage-22',
      filename: 'torture-1-multipage-22lines.pdf',
      title: '1. 3-Page, 22-Line Industrial Wholesale',
      badge: '3 Pages / No Repeat Header',
      description: 'Tests multi-page continuity when pages 2-3 omit column headers AND skipping "Subtotal Carried Forward" / "Balance Brought Forward" rows.',
      pdfUrl: '/samples/torture-1-multipage-22lines.pdf',
      expected: {
        contactName: 'Pacific Industrial Supply Pte Ltd',
        invoiceNumber: 'INV-PIS-2026-4419',
        invoiceDate: '14/12/2026',
        dueDate: '13/01/2027',
        currency: 'SGD',
        amountsAre: 'exclusive',
        lineCount: 22,
        declaredSubtotal: 12480.00,
        declaredTax: 1123.20,
        declaredTotal: 13603.20,
        groundTruthInvoice: {
          contactName: 'Pacific Industrial Supply Pte Ltd',
          invoiceNumber: 'INV-PIS-2026-4419',
          reference: 'PO-2026-2088',
          invoiceDate: '14/12/2026',
          dueDate: '13/01/2027',
          currency: 'SGD',
          amountsAre: 'exclusive',
          declaredSubtotal: 12480.00,
          declaredTax: 1123.20,
          declaredTotal: 13603.20,
          lines: CASE1_LINES.map((l) => ({
            inventoryItemCode: l.code,
            description: l.desc,
            quantity: l.qty,
            unitAmount: l.unit,
            discount: 0,
            lineTotal: l.total,
            accountCode: '310',
            taxType: '9% GST on Expenses',
            confidence: 0.98
          }))
        }
      },
      buildBuffer: buildCase1Pdf
    },
    {
      id: 'mixed-tax-rebate',
      filename: 'torture-2-mixed-tax-discounts.pdf',
      title: '2. Mixed Tax (9% + 0%) + % Discounts + Global Rebate',
      badge: 'Mixed Tax + Rebate',
      description: 'Tests 5% & 12.5% line discounts, 3 zero-rated/exempt freight & duty lines, and a global -$285.00 Q4 volume rebate.',
      pdfUrl: '/samples/torture-2-mixed-tax-discounts.pdf',
      expected: {
        contactName: 'Meridian Automation & Logistics Pte Ltd',
        invoiceNumber: 'MAL-88201',
        invoiceDate: '21/12/2026',
        dueDate: '20/01/2027',
        currency: 'SGD',
        amountsAre: 'exclusive',
        lineCount: 11,
        declaredSubtotal: 8810.50,
        declaredTax: 653.13,
        declaredTotal: 9463.63,
        groundTruthInvoice: {
          contactName: 'Meridian Automation & Logistics Pte Ltd',
          invoiceNumber: 'MAL-88201',
          reference: 'PO-2026-2104',
          invoiceDate: '21/12/2026',
          dueDate: '20/01/2027',
          currency: 'SGD',
          amountsAre: 'exclusive',
          declaredSubtotal: 8810.50,
          declaredTax: 653.13,
          declaredTotal: 9463.63,
          lines: [
            ...CASE2_ITEMS.map((l) => ({
              inventoryItemCode: l.code,
              description: l.desc,
              quantity: l.qty,
              unitAmount: l.unit,
              discount: l.disc,
              lineTotal: l.total,
              accountCode: l.exempt ? '425' : '310',
              taxType: l.exempt ? 'Tax Exempt' : '9% GST on Expenses',
              confidence: 0.97
            })),
            {
              inventoryItemCode: 'REB-Q4',
              description: 'Less: Q4 Volume Rebate',
              quantity: 1,
              unitAmount: CASE2_REBATE,
              discount: 0,
              lineTotal: CASE2_REBATE,
              accountCode: '310',
              taxType: '9% GST on Expenses',
              confidence: 0.97
            }
          ]
        }
      },
      buildBuffer: buildCase2Pdf
    },
    {
      id: 'credit-note',
      filename: 'torture-3-credit-note.pdf',
      title: '3. Supplier Credit Note + Positive Restocking Fee',
      badge: 'Negative Credit Note',
      description: 'Tests sign reversal on returned items (negative totals) while keeping the +45.00 restocking fee positive.',
      pdfUrl: '/samples/torture-3-credit-note.pdf',
      expected: {
        contactName: 'Vanguard Motion Controls Pte Ltd',
        invoiceNumber: 'CN-2026-0094',
        invoiceDate: '28/12/2026',
        dueDate: '28/12/2026',
        currency: 'SGD',
        amountsAre: 'exclusive',
        lineCount: 5,
        declaredSubtotal: -1568.00,
        declaredTax: -141.12,
        declaredTotal: -1709.12,
        groundTruthInvoice: {
          contactName: 'Vanguard Motion Controls Pte Ltd',
          invoiceNumber: 'CN-2026-0094',
          reference: 'RMA-2026-041',
          invoiceDate: '28/12/2026',
          dueDate: '28/12/2026',
          currency: 'SGD',
          amountsAre: 'exclusive',
          declaredSubtotal: -1568.00,
          declaredTax: -141.12,
          declaredTotal: -1709.12,
          lines: CASE3_LINES.map((l) => ({
            inventoryItemCode: l.code,
            description: l.desc,
            quantity: l.qty,
            unitAmount: l.unit,
            discount: 0,
            lineTotal: l.total,
            accountCode: '310',
            taxType: '9% GST on Expenses',
            confidence: 0.98
          }))
        }
      },
      buildBuffer: buildCase3Pdf
    },
    {
      id: 'tax-inclusive-messy',
      filename: 'torture-4-tax-inclusive-messy.pdf',
      title: '4. Tax-Inclusive + Fractional Qty + Quotes/Commas',
      badge: 'Inclusive / Wrapped',
      description: 'Tests GST-inclusive amounts, fractional quantities (2.5, 1.75, 0.5, 12.5), wrapped descriptions, and CSV escaping for quotes/commas.',
      pdfUrl: '/samples/torture-4-tax-inclusive-messy.pdf',
      expected: {
        contactName: 'Jurong Hardware & Fasteners Trading Pte Ltd',
        invoiceNumber: 'JHF-2026-9910',
        invoiceDate: '29/12/2026',
        dueDate: '28/01/2027',
        currency: 'SGD',
        amountsAre: 'inclusive',
        lineCount: 12,
        declaredSubtotal: null,
        declaredTax: 90.00,
        declaredTotal: 1090.00,
        groundTruthInvoice: {
          contactName: 'Jurong Hardware & Fasteners Trading Pte Ltd',
          invoiceNumber: 'JHF-2026-9910',
          reference: 'SITE-JI-07',
          invoiceDate: '29/12/2026',
          dueDate: '28/01/2027',
          currency: 'SGD',
          amountsAre: 'inclusive',
          declaredSubtotal: null,
          declaredTax: 90.00,
          declaredTotal: 1090.00,
          lines: CASE4_LINES.map((l) => ({
            inventoryItemCode: l.code,
            description: l.desc,
            quantity: l.qty,
            unitAmount: l.unit,
            discount: 0,
            lineTotal: l.total,
            accountCode: '310',
            taxType: '9% GST on Expenses',
            confidence: 0.96
          }))
        }
      },
      buildBuffer: buildCase4Pdf
    },
    {
      id: 'usd-rounding-trap',
      filename: 'torture-5-usd-rounding-trap.pdf',
      title: '5. USD Foreign Currency + 14 Small-Price BOM Lines',
      badge: 'USD + Rounding Trap',
      description: `Tests USD currency, DD-MMM-YYYY dates (02-Jan-2027), exempt wire fee, and lump-sum (${fmt(c5.lumpGst)}) vs per-line (${fmt(c5.lineByLineGst)}) GST rounding check.`,
      pdfUrl: '/samples/torture-5-usd-rounding-trap.pdf',
      expected: {
        contactName: 'Semicon Direct Components Inc.',
        invoiceNumber: 'SDC-2027-0102',
        invoiceDate: '02/01/2027',
        dueDate: '01/02/2027',
        currency: 'USD',
        amountsAre: 'exclusive',
        lineCount: 14,
        declaredSubtotal: c5.totalSub,
        declaredTax: c5.lumpGst,
        declaredTotal: c5.grand,
        lineByLineGst: c5.lineByLineGst,
        groundTruthInvoice: {
          contactName: 'Semicon Direct Components Inc.',
          invoiceNumber: 'SDC-2027-0102',
          reference: 'BOM-REV4-PCB',
          invoiceDate: '02/01/2027',
          dueDate: '01/02/2027',
          currency: 'USD',
          amountsAre: 'exclusive',
          declaredSubtotal: c5.totalSub,
          declaredTax: c5.lumpGst,
          declaredTotal: c5.grand,
          lines: CASE5_LINES.map((l) => ({
            inventoryItemCode: l.code,
            description: l.desc,
            quantity: l.qty,
            unitAmount: l.unit,
            discount: 0,
            lineTotal: l.total,
            accountCode: l.exempt ? '404' : '310',
            taxType: l.exempt ? 'Tax Exempt' : '9% GST on Expenses',
            confidence: 0.97
          }))
        }
      },
      buildBuffer: () => c5.pdfBuffer
    }
  ];
}

export const TORTURE_SAMPLES = buildRegistry().map(({ buildBuffer, ...meta }) => meta);

export function generateAllTorturePdfs(outDir = SAMPLES_DIR) {
  fs.mkdirSync(outDir, { recursive: true });
  const registry = buildRegistry();
  const written = [];
  for (const sample of registry) {
    const buf = sample.buildBuffer();
    const target = path.join(outDir, sample.filename);
    fs.writeFileSync(target, buf);
    written.push({ id: sample.id, filename: sample.filename, path: target, bytes: buf.length });
  }
  return written;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const results = generateAllTorturePdfs();
  for (const r of results) {
    console.log(`Generated ${r.filename} (${r.bytes} bytes)`);
  }
}
