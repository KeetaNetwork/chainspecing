import { generateSlhDsaKeypair, signIngestPayload } from '../src/shared/pqc';
import type { IngestMetricsPayload, PqcAlgorithm } from '../src/shared/types';

const cmd = process.argv[2];

function printHelp() {
  console.log(`chainspecing CLI (SLH-DSA-128s PQC)

Commands:
  pnpm cli keygen [--alg SLH-DSA-SHA2-128s|SLH-DSA-SHAKE-128s] [--id my-key-2026-01]
      Generate a new NIST FIPS 205 SLH-DSA-128s keypair for manifest.json.

  pnpm cli publish --url https://chainspecing.xyz --slug <slug> --key-id <id> --secret-key <b64url> --tps <num> --tx-window <num> [--window 60]
      Sign and POST a metrics update to /api/v1/ingest/<slug>.
`);
}

function getFlag(name: string): string | undefined {
  const idx = process.argv.indexOf(name);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

async function main() {
  if (!cmd || cmd === '--help' || cmd === '-h') {
    printHelp();
    return;
  }

  if (cmd === 'keygen') {
    const alg = (getFlag('--alg') ?? 'SLH-DSA-SHA2-128s') as PqcAlgorithm;
    const id = getFlag('--id') ?? `key-${new Date().toISOString().slice(0, 10)}`;
    const kp = generateSlhDsaKeypair(alg);

    console.log('\n=== Add this to chains/<your-slug>/manifest.json under "publisherKeys" ===\n');
    console.log(
      JSON.stringify(
        {
          id,
          alg: kp.alg,
          publicKeyBase64Url: kp.publicKeyBase64Url,
          status: 'active',
          addedAt: new Date().toISOString().slice(0, 10),
        },
        null,
        2,
      ),
    );
    console.log('\n=== KEEP THIS SECRET KEY PRIVATE (never commit to Git) ===');
    console.log(`CHAINSPECING_SECRET_KEY=${kp.secretKeyBase64Url}`);
    console.log(`CHAINSPECING_KEY_ID=${id}`);
    console.log(`CHAINSPECING_ALG=${kp.alg}\n`);
    return;
  }

  if (cmd === 'publish') {
    const url = (getFlag('--url') ?? 'https://chainspecing.xyz').replace(/\/$/, '');
    const slug = getFlag('--slug');
    const keyId = getFlag('--key-id') ?? process.env.CHAINSPECING_KEY_ID;
    const secretKey = getFlag('--secret-key') ?? process.env.CHAINSPECING_SECRET_KEY;
    const alg = (getFlag('--alg') ?? process.env.CHAINSPECING_ALG ?? 'SLH-DSA-SHA2-128s') as PqcAlgorithm;
    const tps = Number(getFlag('--tps'));
    const txCountWindow = Number(getFlag('--tx-window') ?? Math.round(tps * 60));
    const windowSeconds = Number(getFlag('--window') ?? 60);

    if (!slug || !keyId || !secretKey || !Number.isFinite(tps)) {
      console.error('Missing required flags: --slug, --key-id, --secret-key, --tps');
      process.exit(1);
    }

    const payload: IngestMetricsPayload = {
      schemaVersion: '1',
      slug,
      windowSeconds,
      tps,
      txCountWindow,
    };

    console.log(`Signing ${slug} payload with ${alg}...`);
    const envelope = await signIngestPayload({ alg, keyId, secretKeyBase64Url: secretKey, payload });
    const res = await fetch(`${url}/api/v1/ingest/${slug}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(envelope),
    });
    const text = await res.text();
    console.log(`HTTP ${res.status}:`, text);
    if (!res.ok) process.exit(1);
    return;
  }

  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
