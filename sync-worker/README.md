# Chimebound Sync Worker

Tiny Cloudflare Worker + KV backend for end-to-end encrypted cross-device progress sync.
The client derives the room ID (SHA-256) and encryption key (PBKDF2 → AES-GCM-256) from
the user's sync code; the server only stores opaque encrypted blobs with a monotonic `rev`.

## Deploy

1. Create a KV namespace:
   ```bash
   npx wrangler kv namespace create SYNC_KV
   ```
   Put the returned `id` in `wrangler.toml`.

2. Deploy:
   ```bash
   npx wrangler deploy
   ```

3. Map a custom domain route (optional, recommended):
   `chimebound.janbures.dev` (matches `DEFAULT_SYNC_ENDPOINT` in `src/sync.js`).
   Users can also override the server URL in **Settings → Sync** if self-hosting.
