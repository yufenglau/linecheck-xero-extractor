import {
  TAX_PRESETS,
  validateInvoice,
  toXeroBillsCsv,
  toFlatExcelCsv,
  round2
} from '/lib/xero.mjs';

const SUPPLIER_MEMORY_KEY = 'linecheck_supplier_defaults_v1';
const SESSION_API_KEY = 'linecheck_session_api_key';

const state = {
  invoice: createEmptyInvoice(),
  audit: null,
  file: null, // { name, mimeType, base64Data, size }
  previewObjectUrl: null,
  hasEnvGeminiKey: false,
  samples: [],
  credits: null
};

function createEmptyInvoice() {
  return {
    contactName: '',
    emailAddress: '',
    poAddressLine1: '',
    poAddressLine2: '',
    poAddressLine3: '',
    poAddressLine4: '',
    poCity: '',
    poRegion: '',
    poPostalCode: '',
    poCountry: '',
    invoiceNumber: '',
    reference: '',
    invoiceDate: '',
    dueDate: '',
    currency: 'SGD',
    amountsAre: 'exclusive',
    declaredSubtotal: null,
    declaredTax: 0,
    declaredTotal: null,
    lines: []
  };
}

const el = (id) => document.getElementById(id);

function showToast(msg, type = 'info') {
  const banner = el('toastBanner');
  banner.textContent = msg;
  banner.className = `toast toast-${type}`;
  banner.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => banner.classList.add('hidden'), 5000);
}

function normalizeSupplierKey(name) {
  return String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function loadSupplierMemory() {
  try {
    return JSON.parse(localStorage.getItem(SUPPLIER_MEMORY_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function saveSupplierMemory(map) {
  localStorage.setItem(SUPPLIER_MEMORY_KEY, JSON.stringify(map));
}

function applySupplierDefaultsIfRemembered(invoice) {
  const key = normalizeSupplierKey(invoice?.contactName);
  if (!key) return false;
  const mem = loadSupplierMemory();
  const saved = mem[key];
  if (!saved) return false;
  let applied = 0;
  for (const line of invoice.lines || []) {
    if (!String(line.accountCode ?? '').trim() && saved.accountCode) {
      line.accountCode = saved.accountCode;
      applied += 1;
    }
    if (!String(line.taxType ?? '').trim() && saved.taxType) {
      line.taxType = saved.taxType;
      applied += 1;
    }
  }
  if (applied > 0) {
    el('memoryStatus').textContent = `Applied saved defaults (${saved.accountCode || '-'} / ${saved.taxType || '-'})`;
  }
  return applied > 0;
}

function populateTaxPresets() {
  const sel = el('taxPresetSelect');
  sel.innerHTML = '';
  for (const preset of TAX_PRESETS) {
    const opt = document.createElement('option');
    opt.value = preset.taxType;
    opt.textContent = preset.label;
    sel.appendChild(opt);
  }
}

function setPreviewFromUrl(url, mimeType, label) {
  if (state.previewObjectUrl) {
    URL.revokeObjectURL(state.previewObjectUrl);
    state.previewObjectUrl = null;
  }
  el('dropzonePrompt').classList.add('hidden');
  const pdf = el('pdfPreview');
  const img = el('imgPreview');
  if (mimeType === 'application/pdf') {
    img.classList.add('hidden');
    pdf.src = url;
    pdf.classList.remove('hidden');
  } else {
    pdf.classList.add('hidden');
    img.src = url;
    img.classList.remove('hidden');
  }
  el('fileMeta').textContent = label;
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

function inferMimeType(file) {
  if (file.type) return file.type;
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return '';
}

async function handleSelectedFile(file) {
  const mimeType = inferMimeType(file);
  const allowed = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);
  if (!allowed.has(mimeType)) {
    showToast(`Unsupported file type "${file.name}". Use PDF, PNG, JPG, or WEBP.`, 'error');
    return;
  }
  if (file.size > 18 * 1024 * 1024) {
    showToast('File exceeds 18 MB limit for inline extraction.', 'error');
    return;
  }
  const base64Data = await readFileAsBase64(file);
  state.file = { name: file.name, mimeType, base64Data, size: file.size };

  const objUrl = URL.createObjectURL(file);
  setPreviewFromUrl(objUrl, mimeType, `${file.name} (${(file.size / 1024).toFixed(0)} KB)`);
  state.previewObjectUrl = objUrl;

  el('extractBtn').disabled = false;
  el('extractStatus').textContent = 'Ready to extract. Review API Settings if needed.';
}

function syncHeaderInputs() {
  const inv = state.invoice;
  el('contactName').value = inv.contactName ?? '';
  el('invoiceNumber').value = inv.invoiceNumber ?? '';
  el('reference').value = inv.reference ?? '';
  el('invoiceDate').value = inv.invoiceDate ?? '';
  el('dueDate').value = inv.dueDate ?? '';
  el('currency').value = inv.currency ?? '';
  el('amountsAre').value = inv.amountsAre === 'inclusive' ? 'inclusive' : 'exclusive';
  el('declaredSubtotal').value = inv.declaredSubtotal ?? '';
  el('declaredTax').value = inv.declaredTax ?? '';
  el('declaredTotal').value = inv.declaredTotal ?? '';

  const key = normalizeSupplierKey(inv.contactName);
  const mem = loadSupplierMemory();
  if (key && mem[key]) {
    el('memoryStatus').textContent = `Saved: ${mem[key].accountCode || '-'} / ${mem[key].taxType || '-'}`;
  } else {
    el('memoryStatus').textContent = '';
  }
}

function formatMoney(n) {
  const num = Number(n);
  return Number.isFinite(num) ? num.toFixed(2) : '0.00';
}

function renderAuditAndLines() {
  const audit = validateInvoice(state.invoice);
  state.audit = audit;

  // Reconciliation metrics
  const subEl = el('metricComputedSub');
  subEl.textContent = formatMoney(audit.computedSubtotal);
  subEl.className = 'metric-value mono';
  if (audit.subtotalDiff !== null) {
    const ok = Math.abs(audit.subtotalDiff) <= 0.01;
    subEl.classList.add(ok ? 'is-pass' : 'is-error');
    el('metricSubDelta').textContent = ok
      ? `Matches (${formatMoney(state.invoice.declaredSubtotal)})`
      : `Δ ${audit.subtotalDiff > 0 ? '+' : ''}${formatMoney(audit.subtotalDiff)} vs ${formatMoney(state.invoice.declaredSubtotal)}`;
  } else {
    el('metricSubDelta').textContent = state.invoice.amountsAre === 'inclusive' ? 'Tax-inclusive lines' : 'No declared subtotal';
  }

  el('metricTax').textContent = formatMoney(state.invoice.declaredTax);
  el('metricAmountsAre').textContent = state.invoice.amountsAre === 'inclusive' ? 'Tax Inclusive' : 'Tax Exclusive';

  const totEl = el('metricComputedTotal');
  totEl.textContent = formatMoney(audit.computedGrandTotal);
  totEl.className = 'metric-value mono';
  if (audit.grandTotalDiff !== null) {
    const ok = Math.abs(audit.grandTotalDiff) <= 0.01;
    totEl.classList.add(ok ? 'is-pass' : 'is-error');
    el('metricTotalDelta').textContent = ok
      ? `Matches (${formatMoney(state.invoice.declaredTotal)})`
      : `Δ ${audit.grandTotalDiff > 0 ? '+' : ''}${formatMoney(audit.grandTotalDiff)} vs ${formatMoney(state.invoice.declaredTotal)}`;
  } else {
    el('metricTotalDelta').textContent = 'No declared total';
  }

  const errEl = el('metricErrors');
  errEl.textContent = String(audit.errorCount);
  errEl.className = `metric-value mono ${audit.errorCount > 0 ? 'is-error' : 'is-pass'}`;

  const warnEl = el('metricWarnings');
  warnEl.textContent = String(audit.warnCount);
  warnEl.className = `metric-value mono ${audit.warnCount > 0 ? 'is-warn' : ''}`;

  const pill = el('statusPill');
  if (audit.status === 'error') {
    pill.textContent = `${audit.errorCount} Error${audit.errorCount === 1 ? '' : 's'}`;
    pill.className = 'pill pill-error';
  } else if (audit.status === 'warn') {
    pill.textContent = `Review (${audit.warnCount})`;
    pill.className = 'pill pill-warn';
  } else {
    pill.textContent = 'Xero Ready';
    pill.className = 'pill pill-pass';
  }

  const hintEl = el('exportHint');
  if (hintEl) {
    if (state.invoice.amountsAre === 'inclusive') {
      hintEl.textContent = 'Xero -> Business -> Bills to pay -> Import — IMPORTANT: choose "Tax Inclusive" during upload!';
      hintEl.classList.add('export-hint-warn');
    } else {
      hintEl.textContent = 'Xero -> Business -> Bills to pay -> Import (choose "Tax Exclusive", lands safely in Drafts)';
      hintEl.classList.remove('export-hint-warn');
    }
  }

  // Header issues
  const headerBox = el('headerIssuesBox');
  headerBox.innerHTML = '';
  if (audit.headerIssues.length > 0) {
    headerBox.classList.remove('hidden');
    for (const issue of audit.headerIssues) {
      const row = document.createElement('div');
      row.className = `issue-row ${issue.severity === 'error' ? 'issue-error' : 'issue-warn'}`;
      const span = document.createElement('span');
      span.textContent = issue.message;
      row.appendChild(span);

      if (issue.fixValue !== undefined) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-fix';
        btn.textContent = `Fix -> ${issue.fixValue}`;
        btn.addEventListener('click', () => {
          state.invoice[issue.field] = issue.fixValue;
          syncHeaderInputs();
          renderAuditAndLines();
        });
        row.appendChild(btn);
      }
      headerBox.appendChild(row);
    }
  } else {
    headerBox.classList.add('hidden');
  }

  // Lines table
  el('lineCount').textContent = String(state.invoice.lines.length);
  const tbody = el('linesTbody');
  const activeTag = document.activeElement?.dataset?.cellKey || null;
  const activeSelStart = document.activeElement?.selectionStart ?? null;

  tbody.innerHTML = '';
  state.invoice.lines.forEach((line, idx) => {
    const la = audit.lineAudits[idx];
    const tr = document.createElement('tr');
    if (la.status === 'error') tr.className = 'row-error';
    else if (la.status === 'warn') tr.className = 'row-warn';

    const errorFields = new Set(la.issues.filter((x) => x.severity === 'error').map((x) => x.field));

    const makeCellInput = (field, { type = 'text', extraClass = '', parseNum = false, step = 'any' } = {}) => {
      const td = document.createElement('td');
      if (extraClass) td.className = extraClass;
      const input = document.createElement('input');
      input.type = type;
      if (type === 'number') input.step = step;
      input.value = line[field] ?? '';
      input.dataset.cellKey = `${idx}:${field}`;
      if (extraClass.includes('mono') || type === 'number') input.classList.add('mono');
      if (errorFields.has(field)) input.classList.add('cell-error');
      input.addEventListener('input', () => {
        if (parseNum) {
          line[field] = input.value === '' ? '' : Number(input.value);
        } else {
          line[field] = input.value;
        }
        renderAuditAndLines();
      });
      td.appendChild(input);
      return td;
    };

    const tdIdx = document.createElement('td');
    tdIdx.className = 'col-idx mono';
    tdIdx.textContent = String(idx + 1);
    tr.appendChild(tdIdx);

    tr.appendChild(makeCellInput('inventoryItemCode', { extraClass: 'col-code mono' }));
    tr.appendChild(makeCellInput('description', { extraClass: 'col-desc' }));
    tr.appendChild(makeCellInput('quantity', { type: 'number', extraClass: 'col-num mono', parseNum: true, step: 'any' }));
    tr.appendChild(makeCellInput('unitAmount', { type: 'number', extraClass: 'col-num mono', parseNum: true, step: '0.01' }));
    tr.appendChild(makeCellInput('discount', { type: 'number', extraClass: 'col-num mono', parseNum: true, step: '0.01' }));
    tr.appendChild(makeCellInput('lineTotal', { type: 'number', extraClass: 'col-num mono', parseNum: true, step: '0.01' }));
    tr.appendChild(makeCellInput('accountCode', { extraClass: 'col-acct mono' }));
    tr.appendChild(makeCellInput('taxType', { extraClass: 'col-tax' }));

    // Audit column
    const tdAudit = document.createElement('td');
    tdAudit.className = 'col-audit';
    const wrap = document.createElement('div');
    wrap.className = 'audit-cell';

    const tag = document.createElement('span');
    if (la.status === 'pass') {
      tag.className = 'audit-tag audit-tag-pass';
      tag.textContent = 'PASS';
    } else if (la.status === 'warn') {
      tag.className = 'audit-tag audit-tag-warn';
      tag.textContent = 'WARN';
    } else {
      tag.className = 'audit-tag audit-tag-error';
      tag.textContent = 'ERROR';
    }
    wrap.appendChild(tag);

    for (const issue of la.issues) {
      const m = document.createElement('div');
      m.className = issue.severity === 'error' ? 'audit-msg' : 'audit-msg audit-msg-warn';
      m.textContent = issue.message;
      wrap.appendChild(m);

      if (issue.fix) {
        const fixRow = document.createElement('div');
        fixRow.style.display = 'flex';
        fixRow.style.gap = '4px';
        fixRow.style.flexWrap = 'wrap';

        const fixBtn = document.createElement('button');
        fixBtn.type = 'button';
        fixBtn.className = 'btn-fix';
        fixBtn.textContent = `Set ${issue.fix.field}=${Number(issue.fix.value).toFixed(2)}`;
        fixBtn.addEventListener('click', () => {
          line[issue.fix.field] = round2(issue.fix.value);
          renderAuditAndLines();
        });
        fixRow.appendChild(fixBtn);

        if (issue.fix.altField) {
          const altBtn = document.createElement('button');
          altBtn.type = 'button';
          altBtn.className = 'btn-fix';
          altBtn.textContent = `Set ${issue.fix.altField}=${Number(issue.fix.altValue).toFixed(2)}`;
          altBtn.addEventListener('click', () => {
            line[issue.fix.altField] = round2(issue.fix.altValue);
            renderAuditAndLines();
          });
          fixRow.appendChild(altBtn);
        }
        wrap.appendChild(fixRow);
      }
    }

    tdAudit.appendChild(wrap);
    tr.appendChild(tdAudit);

    // Delete column
    const tdDel = document.createElement('td');
    tdDel.className = 'col-del';
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-del';
    delBtn.title = 'Remove row';
    delBtn.textContent = '×';
    delBtn.addEventListener('click', () => {
      state.invoice.lines.splice(idx, 1);
      renderAuditAndLines();
    });
    tdDel.appendChild(delBtn);
    tr.appendChild(tdDel);

    tbody.appendChild(tr);
  });

  if (activeTag) {
    const restored = tbody.querySelector(`[data-cell-key="${activeTag}"]`);
    if (restored) {
      restored.focus();
      if (activeSelStart !== null && restored.type === 'text') {
        try {
          restored.setSelectionRange(activeSelStart, activeSelStart);
        } catch {
          // ignore selection errors
        }
      }
    }
  }
}

async function loadDemo() {
  try {
    const res = await fetch('/api/demo');
    if (!res.ok) throw new Error('Failed to load demo invoice.');
    const data = await res.json();
    state.invoice = data.invoice;
    applySupplierDefaultsIfRemembered(state.invoice);
    state.file = null;
    el('groundTruthBox').classList.add('hidden');
    el('extractBtn').disabled = true;
    el('extractStatus').textContent = 'Demo loaded: Line 3 has a simulated OCR error (18.50 vs true 15.50) and Line 5 is missing AccountCode.';
    setPreviewFromUrl(data.pdfUrl, 'application/pdf', 'sample-invoice.pdf (Demo)');
    syncHeaderInputs();
    renderAuditAndLines();
    showToast('Demo invoice loaded — check the red/amber audit catches in Lines 3 and 5.', 'info');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function loadSelectedSample() {
  const id = el('sampleSelect').value;
  const sample = state.samples.find((s) => s.id === id);
  if (!sample) {
    showToast('Pick a stress-test sample PDF first.', 'info');
    return;
  }
  try {
    const res = await fetch(sample.pdfUrl);
    if (!res.ok) throw new Error(`Failed to fetch sample PDF (${res.status}).`);
    const buf = await res.arrayBuffer();
    const base64Data = arrayBufferToBase64(buf);
    const filename = sample.pdfUrl.split('/').pop() || 'sample.pdf';

    state.file = { name: filename, mimeType: 'application/pdf', base64Data, size: buf.byteLength };
    setPreviewFromUrl(sample.pdfUrl, 'application/pdf', `${filename} (${(buf.byteLength / 1024).toFixed(0)} KB)`);

    // Show expected ground truth for direct comparison against AI output
    const exp = sample.expected;
    const subStr = exp.declaredSubtotal === null ? 'N/A (inclusive)' : Number(exp.declaredSubtotal).toFixed(2);
    const gt = el('groundTruthBox');
    gt.innerHTML =
      `<strong>${sample.badge}</strong> — ${sample.description}` +
      `<div class="ground-truth-meta">Ground Truth: ${exp.lineCount} lines | ${exp.contactName} | ${exp.invoiceNumber} | ${exp.invoiceDate} -> ${exp.dueDate} | ${exp.currency} (${exp.amountsAre}) | Sub: ${subStr} | Tax: ${Number(exp.declaredTax).toFixed(2)} | Total: ${Number(exp.declaredTotal).toFixed(2)}${exp.lineByLineGst !== null ? ` (Per-line GST: ${Number(exp.lineByLineGst).toFixed(2)})` : ''}</div>`;
    gt.classList.remove('hidden');

    // Reset right table to clean slate for fair extraction check
    state.invoice = createEmptyInvoice();
    syncHeaderInputs();
    renderAuditAndLines();

    el('extractBtn').disabled = false;
    el('extractStatus').textContent = `Loaded "${sample.title}". Click Extract with AI to stress-test.`;
    showToast(`Stress-test PDF ready — click "Extract with AI" and compare against the blue Ground Truth bar.`, 'info');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function runExtraction() {
  if (!state.file) {
    showToast('Upload a PDF or image first.', 'error');
    return;
  }
  const provider = el('providerSelect').value;
  const apiKey = el('apiKeyInput').value.trim();
  const model = el('modelInput').value.trim();
  const baseUrl = el('baseUrlInput').value.trim();

  if (!apiKey && !(provider === 'gemini' && state.hasEnvGeminiKey)) {
    el('settingsPanel').classList.remove('hidden');
    showToast('Enter your API key in API Settings (stored in sessionStorage only).', 'error');
    el('apiKeyInput').focus();
    return;
  }

  el('extractBtn').disabled = true;
  const activeModel = model || (provider === 'openai' ? 'gpt-4o-mini' : 'gemini-3.5-flash-lite');
  el('extractStatus').textContent = `Extracting with ${activeModel} in memory...`;
  try {
    const res = await fetch('/api/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider,
        apiKey,
        baseUrl,
        model,
        mimeType: state.file.mimeType,
        base64Data: state.file.base64Data,
        defaultTaxType: el('taxPresetSelect').value,
        defaultAccountCode: el('defaultAccountInput').value.trim()
      })
    });
    const data = await res.json();
    if (!res.ok) {
      if (res.status === 402) {
        if (data?.balance) updateCreditsUI({ ...state.credits, ...data.balance, hostedEnabled: true });
        el('creditsModal').classList.remove('hidden');
      } else if (res.status === 400 || res.status === 401 || res.status === 403) {
        el('settingsPanel').classList.remove('hidden');
      }
      throw new Error(data?.error || `Extraction failed (${res.status}).`);
    }

    if (data?.credits) {
      updateCreditsUI({ ...state.credits, ...data.credits, hostedEnabled: state.hasEnvGeminiKey });
    }

    state.invoice = data.invoice;
    applySupplierDefaultsIfRemembered(state.invoice);
    syncHeaderInputs();
    renderAuditAndLines();
    el('extractStatus').textContent = `Extracted ${data.invoice.lines.length} lines in ${(data.meta.durationMs / 1000).toFixed(1)}s (${data.meta.model}, zero-retention).`;
    showToast(`Extraction complete (${data.invoice.lines.length} line items).`, data.audit.errorCount > 0 ? 'info' : 'success');
  } catch (err) {
    el('extractStatus').textContent = `Error: ${err.message}`;
    showToast(err.message, 'error');
  } finally {
    el('extractBtn').disabled = false;
  }
}

function triggerDownload(filename, csvContent) {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function safeName(s) {
  return String(s ?? '').trim().replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'invoice';
}

function confirmExportIfErrors() {
  if (!state.audit || state.audit.errorCount === 0) return true;
  return window.confirm(
    `There are still ${state.audit.errorCount} audit error(s). Exporting now may fail Xero import or carry math mismatches.\n\nExport anyway?`
  );
}

function bindHeaderInputs() {
  const textFields = ['contactName', 'invoiceNumber', 'reference', 'invoiceDate', 'dueDate', 'currency'];
  for (const id of textFields) {
    el(id).addEventListener('input', () => {
      state.invoice[id] = el(id).value;
      renderAuditAndLines();
    });
  }
  el('amountsAre').addEventListener('change', () => {
    state.invoice.amountsAre = el('amountsAre').value;
    renderAuditAndLines();
  });
  for (const id of ['declaredSubtotal', 'declaredTax', 'declaredTotal']) {
    el(id).addEventListener('input', () => {
      const v = el(id).value;
      state.invoice[id] = v === '' ? null : Number(v);
      renderAuditAndLines();
    });
  }
}

function updateCreditsUI(info) {
  state.credits = info;
  const pill = el('creditsPillBtn');
  const summary = el('creditsModalSummary');
  if (info?.hostedEnabled) {
    const free = info.freeRemaining ?? 0;
    const paid = info.paidCredits ?? 0;
    if (paid > 0 && free > 0) pill.textContent = `${free} Free + ${paid} Paid`;
    else if (paid > 0) pill.textContent = `${paid} Credits`;
    else pill.textContent = `${free} Free Left`;
    summary.textContent = `Current balance: ${free} free trial + ${paid} paid credit(s). Multi-line invoices always cost 1 credit total.`;
  } else {
    pill.textContent = 'BYOK Mode';
    summary.textContent = 'Running in local BYOK mode (no server GEMINI_API_KEY). Paste your own key in API Settings or redeem a promo code when hosted.';
  }

  const setupCheckoutBtn = (id, url, label) => {
    const btn = el(id);
    if (url) {
      btn.href = url;
      btn.classList.remove('is-disabled');
      btn.textContent = label;
    } else {
      btn.href = '#';
      btn.classList.add('is-disabled');
      btn.textContent = `${label} (Configure Checkout URL)`;
    }
  };
  setupCheckoutBtn('buy100Btn', info?.checkoutUrl100, 'Buy 100 Credits — $9');
  setupCheckoutBtn('buy500Btn', info?.checkoutUrl500, 'Buy 500 Credits — $29');
}

async function fetchCredits() {
  try {
    const res = await fetch('/api/credits');
    if (res.ok) {
      const data = await res.json();
      updateCreditsUI(data);
    }
  } catch {
    // ignore
  }
}

async function redeemLicenseKeyFromUi() {
  const input = el('licenseKeyInput');
  const status = el('redeemStatus');
  const licenseKey = input.value.trim();
  if (!licenseKey) {
    status.textContent = 'Paste a license key or promo code first.';
    return;
  }
  el('redeemKeyBtn').disabled = true;
  status.textContent = 'Activating...';
  try {
    const res = await fetch('/api/credits/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ licenseKey })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || 'Could not redeem key.');
    input.value = '';
    updateCreditsUI({ ...state.credits, ...data.balance });
    status.textContent = `Added ${data.addedCredits} credits!`;
    showToast(`Redeemed +${data.addedCredits} invoice credits.`, 'success');
  } catch (err) {
    status.textContent = err.message;
  } finally {
    el('redeemKeyBtn').disabled = false;
  }
}

async function submitFeedbackFromUi() {
  const category = el('feedbackCategory').value;
  const msgEl = el('feedbackMessage');
  const status = el('feedbackStatus');
  const message = msgEl.value.trim();
  if (message.length < 3) {
    status.textContent = 'Please enter at least a few words.';
    return;
  }
  el('submitFeedbackBtn').disabled = true;
  status.textContent = 'Sending...';
  try {
    const res = await fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category, message })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || 'Failed to send feedback.');
    msgEl.value = '';
    status.textContent = 'Thanks — feedback received.';
    showToast('Feedback sent. Thank you!', 'success');
    setTimeout(() => {
      el('feedbackModal').classList.add('hidden');
      status.textContent = '';
    }, 900);
  } catch (err) {
    status.textContent = err.message;
  } finally {
    el('submitFeedbackBtn').disabled = false;
  }
}

async function init() {
  populateTaxPresets();
  bindHeaderInputs();

  // Restore session-only API key
  const savedKey = sessionStorage.getItem(SESSION_API_KEY);
  if (savedKey) el('apiKeyInput').value = savedKey;
  el('apiKeyInput').addEventListener('input', () => {
    sessionStorage.setItem(SESSION_API_KEY, el('apiKeyInput').value);
  });

  // Provider toggle
  el('providerSelect').addEventListener('change', () => {
    const isOpenAI = el('providerSelect').value === 'openai';
    el('baseUrlField').classList.toggle('hidden', !isOpenAI);
    el('modelInput').value = isOpenAI ? 'gpt-4o-mini' : 'gemini-3.5-flash-lite';
    if (isOpenAI) {
      el('modelInput').removeAttribute('list');
    } else {
      el('modelInput').setAttribute('list', 'geminiModelList');
    }
  });

  el('toggleSettingsBtn').addEventListener('click', () => {
    el('settingsPanel').classList.toggle('hidden');
  });

  // Modals: Credits & Feedback
  const openCredits = () => el('creditsModal').classList.remove('hidden');
  const closeCredits = () => el('creditsModal').classList.add('hidden');
  el('creditsPillBtn').addEventListener('click', openCredits);
  el('openPricingBtn').addEventListener('click', openCredits);
  el('footerCreditsBtn').addEventListener('click', openCredits);
  el('closeCreditsModalBtn').addEventListener('click', closeCredits);
  el('creditsModal').addEventListener('click', (e) => {
    if (e.target === el('creditsModal')) closeCredits();
  });
  el('redeemKeyBtn').addEventListener('click', redeemLicenseKeyFromUi);

  const openFeedback = () => el('feedbackModal').classList.remove('hidden');
  const closeFeedback = () => el('feedbackModal').classList.add('hidden');
  el('openFeedbackBtn').addEventListener('click', openFeedback);
  el('closeFeedbackModalBtn').addEventListener('click', closeFeedback);
  el('feedbackModal').addEventListener('click', (e) => {
    if (e.target === el('feedbackModal')) closeFeedback();
  });
  el('submitFeedbackBtn').addEventListener('click', submitFeedbackFromUi);

  el('loadDemoBtn').addEventListener('click', loadDemo);
  el('dropzoneDemoBtn').addEventListener('click', loadDemo);
  el('loadSampleBtn').addEventListener('click', loadSelectedSample);
  el('extractBtn').addEventListener('click', runExtraction);

  el('fileInput').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleSelectedFile(file);
  });

  // Drag & drop
  const dz = el('dropzone');
  ['dragenter', 'dragover'].forEach((evt) => {
    dz.addEventListener(evt, (e) => {
      e.preventDefault();
      dz.classList.add('dragover');
    });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    dz.addEventListener(evt, (e) => {
      e.preventDefault();
      dz.classList.remove('dragover');
    });
  });
  dz.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) handleSelectedFile(file);
  });

  // Bulk apply controls
  el('applyTaxAllBtn').addEventListener('click', () => {
    const taxType = el('taxPresetSelect').value;
    for (const line of state.invoice.lines) line.taxType = taxType;
    renderAuditAndLines();
    showToast(`Applied TaxType "${taxType}" to all rows.`, 'success');
  });

  el('applyAccountAllBtn').addEventListener('click', () => {
    const acct = el('defaultAccountInput').value.trim();
    if (!acct) {
      showToast('Enter an AccountCode (e.g. 310) first.', 'error');
      return;
    }
    for (const line of state.invoice.lines) line.accountCode = acct;
    renderAuditAndLines();
    showToast(`Applied AccountCode "${acct}" to all rows.`, 'success');
  });

  // Supplier memory
  el('saveSupplierBtn').addEventListener('click', () => {
    const key = normalizeSupplierKey(state.invoice.contactName);
    if (!key) {
      showToast('Enter ContactName before saving supplier defaults.', 'error');
      return;
    }
    const firstAcct = state.invoice.lines.find((l) => String(l.accountCode ?? '').trim())?.accountCode || el('defaultAccountInput').value.trim();
    const firstTax = state.invoice.lines.find((l) => String(l.taxType ?? '').trim())?.taxType || el('taxPresetSelect').value;
    const mem = loadSupplierMemory();
    mem[key] = { accountCode: firstAcct, taxType: firstTax, updatedAt: new Date().toISOString() };
    saveSupplierMemory(mem);
    el('memoryStatus').textContent = `Saved: ${firstAcct || '-'} / ${firstTax || '-'}`;
    showToast(`Remembered defaults for "${state.invoice.contactName}".`, 'success');
  });

  // Add row
  el('addRowBtn').addEventListener('click', () => {
    state.invoice.lines.push({
      inventoryItemCode: '',
      description: '',
      quantity: 1,
      unitAmount: 0,
      discount: 0,
      lineTotal: 0,
      accountCode: el('defaultAccountInput').value.trim(),
      taxType: el('taxPresetSelect').value,
      confidence: 1
    });
    renderAuditAndLines();
  });

  // Export buttons
  el('exportXeroBtn').addEventListener('click', () => {
    if (!confirmExportIfErrors()) return;
    const csv = toXeroBillsCsv(state.invoice);
    triggerDownload(`xero-bill-${safeName(state.invoice.invoiceNumber)}.csv`, csv);
    const taxModeMsg = state.invoice.amountsAre === 'inclusive'
      ? 'IMPORTANT: select "Tax Inclusive" when uploading to Xero!'
      : 'select "Tax Exclusive" when uploading to Xero Drafts.';
    showToast(`Downloaded Xero Bills CSV — ${taxModeMsg}`, state.invoice.amountsAre === 'inclusive' ? 'info' : 'success');
  });

  el('exportExcelBtn').addEventListener('click', () => {
    const csv = toFlatExcelCsv(state.invoice);
    triggerDownload(`linecheck-${safeName(state.invoice.invoiceNumber)}-audit.csv`, csv);
    showToast('Downloaded UTF-8 Excel audit CSV.', 'success');
  });

  el('copyXeroBtn').addEventListener('click', async () => {
    if (!confirmExportIfErrors()) return;
    const csv = toXeroBillsCsv(state.invoice);
    try {
      await navigator.clipboard.writeText(csv);
      const taxModeMsg = state.invoice.amountsAre === 'inclusive'
        ? 'IMPORTANT: select "Tax Inclusive" when uploading to Xero!'
        : 'ready for Xero Bills import.';
      showToast(`Copied Xero Bills CSV — ${taxModeMsg}`, state.invoice.amountsAre === 'inclusive' ? 'info' : 'success');
    } catch {
      showToast('Clipboard permission denied; use Download instead.', 'error');
    }
  });

  // Health check
  try {
    const res = await fetch('/api/health');
    if (res.ok) {
      const health = await res.json();
      state.hasEnvGeminiKey = Boolean(health.hasEnvGeminiKey);
      if (state.hasEnvGeminiKey) {
        el('envKeyNotice').innerHTML = 'Server <code>GEMINI_API_KEY</code> detected. You can extract PDFs/images immediately without pasting a key.';
      }
    }
  } catch {
    // ignore
  }

  // Fetch credits & stress-test sample registry
  await fetchCredits();
  try {
    const res = await fetch('/api/samples');
    if (res.ok) {
      const data = await res.json();
      state.samples = Array.isArray(data.samples) ? data.samples : [];
      const sel = el('sampleSelect');
      for (const s of state.samples) {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.title;
        sel.appendChild(opt);
      }
    }
  } catch {
    // ignore
  }

  renderAuditAndLines();
}

init();
