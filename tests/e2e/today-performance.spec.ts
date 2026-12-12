import { expect, test, type Route } from "@playwright/test";

import { expectConsoleErrors, freezeClock } from "../fixtures/training";

test("extension-added body attributes do not surface a hydration mismatch", async ({ page }) => {
  const hydrationErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && message.text().includes("hydrated")) hydrationErrors.push(message.text());
  });
  await page.addInitScript(() => {
    const markBody = () => {
      if (!document.body) return false;
      document.body.classList.add("vsc-initialized");
      return true;
    };
    if (!markBody()) {
      const observer = new MutationObserver(() => {
        if (markBody()) observer.disconnect();
      });
      observer.observe(document, { childList: true, subtree: true });
    }
  });

  await page.goto("/?date=2026-09-07");
  await expect(page.locator("body")).toHaveClass(/vsc-initialized/);
  await expect(page.getByRole("button", { name: "Start Upper A", exact: true })).toBeVisible();
  expect(hydrationErrors).toEqual([]);
});

// Daily numbers (/api/daily) is the one allowed extra request: a separate, non-blocking summary line, so /api/today's query budget is unchanged.
const DAY_AND_WEEK = "/api/today";
const DAILY = "/api/daily";

test("Today initializes the day and week from one API resource", async ({ page }) => {
  const apiRequests: Array<{ path: string; search: string }> = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/")) apiRequests.push({ path: url.pathname, search: url.search });
  });
  const requestsTo = (path: string, search?: string) => apiRequests.filter((request) => request.path === path && (search === undefined || request.search === search));
  const expectOnlyDayWeekAndDailyFor = (date: string) => {
    expect([...new Set(apiRequests.map((request) => request.path))].filter((path) => path !== DAILY)).toEqual([DAY_AND_WEEK]);
    expect(requestsTo(DAILY).map((request) => request.search)).toEqual(requestsTo(DAILY).map(() => `?from=${date}&to=${date}`));
    expect(requestsTo("/api/program")).toHaveLength(0);
    expect(requestsTo("/api/week-adjustments")).toHaveLength(0);
  };

  await freezeClock(page);
  await page.goto("/?date=2026-09-07");
  await expect(page.getByRole("button", { name: "Start Upper A", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Monday, Sep 7/ })).toBeVisible();

  expectOnlyDayWeekAndDailyFor("2026-09-07");
  if (process.env.E2E_SERVER_MODE === "production") {
    expect(requestsTo(DAY_AND_WEEK)).toHaveLength(1);
    await expect.poll(() => requestsTo(DAILY).length).toBe(1);
  }

  apiRequests.length = 0;
  await page.getByRole("button", { name: /Tuesday, Sep 8/ }).click();
  await expect(page).toHaveURL("/?date=2026-09-08");
  await expect(page.getByRole("button", { name: "Start Speed intervals", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Tuesday, Sep 8/ })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => requestsTo(DAY_AND_WEEK, "?date=2026-09-08").length).toBe(1);
  expectOnlyDayWeekAndDailyFor("2026-09-08");
  expect(requestsTo(DAY_AND_WEEK)).toHaveLength(1);
  if (process.env.E2E_SERVER_MODE === "production") await expect.poll(() => requestsTo(DAILY).length).toBe(1);
});

test("Today asks for daily numbers without waiting for the day to arrive", async ({ page }) => {
  const heldDays: Route[] = [];
  const isDayRead = (url: URL) => url.pathname === DAY_AND_WEEK;
  await page.route(isDayRead, (route) => { heldDays.push(route); });
  const dailyRequest = page.waitForRequest((sent) => new URL(sent.url()).pathname === DAILY);

  await page.goto("/?date=2026-09-07");
  await dailyRequest;
  expect(heldDays.length).toBeGreaterThan(0);

  await Promise.all(heldDays.map((route) => route.continue()));
  await page.unroute(isDayRead);
  await expect(page.getByRole("button", { name: "Start Upper A", exact: true })).toBeVisible();
});

for (const failure of ["never answers", "fails"] as const) {
  test(`Today renders and stays usable when daily numbers ${failure}`, async ({ page }) => {
    const held: Route[] = [];
    await page.route((url) => url.pathname === DAILY, async (route) => {
      if (failure === "fails") await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "INTERNAL", message: "Daily numbers failed." } }) });
      else held.push(route);
    });
    // The deliberate 500 is logged by the browser; any other console error still fails the test.
    expectConsoleErrors(page, (message) => message.text().includes("status of 500") && new URL(message.location().url).pathname === DAILY);
    let dailyRequests = 0;
    page.on("request", (request) => { if (new URL(request.url()).pathname === DAILY) dailyRequests += 1; });

    await freezeClock(page);
    await page.goto("/?date=2026-09-07");
    await expect(page.getByRole("heading", { name: "Today.", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Start Upper A", exact: true })).toBeEnabled();
    await expect.poll(() => dailyRequests).toBeGreaterThan(0);
    await page.getByRole("button", { name: /Tuesday, Sep 8/ }).click();
    await expect(page.getByRole("button", { name: "Start Speed intervals", exact: true })).toBeEnabled();
    // No error notice on the page itself (Next's route announcer, outside <main>, also has role="alert").
    await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);

    await page.unrouteAll({ behavior: "ignoreErrors" });
    await Promise.all(held.map((route) => route.abort().catch(() => undefined)));
  });
}

test("Today rail keeps narrow-phone actions below their own long titles and descriptions", async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 956 });
  await freezeClock(page);
  await page.goto("/?date=2026-09-08");

  await expect(page.getByRole("heading", { name: "Muscle-up microdose", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Knee check-ins", exact: true })).toBeVisible();

  const measurements = await page.locator('section[aria-label="Today\'s training blocks"] article').evaluateAll((cards) => cards.map((card) => {
    const title = card.querySelector("h2");
    const description = card.querySelector('button[aria-label^="Preview"] p');
    const action = card.querySelector('button[aria-label^="Start "], button[aria-label^="Continue "]');
    const rect = (element: Element | null) => element?.getBoundingClientRect();
    const titleBox = rect(title);
    const descriptionBox = rect(description);
    const actionBox = rect(action);
    return {
      name: title?.textContent?.trim(),
      hasAction: Boolean(actionBox),
      titleBottom: titleBox?.bottom,
      descriptionBottom: descriptionBox?.bottom,
      actionTop: actionBox?.top,
    };
  }));

  const actionable = measurements.filter((card) => card.hasAction);
  expect(actionable.length).toBeGreaterThanOrEqual(4);
  for (const card of actionable) {
    expect(card.actionTop, `${card.name} action must begin below its title`).toBeGreaterThanOrEqual(card.titleBottom!);
    expect(card.actionTop, `${card.name} action must begin below its description`).toBeGreaterThanOrEqual(card.descriptionBottom!);
  }
});
