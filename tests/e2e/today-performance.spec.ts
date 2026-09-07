import { expect, test } from "@playwright/test";

import { freezeClock } from "../fixtures/training";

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
