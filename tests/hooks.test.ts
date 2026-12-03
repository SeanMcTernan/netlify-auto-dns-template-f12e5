import { describe, expect, it } from "vitest";
import { isWatchedSite, olderThanMinutes, parseEventHeader } from "../lib/hooks";

describe("parseEventHeader", () => {
  it("accepts the two organization events", () => {
    expect(parseEventHeader("site_created")).toBe("site_created");
    expect(parseEventHeader("site_published")).toBe("site_published");
  });

  it("returns null for anything else", () => {
    expect(parseEventHeader("deploy_created")).toBeNull();
    expect(parseEventHeader(null)).toBeNull();
    expect(parseEventHeader("")).toBeNull();
  });
});

describe("isWatchedSite", () => {
  it("matches only the configured team slug", () => {
    expect(isWatchedSite({ account_slug: "apps-team" }, "apps-team")).toBe(true);
    expect(isWatchedSite({ account_slug: "other-team" }, "apps-team")).toBe(false);
    expect(isWatchedSite({}, "apps-team")).toBe(false);
  });
});

describe("olderThanMinutes", () => {
  const now = Date.parse("2026-12-03T12:00:00Z");
  it("is false inside the window and true outside it", () => {
    expect(olderThanMinutes("2026-12-03T11:30:00Z", 60, now)).toBe(false);
    expect(olderThanMinutes("2026-12-02T11:00:00Z", 60, now)).toBe(true);
  });
});
