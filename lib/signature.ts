// Verifies the X-Webhook-Signature header Netlify sends with outgoing webhooks.
// It is a JWS (HS256) over `header.claims`; the claims carry `iss: "netlify"`
// and the SHA256 of the raw request body, so the body must be verified before
// it is parsed.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export function verifyNetlifySignature(
  token: string | null | undefined,
  body: string,
  secret: string,
): boolean {
  if (!token || !secret) return false;
  const [header, claims, signature] = token.split(".");
  if (!header || !claims || !signature) return false;

  const expected = createHmac("sha256", secret)
    .update(`${header}.${claims}`)
    .digest("base64url");
  if (
    signature.length !== expected.length ||
    !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
  ) {
    return false;
  }

  let parsed: { iss?: unknown; sha256?: unknown };
  try {
    parsed = JSON.parse(Buffer.from(claims, "base64url").toString("utf8"));
  } catch {
    return false;
  }
  const bodyHash = createHash("sha256").update(body).digest("hex");
  return parsed.iss === "netlify" && parsed.sha256 === bodyHash;
}

/** Test helper and reference: builds a token the way Netlify does. */
export function signNetlifyPayload(body: string, secret: string): string {
  const b64 = (s: string) => Buffer.from(s).toString("base64url");
  const header = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const claims = b64(
    JSON.stringify({
      iss: "netlify",
      sha256: createHash("sha256").update(body).digest("hex"),
    }),
  );
  const signature = createHmac("sha256", secret).update(`${header}.${claims}`).digest("base64url");
  return `${header}.${claims}.${signature}`;
}
