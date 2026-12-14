import React, { useMemo, useState } from 'react';
import type { ChainSummary } from '../../shared/types';
import { DisclaimerBanner } from '../components/DisclaimerBanner';
import { Sparkline } from '../components/Sparkline';
import { formatAgo, formatCount, formatMs, formatPct, formatTps, formatUsd } from '../lib/format';

interface LeaderboardPageProps {
  chains: ChainSummary[];
  loading: boolean;
  onNavigate: (path: string) => void;
}

type SortKey = 'maxTps' | 'realtimeTps' | 'theoreticalTps' | 'totalTransactions';

export function LeaderboardPage({ chains, loading, onNavigate }: LeaderboardPageProps) {
  const [networkFilter, setNetworkFilter] = useState<'all' | 'mainnet' | 'testnet'>('all');
  const [peakMode, setPeakMode] = useState<'sustained' | 'burst'>('sustained');
  const [sortBy, setSortBy] = useState<SortKey>('maxTps');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return chains
      .filter((c) => (networkFilter === 'all' ? true : c.manifest.network === networkFilter))
      .filter((c) => (!q ? true : c.manifest.name.toLowerCase().includes(q) || c.manifest.slug.includes(q)))
      .sort((a, b) => {
        if (sortBy === 'realtimeTps') return b.realtimeTps - a.realtimeTps;
        if (sortBy === 'theoreticalTps') {
          const aCap = a.manifest.theoreticalTps ?? Number.POSITIVE_INFINITY;
          const bCap = b.manifest.theoreticalTps ?? Number.POSITIVE_INFINITY;
          return bCap - aCap;
        }
        if (sortBy === 'totalTransactions') return b.totalTransactions - a.totalTransactions;
        const aMax = peakMode === 'sustained' ? a.maxTpsSustained : a.maxTpsBurst;
        const bMax = peakMode === 'sustained' ? b.maxTpsSustained : b.maxTpsBurst;
        return bMax - aMax;
      });
  }, [chains, networkFilter, peakMode, sortBy, search]);

  const totalTxAll = chains.reduce((acc, c) => acc + c.totalTransactions, 0);
  const highestPeak = chains.reduce(
    (acc, c) => Math.max(acc, peakMode === 'sustained' ? c.maxTpsSustained : c.maxTpsBurst),
    0,
  );
  const combinedLiveTps = chains.reduce((acc, c) => acc + c.realtimeTps, 0);
  const mainnetCount = chains.filter((c) => c.manifest.network === 'mainnet').length;
  const testnetCount = chains.filter((c) => c.manifest.network === 'testnet').length;

  return (
    <>
      <section className="hero-band">
        <div className="container">
          <div className="hero-top">
            <div>
              <p className="hero-eyebrow">OPEN BLOCKCHAIN PERFORMANCE</p>
              <h1 className="hero-title">Live Network Throughput &amp; Finality</h1>
            </div>
          </div>

          <div className="hero-kpis">
            <div className="hero-kpi">
              <div className="hero-kpi-label">Tracked Networks</div>
              <div className="hero-kpi-value">{chains.length}</div>
              <div className="hero-kpi-sub">
                {mainnetCount} mainnet · {testnetCount} testnet
              </div>
            </div>
            <div className="hero-kpi">
              <div className="hero-kpi-label">Combined Live TPS</div>
              <div className="hero-kpi-value">{formatTps(combinedLiveTps)}</div>
              <div className="hero-kpi-sub">parallel ops / sec</div>
            </div>
            <div className="hero-kpi">
              <div className="hero-kpi-label">
                Top Recorded TPS ({peakMode === 'sustained' ? '100-blk' : '1-blk'})
              </div>
              <div className="hero-kpi-value" style={{ color: 'var(--accent-coral)' }}>
                {formatTps(highestPeak)}
              </div>
              <div className="hero-kpi-sub">reset-proof high-water mark</div>
            </div>
            <div className="hero-kpi">
              <div className="hero-kpi-label">Cumulative Transactions</div>
              <div className="hero-kpi-value">{formatCount(totalTxAll)}</div>
              <div className="hero-kpi-sub">across tracked ledgers</div>
            </div>
          </div>
        </div>
      </section>

      <main className="container main-overlap">
        <div className="card">
          <div className="card-header">
            <div className="toolbar">
              <div className="pill-group" role="tablist" aria-label="Network filter">
                {(['all', 'mainnet', 'testnet'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    className={`pill-btn${networkFilter === tab ? ' active' : ''}`}
                    onClick={() => setNetworkFilter(tab)}
                  >
                    {tab === 'all' ? 'All Networks' : tab === 'mainnet' ? 'Mainnet' : 'Testnet'}
                  </button>
                ))}
              </div>

              <div className="pill-group" role="tablist" aria-label="Peak TPS window">
                <button
                  type="button"
                  className={`pill-btn${peakMode === 'sustained' ? ' active' : ''}`}
                  onClick={() => setPeakMode('sustained')}
                >
                  Max TPS (Sustained)
                </button>
                <button
                  type="button"
                  className={`pill-btn${peakMode === 'burst' ? ' active' : ''}`}
                  onClick={() => setPeakMode('burst')}
                >
                  Max TPS (Burst)
                </button>
              </div>
            </div>

            <div className="toolbar">
              <input
                type="search"
                className="input"
                placeholder="Filter networks…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Filter networks"
              />
            </div>
          </div>

          {/* Desktop / Tablet Table */}
          <div className="table-wrap desktop-only">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 36 }}>#</th>
                  <th>Network</th>
                  <th className="right" onClick={() => setSortBy('realtimeTps')}>
                    Real-Time TPS {sortBy === 'realtimeTps' ? '↓' : ''}
                  </th>
                  <th className="right" onClick={() => setSortBy('maxTps')}>
                    Max TPS {sortBy === 'maxTps' ? '↓' : ''}
                  </th>
                  <th className="right" onClick={() => setSortBy('theoreticalTps')}>
                    Theoretical {sortBy === 'theoreticalTps' ? '↓' : ''}
                  </th>
                  <th className="right">Finality</th>
                  <th className="right" onClick={() => setSortBy('totalTransactions')}>
                    Total Txns {sortBy === 'totalTransactions' ? '↓' : ''}
                  </th>
                  <th className="right">Trend</th>
                </tr>
              </thead>
              <tbody>
                {loading && chains.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: 36, color: 'var(--text-muted)' }}>
                      Loading live network telemetry…
                    </td>
                  </tr>
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: 36, color: 'var(--text-muted)' }}>
                      No matching networks. Want to add yours for free?{' '}
                      <a
                        href="/submit"
                        onClick={(e) => {
                          e.preventDefault();
                          onNavigate('/submit');
                        }}
                      >
                        Open a PR →
                      </a>
                    </td>
                  </tr>
                ) : (
                  filtered.map((item, idx) => {
                    const { manifest } = item;
                    const maxTps = peakMode === 'sustained' ? item.maxTpsSustained : item.maxTpsBurst;
                    const isDag = manifest.architecture === 'DAG';
                    return (
                      <tr
                        key={manifest.slug}
                        style={{ cursor: 'pointer' }}
                        onClick={() => onNavigate(`/chain/${manifest.slug}`)}
                      >
                        <td className="mono" style={{ color: 'var(--text-caption)' }}>
                          {idx + 1}
                        </td>
                        <td>
                          <div className="chain-cell">
                            {manifest.logoUrl ? (
                              <img
                                src={manifest.logoUrl}
                                alt={manifest.name}
                                width={32}
                                height={32}
                                className="chain-avatar-img"
                              />
                            ) : (
                              <span
                                className="chain-avatar"
                                style={{ background: manifest.accentColor ?? '#2c2a2a' }}
                              >
                                {manifest.symbol.slice(0, 2)}
                              </span>
                            )}
                            <div>
                              <div className="chain-name" style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                                <span>{manifest.name}</span>
                                {item.market?.priceUsd != null && (
                                  <span className="price-pill mono">
                                    {formatUsd(item.market.priceUsd)}
                                    {item.market.priceChange24hPct != null && (
                                      <span
                                        style={{
                                          marginLeft: 5,
                                          color: item.market.priceChange24hPct >= 0 ? 'var(--accent-green)' : 'var(--accent-red)',
                                        }}
                                      >
                                        {formatPct(item.market.priceChange24hPct)}
                                      </span>
                                    )}
                                  </span>
                                )}
                              </div>
                              <div className="chain-meta">
                                <span>{manifest.category}</span>
                                <span>·</span>
                                <span>{manifest.network}</span>
                                {isDag && <span className="badge badge-dag">DAG</span>}
                                {item.dnsVerification?.approved && (
                                  <span
                                    className="badge badge-live"
                                    title={`DNS TXT approved by: ${item.dnsVerification.domains.filter((d) => d.verified).map((d) => d.domain).join(', ')}`}
                                  >
                                    ✓ DNS Verified
                                  </span>
                                )}
                                {manifest.ingestionMode === 'pqc-push' && (
                                  <span className="badge badge-pqc">SLH-DSA-128s</span>
                                )}
                                {!item.live && <span className="badge badge-stale">Stale</span>}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="right">
                          <div className="cell-primary">{formatTps(item.realtimeTps)} tx/s</div>
                          <div className="cell-sub">
                            {isDag && item.opsPerBlock != null
                              ? `${item.opsPerBlock.toFixed(1)} ops/blk`
                              : formatAgo(item.lastUpdated)}
                          </div>
                        </td>
                        <td className="right">
                          <div className="cell-primary" style={{ color: 'var(--text-primary)' }}>
                            {formatTps(maxTps)} tx/s
                          </div>
                        </td>
                        <td className="right">
                          <div className="cell-primary">
                            {manifest.theoreticalTps != null
                              ? `${formatTps(manifest.theoreticalTps)} tx/s`
                              : (manifest.theoreticalTpsLabel ?? 'Uncapped')}
                          </div>
                        </td>
                        <td className="right">
                          <div className="cell-primary">{manifest.finalityLabel}</div>
                          <div className="cell-sub">
                            {item.settlementP50Ms != null
                              ? `P50 ${formatMs(item.settlementP50Ms)}`
                              : item.blockTimeMs != null
                                ? `avg ${formatMs(item.blockTimeMs)}`
                                : '—'}
                          </div>
                        </td>
                        <td className="right">
                          <div className="cell-primary">{formatCount(item.totalTransactions)}</div>
                          <div className="cell-sub">
                            {item.totalBlocks != null ? `${formatCount(item.totalBlocks)} blks` : 'all-time'}
                          </div>
                        </td>
                        <td className="right">
                          <Sparkline values={item.sparkline} color={manifest.accentColor ?? '#ff886d'} />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Native Mobile Card List */}
          <div className="mobile-only mobile-chain-list">
            {loading && chains.length === 0 ? (
              <div style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}>
                Loading live network telemetry…
              </div>
            ) : filtered.length === 0 ? (
              <div style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}>
                No matching networks.
              </div>
            ) : (
              filtered.map((item, idx) => {
                const { manifest } = item;
                const maxTps = peakMode === 'sustained' ? item.maxTpsSustained : item.maxTpsBurst;
                const isDag = manifest.architecture === 'DAG';
                return (
                  <button
                    key={manifest.slug}
                    type="button"
                    className="mobile-chain-card"
                    onClick={() => onNavigate(`/chain/${manifest.slug}`)}
                  >
                    <div className="mobile-chain-top">
                      <div className="chain-cell">
                        <span className="mono" style={{ color: 'var(--text-caption)', fontSize: 12, width: 16 }}>
                          {idx + 1}
                        </span>
                        {manifest.logoUrl ? (
                          <img
                            src={manifest.logoUrl}
                            alt={manifest.name}
                            width={34}
                            height={34}
                            className="chain-avatar-img"
                          />
                        ) : (
                          <span
                            className="chain-avatar"
                            style={{ background: manifest.accentColor ?? '#2c2a2a' }}
                          >
                            {manifest.symbol.slice(0, 2)}
                          </span>
                        )}
                        <div style={{ textAlign: 'left' }}>
                          <div className="chain-name">{manifest.name}</div>
                          <div className="chain-meta">
                            <span>{manifest.category}</span>
                            <span>·</span>
                            <span>{manifest.network}</span>
                            {isDag && <span className="badge badge-dag">DAG</span>}
                            {item.dnsVerification?.approved && (
                              <span className="badge badge-live">✓ DNS</span>
                            )}
                            {!item.live && <span className="badge badge-stale">Stale</span>}
                          </div>
                        </div>
                      </div>
                      {item.market?.priceUsd != null && (
                        <span className="price-pill mono">
                          {formatUsd(item.market.priceUsd)}
                          {item.market.priceChange24hPct != null && (
                            <span
                              style={{
                                marginLeft: 4,
                                color: item.market.priceChange24hPct >= 0 ? 'var(--accent-green)' : 'var(--accent-red)',
                              }}
                            >
                              {formatPct(item.market.priceChange24hPct)}
                            </span>
                          )}
                        </span>
                      )}
                    </div>

                    <div className="mobile-chain-stats">
                      <div className="mobile-stat">
                        <span className="mobile-stat-label">Real-Time TPS</span>
                        <span className="mobile-stat-val">{formatTps(item.realtimeTps)} tx/s</span>
                        <span className="mobile-stat-sub">
                          {isDag && item.opsPerBlock != null ? `${item.opsPerBlock.toFixed(1)} ops/blk` : formatAgo(item.lastUpdated)}
                        </span>
                      </div>
                      <div className="mobile-stat">
                        <span className="mobile-stat-label">Max TPS</span>
                        <span className="mobile-stat-val">{formatTps(maxTps)} tx/s</span>
                        <span className="mobile-stat-sub">
                          {manifest.theoreticalTps != null
                            ? `cap ${formatTps(manifest.theoreticalTps)}`
                            : (manifest.theoreticalTpsLabel ?? 'Uncapped')}
                        </span>
                      </div>
                      <div className="mobile-stat">
                        <span className="mobile-stat-label">Finality</span>
                        <span className="mobile-stat-val">{manifest.finalityLabel}</span>
                        <span className="mobile-stat-sub">
                          {item.settlementP50Ms != null ? `P50 ${formatMs(item.settlementP50Ms)}` : '—'}
                        </span>
                      </div>
                      <div className="mobile-stat">
                        <span className="mobile-stat-label">Total Txns</span>
                        <span className="mobile-stat-val">{formatCount(item.totalTransactions)}</span>
                        <span className="mobile-stat-sub">
                          {item.totalBlocks != null ? `${formatCount(item.totalBlocks)} blks` : 'all-time'}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <DisclaimerBanner onNavigate={onNavigate} />
      </main>
    </>
  );
}
