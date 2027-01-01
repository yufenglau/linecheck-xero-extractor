export const XERO_BILL_HEADERS = [
  'ContactName',
  'EmailAddress',
  'POAddressLine1',
  'POAddressLine2',
  'POAddressLine3',
  'POAddressLine4',
  'POCity',
  'PORegion',
  'POPostalCode',
  'POCountry',
  'InvoiceNumber',
  'Reference',
  'InvoiceDate',
  'DueDate',
  'InventoryItemCode',
  'Description',
  'Quantity',
  'UnitAmount',
  'Discount',
  'AccountCode',
  'TaxType',
  'TrackingName1',
  'TrackingOption1',
  'TrackingName2',
  'TrackingOption2',
  'Currency',
  'BrandingTheme'
];

export const TAX_PRESETS = [
  { id: 'sg-gst-9', label: 'Singapore — 9% GST on Expenses', taxType: '9% GST on Expenses', rate: 0.09 },
  { id: 'au-gst-10', label: 'Australia — GST on Expenses (10%)', taxType: 'GST on Expenses', rate: 0.10 },
  { id: 'uk-vat-20', label: 'UK — 20% (VAT on Expenses)', taxType: '20% (VAT on Expenses)', rate: 0.20 },
  { id: 'nz-gst-15', label: 'New Zealand — 15% GST on Expenses', taxType: '15% GST on Expenses', rate: 0.15 },
  { id: 'no-tax', label: 'Tax Exempt / No Tax (0%)', taxType: 'Tax Exempt', rate: 0 }
];

const MONTHS = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12
};

export function round2(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return NaN;
  const sign = n < 0 ? -1 : 1;
  return sign * Math.round((Math.abs(n) + Number.EPSILON) * 100) / 100;
}

function isValidCalendarDate(day, month, year) {
  if (!Number.isInteger(day) || !Number.isInteger(month) || !Number.isInteger(year)) return false;
  if (year < 1900 || year > 2199 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function normalizeDateToXero(raw) {
  if (raw == null) return { ok: false, normalized: '', wasConverted: false };
  const s = String(raw).trim();
  if (!s) return { ok: false, normalized: '', wasConverted: false };

  // DD/MM/YYYY
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    const year = Number(m[3]);
    if (!isValidCalendarDate(day, month, year)) {
      return { ok: false, normalized: s, wasConverted: false };
    }
    const normalized = `${pad2(day)}/${pad2(month)}/${year}`;
    return { ok: true, normalized, wasConverted: normalized !== s };
  }

  // YYYY-MM-DD or YYYY/MM/DD
  m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (!isValidCalendarDate(day, month, year)) {
      return { ok: false, normalized: s, wasConverted: false };
    }
    return { ok: true, normalized: `${pad2(day)}/${pad2(month)}/${year}`, wasConverted: true };
  }

  // DD-MM-YYYY
  m = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(s);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    const year = Number(m[3]);
    if (!isValidCalendarDate(day, month, year)) {
      return { ok: false, normalized: s, wasConverted: false };
    }
    return { ok: true, normalized: `${pad2(day)}/${pad2(month)}/${year}`, wasConverted: true };
  }

  // DD MMM YYYY (e.g. 15 Nov 2026 or 15-Nov-2026)
  m = /^(\d{1,2})[\s,-]+([A-Za-z]+)[\s,-]+(\d{4})$/.exec(s);
  if (m) {
    const day = Number(m[1]);
    const month = MONTHS[m[2].toLowerCase()];
    const year = Number(m[3]);
    if (!month || !isValidCalendarDate(day, month, year)) {
      return { ok: false, normalized: s, wasConverted: false };
    }
    return { ok: true, normalized: `${pad2(day)}/${pad2(month)}/${year}`, wasConverted: true };
  }

  return { ok: false, normalized: s, wasConverted: false };
}

function toFiniteNumber(val) {
  if (val === '' || val === null || val === undefined) return NaN;
  const cleaned = typeof val === 'string' ? val.replace(/,/g, '').trim() : val;
  if (cleaned === '') return NaN;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

export function validateInvoice(invoice) {
  const safe = invoice && typeof invoice === 'object' ? invoice : {};
  const lines = Array.isArray(safe.lines) ? safe.lines : [];
  const headerIssues = [];
  let errorCount = 0;
  let warnCount = 0;

  const pushHeaderIssue = (severity, field, code, message, fixValue = undefined) => {
    headerIssues.push({ severity, field, code, message, ...(fixValue !== undefined ? { fixValue } : {}) });
    if (severity === 'error') errorCount += 1;
    else if (severity === 'warn') warnCount += 1;
  };

  if (!String(safe.contactName ?? '').trim()) {
    pushHeaderIssue('error', 'contactName', 'missingField', 'Missing ContactName (supplier name required by Xero).');
  }
  if (!String(safe.invoiceNumber ?? '').trim()) {
    pushHeaderIssue('error', 'invoiceNumber', 'missingField', 'Missing InvoiceNumber.');
  }

  const invDateCheck = normalizeDateToXero(safe.invoiceDate);
  if (!String(safe.invoiceDate ?? '').trim()) {
    pushHeaderIssue('error', 'invoiceDate', 'missingField', 'Missing InvoiceDate.');
  } else if (!invDateCheck.ok) {
    pushHeaderIssue('error', 'invoiceDate', 'invalidDate', `Invalid InvoiceDate "${safe.invoiceDate}". Use DD/MM/YYYY.`);
  } else if (invDateCheck.wasConverted) {
    pushHeaderIssue('warn', 'invoiceDate', 'dateFormat', `InvoiceDate should be DD/MM/YYYY (${invDateCheck.normalized}).`, invDateCheck.normalized);
  }

  const dueDateCheck = normalizeDateToXero(safe.dueDate);
  if (!String(safe.dueDate ?? '').trim()) {
    pushHeaderIssue('error', 'dueDate', 'missingField', 'Missing DueDate.');
  } else if (!dueDateCheck.ok) {
    pushHeaderIssue('error', 'dueDate', 'invalidDate', `Invalid DueDate "${safe.dueDate}". Use DD/MM/YYYY.`);
  } else if (dueDateCheck.wasConverted) {
    pushHeaderIssue('warn', 'dueDate', 'dateFormat', `DueDate should be DD/MM/YYYY (${dueDateCheck.normalized}).`, dueDateCheck.normalized);
  }

  if (lines.length === 0) {
    pushHeaderIssue('error', 'lines', 'noLines', 'At least one line item is required.');
  }
  if (lines.length > 500) {
    pushHeaderIssue('warn', 'lines', 'batchCap', `Invoice has ${lines.length} lines; Xero CSV imports recommend <= 500 lines per file.`);
  }

  let rawSubtotal = 0;
  const lineAudits = lines.map((line, index) => {
    const issues = [];
    const qty = toFiniteNumber(line?.quantity);
    const unitAmount = toFiniteNumber(line?.unitAmount);
    const discountRaw = line?.discount === '' || line?.discount === null || line?.discount === undefined ? 0 : toFiniteNumber(line?.discount);
    const discount = Number.isFinite(discountRaw) ? discountRaw : 0;
    const lineTotal = toFiniteNumber(line?.lineTotal);

    const addIssue = (severity, code, field, message, fix = null) => {
      issues.push({ severity, code, field, message, fix });
      if (severity === 'error') errorCount += 1;
      else if (severity === 'warn') warnCount += 1;
    };

    if (!String(line?.description ?? '').trim()) {
      addIssue('error', 'missingField', 'description', 'Description is required.');
    }
    if (!String(line?.accountCode ?? '').trim()) {
      addIssue('error', 'missingField', 'accountCode', 'Missing AccountCode.');
    }
    if (!String(line?.taxType ?? '').trim()) {
      addIssue('error', 'missingField', 'taxType', 'Missing TaxType.');
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      addIssue('error', 'missingField', 'quantity', 'Quantity must be a positive number.');
    }
    if (!Number.isFinite(unitAmount)) {
      addIssue('error', 'missingField', 'unitAmount', 'UnitAmount must be a valid number.');
    }
    if (!Number.isFinite(discountRaw) || discount < 0 || discount > 100) {
      addIssue('error', 'invalidDiscount', 'discount', 'Discount must be between 0 and 100%.');
    }

    let expectedLineTotal = NaN;
    let diff = null;
    if (Number.isFinite(qty) && Number.isFinite(unitAmount) && discount >= 0 && discount <= 100) {
      expectedLineTotal = round2(qty * unitAmount * (1 - discount / 100));
      if (!Number.isFinite(lineTotal)) {
        addIssue(
          'error',
          'missingField',
          'lineTotal',
          `Missing LineTotal (expected ${expectedLineTotal.toFixed(2)}).`,
          { field: 'lineTotal', value: expectedLineTotal }
        );
      } else {
        diff = round2(lineTotal - expectedLineTotal);
        if (Math.abs(diff) > 0.01) {
          const factor = qty * (1 - discount / 100);
          const suggestedUnitAmount = factor > 0 ? round2(lineTotal / factor) : NaN;
          addIssue(
            'error',
            'lineMathError',
            'lineTotal',
            `Math mismatch: Qty x Unit (${expectedLineTotal.toFixed(2)}) != LineTotal (${lineTotal.toFixed(2)}), Δ ${diff > 0 ? '+' : ''}${diff.toFixed(2)}.`,
            Number.isFinite(suggestedUnitAmount) && Math.abs(round2(suggestedUnitAmount * factor) - lineTotal) <= 0.01
              ? { field: 'unitAmount', value: suggestedUnitAmount, altField: 'lineTotal', altValue: expectedLineTotal }
              : { field: 'lineTotal', value: expectedLineTotal }
          );
        }
      }
    }

    if (Number.isFinite(lineTotal)) {
      rawSubtotal += lineTotal;
    } else if (Number.isFinite(expectedLineTotal)) {
      rawSubtotal += expectedLineTotal;
    }

    if (typeof line?.confidence === 'number' && line.confidence < 0.85) {
      addIssue(
        'warn',
        'lowConfidence',
        'confidence',
        `Low extraction confidence (${Math.round(line.confidence * 100)}%). Verify against source PDF.`
      );
    }

    const hasError = issues.some((x) => x.severity === 'error');
    const hasWarn = issues.some((x) => x.severity === 'warn');

    return {
      index,
      status: hasError ? 'error' : hasWarn ? 'warn' : 'pass',
      expectedLineTotal: Number.isFinite(expectedLineTotal) ? expectedLineTotal : null,
      diff,
      issues
    };
  });

  const computedSubtotal = round2(rawSubtotal);
  const amountsAre = safe.amountsAre === 'inclusive' ? 'inclusive' : 'exclusive';
  const declaredSubtotal = toFiniteNumber(safe.declaredSubtotal);
  const declaredTax = toFiniteNumber(safe.declaredTax);
  const declaredTotal = toFiniteNumber(safe.declaredTotal);

  let subtotalDiff = null;
  let grandTotalDiff = null;
  let computedGrandTotal;

  if (amountsAre === 'inclusive') {
    computedGrandTotal = computedSubtotal;
    if (Number.isFinite(declaredTotal)) {
      grandTotalDiff = round2(computedGrandTotal - declaredTotal);
      if (Math.abs(grandTotalDiff) > 0.01) {
        pushHeaderIssue(
          'error',
          'declaredTotal',
          'grandTotalMismatch',
          `Tax-inclusive line sum (${computedGrandTotal.toFixed(2)}) != Declared Total (${declaredTotal.toFixed(2)}), Δ ${grandTotalDiff > 0 ? '+' : ''}${grandTotalDiff.toFixed(2)}.`
        );
      }
    } else {
      pushHeaderIssue('warn', 'declaredTotal', 'missingDeclaredTotal', 'Declared Grand Total not set; total reconciliation skipped.');
    }
  } else {
    if (Number.isFinite(declaredSubtotal)) {
      subtotalDiff = round2(computedSubtotal - declaredSubtotal);
      if (Math.abs(subtotalDiff) > 0.01) {
        pushHeaderIssue(
          'error',
          'declaredSubtotal',
          'subtotalMismatch',
          `Line sum (${computedSubtotal.toFixed(2)}) != Declared Subtotal (${declaredSubtotal.toFixed(2)}), Δ ${subtotalDiff > 0 ? '+' : ''}${subtotalDiff.toFixed(2)}.`
        );
      }
    } else {
      pushHeaderIssue('warn', 'declaredSubtotal', 'missingDeclaredSubtotal', 'Declared Subtotal not set; subtotal reconciliation skipped.');
    }

    computedGrandTotal = round2(computedSubtotal + (Number.isFinite(declaredTax) ? declaredTax : 0));
    if (Number.isFinite(declaredTotal)) {
      grandTotalDiff = round2(computedGrandTotal - declaredTotal);
      if (Math.abs(grandTotalDiff) > 0.01) {
        pushHeaderIssue(
          'error',
          'declaredTotal',
          'grandTotalMismatch',
          `Computed Grand Total (${computedGrandTotal.toFixed(2)}) != Declared Total (${declaredTotal.toFixed(2)}), Δ ${grandTotalDiff > 0 ? '+' : ''}${grandTotalDiff.toFixed(2)}.`
        );
      }
    } else {
      pushHeaderIssue('warn', 'declaredTotal', 'missingDeclaredTotal', 'Declared Grand Total not set; grand total reconciliation skipped.');
    }

    // Xero calculates tax per line item and rounds each line to 2 decimals; warn on small lump-sum rounding drift.
    if (Number.isFinite(declaredTax) && lines.length > 0) {
      let allRatesKnown = true;
      let perLineTaxSum = 0;
      for (const line of lines) {
        const tName = String(line?.taxType ?? '').trim().toLowerCase();
        const preset = TAX_PRESETS.find((p) => p.taxType.toLowerCase() === tName);
        const lineTotal = toFiniteNumber(line?.lineTotal);
        if (!preset || !Number.isFinite(lineTotal)) {
          allRatesKnown = false;
          break;
        }
        perLineTaxSum += round2(lineTotal * preset.rate);
      }
      if (allRatesKnown) {
        perLineTaxSum = round2(perLineTaxSum);
        const taxDiff = round2(perLineTaxSum - declaredTax);
        if (Math.abs(taxDiff) >= 0.01 && Math.abs(taxDiff) <= 0.5) {
          pushHeaderIssue(
            'warn',
            'declaredTax',
            'xeroTaxRounding',
            `Xero calculates tax per line (${perLineTaxSum.toFixed(2)}) vs PDF lump-sum tax (${declaredTax.toFixed(2)}), Δ ${taxDiff > 0 ? '+' : ''}${taxDiff.toFixed(2)}. Adjust tax rounding inside Xero Drafts if needed.`
          );
        }
      }
    }
  }

  const status = errorCount > 0 ? 'error' : warnCount > 0 ? 'warn' : 'pass';

  return {
    status,
    errorCount,
    warnCount,
    computedSubtotal,
    computedGrandTotal,
    subtotalDiff,
    grandTotalDiff,
    headerIssues,
    lineAudits,
    canExportCleanly: errorCount === 0
  };
}

export function csvEscape(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function fmtNum(val) {
  const n = toFiniteNumber(val);
  if (!Number.isFinite(n)) return '';
  return n.toFixed(2);
}

export function toXeroBillsCsv(invoice) {
  const safe = invoice && typeof invoice === 'object' ? invoice : {};
  const lines = Array.isArray(safe.lines) ? safe.lines : [];
  const rows = [XERO_BILL_HEADERS.map(csvEscape).join(',')];

  const invDate = normalizeDateToXero(safe.invoiceDate);
  const dueDate = normalizeDateToXero(safe.dueDate);

  for (const line of lines) {
    const discountVal = toFiniteNumber(line?.discount);
    const record = [
      safe.contactName ?? '',
      safe.emailAddress ?? '',
      safe.poAddressLine1 ?? '',
      safe.poAddressLine2 ?? '',
      safe.poAddressLine3 ?? '',
      safe.poAddressLine4 ?? '',
      safe.poCity ?? '',
      safe.poRegion ?? '',
      safe.poPostalCode ?? '',
      safe.poCountry ?? '',
      safe.invoiceNumber ?? '',
      safe.reference ?? '',
      invDate.ok ? invDate.normalized : (safe.invoiceDate ?? ''),
      dueDate.ok ? dueDate.normalized : (safe.dueDate ?? ''),
      line?.inventoryItemCode ?? '',
      line?.description ?? '',
      line?.quantity ?? '',
      fmtNum(line?.unitAmount),
      Number.isFinite(discountVal) && discountVal !== 0 ? discountVal : '',
      line?.accountCode ?? '',
      line?.taxType ?? '',
      line?.trackingName1 ?? safe.trackingName1 ?? '',
      line?.trackingOption1 ?? safe.trackingOption1 ?? '',
      line?.trackingName2 ?? safe.trackingName2 ?? '',
      line?.trackingOption2 ?? safe.trackingOption2 ?? '',
      safe.currency ?? '',
      safe.brandingTheme ?? ''
    ];
    rows.push(record.map(csvEscape).join(','));
  }

  return rows.join('\r\n');
}

export function toFlatExcelCsv(invoice) {
  const safe = invoice && typeof invoice === 'object' ? invoice : {};
  const lines = Array.isArray(safe.lines) ? safe.lines : [];
  const audit = validateInvoice(safe);

  const headers = [
    'ContactName',
    'InvoiceNumber',
    'Reference',
    'InvoiceDate',
    'DueDate',
    'Currency',
    'AmountsAre',
    'InventoryItemCode',
    'Description',
    'Quantity',
    'UnitAmount',
    'DiscountPct',
    'LineTotal',
    'ExpectedLineTotal',
    'AccountCode',
    'TaxType',
    'ConfidencePct',
    'AuditStatus',
    'AuditNotes'
  ];

  const rows = [headers.map(csvEscape).join(',')];
  const invDate = normalizeDateToXero(safe.invoiceDate);
  const dueDate = normalizeDateToXero(safe.dueDate);

  lines.forEach((line, idx) => {
    const la = audit.lineAudits[idx];
    const conf = typeof line?.confidence === 'number' ? Math.round(line.confidence * 100) : '';
    const notes = la?.issues?.map((x) => x.message).join(' | ') ?? '';
    const record = [
      safe.contactName ?? '',
      safe.invoiceNumber ?? '',
      safe.reference ?? '',
      invDate.ok ? invDate.normalized : (safe.invoiceDate ?? ''),
      dueDate.ok ? dueDate.normalized : (safe.dueDate ?? ''),
      safe.currency ?? '',
      safe.amountsAre === 'inclusive' ? 'Tax Inclusive' : 'Tax Exclusive',
      line?.inventoryItemCode ?? '',
      line?.description ?? '',
      line?.quantity ?? '',
      fmtNum(line?.unitAmount),
      line?.discount ?? 0,
      fmtNum(line?.lineTotal),
      la?.expectedLineTotal != null ? la.expectedLineTotal.toFixed(2) : '',
      line?.accountCode ?? '',
      line?.taxType ?? '',
      conf,
      la?.status ?? 'pass',
      notes
    ];
    rows.push(record.map(csvEscape).join(','));
  });

  return '\uFEFF' + rows.join('\r\n');
}
