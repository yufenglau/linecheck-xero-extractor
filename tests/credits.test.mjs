import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCreditStore, parsePromoCodes, SESSION_COOKIE_NAME } from '../lib/credits.mjs';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'linecheck-credits-'));
}

test('signed session cookie round-trips cleanly and rejects tampering', () => {
  const dir = makeTempDir();
  try {
    const store = createCreditStore({ dataDir: dir, sessionSecret: 'test-secret-123' });
    const req1 = { headers: {}, socket: { remoteAddress: '1.2.3.4' } };
    const created = store.getOrCreateWallet(req1);
    assert.ok(created.setCookieHeader.includes(`${SESSION_COOKIE_NAME}=`));

    const cookiePair = created.setCookieHeader.split(';')[0];
    const req2 = { headers: { cookie: cookiePair }, socket: { remoteAddress: '1.2.3.4' } };
    const restored = store.getOrCreateWallet(req2);
    assert.equal(restored.walletId, created.walletId);
    assert.equal(restored.setCookieHeader, null);

    // Tampered signature must be rejected (issues new wallet)
    const tampered = `${cookiePair.slice(0, -4)}dead`;
    const req3 = { headers: { cookie: tampered }, socket: { remoteAddress: '1.2.3.4' } };
    const rejected = store.getOrCreateWallet(req3);
    assert.notEqual(rejected.walletId, created.walletId);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
);

test('free trial allows 5 extractions, blocks 6th with 402, and blocks fresh cookie from same IP', () => {
  const dir = makeTempDir();
  try {
    const store = createCreditStore({ dataDir: dir, sessionSecret: 's1', freeLimit: 5, maxDailyHosted: 200 });
    const { walletId } = store.getOrCreateWallet({ headers: {}, socket: { remoteAddress: '10.0.0.5' } });
    for (let i = 0; i < 5; i++) {
      assert.equal(store.checkHostedAllowed(walletId, '10.0.0.5').allowed, true);
      store.consumeHostedCredit(walletId, '10.0.0.5');
    }

    const denied = store.checkHostedAllowed(walletId, '10.0.0.5');
    assert.equal(denied.allowed, false);
    assert.equal(denied.statusCode, 402);
    assert.equal(denied.code, 'credits_exhausted');

    // New wallet cookie from same IP must also be blocked on free tier
    const fresh = store.getOrCreateWallet({ headers: {}, socket: { remoteAddress: '10.0.0.5' } });
    const deniedFresh = store.checkHostedAllowed(fresh.walletId, '10.0.0.5');
    assert.equal(deniedFresh.allowed, false);
    assert.equal(deniedFresh.statusCode, 402);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('daily cost circuit breaker returns 429 when maxDailyHosted is reached', () => {
  const dir = makeTempDir();
  try {
    const store = createCreditStore({ dataDir: dir, sessionSecret: 's2', freeLimit: 5, maxDailyHosted: 2 });
    const w1 = store.getOrCreateWallet({ headers: {}, socket: { remoteAddress: '1.1.1.1' } }).walletId;
    const w2 = store.getOrCreateWallet({ headers: {}, socket: { remoteAddress: '2.2.2.2' } }).walletId;
    const w3 = store.getOrCreateWallet({ headers: {}, socket: { remoteAddress: '3.3.3.3' } }).walletId;

    store.consumeHostedCredit(w1, '1.1.1.1');
    store.consumeHostedCredit(w2, '2.2.2.2');

    const capped = store.checkHostedAllowed(w3, '3.3.3.3');
    assert.equal(capped.allowed, false);
    assert.equal(capped.statusCode, 429);
    assert.equal(capped.code, 'daily_cap_reached');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('promo code redemption adds credits once and rejects double-redemption', async () => {
  const dir = makeTempDir();
  try {
    const store = createCreditStore({
      dataDir: dir,
      sessionSecret: 's3',
      freeLimit: 0,
      promoCodes: parsePromoCodes('BETA10:10,VIP50:50')
    });
    const w1 = store.getOrCreateWallet({ headers: {}, socket: { remoteAddress: '4.4.4.4' } }).walletId;

    const ok = await store.redeemLicenseKey({ walletId: w1, clientIp: '4.4.4.4', licenseKey: 'beta10' });
    assert.equal(ok.addedCredits, 10);
    assert.equal(ok.balance.paidCredits, 10);

    await assert.rejects(
      () => store.redeemLicenseKey({ walletId: w1, clientIp: '4.4.4.4', licenseKey: 'BETA10' }),
      /already been redeemed/
    );

    const afterUse = store.consumeHostedCredit(w1, '4.4.4.4');
    assert.equal(afterUse.paidCredits, 9);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('LemonSqueezy license activation verifies store_id, maps 100/500 variants, and blocks invalid keys', async () => {
  const dir = makeTempDir();
  try {
    const mockFetch = async (_url, opts) => {
      const key = new URLSearchParams(opts.body).get('license_key');
      if (key === 'KEY-100') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            activated: true,
            license_key: { status: 'active' },
            meta: { store_id: 99, variant_id: 1001, variant_name: 'Starter 100' }
          })
        };
      }
      if (key === 'KEY-500') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            activated: true,
            license_key: { status: 'active' },
            meta: { store_id: 99, variant_id: 5001, variant_name: 'Bulk 500' }
          })
        };
      }
      if (key === 'KEY-WRONG-STORE') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            activated: true,
            license_key: { status: 'active' },
            meta: { store_id: 123, variant_id: 1001 }
          })
        };
      }
      return {
        ok: false,
        status: 404,
        json: async () => ({ activated: false, error: 'license_key not found.' })
      };
    };

    const store = createCreditStore({
      dataDir: dir,
      sessionSecret: 's4',
      freeLimit: 0,
      lemonConfig: { storeId: '99', variant100: '1001', variant500: '5001' },
      fetchImpl: mockFetch
    });
    const w = store.getOrCreateWallet({ headers: {}, socket: { remoteAddress: '5.5.5.5' } }).walletId;

    const r1 = await store.redeemLicenseKey({ walletId: w, clientIp: '5.5.5.5', licenseKey: 'KEY-100' });
    assert.equal(r1.addedCredits, 100);
    assert.equal(r1.balance.paidCredits, 100);

    const r2 = await store.redeemLicenseKey({ walletId: w, clientIp: '5.5.5.5', licenseKey: 'KEY-500' });
    assert.equal(r2.addedCredits, 500);
    assert.equal(r2.balance.paidCredits, 600);

    await assert.rejects(
      () => store.redeemLicenseKey({ walletId: w, clientIp: '5.5.5.5', licenseKey: 'KEY-WRONG-STORE' }),
      /does not belong to this store/
    );
    await assert.rejects(
      () => store.redeemLicenseKey({ walletId: w, clientIp: '5.5.5.5', licenseKey: 'KEY-BAD' }),
      /license_key not found/
    );
    await assert.rejects(
      () => store.redeemLicenseKey({ walletId: w, clientIp: '5.5.5.5', licenseKey: 'KEY-100' }),
      /already been redeemed/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
