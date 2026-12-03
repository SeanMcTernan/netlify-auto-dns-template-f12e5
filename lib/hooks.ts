// Pure helpers for the organization webhook receiver — no I/O.

export type OrgHookEvent = "site_created" | "site_published";

export function parseEventHeader(value: string | null | undefined): OrgHookEvent | null {
  if (value === "site_created" || value === "site_published") return value;
  return null;
}

/** Organization hooks fire for every team in the organization; we only act on
 *  sites that belong to the watched team. */
export function isWatchedSite(site: { account_slug?: string | null }, accountSlug: string): boolean {
  return site.account_slug === accountSlug;
}

export function olderThanMinutes(createdAt: string, maxAgeMinutes: number, now: number): boolean {
  return (now - Date.parse(createdAt)) / 60_000 > maxAgeMinutes;
}
