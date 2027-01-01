const { test, expect } = require("@playwright/test");
async function signIn(page, role, show) {
  await page.goto("/#stage?show=" + show);
  await page.getByLabel("Desk").selectOption(role);
  await page
    .getByLabel("Access phrase")
    .fill(process.env[role.toUpperCase() + "_PASSWORD"] || role + "-local");
  await page.getByLabel("Show identifier").fill(show);
  await page.getByRole("button", { name: "Enter studio" }).click();
  await expect(
    page.getByRole("heading", { name: "Performance stage" }),
  ).toBeVisible();
}
test("director queues guaranteed instruction; separate operator records stall", async ({
  browser,
}) => {
  const show = "browser-stage-" + Date.now(),
    director = await browser.newPage(),
    operator = await browser.newPage();
  await signIn(director, "director", show);
  await director.getByRole("button", { name: "Open show" }).click();
  await expect(
    director.getByRole("button", { name: "Calculate policy" }),
  ).toBeVisible();
  await director.getByRole("button", { name: "Calculate policy" }).click();
  await director.getByRole("button", { name: "Use recommendation" }).click();
  await director.getByRole("button", { name: "Private preview" }).click();
  await expect(
    director.getByRole("heading", { name: "Preview receipt" }),
  ).toBeVisible();
  await director.getByRole("button", { name: "Queue instruction" }).click();
  await expect(director.getByText("Reserved target")).toBeVisible();
  await signIn(operator, "operator", show);
  await expect(
    operator.getByRole("button", { name: "Record stall A" }),
  ).toBeVisible();
  await operator.getByRole("button", { name: "Record stall A" }).click();
  await expect(operator.getByText("Used", { exact: true })).toBeVisible();
  await expect(director.getByText("Used", { exact: true })).toBeVisible({
    timeout: 10000,
  });
  await director.close();
  await operator.close();
});
test("critic sees history and can inspect rays without director controls", async ({
  page,
}) => {
  const show = "browser-history-" + Date.now(),
    login = await page.request.post("/login", {
      data: {
        name: "director",
        password: process.env.DIRECTOR_PASSWORD || "director-local",
      },
    }),
    token = (await login.json()).token;
  await page.request.post("/api/show/" + show, {
    headers: { Authorization: "Bearer " + token },
    data: { key: "open", version: 0, action: "open" },
  });
  await signIn(page, "critic", show);
  await expect(
    page.getByRole("button", { name: "Queue instruction" }),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "Journal" }).click();
  await expect(
    page.getByRole("heading", { name: "Performance journal" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "v1", exact: true }).click();
  await expect(page.getByText("Historical view · version 1")).toBeVisible();
  await page.getByRole("link", { name: "Stage console" }).click();
  await expect(
    page.getByRole("heading", { name: "Performance stage" }),
  ).toBeVisible();
  await page.getByLabel("East pixel 0, dark, cubes A").click();
  await expect(page.getByText("A cast this ray")).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: "exports/browser-artifacts/historical-stage.png",
    fullPage: true,
  });
});
test("score revision and caretaker experiment preserve live version; mobile layout", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "director", "browser-score-" + Date.now());
  await page.getByRole("link", { name: "Score editor" }).click();
  await page.getByRole("button", { name: "Run experiment" }).click();
  await expect(page.getByText("Full execution:")).toBeVisible();
  await expect(page.getByText("seal breach", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Create matinee challenge" }).click();
  await page.getByRole("button", { name: "Analyse score" }).click();
  await expect(page.getByText("No guaranteed performance")).toBeVisible();
  await page.getByRole("button", { name: "Minimum concession" }).click();
  await expect(page.getByText("6 pixel edits", { exact: false })).toBeVisible();
  await page.screenshot({
    path: "exports/browser-artifacts/mobile-score.png",
    fullPage: true,
  });
  await page.getByRole("link", { name: "Stage console" }).click();
  await expect(page.getByRole("button", { name: "Open show" })).toBeVisible();
});
