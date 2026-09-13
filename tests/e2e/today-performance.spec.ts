import { expect, test } from "@playwright/test";

import { freezeClock } from "../fixtures/training";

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

test("Today initializes the day and week from one API resource", async ({ page }) => {
  const apiRequests: Array<{ path: string; search: string }> = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/")) apiRequests.push({ path: url.pathname, search: url.search });
  });

  await freezeClock(page);
  await page.goto("/?date=2026-09-07");
  await expect(page.getByRole("button", { name: "Start Upper A", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Monday, Sep 7/ })).toBeVisible();

  expect([...new Set(apiRequests.map((request) => request.path))]).toEqual(["/api/today"]);
  expect(apiRequests.filter((request) => request.path === "/api/program")).toHaveLength(0);
  expect(apiRequests.filter((request) => request.path === "/api/week-adjustments")).toHaveLength(0);
  if (process.env.E2E_SERVER_MODE === "production") {
    expect(apiRequests.filter((request) => request.path === "/api/today")).toHaveLength(1);
  }

  apiRequests.length = 0;
  await page.getByRole("button", { name: /Tuesday, Sep 8/ }).click();
  await expect(page).toHaveURL("/?date=2026-09-08");
  await expect(page.getByRole("button", { name: "Start Speed intervals", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Tuesday, Sep 8/ })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => apiRequests.filter((request) => request.path === "/api/today" && request.search === "?date=2026-09-08").length).toBe(1);
  expect(apiRequests.filter((request) => request.path === "/api/program")).toHaveLength(0);
  expect(apiRequests.filter((request) => request.path === "/api/week-adjustments")).toHaveLength(0);
});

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
