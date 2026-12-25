import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (at: URL): string => fs.readFileSync(at, "utf8");

test("the Notes picture names its notes as the approved screen does", () => {
  const mount = read(new URL("./NOTES_01.tsx", import.meta.url));
  const approved = read(new URL("../prototype/vyre-v1.html", import.meta.url));
  const titles = [...mount.matchAll(/title: "([^"]*, probate)"/g)].map((m) => m[1] as string);
  assert.ok(titles.length > 0);
  for (const t of titles) assert.ok(approved.includes(`t:'${t}'`), `the approved screen has no note "${t}"`);
});
