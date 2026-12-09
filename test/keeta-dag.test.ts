import { describe, expect, it } from 'vitest';
import { aggregateRepResults, computeSettlementMetrics } from '../src/worker/keeta-poller';
import { applyResetProofCounter } from '../src/worker/storage';
import type { SettlementHistogram } from '../src/shared/types';

describe('Keeta DAG parallel monitoring', () => {
  it('computes P50, P95, and mean settlement latency from histogram delta', () => {
    const prev: SettlementHistogram = {
      '300ms': { count: 100, range: [201, 300] },
      '400ms': { count: 200, range: [301, 400] },
      '1000ms': { count: 50, range: [901, 1000] },
    };
    const curr: SettlementHistogram = {
      '300ms': { count: 120, range: [201, 300] }, // +20 @ ~250ms
      '400ms': { count: 270, range: [301, 400] }, // +70 @ ~350ms
      '1000ms': { count: 60, range: [901, 1000] }, // +10 @ ~950ms
    };

    const stats = computeSettlementMetrics(curr, prev);
    expect(stats.sampleCount).toBe(100);
    expect(stats.p50Ms).toBe(351);
    expect(stats.p95Ms).toBe(951);
    expect(stats.meanMs).toBeGreaterThan(350);
    expect(stats.meanMs).toBeLessThan(450);
  });

  it('tracks multi-representative DAG quorum and tx skew', () => {
    const snap = aggregateRepResults('main', [
      {
        endpoint: 'https://rep1.main.network.api.keeta.com/api',
        ok: true,
        latencyMs: 120,
        ledger: { blockCount: 1218332, transactionCount: 83308565, representativeCount: 4 },
      },
      {
        endpoint: 'https://rep2.main.network.api.keeta.com/api',
        ok: true,
        latencyMs: 160,
        ledger: { blockCount: 1218330, transactionCount: 83308560, representativeCount: 4 },
      },
      {
        endpoint: 'https://rep3.main.network.api.keeta.com/api',
        ok: false,
        latencyMs: 4500,
      },
    ]);

    expect(snap).not.toBeNull();
    expect(snap!.repsHealthy).toBe(2);
    expect(snap!.repsTotal).toBe(3);
    expect(snap!.rawTotalTx).toBe(83308565);
    expect(snap!.repTxSkew).toBe(5);
    expect(snap!.repLatencyMs).toBe(140);
  });

  it('preserves cumulative totals across testnet resets while ignoring lagging-rep dips', () => {
    const beforeReset = applyResetProofCounter(969073, 968895, 0, 968895, true);
    expect(beforeReset.effectiveTotal).toBe(969073);

    // Small dip from a lagging representative must NOT trigger a reset or double-count
    const repDip = applyResetProofCounter(83308565, 83311110, 0, 83308560, false);
    expect(repDip.offset).toBe(0);
    expect(repDip.effectiveTotal).toBe(83311110);
    expect(repDip.wasReset).toBe(false);

    // Genuine testnet wipe (>50% drop) banks prior counter into offset
    const afterReset = applyResetProofCounter(500, 969073, 0, 968895, true);
    expect(afterReset.offset).toBe(969073);
    expect(afterReset.effectiveTotal).toBe(969573);
    expect(afterReset.wasReset).toBe(true);
  });
});
