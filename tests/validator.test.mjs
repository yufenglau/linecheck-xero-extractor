import test from 'node:test';
import assert from 'node:assert/strict';
import {
  XERO_BILL_HEADERS,
  normalizeDateToXero,
  validateInvoice,
  toXeroBillsCsv,
  toFlatExcelCsv
} from '../lib/xero.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { getDemoInvoice, sanitizeGeminiModel, normalizeExtractedInvoice, normalizeContactName } from '../lib/extractor.mjs';
import { TORTURE_SAMPLES, SAMPLES_DIR } from '../lib/torture-samples.mjs';

test('normalizeDateToXero handles supported formats and rejects invalid dates', () => {
  assert.deepEqual(normalizeDateToXero('2026-12-18'), { ok: true, normalized: '18/12/2026', wasConverted: true });
  assert.deepEqual(normalizeDateToXero('18/12/2026'), { ok: true, normalized: '18/12/2026', wasConverted: false });
  assert.deepEqual(normalizeDateToXero('15 Nov 2026'), { ok: true, normalized: '15/11/2026', wasConverted: true });
  assert.deepEqual(normalizeDateToXero('15-11-2026'), { ok: true, normalized: '15/11/2026', wasConverted: true });
  assert.equal(normalizeDateToXero('32/13/2026').ok, false);
  assert.equal(normalizeDateToXero('29/02/2026').ok, false);
  assert.equal(normalizeDateToXero('').ok, false);
});

test('validateInvoice catches the 2 intentional errors and 2 warnings in demo invoice', () => {
  const invoice = getDemoInvoice();
  const audit = validateInvoice(invoice);

  assert.equal(audit.status, 'error');
  assert.equal(audit.errorCount, 2);
  assert.equal(audit.warnCount, 2);
  assert.equal(audit.canExportCleanly, false);

  // Line 3 (index 2): 10 * 18.50 = 185.00 vs LineTotal 155.00 -> delta -30.00
  const line3 = audit.lineAudits[2];
  assert.equal(line3.status, 'error');
  assert.equal(line3.diff, -30);
  assert.ok(line3.issues.some((i) => i.code === 'lineMathError'));
  assert.ok(line3.issues.some((i) => i.code === 'lowConfidence'));

  // Line 5 (index 4): missing AccountCode + low confidence 0.72
  const line5 = audit.lineAudits[4];
  assert.equal(line5.status, 'error');
  assert.ok(line5.issues.some((i) => i.code === 'missingField' && i.field === 'accountCode'));
  assert.ok(line5.issues.some((i) => i.code === 'lowConfidence'));
});

test('fixing demo invoice Line 3 unitAmount and Line 5 accountCode passes with 0 errors', () => {
  const invoice = getDemoInvoice();
  invoice.lines[2].unitAmount = 15.50;
  invoice.lines[4].accountCode = '310';

  const audit = validateInvoice(invoice);
  assert.equal(audit.errorCount, 0);
  assert.equal(audit.warnCount, 2); // low-confidence flags remain as review hints
  assert.equal(audit.canExportCleanly, true);
  assert.equal(audit.computedSubtotal, 2045);
  assert.equal(audit.computedGrandTotal, 2229.05);
  assert.equal(audit.subtotalDiff, 0);
  assert.equal(audit.grandTotalDiff, 0);
});

test('validateInvoice detects subtotal mismatch, grand total mismatch, tax-inclusive mode, and >500 batch cap', () => {
  const inv = getDemoInvoice();
  inv.lines[2].unitAmount = 15.50;
  inv.lines[4].accountCode = '310';
  inv.declaredSubtotal = 2000;
  inv.declaredTotal = 2200;

  const audit = validateInvoice(inv);
  assert.ok(audit.headerIssues.some((i) => i.code === 'subtotalMismatch'));
  assert.ok(audit.headerIssues.some((i) => i.code === 'grandTotalMismatch'));

  // Tax-inclusive mode
  const incInv = {
    contactName: 'Inclusive Supplier',
    invoiceNumber: 'INV-INC-1',
    invoiceDate: '01/01/2027',
    dueDate: '31/01/2027',
    currency: 'SGD',
    amountsAre: 'inclusive',
    declaredTotal: 109,
    lines: [
      { description: 'Service A', quantity: 1, unitAmount: 109, discount: 0, lineTotal: 109, accountCode: '400', taxType: '9% GST on Expenses' }
    ]
  };
  const incAudit = validateInvoice(incInv);
  assert.equal(incAudit.errorCount, 0);
  assert.equal(incAudit.computedGrandTotal, 109);

  // Batch cap > 500 lines
  const bigInv = structuredClone(incInv);
  bigInv.lines = Array.from({ length: 501 }, (_, i) => ({
    description: `Part ${i + 1}`,
    quantity: 1,
    unitAmount: 1,
    discount: 0,
    lineTotal: 1,
    accountCode: '310',
    taxType: '9% GST on Expenses'
  }));
  bigInv.declaredTotal = 501;
  const bigAudit = validateInvoice(bigInv);
  assert.ok(bigAudit.headerIssues.some((i) => i.code === 'batchCap'));
});

test('toXeroBillsCsv outputs exact 27 official headers, repeats bill headers per line, and escapes quotes/commas', () => {
  const inv = getDemoInvoice();
  inv.lines[2].unitAmount = 15.50;
  inv.lines[4].accountCode = '310';
  inv.lines[0].description = 'Bolts, "Grade 304", M8x50';

  const csv = toXeroBillsCsv(inv);
  const rows = csv.split('\r\n');
  assert.equal(rows.length, inv.lines.length + 1);
  assert.equal(rows[0], XERO_BILL_HEADERS.join(','));
  assert.equal(rows[0].split(',').length, 27);

  // Check escaping on line 1
  assert.ok(rows[1].includes('"Bolts, ""Grade 304"", M8x50"'));

  // Every data row repeats ContactName, InvoiceNumber, InvoiceDate, DueDate
  for (let i = 1; i < rows.length; i++) {
    assert.ok(rows[i].startsWith('Apex Precision Components Pte Ltd,'));
    assert.ok(rows[i].includes(',INV-2026-08412,PO-2026-1194,18/12/2026,17/01/2027,'));
  }
});

test('toFlatExcelCsv starts with UTF-8 BOM', () => {
  const csv = toFlatExcelCsv(getDemoInvoice());
  assert.equal(csv.charCodeAt(0), 0xFEFF);
  assert.ok(csv.includes('AuditStatus'));
  assert.ok(csv.includes('lineMathError') || csv.includes('Math mismatch'));
});

test('sanitizeGeminiModel trims, strips models/ prefix, defaults empty, and rejects invalid formats', () => {
  assert.equal(sanitizeGeminiModel(''), 'gemini-3.5-flash-lite');
  assert.equal(sanitizeGeminiModel('   '), 'gemini-3.5-flash-lite');
  assert.equal(sanitizeGeminiModel('models/gemini-3.5-flash-lite'), 'gemini-3.5-flash-lite');
  assert.equal(sanitizeGeminiModel('  "MODELS/gemini-3.6-flash"  '), 'gemini-3.6-flash');
  assert.equal(sanitizeGeminiModel('gemini-3.8-flash'), 'gemini-3.8-flash');

  assert.throws(
    () => sanitizeGeminiModel('gemini 3.5 flash lite'),
    /Invalid Gemini model name/
  );
  assert.throws(
    () => sanitizeGeminiModel('AIzaSyFakeKeyPastedHere12345'),
    /pasted your Gemini API key into the Model field/
  );
});

test('training provider invoice with fixed-dollar discount as negative line reconciles cleanly and exports valid Xero CSV', () => {
  const invDate = normalizeDateToXero('30 Nov 2026');
  const dueDate = normalizeDateToXero('27 Dec 2026');
  assert.equal(invDate.normalized, '30/11/2026');
  assert.equal(dueDate.normalized, '27/12/2026');

  const trainingInvoice = {
    contactName: 'Meridian Tech Institute Pte Ltd',
    invoiceNumber: 'INV-2026-90421',
    reference: 'REF-26-00412',
    invoiceDate: invDate.normalized,
    dueDate: dueDate.normalized,
    currency: 'SGD',
    amountsAre: 'exclusive',
    declaredSubtotal: 3591.28,
    declaredTax: 323.22,
    declaredTotal: 3914.50,
    lines: [
      {
        inventoryItemCode: '',
        description: 'Module 6 Course Fee — Applied Robotics & AI Track',
        quantity: 1,
        unitAmount: 4050.00,
        discount: 0,
        lineTotal: 4050.00,
        accountCode: '400',
        taxType: '9% GST on Expenses',
        confidence: 0.99
      },
      {
        inventoryItemCode: '',
        description: 'Discount — Module 6 Course Fee',
        quantity: 1,
        unitAmount: -458.72,
        discount: 0,
        lineTotal: -458.72,
        accountCode: '400',
        taxType: '9% GST on Expenses',
        confidence: 0.99
      }
    ]
  };

  const audit = validateInvoice(trainingInvoice);
  assert.equal(audit.errorCount, 0);
  assert.equal(audit.warnCount, 0);
  assert.equal(audit.canExportCleanly, true);
  assert.equal(audit.computedSubtotal, 3591.28);
  assert.equal(audit.computedGrandTotal, 3914.50);
  assert.equal(audit.subtotalDiff, 0);
  assert.equal(audit.grandTotalDiff, 0);

  const csv = toXeroBillsCsv(trainingInvoice);
  const rows = csv.split('\r\n');
  assert.equal(rows.length, 3);
  assert.equal(rows[0].split(',').length, 27);
  assert.ok(rows[1].includes('Meridian Tech Institute Pte Ltd'));
  assert.ok(rows[1].includes(',INV-2026-90421,REF-26-00412,30/11/2026,27/12/2026,'));
  assert.ok(rows[2].includes(',-458.72,'));
});

test('all 5 torture-test PDFs exist, have valid PDF 1.4 xref offsets, and case 1 has 3 pages', () => {
  assert.equal(TORTURE_SAMPLES.length, 5);
  for (const s of TORTURE_SAMPLES) {
    const fullPath = path.join(SAMPLES_DIR, s.filename);
    assert.ok(fs.existsSync(fullPath), `Missing PDF: ${fullPath}`);
    const pdf = fs.readFileSync(fullPath);
    const txt = pdf.toString('latin1');
    assert.ok(txt.startsWith('%PDF-1.4'), `${s.filename} missing %PDF-1.4 header`);

    const startxrefMatch = /startxref\s+(\d+)/.exec(txt);
    assert.ok(startxrefMatch, `${s.filename} missing startxref`);
    const startxref = Number(startxrefMatch[1]);
    assert.equal(txt.slice(startxref, startxref + 4), 'xref', `${s.filename} invalid xref offset`);

    const xrefLines = txt.slice(startxref).split(/\r?\n/);
    const count = Number(xrefLines[1].split(' ')[1]);
    for (let i = 1; i < count; i++) {
      const off = Number(xrefLines[2 + i].split(' ')[0]);
      assert.ok(txt.slice(off, off + 12).startsWith(`${i} 0 obj`), `${s.filename} bad xref entry ${i}`);
    }

    if (s.id === 'multipage-22') {
      assert.ok(txt.includes('/Count 3'), 'multipage-22 should be a 3-page PDF');
    }
  }
});

test('all 5 torture-test ground-truth invoices pass validation with 0 errors and exact totals', () => {
  for (const s of TORTURE_SAMPLES) {
    const inv = s.expected.groundTruthInvoice;
    const audit = validateInvoice(inv);
    assert.equal(audit.errorCount, 0, `${s.id} unexpected errors: ${JSON.stringify([...audit.headerIssues, ...audit.lineAudits.flatMap((l) => l.issues)])}`);
    assert.equal(audit.canExportCleanly, true, `${s.id} should export cleanly`);
    assert.equal(inv.lines.length, s.expected.lineCount, `${s.id} line count mismatch`);
    assert.equal(audit.computedGrandTotal, s.expected.declaredTotal, `${s.id} grand total mismatch`);
    if (s.expected.declaredSubtotal !== null) {
      assert.equal(audit.computedSubtotal, s.expected.declaredSubtotal, `${s.id} subtotal mismatch`);
    }
  }
});

test('torture CSV escaping (quotes/commas), mixed tax preservation, and taxExempt auto-mapping', () => {
  const case2 = TORTURE_SAMPLES.find((s) => s.id === 'mixed-tax-rebate').expected.groundTruthInvoice;
  const csv2 = toXeroBillsCsv(case2);
  assert.ok(csv2.includes('9% GST on Expenses'));
  assert.ok(csv2.includes('Tax Exempt'));
  assert.ok(csv2.includes(',-285.00,'));

  const case4 = TORTURE_SAMPLES.find((s) => s.id === 'tax-inclusive-messy').expected.groundTruthInvoice;
  const csv4 = toXeroBillsCsv(case4);
  assert.ok(csv4.includes('"3/4"" BSP Brass Ball Valve, Heavy-Duty ""Type B"""'));

  const norm = normalizeExtractedInvoice({
    contactName: 'Mixed Vendor Pte Ltd',
    invoiceNumber: 'MV-1',
    invoiceDate: '02-Jan-2027',
    dueDate: '01-Feb-2027',
    currency: 'usd',
    amountsAre: 'exclusive',
    declaredSubtotal: 200,
    declaredTax: 9,
    declaredTotal: 209,
    lines: [
      { description: 'Taxable part', quantity: 1, unitAmount: 100, lineTotal: 100, taxExempt: false },
      { description: 'Freight exempt', quantity: 1, unitAmount: 100, lineTotal: 100, taxExempt: true }
    ]
  });
  assert.equal(norm.invoiceDate, '02/01/2027');
  assert.equal(norm.dueDate, '01/02/2027');
  assert.equal(norm.currency, 'USD');
  assert.equal(norm.lines[0].taxType, '9% GST on Expenses');
  assert.equal(norm.lines[1].taxType, 'Tax Exempt');
});

test('normalizeContactName converts ALL-CAPS supplier names to clean business Title Case while preserving acronyms and mixed-case', () => {
  assert.equal(
    normalizeContactName('MERIDIAN AUTOMATION & LOGISTICS PTE LTD'),
    'Meridian Automation & Logistics Pte Ltd'
  );
  assert.equal(
    normalizeContactName('VANGUARD MOTION CONTROLS PTE LTD'),
    'Vanguard Motion Controls Pte Ltd'
  );
  assert.equal(
    normalizeContactName('JURONG HARDWARE & FASTENERS TRADING PTE LTD'),
    'Jurong Hardware & Fasteners Trading Pte Ltd'
  );
  assert.equal(
    normalizeContactName('SEMICON DIRECT COMPONENTS INC.'),
    'Semicon Direct Components Inc.'
  );
  assert.equal(
    normalizeContactName('ABC ACADEMY PTE LTD'),
    'ABC Academy Pte Ltd'
  );
  assert.equal(
    normalizeContactName('Apex Precision Components Pte Ltd'),
    'Apex Precision Components Pte Ltd'
  );

  const normalized = normalizeExtractedInvoice({
    contactName: 'SEMICON DIRECT COMPONENTS INC.',
    invoiceNumber: 'SDC-1',
    invoiceDate: '02/01/2027',
    dueDate: '01/02/2027',
    currency: 'USD',
    declaredTotal: 10,
    lines: [{ description: 'Chip', quantity: 1, unitAmount: 10, lineTotal: 10 }]
  });
  assert.equal(normalized.contactName, 'Semicon Direct Components Inc.');
});
