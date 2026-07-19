const DEFAULT_API_BASE = "https://slopshield-api.chkn.computer";
const configuredBase = process.env.SLOPSHIELD_API_BASE_URL ?? DEFAULT_API_BASE;
const baseUrl = new URL(configuredBase);
const requireHsts = process.env.SLOPSHIELD_REQUIRE_HSTS === "1";
const accessHostname = process.env.SLOPSHIELD_ACCESS_HOSTNAME?.toLowerCase() ?? null;
const results = [];

function check(name, passed, detail, skipped = false) {
  results.push({ name, passed, detail, skipped });
}

async function request(path, init = {}) {
  const signal = AbortSignal.timeout(10_000);
  return fetch(new URL(path, baseUrl), { redirect: "manual", signal, ...init });
}

async function run(name, operation) {
  try {
    await operation();
  } catch (error) {
    check(name, false, error instanceof Error ? error.message : String(error));
  }
}

await run("Configured endpoint uses HTTPS", async () => {
  check("Configured endpoint uses HTTPS", baseUrl.protocol === "https:", baseUrl.origin);
});

await run("HTTP redirects permanently to HTTPS", async () => {
  const insecureUrl = new URL(baseUrl);
  insecureUrl.protocol = "http:";
  const response = await fetch(new URL("/health", insecureUrl), {
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  });
  const location = response.headers.get("location");
  const redirectUrl = location ? new URL(location, insecureUrl) : null;
  const validLocation = redirectUrl &&
    redirectUrl.protocol === "https:" &&
    redirectUrl.host === baseUrl.host &&
    redirectUrl.pathname === "/health";
  check(
    "HTTP redirects permanently to HTTPS",
    [301, 308].includes(response.status) && validLocation,
    `HTTP ${response.status}${location ? ` -> ${location}` : ""}`,
  );
});

let healthResponse;
let healthBody;
await run("Public health response is available", async () => {
  healthResponse = await request("/health");
  const contentType = healthResponse.headers.get("content-type") ?? "";
  const text = await healthResponse.text();
  try {
    healthBody = JSON.parse(text);
  } catch {
    healthBody = null;
  }
  check(
    "Public health response is available",
    healthResponse.status === 200 && contentType.toLowerCase().includes("application/json") && healthBody !== null,
    `HTTP ${healthResponse.status}; ${contentType || "no content type"}`,
  );
});

if (healthResponse) {
  const hsts = healthResponse.headers.get("strict-transport-security");
  if (requireHsts) {
    const maxAge = Number(hsts?.match(/(?:^|;)\s*max-age=(\d+)/i)?.[1]);
    check("HSTS is enabled", Number.isFinite(maxAge) && maxAge > 0, hsts ?? "header missing");
  } else {
    check(
      "HSTS is enabled",
      true,
      "not required; set SLOPSHIELD_REQUIRE_HSTS=1 after confirming HTTPS safety",
      true,
    );
  }
  const nosniff = healthResponse.headers.get("x-content-type-options");
  check("MIME sniffing is disabled", nosniff?.toLowerCase() === "nosniff", nosniff ?? "header missing");
}

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value, allowed) => isRecord(value) &&
  Object.keys(value).every((key) => allowed.includes(key)) &&
  allowed.every((key) => Object.hasOwn(value, key));
const engine = isRecord(healthBody) && isRecord(healthBody.engine) ? healthBody.engine : null;
const minimalHealth =
  exactKeys(healthBody, ["ok", "engine"]) &&
  typeof healthBody.ok === "boolean" &&
  exactKeys(engine, ["version", "reachable"]) &&
  typeof engine.version === "string" &&
  engine.version.length > 0 &&
  engine.version.length <= 40 &&
  typeof engine.reachable === "boolean";
check(
  "Public health response is minimal",
  minimalHealth,
  minimalHealth ? "exact allowlisted schema" : "expected only { ok, engine: { version, reachable } }",
);

await run("Non-JSON analysis requests are rejected", async () => {
  const response = await request("/v1/analyses", {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({ videos: [] }),
  });
  check("Non-JSON analysis requests are rejected", response.status === 415, `HTTP ${response.status}`);
});

await run("Untrusted origins do not receive CORS access", async () => {
  const response = await request("/v1/analyses", {
    method: "OPTIONS",
    headers: {
      Origin: "https://attacker.invalid",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type",
    },
  });
  const allowOrigin = response.headers.get("access-control-allow-origin");
  check(
    "Untrusted origins do not receive CORS access",
    allowOrigin !== "*" && allowOrigin !== "https://attacker.invalid",
    allowOrigin ?? "no Access-Control-Allow-Origin header",
  );
});

for (const path of ["/docs", "/metrics", "/openapi.json", "/debug"]) {
  await run(`Sensitive route ${path} is not public`, async () => {
    const response = await request(path);
    const location = response.headers.get("location");
    let accessRedirect = false;
    if ([302, 303].includes(response.status) && location) {
      const redirectUrl = new URL(location, baseUrl);
      accessRedirect = redirectUrl.protocol === "https:" && (
        (redirectUrl.origin === baseUrl.origin && redirectUrl.pathname.startsWith("/cdn-cgi/access/")) ||
        (accessHostname !== null && redirectUrl.hostname.toLowerCase() === accessHostname)
      );
    }
    check(
      `Sensitive route ${path} is not public`,
      [401, 403, 404].includes(response.status) || accessRedirect,
      `HTTP ${response.status}${location ? ` -> ${location}` : ""}`,
    );
  });
}

for (const result of results) {
  const marker = result.skipped ? "SKIP" : result.passed ? "PASS" : "FAIL";
  console.log(`${marker.padEnd(4)}  ${result.name} — ${result.detail}`);
}

const failed = results.filter((result) => !result.passed);
const skipped = results.filter((result) => result.skipped).length;
console.log(`\n${results.length - failed.length - skipped}/${results.length - skipped} required checks passed; ${skipped} skipped.`);
if (failed.length > 0) process.exitCode = 1;
