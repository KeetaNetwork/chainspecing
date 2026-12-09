import { slh_dsa_sha2_128s, slh_dsa_shake_128s } from '@noble/post-quantum/slh-dsa';
import type { IngestMetricsPayload, PqcAlgorithm, SignedIngestEnvelope } from './types';

export const SLH_DSA_128S_PUBLIC_KEY_BYTES = 32;
export const SLH_DSA_128S_SECRET_KEY_BYTES = 64;
export const SLH_DSA_128S_SIGNATURE_BYTES = 7856;
export const MAX_TIMESTAMP_SKEW_MS = 120_000;

function getScheme(alg: PqcAlgorithm) {
  switch (alg) {
    case 'SLH-DSA-SHA2-128s':
      return slh_dsa_sha2_128s;
    case 'SLH-DSA-SHAKE-128s':
      return slh_dsa_shake_128s;
    default:
      throw new Error(`Unsupported PQC algorithm: ${String(alg)}`);
  }
}

export function isSupportedPqcAlg(alg: string): alg is PqcAlgorithm {
  return alg === 'SLH-DSA-SHA2-128s' || alg === 'SLH-DSA-SHAKE-128s';
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(input: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) {
    throw new Error('Invalid base64url characters');
  }
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((item) => canonicalJson(item)).join(',') + ']';
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return '{' + entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',') + '}';
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function buildCanonicalSigningMessage(params: {
  slug: string;
  alg: PqcAlgorithm;
  keyId: string;
  timestamp: number;
  nonce: string;
  payload: IngestMetricsPayload;
}): Promise<{ messageBytes: Uint8Array; payloadHash: string }> {
  const payloadHash = await sha256Hex(canonicalJson(params.payload));
  const canonical = [
    'chainspecing-v1',
    'POST',
    `/api/v1/ingest/${params.slug}`,
    params.alg,
    params.keyId,
    String(params.timestamp),
    params.nonce,
    payloadHash,
  ].join('\n');
  return {
    messageBytes: new TextEncoder().encode(canonical),
    payloadHash,
  };
}

export function generateSlhDsaKeypair(alg: PqcAlgorithm = 'SLH-DSA-SHA2-128s'): {
  alg: PqcAlgorithm;
  publicKey: Uint8Array;
  secretKey: Uint8Array;
  publicKeyBase64Url: string;
  secretKeyBase64Url: string;
} {
  const scheme = getScheme(alg);
  const seed = crypto.getRandomValues(new Uint8Array(48));
  const { publicKey, secretKey } = scheme.keygen(seed);
  return {
    alg,
    publicKey,
    secretKey,
    publicKeyBase64Url: bytesToBase64Url(publicKey),
    secretKeyBase64Url: bytesToBase64Url(secretKey),
  };
}

export function validateSlhDsaPublicKey(publicKeyBase64Url: string): boolean {
  try {
    const bytes = base64UrlToBytes(publicKeyBase64Url);
    return bytes.length === SLH_DSA_128S_PUBLIC_KEY_BYTES;
  } catch {
    return false;
  }
}

export async function signIngestPayload(params: {
  alg?: PqcAlgorithm;
  keyId: string;
  secretKeyBase64Url: string;
  payload: IngestMetricsPayload;
  timestamp?: number;
  nonce?: string;
}): Promise<SignedIngestEnvelope> {
  const alg = params.alg ?? 'SLH-DSA-SHA2-128s';
  const secretKey = base64UrlToBytes(params.secretKeyBase64Url);
  if (secretKey.length !== SLH_DSA_128S_SECRET_KEY_BYTES) {
    throw new Error(`Invalid ${alg} secret key length: expected ${SLH_DSA_128S_SECRET_KEY_BYTES} bytes`);
  }
  const timestamp = params.timestamp ?? Date.now();
  const nonce = params.nonce ?? crypto.randomUUID();
  const { messageBytes } = await buildCanonicalSigningMessage({
    slug: params.payload.slug,
    alg,
    keyId: params.keyId,
    timestamp,
    nonce,
    payload: params.payload,
  });
  const scheme = getScheme(alg);
  const sigBytes = scheme.sign(secretKey, messageBytes);
  return {
    alg,
    keyId: params.keyId,
    timestamp,
    nonce,
    signature: bytesToBase64Url(sigBytes),
    payload: params.payload,
  };
}

export async function verifySignedEnvelope(params: {
  routeSlug: string;
  envelope: SignedIngestEnvelope;
  publicKeyBase64Url: string;
  nowMs?: number;
}): Promise<{ ok: true; payloadHash: string } | { ok: false; reason: string }> {
  const { routeSlug, envelope, publicKeyBase64Url } = params;
  const nowMs = params.nowMs ?? Date.now();

  if (!isSupportedPqcAlg(envelope.alg)) {
    return { ok: false, reason: `Unsupported PQC algorithm: ${String(envelope.alg)}` };
  }
  if (envelope.payload?.slug !== routeSlug) {
    return { ok: false, reason: 'Payload slug does not match route slug' };
  }
  if (!Number.isFinite(envelope.timestamp) || Math.abs(nowMs - envelope.timestamp) > MAX_TIMESTAMP_SKEW_MS) {
    return { ok: false, reason: 'Timestamp outside allowed ±120s window' };
  }
  if (typeof envelope.nonce !== 'string' || envelope.nonce.length < 8 || envelope.nonce.length > 128) {
    return { ok: false, reason: 'Invalid nonce' };
  }

  let publicKey: Uint8Array;
  let signature: Uint8Array;
  try {
    publicKey = base64UrlToBytes(publicKeyBase64Url);
    signature = base64UrlToBytes(envelope.signature);
  } catch {
    return { ok: false, reason: 'Malformed base64url public key or signature' };
  }

  if (publicKey.length !== SLH_DSA_128S_PUBLIC_KEY_BYTES) {
    return { ok: false, reason: 'Invalid SLH-DSA-128s public key length' };
  }
  if (signature.length !== SLH_DSA_128S_SIGNATURE_BYTES) {
    return { ok: false, reason: 'Invalid SLH-DSA-128s signature length' };
  }

  const { messageBytes, payloadHash } = await buildCanonicalSigningMessage({
    slug: routeSlug,
    alg: envelope.alg,
    keyId: envelope.keyId,
    timestamp: envelope.timestamp,
    nonce: envelope.nonce,
    payload: envelope.payload,
  });

  const scheme = getScheme(envelope.alg);
  const valid = scheme.verify(publicKey, messageBytes, signature);
  if (!valid) {
    return { ok: false, reason: 'Invalid SLH-DSA-128s signature' };
  }
  return { ok: true, payloadHash };
}
