export const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
export const CHANNEL_ID_PATTERN = /^UC[A-Za-z0-9_-]{22}$/;
export const MAX_ANALYSIS_BATCH_SIZE = 50;
export const MAX_TRANSCRIPT_BYTES = 512 * 1024;
export const API_TIMEOUT_MS = 15_000;

const ANALYSIS_STATUSES = new Set(["completed", "queued", "running", "missing", "failed"]);
const CLASSIFICATION_SOURCES = new Set(["video", "channel"]);

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
    this.retryable = false;
  }
}

export function canonicalWatchUrl(videoId) {
  return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
}

export function normalizeAnalyzeVideos(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ANALYSIS_BATCH_SIZE) {
    throw new ValidationError(`videos must contain between 1 and ${MAX_ANALYSIS_BATCH_SIZE} entries`);
  }

  return value.map((video, index) => normalizeVideo(video, index));
}

export function normalizeApiResults(payload, requestedVideos) {
  if (!isPlainRecord(payload) || !Array.isArray(payload.analyses)) {
    throw new ValidationError("SlopShield API response is missing analyses");
  }

  const requestedById = new Map(requestedVideos.map((video) => [video.videoId, video]));
  const analysesByVideoId = new Map();

  for (const [index, analysis] of payload.analyses.entries()) {
    if (!isPlainRecord(analysis)) {
      throw new ValidationError(`analysis ${index} must be an object`);
    }

    const videoId = analysis.video_id;
    if (!VIDEO_ID_PATTERN.test(videoId ?? "") || !requestedById.has(videoId)) {
      throw new ValidationError(`analysis ${index} has an unknown video_id`);
    }
    if (analysis.channel_id !== requestedById.get(videoId).channelId) {
      throw new ValidationError(`analysis ${index} has a mismatched channel_id`);
    }
    if (analysesByVideoId.has(videoId)) {
      throw new ValidationError(`analysis response contains duplicate video_id ${videoId}`);
    }
    if (!ANALYSIS_STATUSES.has(analysis.status)) {
      throw new ValidationError(`analysis ${index} has an invalid status`);
    }
    if (
      analysis.classification_source !== null &&
      analysis.classification_source !== undefined &&
      !CLASSIFICATION_SOURCES.has(analysis.classification_source)
    ) {
      throw new ValidationError(`analysis ${index} has an invalid classification_source`);
    }
    if (analysis.status === "completed" && typeof analysis.is_ai !== "boolean") {
      throw new ValidationError(`completed analysis ${index} is missing is_ai`);
    }

    analysesByVideoId.set(videoId, {
      videoId,
      status: analysis.status,
      needsTranscript: analysis.status === "missing" && analysis.needs_transcript === true,
      isAi: typeof analysis.is_ai === "boolean" ? analysis.is_ai : null,
      classificationSource: CLASSIFICATION_SOURCES.has(analysis.classification_source)
        ? analysis.classification_source
        : null,
    });
  }

  if (analysesByVideoId.size !== requestedVideos.length) {
    throw new ValidationError("SlopShield API response does not match the requested videos");
  }

  return requestedVideos.map((video) => analysesByVideoId.get(video.videoId));
}

export function isTrustedYouTubeSender(sender) {
  if (!sender?.tab?.id || sender.frameId !== 0) return false;
  return hasExpectedOrigin(sender.url ?? sender.tab.url, "https://www.youtube.com");
}

export function isTrustedExtensionPageSender(sender) {
  if (sender?.tab) return false;
  try {
    const url = new URL(sender?.url ?? "");
    return (
      (url.protocol === "chrome-extension:" || url.protocol === "moz-extension:") &&
      url.pathname === "/popup/popup.html"
    );
  } catch {
    return false;
  }
}

export function retryAfterMilliseconds(headers, now = Date.now()) {
  const value = headers?.get?.("retry-after");
  if (!value) return null;

  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1_000, 10 * 60_000);

  const date = Date.parse(value);
  if (!Number.isFinite(date)) return null;
  return Math.min(Math.max(0, date - now), 10 * 60_000);
}

export function utf8ByteLength(value) {
  return new TextEncoder().encode(value).byteLength;
}

function normalizeVideo(video, index) {
  if (!isPlainRecord(video)) throw new ValidationError(`video ${index} must be an object`);

  const videoId = video.videoId;
  if (!VIDEO_ID_PATTERN.test(videoId ?? "")) {
    throw new ValidationError(`video ${index} has an invalid videoId`);
  }
  if (!CHANNEL_ID_PATTERN.test(video.channelId ?? "")) {
    throw new ValidationError(`video ${index} has an invalid channelId`);
  }

  const normalized = {
    videoId,
    channelId: video.channelId,
    url: canonicalWatchUrl(videoId),
    evidenceCandidate: video.evidenceCandidate === true,
  };

  if (video.transcript !== undefined) {
    if (typeof video.transcript !== "string" || video.transcript.trim() === "") {
      throw new ValidationError(`video ${index} has an invalid transcript`);
    }
    if (utf8ByteLength(video.transcript) > MAX_TRANSCRIPT_BYTES) {
      throw new ValidationError(`video ${index} transcript exceeds ${MAX_TRANSCRIPT_BYTES} bytes`);
    }
    normalized.transcript = video.transcript;
  }

  return normalized;
}

function hasExpectedOrigin(value, expectedOrigin) {
  try {
    return new URL(value).origin === expectedOrigin;
  } catch {
    return false;
  }
}

function isPlainRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
