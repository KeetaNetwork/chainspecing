import { describe, expect, it } from 'vitest';
import {
  evaluateDnsSummary,
  formatDnsTxtRecord,
  getDnsRecordName,
  isValidDnsDomain,
  matchTxtRecordsAgainstKeys,
  parseDnsTxtApproval,
  unquoteDnsTxtData,
} from '../src/shared/dns';
import { generateSlhDsaKeypair } from '../src/shared/pqc';
import type { PublisherKey } from '../src/shared/types';

describe('Multi-DNS TXT publisher approval', () => {
  it('formats, unquotes, and parses SLH-DSA-128s DNS TXT approval records', () => {
    const kp = generateSlhDsaKeypair('SLH-DSA-SHA2-128s');
    const txt = formatDnsTxtRecord({
      slug: 'example-chain',
      alg: kp.alg,
      publicKeyBase64Url: kp.publicKeyBase64Url,
    });

    // Fits comfortably inside a single 255-byte DNS TXT string
    expect(txt.length).toBeLessThan(120);
    expect(getDnsRecordName('Example.COM.')).toBe('_chainspecing.example.com');
    expect(isValidDnsDomain('foundation.example.org')).toBe(true);
    expect(isValidDnsDomain('https://example.com')).toBe(false);

    // Simulates DoH JSON quoted multi-segment RDATA
    const quoted = `"${txt.slice(0, 40)}" "${txt.slice(40)}"`;
    expect(unquoteDnsTxtData(quoted)).toBe(txt);

    const parsed = parseDnsTxtApproval(quoted);
    expect(parsed).toEqual({
      version: 'chainspecing1',
      slug: 'example-chain',
      alg: 'SLH-DSA-SHA2-128s',
      publicKeyBase64Url: kp.publicKeyBase64Url,
    });
  });

  it('matches active keys strictly by slug + alg + publicKey and rejects revoked or wrong-slug records', () => {
    const kp1 = generateSlhDsaKeypair('SLH-DSA-SHA2-128s');
    const kp2 = generateSlhDsaKeypair('SLH-DSA-SHA2-128s');
    const keys: PublisherKey[] = [
      { id: 'k1', alg: kp1.alg, publicKeyBase64Url: kp1.publicKeyBase64Url, status: 'active', addedAt: '2026-12-14' },
      { id: 'k2', alg: kp2.alg, publicKeyBase64Url: kp2.publicKeyBase64Url, status: 'revoked', addedAt: '2026-12-14' },
    ];

    const validTxt = formatDnsTxtRecord({ slug: 'alpha', alg: kp1.alg, publicKeyBase64Url: kp1.publicKeyBase64Url });
    const wrongSlugTxt = formatDnsTxtRecord({ slug: 'beta', alg: kp1.alg, publicKeyBase64Url: kp1.publicKeyBase64Url });
    const revokedTxt = formatDnsTxtRecord({ slug: 'alpha', alg: kp2.alg, publicKeyBase64Url: kp2.publicKeyBase64Url });

    expect(matchTxtRecordsAgainstKeys({ slug: 'alpha', txtRecords: [`"${validTxt}"`, `"${revokedTxt}"`], activeKeys: keys })).toEqual(['k1']);
    expect(matchTxtRecordsAgainstKeys({ slug: 'alpha', txtRecords: [`"${wrongSlugTxt}"`], activeKeys: keys })).toEqual([]);
  });

  it('evaluates multi-DNS approval policies ("any" vs "all") and per-key revocation', () => {
    const domains = [
      { domain: 'example.com', recordName: '_chainspecing.example.com', verified: true, matchedKeyIds: ['k1'], checkedAt: 1 },
      { domain: 'example.org', recordName: '_chainspecing.example.org', verified: false, matchedKeyIds: [], checkedAt: 1 },
    ];

    // "any" policy passes when 1 of 2 domains approves
    const anyEval = evaluateDnsSummary({ policy: 'any', domains, requiredKeyId: 'k1' });
    expect(anyEval.approved).toBe(true);
    expect(anyEval.verifiedCount).toBe(1);
    expect(anyEval.totalCount).toBe(2);

    // "all" policy requires every declared domain to approve
    const allEval = evaluateDnsSummary({ policy: 'all', domains, requiredKeyId: 'k1' });
    expect(allEval.approved).toBe(false);

    // Unapproved key fails even under "any"
    const otherKey = evaluateDnsSummary({ policy: 'any', domains, requiredKeyId: 'k2' });
    expect(otherKey.approved).toBe(false);
  });
});
