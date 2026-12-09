import React from 'react';
import { CURRENT_TERMS_VERSION, SELF_REPORTED_DISCLAIMER, TERMS_SUMMARY_BULLETS } from '../../shared/disclaimer';

export function TermsPage() {
  return (
    <>
      <section className="hero-band" style={{ paddingBottom: 64 }}>
        <div className="container">
          <p className="hero-eyebrow">TERMS &amp; LISTING POLICY · VERSION {CURRENT_TERMS_VERSION}</p>
          <h1 className="hero-title">Self-Reported Stats Disclaimer &amp; Terms</h1>
          <p className="hero-subtitle">
            Plain-language rules governing readers, API consumers, and blockchain teams publishing statistics to chainspecing.xyz.
          </p>
        </div>
      </section>

      <main className="container main-overlap">
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Key Terms</h2>
            <span className="badge">Effective {CURRENT_TERMS_VERSION}</span>
          </div>
          <div className="card-body" style={{ display: 'grid', gap: 18, maxWidth: 820 }}>
            <div
              style={{
                padding: '14px 16px',
                background: 'var(--bg-callout)',
                border: '1px solid rgba(255, 136, 109, 0.45)',
                borderRadius: 8,
                color: 'var(--text-primary)',
              }}
            >
              <strong>Important Notice:</strong> {SELF_REPORTED_DISCLAIMER}
            </div>

            {TERMS_SUMMARY_BULLETS.map((item) => {
              const [heading, ...rest] = item.split(':');
              return (
                <div key={heading}>
                  <h3 style={{ margin: '0 0 4px', fontSize: 15, fontFamily: 'var(--font-display)' }}>{heading}</h3>
                  <p style={{ margin: 0, color: 'var(--text-secondary)' }}>{rest.join(':').trim()}</p>
                </div>
              );
            })}

            <div>
              <h3 style={{ margin: '0 0 4px', fontSize: 15, fontFamily: 'var(--font-display)' }}>
                Key Revocation &amp; Immediate Takedown
              </h3>
              <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
                Submitting a pull request to <code>chains/&lt;slug&gt;/manifest.json</code> constitutes acceptance of these
                terms. If chainspecing.xyz requests proof of any reported figure—including TPS, peak throughput, block count,
                transaction totals, or finality—the publishing team must provide verifiable evidence upon request. Failure to
                do so, or any other reason in our sole discretion, may result in immediate key revocation, suspension, or
                permanent removal without prior notice.
              </p>
            </div>
          </div>
        </div>
      </main>
    </>
  );
}
