// The guides an agent reads send people only to places the screens have. A guide that lags the product makes an agent tell a person to press something that is not there.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { navHtml } from "./panels.ts";

const dir = new URL("../../../../agent/skills/", import.meta.url);
const read = (skill: string): string => fs.readFileSync(new URL(`${skill}/SKILL.md`, dir), "utf8");
const skills = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

test("both guides list the Go to menu as the screen draws it", () => {
  const rows = [...navHtml(0, 0).matchAll(/<span>([^<]+)<\/span>/g)].map((m) => m[1] as string);
  const said = `Go to: ${rows.slice(0, -1).join(", ")} and ${rows.at(-1)}.`;
  for (const s of ["working-in-vyre", "about-vyre"]) assert.ok(read(s).includes(said), `${s} should say "${said}"`);
});

// Words for places 2.0 no longer has. "Records" as a kind of data is fine; as somewhere to go it is not.
const gone = [/\bInbox\b/, /\b(in|to|into|the) Records\b/, /\bRoutines tab\b/, /\bchannel folder\b/i, /\bChats:/];

test("no guide sends a person to a place that is gone", () => {
  const found: string[] = [];
  for (const s of skills)
    for (const [i, line] of read(s).split("\n").entries())
      for (const g of gone) if (g.test(line) && !line.includes("There is no Home tab")) found.push(`${s}:${i + 1} ${line.match(g)?.[0]}`);
  assert.deepEqual(found, []);
});
