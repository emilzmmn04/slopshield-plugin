import {
  API_TIMEOUT_MS,
  ValidationError,
  isTrustedExtensionPageSender,
  isTrustedYouTubeSender,
  normalizeAnalyzeVideos,
  normalizeApiResults,
  retryAfterMilliseconds,
} from "./security-utils.js";

const extensionApi = globalThis.browser ?? globalThis.chrome;
const API_BASE_URL = "https://slopshield-api.chkn.computer";
const DEFAULT_SETTINGS = Object.freeze({ enabled: true });

extensionApi.runtime.onInstalled.addListener(async () => {
  const current = await extensionApi.storage.sync.get(DEFAULT_SETTINGS);
  await extensionApi.storage.sync.set(current);
});

extensionApi.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "ANALYZE_VIDEOS") {
    if (!isTrustedYouTubeSender(sender)) {
      sendResponse(failureResponse(new ValidationError("Analysis request came from an untrusted sender")));
      return false;
    }

    analyzeVideos(message.videos)
      .then(sendResponse)
      .catch((error) => sendResponse(failureResponse(error)));
    return true;
  }

  if (message?.type === "HEALTH_CHECK") {
    if (!isTrustedExtensionPageSender(sender)) {
      sendResponse(failureResponse(new ValidationError("Health request came from an untrusted sender")));
      return false;
    }

    checkHealth()
      .then(sendResponse)
      .catch((error) => sendResponse(failureResponse(error)));
    return true;
  }

  return false;
});

async function analyzeVideos(inputVideos) {
  const videos = normalizeAnalyzeVideos(inputVideos);
  const settings = await extensionApi.storage.sync.get(DEFAULT_SETTINGS);
  if (!settings.enabled) return { ok: true, results: [] };

  const response = await fetchWithTimeout(`${API_BASE_URL}/v1/analyses`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      videos: videos.map((video) => ({
        url: video.url,
        channel_id: video.channelId,
        evidence_candidate: video.evidenceCandidate,
        ...(video.transcript ? { transcript: video.transcript } : {}),
      })),
    }),
  });

  if (!response.ok) throw httpError("SlopShield API", response);

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw new ValidationError("SlopShield API returned an unexpected content type");
  }

  const payload = await response.json();
  return { ok: true, results: normalizeApiResults(payload, videos) };
}

async function checkHealth() {
  const startedAt = performance.now();
  const response = await fetchWithTimeout(`${API_BASE_URL}/health`);
  if (!response.ok) throw httpError("SlopShield API", response);

  const health = await response.json();
  return {
    ok: health?.ok === true,
    engineReachable: health?.engine?.reachable === true,
    engineVersion: typeof health?.engine?.version === "string" ? health.engine.version.slice(0, 40) : "unknown",
    latencyMs: Math.round(performance.now() - startedAt),
  };
}

async function fetchWithTimeout(url, options = {}) {
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(API_TIMEOUT_MS) });
  } catch (error) {
    const networkError = new Error(error?.name === "TimeoutError" ? "SlopShield API request timed out" : "SlopShield API is unavailable");
    networkError.retryable = true;
    throw networkError;
  }
}

function httpError(service, response) {
  const error = new Error(`${service} returned HTTP ${response.status}`);
  error.retryable = response.status === 408 || response.status === 429 || response.status >= 500;
  error.retryAfterMs = retryAfterMilliseconds(response.headers);
  return error;
}

function failureResponse(error) {
  return {
    ok: false,
    error: error instanceof ValidationError ? error.message : "SlopShield request failed",
    retryable: error?.retryable !== false,
    retryAfterMs: Number.isFinite(error?.retryAfterMs) ? error.retryAfterMs : null,
  };
}
