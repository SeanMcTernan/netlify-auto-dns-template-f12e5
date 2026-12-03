// The per-site actions shared by the webhook receiver and the daily reconcile.
// Each one does the API calls and records the outcome in processed_sites.

import { createHash } from "node:crypto";
import type { DnsZone, NetlifyApi, NetlifySite } from "./netlify-api";
import { deriveDomain } from "./plan";
import { buildRedirects } from "./redirects";
import { markProcessed, markRedirect, type ProcessedRecord } from "./db";

export interface PublishedDeploy {
  id: string;
  available_functions?: unknown[] | null;
}

/** Give a new site `{name}.{baseDomain}` unless it already has a custom domain. */
export async function assignDomain(
  api: NetlifyApi,
  site: NetlifySite,
  baseDomain: string,
): Promise<"assigned" | "skipped_existing_domain"> {
  if (site.custom_domain) {
    await markProcessed(site.id, site.name, site.custom_domain, "skipped_existing_domain");
    console.log(`Skip "${site.name}": already has custom domain ${site.custom_domain}`);
    return "skipped_existing_domain";
  }
  const customDomain = deriveDomain(site.name, baseDomain);
  await api.setCustomDomain(site.id, customDomain);
  await api.configureDns(site.id);
  await markProcessed(site.id, site.name, customDomain, "assigned");
  console.log(`Assigned ${customDomain} to "${site.name}" (${site.id}).`);
  return "assigned";
}

/** Move a renamed site's domain to its new name and drop the stale records. */
export async function resyncRename(
  api: NetlifyApi,
  site: NetlifySite,
  zone: DnsZone,
  oldDomain: string | null,
  baseDomain: string,
): Promise<void> {
  const desired = deriveDomain(site.name, baseDomain);
  await api.setCustomDomain(site.id, desired);
  await api.configureDns(site.id);
  let removed = 0;
  if (oldDomain) {
    try {
      removed = await api.deleteRecordsForHostname(zone.id, oldDomain);
    } catch (e) {
      console.error(`Cleanup of stale records for ${oldDomain} failed:`, e);
    }
  }
  // Recorded only after the move so a failure retries later; this also resets
  // redirect state so the new domain gets re-injected.
  await markProcessed(site.id, site.name, desired, "assigned");
  console.log(
    `Re-synced rename: ${oldDomain} -> ${desired} for "${site.name}" (${site.id}); removed ${removed} stale record(s).`,
  );
}

/** Make sure the published deploy carries the {name}.netlify.app -> custom
 *  domain 301, injecting a one-file deploy when it does not. */
export async function enforceRedirect(
  api: NetlifyApi,
  site: NetlifySite,
  pub: PublishedDeploy,
  rec: ProcessedRecord,
): Promise<void> {
  if (rec.action !== "assigned" || !rec.customDomain) return;
  if (rec.redirectDeployId === pub.id) return;

  // A file-digest deploy carries static files only; injecting onto a site with
  // serverless functions would drop them.
  if ((pub.available_functions?.length ?? 0) > 0) {
    await markRedirect(site.id, "skipped_functions", pub.id);
    console.log(`Redirect skipped for "${site.name}": deploy has serverless functions.`);
    return;
  }

  const files = await api.listSiteFiles(site.id);
  const hasExisting = files.some((f) => f.path === "/_redirects");
  const existingRaw = hasExisting ? await api.getFileRaw(site.id, "_redirects") : null;
  const content = buildRedirects(existingRaw, site.name, rec.customDomain);

  if (existingRaw !== null && existingRaw === content) {
    await markRedirect(site.id, "injected", pub.id);
    return;
  }

  const sha = createHash("sha1").update(content).digest("hex");
  const digest: Record<string, string> = {};
  for (const f of files) digest[f.path] = f.sha;
  digest["/_redirects"] = sha;

  const deploy = await api.createFileDeploy(site.id, digest, "auto-dns: enforce primary domain");
  if (deploy.required.includes(sha)) {
    await api.uploadDeployFile(deploy.id, "_redirects", content);
  }
  await markRedirect(site.id, "injected", deploy.id);
  console.log(
    `Injected netlify.app->custom-domain redirect for "${site.name}" (deploy ${deploy.id}).`,
  );
}
