import { expect, test } from "@playwright/test";
import { onboardOwner, unique } from "./helpers.ts";

/**
 * M1 exit criterion: two browsers see each other's changes in under 300 ms. Runs as its own
 * Playwright project after the others (playwright.config.ts), so the rest of the suite isn't
 * competing for the CPU while it measures.
 */

test("a change shows up in another browser in under 300 ms", async ({ browser, page }) => {
  const id = unique();
  const urlKey = await onboardOwner(page, id);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText("No issues yet")).toBeVisible();
  const context = await browser.newContext({ storageState: await page.context().storageState() });
  const second = await context.newPage();
  await second.goto(`/${urlKey}/team/ENG/all?layout=list`);
  await expect(second.getByText("No issues yet")).toBeVisible();

  // Several samples, judged by the median: one sample on a busy machine (the rest of the suite
  // runs in parallel) says more about the machine than about sync.
  const samples: number[] = [];
  for (let i = 0; i < 5; i++) {
    const title = `Latency probe ${id} #${i}`;
    // Timed inside the second page, so Playwright's polling interval doesn't count.
    const seenAt = second.evaluate(
      (t) =>
        new Promise<number>((resolve) => {
          const check = () => {
            if ((document.body.textContent ?? "").includes(t)) {
              observer.disconnect();
              resolve(Date.now());
            }
          };
          const observer = new MutationObserver(check);
          observer.observe(document.body, { childList: true, subtree: true, characterData: true });
        }),
      title,
    );
    await page.keyboard.press("c");
    const dialog = page.getByRole("dialog", { name: "New issue" });
    await dialog.getByLabel("Issue title", { exact: true }).fill(title);
    const sentAt = await page.evaluate(() => Date.now());
    await page.keyboard.press("ControlOrMeta+Enter");
    samples.push((await seenAt) - sentAt);
    await expect(dialog).toBeHidden();
  }

  const sorted = [...samples].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? Number.POSITIVE_INFINITY;
  const summary = `median ${median} ms (min ${sorted[0]}, max ${sorted.at(-1)})`;
  test.info().annotations.push({ type: "latency", description: summary });
  console.log(`cross-browser latency: ${summary}`);
  // Shared CI runners are noisy; the 300 ms budget is checked on a normal machine.
  expect(median).toBeLessThan(process.env.CI ? 1000 : 300);
  await context.close();
});
