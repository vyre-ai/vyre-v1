// "Move it somewhere else" on a file lists folders, moves the file to the one picked, and Undo moves it back.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../library/test-compat.ts";

after(async () => {
  await closeBrowser();
});

test("Move it somewhere else moves the file to the folder picked, and Undo takes it back", async () => {
  const h = await openSurface(import.meta.dirname, { view: "file", id: "gdoc" });
  await h.ready();
  await h.page.locator('[data-a="place"]').click();
  await h.page.locator('[data-a="moveask"]').click();
  await h.page.locator('[data-a="moveto"]', { hasText: "Team papers" }).click();
  await h.page.getByText("Moved Intake notes to Team papers.").waitFor();
  await h.page.locator('[data-a="place"]', { hasText: "Team papers" }).waitFor();
  await h.page.getByRole("button", { name: "Undo" }).click();
  await h.page.getByText("Intake notes is back.").waitFor();
  const moves = (await h.acts()).filter((a) => a.a === "file.move").map((a) => a.input as { file: string; to: string });
  assert.equal(moves.length, 2);
  assert.deepEqual(moves[0], { file: "gdoc", to: "f_team" });
  assert.notEqual(moves[1]!.to, "f_team");
  assert.deepEqual(h.errors, []);
  await h.close();
});
