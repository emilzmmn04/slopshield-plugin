import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_ANALYSIS_BATCH_SIZE,
  MAX_TRANSCRIPT_BYTES,
  ValidationError,
  canonicalWatchUrl,
  isTrustedExtensionPageSender,
  isTrustedYouTubeSender,
  normalizeAnalyzeVideos,
  normalizeApiResults,
  retryAfterMilliseconds,
} from "../src/security-utils.js";

const video = Object.freeze({
  videoId: "dQw4w9WgXcQ",
  channelId: "UC1234567890123456789012",
  url: "https://attacker.invalid/ignored",
  evidenceCandidate: true,
});

test("normalizes a video to its canonical YouTube URL", () => {
  assert.deepEqual(normalizeAnalyzeVideos([video]), [{
    ...video,
    url: canonicalWatchUrl(video.videoId),
  }]);
});

test("rejects invalid batch, video, channel, and transcript values", () => {
  assert.throws(() => normalizeAnalyzeVideos([]), ValidationError);
  assert.throws(
    () => normalizeAnalyzeVideos(Array.from({ length: MAX_ANALYSIS_BATCH_SIZE + 1 }, () => video)),
    ValidationError,
  );
  assert.throws(() => normalizeAnalyzeVideos([{ ...video, videoId: "too-short" }]), ValidationError);
  assert.throws(() => normalizeAnalyzeVideos([{ ...video, channelId: "not-a-channel" }]), ValidationError);
  assert.throws(
    () => normalizeAnalyzeVideos([{ ...video, transcript: "x".repeat(MAX_TRANSCRIPT_BYTES + 1) }]),
    ValidationError,
  );
});

test("maps API analyses by video identity rather than response order", () => {
  const second = {
    videoId: "M7lc1UVf-VE",
    channelId: "UCabcdefghijklmnopqrstuv",
    url: "https://www.youtube.com/watch?v=M7lc1UVf-VE",
    evidenceCandidate: false,
  };
  const requested = normalizeAnalyzeVideos([video, second]);
  const results = normalizeApiResults({ analyses: [
    {
      video_id: second.videoId,
      channel_id: second.channelId,
      status: "missing",
      needs_transcript: true,
      is_ai: null,
      classification_source: null,
    },
    {
      video_id: video.videoId,
      channel_id: video.channelId,
      status: "completed",
      needs_transcript: false,
      is_ai: false,
      classification_source: "video",
    },
  ] }, requested);

  assert.equal(results[0].videoId, video.videoId);
  assert.equal(results[0].isAi, false);
  assert.equal(results[1].videoId, second.videoId);
  assert.equal(results[1].needsTranscript, true);
});

test("rejects duplicate, unknown, incomplete, or missing analyses", () => {
  const requested = normalizeAnalyzeVideos([video]);
  assert.throws(() => normalizeApiResults({ analyses: [] }, requested), ValidationError);
  assert.throws(() => normalizeApiResults({ analyses: [{
    video_id: video.videoId,
    channel_id: video.channelId,
    status: "completed",
    is_ai: null,
  }] }, requested), ValidationError);
  assert.throws(() => normalizeApiResults({ analyses: [{
    video_id: "M7lc1UVf-VE",
    channel_id: video.channelId,
    status: "queued",
  }] }, requested), ValidationError);
  assert.throws(() => normalizeApiResults({ analyses: [{
    video_id: video.videoId,
    channel_id: "UCabcdefghijklmnopqrstuv",
    status: "queued",
  }] }, requested), ValidationError);
});

test("validates privileged message senders", () => {
  assert.equal(isTrustedYouTubeSender({
    frameId: 0,
    url: "https://www.youtube.com/feed/subscriptions",
    tab: { id: 1, url: "https://www.youtube.com/feed/subscriptions" },
  }), true);
  assert.equal(isTrustedYouTubeSender({
    frameId: 0,
    url: "https://youtube.com.evil.invalid/",
    tab: { id: 1 },
  }), false);
  assert.equal(isTrustedYouTubeSender({
    frameId: 1,
    url: "https://www.youtube.com/",
    tab: { id: 1 },
  }), false);

  assert.equal(isTrustedExtensionPageSender({ url: "chrome-extension://abc/popup/popup.html" }), true);
  assert.equal(isTrustedExtensionPageSender({ url: "moz-extension://abc/popup/popup.html" }), true);
  assert.equal(isTrustedExtensionPageSender({ url: "https://www.youtube.com/popup/popup.html" }), false);
});

test("parses bounded Retry-After values", () => {
  assert.equal(retryAfterMilliseconds(new Headers({ "retry-after": "12" })), 12_000);
  assert.equal(
    retryAfterMilliseconds(new Headers({ "retry-after": "Wed, 01 Jan 2025 00:00:10 GMT" }), Date.UTC(2025, 0, 1)),
    10_000,
  );
  assert.equal(retryAfterMilliseconds(new Headers()), null);
});
