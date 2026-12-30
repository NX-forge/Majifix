import { expect, test } from "@playwright/test";

const communityEmail = process.env.E2E_COMMUNITY_EMAIL;
const communityPassword = process.env.E2E_COMMUNITY_PASSWORD;
const secondCommunityEmail = process.env.E2E_SECOND_COMMUNITY_EMAIL;
const secondCommunityPassword = process.env.E2E_SECOND_COMMUNITY_PASSWORD;

async function signIn(page: import("@playwright/test").Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

test("multiple offline fault drafts and their evidence survive reopening the tab", async ({ browser }) => {
  test.skip(!communityEmail || !communityPassword, "Set dedicated active community E2E credentials to test authenticated fault drafts.");

  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    const page = await context.newPage();
    await page.goto("/login");
    await page.getByLabel("Email address").fill(communityEmail!);
    await page.getByLabel("Password", { exact: true }).fill(communityPassword!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    const accountMismatch = await page.evaluate(async () => {
      const data = new FormData();
      data.set("expectedReporterId", "different-account");
      data.set("clientSubmissionId", crypto.randomUUID());
      const response = await fetch("/api/fault-reports/sync", { method: "POST", body: data });
      return { status: response.status, body: await response.json() as { status?: string } };
    });
    expect(accountMismatch).toEqual({ status: 409, body: { status: "account-mismatch", message: "Sign in to the account that saved this report before synchronising it." } });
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
test("offline submissions move drafts into the persistent queue with evidence", async ({ browser }) => {
  test.skip(!communityEmail || !communityPassword, "Set dedicated active community E2E credentials to test authenticated fault submissions.");

  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    let page = await context.newPage();
    await page.goto("/login");
    await page.getByLabel("Email address").fill(communityEmail!);
    await page.getByLabel("Password", { exact: true }).fill(communityPassword!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    await page.goto("/faults/new");
    await page.context().setOffline(true);

    async function completeAndQueue(category: string, description: string, fileName: string) {
      await page.getByLabel("Water point").selectOption({ index: 1 });
      await page.getByLabel("Fault category").selectOption(category);
      await page.getByLabel("Describe the problem").fill(description);
      await page.getByLabel("Supporting evidence (optional)").setInputFiles({
        name: fileName,
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.7 queued evidence"),
      });
      await page.getByRole("button", { name: "Submit fault report" }).click();
      await expect(page.getByText("Report queued on this device.")).toBeVisible();
    }

    await completeAndQueue("PUMP_FAILURE", "Offline queued report one requests pump inspection.", "pump-queued.pdf");
    await expect(page.getByRole("heading", { name: "Submission queue (1)" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Saved drafts (0)" })).toBeVisible();

    await page.getByRole("button", { name: "Start a new draft" }).click();
    await completeAndQueue("PIPE_LEAKAGE", "Offline queued report two identifies a pipe leak.", "pipe-queued.pdf");
    await expect(page.getByRole("heading", { name: "Submission queue (2)" })).toBeVisible();

    await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("majifix-offline-drafts", 4);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction("fault-submissions", "readwrite");
        const store = transaction.objectStore("fault-submissions");
        const request = store.getAll();
        request.onsuccess = () => {
          const interrupted = request.result[0];
          store.put({ ...interrupted, state: "SYNCING", evidenceState: "UPLOADING", attemptCount: 1, leaseId: "interrupted-test", leaseExpiresAt: Date.now() - 1 });
        };
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
      database.close();
    });

    const apiStatuses: string[] = [];
    let dropFirstResponse = true;
    await context.route("**/api/fault-reports/sync", async (route) => {
      const upstream = await route.fetch();
      const body = await upstream.json();
      apiStatuses.push(body.status);
      if (dropFirstResponse) {
        dropFirstResponse = false;
        await route.abort("connectionreset");
      } else {
        await route.fulfill({ response: upstream });
      }
    });

    await page.close();
    await context.setOffline(false);
    page = await context.newPage();
    await page.goto("/faults/new");
    await expect(page.getByRole("heading", { name: "Submission queue (2)" })).toBeVisible();
    await expect(page.getByText(/SYNCED.*Reference: MF-/)).toHaveCount(1);
    await expect(page.getByText(/PENDING.*Attempted.*Evidence: .* \(PENDING\)/)).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "Saved drafts (0)" })).toBeVisible();
    await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("majifix-offline-drafts", 4);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction("fault-submissions", "readwrite");
        const store = transaction.objectStore("fault-submissions");
        const request = store.getAll();
        request.onsuccess = () => request.result.filter((record) => record.state === "PENDING").forEach((record) => store.put({ ...record, nextAttemptAt: 0 }));
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
      database.close();
    });
    await page.getByRole("button", { name: "Synchronise reports" }).click();
    await expect(page.getByText(/SYNCED.*Reference: MF-/)).toHaveCount(2);
    await expect(page.getByText(/Recently synced: MF-/)).toBeVisible();
    expect(apiStatuses).toContain("submitted");
    expect(apiStatuses).toContain("already-submitted");
  } finally {
    await context.close();
  }
});

test("authentication recovery keeps evidence and isolates queued reports by account", async ({ browser }) => {
  test.skip(!communityEmail || !communityPassword, "Set dedicated active community E2E credentials to test authenticated fault submissions.");
  test.skip(!secondCommunityEmail || !secondCommunityPassword, "Set a second active community E2E account to test account switching.");

  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    const page = await context.newPage();
    await signIn(page, communityEmail!, communityPassword!);
    await page.goto("/faults/new");
    await context.setOffline(true);
    await page.getByLabel("Water point").selectOption({ index: 1 });
    await page.getByLabel("Fault category").selectOption("OTHER");
    await page.getByLabel("Describe the problem").fill("Account recovery report with retained local evidence.");
    await page.getByLabel("Supporting evidence (optional)").setInputFiles({
      name: "recovery-note.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.7 auth recovery evidence"),
    });
    await page.getByRole("button", { name: "Submit fault report" }).click();
    await expect(page.getByText("Report queued on this device.")).toBeVisible();

    let requestCount = 0;
    await context.route("**/api/fault-reports/sync", async (route) => {
      requestCount += 1;
      if (requestCount === 1) {
        await route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ status: "unauthenticated", message: "Sign in again." }) });
      } else {
        await route.continue();
      }
    });
    await context.setOffline(false);
    await expect(page.getByText(/NEEDS_AUTH.*Evidence: recovery-note\.pdf \(PENDING\)/)).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByLabel("Offline report synchronisation")).toHaveCount(0);

    await signIn(page, secondCommunityEmail!, secondCommunityPassword!);
    await page.goto("/faults/new");
    await expect(page.getByRole("heading", { name: "Submission queue (0)" })).toBeVisible();
    await expect(page.getByText("Account recovery report with retained local evidence.")).toHaveCount(0);
    expect(requestCount).toBe(1);

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);
    await signIn(page, communityEmail!, communityPassword!);
    await page.goto("/faults/new");
    await expect(page.getByText(/SYNCED.*Reference: MF-.*Evidence: recovery-note\.pdf \(UPLOADED\)/)).toBeVisible();
    expect(requestCount).toBe(2);
  } finally {
    await context.close();
  }
});
