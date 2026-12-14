import fs from 'node:fs';
import path from 'node:path';
import type { ChainManifest } from '../src/shared/types';
import { isValidDnsDomain, normalizeDomain, verifyManifestDnsLive } from '../src/shared/dns';
import { isSupportedPqcAlg, validateSlhDsaPublicKey } from '../src/shared/pqc';

const CHAINS_DIR = path.resolve(process.cwd(), 'chains');

export function loadAndValidateManifests(): { manifests: ChainManifest[]; errors: string[] } {
  const manifests: ChainManifest[] = [];
  const errors: string[] = [];
  const seenSlugs = new Set<string>();

  if (!fs.existsSync(CHAINS_DIR)) {
    return { manifests, errors: [`Missing chains directory at ${CHAINS_DIR}`] };
  }

  const dirs = fs
    .readdirSync(CHAINS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
    .map((d) => d.name)
    .sort();

  for (const dirName of dirs) {
    const manifestPath = path.join(CHAINS_DIR, dirName, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      errors.push(`${dirName}: missing manifest.json`);
      continue;
    }

    let raw: ChainManifest;
    try {
      raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as ChainManifest;
    } catch (err) {
      errors.push(`${dirName}: invalid JSON (${(err as Error).message})`);
      continue;
    }

    if (!raw.slug || raw.slug !== dirName) {
      errors.push(`${dirName}: manifest.slug ("${raw.slug}") must match folder name "${dirName}"`);
    }
    if (!/^[a-z0-9][a-z0-9-]{1,48}$/.test(raw.slug ?? '')) {
      errors.push(`${dirName}: slug must be lowercase alphanumeric + hyphens`);
    }
    if (seenSlugs.has(raw.slug)) {
      errors.push(`${dirName}: duplicate slug "${raw.slug}"`);
    }
    seenSlugs.add(raw.slug);

    if (!raw.name || !raw.symbol || !raw.description || !raw.consensus) {
      errors.push(`${dirName}: missing required metadata fields (name, symbol, description, consensus)`);
    }
    if (!raw.methodologyNotes && !raw.reportingMethodology?.summary) {
      errors.push(`${dirName}: must provide reportingMethodology.summary (or methodologyNotes)`);
    }
    if (raw.reportingMethodology) {
      const rm = raw.reportingMethodology;
      const validUnits = ['transactions', 'operations', 'user-operations'];
      const validFinality = ['deterministic', 'probabilistic', 'optimistic-rollup', 'zk-rollup'];
      if (!rm.summary || !rm.dataSource || !rm.sustainedWindowLabel || !rm.finalityDefinition) {
        errors.push(`${dirName}: reportingMethodology requires summary, dataSource, sustainedWindowLabel, and finalityDefinition`);
      }
      if (!validUnits.includes(rm.tpsUnit)) {
        errors.push(`${dirName}: reportingMethodology.tpsUnit must be one of ${validUnits.join(', ')}`);
      }
      if (!validFinality.includes(rm.finalityModel)) {
        errors.push(`${dirName}: reportingMethodology.finalityModel must be one of ${validFinality.join(', ')}`);
      }
      if (typeof rm.includesFailedTx !== 'boolean' || typeof rm.includesVoteTx !== 'boolean') {
        errors.push(`${dirName}: reportingMethodology.includesFailedTx and includesVoteTx must be booleans`);
      }
    }
    if (!raw.termsAcceptedVersion) {
      errors.push(`${dirName}: termsAcceptedVersion is required (confirming acceptance of /terms)`);
    }
    if (raw.theoreticalTps !== null && (typeof raw.theoreticalTps !== 'number' || raw.theoreticalTps <= 0)) {
      errors.push(`${dirName}: theoreticalTps must be a positive number or null (for uncapped networks)`);
    }
    if (!Array.isArray(raw.publisherKeys)) {
      errors.push(`${dirName}: publisherKeys must be an array`);
      continue;
    }

    if (raw.dnsVerificationDomains !== undefined) {
      if (!Array.isArray(raw.dnsVerificationDomains) || raw.dnsVerificationDomains.length > 10) {
        errors.push(`${dirName}: dnsVerificationDomains must be an array of at most 10 domains`);
      } else {
        const seenDomains = new Set<string>();
        for (const d of raw.dnsVerificationDomains) {
          if (typeof d !== 'string' || !isValidDnsDomain(d)) {
            errors.push(`${dirName}: invalid DNS domain "${String(d)}" in dnsVerificationDomains`);
            continue;
          }
          const norm = normalizeDomain(d);
          if (seenDomains.has(norm)) {
            errors.push(`${dirName}: duplicate domain "${norm}" in dnsVerificationDomains`);
          }
          seenDomains.add(norm);
        }
      }
    }

    if (raw.dnsApprovalPolicy !== undefined && raw.dnsApprovalPolicy !== 'any' && raw.dnsApprovalPolicy !== 'all') {
      errors.push(`${dirName}: dnsApprovalPolicy must be "any" or "all"`);
    }

    if (raw.ingestionMode === 'pqc-push' && raw.publisherKeys.filter((k) => k.status === 'active').length === 0) {
      errors.push(`${dirName}: pqc-push networks must declare at least one active SLH-DSA-128s publisher key`);
    }

    const seenKeyIds = new Set<string>();
    for (const key of raw.publisherKeys) {
      if (!key.id || seenKeyIds.has(key.id)) {
        errors.push(`${dirName}: duplicate or missing publisher key id "${key.id}"`);
      }
      seenKeyIds.add(key.id);
      if (!isSupportedPqcAlg(key.alg)) {
        errors.push(`${dirName}: key "${key.id}" must use SLH-DSA-SHA2-128s or SLH-DSA-SHAKE-128s`);
      }
      if (!validateSlhDsaPublicKey(key.publicKeyBase64Url)) {
        errors.push(`${dirName}: key "${key.id}" is not a valid 32-byte base64url SLH-DSA-128s public key`);
      }
    }

    manifests.push(raw);
  }

  return { manifests, errors };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const checkDns = process.argv.includes('--check-dns');
  const { manifests, errors } = loadAndValidateManifests();
  if (errors.length > 0) {
    console.error('Chain manifest validation failed:\n' + errors.map((e) => `  - ${e}`).join('\n'));
    process.exit(1);
  }
  console.log(`Validated ${manifests.length} chain manifest(s): ${manifests.map((m) => m.slug).join(', ')}`);

  if (checkDns) {
    Promise.all(
      manifests.map(async (m) => {
        const res = await verifyManifestDnsLive(m);
        if (!res) return true;
        console.log(
          `[DNS] ${m.slug}: ${res.approved ? 'APPROVED' : 'UNVERIFIED'} (${res.verifiedCount}/${res.totalCount}, policy=${res.policy})`,
        );
        for (const d of res.domains) {
          console.log(
            `  - ${d.recordName}: ${d.verified ? `OK (keys: ${d.matchedKeyIds.join(', ')})` : 'NO MATCHING TXT RECORD'}`,
          );
        }
        return res.approved || m.requireDnsApproval === false;
      }),
    ).then((results) => {
      if (results.some((ok) => !ok)) {
        console.error('One or more manifests failed DNS TXT publisher approval.');
        process.exit(1);
      }
    });
  }
}
