# chainspecing.xyz

Free, open-source blockchain performance tracker running on a cheap Cloudflare stack (**Workers + D1 + KV + Assets**).

- **$0 to list, forever:** Teams open a public GitHub PR registering their network manifest and a **Post-Quantum `SLH-DSA-128s` (NIST FIPS 205)** public key. Once approved and merged, their key is authorized to publish stats **exclusively** for their network (`POST /api/v1/ingest/:slug`).
- **Keeta Live DAG Monitoring:** Keeta Mainnet and Keeta Testnet are polled live directly inside the Cloudflare Worker Cron Trigger via `@keetanetwork/keetanet-client` across representatives—tracking parallel operations/sec (TPS), parallel blocks/sec (BPS), ops/block density, settlement P50/P95 latency histograms, and multi-representative DAG skew, with archived Chainspect high-water marks preserved against resets.
- **Self-Reported Disclaimer & Moderation:** All published metrics are explicitly labeled as self-reported and not represented as accurate. Under `/terms`, `chainspecing.xyz` reserves the right to request verifiable proof of any stats and to suspend, revoke keys, or remove any listing at any time for any reason.

## Quick Start (Local)

```bash
pnpm install
pnpm validate:chains
pnpm db:migrate:local
pnpm dev
```

Open `http://127.0.0.1:8787` — Keeta Mainnet & Testnet poll live immediately on first load.

## Submitting Your Network (Free via PR)

1. Generate an `SLH-DSA-SHA2-128s` keypair locally:
   ```bash
   pnpm cli keygen --alg SLH-DSA-SHA2-128s --id mychain-2026-01
   ```
2. Copy `chains/_template/manifest.json` to `chains/<your-slug>/manifest.json`, paste your 32-byte `publicKeyBase64Url`, and validate:
   ```bash
   pnpm validate:chains
   ```
3. Open a Pull Request and check the `/terms` agreement box. Once merged, publish updates:
   ```bash
   CHAINSPECING_SECRET_KEY="<secret>" pnpm cli publish \
     --url https://chainspecing.xyz \
     --slug <your-slug> \
     --key-id mychain-2026-01 \
     --tps 420.5 \
     --tx-window 25230
   ```

## Deploy to Cloudflare

1. Create D1 database and KV namespace:
   ```bash
   npx wrangler d1 create chainspecing-db
   npx wrangler kv namespace create KV
   ```
2. Paste the returned `database_id` and KV `id` into `wrangler.jsonc`.
3. Run the remote D1 migration and deploy:
   ```bash
   pnpm db:migrate:remote
   pnpm run deploy
   ```
4. Attach `chainspecing.xyz` as a Custom Domain on the Worker in Cloudflare Dashboard.
5. (Optional) Set Worker secrets:
   ```bash
   npx wrangler secret put COINGECKO_API_KEY   # CoinGecko Demo or Pro API key (5m KV cached)
   npx wrangler secret put ADMIN_TOKEN         # Instant /api/v1/admin/status/:slug takedowns
   ```
   *(If using a CoinGecko Pro key, also add `"COINGECKO_API_TIER": "pro"` under `vars` in `wrangler.jsonc`; Demo keys work automatically with no tier change.)*

## Backfilling Historical Keeta Data (Mainnet & Testnet)

Walk Keeta's representative ledger history (`/api/node/ledger/history`) backward and import up to 30 days of hourly chart buckets + 48h minute buckets into Cloudflare D1 (chart data is auto-pruned at 30 days while all-time top stats remain in `chain_state`):

```bash
# Backfill last 30 days for both Mainnet & Testnet and import into remote D1:
pnpm backfill:keeta --network both --days 30 --execute --remote

# Resume an interrupted run, or flush an existing checkpoint to D1:
pnpm backfill:keeta --network test --days 30 --resume --execute --remote
pnpm backfill:keeta --network main --from-checkpoint --execute --remote
```
