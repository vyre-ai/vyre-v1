import { openSurface, closeBrowser } from "../../ui/src/v2/harness/browser.ts";
for (const [theme, width] of [["light", 1440], ["dark", 1440], ["light", 420]] as const) {
  const s = await openSurface("files", { view: "", now: "2026-12-17T09:00:00Z", theme, size: { width, height: 900 } });
  await s.waitFor(".fd .pk");
  await s.click('.fo[data-name="Website"]');
  await s.waitFor(".fcr");
  await (s.page as { screenshot(o: { path: string }): Promise<unknown> }).screenshot({ path: `shots-files/folder-${theme}-${width}.png` });
  console.log(theme, width, s.errors());
  await s.page.close();
}
await closeBrowser();
