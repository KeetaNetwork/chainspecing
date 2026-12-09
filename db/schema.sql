-- Cloudflare D1 Schema for chainspecing.xyz
-- Run locally:  pnpm db:migrate:local
-- Run remotely: pnpm db:migrate:remote

CREATE TABLE IF NOT EXISTS samples_raw (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL,
  ts INTEGER NOT NULL,
  window_seconds INTEGER NOT NULL,
  tps REAL NOT NULL,
  bps REAL,
  ops_per_block REAL,
  tx_count_window INTEGER NOT NULL,
  total_tx INTEGER,
  block_count INTEGER,
  block_time_ms REAL,
  finality_ms REAL,
  settlement_p50_ms REAL,
  settlement_p95_ms REAL,
  representative_count INTEGER,
  reps_healthy INTEGER,
  reps_total INTEGER,
  rep_tx_skew INTEGER,
  source TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_samples_raw_slug_ts ON samples_raw (slug, ts DESC);

CREATE TABLE IF NOT EXISTS samples_hourly (
  slug TEXT NOT NULL,
  hour_ts INTEGER NOT NULL,
  avg_tps REAL NOT NULL,
  max_tps REAL NOT NULL,
  avg_bps REAL,
  avg_ops_per_block REAL,
  tx_count INTEGER NOT NULL,
  avg_block_time_ms REAL,
  avg_finality_ms REAL,
  sample_count INTEGER NOT NULL,
  PRIMARY KEY (slug, hour_ts)
);

CREATE TABLE IF NOT EXISTS chain_state (
  slug TEXT PRIMARY KEY,
  last_ts INTEGER NOT NULL,
  last_tps REAL NOT NULL,
  last_bps REAL,
  last_ops_per_block REAL,
  last_raw_total_tx INTEGER,
  last_raw_block_count INTEGER,
  tx_count_offset INTEGER NOT NULL DEFAULT 0,
  block_count_offset INTEGER NOT NULL DEFAULT 0,
  total_tx INTEGER,
  total_blocks INTEGER,
  max_tps_sustained REAL NOT NULL DEFAULT 0,
  max_tps_sustained_at INTEGER,
  max_tps_burst REAL NOT NULL DEFAULT 0,
  max_tps_burst_at INTEGER,
  last_block_time_ms REAL,
  last_finality_ms REAL,
  last_settlement_p50_ms REAL,
  last_settlement_p95_ms REAL,
  last_settlement_histogram_json TEXT,
  representative_count INTEGER,
  reps_healthy INTEGER,
  reps_total INTEGER,
  rep_tx_skew INTEGER,
  rep_latency_ms REAL,
  last_proof_json TEXT,
  status_override TEXT
);

CREATE TABLE IF NOT EXISTS used_nonces (
  nonce TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_used_nonces_expires ON used_nonces (expires_at);
