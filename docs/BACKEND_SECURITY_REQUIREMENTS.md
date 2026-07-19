# Backend and Cloudflare security gate

This repository contains only the browser extension. These controls must be implemented in the private `slopshield-api` service and in the Cloudflare zone before a public release. The extension cannot safely compensate for missing server controls.

## Release-blocking application controls

### Treat every client field as untrusted

- Parse only `Content-Type: application/json`; return `415` for other media types.
- Reject malformed JSON, unknown top-level fields, more than 50 videos, duplicate video IDs, non-canonical YouTube URLs, and oversized bodies before doing expensive work.
- Resolve the canonical video ID and channel ID from YouTube on the server. A client-provided `channel_id` is only a hint and must never write or select a channel-wide classification.
- Retrieve YouTube-provided captions in a controlled backend worker. Do not accept a client-supplied transcript as authoritative evidence.
- Apply strict transcript byte, character, segment, and duration limits before persistence or model inference. Normalize caption metadata separately from caption text.
- Treat transcripts and all model output as data, never instructions. Use a fixed model prompt and a strict output schema; discard output that does not validate.
- Require two independently retrieved evidence videos before a positive channel-wide verdict. Never let one anonymous request poison a global channel cache.

### Bound anonymous cost and denial of service

The extension is public code, so a bundled API secret would not authenticate it. Protect the anonymous endpoint with layered limits instead:

- Cloudflare rate limits by source IP, route, request cost, and edge risk signals. A client-generated installation ID is forgeable and must not be an authentication or standalone quota boundary.
- Separate lookup and transcript/model-work quotas. Cache hits should be cheap; cache misses must have a much lower budget.
- Global queue depth, per-channel serialization, bounded worker concurrency, request timeouts, model timeouts, and circuit breakers.
- Idempotency and deduplication by canonical video ID plus engine version.
- Return `429` with `Retry-After`; return `503` when the global work queue is unavailable. Never enqueue after returning a rejected response.
- Put operator/admin, queue, metrics, and debug routes behind Cloudflare Access or a private network policy.

### Minimize exposed and retained data

- Public `/health` should expose only `ok`, a non-sensitive engine version, and a reachability boolean. Do not expose RFC1918 addresses, ports, worker state, queue counts, error traces, hostnames, or model credentials.
- Log a generated request ID, normalized route, status, timing, and coarse outcome. Do not log transcript text, authorization values, cookies, full IP addresses, or model prompts/responses.
- Document transcript retention, cache retention, deletion, backups, operator access, and a privacy contact. Enforce the declared limits with scheduled deletion jobs.
- Encrypt stored transcripts and backups, restrict database credentials to the service, rotate secrets, and keep secrets out of source and health output.

## Cloudflare tunnel and zone controls

- The tunnel ingress must route only the API hostname to the API service. Finish with a catch-all `http_status:404` rule.
- Bind the origin service to loopback or a firewall-restricted interface; do not expose its home-LAN port to the internet or untrusted LAN clients.
- Enable **Always Use HTTPS**, TLS 1.3, and a minimum TLS version of 1.2. Add HSTS only after confirming every route and subdomain is HTTPS-safe.
- Configure `X-Content-Type-Options: nosniff`, a restrictive `Referrer-Policy`, and a narrow CORS policy. The API does not need `Access-Control-Allow-Origin: *`.
- Permit the methods and paths actually used (`GET /health`, `POST /v1/analyses`), and challenge or block unexpected methods and scanner paths at the edge.
- Enable Cloudflare rate limiting and alerts for spikes in misses, transcript retrieval, model requests, `429`, `5xx`, queue depth, and tunnel reconnects.
- Keep `cloudflared`, the API runtime, the model service, and the host OS patched. Run them as separate non-root users with least-privilege filesystem and network access.

## Acceptance criteria

Run `npm run audit:api-security` against the deployed hostname. All required automated checks must pass, then manually verify the controls that an external probe cannot prove. After confirming that every route and relevant subdomain is HTTPS-safe, enable HSTS and rerun with `SLOPSHIELD_REQUIRE_HSTS=1`:

```bash
SLOPSHIELD_REQUIRE_HSTS=1 npm run audit:api-security
```

If Cloudflare Access redirects protected routes to a hosted team login domain, set its exact hostname (for example, `team.cloudflareaccess.com`) with `SLOPSHIELD_ACCESS_HOSTNAME`. Same-origin `/cdn-cgi/access/` redirects need no override.

Manual controls:

- server-side YouTube video/channel resolution;
- backend-only transcript retrieval and transcript limits;
- rate-limit thresholds and `Retry-After` behavior;
- queue and model cost budgets under load;
- tunnel ingress catch-all and origin firewalling;
- retention/deletion jobs, access controls, backups, and incident alerts;
- Cloudflare minimum TLS and HSTS configuration.

The probe deliberately sends only invalid, empty requests. It does not submit a real video, retrieve a transcript, enqueue model work, or change a classification.
