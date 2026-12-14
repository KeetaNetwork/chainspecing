## List / Update Network on `chainspecing.xyz`

**Network Slug:** `chains/<your-slug>/manifest.json`
**Network Name:** 
**Category:** `L1` / `L2` / `Sidechain` / `DAG`
**Architecture:** `Linear` / `DAG` / `Sharded`
**Collector / Methodology Repo URL (optional but recommended):** 

### PQC Key & DNS Ownership Checklist (`SLH-DSA-SHA2-128s`, NIST FIPS 205)
- [ ] Generated keypair locally with `pnpm cli keygen --slug <slug> --domains <your-domain>` (private key NEVER committed).
- [ ] Added 32-byte `SLH-DSA-SHA2-128s` `publicKeyBase64Url` under `publisherKeys` in `chains/<slug>/manifest.json`.
- [ ] Added `dnsVerificationDomains` (one or more domains owned by the network/foundation) and published `TXT` record(s) at `_chainspecing.<domain>` with `v=chainspecing1; slug=<slug>; alg=SLH-DSA-SHA2-128s; pk=<publicKeyBase64Url>`.
- [ ] Verified locally with `pnpm validate:chains --check-dns` (or `pnpm cli verify-dns <slug>`).
- [ ] Did not modify any other network's manifest or keys.

### Self-Reported Stats & Terms Acceptance (Required)
- [ ] I confirm that our team will report truthful, accurate, and non-misleading network statistics calculated in accordance with our declared `reportingMethodology`.
- [ ] I understand that all published statistics on `chainspecing.xyz` are **self-reported** and labeled as such, and that `chainspecing.xyz` makes no representation that any published stats are accurate.
- [ ] I agree to the `chainspecing.xyz` [Terms & Listing Policy](https://chainspecing.xyz/terms), including that `chainspecing.xyz` reserves the right to request verifiable proof of any published stats and reserves the right to suspend, revoke publisher keys, or remove any network at any time for any reason without prior notice.
