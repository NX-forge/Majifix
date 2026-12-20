import { expect, test } from "@playwright/test";

const communityEmail = process.env.E2E_COMMUNITY_EMAIL;
const communityPassword = process.env.E2E_COMMUNITY_PASSWORD;

test("multiple offline fault drafts and their evidence survive reopening the tab", async ({ browser }) => {
  test.skip(!communityEmail || !communityPassword, "Set dedicated active community E2E credentials to test authenticated fault drafts.");

  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto("/login");
    await page.getByLabel("Email address").fill(communityEmail!);
    await page.getByLabel("Password", { exact: true }).fill(communityPassword!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    await page.goto("/faults/new");
    await page.context().setOffline(true);

    await page.getByLabel("Water point").selectOption({ index: 1 });
    await page.getByLabel("Fault category").selectOption("PUMP_FAILURE");
    await page.getByLabel("Describe the problem").fill("Offline draft one needs a pump inspection.");
    await page.getByLabel("Supporting evidence (optional)").setInputFiles({
      name: "pump-note.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.7 offline draft evidence"),
    });
    await expect(page.getByText(/Draft saved on this device/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Saved drafts (1)" })).toBeVisible();
    await page.context().setOffline(false);
    await page.reload();
    await expect(page.getByLabel("Describe the problem")).toHaveValue("Offline draft one needs a pump inspection.");
    const restoredAfterRefresh = await page.getByLabel("Supporting evidence (optional)").evaluate((element: HTMLInputElement) => element.files?.length);
    expect(restoredAfterRefresh).toBe(1);
    await page.context().setOffline(true);

    await page.getByRole("button", { name: "Start a new draft" }).click();
    await page.getByLabel("Water point").selectOption({ index: 1 });
    await page.getByLabel("Fault category").selectOption("PIPE_LEAKAGE");
    await page.getByLabel("Describe the problem").fill("Offline draft two reports a visible pipe leak.");
    await expect(page.getByRole("heading", { name: "Saved drafts (2)" })).toBeVisible();

    await page.context().setOffline(false);
    await page.close();
    const reopened = await context.newPage();
    await reopened.goto("/faults/new");
    await expect(reopened.getByRole("heading", { name: "Saved drafts (2)" })).toBeVisible();
    await expect(reopened.getByLabel("Describe the problem")).toHaveValue("Offline draft two reports a visible pipe leak.");
    const firstDraft = reopened.getByRole("listitem").filter({ hasText: "PUMP FAILURE" });
    await firstDraft.getByRole("button", { name: "Open draft" }).click();
    await expect(reopened.getByLabel("Describe the problem")).toHaveValue("Offline draft one needs a pump inspection.");
    const restoredFileName = await reopened.getByLabel("Supporting evidence (optional)").evaluate((element: HTMLInputElement) => element.files?.[0]?.name);
    expect(restoredFileName).toBe("pump-note.pdf");

    await firstDraft.getByRole("button", { name: "Delete" }).click();
    await expect(reopened.getByRole("heading", { name: "Saved drafts (1)" })).toBeVisible();
    await expect(reopened.getByLabel("Describe the problem")).toHaveValue("Offline draft two reports a visible pipe leak.");
  } finally {
    await context.close();
  }
});
