#!/usr/bin/env node
// Registers the organization webhooks that feed org-hooks-background.
// Run once per organization, with a personal access token of an Organization Owner:
//
//   NETLIFY_API_TOKEN=... NETLIFY_ORGANIZATION_ID=... HOOK_URL=... HOOK_SECRET=... \
//     npm run hooks:register
//
// HOOK_URL is https://<this site>.netlify.app/.netlify/functions/org-hooks-background
// HOOK_SECRET must equal the HOOK_SECRET env var set on this site.
// Re-running is safe: a URL already registered for an event is left alone.

const BASE = "https://api.netlify.com/api/v1";
const EVENTS = ["site_created", "site_published"];

const token = process.env.NETLIFY_API_TOKEN;
const organizationId = process.env.NETLIFY_ORGANIZATION_ID;
const url = process.env.HOOK_URL;
const secret = process.env.HOOK_SECRET;

if (!token || !organizationId || !url || !secret) {
  console.error("Set NETLIFY_API_TOKEN, NETLIFY_ORGANIZATION_ID, HOOK_URL and HOOK_SECRET.");
  process.exit(1);
}

const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

async function call(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    throw new Error(`${method} ${path} failed: ${res.status} ${await res.text()}`);
  }
  return res.status === 204 ? null : res.json();
}

const existing = await call("GET", `/organizations/${organizationId}/hooks`);

for (const event of EVENTS) {
  const found = existing.find((h) => h.event === event && h.data?.url === url);
  if (found) {
    console.log(`${event}: already registered as hook ${found.id}${found.disabled ? " (disabled)" : ""}`);
    if (found.disabled) {
      await call("POST", `/organizations/hooks/${found.id}/enable`);
      console.log(`${event}: re-enabled`);
    }
    continue;
  }
  const hook = await call("POST", `/organizations/${organizationId}/hooks`, {
    event,
    data: { url, signature_secret: secret },
  });
  console.log(`${event}: registered as hook ${hook.id}`);
}
