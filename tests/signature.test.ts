import { describe, expect, it } from "vitest";
import { signNetlifyPayload, verifyNetlifySignature } from "../lib/signature";

const SECRET = "s3cr3t";
const BODY = JSON.stringify({ id: "site-1", name: "custard" });

describe("verifyNetlifySignature", () => {
  it("accepts a token signed with the secret over the same body", () => {
    expect(verifyNetlifySignature(signNetlifyPayload(BODY, SECRET), BODY, SECRET)).toBe(true);
  });

  it("rejects a token signed with another secret", () => {
    expect(verifyNetlifySignature(signNetlifyPayload(BODY, "other"), BODY, SECRET)).toBe(false);
  });

  it("rejects when the body was changed after signing", () => {
    const token = signNetlifyPayload(BODY, SECRET);
    expect(verifyNetlifySignature(token, BODY + " ", SECRET)).toBe(false);
  });

  it("rejects a missing or malformed header", () => {
    expect(verifyNetlifySignature(null, BODY, SECRET)).toBe(false);
    expect(verifyNetlifySignature("", BODY, SECRET)).toBe(false);
    expect(verifyNetlifySignature("a.b", BODY, SECRET)).toBe(false);
    expect(verifyNetlifySignature("not.a.jws", BODY, SECRET)).toBe(false);
  });

  it("rejects when no secret is configured", () => {
    expect(verifyNetlifySignature(signNetlifyPayload(BODY, ""), BODY, "")).toBe(false);
  });
});
