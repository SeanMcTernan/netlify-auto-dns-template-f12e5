// Daily reconcile. The organization webhook receiver (org-hooks-background)
// handles sites as they are created and published; this run is the safety net
// for anything it missed (a delivery Netlify gave up on, a rename made without
// a deploy, a disabled hook) and the seed pass for sites that predate the tool.
//
// Detection is poll-and-diff: list every site on the team and compare against
// the processed_sites table in Netlify DB.

import type { Config } from "@netlify/functions";
import { NetlifyApi } from "../../lib/netlify-api";
import { classifySites, pickZone } from "../../lib/plan";
import { assignDomain, enforceRedirect, resyncRename } from "../../lib/actions";
import { getProcessed, hasSeeded, markProcessedIfAbsent, markSeeded } from "../../lib/db";

export default async (): Promise<void> => {
  const token = Netlify.env.get("NETLIFY_API_TOKEN");
  const accountSlug = Netlify.env.get("NETLIFY_ACCOUNT_SLUG");
  const baseDomain = Netlify.env.get("BASE_DOMAIN");
  const organizationId = Netlify.env.get("NETLIFY_ORGANIZATION_ID");
  // Catch-up guard: a site OLDER than this that shows up as unseen was created
  // while the tool was down (or before install) — seed it, don't domain-ify it.
  const maxAgeMinutes = Number(Netlify.env.get("MAX_SITE_AGE_MINUTES") ?? "1440");

  if (!token || !accountSlug || !baseDomain) {
    throw new Error(
      "Missing required env vars: NETLIFY_API_TOKEN, NETLIFY_ACCOUNT_SLUG, BASE_DOMAIN",
    );
  }

  const api = new NetlifyApi(token);

  // Precondition: the base domain must be covered by a Netlify-managed DNS zone.
  const zone = pickZone(await api.listDnsZones(), baseDomain);
  if (!zone) {
    throw new Error(
      `No Netlify-managed DNS zone covers "${baseDomain}". Delegate the domain to Netlify DNS before running this.`,
    );
  }

  const sites = await api.listSites(accountSlug);

  // First run: record every existing site as already-handled. We do NOT backfill
  // domains onto sites that predate this tool, and we never overwrite a row the
  // webhook receiver already wrote.
  if (!(await hasSeeded())) {
    for (const s of sites) {
      await markProcessedIfAbsent(s.id, s.name, s.custom_domain ?? null, "seeded");
    }
    await markSeeded();
    console.log(`First run: seeded ${sites.length} existing site(s); none modified.`);
    return;
  }

  const processed = await getProcessed();

  const { newSites, staleUnseen, renamed: renamedSites } = classifySites({
    sites,
    processed,
    baseDomain,
    maxAgeMinutes,
    now: Date.now(),
  });

  // Sites created during downtime — too old to auto-domain. Seed them instead.
  for (const site of staleUnseen) {
    await markProcessedIfAbsent(site.id, site.name, site.custom_domain ?? null, "seeded");
    console.log(`Seeded stale-unseen site "${site.name}" (older than ${maxAgeMinutes}m window).`);
  }

  console.log(`Discovered ${newSites.length} new site(s), ${renamedSites.length} renamed site(s).`);

  for (const site of newSites) {
    try {
      await assignDomain(api, site, baseDomain);
    } catch (err) {
      // Leave it unprocessed so the next run retries it.
      console.error(`Failed for "${site.name}" (${site.id}):`, err);
    }
  }

  for (const site of renamedSites) {
    const oldDomain = processed.get(site.id)!.customDomain;
    try {
      await resyncRename(api, site, zone, oldDomain, baseDomain);
    } catch (err) {
      console.error(`Rename re-sync failed for "${site.name}" (${site.id}):`, err);
    }
  }

  // Redirect enforcement: {name}.netlify.app -> custom domain (301).
  // Re-read state so sites assigned/renamed THIS run are evaluated too.
  const current = await getProcessed();
  for (const site of sites) {
    const rec = current.get(site.id);
    const pub = site.published_deploy;
    if (!rec || !pub?.id) continue; // nothing deployed yet — revisit once content exists
    try {
      await enforceRedirect(api, site, pub, rec);
    } catch (err) {
      console.error(`Redirect enforcement failed for "${site.name}" (${site.id}):`, err);
    }
  }

  // Netlify disables a webhook after repeated delivery failures. Turn ours back on.
  if (organizationId) {
    try {
      const hooks = await api.listOrganizationHooks(organizationId);
      for (const hook of hooks.filter((h) => h.disabled)) {
        await api.enableOrganizationHook(hook.id);
        console.log(`Re-enabled disabled organization hook ${hook.id} (${hook.event}).`);
      }
    } catch (err) {
      console.error("Could not check organization hooks:", err);
    }
  }
};

// Daily at 03:00 UTC. The webhook receiver does the real-time work; this is the
// safety net. For rapid testing set "* * * * *" (every minute) and redeploy.
export const config: Config = {
  schedule: "0 3 * * *",
};
