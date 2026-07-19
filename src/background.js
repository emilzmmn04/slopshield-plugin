const extensionApi = globalThis.browser ?? globalThis.chrome;
const API_BASE_URL = "https://slopshield-api.chkn.computer";
const PRIVACY_NOTICE_VERSION = 1;
const DEFAULT_SETTINGS = Object.freeze({ enabled: false, privacyConsentVersion: 0 });
const activeAnalysisControllers = new Set();
let consentEpoch = 0;

extensionApi.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "sync" || (!changes.enabled && !changes.privacyConsentVersion)) return;
  consentEpoch += 1;
  const disabled = changes.enabled?.newValue !== true;
  const consentWithdrawn = changes.privacyConsentVersion &&
    changes.privacyConsentVersion.newValue !== PRIVACY_NOTICE_VERSION;
  if (!disabled && !consentWithdrawn) return;
  for (const controller of activeAnalysisControllers) controller.abort();
  activeAnalysisControllers.clear();
});

extensionApi.runtime.onInstalled.addListener(async () => {
  const current = await extensionApi.storage.sync.get(DEFAULT_SETTINGS);
  if (current.privacyConsentVersion !== PRIVACY_NOTICE_VERSION) {
    await extensionApi.storage.sync.set({ enabled: false, privacyConsentVersion: 0 });
  } else {
    await extensionApi.storage.sync.set({ enabled: current.enabled === true });
  }
});

extensionApi.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "ANALYZE_VIDEOS") {
    analyzeVideos(message.videos)
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "HEALTH_CHECK") {
    checkHealth()
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  return false;
});

async function analyzeVideos(videos) {
  if (!Array.isArray(videos) || videos.length === 0) return { ok: true, results: [] };

  const requestEpoch = consentEpoch;
  const settings = await extensionApi.storage.sync.get(DEFAULT_SETTINGS);
  if (!settings.enabled || settings.privacyConsentVersion !== PRIVACY_NOTICE_VERSION) {
    return { ok: true, results: [] };
  }

  const batch = videos.slice(0, 100);
  const controller = new AbortController();
  activeAnalysisControllers.add(controller);
  if (requestEpoch !== consentEpoch) controller.abort();

  let response;
  try {
    response = await fetch(`${API_BASE_URL}/v1/analyses`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        videos: batch.map((video) => ({
          url: video.url,
          channel_id: video.channelId,
          evidence_candidate: video.evidenceCandidate === true,
          ...(typeof video.transcript === "string" ? { transcript: video.transcript } : {}),
        })),
      }),
    });
  } finally {
    activeAnalysisControllers.delete(controller);
  }

  if (!response.ok) throw new Error(`SlopShield API returned HTTP ${response.status}`);

  const payload = await response.json();
  if (!Array.isArray(payload.analyses)) {
    throw new Error("SlopShield API response is missing analyses");
  }

  return {
    ok: true,
    results: payload.analyses.map((analysis) => ({
      status: analysis.status,
      needsTranscript: analysis.needs_transcript === true,
      isAi: analysis.is_ai,
      classificationSource: analysis.classification_source,
    })),
  };
}

async function checkHealth() {
  const startedAt = performance.now();
  const response = await fetch(`${API_BASE_URL}/health`);

  if (!response.ok) throw new Error(`SlopShield API returned HTTP ${response.status}`);

  const health = await response.json();
  return {
    ok: health.ok === true,
    engineReachable: health.engine?.reachable === true,
    engineVersion: health.engine?.version ?? "unknown",
    latencyMs: Math.round(performance.now() - startedAt),
  };
}
