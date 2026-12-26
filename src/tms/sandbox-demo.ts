export async function createSandboxNdr(
  tmsBaseUrl: string,
  fetchFn: typeof fetch = fetch,
  timeoutMs = 6_000
): Promise<{ awb: string; apiKey: string }> {
  const tenantResponse = await fetchFn(new URL("/v1/sandbox/tenants", tmsBaseUrl), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!tenantResponse.ok) throw new Error(`Sandbox tenant creation failed (${tenantResponse.status})`);
  const tenant = (await tenantResponse.json()) as { api_key?: unknown };
  if (typeof tenant.api_key !== "string" || tenant.api_key.length === 0) {
    throw new Error("Sandbox tenant response missing api_key");
  }

  const ndrResponse = await fetchFn(new URL("/v1/ndr?status=open&page=1&per_page=1", tmsBaseUrl), {
    headers: { Authorization: `Bearer ${tenant.api_key}`, Accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!ndrResponse.ok) throw new Error(`Sandbox NDR fetch failed (${ndrResponse.status})`);
  const ndrPayload = (await ndrResponse.json()) as {
    data?: Array<{ awb?: unknown }>;
    ndr?: Array<{ awb?: unknown }>;
    events?: Array<{ awb?: unknown }>;
  };
  const firstEvent = (ndrPayload.data ?? ndrPayload.ndr ?? ndrPayload.events ?? [])[0];
  if (!firstEvent || typeof firstEvent.awb !== "string" || firstEvent.awb.length === 0) {
    throw new Error("No open sandbox NDR available");
  }
  return { awb: firstEvent.awb, apiKey: tenant.api_key };
}
