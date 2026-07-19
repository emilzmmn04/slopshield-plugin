# SlopShield browser extension

SlopShield hides videos that the SlopShield API has classified as AI-generated. It scans normal YouTube cards and reuses cached scores immediately. Transcript retrieval and model inference belong entirely to the backend.

This fork uses the real [`slopshield-api`](https://github.com/chknlittle/slopshield-api). The old mock scores and strictness slider have been removed. Filtering is simply on or off; switching it off reveals already-classified AI cards with provenance badges.

## Install in Chrome

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this repository.
4. Refresh any YouTube tabs that were already open.

## Install temporarily in Firefox

Firefox uses a background script rather than Chrome's Manifest V3 service worker, so it needs its own manifest. Build the Firefox directory with Node.js 18 or newer:

```bash
npm run build:firefox
```

Then:

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on**.
3. Select `dist/firefox/manifest.json`.
4. Refresh any YouTube tabs that were already open.

Firefox removes temporary add-ons when the browser closes. Everyday installation will require a Mozilla-signed XPI.

The popup reports API/engine health and the number of AI videos hidden on the current page.

## Behavior

The extension extracts each video's immutable `UC…` channel ID from YouTube renderer data (with no handle/name fallback), then sends discovered video identifiers to `POST /v1/analyses` in batches of up to 50. Cached video or channel classifications are applied immediately. The extension never retrieves or uploads a transcript, cookie, WebPO token, or other YouTube session material.

- `completed` with `is_ai: true`: hide the video card.
- `completed` with `is_ai: false`: leave it visible.
- `queued` or `running`: leave it visible and check again later.
- `missing` with `needs_transcript: true`: leave the card visible as unavailable while the backend retrieves the YouTube transcript; recheck four times with bounded backoff.
- `failed` or invalid: leave it visible.

The main-world page helper only reads YouTube renderer objects to annotate cards with channel IDs. It has no network, transcript, token, dynamic-code, or session-data capability.

Results are cached by the backend. Thumbnail badges show `Checking…` while a result is pending, `✓ Verified` for a directly analyzed non-AI video, and `✓ Channel verified` for a non-AI verdict inherited from the channel's evidence video. AI-classified cards are hidden while filtering is enabled. Turning filtering off reveals direct AI results as `AI detected` and inherited results as `AI channel`, making the disabled state useful as a preview. Failures remain visible with a `Check failed` badge. Videos without an immutable channel ID or usable transcript remain visible with an `Unavailable` badge.

YouTube Shorts and Shorts shelves are intentionally ignored.

## Source layout

```text
manifest.json            Chrome Manifest V3 configuration
manifest.firefox.json    Firefox Manifest V3 configuration
scripts/build-firefox.mjs  Creates the loadable Firefox directory
src/background.js        SlopShield API requests and health checks
src/content.js           Card discovery, API queueing, and filtering
src/channel-page.js      Main-world channel-ID annotation only
src/content.css          Hidden-card and API-offline styles
popup/                   On/off switch, health, and hidden count
```

## API configuration

The API URL is `https://slopshield-api.chkn.computer`, defined in `src/background.js`. The origin must also appear under `host_permissions` in both browser manifests.

See [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md) for the API fields used by the extension.
