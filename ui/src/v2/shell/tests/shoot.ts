// A picture of the shell on the sample provider.  node ui/src/v2/shell/shoot.ts <out.png> [light|dark] [width] [height] [click,click,...]
import { closeBrowser, open } from "./harness.ts";

const [out = "/tmp/shell.png", theme = "dark", w = "1280", h = "800", clicks = ""] = process.argv.slice(2);
const hs = await open({ theme: theme as "light" | "dark", width: Number(w), height: Number(h) });
for (const c of clicks.split(",").filter(Boolean)) {
  await hs.page.click(c);
  await hs.page.waitForTimeout(300);
}
await hs.page.waitForTimeout(800);
await hs.page.screenshot({ path: out });
console.log("shot", out, hs.errors.join(" | "));
await hs.close();
await closeBrowser();
