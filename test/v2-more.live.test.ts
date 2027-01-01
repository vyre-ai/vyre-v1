// Every line behind a window's "More" opens an old page on a real company, in a real browser: it shows the thing it was asked for, never an empty page or "not here".
// Needs VYRE_APP_DIST; without it the test says so and skips.
import test from "node:test";
import assert from "node:assert/strict";
import { session } from "../apps/app/tests/viewers-harness.test.ts";
import { ownAgent } from "../fixtures/own-agent.ts";
import { samplePdf } from "../modules/esign/fixtures/pdf.ts";
import type { OlderId } from "../ui/src/v2/older.ts";
import { olderAddress } from "../apps/app/src/v2/older.ts";
import { pageById } from "../apps/app/src/console/shell/nav.ts";
import { jobsFor, newPlace } from "../ui/src/v2/more.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space
const DEAD = /isn.t here|not found|nothing here yet for this address|something went wrong|couldn.t load|could not load/i;

test("every More line lands on a page with something on it", { timeout: 600_000 }, async (t) => {
  const s = await session(t);
  if (!s) return;
  const { page, web } = s;
  try {
    // nobody makes an agent at the claim: the person does, in the welcome. Without a Chief of Staff the welcome stands where the Tasks page should
    await page.waitForFunction(() => document.body.innerText.length > 0);
    const agentId = await ownAgent(s.call);
    const thread = (await s.call("chat.start", { kind: "chat", agentIds: [agentId], title: "Harbour renewal chat", idempotencyKey: "more-c" })).thread.threadId as string;
    const made = await s.call("projects.create", { type: "project", title: "Harbour renewal project", idempotencyKey: "more-p" });
    const project = (made.project?.projectId ?? made.project?.id ?? made.projectId ?? made.id) as string;
    const file = (await s.make("Harbour terms.pdf", Buffer.from(await samplePdf(1, "Terms")), "application/pdf")).file.fileId as string;
    const auto = await s.call("automations.create", { name: "Harbour digest", idempotencyKey: "more-a" });
    const automation = (auto.automation?.id ?? auto.automationId ?? auto.id) as string;

    /** What must be on the screen, for the lines that open one thing. */
    const named = new Map<string, string>([
      [`thread:${thread}`, "Harbour renewal chat"],
      [`project:${project}`, "Harbour renewal project"],
      [`file:${file}`, "Harbour terms.pdf"],
      [`automation:${automation}`, "Harbour digest"],
    ]);
    const windows = [
      ...["mail", "data", "autos", "vault", "team", "settings", "apps"].map((kind) => ({ kind, surface: kind })),
      { kind: "file", surface: "file", id: file },
      { kind: "loop", surface: "loop", id: automation },
      { kind: "room", surface: "room", id: `c:${thread}` },
      { kind: "room", surface: "room", id: "g1", projectId: project },
    ];
    const jobs = new Map(windows.flatMap((w) => jobsFor(w)).map((j) => [j.id, j.label]));
    const owner = { kind: "team" as const, permissions: new Set(["console.access", "records.export", "schema.manage", ...[...jobs.keys()].map((id) => pageById(id)?.needs).filter((n) => n !== undefined)]) };
    const bad: string[] = [];
    let n = 0;
    for (const [id, label] of jobs) {
      const place = newPlace(id); // a line may open a 2.0 window instead of an old page
      if (place === "add-project" || id.startsWith("here:")) continue; // done where you are, no page to open (add-project is the name box on Home, pressed in ui/src/v2/shell/more-button.test.ts)
      const address = place === null ? olderAddress(id as OlderId, owner) : place.includes(":") ? `/v2/${place.replace(":", "?view=")}` : `/v2/w/${place}`; // a place has no view in its address, the page alone has
      assert.ok(address, `${id} has no address`);
      await page.goto("about:blank");
      await page.goto(`${web.origin}${address}`);
      const want = named.get(id);
      try {
        // the roles themselves, read from the server: a heading alone would also stand over a failed read
        if (place === "settings:team") await page.locator("[data-a=rl-open]").filter({ visible: true }).first().waitFor({ timeout: 30_000 });
        // the week as it was read: not while it loads, and not when reading it failed
        else if (place === "calendar") await page.locator('.cl:not(:has([data-key="wait"], [data-key="failed"]))').filter({ visible: true }).first().waitFor({ timeout: 30_000 });
        // Forms as it was read: the list, or the line that says there is none. A failed read has neither
        else if (place === "forms") await page.locator("[data-list]").or(page.getByText("No forms yet.")).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
        else if (place === "learn:apps") await page.getByRole("button", { name: "Add a skill or connector" }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
        // these two have no list: the log has its filters, spend has its total
        else if (place === "settings:audit" || place === "settings:spend") await page.getByText(place === "settings:audit" ? /audit log/i : /Spent this month/).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
        else if (place !== null) await page.locator(".tk-list, .tk-q[data-key=none]").filter({ visible: true }).first().waitFor({ timeout: 30_000 });
        else await page.getByTestId("shell").or(page.getByText("Back to Vyre 2.0")).first().waitFor({ timeout: 30_000 });
        if (want) await page.getByText(want).filter({ visible: true }).first().waitFor({ timeout: 20_000 });
        // a page still saying it is opening has not drawn yet
        await page.getByText(/^Opening /).first().waitFor({ state: "hidden", timeout: 30_000 });
        await page.locator(".v2-shape").filter({ visible: true }).first().waitFor({ state: "hidden", timeout: 30_000 });
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch((e: Error) => console.log(`${id}: never went quiet (${e.name}), read as it is`));
      } catch {
        bad.push(`${label} (${id}) ${address}: ${want ? `"${want}" never showed` : "the page never drew"}`);
      }
      const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
      console.log(`PAGE ${++n} ${id} -> ${address} :: ${text.slice(0, 400)}`);
      await s.shot(`more-${n}-${id.split(":")[0]}`);
      if (DEAD.test(text)) bad.push(`${label} (${id}) ${address}: says ${DEAD.exec(text)![0]}`);
    }
    assert.deepEqual(bad, []);
  } finally {
    await s.close();
  }
});
