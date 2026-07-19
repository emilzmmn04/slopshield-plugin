const extensionApi = globalThis.browser ?? globalThis.chrome;
const PRIVACY_NOTICE_VERSION = 1;
const DEFAULT_SETTINGS = { enabled: false, privacyConsentVersion: 0 };

const enabledInput = document.querySelector("#enabled");
const consentPanel = document.querySelector("#consentPanel");
const consentSummary = document.querySelector("#consentSummary");
const acceptConsent = document.querySelector("#acceptConsent");
const declineConsent = document.querySelector("#declineConsent");
const decisionNote = document.querySelector("#decisionNote");
const statusPanel = document.querySelector("#statusPanel");
const counterPanel = document.querySelector("#counterPanel");
const blockedCount = document.querySelector("#blockedCount");
const statusDot = document.querySelector("#statusDot");
const statusText = document.querySelector("#statusText");
const latency = document.querySelector("#latency");
let decisionPending = false;

void initialize();

async function initialize() {
  const settings = await extensionApi.storage.sync.get(DEFAULT_SETTINGS);
  renderConsentState(settings);

  enabledInput.addEventListener("change", async () => {
    if (settings.privacyConsentVersion !== PRIVACY_NOTICE_VERSION) {
      enabledInput.checked = false;
      return;
    }
    settings.enabled = enabledInput.checked;
    await extensionApi.storage.sync.set({ enabled: settings.enabled });
  });

  acceptConsent.addEventListener("click", async () => {
    if (decisionPending) return;
    decisionPending = true;
    setDecisionButtonsDisabled(true);
    decisionNote.hidden = true;
    try {
      await extensionApi.storage.sync.set({
        enabled: true,
        privacyConsentVersion: PRIVACY_NOTICE_VERSION,
      });
      settings.privacyConsentVersion = PRIVACY_NOTICE_VERSION;
      settings.enabled = true;
      renderConsentState(settings);
      await Promise.all([refreshHealth(), refreshPageStats()]);
    } finally {
      decisionPending = false;
      setDecisionButtonsDisabled(false);
    }
  });

  declineConsent.addEventListener("click", async () => {
    if (decisionPending) return;
    decisionPending = true;
    setDecisionButtonsDisabled(true);
    try {
      await extensionApi.storage.sync.set({ enabled: false, privacyConsentVersion: 0 });
      settings.enabled = false;
      settings.privacyConsentVersion = 0;
      renderConsentState(settings);
      decisionNote.hidden = false;
      declineConsent.textContent = "Keep off";
    } finally {
      decisionPending = false;
      setDecisionButtonsDisabled(false);
    }
  });

  if (settings.privacyConsentVersion === PRIVACY_NOTICE_VERSION) {
    await Promise.all([refreshHealth(), refreshPageStats()]);
  } else {
    statusText.textContent = "Waiting for your choice";
    latency.textContent = "off";
    renderCount(0);
  }
}

function setDecisionButtonsDisabled(disabled) {
  acceptConsent.disabled = disabled;
  declineConsent.disabled = disabled;
}

function renderConsentState(settings) {
  const consented = settings.privacyConsentVersion === PRIVACY_NOTICE_VERSION;
  consentPanel.hidden = consented;
  consentSummary.hidden = !consented;
  statusPanel.hidden = !consented;
  counterPanel.hidden = !consented;
  enabledInput.disabled = !consented;
  enabledInput.checked = consented && settings.enabled === true;
}

async function refreshHealth() {
  try {
    const health = await extensionApi.runtime.sendMessage({ type: "HEALTH_CHECK" });
    if (!health?.ok) throw new Error(health?.error || "Unavailable");

    statusDot.className = health.engineReachable ? "status-dot online" : "status-dot offline";
    statusText.textContent = health.engineReachable
      ? `Engine ${health.engineVersion} online`
      : "API online · engine unavailable";
    latency.textContent = `${health.latencyMs}ms`;
  } catch {
    statusDot.className = "status-dot offline";
    statusText.textContent = "SlopShield API offline";
    latency.textContent = "offline";
  }
}

async function refreshPageStats() {
  try {
    const [activeTab] = await extensionApi.tabs.query({ active: true, currentWindow: true });
    if (!activeTab?.id) throw new Error("No active tab");

    const stats = await extensionApi.tabs.sendMessage(activeTab.id, { type: "GET_PAGE_STATS" });
    renderCount(stats?.flaggedCount ?? 0);
  } catch {
    renderCount(0);
  }
}

function renderCount(value) {
  blockedCount.textContent = String(Math.max(0, Number(value) || 0)).padStart(2, "0");
}
