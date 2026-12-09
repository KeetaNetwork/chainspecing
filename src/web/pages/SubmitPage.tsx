import React from 'react';
import { DisclaimerBanner } from '../components/DisclaimerBanner';

interface SubmitPageProps {
  onNavigate: (path: string) => void;
}

export function SubmitPage({ onNavigate }: SubmitPageProps) {
  return (
    <>
      <section className="hero-band" style={{ paddingBottom: 64 }}>
        <div className="container">
          <p className="hero-eyebrow">FREE FOREVER · POST-QUANTUM AUTHENTICATED</p>
          <h1 className="hero-title">List Your Network for $0</h1>
          <p className="hero-subtitle">
            No sales calls, no annual listing fees. Submit a public GitHub PR with your{' '}
            <span className="mono" style={{ color: '#fff' }}>SLH-DSA-128s</span> public key, and once merged,
            push live stats directly to your network&apos;s endpoint.
          </p>
        </div>
      </section>

      <main className="container main-overlap" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Step 1 — Generate an SLH-DSA-128s Keypair (NIST FIPS 205)</h2>
            <span className="badge badge-pqc">32-byte pubkey · PQC required</span>
          </div>
          <div className="card-body">
            <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
              Clone the repo and generate a stateless hash-based post-quantum keypair locally. Keep the 64-byte secret key
              in your secret manager; only the 32-byte public key goes in Git.
            </p>
            <pre className="code-block">{`git clone https://github.com/KeetaNetwork/chainspecing.git
cd chainspecing && pnpm install
pnpm cli keygen --alg SLH-DSA-SHA2-128s --id mychain-2026-01`}</pre>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Step 2 — Open a Public PR with Your Manifest</h2>
            <span className="badge">Git as PKI</span>
          </div>
          <div className="card-body">
            <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
              Add <code>chains/&lt;your-slug&gt;/manifest.json</code> (copy from <code>chains/_template/manifest.json</code>),
              paste your <code>publicKeyBase64Url</code>, and accept the{' '}
              <a
                href="/terms"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('/terms');
                }}
              >
                Terms &amp; Listing Policy
              </a>
              . CI automatically validates your schema and 32-byte SLH-DSA-128s key. Once merged, your key is authorized to
              publish <strong>exclusively</strong> to <code>/api/v1/ingest/&lt;your-slug&gt;</code>.
            </p>
            <pre className="code-block">{`pnpm validate:chains   # Verify manifest + SLH-DSA-128s key before opening PR`}</pre>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Step 3 — Push Signed Stats to Your Network Endpoint</h2>
            <span className="badge badge-live">POST /api/v1/ingest/:slug</span>
          </div>
          <div className="card-body">
            <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
              Run a lightweight cron (every 30–60s; throttled to <strong>1 push per 30 seconds</strong> per network)
              from your own infrastructure using our CLI or <code>signIngestPayload()</code> helper. Signatures are
              verified in ~2ms at the Cloudflare edge.
            </p>
            <pre className="code-block">{`CHAINSPECING_SECRET_KEY="<your-64-byte-b64url-secret-key>" \\
pnpm cli publish \\
  --url https://chainspecing.xyz \\
  --slug your-chain-slug \\
  --key-id mychain-2026-01 \\
  --tps 412.5 \\
  --tx-window 24750`}</pre>
          </div>
        </div>

        <DisclaimerBanner onNavigate={onNavigate} />
      </main>
    </>
  );
}
