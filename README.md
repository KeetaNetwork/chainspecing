# chainspecing.xyz

Open-source blockchain performance tracker where network teams publish and maintain their own throughput, finality, and methodology data for free.

Operated by [keeta.com](https://keeta.com) for the benefit of a healthy, open, and transparent cryptocurrency community.

## How It Works

1. **Open Registry via GitHub PR + DNS Verification:** Teams register their network metadata, reporting methodology, optional CoinGecko token ID, logo, `dnsVerificationDomains` (one or more domains), and a post-quantum **`SLH-DSA-128s` (NIST FIPS 205)** public key under `chains/<slug>/manifest.json`. Publishing a `TXT` record at `_chainspecing.<domain>` with `v=chainspecing1; slug=<slug>; alg=SLH-DSA-SHA2-128s; pk=<pubkey>` proves the domain owner approves the publisher key.
2. **Scoped Post-Quantum Publishing:** Once a pull request is approved and merged, the registered `SLH-DSA-128s` key is authorized to publish signed metrics exclusively to `POST /api/v1/ingest/<slug>` (throttled to 1 update every 30 seconds).
3. **Transparent Methodology & Terms:** Every listing declares how it calculates TPS, finality, and peak windows. All published stats are self-reported and provided "as is"—under [chainspecing.xyz/terms](https://chainspecing.xyz/terms), we reserve the right to request proof of any published stats and to suspend or remove any listing at any time.

## Listing Your Network

1. Generate an `SLH-DSA-SHA2-128s` keypair locally (never commit your secret key):
   ```bash
   pnpm install
   pnpm cli keygen --alg SLH-DSA-SHA2-128s --id mychain-2026-01
   ```
2. Copy `chains/_template/manifest.json` to `chains/<your-slug>/manifest.json`, add your public key, `reportingMethodology`, and optional `logo.{svg,png,jpg}`, then validate:
   ```bash
   pnpm validate:chains
   ```
3. Open a Pull Request and confirm the [Terms & Listing Policy](https://chainspecing.xyz/terms) checklist.
4. Once merged, push signed updates using the CLI or `signIngestPayload()` helper:
   ```bash
   CHAINSPECING_SECRET_KEY="<secret>" pnpm cli publish \
     --url https://chainspecing.xyz \
     --slug <your-slug> \
     --key-id mychain-2026-01 \
     --tps 420.5 \
     --tx-window 25230
   ```

## Public API & Badges

- `GET https://chainspecing.xyz/api/v1/chains` — Live summaries across listed networks
- `GET https://chainspecing.xyz/api/v1/chains/:slug/history?range=1h|24h|7d|30d` — Rolling 30-day chart data
- `GET https://chainspecing.xyz/api/v1/chains/:slug/proof` — Latest signed provenance record
- `GET https://chainspecing.xyz/badge/:slug.svg` — Embeddable live TPS SVG badge

## License

[MIT](LICENSE)
