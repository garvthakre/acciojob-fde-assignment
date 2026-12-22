import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SecretBox } from "../src/security/secret-box.js";

describe("SecretBox", () => {
  it("round-trips a TMS key without retaining plaintext in the envelope", () => {
    const box = new SecretBox(randomBytes(32).toString("base64"));
    const sealed = box.seal("secret-tenant-key");
    expect(sealed).not.toContain("secret-tenant-key");
    expect(box.open(sealed)).toBe("secret-tenant-key");
  });
});
