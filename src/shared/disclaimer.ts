export const SITE_NAME = 'chainspecing.xyz';
export const CURRENT_TERMS_VERSION = '2026-12-09';

export const SELF_REPORTED_DISCLAIMER =
  'All network statistics on chainspecing.xyz are self-reported by network teams (or polled from public network endpoints) and provided "as is." We do not independently verify, endorse, or represent any published metrics as accurate. A post-quantum SLH-DSA-128s signature confirms publisher identity only.';

export const TERMS_SUMMARY_BULLETS = [
  'Requirement of Accurate Reporting: Publishing teams must report truthful, accurate, and non-misleading network statistics derived from real network activity and calculated strictly in accordance with their declared reporting methodology. Fabricating, artificially inflating, double-counting, or misrepresenting throughput, block counts, transaction totals, or finality is strictly prohibited.',
  'No Representation of Accuracy by chainspecing.xyz: Metrics displayed on chainspecing.xyz are self-reported by publishing teams or read from public network endpoints. chainspecing.xyz makes no independent warranty or representation regarding accuracy, completeness, or fitness for any purpose.',
  'Right to Request Proof: chainspecing.xyz reserves the right to request verifiable supporting proof for any published metric (including open-source collector code, public RPC/explorer queries, block hashes, time-window logs, or independent benchmark artifacts) at any time.',
  'Unilateral Right to Suspend or Remove: If inaccurate reporting is suspected, if requested proof is not provided promptly, or at any time for any reason or no reason, with or without prior notice, chainspecing.xyz reserves the sole and absolute right to mark any listing under review, revoke publisher keys, hide metrics, or permanently remove any network.',
  'PQC Identity Only: SLH-DSA-128s (NIST FIPS 205) signatures cryptographically bind submissions to the publisher key approved in the public GitHub repository; they do not constitute an audit or endorsement by chainspecing.xyz.',
] as const;
