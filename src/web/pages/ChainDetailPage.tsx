import React, { useEffect, useState } from 'react';
import type { ChainProofRecord, ChainSummary, HistoryPoint } from '../../shared/types';
import { DisclaimerBanner } from '../components/DisclaimerBanner';
import { TimeSeriesChart, type ScaleMode } from '../components/TimeSeriesChart';
import { formatCount, formatMs, formatPct, formatTps, formatUsd } from '../lib/format';

interface ChainDetailPageProps {
  slug: string;
  chains: ChainSummary[];
  onNavigate: (path: string) => void;
}

export function ChainDetailPage({ slug, chains, onNavigate }: ChainDetailPageProps) {
  const chain = chains.find((c) => c.manifest.slug === slug);
  const [range, setRange] = useState<'1h' | '24h' | '7d' | '30d'>('1h');
  const [scaleMode, setScaleMode] = useState<ScaleMode>('auto');
  const [zoomDomain, setZoomDomain] = useState<[number, number] | null>(null);
  const [hoveredTs, setHoveredTs] = useState<number | null>(null);
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [proof, setProof] = useState<ChainProofRecord | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`/api/v1/chains/${encodeURIComponent(slug)}/history?range=${range}&v=2`)
      .then((r) => (r.ok ? (r.json() as Promise<{ points?: HistoryPoint[] }>) : Promise.resolve({ points: [] })))
      .then((d) => {
        if (active) setHistory(d.points ?? []);
      })
      .catch(() => {});

    fetch(`/api/v1/chains/${encodeURIComponent(slug)}/proof`)
      .then((r) =>
        r.ok ? (r.json() as Promise<{ latestProof?: ChainProofRecord | null }>) : Promise.resolve({ latestProof: null }),
      )
      .then((d) => {
        if (active) setProof(d.latestProof ?? null);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [slug, range]);

  if (!chain) {
    return (
      <div className="container" style={{ padding: '48px 20px' }}>
        <div className="card card-body">
          <h2 className="card-title">Network not found</h2>
          <p style={{ color: 'var(--text-muted)' }}>No active listing for <code>{slug}</code>.</p>
          <a
            href="/"
            className="btn"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/');
            }}
          >
            ← Back to Leaderboard
          </a>
        </div>
      </div>
    );
  }

  const { manifest } = chain;
  const isDag = manifest.architecture === 'DAG';
  const badgeMarkdown = `![${manifest.name} TPS](https://chainspecing.xyz/badge/${manifest.slug}.svg)`;

  return (
    <>
      <section className="hero-band">
        <div className="container">
          <div style={{ marginBottom: 14 }}>
            <a
              href="/"
              style={{ color: 'var(--text-on-dark-muted)', fontSize: 13 }}
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/');
              }}
            >
              ← All Networks
            </a>
          </div>

          <div className="hero-top">
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              {manifest.logoUrl ? (
                <img
                  src={manifest.logoUrl}
                  alt={manifest.name}
                  width={44}
                  height={44}
                  className="chain-avatar-img chain-avatar-img-dark"
                />
              ) : (
                <span
                  className="chain-avatar"
                  style={{ width: 42, height: 42, fontSize: 16, background: manifest.accentColor ?? '#ff886d' }}
                >
                  {manifest.symbol.slice(0, 2)}
                </span>
              )}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <h1 className="hero-title">{manifest.name}</h1>
                  <span className="badge badge-dag">{manifest.architecture}</span>
                </div>
                <p className="hero-subtitle">{manifest.description}</p>
              </div>
            </div>

            <div className="toolbar">
              {chain.market && (
                <a
                  href={chain.market.coingeckoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn"
                  style={{ background: 'rgba(255,255,255,0.08)', color: '#fff', borderColor: '#484646' }}
                >
                  {manifest.symbol} {chain.market.priceUsd != null ? formatUsd(chain.market.priceUsd) : 'CoinGecko'} ↗
                </a>
              )}
              <a
                href={manifest.explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="btn"
                style={{ background: 'rgba(255,255,255,0.08)', color: '#fff', borderColor: '#484646' }}
              >
                Explorer ↗
              </a>
              <a
                href={manifest.websiteUrl}
                target="_blank"
                rel="noreferrer"
                className="btn"
                style={{ background: 'rgba(255,255,255,0.08)', color: '#fff', borderColor: '#484646' }}
              >
                Website ↗
              </a>
            </div>
          </div>

          <div className="hero-kpis">
            <div className="hero-kpi">
              <div className="hero-kpi-label">Real-Time TPS</div>
              <div className="hero-kpi-value">{formatTps(chain.realtimeTps)} tx/s</div>
              <div className="hero-kpi-sub">1H avg: {formatTps(chain.realtimeTps1h)} tx/s</div>
            </div>
            <div className="hero-kpi">
              <div className="hero-kpi-label">Max Recorded TPS</div>
              <div className="hero-kpi-value" style={{ color: 'var(--accent-coral)' }}>
                {formatTps(chain.maxTpsSustained)} tx/s
              </div>
              <div className="hero-kpi-sub">Burst (1-blk): {formatTps(chain.maxTpsBurst)} tx/s</div>
            </div>
            <div className="hero-kpi">
              <div className="hero-kpi-label">Total Transactions</div>
              <div className="hero-kpi-value">{formatCount(chain.totalTransactions)}</div>
              <div className="hero-kpi-sub">
                {chain.totalBlocks != null ? `${formatCount(chain.totalBlocks)} blocks` : 'cumulative ledger'}
              </div>
            </div>
            <div className="hero-kpi">
              <div className="hero-kpi-label">Finality / Settlement</div>
              <div className="hero-kpi-value">{manifest.finalityLabel}</div>
              <div className="hero-kpi-sub">
                P50 {formatMs(chain.settlementP50Ms)} · P95 {formatMs(chain.settlementP95Ms)}
              </div>
            </div>
          </div>
        </div>
      </section>

      <main className="container main-overlap" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* Token & Market Card (CoinGecko) */}
        {chain.market && (
          <div className="card">
            <div className="card-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {chain.market.imageUrl && (
                  <img
                    src={chain.market.imageUrl}
                    alt={manifest.symbol}
                    width={22}
                    height={22}
                    style={{ borderRadius: '50%' }}
                  />
                )}
                <div>
                  <h2 className="card-title">
                    {manifest.symbol} Token Market{chain.market.marketCapRank ? ` · Rank #${chain.market.marketCapRank}` : ''}
                  </h2>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                    Linked via CoinGecko (<code className="inline-code">{chain.market.coingeckoId}</code>) · cached 15m at edge
                  </div>
                </div>
              </div>
              <a href={chain.market.coingeckoUrl} target="_blank" rel="noreferrer" className="btn">
                View on CoinGecko ↗
              </a>
            </div>
            <div className="card-body">
              <div className="market-kpis">
                <div className="dag-metric-box">
                  <div className="dag-metric-label">Price (USD)</div>
                  <div className="dag-metric-val">{formatUsd(chain.market.priceUsd)}</div>
                  <div
                    className="dag-metric-note mono"
                    style={{
                      color:
                        chain.market.priceChange24hPct == null
                          ? 'var(--text-muted)'
                          : chain.market.priceChange24hPct >= 0
                            ? 'var(--accent-green)'
                            : 'var(--accent-red)',
                    }}
                  >
                    {chain.market.priceChange24hPct != null ? `${formatPct(chain.market.priceChange24hPct)} (24h)` : '24h change —'}
                  </div>
                </div>
                <div className="dag-metric-box">
                  <div className="dag-metric-label">Market Cap</div>
                  <div className="dag-metric-val">{formatUsd(chain.market.marketCapUsd)}</div>
                  <div className="dag-metric-note">Circulating valuation</div>
                </div>
                <div className="dag-metric-box">
                  <div className="dag-metric-label">Fully Diluted (FDV)</div>
                  <div className="dag-metric-val">{formatUsd(chain.market.fdvUsd)}</div>
                  <div className="dag-metric-note">Max supply valuation</div>
                </div>
                <div className="dag-metric-box">
                  <div className="dag-metric-label">24h Volume</div>
                  <div className="dag-metric-val">{formatUsd(chain.market.volume24hUsd)}</div>
                  <div className="dag-metric-note">Spot trading volume</div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* DAG Parallel Execution Monitoring Card */}
        {isDag && (
          <div className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">DAG Parallel Execution &amp; Quorum Monitor</h2>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                  Accounts finalize blocks in parallel with multiple operations packed per block—monitored across representatives.
                </div>
              </div>
              <span className="badge badge-dag">Parallel Account DAG</span>
            </div>
            <div className="card-body">
              <div className="grid-3">
                <div className="dag-metric-box">
                  <div className="dag-metric-label">Parallel Ops / Block</div>
                  <div className="dag-metric-val">
                    {chain.opsPerBlock != null ? `${chain.opsPerBlock.toFixed(1)} ops` : '—'}
                  </div>
                  <div className="dag-metric-note">Transactions batched per account block</div>
                </div>

                <div className="dag-metric-box">
                  <div className="dag-metric-label">Parallel Blocks / Sec (BPS)</div>
                  <div className="dag-metric-val">{chain.bps != null ? `${formatTps(chain.bps)} blk/s` : '—'}</div>
                  <div className="dag-metric-note">Concurrent account blocks finalized/sec</div>
                </div>

                <div className="dag-metric-box">
                  <div className="dag-metric-label">Representative Quorum</div>
                  <div className="dag-metric-val">
                    {chain.repsHealthy != null && chain.repsTotal != null
                      ? `${chain.repsHealthy}/${chain.repsTotal} healthy`
                      : '—'}
                  </div>
                  <div className="dag-metric-note">
                    {chain.representativeCount != null
                      ? `${chain.representativeCount} total network reps · ${formatMs(chain.repLatencyMs)} poll`
                      : 'Multi-rep live poll'}
                  </div>
                </div>

                <div className="dag-metric-box">
                  <div className="dag-metric-label">DAG Rep Sync Skew</div>
                  <div className="dag-metric-val">
                    {chain.repTxSkew != null ? `${chain.repTxSkew.toLocaleString()} tx` : '—'}
                  </div>
                  <div className="dag-metric-note">Max tx-count delta across queried reps</div>
                </div>

                <div className="dag-metric-box">
                  <div className="dag-metric-label">Settlement Latency (P50 / P95)</div>
                  <div className="dag-metric-val">
                    {formatMs(chain.settlementP50Ms)} / {formatMs(chain.settlementP95Ms)}
                  </div>
                  <div className="dag-metric-note">Live histogram mean: {formatMs(chain.blockTimeMs)}</div>
                </div>

                <div className="dag-metric-box">
                  <div className="dag-metric-label">Theoretical Capacity</div>
                  <div className="dag-metric-val">
                    {manifest.theoreticalTps != null
                      ? `${formatTps(manifest.theoreticalTps)} tx/s`
                      : (manifest.theoreticalTpsLabel ?? 'Uncapped')}
                  </div>
                  <div className="dag-metric-note">
                    {manifest.theoreticalTps != null
                      ? `Peak reached ${((chain.maxTpsSustained / manifest.theoreticalTps) * 100).toFixed(2)}% of design cap`
                      : 'Horizontally scalable DAG · no fixed protocol TPS cap'}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Time-series charts (synced hover crosshair + drag-to-zoom + Auto/Linear/Log Y-scale) */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 className="card-title" style={{ fontSize: 16 }}>Historical Throughput</h2>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
              Hover to inspect a point in time · Drag across any chart to zoom (double-click to reset).
            </div>
          </div>
          <div className="toolbar">
            {zoomDomain && (
              <button
                type="button"
                className="btn"
                style={{ padding: '5px 10px', fontSize: 12 }}
                onClick={() => setZoomDomain(null)}
              >
                ↺ Reset Zoom
              </button>
            )}
            <div className="pill-group" role="tablist" aria-label="Y-axis scale">
              {(['auto', 'linear', 'log'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`pill-btn${scaleMode === mode ? ' active' : ''}`}
                  onClick={() => setScaleMode(mode)}
                >
                  {mode === 'auto' ? 'Auto' : mode === 'linear' ? 'Linear' : 'Log'}
                </button>
              ))}
            </div>
            <div className="pill-group" role="tablist" aria-label="Timeframe">
              {(['1h', '24h', '7d', '30d'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  className={`pill-btn${range === r ? ' active' : ''}`}
                  onClick={() => {
                    setHoveredTs(null);
                    setZoomDomain(null);
                    setRange(r);
                  }}
                >
                  {r.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid-2">
          <TimeSeriesChart
            title="Transactions / sec (TPS)"
            unit="tx/s"
            range={range}
            color="#ff886d"
            scaleMode={scaleMode}
            zoomDomain={zoomDomain}
            onZoomDomain={setZoomDomain}
            hoveredTs={hoveredTs}
            onHoverTs={setHoveredTs}
            points={history.map((p) => ({
              ts: p.ts,
              value: p.tps,
              txCount: p.txCount,
              maxTps: p.maxTps,
              opsPerBlock: p.opsPerBlock,
              latencyMs: p.finalityMs ?? p.blockTimeMs,
            }))}
          />
          <TimeSeriesChart
            title={isDag ? 'Parallel Blocks / sec (BPS)' : 'Block Time (ms)'}
            unit={isDag ? 'blk/s' : 'ms'}
            range={range}
            color="#3465da"
            scaleMode={scaleMode}
            zoomDomain={zoomDomain}
            onZoomDomain={setZoomDomain}
            hoveredTs={hoveredTs}
            onHoverTs={setHoveredTs}
            formatValue={isDag ? formatTps : (v) => `${Math.round(v)}`}
            points={history.map((p) => ({
              ts: p.ts,
              value: isDag ? (p.bps ?? 0) : (p.blockTimeMs ?? 0),
              txCount: p.txCount,
              opsPerBlock: p.opsPerBlock,
              latencyMs: p.finalityMs ?? p.blockTimeMs,
            }))}
          />
        </div>

        {isDag && history.some((p) => (p.finalityMs ?? p.blockTimeMs) != null) && (
          <TimeSeriesChart
            title="Settlement Latency"
            unit="ms"
            range={range}
            color="var(--chart-latency)"
            pillTextColor="var(--chart-latency-text)"
            wide
            scaleMode={scaleMode}
            zoomDomain={zoomDomain}
            onZoomDomain={setZoomDomain}
            hoveredTs={hoveredTs}
            onHoverTs={setHoveredTs}
            formatValue={(v) => `${Math.round(v)}`}
            points={history
              .filter((p) => (p.finalityMs ?? p.blockTimeMs) != null)
              .map((p) => ({
                ts: p.ts,
                value: (p.finalityMs ?? p.blockTimeMs)!,
                txCount: p.txCount,
                opsPerBlock: p.opsPerBlock,
              }))}
          />
        )}

        {/* Methodology, Provenance & Embeddable Badge */}
        <div className="grid-2">
          <div className="card">
            <div className="card-header">
              <h3 className="card-title">Methodology &amp; Data Provenance</h3>
              <span className="badge badge-pqc">
                {manifest.ingestionMode === 'pqc-push' ? 'SLH-DSA-128s Signed' : 'Live Network Feed'}
              </span>
            </div>
            <div className="card-body">
              <p style={{ margin: '0 0 14px', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                {manifest.reportingMethodology?.summary ?? manifest.methodologyNotes}
              </p>

              {manifest.reportingMethodology && (
                <div className="method-list">
                  <div className="method-row">
                    <span className="method-key">TPS Unit</span>
                    <span className="method-val mono">{manifest.reportingMethodology.tpsUnit}</span>
                  </div>
                  <div className="method-row">
                    <span className="method-key">Failed Txns</span>
                    <span className="method-val mono">
                      {manifest.reportingMethodology.includesFailedTx ? 'Included' : 'Excluded'}
                    </span>
                  </div>
                  <div className="method-row">
                    <span className="method-key">Consensus / Vote Txns</span>
                    <span className="method-val mono">
                      {manifest.reportingMethodology.includesVoteTx ? 'Included' : 'Excluded'}
                    </span>
                  </div>
                  <div className="method-row">
                    <span className="method-key">Peak Window</span>
                    <span className="method-val">
                      {manifest.reportingMethodology.sustainedWindowLabel}
                      {manifest.reportingMethodology.burstWindowLabel
                        ? ` · Burst: ${manifest.reportingMethodology.burstWindowLabel}`
                        : ''}
                    </span>
                  </div>
                  <div className="method-row">
                    <span className="method-key">Finality Model</span>
                    <span className="method-val">
                      <span className="mono" style={{ textTransform: 'capitalize' }}>
                        {manifest.reportingMethodology.finalityModel.replace(/-/g, ' ')}
                      </span>
                      {' — '}
                      {manifest.reportingMethodology.finalityDefinition}
                    </span>
                  </div>
                  <div className="method-row">
                    <span className="method-key">Data Source</span>
                    <span className="method-val">{manifest.reportingMethodology.dataSource}</span>
                  </div>
                  <div className="method-row">
                    <span className="method-key">Consensus</span>
                    <span className="method-val">{manifest.consensus}</span>
                  </div>
                  {manifest.launchedAt && (
                    <div className="method-row">
                      <span className="method-key">Launched</span>
                      <span className="method-val mono">{manifest.launchedAt}</span>
                    </div>
                  )}
                  {(manifest.reportingMethodology.methodologyUrl || manifest.collectorRepoUrl) && (
                    <div className="method-row">
                      <span className="method-key">Reference</span>
                      <span className="method-val">
                        <a
                          href={manifest.reportingMethodology.methodologyUrl ?? manifest.collectorRepoUrl}
                          target="_blank"
                          rel="noreferrer"
                        >
                          View Collector / Methodology ↗
                        </a>
                      </span>
                    </div>
                  )}
                </div>
              )}

              {!manifest.reportingMethodology && (
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)', display: 'grid', gap: 6 }}>
                  <div>
                    <strong>Consensus:</strong> {manifest.consensus}
                  </div>
                  {manifest.launchedAt && (
                    <div>
                      <strong>Launched:</strong> {manifest.launchedAt}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <h3 className="card-title">Latest Proof &amp; Embeddable Badge</h3>
              <a
                href={`/api/v1/chains/${manifest.slug}/proof`}
                target="_blank"
                rel="noreferrer"
                style={{ fontSize: 12 }}
              >
                Raw JSON ↗
              </a>
            </div>
            <div className="card-body">
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', display: 'grid', gap: 6 }}>
                <div>
                  <strong>Mode:</strong> <span className="mono">{proof?.mode ?? manifest.ingestionMode}</span>
                </div>
                {proof?.alg && (
                  <div>
                    <strong>PQC Algorithm:</strong> <span className="mono">{proof.alg}</span> (key{' '}
                    <span className="mono">{proof.keyId}</span>)
                  </div>
                )}
                {proof?.repEndpoints && (
                  <div>
                    <strong>Queried Representatives:</strong>{' '}
                    <span className="mono">{proof.repEndpoints.length} endpoints</span>
                  </div>
                )}
                {chain.dnsVerification && chain.dnsVerification.totalCount > 0 && (
                  <div style={{ marginTop: 8, paddingTop: 10, borderTop: '1px solid var(--border-light)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                      <strong>DNS Domain Approval ({chain.dnsVerification.verifiedCount}/{chain.dnsVerification.totalCount})</strong>
                      <span className={`badge ${chain.dnsVerification.approved ? 'badge-live' : 'badge-stale'}`}>
                        {chain.dnsVerification.approved ? '✓ Approved' : 'Unverified'} · policy:{chain.dnsVerification.policy}
                      </span>
                    </div>
                    <div className="method-list">
                      {chain.dnsVerification.domains.map((d) => (
                        <div key={d.domain} className="method-row" style={{ padding: '6px 0' }}>
                          <span className="method-key" style={{ textTransform: 'none' }}>{d.recordName}</span>
                          <span className="method-val mono" style={{ fontSize: 11.5 }}>
                            {d.verified ? `✓ Approved (${d.matchedKeyIds.join(', ')})` : '✗ No matching TXT record'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <div style={{ marginTop: 8 }}>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 6 }}>
                    Embed live SVG badge in your README:
                  </div>
                  <img
                    src={`/badge/${manifest.slug}.svg`}
                    alt={`${manifest.name} live TPS badge`}
                    style={{ display: 'block', marginBottom: 6 }}
                  />
                  <pre className="code-block" style={{ marginTop: 4, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
                    {badgeMarkdown}
                  </pre>
                </div>
              </div>
            </div>
          </div>
        </div>

        <DisclaimerBanner onNavigate={onNavigate} />
      </main>
    </>
  );
}
