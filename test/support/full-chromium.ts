// Where the tests that need sound find Chromium: the one CHROME_BIN names, else the full browser playwright-core installed. Empty when there is none.
import fs from "node:fs";

export function fullChromium(pw: typeof import("playwright-core") | null): string {
  const exe = process.env["CHROME_BIN"] || (pw === null ? "" : pw.chromium.executablePath());
  return exe !== "" && fs.existsSync(exe) ? exe : "";
}
