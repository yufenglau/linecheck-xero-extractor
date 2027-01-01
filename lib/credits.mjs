import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_DIR = path.resolve(__dirname, '..', 'data');
export const SESSION_COOKIE_NAME = 'lc_session';

export function parsePromoCodes(raw = '') {
  const map = new Map();
  for (const part of String(raw || '').split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [codeRaw, creditsRaw] = trimmed.split(':');
    const code = String(codeRaw || '').trim().toUpperCase();
    const credits = Number(creditsRaw);
    if (code && Number.isInteger(credits) && credits > 0 && credits <= 10000) {
      map.set(code, credits);
    }
  }
  return map;
}

function sha256(val) {
  return crypto.createHash('sha256').update(String(val)).digest('hex');
}

function currentMonthKey(date = new Date()) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function currentDayKey(date = new Date()) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const pair of String(cookieHeader).split(';')) {
    const idx = pair.indexOf('=');
    if (idx < 0) continue;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function emptyState() {
  return {
    wallets: {},
    ipUsage: {},
    dailyHosted: {},
    redeemedKeys: {}
  };
}

export function createCreditStore({
  dataDir = process.env.DATA_DIR || DEFAULT_DATA_DIR,
  sessionSecret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  freeLimit = Number(process.env.FREE_TRIAL_LIMIT ?? 5),
  maxDailyHosted = Number(process.env.MAX_DAILY_HOSTED_EXTRACTIONS ?? 200),
  lemonConfig = {},
  promoCodes = parsePromoCodes(process.env.PROMO_CODES || ''),
  fetchImpl = globalThis.fetch
} = {}) {
  const resolvedFreeLimit = Number.isFinite(freeLimit) && freeLimit >= 0 ? Math.floor(freeLimit) : 5;
  const resolvedMaxDaily = Number.isFinite(maxDailyHosted) && maxDailyHosted > 0 ? Math.floor(maxDailyHosted) : 200;
  const statePath = path.join(dataDir, 'credits.json');
  const secret = String(sessionSecret);

  const lemon = {
    storeId: String(lemonConfig.storeId ?? process.env.LEMON_STORE_ID ?? '').trim(),
    variant100: String(lemonConfig.variant100 ?? process.env.LEMON_VARIANT_100 ?? '').trim(),
    variant500: String(lemonConfig.variant500 ?? process.env.LEMON_VARIANT_500 ?? '').trim(),
    checkoutUrl100: String(lemonConfig.checkoutUrl100 ?? process.env.CHECKOUT_URL_100 ?? '').trim(),
    checkoutUrl500: String(lemonConfig.checkoutUrl500 ?? process.env.CHECKOUT_URL_500 ?? '').trim()
  };

  function loadState() {
    try {
      if (!fs.existsSync(statePath)) return emptyState();
      const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      return {
        wallets: parsed?.wallets && typeof parsed.wallets === 'object' ? parsed.wallets : {},
        ipUsage: parsed?.ipUsage && typeof parsed.ipUsage === 'object' ? parsed.ipUsage : {},
        dailyHosted: parsed?.dailyHosted && typeof parsed.dailyHosted === 'object' ? parsed.dailyHosted : {},
        redeemedKeys: parsed?.redeemedKeys && typeof parsed.redeemedKeys === 'object' ? parsed.redeemedKeys : {}
      };
    } catch {
      return emptyState();
    }
  }

  let state = loadState();

  function persist() {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = `${statePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, statePath);
  }

  function signWalletId(walletId) {
    const sig = crypto.createHmac('sha256', secret).update(walletId).digest('hex');
    return `${walletId}.${sig}`;
  }

  function verifySignedValue(value) {
    if (!value || typeof value !== 'string') return null;
    const dot = value.indexOf('.');
    if (dot <= 0) return null;
    const walletId = value.slice(0, dot);
    const sig = value.slice(dot + 1);
    if (!/^[a-f0-9-]{8,64}$/i.test(walletId) || !/^[a-f0-9]{64}$/i.test(sig)) {
      return null;
    }
    const expected = crypto.createHmac('sha256', secret).update(walletId).digest('hex');
    const a = Buffer.from(sig, 'hex');
    const b = Buffer.from(expected, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    return walletId;
  }

  function verifySignedCookie(cookieHeader) {
    const cookies = parseCookies(cookieHeader);
    return verifySignedValue(cookies[SESSION_COOKIE_NAME]);
  }

  function getClientIp(req) {
    const xff = req?.headers?.['x-forwarded-for'];
    const raw = xff
      ? String(Array.isArray(xff) ? xff[0] : xff).split(',')[0].trim()
      : String(req?.socket?.remoteAddress || 'unknown').trim();
    return raw.replace(/^::ffff:/, '') || 'unknown';
  }

  function ensureWalletRecord(walletId) {
    if (!state.wallets[walletId]) {
      const now = new Date().toISOString();
      state.wallets[walletId] = { freeUsed: 0, paidCredits: 0, createdAt: now, updatedAt: now };
      persist();
    }
    return state.wallets[walletId];
  }

  function getOrCreateWallet(req) {
    const existing = verifySignedCookie(req?.headers?.cookie);
    const isSecure = String(req?.headers?.['x-forwarded-proto'] || '').toLowerCase() === 'https';

    if (existing) {
      return {
        walletId: existing,
        setCookieHeader: null,
        wallet: ensureWalletRecord(existing)
      };
    }

    const walletId = crypto.randomUUID();
    const wallet = ensureWalletRecord(walletId);
    const signed = encodeURIComponent(signWalletId(walletId));
    const parts = [
      `${SESSION_COOKIE_NAME}=${signed}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${60 * 60 * 24 * 365}`
    ];
    if (isSecure) parts.push('Secure');

    return {
      walletId,
      setCookieHeader: parts.join('; '),
      wallet
    };
  }

  function ipBucketKey(clientIp, now = new Date()) {
    return `${sha256(clientIp || 'unknown').slice(0, 16)}:${currentMonthKey(now)}`;
  }

  function getBalance(walletId, clientIp, now = new Date()) {
    const wallet = state.wallets[walletId] || { freeUsed: 0, paidCredits: 0 };
    const ipCount = state.ipUsage[ipBucketKey(clientIp, now)] || 0;
    const freeRemaining = Math.max(0, resolvedFreeLimit - Math.max(wallet.freeUsed || 0, ipCount));
    const paidCredits = Math.max(0, wallet.paidCredits || 0);
    const dailyUsed = state.dailyHosted[currentDayKey(now)] || 0;
    return {
      freeLimit: resolvedFreeLimit,
      freeRemaining,
      paidCredits,
      totalAvailable: freeRemaining + paidCredits,
      dailyUsed,
      dailyCap: resolvedMaxDaily,
      dailyCapReached: dailyUsed >= resolvedMaxDaily
    };
  }

  function checkHostedAllowed(walletId, clientIp, now = new Date()) {
    const balance = getBalance(walletId, clientIp, now);
    if (balance.dailyCapReached) {
      return {
        allowed: false,
        statusCode: 429,
        code: 'daily_cap_reached',
        error: 'Hosted extraction capacity for today has been reached. Please try again tomorrow or paste your own Gemini API key in API Settings.',
        balance
      };
    }
    if (balance.totalAvailable <= 0) {
      return {
        allowed: false,
        statusCode: 402,
        code: 'credits_exhausted',
        error: `Free trial limit (${resolvedFreeLimit} invoices) reached. Redeem a credit pack license key or paste your own Gemini API key in API Settings.`,
        balance
      };
    }
    return { allowed: true, balance };
  }

  function consumeHostedCredit(walletId, clientIp, now = new Date()) {
    const wallet = ensureWalletRecord(walletId);
    const ipKey = ipBucketKey(clientIp, now);
    const ipCount = state.ipUsage[ipKey] || 0;
    const freeRemaining = Math.max(0, resolvedFreeLimit - Math.max(wallet.freeUsed || 0, ipCount));

    if (freeRemaining > 0) {
      wallet.freeUsed = (wallet.freeUsed || 0) + 1;
      state.ipUsage[ipKey] = ipCount + 1;
    } else if ((wallet.paidCredits || 0) > 0) {
      wallet.paidCredits -= 1;
    }

    const dayKey = currentDayKey(now);
    state.dailyHosted[dayKey] = (state.dailyHosted[dayKey] || 0) + 1;
    wallet.updatedAt = now.toISOString();
    persist();
    return getBalance(walletId, clientIp, now);
  }

  async function redeemLicenseKey({ walletId, clientIp = 'unknown', licenseKey, instanceName = 'LineCheck' }) {
    const rawKey = String(licenseKey ?? '').trim();
    if (!rawKey) {
      throw Object.assign(new Error('Enter a license key or promo code.'), { statusCode: 400 });
    }

    const upperKey = rawKey.toUpperCase();
    const isPromo = promoCodes instanceof Map && promoCodes.has(upperKey);
    const keyHash = sha256(isPromo ? `promo:${upperKey}` : `lemon:${rawKey}`);

    if (state.redeemedKeys[keyHash]) {
      throw Object.assign(new Error('This key or promo code has already been redeemed.'), { statusCode: 409 });
    }

    let addedCredits = 0;
    let source = 'promo';

    if (isPromo) {
      addedCredits = promoCodes.get(upperKey);
    } else {
      source = 'lemonsqueezy';
      const body = new URLSearchParams({
        license_key: rawKey,
        instance_name: String(instanceName || 'LineCheck').slice(0, 64)
      });

      const res = await fetchImpl('https://api.lemonsqueezy.com/v1/licenses/activate', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.activated !== true || data?.license_key?.status !== 'active') {
        const reason = data?.error || `License activation failed (${res.status}).`;
        throw Object.assign(new Error(reason), { statusCode: 400 });
      }

      if (lemon.storeId && String(data?.meta?.store_id ?? '') !== lemon.storeId) {
        throw Object.assign(new Error('License key does not belong to this store.'), { statusCode: 400 });
      }

      const variantId = String(data?.meta?.variant_id ?? '');
      const label = `${data?.meta?.variant_name ?? ''} ${data?.meta?.product_name ?? ''}`;
      if (lemon.variant500 && variantId === lemon.variant500) {
        addedCredits = 500;
      } else if (lemon.variant100 && variantId === lemon.variant100) {
        addedCredits = 100;
      } else if (/\b500\b/.test(label)) {
        addedCredits = 500;
      } else {
        addedCredits = 100;
      }
    }

    const wallet = ensureWalletRecord(walletId);
    const now = new Date();
    wallet.paidCredits = (wallet.paidCredits || 0) + addedCredits;
    wallet.updatedAt = now.toISOString();
    state.redeemedKeys[keyHash] = {
      walletId,
      credits: addedCredits,
      source,
      redeemedAt: now.toISOString()
    };
    persist();

    return {
      ok: true,
      source,
      addedCredits,
      balance: getBalance(walletId, clientIp, now)
    };
  }

  return {
    signWalletId,
    verifySignedCookie,
    getClientIp,
    getOrCreateWallet,
    getBalance,
    checkHostedAllowed,
    consumeHostedCredit,
    redeemLicenseKey,
    lemon
  };
}
