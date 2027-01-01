import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateInvoice, toXeroBillsCsv, toFlatExcelCsv } from './lib/xero.mjs';
import {
  DEFAULT_GEMINI_MODEL,
  getDemoInvoice,
  extractInvoiceWithGemini,
  extractInvoiceWithOpenAI,
  sanitizeGeminiModel
} from './lib/extractor.mjs';
import { TORTURE_SAMPLES } from './lib/torture-samples.mjs';
import { createCreditStore } from './lib/credits.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const LIB_DIR = path.join(__dirname, 'lib');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PORT = Number(process.env.PORT || 3456);
const HOST = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
const MAX_BODY_BYTES = 25 * 1024 * 1024; // 25 MB

const creditStore = createCreditStore({ dataDir: DATA_DIR });

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml'
};

function baseHeaders(extra = {}) {
  return {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'SAMEORIGIN',
    ...extra
  };
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, baseHeaders({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  }));
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body exceeds 25MB limit.'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload.'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(res, filePath) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, baseHeaders({
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache'
  }));
  fs.createReadStream(filePath).pipe(res);
}

function safeFilenamePart(value, fallback) {
  const cleaned = String(value ?? '').trim().replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
    const pathname = reqUrl.pathname;

    if (req.method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        zeroDataRetention: true,
        hostedEnabled: Boolean(process.env.GEMINI_API_KEY),
        hasEnvGeminiKey: Boolean(process.env.GEMINI_API_KEY),
        defaultModel: DEFAULT_GEMINI_MODEL
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/credits') {
      const { walletId, setCookieHeader } = creditStore.getOrCreateWallet(req);
      const clientIp = creditStore.getClientIp(req);
      const balance = creditStore.getBalance(walletId, clientIp);
      const headers = setCookieHeader ? { 'Set-Cookie': setCookieHeader } : {};
      sendJson(res, 200, {
        hostedEnabled: Boolean(process.env.GEMINI_API_KEY),
        ...balance,
        checkoutUrl100: creditStore.lemon.checkoutUrl100 || '',
        checkoutUrl500: creditStore.lemon.checkoutUrl500 || ''
      }, headers);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/credits/redeem') {
      const { walletId, setCookieHeader } = creditStore.getOrCreateWallet(req);
      const clientIp = creditStore.getClientIp(req);
      const body = await readJsonBody(req);
      const result = await creditStore.redeemLicenseKey({
        walletId,
        clientIp,
        licenseKey: body?.licenseKey,
        instanceName: 'LineCheck Web'
      });
      const headers = setCookieHeader ? { 'Set-Cookie': setCookieHeader } : {};
      sendJson(res, 200, result, headers);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/feedback') {
      const body = await readJsonBody(req);
      const message = String(body?.message ?? '').trim();
      const category = String(body?.category ?? 'general').trim().slice(0, 40) || 'general';
      if (message.length < 3 || message.length > 2000) {
        sendJson(res, 400, { error: 'Feedback message must be between 3 and 2000 characters.' });
        return;
      }

      const entry = {
        timestamp: new Date().toISOString(),
        category,
        message
      };

      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.appendFileSync(path.join(DATA_DIR, 'feedback.jsonl'), JSON.stringify(entry) + '\n', 'utf8');

      if (process.env.FEEDBACK_WEBHOOK_URL) {
        fetch(process.env.FEEDBACK_WEBHOOK_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(entry)
        }).catch(() => {});
      }

      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/demo') {
      const invoice = getDemoInvoice();
      const audit = validateInvoice(invoice);
      sendJson(res, 200, {
        invoice,
        audit,
        pdfUrl: '/sample-invoice.pdf'
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/samples') {
      const samples = TORTURE_SAMPLES.map((s) => ({
        id: s.id,
        title: s.title,
        badge: s.badge,
        description: s.description,
        pdfUrl: s.pdfUrl,
        expected: {
          contactName: s.expected.contactName,
          invoiceNumber: s.expected.invoiceNumber,
          invoiceDate: s.expected.invoiceDate,
          dueDate: s.expected.dueDate,
          currency: s.expected.currency,
          amountsAre: s.expected.amountsAre,
          lineCount: s.expected.lineCount,
          declaredSubtotal: s.expected.declaredSubtotal,
          declaredTax: s.expected.declaredTax,
          declaredTotal: s.expected.declaredTotal,
          lineByLineGst: s.expected.lineByLineGst ?? null
        }
      }));
      sendJson(res, 200, { samples });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/validate') {
      const body = await readJsonBody(req);
      const invoice = body?.invoice ?? body;
      const audit = validateInvoice(invoice);
      sendJson(res, 200, { audit });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/extract') {
      const body = await readJsonBody(req);
      const {
        provider = 'gemini',
        apiKey = '',
        baseUrl = 'https://api.openai.com/v1',
        model = '',
        mimeType = '',
        base64Data = '',
        defaultTaxType = '9% GST on Expenses',
        defaultAccountCode = ''
      } = body || {};

      if (!base64Data || !mimeType) {
        sendJson(res, 400, { error: 'Missing file payload (base64Data and mimeType are required).' });
        return;
      }

      const supportedTypes = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);
      if (!supportedTypes.has(mimeType)) {
        sendJson(res, 400, { error: `Unsupported file type "${mimeType}". Use PDF, PNG, JPG, or WEBP.` });
        return;
      }

      const isByok = Boolean(String(apiKey ?? '').trim());
      const { walletId, setCookieHeader } = creditStore.getOrCreateWallet(req);
      const clientIp = creditStore.getClientIp(req);
      const cookieHeaders = setCookieHeader ? { 'Set-Cookie': setCookieHeader } : {};

      if (!isByok && provider !== 'openai') {
        if (!process.env.GEMINI_API_KEY) {
          sendJson(res, 400, {
            error: 'Missing Gemini API key. Open API Settings and paste your key, or configure GEMINI_API_KEY on the server.'
          }, cookieHeaders);
          return;
        }
        const gate = creditStore.checkHostedAllowed(walletId, clientIp);
        if (!gate.allowed) {
          sendJson(res, gate.statusCode, {
            error: gate.error,
            code: gate.code,
            balance: gate.balance
          }, cookieHeaders);
          return;
        }
      }

      const startedAt = Date.now();
      let invoice;
      let usedModel;

      if (provider === 'openai') {
        const keyToUse = apiKey || process.env.OPENAI_API_KEY || '';
        usedModel = model || 'gpt-4o-mini';
        invoice = await extractInvoiceWithOpenAI({
          base64Data,
          mimeType,
          apiKey: keyToUse,
          baseUrl,
          model: usedModel,
          defaultTaxType,
          defaultAccountCode
        });
      } else {
        const keyToUse = apiKey || process.env.GEMINI_API_KEY || '';
        const rawModel = String(model ?? '').trim();
        usedModel = sanitizeGeminiModel(rawModel);
        invoice = await extractInvoiceWithGemini({
          base64Data,
          mimeType,
          apiKey: keyToUse,
          model: usedModel,
          defaultTaxType,
          defaultAccountCode
        });
      }

      const updatedCredits = (!isByok && provider !== 'openai')
        ? creditStore.consumeHostedCredit(walletId, clientIp)
        : creditStore.getBalance(walletId, clientIp);

      const audit = validateInvoice(invoice);
      sendJson(res, 200, {
        invoice,
        audit,
        credits: updatedCredits,
        meta: {
          zeroDataRetention: true,
          mode: isByok ? 'byok' : 'hosted',
          provider: provider === 'openai' ? 'openai' : 'gemini',
          model: usedModel,
          durationMs: Date.now() - startedAt
        }
      }, cookieHeaders);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/export-csv') {
      const body = await readJsonBody(req);
      const format = body?.format === 'excel' ? 'excel' : 'xero';
      const invoice = body?.invoice;
      if (!invoice || typeof invoice !== 'object') {
        sendJson(res, 400, { error: 'Missing invoice object.' });
        return;
      }
      const csv = format === 'excel' ? toFlatExcelCsv(invoice) : toXeroBillsCsv(invoice);
      const invPart = safeFilenamePart(invoice.invoiceNumber, 'invoice');
      const filename = format === 'excel' ? `linecheck-${invPart}-audit.csv` : `xero-bill-${invPart}.csv`;
      res.writeHead(200, baseHeaders({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store'
      }));
      res.end(csv);
      return;
    }

    if (req.method === 'GET' && pathname === '/lib/xero.mjs') {
      serveStaticFile(res, path.join(LIB_DIR, 'xero.mjs'));
      return;
    }

    if (req.method === 'GET') {
      const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
      const resolved = path.resolve(PUBLIC_DIR, rel);
      if (!resolved.startsWith(PUBLIC_DIR)) {
        sendJson(res, 403, { error: 'Forbidden' });
        return;
      }
      serveStaticFile(res, resolved);
      return;
    }

    sendJson(res, 405, { error: 'Method not allowed' });
  } catch (err) {
    const status = err?.statusCode || 500;
    sendJson(res, status, { error: err?.message || 'Internal server error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`LineCheck running at http://${HOST}:${PORT} (in-memory, zero-data-retention)`);
});
