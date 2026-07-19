# SlopShield API contract used by the extension

The extension talks directly to [`slopshield-api`](https://github.com/chknlittle/slopshield-api) in two phases.

## 1. Look up visible videos

```http
POST /v1/analyses
Content-Type: application/json

{
  "videos": [
    {
      "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "channel_id": "UCxxxxxxxxxxxxxxxxxxxxxx",
      "evidence_candidate": true
    }
  ]
}
```

Each response entry is one of:

- `completed`: apply the cached `is_ai` result immediately.
- `queued` or `running`: leave visible and poll later. This may mean the video is waiting for its channel's evidence video.
- `missing` with `needs_transcript: true`: fetch captions in the browser. The API returns this only for a channel's selected primary or confirmation evidence video.
- `failed`: leave visible and stop retrying automatically.

If the API has a stored transcript but no score for the active engine version, it queues analysis itself and returns `queued`; the browser does not fetch the transcript again.

## 2. Legacy browser transcript submission — prohibited for public release

The current extension implementation can submit a transcript obtained through the user's YouTube page:

```http
POST /v1/analyses
Content-Type: application/json

{
  "videos": [
    {
      "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "channel_id": "UCxxxxxxxxxxxxxxxxxxxxxx",
      "evidence_candidate": false,
      "transcript": "[0.00 -> 3.20] Timestamped caption text"
    }
  ]
}
```

This legacy request shape documents current compatibility only. It is not an approved trust model: page-world code can forge the transcript and the client-supplied channel association. Before public release, the backend must retrieve captions itself, independently resolve the video-to-channel relationship, and return `queued` or `running` while that work proceeds. The extension must then stop sending the `transcript` field; `codex/security-remove-remote-runtime` implements that client migration.

The backend security gate in [`BACKEND_SECURITY_REQUIREMENTS.md`](BACKEND_SECURITY_REQUIREMENTS.md) is authoritative over this legacy section. A benign primary result may verify the channel immediately. A positive channel verdict requires positive results from two independently retrieved evidence videos.

A response entry has this shape:

```json
{
  "input_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  "video_id": "dQw4w9WgXcQ",
  "channel_id": "UCxxxxxxxxxxxxxxxxxxxxxx",
  "engine_version": "v1",
  "status": "completed",
  "cached": true,
  "needs_transcript": false,
  "is_ai": false,
  "classification_source": "channel",
  "evidence_video_id": "anotherVid1",
  "result": {},
  "error": null
}
```

Only a completed `is_ai: true` entry hides a card. `classification_source` distinguishes a direct `video` result from a `channel`-inherited result. Inferred results always identify the directly analyzed `evidence_video_id`. All failures remain visible.

## Trust boundary

The public extension is not an authenticated authority. The API must independently resolve the canonical video-to-channel relationship and obtain YouTube-provided captions. It must not allow a client-supplied channel ID or transcript to poison shared video or channel results. Request limits, rate limits, queue budgets, retention, and Cloudflare tunnel controls are specified in [`BACKEND_SECURITY_REQUIREMENTS.md`](BACKEND_SECURITY_REQUIREMENTS.md).

## Health

```http
GET /health
```

The extension reads:

```json
{
  "ok": true,
  "engine": {
    "version": "v1",
    "reachable": true
  }
}
```
