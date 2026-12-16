import { expect, test } from "@playwright/test";

test("inscription, organisation, note", async ({ page }) => {
  const email = `e2e-${Date.now()}@example.com`;
  await page.goto("/sign-up");
  await page.fill("input[name=name]", "E2E");
  await page.fill("input[name=email]", email);
  await page.fill("input[name=password]", "motdepasse-sur");
  await page.click("button[type=submit]");
  await page.waitForURL("**/app/onboarding");
  await page.fill("input[name=name]", "E2E Org");
  await page.click("button[type=submit]");
  await page.waitForURL("**/app");
  await page.goto("/app/notes");
  await page.fill("input[name=title]", "Première note");
  await page.click("button:has-text('Ajouter')");
  await expect(page.getByText("Première note")).toBeVisible();
});
