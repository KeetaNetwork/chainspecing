import React, { useState } from 'react';
import { DisclaimerBanner } from '../components/DisclaimerBanner';

interface SubmitPageProps {
  onNavigate: (path: string) => void;
}

const STEP1_CMD = `git clone https://github.com/KeetaNetwork/chainspecing.git
cd chainspecing && pnpm install
pnpm cli keygen --slug your-chain --id mychain-2026-01 --domains example.com,foundation.example.org`;

const STEP2_DNS = `Host:  _chainspecing.example.com
Type:  TXT
Value: v=chainspecing1; slug=your-chain; alg=SLH-DSA-SHA2-128s; pk=<32-byte-pubkey>

# Optional second domain (supports multiple DNS domains; set dnsApprovalPolicy: "any" | "all")
Host:  _chainspecing.foundation.example.org
Type:  TXT
Value: v=chainspecing1; slug=your-chain; alg=SLH-DSA-SHA2-128s; pk=<32-byte-pubkey>`;

const STEP2_MANIFEST = `{
  "slug": "your-chain",
  "name": "Your Chain",
  "symbol": "TKN",
  "network": "mainnet",
  "category": "L1",
  "architecture": "Linear",
  "ingestionMode": "pqc-push",
  "listingStatus": "active",
  "termsAcceptedVersion": "2026-12-09",
  "theoreticalTps": 10000,
  "finalityLabel": "2s",
  "coingeckoId": "optional-coingecko-id",
  "dnsVerificationDomains": ["example.com", "foundation.example.org"],
  "dnsApprovalPolicy": "any",
  "requireDnsApproval": true,
  "reportingMethodology": {
    "summary": "How your team computes TPS, block time, and finality.",
    "tpsUnit": "transactions",
    "includesFailedTx": false,
    "includesVoteTx": false,
    "sustainedWindowLabel": "Rolling 60s window",
    "burstWindowLabel": "Single highest block",
    "finalityModel": "deterministic",
    "finalityDefinition": "Irreversible after BFT quorum commit.",
    "dataSource": "Public RPC / node telemetry"
  },
  "publisherKeys": [
    {
      "id": "mychain-2026-01",
      "alg": "SLH-DSA-SHA2-128s",
      "publicKeyBase64Url": "<32-byte key from Step 1>",
      "status": "active",
      "addedAt": "2026-12-09"
    }
  ]
}`;

const STEP2_CMD = `pnpm validate:chains --check-dns   # Validates manifest, SLH-DSA-128s key & live DNS TXT records`;

const STEP3_CMD = `CHAINSPECING_SECRET_KEY="<your-64-byte-secret-key>" \\
pnpm cli publish \\
  --url https://chainspecing.xyz \\
  --slug your-chain \\
  --key-id mychain-2026-01 \\
  --tps 412.5 \\
  --tx-window 24750`;

function CopyCodeBlock({ code, label }: { code: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="code-wrap">
      <div className="code-bar">
        <span className="code-bar-label">{label ?? 'Terminal'}</span>
        <button type="button" className="code-copy-btn" onClick={handleCopy}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="code-block code-block-attached">{code}</pre>
    </div>
  );
}

export function SubmitPage({ onNavigate }: SubmitPageProps) {
  return (
    <>
      <section className="hero-band">
        <div className="container">
          <div className="hero-top">
            <div>
              <p className="hero-eyebrow">OPEN REGISTRY · POST-QUANTUM AUTHENTICATED</p>
              <h1 className="hero-title">List Your Network</h1>
              <p className="hero-subtitle">
                No sales calls and no annual listing fees. Register your network metadata and{' '}
                <span className="mono" style={{ color: '#fff' }}>SLH-DSA-128s</span> public key via GitHub PR, then
                push signed stats directly to your network&apos;s endpoint.
              </p>
            </div>
            <div className="toolbar">
              <a
                href="https://github.com/KeetaNetwork/chainspecing"
                target="_blank"
                rel="noreferrer"
                className="btn btn-primary"
              >
                Open GitHub Repo ↗
              </a>
            </div>
          </div>

          <div className="hero-kpis">
            <div className="hero-kpi">
              <div className="hero-kpi-label">Listing Fee</div>
              <div className="hero-kpi-value" style={{ color: 'var(--accent-coral)' }}>$0</div>
              <div className="hero-kpi-sub">MIT open-source registry</div>
            </div>
            <div className="hero-kpi">
              <div className="hero-kpi-label">Required PQC</div>
              <div className="hero-kpi-value">SLH-DSA-128s</div>
              <div className="hero-kpi-sub">NIST FIPS 205 · 32-byte key</div>
            </div>
            <div className="hero-kpi">
              <div className="hero-kpi-label">Publish Throttle</div>
              <div className="hero-kpi-value">1 / 30s</div>
              <div className="hero-kpi-sub">strictly scoped to your slug</div>
            </div>
            <div className="hero-kpi">
              <div className="hero-kpi-label">Onboarding</div>
              <div className="hero-kpi-value">GitHub PR</div>
              <div className="hero-kpi-sub">auto-deploys on merge</div>
            </div>
          </div>
        </div>
      </section>

      <main className="container main-overlap">
        <div className="card">
          <div className="step-list">
            <section className="step-row">
              <div className="step-gutter">
                <span className="step-num">01</span>
              </div>
              <div className="step-content">
                <div className="step-head">
                  <h2 className="step-title">Generate an SLH-DSA-128s keypair</h2>
                  <span className="badge badge-pqc">NIST FIPS 205</span>
                </div>
                <p className="step-desc">
                  Generate a stateless hash-based post-quantum keypair locally. Store the 64-byte secret key in your
                  secret manager—only the 32-byte public key is committed to Git.
                </p>
                <CopyCodeBlock code={STEP1_CMD} label="bash" />
              </div>
            </section>

            <section className="step-row">
              <div className="step-gutter">
                <span className="step-num">02</span>
              </div>
              <div className="step-content">
                <div className="step-head">
                  <h2 className="step-title">Approve your key via DNS TXT record(s)</h2>
                  <span className="badge badge-live">Multi-DNS Supported</span>
                </div>
                <p className="step-desc">
                  To prove the network domain owner approves your publisher key, add a <code className="inline-code">TXT</code>{' '}
                  record at <code className="inline-code">_chainspecing.&lt;domain&gt;</code> on one or more domains you
                  control. Because <code className="inline-code">SLH-DSA-128s</code> public keys are only 32 bytes, the
                  entire approval fits in one standard TXT string. Set <code className="inline-code">dnsApprovalPolicy</code>{' '}
                  to <code className="inline-code">any</code> (redundancy) or <code className="inline-code">all</code>{' '}
                  (multi-domain quorum).
                </p>
                <CopyCodeBlock code={STEP2_DNS} label="DNS TXT Record(s)" />
              </div>
            </section>

            <section className="step-row">
              <div className="step-gutter">
                <span className="step-num">03</span>
              </div>
              <div className="step-content">
                <div className="step-head">
                  <h2 className="step-title">Open a pull request with your manifest</h2>
                  <span className="badge">Git as PKI</span>
                </div>
                <p className="step-desc">
                  Copy <code className="inline-code">chains/_template/manifest.json</code> to{' '}
                  <code className="inline-code">chains/&lt;your-slug&gt;/manifest.json</code>, add your{' '}
                  <code className="inline-code">publicKeyBase64Url</code> and{' '}
                  <code className="inline-code">dnsVerificationDomains</code>, and confirm acceptance of the{' '}
                  <a
                    href="/terms"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate('/terms');
                    }}
                  >
                    Terms &amp; Listing Policy
                  </a>
                  . Once merged, your key can publish <strong>exclusively</strong> to{' '}
                  <code className="inline-code">/api/v1/ingest/&lt;your-slug&gt;</code>.
                </p>
                <div className="grid-2" style={{ marginTop: 12, alignItems: 'start' }}>
                  <CopyCodeBlock code={STEP2_MANIFEST} label="chains/<your-slug>/manifest.json" />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <CopyCodeBlock code={STEP2_CMD} label="validate locally" />
                    <div className="dag-metric-box">
                      <div className="dag-metric-label">PR Requirements</div>
                      <ul className="step-checklist">
                        <li>Slug matches folder name under <code className="inline-code">chains/</code></li>
                        <li>Valid 32-byte base64url <code className="inline-code">SLH-DSA-128s</code> public key</li>
                        <li>Live <code className="inline-code">_chainspecing.&lt;domain&gt;</code> TXT record matching key &amp; slug</li>
                        <li>No edits to other networks&apos; manifests or keys</li>
                        <li><code className="inline-code">/terms</code> checkbox confirmed in PR description</li>
                      </ul>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <section className="step-row">
              <div className="step-gutter">
                <span className="step-num">04</span>
              </div>
              <div className="step-content">
                <div className="step-head">
                  <h2 className="step-title">Push signed metrics to your endpoint</h2>
                  <span className="badge badge-live">POST /api/v1/ingest/:slug</span>
                </div>
                <p className="step-desc">
                  Run a lightweight cron from your own infrastructure using our CLI or{' '}
                  <code className="inline-code">signIngestPayload()</code> helper. Updates are verified in ~2ms at the
                  Cloudflare edge, continuously checked against your DNS TXT record(s), and throttled to{' '}
                  <strong>1 push every 30 seconds</strong> per network.
                </p>
                <CopyCodeBlock code={STEP3_CMD} label="bash" />
              </div>
            </section>
          </div>
        </div>

        <DisclaimerBanner onNavigate={onNavigate} />
      </main>
    </>
  );
}
