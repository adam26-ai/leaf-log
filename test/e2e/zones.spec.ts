import { openSitesPage, createSiteFromFlight, uploadFlight, waitForMapReady } from "./helpers";
import { test, expect, type Page } from "./fixtures";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { makeIgc, type SynthFix } from "@/test/igc/make-igc";
import { PrismaClient } from "@prisma/client";
import { foldName } from "@/lib/sites/name";

import { DEV_MAGIC_LINK_FILE as LINK_FILE } from "@/lib/dev-magic-link";

async function getMagicLink(): Promise<string> {
  for (let i = 0; i < 40; i++) {
    if (existsSync(LINK_FILE)) {
      const s = readFileSync(LINK_FILE, "utf8").trim();
      if (s.startsWith("http")) return s;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("magic link file never appeared");
}

/**
 * SPRINT-008: zones are hidden from the product surface by default
 * (ZONES_ENABLED unset/false, the production default) — this file asserts
 * that shipped default-off behavior. The pre-SPRINT-008 zone-matching/
 * "Which spot?"/"Current" scenarios this file used to cover now live as
 * "[gate-on legacy]" coverage in lib/sites/lookup.test.ts and
 * test/sites.integration.test.ts instead — this project deliberately runs
 * no gate-on E2E CI job (see docs/sprints/SPRINT-008.md), so there is no
 * e2e equivalent for them anymore, only unit/integration.
 *
 * A synthetic flight far from every other fixture in this repo's e2e/
 * integration coordinate space, so repeated local runs against a
 * persistent dev Postgres never collide.
 */
function remoteFlightIgc(runOffset: number, offset: number, seed: number): Buffer {
  const startLat = -32.0 + offset + (runOffset % 5000) * 0.01;
  const startLon = -162.0 + seed * 0.0001;
  const fixes: SynthFix[] = [];
  let t = 40000 + seed;
  let alt = 1300 + seed;

  for (let i = 0; i < 10; i++) {
    fixes.push({ tSec: t, lat: startLat, lon: startLon, baro: alt, gps: alt + 5 });
    t += 1;
  }
  const R = 0.0008;
  let lat = startLat;
  let lon = startLon;
  for (let i = 0; i < 80; i++) {
    alt += 3;
    const cx = startLon + i * 0.00012;
    lat = startLat + R * Math.sin(i / 4);
    lon = cx + R * Math.cos(i / 4);
    fixes.push({ tSec: t, lat, lon, baro: alt, gps: alt + 5 });
    t += 1;
  }
  for (let i = 0; i < 80; i++) {
    alt -= 2;
    lon += 0.00018;
    fixes.push({ tSec: t, lat, lon, baro: alt, gps: alt + 5 });
    t += 1;
  }

  return Buffer.from(makeIgc({ glider: "Test Wing", fixes }));
}

/** Creation is covered above; start the reopen scenario with a bound site so
 * replay startup and a second creation flow do not consume its test deadline. */
async function arrangeNamedFlight(page: Page, siteName: string, buffer: Buffer) {
  const response = await page.request.post("/api/upload", { multipart: { files: {
    name: "reopen-fixture.igc", mimeType: "text/plain", buffer,
  } } });
  expect(response.ok()).toBe(true);
  const { results } = await response.json();
  expect(results).toHaveLength(1);
  expect(results[0]).toMatchObject({ status: "ready", deduped: false });
  const flightId: string = results[0].flightId;
  const db = new PrismaClient();
  try {
    const flight = await db.flight.findUniqueOrThrow({ where: { id: flightId } });
    if (flight.takeoffLat === null || flight.takeoffLon === null) throw new Error("Zone fixture has no takeoff position");
    const site = await db.site.create({ data: {
      name: siteName, normalizedName: foldName(siteName), kind: "takeoff", visibility: "private",
      lat: flight.takeoffLat, lon: flight.takeoffLon, pinSource: "flight_gps", ownerId: flight.ownerId,
    } });
    await db.flight.update({ where: { id: flightId }, data: {
      takeoffSiteId: site.id, takeoffSiteName: siteName, takeoffSiteAssignment: "user_selected",
    } });
  } finally { await db.$disconnect(); }
  await page.goto(`/flights/${flightId}`);
}

test("creating a site through the full editor never opens a zone step", async ({ page }) => {
  const runOffset = Date.now();
  const suffix = `${runOffset}nozone`;
  const email = `zones_e2e_nozone_${suffix}@test.local`;
  const handle = `zen${suffix}`.slice(0, 18);
  rmSync(LINK_FILE, { force: true });

  await page.goto("/sign-in");
  await page.getByPlaceholder("you@example.com").fill(email);
  await page.getByRole("button", { name: /send magic link/i }).click();
  await expect(page.getByRole("heading", { name: /check your email/i })).toBeVisible();
  const link = await getMagicLink();
  await page.goto(link);
  await page.getByRole("button", { name: /keep me signed in/i }).click();
  await expect(page).toHaveURL(/\/onboarding/, { timeout: 15_000 });
  await page.locator('input[name="handle"]').fill(handle);
  await page.locator('input[name="display_name"]').fill("Zones E2E No-Zone Pilot");
  await page.getByRole("button", { name: /create my logbook/i }).click();
  await expect(page).toHaveURL(/\/logbook/, { timeout: 15_000 });

  // GPS is available, but no site has been identified.
  await page.goto("/upload");
  await uploadFlight(page, { name: "nozone1.igc", mimeType: "text/plain", buffer: remoteFlightIgc(runOffset, 0, 1) });
  await expect(page).toHaveURL(/\/flights\/[a-z0-9]+/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Site not identified");

  // Create and save through the full site editor. Neither creation nor
  // saving should introduce a zone chooser or a skip-zone action.
  const siteName = `E2E No-Zone Ridge ${suffix}`;
  await createSiteFromFlight(page, siteName);

  await expect(page.locator('input[placeholder="e.g. North Launch"]')).not.toBeVisible({ timeout: 3_000 });
  await expect(page.getByText(/Which .* spot\?/i)).not.toBeVisible();
  await expect(page.getByRole("button", { name: /Skip.*just the site/i })).not.toBeVisible();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText(siteName, { timeout: 10_000 });
});

test("a new flight near a named site auto-associates without showing zones", async ({ page }) => {
  const runOffset = Date.now();
  const suffix = `${runOffset}match`;
  const email = `zones_e2e_match_${suffix}@test.local`;
  const handle = `zem${suffix}`.slice(0, 18);
  rmSync(LINK_FILE, { force: true });

  await page.goto("/sign-in");
  await page.getByPlaceholder("you@example.com").fill(email);
  await page.getByRole("button", { name: /send magic link/i }).click();
  await expect(page.getByRole("heading", { name: /check your email/i })).toBeVisible();
  const link = await getMagicLink();
  await page.goto(link);
  await page.getByRole("button", { name: /keep me signed in/i }).click();
  await expect(page).toHaveURL(/\/onboarding/, { timeout: 15_000 });
  await page.locator('input[name="handle"]').fill(handle);
  await page.locator('input[name="display_name"]').fill("Zones E2E Matching Pilot");
  await page.getByRole("button", { name: /create my logbook/i }).click();
  await expect(page).toHaveURL(/\/logbook/, { timeout: 15_000 });

  const siteName = `E2E Match Ridge ${suffix}`;
  await arrangeNamedFlight(page, siteName, remoteFlightIgc(runOffset, 0, 1));
  await page.goto("/upload");
  await uploadFlight(page, { name: "nozone2.igc", mimeType: "text/plain", buffer: remoteFlightIgc(runOffset, 0, 2) });
  await page.getByRole("button", { name: "Keep this uploaded flight", exact: true }).click();
  await expect(page).toHaveURL(/\/flights\/[a-z0-9]+/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(siteName, { timeout: 10_000 });
});

// Both read-only journeys use the same arranged site, in separate contexts.
let reopenFixture: { url: string; siteName: string; cookies: import("@playwright/test").Cookie[] } | null = null;
async function arrangeReopenSite(page: Page) {
  if (reopenFixture) { await page.context().addCookies(reopenFixture.cookies); return reopenFixture; }
  const runOffset = Date.now();
  const suffix = `${runOffset}reopen`;
  const email = `zones_e2e_reopen_${suffix}@test.local`;
  const handle = `zer${suffix}`.slice(0, 18);
  rmSync(LINK_FILE, { force: true });

  await page.goto("/sign-in");
  await page.getByPlaceholder("you@example.com").fill(email);
  await page.getByRole("button", { name: /send magic link/i }).click();
  await expect(page.getByRole("heading", { name: /check your email/i })).toBeVisible();
  const link = await getMagicLink();
  await page.goto(link);
  await page.getByRole("button", { name: /keep me signed in/i }).click();
  await expect(page).toHaveURL(/\/onboarding/, { timeout: 15_000 });
  await page.locator('input[name="handle"]').fill(handle);
  await page.locator('input[name="display_name"]').fill("Zones E2E Reopen Pilot");
  await page.getByRole("button", { name: /create my logbook/i }).click();
  await expect(page).toHaveURL(/\/logbook/, { timeout: 15_000 });

  const siteName = `E2E Reopen Ridge ${suffix}`;
  await arrangeNamedFlight(page, siteName, remoteFlightIgc(runOffset, 5, 1));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(siteName, { timeout: 10_000 });
  reopenFixture = { url: page.url(), siteName, cookies: await page.context().cookies() };
  return reopenFixture;
}

test("re-opening and managing an already-named site never shows zones or spots", async ({
  page,
}) => {
  const { siteName, url } = await arrangeReopenSite(page);
  if (page.url() !== url) await page.goto(url);
  await waitForMapReady(page.locator(".flight-replay-map"));

  // Re-open on the already-site-bound flight — lands on the read-only
  // site-overview step (SPRINT-008), never a zone step.
  await page.locator("h1 button").click();
  const dialog = page.getByRole("dialog", { name: "Site details", exact: true });
  await expect(dialog.getByRole("heading", { name: siteName })).toBeVisible({ timeout: 10_000 });
  const overviewText = await dialog.innerText();
  expect(overviewText.match(/\bspot\b/gi) ?? []).toEqual([]);
  expect(overviewText.match(/\bzone\b/gi) ?? []).toEqual([]);

  // "Edit this site" reaches the management view — still no zone step,
  // no "Which spot?" input, no zone/spot copy.
  await page.getByRole("button", { name: "Edit this site" }).click();
  await expect(page.locator('input[placeholder="e.g. North Launch"]')).not.toBeVisible();
  const editText = await dialog.innerText();
  expect(editText.match(/\bspot\b/gi) ?? []).toEqual([]);
  expect(editText.match(/\bzone\b/gi) ?? []).toEqual([]);

  // Back to the overview, then inspect the choose/create flow and the
  // standalone site manager. Neither exposes the hidden zone hierarchy.
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Choose a different site" }).click();
  await expect(page.getByRole("button", { name: "Create site", exact: true })).toBeVisible();
  const chooserText = await dialog.innerText();
  expect(chooserText.match(/\b(spot|zone)\b/gi) ?? []).toEqual([]);
});

test("standalone management of an existing site never shows zones or spots", async ({ page }) => {
  const { siteName } = await arrangeReopenSite(page);
  const dialog = page.getByRole("dialog", { name: "Site details", exact: true });
  await openSitesPage(page);
  await page.getByRole("button", { name: "Edit site", exact: true }).click();
  await expect(dialog.getByLabel("Name", { exact: true })).toHaveValue(siteName);
  await expect(dialog.getByTestId("boundary-editor-map")).toBeVisible();
  const managerText = await dialog.innerText();
  expect(managerText).not.toContain("My spots");
  expect(managerText.match(/\b(spot|zone)\b/gi) ?? []).toEqual([]);

});
