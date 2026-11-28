# Standalone HueArt backend on Vercel

The standalone API reuses the existing order, image, payment and admin handlers with a Turso/libSQL prepared-statement adapter and a private Vercel Blob adapter. No ChatGPT login is needed. Until `HUEART_BACKEND_MODE=standalone` is explicitly configured, deployments keep using the existing Sites proxy.

## Provision and test

1. Install Turso Cloud through the Vercel native Marketplace integration. Select **Starter — $0/month**, without paid overages. The current listing includes 100 databases and 5 GB total storage. Provision separate preview and production databases; do not point previews at the production database.
2. Create a **private** Vercel Blob store. Use separate dataset prefixes (or separate private stores). Public stores must not be used for original artwork files.
3. Configure the environment keys documented in `.env.example`. Store tokens, PBKDF2 password hashes and `HUEART_NATIVE_SECRET` as server-only secrets, without `VITE_` prefixes. Generate the native signing key with 32 cryptographically random bytes, hex-encoded. Never reuse a test key.
4. Run `npm run db:migrate:turso` in a controlled provisioning environment with the target DB URL/token. This command records migration checksums and refuses an unknown nonempty database. It never drops or resets tables. Request handlers never run migrations.
5. For preview, set `HUEART_DATASET=preview`, use a `hueart/preview-.../` Blob prefix and provide the non-secret `HUEART_PRODUCTION_DATABASE_URL` for comparison. The API rejects the production DB hostname in preview. Production requires `HUEART_DATASET=production` explicitly.
6. Set preview-only `HUEART_BACKEND_MODE=standalone`. Verify login, full admin/sub-admin permissions, private originals, checkout/payment, banner upload/crop/reuse and concurrent edits before any production changes.

## Security and data migration gates

- The Node boundary discards caller-supplied ChatGPT identity and Authorization headers. An internal server credential establishes only the platform gate; admin access still needs a password and opaque DB session cookie. Same-origin checks, login throttling, password-version revocation and per-admin 2FA remain active.
- The Blob adapter always writes/reads private objects and never returns Blob URLs. Originals remain behind admin sessions or verified paid-order download grants. Public previews and banners are served through validated API routes. Object keys cannot escape the configured prefix.
- The storage budget defaults to 512 MB, below the Hobby Blob storage allowance. Service operation/transfer quotas are separate and need monitoring; this application storage cap does not cap all provider billing. Do not enable paid overages without approval.
- A blank database is not a migration. Before switching production, export and compare existing order counts, payment totals, catalogue overrides, submitted originals/previews, and shop/payment settings. Keep the old backend online throughout reconciliation and the rollback window. Never switch a live storefront to an empty DB.
- Existing admin password hashes, encrypted 2FA state and encrypted Zalo Bot tokens cannot be recovered from the existing public/admin API. They must be migrated through authorized storage access or explicitly reconfigured. Do not silently remove 2FA or reset existing credentials.
- Contributor listing in the old API is limited to 50 records. Its serialized API does not expose every raw DB field. Treat API exports as business-data snapshots, not full database backups; unresolved omissions block production cutover.
- `node scripts/recover-catalogue-originals.mjs`, run from the HueArt Git checkout, can recover the 12 original static catalogue files from owned Git history into an ignored local directory. It verifies all bytes against the existing SHA-256 manifest. These files must only be uploaded to the private store. This does not recover customer/contributor uploads.
- Files previously published in Git cannot be retroactively made private by moving the current copies. Review repository visibility and history access separately; never rewrite/delete history without an explicit request.

## Build and rollback

`scripts/build-native.mjs` bundles the Worker module graph into a private generated Node module; it is never emitted into `dist/` or the client bundle. Vercel file tracing includes the official SDK dependencies. `npm test` covers adapter SQL semantics, migration safeguards, identity spoofing, admin permissions, dataset isolation and private Blob paths. `scripts/check-vercel-function.cjs` verifies the real Vercel builder artifact and a fail-closed standalone runtime.

Before cutover, retain the current production deployment ID and existing Sites connection settings. Rollback after new writes requires data reconciliation; simply switching to the old database would hide those new orders. Never use `/tmp` SQLite, in-memory storage, Git commits or Blob JSON snapshots as the production order database.
