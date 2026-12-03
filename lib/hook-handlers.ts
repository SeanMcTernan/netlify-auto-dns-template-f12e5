// What the receiver does with each organization webhook event.

import type { NetlifyApi, NetlifySite } from "./netlify-api";
import { deriveDomain, pickZone } from "./plan";
import { assignDomain, enforceRedirect, resyncRename } from "./actions";
import { getProcessedOne, markProcessedIfAbsent } from "./db";
import { isWatchedSite, olderThanMinutes } from "./hooks";

export interface HookSettings {
  accountSlug: string;
  baseDomain: string;
  maxAgeMinutes: number;
}

/** The deploy object Netlify posts for site_published (same shape as GET /deploys/{id}). */
export interface DeployPayload {
  id: string;
  site_id: string;
  available_functions?: unknown[] | null;
}

export async function handleSiteCreated(
  api: NetlifyApi,
  site: NetlifySite,
  settings: HookSettings,
  now = Date.now(),
): Promise<void> {
  if (!isWatchedSite(site, settings.accountSlug)) {
    console.log(`site_created for "${site.name}" on team ${site.account_slug}: not watched, ignoring.`);
    return;
  }
  if (await getProcessedOne(site.id)) {
    console.log(`site_created for "${site.name}" (${site.id}): already handled, ignoring.`);
    return;
  }
  // A replayed delivery for an old site is seeded, never retroactively domain-ified.
  if (olderThanMinutes(site.created_at, settings.maxAgeMinutes, now)) {
    await markProcessedIfAbsent(site.id, site.name, site.custom_domain ?? null, "seeded");
    console.log(`Seeded "${site.name}": older than ${settings.maxAgeMinutes}m.`);
    return;
  }
  await assignDomain(api, site, settings.baseDomain);
}

export async function handleSitePublished(
  api: NetlifyApi,
  deploy: DeployPayload,
  settings: HookSettings,
): Promise<void> {
  let rec = await getProcessedOne(deploy.site_id);
  if (!rec || rec.action !== "assigned") return;

  const site = await api.getSite(deploy.site_id);
  if (!isWatchedSite(site, settings.accountSlug)) return;

  if (deriveDomain(site.name, settings.baseDomain) !== rec.customDomain) {
    const zone = pickZone(await api.listDnsZones(), settings.baseDomain);
    if (!zone) {
      throw new Error(`No Netlify-managed DNS zone covers "${settings.baseDomain}".`);
    }
    await resyncRename(api, site, zone, rec.customDomain, settings.baseDomain);
    rec = (await getProcessedOne(site.id))!;
  }

  await enforceRedirect(
    api,
    site,
    { id: deploy.id, available_functions: deploy.available_functions },
    rec,
  );
}
