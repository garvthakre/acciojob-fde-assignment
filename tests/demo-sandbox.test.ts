import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { DemoSandbox } from "../src/demo/demo-sandbox.js";

const encryptionKey = Buffer.alloc(32, 7).toString("base64");

describe("public synthetic demo sandbox", () => {
  const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });

  it("serves synthetic demo state publicly without opening authenticated ops", async () => {
    const app = createApp({
      nodeEnv: "production",
      databaseUrl: "postgres://postgres:postgres@127.0.0.1:5432/unused",
      tmsBaseUrl: "https://sandbox.example.test",
      encryptionKey,
      opsAuthToken: "production-ops-token-123456"
    });
    apps.push(app);

    const page = await app.inject({ method: "GET", url: "/demo" });
    const state = await app.inject({ method: "GET", url: "/api/demo/state" });
    const sampleCase = await app.inject({ method: "GET", url: "/api/demo/cases/demo-wakefit" });
    const ops = await app.inject({ method: "GET", url: "/ops" });

    expect(page.statusCode).toBe(200);
    expect(page.headers["cache-control"]).toBe("no-store");
    expect(page.body).toContain("Synthetic demo only");
    expect(state.statusCode).toBe(200);
    expect(state.headers["cache-control"]).toBe("no-store");
    expect(state.json().cases).toHaveLength(3);
    expect(state.body).not.toContain("phone");
    expect(sampleCase.statusCode).toBe(200);
    expect(sampleCase.json().case.evidenceSource).toContain("Synthetic");
    expect(ops.statusCode).toBe(401);
  });

  it("supports scripted customer Q&A and human case actions without touching live services", async () => {
    const app = createApp({
      nodeEnv: "production",
      databaseUrl: "postgres://postgres:postgres@127.0.0.1:5432/unused",
      tmsBaseUrl: "https://sandbox.example.test",
      encryptionKey,
      opsAuthToken: "production-ops-token-123456"
    });
    apps.push(app);
    const caseId = "demo-wakefit";

    const timeAnswer = await app.inject({
      method: "POST",
      url: `/api/demo/cases/${caseId}/customer-messages`,
      payload: { text: "kitne baje aaya?" }
    });
    expect(timeAnswer.statusCode).toBe(200);
    expect(timeAnswer.json().case.messages.at(-1).text).toContain("3:00 PM IST");
    expect(timeAnswer.json().case.messages.at(-1).text).toContain("does not confirm");

    const unknownAnswer = await app.inject({
      method: "POST",
      url: `/api/demo/cases/${caseId}/customer-messages`,
      payload: { text: "What is my courier's name?" }
    });
    expect(unknownAnswer.statusCode).toBe(200);
    expect(unknownAnswer.json().case.messages.at(-1).text).toContain("courier's name is not available");

    const missingAttempt = await app.inject({
      method: "POST",
      url: "/api/demo/cases/demo-missing-time/customer-messages",
      payload: { text: "What time was the delivery attempt?" }
    });
    expect(missingAttempt.statusCode).toBe(200);
    expect(missingAttempt.json().case.messages.at(-1).text).toContain("cannot confirm when");

    const takeover = await app.inject({
      method: "POST",
      url: `/api/demo/cases/${caseId}/takeover`
    });
    expect(takeover.statusCode).toBe(200);
    expect(takeover.json().case.owner).toBe("HUMAN");

    const operatorReply = await app.inject({
      method: "POST",
      url: `/api/demo/cases/${caseId}/messages`,
      payload: { text: "I can help with a new delivery slot." }
    });
    expect(operatorReply.statusCode).toBe(200);

    const resolve = await app.inject({
      method: "POST",
      url: `/api/demo/cases/${caseId}/resolve`
    });
    expect(resolve.statusCode).toBe(200);
    expect(resolve.json().case.status).toBe("RESOLVED");

    const reset = await app.inject({ method: "POST", url: "/api/demo/reset" });
    expect(reset.statusCode).toBe(200);
    expect(reset.json().metrics.resolvedCases).toBe(1);
    expect(reset.json().metrics.customerMessages).toBe(0);
  });

  it("rejects malformed or invalid actions and keeps demo state isolated between apps", async () => {
    const app = createApp({
      nodeEnv: "production",
      databaseUrl: "postgres://postgres:postgres@127.0.0.1:5432/unused",
      tmsBaseUrl: "https://sandbox.example.test",
      encryptionKey,
      opsAuthToken: "production-ops-token-123456"
    });
    const otherApp = createApp({
      nodeEnv: "production",
      databaseUrl: "postgres://postgres:postgres@127.0.0.1:5432/unused",
      tmsBaseUrl: "https://sandbox.example.test",
      encryptionKey,
      opsAuthToken: "production-ops-token-123456"
    });
    apps.push(app, otherApp);

    const invalidMessage = await app.inject({
      method: "POST",
      url: "/api/demo/cases/demo-wakefit/messages",
      payload: { text: "Trying to reply before operator takeover." }
    });
    const unknownCase = await app.inject({
      method: "GET",
      url: "/api/demo/cases/real-shipment"
    });
    const [otherState, initialState] = await Promise.all([
      otherApp.inject({ method: "GET", url: "/api/demo/state" }),
      app.inject({ method: "GET", url: "/api/demo/state" })
    ]);

    expect(invalidMessage.statusCode).toBe(409);
    expect(unknownCase.statusCode).toBe(404);
    expect(otherState.json().metrics.operatorMessages).toBe(initialState.json().metrics.operatorMessages);
  });

  it("bounds public synthetic conversation memory", () => {
    const demo = new DemoSandbox();
    demo.takeOver("demo-wakefit");

    for (let index = 0; index < 99; index += 1) {
      expect(demo.sendOperatorMessage("demo-wakefit", `Synthetic reply ${index}`).kind).toBe("ok");
    }

    expect(demo.sendOperatorMessage("demo-wakefit", "One more synthetic reply")).toMatchObject({
      kind: "conflict",
      message: expect.stringContaining("message limit")
    });
  });
});
