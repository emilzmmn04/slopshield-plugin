const DEFAULT_API_BASE = "https://slopshield-api.chkn.computer";
const configuredBase = process.env.SLOPSHIELD_API_BASE_URL ?? DEFAULT_API_BASE;
const baseUrl = new URL(configuredBase);
const results = [];

function check(name, passed, detail) {
  results.push({ name, passed, detail });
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
  const validLocation = location && new URL(location, insecureUrl).protocol === "https:";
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
  check("HSTS is enabled", typeof hsts === "string" && /max-age=\d+/i.test(hsts), hsts ?? "header missing");
  const nosniff = healthResponse.headers.get("x-content-type-options");
  check("MIME sniffing is disabled", nosniff?.toLowerCase() === "nosniff", nosniff ?? "header missing");
}

if (healthBody && typeof healthBody === "object") {
  const engine = healthBody.engine && typeof healthBody.engine === "object" ? healthBody.engine : {};
  const leakedFields = [
    "engine.url",
    "engine.http_status",
    "worker",
    "queue",
  ].filter((field) => {
    const [parent, child] = field.split(".");
    return child ? Object.hasOwn(healthBody[parent] ?? {}, child) : Object.hasOwn(healthBody, parent);
  });
  check(
    "Public health response is minimal",
    leakedFields.length === 0,
    leakedFields.length === 0 ? "no operational internals exposed" : `exposes ${leakedFields.join(", ")}`,
  );
}

await run("Non-JSON analysis requests are rejected", async () => {
  const response = await request("/v1/analyses", {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({ videos: [] }),
  });
  check("Non-JSON analysis requests are rejected", response.status === 415, `HTTP ${response.status}`);
});

await run("Untrusted origins do not receive CORS access", async () => {
  const response = await request("/health", { headers: { Origin: "https://attacker.invalid" } });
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
    check(`Sensitive route ${path} is not public`, [401, 403, 404].includes(response.status), `HTTP ${response.status}`);
  });
}

for (const result of results) {
  const marker = result.passed ? "PASS" : "FAIL";
  console.log(`${marker.padEnd(4)}  ${result.name} — ${result.detail}`);
}

const failed = results.filter((result) => !result.passed);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
if (failed.length > 0) process.exitCode = 1;
