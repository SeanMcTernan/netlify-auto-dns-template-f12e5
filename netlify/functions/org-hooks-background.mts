// Receives organization webhooks (site_created, site_published) and acts on
// them right away, instead of waiting for the next reconcile run.
//
// This is a Background Function on purpose: Netlify answers the webhook with
// 202 immediately and gives this handler up to 15 minutes, so a slow redirect
// deploy can never time out the delivery. The flip side is that a bad
// signature cannot be answered with 401; it is logged and dropped instead.
//
// Register the hooks once with `npm run hooks:register` (see README). The URL is
//   https://<this site>.netlify.app/.netlify/functions/org-hooks-background

import type { Context } from "@netlify/functions";
import { NetlifyApi, type NetlifySite } from "../../lib/netlify-api";
import { verifyNetlifySignature } from "../../lib/signature";
import { parseEventHeader } from "../../lib/hooks";
import {
  handleSiteCreated,
  handleSitePublished,
  type DeployPayload,
} from "../../lib/hook-handlers";

export default async (req: Request, _context: Context): Promise<Response> => {
  const secret = Netlify.env.get("HOOK_SECRET");
  const token = Netlify.env.get("NETLIFY_API_TOKEN");
  const accountSlug = Netlify.env.get("NETLIFY_ACCOUNT_SLUG");
  const baseDomain = Netlify.env.get("BASE_DOMAIN");
  const maxAgeMinutes = Number(Netlify.env.get("MAX_SITE_AGE_MINUTES") ?? "1440");

  if (!secret || !token || !accountSlug || !baseDomain) {
    throw new Error(
      "Missing required env vars: HOOK_SECRET, NETLIFY_API_TOKEN, NETLIFY_ACCOUNT_SLUG, BASE_DOMAIN",
    );
  }

  // Verify against the raw body before parsing. Never log the body: the
  // site_created payload includes the site's secrets.
  const body = await req.text();
  if (!verifyNetlifySignature(req.headers.get("x-webhook-signature"), body, secret)) {
    console.error("Rejected organization webhook: signature did not verify.");
    return new Response("Invalid signature", { status: 401 });
  }

  const event = parseEventHeader(req.headers.get("x-netlify-event"));
  if (!event) {
    console.log(`Ignoring unsupported event "${req.headers.get("x-netlify-event")}".`);
    return new Response("Ignored");
  }

  const api = new NetlifyApi(token);
  const settings = { accountSlug, baseDomain, maxAgeMinutes };

  if (event === "site_created") {
    await handleSiteCreated(api, JSON.parse(body) as NetlifySite, settings);
  } else {
    await handleSitePublished(api, JSON.parse(body) as DeployPayload, settings);
  }
  return new Response("OK");
};
