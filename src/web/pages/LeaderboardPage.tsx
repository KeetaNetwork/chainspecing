import React, { useMemo, useState } from 'react';
import type { ChainSummary } from '../../shared/types';
import { DisclaimerBanner } from '../components/DisclaimerBanner';
import { Sparkline } from '../components/Sparkline';
import { formatAgo, formatCount, formatMs, formatPct, formatTps, formatUsd } from '../lib/format';

interface LeaderboardPageProps {
  chains: ChainSummary[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onNavigate: (path: string) => void;
}

type SortKey = 'maxTps' | 'realtimeTps' | 'theoreticalTps' | 'totalTransactions';

export function LeaderboardPage({ chains, loading, onRefresh, onNavigate }: LeaderboardPageProps) {
  const [networkFilter, setNetworkFilter] = useState<'all' | 'mainnet' | 'testnet'>('all');
  const [peakMode, setPeakMode] = useState<'sustained' | 'burst'>('sustained');
  const [sortBy, setSortBy] = useState<SortKey>('maxTps');
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return chains
      .filter((c) => (networkFilter === 'all' ? true : c.manifest.network === networkFilter))
      .filter((c) => (!q ? true : c.manifest.name.toLowerCase().includes(q) || c.manifest.slug.includes(q)))
      .sort((a, b) => {
        if (sortBy === 'realtimeTps') return b.realtimeTps - a.realtimeTps;
        if (sortBy === 'theoreticalTps') return b.manifest.theoreticalTps - a.manifest.theoreticalTps;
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
  const liveCount = chains.filter((c) => c.live).length;

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <>
      <section className="hero-band">
        <div className="container">
          <div className="hero-top">
            <div>
              <p className="hero-eyebrow">OPEN BLOCKCHAIN PERFORMANCE · ZERO LISTING FEES</p>
              <h1 className="hero-title">Live Network Throughput &amp; Finality</h1>
              <p className="hero-subtitle">
                Free, community-submitted performance stats. Teams register via GitHub PR with a post-quantum{' '}
                <span className="mono" style={{ color: '#fff' }}>SLH-DSA-128s</span> key and publish their own data.
                Keeta Mainnet &amp; Testnet are polled live via the Keeta SDK.
              </p>
            </div>
            <div className="toolbar">
              <button
                type="button"
                className="btn"
                style={{ background: 'rgba(255,255,255,0.08)', color: '#fff', borderColor: '#484646' }}
                onClick={handleManualRefresh}
                disabled={refreshing}
              >
                {refreshing ? 'Polling Keeta SDK…' : '↻ Poll Live'}
              </button>
              <a
                href="/submit"
                className="btn btn-primary"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('/submit');
                }}
              >
                + List Your Chain Free
              </a>
            </div>
          </div>

          <div className="hero-kpis">
            <div className="hero-kpi">
              <div className="hero-kpi-label">Tracked Networks</div>
              <div className="hero-kpi-value">{chains.length}</div>
              <div className="hero-kpi-sub">{liveCount} live · $0 listing fee</div>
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

          <div className="table-wrap">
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
                            <span
                              className="chain-avatar"
                              style={{ background: manifest.accentColor ?? '#2c2a2a' }}
                            >
                              {manifest.symbol.slice(0, 2)}
                            </span>
                            <div>
                              <div className="chain-name" style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                                <span>{manifest.name}</span>
                                {item.market?.priceUsd != null && (
                                  <span
                                    className="mono"
                                    style={{
                                      fontSize: 11.5,
                                      fontWeight: 500,
                                      color: 'var(--text-secondary)',
                                      background: 'var(--bg-canvas)',
                                      border: '1px solid var(--border-light)',
                                      borderRadius: 5,
                                      padding: '1px 6px',
                                    }}
                                  >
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
                                {manifest.ingestionMode === 'keeta-sdk-live' ? (
                                  <span className={`badge ${item.live ? 'badge-live' : 'badge-stale'}`}>
                                    <span className="dot" />
                                    {item.live ? 'SDK Live' : 'Stale'}
                                  </span>
                                ) : (
                                  <span className="badge badge-pqc">SLH-DSA-128s</span>
                                )}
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
                          <div className="cell-sub" title={manifest.historicalBaseline ? `Preserved from ${manifest.historicalBaseline.source}` : undefined}>
                            {manifest.historicalBaseline ? 'archived peak' : 'live peak'}
                          </div>
                        </td>
                        <td className="right">
                          <div className="cell-primary">{formatTps(manifest.theoreticalTps)} tx/s</div>
                          <div className="cell-sub">design cap</div>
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
        </div>

        <DisclaimerBanner onNavigate={onNavigate} />
      </main>
    </>
  );
}
