// Where the tests that need sound find Chromium: the one CHROME_BIN names, else the full browser playwright-core installed. Empty when there is none.
// The build machine names the small headless shell for every test. That is not the full browser, so it does not count here.
import fs from "node:fs";

export function fullChromium(pw: typeof import("playwright-core") | null): string {
  const named = process.env["CHROME_BIN"] ?? "";
  const exe = (/headless[-_]shell/.test(named) ? "" : named) || (pw === null ? "" : pw.chromium.executablePath());
  return exe !== "" && fs.existsSync(exe) ? exe : "";
}
