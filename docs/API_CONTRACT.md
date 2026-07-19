# SlopShield API contract used by the extension

The extension talks directly to [`slopshield-api`](https://github.com/chknlittle/slopshield-api) to look up video classifications. Transcript retrieval is backend-only.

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
- `missing` with `needs_transcript: true`: leave visible as unavailable while the backend obtains the YouTube-provided transcript. The client rechecks after 30, 60, 120, and 240 seconds, then stops automatically if the result is still missing.
- `failed`: leave visible and stop retrying automatically.

The client request schema intentionally has no transcript field. The server must derive the canonical video and channel identity and retrieve YouTube-provided captions itself. A benign primary result may verify the channel immediately. A positive channel verdict requires positive results from two different evidence videos.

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
