// Bundles the Vyre 2.0 side panel into apps/chrome/v2/v2.bundle.js and v2.css (the extension has no other build step; run this before packaging). node scripts/chrome-v2-build.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import postcss from "postcss";
import { corners } from "../ui/src/v2/corner.ts";

const root = (f) => fileURLToPath(new URL(`../${f}`, import.meta.url));
await build({ entryPoints: [root("ui/src/v2/chrome/panel-entry.ts")], bundle: true, format: "esm", target: "es2022", outfile: root("apps/chrome/v2/v2.bundle.js"), logLevel: "warning" });
const css = readFileSync(root("ui/src/v2/tokens.css"), "utf8") + readFileSync(root("ui/src/v2/chrome/chrome.css"), "utf8") + "\nhtml,body{margin:0;height:100%}#v2{height:100vh}\n";
writeFileSync(root("apps/chrome/v2/v2.css"), postcss([corners]).process(css, { from: undefined }).css);
console.log("built apps/chrome/v2/v2.bundle.js and v2.css");
