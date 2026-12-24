export type PqcAlgorithm = 'SLH-DSA-SHA2-128s' | 'SLH-DSA-SHAKE-128s';

export type NetworkKind = 'mainnet' | 'testnet';
export type ChainCategory = 'L1' | 'L2' | 'Sidechain' | 'Appchain';
export type ChainArchitecture = 'DAG' | 'Linear' | 'Sharded';
export type IngestionMode = 'keeta-sdk-live' | 'pqc-push';
export type ListingStatus = 'active' | 'under_review' | 'suspended' | 'removed';
export type TpsUnit = 'transactions' | 'operations' | 'user-operations';
export type FinalityModel = 'deterministic' | 'probabilistic' | 'optimistic-rollup' | 'zk-rollup';

export interface ReportingMethodology {
  summary: string;
  tpsUnit: TpsUnit;
  includesFailedTx: boolean;
  includesVoteTx: boolean;
  sustainedWindowLabel: string;
  burstWindowLabel?: string;
  finalityModel: FinalityModel;
  finalityDefinition: string;
  dataSource: string;
  methodologyUrl?: string;
}

export interface PublisherKey {
  id: string;
  alg: PqcAlgorithm;
  publicKeyBase64Url: string;
  status: 'active' | 'revoked';
  addedAt: string;
}

export type DnsApprovalPolicy = 'any' | 'all';

export interface DnsDomainVerification {
  domain: string;
  recordName: string;
  verified: boolean;
  matchedKeyIds: string[];
  checkedAt: number;
  /** Set when DNS could not be queried, so a missing match says nothing about the record itself */
  lookupFailed?: boolean;
}

export interface DnsVerificationSummary {
  policy: DnsApprovalPolicy;
  approved: boolean;
  verifiedCount: number;
  totalCount: number;
  domains: DnsDomainVerification[];
}

export interface HistoricalBaseline {
  capturedAt: string;
  maxTpsSustained: number;
  maxTpsBurst: number;
  totalTransactionsAtCapture: number;
  blockTimeMsAtCapture?: number;
}

export interface ChainManifest {
  slug: string;
  name: string;
  symbol: string;
  network: NetworkKind;
  category: ChainCategory;
  architecture: ChainArchitecture;
  ingestionMode: IngestionMode;
  keetaNetwork?: 'main' | 'test';
  listingStatus: ListingStatus;
  termsAcceptedVersion: string;
  launchedAt?: string;
  consensus: string;
  theoreticalTps: number | null;
  theoreticalTpsLabel?: string;
  finalityLabel: string;
  description: string;
  explorerUrl: string;
  websiteUrl: string;
  docsUrl?: string;
  collectorRepoUrl?: string;
  coingeckoId?: string;
  logoUrl?: string;
  accentColor?: string;
  methodologyNotes: string;
  reportingMethodology?: ReportingMethodology;
  historicalBaseline?: HistoricalBaseline;
  dnsVerificationDomains?: string[];
  dnsApprovalPolicy?: DnsApprovalPolicy;
  requireDnsApproval?: boolean;
  publisherKeys: PublisherKey[];
}

export interface IngestMetricsPayload {
  schemaVersion: '1';
  slug: string;
  windowSeconds: number;
  tps: number;
  txCountWindow: number;
  bps?: number;
  opsPerBlock?: number;
  totalTransactions?: number;
  blockCount?: number;
  blockTimeMs?: number;
  finalityMs?: number;
  settlementP50Ms?: number;
  settlementP95Ms?: number;
  maxTpsSustained?: number;
  maxTpsBurst?: number;
  representativeCount?: number;
  repsHealthy?: number;
  repsTotal?: number;
  repTxSkew?: number;
}

export interface SignedIngestEnvelope {
  alg: PqcAlgorithm;
  keyId: string;
  timestamp: number;
  nonce: string;
  signature: string;
  payload: IngestMetricsPayload;
}

export interface ChainProofRecord {
  mode: 'pqc-signed' | 'keeta-sdk-live';
  alg?: PqcAlgorithm;
  keyId?: string;
  timestamp: number;
  nonce?: string;
  payloadHash?: string;
  signature?: string;
  payload?: IngestMetricsPayload;
  repEndpoints?: string[];
}

export interface TokenMarketData {
  coingeckoId: string;
  priceUsd: number | null;
  priceChange24hPct: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  volume24hUsd: number | null;
  marketCapRank: number | null;
  imageUrl?: string | null;
  coingeckoUrl: string;
  updatedAt: number;
}

export interface ChainSummary {
  manifest: ChainManifest;
  market: TokenMarketData | null;
  dnsVerification: DnsVerificationSummary | null;
  live: boolean;
  stale: boolean;
  lastUpdated: number | null;
  realtimeTps: number;
  realtimeTps1h: number;
  realtimeTps24h: number;
  bps: number | null;
  opsPerBlock: number | null;
  maxTpsSustained: number;
  maxTpsBurst: number;
  totalTransactions: number;
  totalBlocks: number | null;
  blockTimeMs: number | null;
  finalityMs: number | null;
  settlementP50Ms: number | null;
  settlementP95Ms: number | null;
  representativeCount: number | null;
  repsHealthy: number | null;
  repsTotal: number | null;
  repTxSkew: number | null;
  repLatencyMs: number | null;
  sparkline: number[];
  hasProof: boolean;
}

export interface HistoryPoint {
  ts: number;
  tps: number;
  maxTps?: number;
  bps: number | null;
  opsPerBlock: number | null;
  txCount: number;
  blockTimeMs: number | null;
  finalityMs: number | null;
}

export interface SettlementBucket {
  count: number;
  range: [number, number];
}

export type SettlementHistogram = Record<string, SettlementBucket>;
