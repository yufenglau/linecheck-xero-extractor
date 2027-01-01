import { normalizeDateToXero, round2 } from './xero.mjs';

export function getDemoInvoice() {
  return {
    contactName: 'Apex Precision Components Pte Ltd',
    emailAddress: 'billing@apexprecision.sg',
    poAddressLine1: '18 Tuas South Street 5',
    poAddressLine2: '#03-04',
    poAddressLine3: '',
    poAddressLine4: '',
    poCity: 'Singapore',
    poRegion: '',
    poPostalCode: '637794',
    poCountry: 'Singapore',
    invoiceNumber: 'INV-2026-08412',
    reference: 'PO-2026-1194',
    invoiceDate: '18/12/2026',
    dueDate: '17/01/2027',
    currency: 'SGD',
    amountsAre: 'exclusive',
    declaredSubtotal: 2045.00,
    declaredTax: 184.05,
    declaredTotal: 2229.05,
    lines: [
      {
        inventoryItemCode: 'SS304-M8-50',
        description: 'M8x50 Stainless Steel Hex Bolts (Box of 100)',
        quantity: 5,
        unitAmount: 24.00,
        discount: 0,
        lineTotal: 120.00,
        accountCode: '310',
        taxType: '9% GST on Expenses',
        confidence: 0.99
      },
      {
        inventoryItemCode: 'LNB-20-600',
        description: 'Linear Guide Rail 20mm x 600mm + Carriage Block',
        quantity: 4,
        unitAmount: 185.00,
        discount: 0,
        lineTotal: 740.00,
        accountCode: '310',
        taxType: '9% GST on Expenses',
        confidence: 0.98
      },
      {
        inventoryItemCode: 'PN-VALVE-52',
        description: '5/2-Way Pneumatic Solenoid Valve 24VDC',
        quantity: 10,
        unitAmount: 18.50,
        discount: 0,
        lineTotal: 155.00,
        accountCode: '310',
        taxType: '9% GST on Expenses',
        confidence: 0.81
      },
      {
        inventoryItemCode: 'PROX-M12-PNP',
        description: 'M12 Inductive Proximity Sensor PNP NO',
        quantity: 12,
        unitAmount: 32.50,
        discount: 0,
        lineTotal: 390.00,
        accountCode: '310',
        taxType: '9% GST on Expenses',
        confidence: 0.97
      },
      {
        inventoryItemCode: 'DIN-PSU-24V',
        description: '24VDC 10A DIN Rail Power Supply (Mean Well)',
        quantity: 6,
        unitAmount: 95.00,
        discount: 0,
        lineTotal: 570.00,
        accountCode: '',
        taxType: '9% GST on Expenses',
        confidence: 0.72
      },
      {
        inventoryItemCode: 'FRT-LOCAL',
        description: 'Tuas Industrial Express Delivery & Handling',
        quantity: 1,
        unitAmount: 70.00,
        discount: 0,
        lineTotal: 70.00,
        accountCode: '425',
        taxType: '9% GST on Expenses',
        confidence: 0.96
      }
    ]
  };
}

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

export function sanitizeGeminiModel(raw) {
  let s = String(raw ?? '').trim();
  // Strip surrounding single or double quotes
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  // Strip leading "models/" prefix (case-insensitive)
  s = s.replace(/^models\//i, '').trim();

  if (!s) return DEFAULT_GEMINI_MODEL;

  if (s.startsWith('AIza')) {
    throw Object.assign(
      new Error(`It looks like you pasted your Gemini API key into the Model field. Move the "AIza..." key into API Key and set Model to "${DEFAULT_GEMINI_MODEL}".`),
      { statusCode: 400 }
    );
  }

  if (!/^[a-zA-Z0-9._-]+$/.test(s)) {
    throw Object.assign(
      new Error(`Invalid Gemini model name "${s}". Use a model ID without spaces, slashes, or URLs (for example: "${DEFAULT_GEMINI_MODEL}").`),
      { statusCode: 400 }
    );
  }

  return s;
}

const CORP_SUFFIX_MAP = {
  PTE: 'Pte',
  LTD: 'Ltd',
  SDN: 'Sdn',
  BHD: 'Bhd',
  INC: 'Inc',
  CORP: 'Corp',
  CO: 'Co',
  PTY: 'Pty',
  GMBH: 'GmbH'
};

const KEEP_UPPER = new Set(['LLC', 'LLP', 'PLC']);
const MINOR_LOWER = new Set(['AND', 'OF', 'FOR', 'THE']);

export function normalizeContactName(raw) {
  const s = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!s) return '';
  // Leave mixed-case names untouched
  if (!/[A-Z]/.test(s) || /[a-z]/.test(s)) return s;

  const words = s.split(' ');
  return words.map((word, idx) => {
    const m = /^([A-Z0-9&/'()-]+?)([.,;:]*)$/.exec(word);
    if (!m) return word;
    const core = m[1];
    const punct = m[2];
    if (core === '&') return `&${punct}`;
    if (Object.prototype.hasOwnProperty.call(CORP_SUFFIX_MAP, core)) {
      return `${CORP_SUFFIX_MAP[core]}${punct}`;
    }
    if (KEEP_UPPER.has(core)) return `${core}${punct}`;
    if (MINOR_LOWER.has(core) && idx > 0) return `${core.toLowerCase()}${punct}`;
    // Preserve short 2-3 letter uppercase acronyms (e.g., PSB, IBM, ABB, CNC)
    if (/^[A-Z]{2,3}$/.test(core)) return `${core}${punct}`;
    return `${core[0]}${core.slice(1).toLowerCase()}${punct}`;
  }).join(' ');
}

const EXTRACTION_PROMPT = [
  'Extract this supplier invoice / bill / credit note into structured JSON.',
  'contactName MUST be the supplier/issuer (the company issuing the invoice, NEVER the billed customer/recipient in the Bill To block). Prefer the supplier\'s FULL LEGAL ENTITY NAME including corporate suffixes (e.g., Pte Ltd, Sdn Bhd, Ltd, LLC, Inc.) from the letterhead, GST/tax registration block, footer, or payment beneficiary section instead of a shortened brand logo (for example, extract "PSB Academy Pte Ltd" rather than "PSB Academy"). Use normal business Title Case rather than ALL CAPS.',
  'emailAddress, poAddressLine1..4, poCity, poRegion, poPostalCode, and poCountry MUST come strictly from the SUPPLIER/ISSUER (letterhead, footer, or seller block) — NEVER from the Bill To, Ship To, or customer block. Always populate the supplier postal address fields whenever the supplier address is printed on the document.',
  'Extract EVERY SINGLE line item across ALL pages, even when continuation pages omit column headers; never collapse, truncate, or summarize.',
  'NEVER extract "Subtotal Carried Forward", "Balance Brought Forward", "Page Subtotal", or "Continued" banner rows as line items.',
  'Map any part/product identifier column (Code, SKU, MPN, Part No., P/N, Item Code, Item No., Cat No.) directly into inventoryItemCode — do NOT prepend it onto description.',
  'If an item description wraps across multiple visual lines, merge it cleanly into one description string without inserting page headers or footers.',
  'If a line item has no Quantity column, set quantity to 1.',
  'Copy printed numbers verbatim — do NOT recalculate unit prices or line totals to make them agree, because downstream deterministic math checks rely on raw OCR values.',
  'Format invoiceDate and dueDate as DD/MM/YYYY.',
  'For amountsAre, output "inclusive" only if printed unit amounts/line totals explicitly include tax; otherwise output "exclusive".',
  'When amountsAre is "exclusive" and a table shows both before-tax (e.g. Amt B/F GST) and after-tax (e.g. Amt A/F GST) columns, set unitAmount and lineTotal to the PRE-TAX (before GST/VAT) amounts.',
  'For fixed-currency discounts or global invoice-level rebates (e.g. "$458.72 off $4,050.00" or "Less: Q4 Volume Rebate -$285.00" rather than a percentage), keep base lines at full pre-tax amounts and emit a SEPARATE negative line item (description: "Discount — <item>" or "Less: <rebate>", quantity: 1, unitAmount: -<amount>, discount: 0, lineTotal: -<amount>) so line totals reconcile to the exact cent in Xero.',
  'For CREDIT NOTES ("CREDIT NOTE", "Credit Memo", negative total), keep quantity positive (> 0), emit NEGATIVE unitAmount and NEGATIVE lineTotal for credited/returned items (while keeping any positive restocking/handling fee positive), and emit NEGATIVE declaredSubtotal, declaredTax, and declaredTotal.',
  'Set taxExempt=true for any line item explicitly marked 0%, Exempt, Zero-Rated, ZR, OS, or non-taxable; otherwise set taxExempt=false.',
  'For each line item, assign confidence between 0 and 1 reflecting how clearly legible the printed text and numbers are.',
  'Leave emailAddress, address fields, inventoryItemCode, or accountCode as empty strings if not present on the invoice.',
  'Use discount as a percentage number (0 to 100), defaulting to 0.'
].join(' ');

const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    contactName: { type: 'STRING' },
    emailAddress: { type: 'STRING' },
    poAddressLine1: { type: 'STRING' },
    poCity: { type: 'STRING' },
    poPostalCode: { type: 'STRING' },
    poCountry: { type: 'STRING' },
    invoiceNumber: { type: 'STRING' },
    reference: { type: 'STRING' },
    invoiceDate: { type: 'STRING' },
    dueDate: { type: 'STRING' },
    currency: { type: 'STRING' },
    amountsAre: { type: 'STRING', enum: ['exclusive', 'inclusive'] },
    declaredSubtotal: { type: 'NUMBER' },
    declaredTax: { type: 'NUMBER' },
    declaredTotal: { type: 'NUMBER' },
    lines: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          inventoryItemCode: { type: 'STRING' },
          description: { type: 'STRING' },
          quantity: { type: 'NUMBER' },
          unitAmount: { type: 'NUMBER' },
          discount: { type: 'NUMBER' },
          lineTotal: { type: 'NUMBER' },
          taxExempt: { type: 'BOOLEAN' },
          confidence: { type: 'NUMBER' }
        },
        required: ['description', 'quantity', 'unitAmount', 'lineTotal']
      }
    }
  },
  required: ['contactName', 'invoiceNumber', 'invoiceDate', 'declaredTotal', 'lines']
};

export function normalizeExtractedInvoice(raw, { defaultTaxType = '9% GST on Expenses', defaultAccountCode = '' } = {}) {
  const invDate = normalizeDateToXero(raw?.invoiceDate);
  const dueDate = normalizeDateToXero(raw?.dueDate);
  const lines = Array.isArray(raw?.lines) ? raw.lines : [];

  return {
    contactName: normalizeContactName(raw?.contactName),
    emailAddress: String(raw?.emailAddress ?? '').trim(),
    poAddressLine1: String(raw?.poAddressLine1 ?? '').trim(),
    poAddressLine2: String(raw?.poAddressLine2 ?? '').trim(),
    poAddressLine3: String(raw?.poAddressLine3 ?? '').trim(),
    poAddressLine4: String(raw?.poAddressLine4 ?? '').trim(),
    poCity: String(raw?.poCity ?? '').trim(),
    poRegion: String(raw?.poRegion ?? '').trim(),
    poPostalCode: String(raw?.poPostalCode ?? '').trim(),
    poCountry: String(raw?.poCountry ?? '').trim(),
    invoiceNumber: String(raw?.invoiceNumber ?? '').trim(),
    reference: String(raw?.reference ?? '').trim(),
    invoiceDate: invDate.ok ? invDate.normalized : String(raw?.invoiceDate ?? '').trim(),
    dueDate: dueDate.ok ? dueDate.normalized : (String(raw?.dueDate ?? '').trim() || (invDate.ok ? invDate.normalized : '')),
    currency: String(raw?.currency ?? '').trim().toUpperCase(),
    amountsAre: raw?.amountsAre === 'inclusive' ? 'inclusive' : 'exclusive',
    declaredSubtotal: raw?.declaredSubtotal !== null && raw?.declaredSubtotal !== undefined && raw?.declaredSubtotal !== '' && Number.isFinite(Number(raw?.declaredSubtotal)) ? round2(raw.declaredSubtotal) : null,
    declaredTax: raw?.declaredTax !== null && raw?.declaredTax !== undefined && raw?.declaredTax !== '' && Number.isFinite(Number(raw?.declaredTax)) ? round2(raw.declaredTax) : null,
    declaredTotal: raw?.declaredTotal !== null && raw?.declaredTotal !== undefined && raw?.declaredTotal !== '' && Number.isFinite(Number(raw?.declaredTotal)) ? round2(raw.declaredTotal) : null,
    lines: lines.map((line) => ({
      inventoryItemCode: String(line?.inventoryItemCode ?? '').trim(),
      description: String(line?.description ?? '').trim(),
      quantity: Number.isFinite(Number(line?.quantity)) ? Number(line.quantity) : '',
      unitAmount: Number.isFinite(Number(line?.unitAmount)) ? round2(line.unitAmount) : '',
      discount: Number.isFinite(Number(line?.discount)) ? Number(line.discount) : 0,
      lineTotal: Number.isFinite(Number(line?.lineTotal)) ? round2(line.lineTotal) : '',
      accountCode: String(line?.accountCode ?? defaultAccountCode ?? '').trim(),
      taxType: line?.taxExempt === true ? 'Tax Exempt' : String(line?.taxType ?? defaultTaxType ?? '').trim(),
      confidence: typeof line?.confidence === 'number' ? Math.max(0, Math.min(1, line.confidence)) : 0.9
    }))
  };
}

function stripJsonFences(text) {
  const s = String(text ?? '').trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(s);
  return fenced ? fenced[1].trim() : s;
}

export async function extractInvoiceWithGemini({
  base64Data,
  mimeType,
  apiKey,
  model = DEFAULT_GEMINI_MODEL,
  defaultTaxType = '9% GST on Expenses',
  defaultAccountCode = ''
}) {
  if (!apiKey) {
    throw Object.assign(
      new Error('Missing Gemini API key. Open API Settings and paste your key, or set GEMINI_API_KEY.'),
      { statusCode: 400 }
    );
  }
  const cleanModel = sanitizeGeminiModel(model);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    contents: [
      {
        parts: [
          {
            inline_data: {
              mime_type: mimeType,
              data: base64Data
            }
          },
          { text: EXTRACTION_PROMPT }
        ]
      }
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: GEMINI_RESPONSE_SCHEMA
    }
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw Object.assign(
      new Error(`Gemini API error (${res.status}, model: "${cleanModel}"): ${errText.slice(0, 300) || res.statusText}`),
      { statusCode: res.status >= 400 && res.status < 500 ? res.status : 502 }
    );
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new Error(`Gemini returned an empty response (model: "${cleanModel}"). Try another file or check API quota.`);
  }

  const parsed = JSON.parse(stripJsonFences(text));
  return normalizeExtractedInvoice(parsed, { defaultTaxType, defaultAccountCode });
}

export async function extractInvoiceWithOpenAI({
  base64Data,
  mimeType,
  apiKey,
  baseUrl = 'https://api.openai.com/v1',
  model = 'gpt-4o-mini',
  defaultTaxType = '9% GST on Expenses',
  defaultAccountCode = ''
}) {
  if (!apiKey) {
    throw new Error('Missing OpenAI-compatible API key. Open API Settings and enter your key.');
  }
  if (mimeType === 'application/pdf') {
    throw new Error(`OpenAI-compatible vision chat endpoints accept images (PNG/JPG/WEBP). For native PDF invoices, switch provider to Gemini (${DEFAULT_GEMINI_MODEL}).`);
  }

  const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const schemaHint = [
    EXTRACTION_PROMPT,
    'Return ONLY valid JSON with keys: contactName, emailAddress, poAddressLine1, poCity, poPostalCode, poCountry, invoiceNumber, reference, invoiceDate, dueDate, currency, amountsAre ("exclusive"|"inclusive"), declaredSubtotal, declaredTax, declaredTotal, lines (array of {inventoryItemCode, description, quantity, unitAmount, discount, lineTotal, confidence}).'
  ].join(' ');

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: schemaHint },
            {
              type: 'image_url',
              image_url: { url: `data:${mimeType};base64,${base64Data}` }
            }
          ]
        }
      ]
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`OpenAI-compatible API error (${res.status}): ${errText.slice(0, 300) || res.statusText}`);
  }

  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('Provider returned an empty response.');
  }

  const parsed = JSON.parse(stripJsonFences(content));
  return normalizeExtractedInvoice(parsed, { defaultTaxType, defaultAccountCode });
}
