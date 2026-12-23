/**
 * Live deployment smoke test.
 * Usage:
 *   npm run smoke -- https://your-service.onrender.com
 * Optional env vars:
 *   OPS_AUTH_TOKEN=...  (verifies authenticated /api/ops/metrics returns 200)
 *   TMS_BASE_URL=...    (defaults to https://d2fx6o52qv8n2b.cloudfront.net)
 *   SMOKE_SEED_EVAL=1   (creates a throwaway sandbox tenant and runs a live multi-turn rescue flow)
 */
const baseUrlArg = process.argv[2]?.trim().replace(/\/+$/, "");
if (!baseUrlArg || !/^https?:\/\//.test(baseUrlArg)) {
  console.error("Usage: npm run smoke -- https://your-service.onrender.com");
  process.exit(1);
}

const baseUrl = baseUrlArg;
const tmsBaseUrl = (process.env.TMS_BASE_URL ?? "https://d2fx6o52qv8n2b.cloudfront.net").replace(/\/+$/, "");
const opsAuthToken = process.env.OPS_AUTH_TOKEN?.trim() || undefined;
const runEvalFlow = process.env.SMOKE_SEED_EVAL !== "0";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Smoke test failed: ${message}`);
}

async function check(label: string, path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(`${baseUrl}${path}`, init);
  console.log(`[${response.status}] ${label} (${path})`);
  return response;
}

async function main() {
  const health = await check("Liveness", "/health");
  assert(health.status === 200, "GET /health must return 200");

  const ready = await check("Readiness (DB)", "/ready");
  assert(ready.status === 200, "GET /ready must return 200 (check DATABASE_URL and migrations)");

  const opsUnauth = await check("Ops unauthenticated guard", "/api/ops/metrics");
  assert(opsUnauth.status === 401 || opsUnauth.status === 503, `Expected 401/503 without token, got ${opsUnauth.status}`);

  if (opsAuthToken) {
    const opsAuth = await check("Ops authenticated metrics", "/api/ops/metrics", {
      headers: { Authorization: `Bearer ${opsAuthToken}` }
    });
    assert(opsAuth.status === 200, `Expected 200 on /api/ops/metrics with OPS_AUTH_TOKEN, got ${opsAuth.status}`);
    console.log("  Metrics before flow:", await opsAuth.text());
  } else {
    console.log("  Skipping authenticated /api/ops/metrics check (set OPS_AUTH_TOKEN to verify).");
  }

  if (!runEvalFlow) return;

  const tenantRes = await fetch(`${tmsBaseUrl}/v1/sandbox/tenants`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}"
  });
  assert(tenantRes.ok, `Sandbox tenant creation failed (${tenantRes.status})`);
  const tenant = (await tenantRes.json()) as { api_key?: string };
  assert(tenant.api_key, "Sandbox tenant missing api_key");

  const ndrRes = await fetch(`${tmsBaseUrl}/v1/ndr?status=open&page=1&per_page=1`, {
    headers: { Authorization: `Bearer ${tenant.api_key}` }
  });
  assert(ndrRes.ok, `Sandbox NDR fetch failed (${ndrRes.status})`);
  const ndr = (await ndrRes.json()) as { data?: Array<{ awb?: string }> };
  const awb = ndr.data?.[0]?.awb;
  assert(awb, "No open sandbox NDR found");

  const startRes = await check("Evaluator start conversation", "/api/eval/conversations", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ awb, tms_api_key: tenant.api_key })
  });
  assert(startRes.status === 200, `POST /api/eval/conversations returned ${startRes.status}`);
  const started = (await startRes.json()) as { conversation_id?: string; messages?: Array<{ text: string }> };
  assert(started.conversation_id, "Missing conversation_id");
  console.log("  Opening:", started.messages?.[0]?.text ?? "");
  console.log(`  Chat URL: ${baseUrl}/chat/${started.conversation_id}`);

  const turn1 = await check("Evaluator message (partial date)", `/api/eval/conversations/${started.conversation_id}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "send it tomorrow" })
  });
  assert(turn1.status === 200, `Turn 1 returned ${turn1.status}`);
  console.log("  Turn 1 reply:", ((await turn1.json()) as { messages?: Array<{ text: string }> }).messages?.[0]?.text ?? "");

  const turn2 = await check("Evaluator message (anytime slot check)", `/api/eval/conversations/${started.conversation_id}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "anytime" })
  });
  assert(turn2.status === 200, `Turn 2 returned ${turn2.status}`);
  console.log("  Turn 2 reply:", ((await turn2.json()) as { messages?: Array<{ text: string }> }).messages?.[0]?.text ?? "");

  const turn3 = await check("Evaluator message (morning slot)", `/api/eval/conversations/${started.conversation_id}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "morning" })
  });
  assert(turn3.status === 200, `Turn 3 returned ${turn3.status}`);
  console.log("  Turn 3 reply:", ((await turn3.json()) as { messages?: Array<{ text: string }> }).messages?.[0]?.text ?? "");

  const turn4 = await check("Evaluator message (confirm yes)", `/api/eval/conversations/${started.conversation_id}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "yes" })
  });
  assert(turn4.status === 200, `Turn 4 returned ${turn4.status}`);
  console.log("  Turn 4 reply:", ((await turn4.json()) as { messages?: Array<{ text: string }> }).messages?.[0]?.text ?? "");

  if (opsAuthToken) {
    const opsAfter = await check("Ops metrics after flow", "/api/ops/metrics", {
      headers: { Authorization: `Bearer ${opsAuthToken}` }
    });
    console.log("  Metrics after flow:", await opsAfter.text());
  }

  console.log("\nAll smoke checks passed.");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
