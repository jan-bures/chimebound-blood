// Chimebound encrypted progress sync worker (Cloudflare Workers + KV).
//
// The client encrypts the save snapshot with AES-GCM-256 derived from the user's
// sync code before uploading. This worker only stores and returns opaque blobs
// keyed by the SHA-256 room ID, with optimistic concurrency via `rev`.

const ROOM_ID_RE = /^[0-9a-f]{64}$/;
const MAX_BLOB_BYTES = 262144; // 256 KB

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
    },
  });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "GET" && path === "/v1/health") {
      return json({ ok: true });
    }

    const match = /^\/v1\/sync\/([^/]+)$/.exec(path);
    if (!match) {
      return json({ error: "not_found" }, 404);
    }

    const roomId = match[1].toLowerCase();
    if (!ROOM_ID_RE.test(roomId)) {
      return json({ error: "invalid_room" }, 400);
    }

    if (request.method === "GET") {
      const current = await env.SYNC_KV.get(roomId, "json");
      if (!current) {
        return json({ error: "not_found" }, 404);
      }
      return json({
        blob: current.blob,
        rev: current.rev,
        updatedAt: current.updatedAt,
      });
    }

    if (request.method === "PUT") {
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: "invalid_json" }, 400);
      }
      if (!body || typeof body.blob !== "string" || body.blob.length === 0) {
        return json({ error: "invalid_blob" }, 400);
      }
      if (body.blob.length > MAX_BLOB_BYTES) {
        return json({ error: "blob_too_large" }, 413);
      }
      const baseRev = Number.isInteger(body.baseRev) ? body.baseRev : 0;

      const current = await env.SYNC_KV.get(roomId, "json");
      const currentRev = current ? Number(current.rev) || 0 : 0;

      if (baseRev !== currentRev) {
        return json(
          {
            error: "conflict",
            blob: current ? current.blob : "",
            rev: currentRev,
            updatedAt: current ? current.updatedAt : 0,
          },
          409,
        );
      }

      const next = {
        blob: body.blob,
        rev: currentRev + 1,
        updatedAt: Date.now(),
      };
      await env.SYNC_KV.put(roomId, JSON.stringify(next));
      return json({ rev: next.rev, updatedAt: next.updatedAt });
    }

    return json({ error: "method_not_allowed" }, 405);
  },
};
