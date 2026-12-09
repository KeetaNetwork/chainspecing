import React, { useState } from 'react';
import type { ChainSummary } from '../../shared/types';
import { DisclaimerBanner } from '../components/DisclaimerBanner';
import { formatCount, formatMs, formatTps, formatUsd } from '../lib/format';

interface ComparePageProps {
  chains: ChainSummary[];
  onNavigate: (path: string) => void;
}

export function ComparePage({ chains, onNavigate }: ComparePageProps) {
  const [selected, setSelected] = useState<string[]>(() => chains.slice(0, 3).map((c) => c.manifest.slug));

  const toggle = (slug: string) => {
    setSelected((prev) => (prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug].slice(0, 4)));
  };

  const activeChains = chains.filter((c) =>
    selected.length > 0 ? selected.includes(c.manifest.slug) : true,
  );

  return (
    <>
      <section className="hero-band" style={{ paddingBottom: 64 }}>
        <div className="container">
          <p className="hero-eyebrow">SIDE-BY-SIDE COMPARISON</p>
          <h1 className="hero-title">Compare Networks</h1>
          <p className="hero-subtitle">
            Compare live throughput, peak recorded TPS, parallel DAG density, settlement latency, and cumulative ledger volume.
          </p>
        </div>
      </section>

      <main className="container main-overlap">
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Select Networks</h2>
            <div className="toolbar">
              {chains.map((c) => {
                const isOn = activeChains.some((a) => a.manifest.slug === c.manifest.slug);
                return (
                  <button
                    key={c.manifest.slug}
                    type="button"
                    className={`btn${isOn ? ' btn-dark' : ''}`}
                    onClick={() => toggle(c.manifest.slug)}
                  >
                    {c.manifest.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table compare-table">
              <thead>
                <tr>
                  <th>Metric</th>
                  {activeChains.map((c) => (
                    <th key={c.manifest.slug} className="right">
                      {c.manifest.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Architecture</td>
                  {activeChains.map((c) => (
                    <td key={c.manifest.slug} className="right mono">
                      {c.manifest.category} · {c.manifest.architecture}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>Real-Time TPS</td>
                  {activeChains.map((c) => (
                    <td key={c.manifest.slug} className="right cell-primary">
                      {formatTps(c.realtimeTps)} tx/s
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>Max Recorded TPS (Sustained)</td>
                  {activeChains.map((c) => (
                    <td key={c.manifest.slug} className="right cell-primary">
                      {formatTps(c.maxTpsSustained)} tx/s
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>Max Recorded TPS (Burst)</td>
                  {activeChains.map((c) => (
                    <td key={c.manifest.slug} className="right mono">
                      {formatTps(c.maxTpsBurst)} tx/s
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>Theoretical TPS</td>
                  {activeChains.map((c) => (
                    <td key={c.manifest.slug} className="right mono">
                      {c.manifest.theoreticalTps != null
                        ? `${formatTps(c.manifest.theoreticalTps)} tx/s`
                        : (c.manifest.theoreticalTpsLabel ?? 'Uncapped')}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>Parallel Ops / Block</td>
                  {activeChains.map((c) => (
                    <td key={c.manifest.slug} className="right mono">
                      {c.opsPerBlock != null ? `${c.opsPerBlock.toFixed(1)} ops/blk` : '—'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>Finality / P50 Settlement</td>
                  {activeChains.map((c) => (
                    <td key={c.manifest.slug} className="right mono">
                      {c.manifest.finalityLabel} ({formatMs(c.settlementP50Ms)})
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>TPS Unit &amp; Methodology</td>
                  {activeChains.map((c) => (
                    <td key={c.manifest.slug} className="right mono" style={{ fontSize: 12 }}>
                      {c.manifest.reportingMethodology
                        ? `${c.manifest.reportingMethodology.tpsUnit} · failed:${c.manifest.reportingMethodology.includesFailedTx ? 'yes' : 'no'} · votes:${c.manifest.reportingMethodology.includesVoteTx ? 'yes' : 'no'}`
                        : '—'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>Total Transactions</td>
                  {activeChains.map((c) => (
                    <td key={c.manifest.slug} className="right mono">
                      {formatCount(c.totalTransactions)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>Token Price / Market Cap</td>
                  {activeChains.map((c) => (
                    <td key={c.manifest.slug} className="right mono">
                      {c.market?.priceUsd != null
                        ? `${formatUsd(c.market.priceUsd)} (${formatUsd(c.market.marketCapUsd)})`
                        : '—'}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <DisclaimerBanner onNavigate={onNavigate} />
      </main>
    </>
  );
}
