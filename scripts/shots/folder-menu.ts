import { closeBrowser, open } from "../../ui/src/v2/shell/tests/harness.ts";
for (const [theme, width] of [["light", 1440], ["dark", 1440], ["light", 420]] as const) {
  const h = await open({ theme, width, height: 900 });
  for (const f of ["composer.css", "shell/home.css", "shell/footer.css"]) await h.page.addStyleTag({ path: `ui/src/v2/${f}` });
  await h.page.click('.sg-dockbar button[aria-label="Open a folder"]');
  await h.page.waitForSelector(".x7-folders");
  await (h.page as { screenshot(o: { path: string }): Promise<unknown> }).screenshot({ path: `shots-files/menu-${theme}-${width}.png` });
  console.log(theme, width, h.errors);
  await h.close();
}
await closeBrowser();
