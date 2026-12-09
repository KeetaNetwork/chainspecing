import { describe, expect, it } from 'vitest';
import {
  SLH_DSA_128S_PUBLIC_KEY_BYTES,
  SLH_DSA_128S_SIGNATURE_BYTES,
  base64UrlToBytes,
  generateSlhDsaKeypair,
  signIngestPayload,
  validateSlhDsaPublicKey,
  verifySignedEnvelope,
} from '../src/shared/pqc';
import type { IngestMetricsPayload } from '../src/shared/types';
import { INGEST_THROTTLE_MS, evaluateThrottle } from '../src/worker/storage';

describe('SLH-DSA-128s PQC ingest authentication', () => {
  const samplePayload: IngestMetricsPayload = {
    schemaVersion: '1',
    slug: 'example-chain',
    windowSeconds: 60,
    tps: 512.4,
    txCountWindow: 30744,
    totalTransactions: 1000000,
  };

  it('generates valid 32-byte pubkey and signs/verifies envelope', async () => {
    const kp = generateSlhDsaKeypair('SLH-DSA-SHA2-128s');
    expect(kp.publicKey.length).toBe(SLH_DSA_128S_PUBLIC_KEY_BYTES);
    expect(validateSlhDsaPublicKey(kp.publicKeyBase64Url)).toBe(true);

    const now = Date.now();
    const envelope = await signIngestPayload({
      alg: 'SLH-DSA-SHA2-128s',
      keyId: 'example-2026-01',
      secretKeyBase64Url: kp.secretKeyBase64Url,
      payload: samplePayload,
      timestamp: now,
      nonce: 'nonce-12345678',
    });

    expect(base64UrlToBytes(envelope.signature).length).toBe(SLH_DSA_128S_SIGNATURE_BYTES);

    const verified = await verifySignedEnvelope({
      routeSlug: 'example-chain',
      envelope,
      publicKeyBase64Url: kp.publicKeyBase64Url,
      nowMs: now + 5000,
    });
    expect(verified.ok).toBe(true);

    // Tampered payload fails verification
    const tampered = await verifySignedEnvelope({
      routeSlug: 'example-chain',
      envelope: {
        ...envelope,
        payload: { ...samplePayload, tps: 9999999 },
      },
      publicKeyBase64Url: kp.publicKeyBase64Url,
      nowMs: now + 5000,
    });
    expect(tampered.ok).toBe(false);

    // Cross-network replay fails slug scoping
    const wrongSlug = await verifySignedEnvelope({
      routeSlug: 'keeta-mainnet',
      envelope,
      publicKeyBase64Url: kp.publicKeyBase64Url,
      nowMs: now + 5000,
    });
    expect(wrongSlug.ok).toBe(false);

    // Stale timestamp rejected
    const expired = await verifySignedEnvelope({
      routeSlug: 'example-chain',
      envelope,
      publicKeyBase64Url: kp.publicKeyBase64Url,
      nowMs: now + 300_000,
    });
    expect(expired.ok).toBe(false);
  });

  it('enforces strict 30-second per-network ingest throttle', () => {
    expect(INGEST_THROTTLE_MS).toBe(30_000);
    const t0 = 1_700_000_000_000;

    // First push allowed
    expect(evaluateThrottle(null, t0)).toEqual({ allowed: true, retryAfterSec: 0 });

    // Immediate & 29.5s later pushes rejected with Retry-After
    expect(evaluateThrottle(t0, t0 + 1_000)).toEqual({ allowed: false, retryAfterSec: 29 });
    expect(evaluateThrottle(t0, t0 + 29_500)).toEqual({ allowed: false, retryAfterSec: 1 });

    // At 30s allowed again
    expect(evaluateThrottle(t0, t0 + 30_000)).toEqual({ allowed: true, retryAfterSec: 0 });
  });
});
