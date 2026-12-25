// No screen ever shows an internal id (usr_..., agt_...), even when a name is missing. Every 2.0 screen of a real company is read twice: as it is, and with every name taken out of the server's answers.
// The walk behind v2-no-ids-*.live.test.ts (four files, so each stays inside the runner's two minutes).
// Real daemon, real app export, real Chromium. Needs VYRE_APP_DIST; without it the test says so and skips.
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { bootFreshSpace, claimOnEdge, edge } from "./real-app-harness.test.ts";
import { registry } from "../../../ui/src/v2/registry.ts";
import type { Page } from "playwright-core";

const ID =
  /\b(?:usr|agt|svc|tsk|grt|rec|fld|fil|rol|grp|thr|msg|chn|chat|ses|dev|spc|goal|run|aut|prj|mtg)_[A-Za-z0-9]{6,}/g;
const READ = `[document.body.innerText, ...[...document.querySelectorAll("[aria-label],[title],[alt],[placeholder]")].flatMap((e) => ["aria-label","title","alt","placeholder"].map((a) => e.getAttribute(a)))].join("\\n")`;
const NAMES = new Set(["name", "displayName", "username", "firstName", "lastName"]);
// a person's or an agent's row loses its names; a channel's or a file's name stays, or whole screens would have nothing to stand on
const somebody = (o: object): boolean =>
  Object.values(o).some((v) => typeof v === "string" && /^(usr|agt)_[A-Za-z0-9]+$/.test(v));
const unnamed = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(unnamed);
  if (v === null || typeof v !== "object") return v;
  const drop = somebody(v);
  return Object.fromEntries(
    Object.entries(v)
      .filter(([k]) => !(drop && NAMES.has(k)))
      .map(([k, x]) => [k, unnamed(x)]),
  );
};

export async function noIds(t: TestContext, pass: "named" | "unnamed", part: 0 | 1): Promise<void> {
  const dist = process.env["VYRE_APP_DIST"];
  if (!dist) return t.skip("VYRE_APP_DIST is not set");
  const pw = await import("playwright-core");
  const chromium = pw.chromium ?? (pw as unknown as { default: typeof pw }).default.chromium;
  const space = await bootFreshSpace();
  const web = await edge(dist, space.url);
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const page: Page = await context.newPage();
    await page.goto(claimOnEdge(space.claim!, web.origin));
    await page.getByTestId("claim-name").fill("Olivia Owner");
    await page.getByTestId("claim-username").fill("olivia");
    await page.getByTestId("claim-password").fill("correct horse battery 9");
    await page.getByTestId("claim-confirm").fill("correct horse battery 9");
    await page.getByTestId("claim-next").click();
    await page.getByTestId("claim-create").click();
    await page.waitForFunction(() => !!localStorage.getItem("vyre.session.v1"), null, { timeout: 30_000 });
    const token = await page.evaluate(
      () => JSON.parse(localStorage.getItem("vyre.session.v1")!).sessions[location.origin].token as string,
    );
    // something to name on the screens: an agent, a chat with it, a channel, a project and a record. A step the Space refuses is said, not failed.
    let n = 0;
    const api = async (cap: string, data: object): Promise<unknown> => {
      const r = await context.request.post(`${web.origin}/v1/${cap.replaceAll(".", "/")}`, {
        headers: { authorization: `Bearer ${token}` },
        data: { idempotencyKey: `ids-${++n}`, ...data },
      });
      if (r.status() !== 200) console.log(`seed ${cap}: ${(await r.text()).slice(0, 200)}`);
      return ((await r.json()) as { data?: unknown }).data;
    };
    const agent = await api("agents.create", { name: "Robin Helper" });
    const agentId = JSON.stringify(agent ?? {}).match(/agt_[a-z0-9]+/)?.[0];
    await api("chat.start", { kind: "chat", agentIds: agentId ? [agentId] : [], title: "Welcome", first: "Hello" });
    await api("channels.create", {
      name: "Plans",
      visibility: "public",
      memberIds: [],
      agentIds: agentId ? [agentId] : [],
    });
    await api("projects.create", { type: "project", title: "Release plan" });
    await api("records.create", { type: "contact", fields: { name: "Ada Lovelace" } });

    // half the places per file, so each walk stays inside the runner's two minutes
    const places = [
      "/v2",
      ...[...registry.entries()].flatMap((e) => (e.views ?? ["home"]).map((v) => `/v2/${e.name}?view=${v}`)),
    ].filter((_, i) => i % 2 === part);
    console.log(`reading ${places.length} places, ${pass}`);
    if (pass === "unnamed")
      await context.route(`${web.origin}/v1/**`, async (route) => {
        // a request still in flight when the page moves on fails here; it is said, and the screen is judged by what it draws
        try {
          const res = await route.fetch();
          const body: unknown = (res.headers()["content-type"] ?? "").includes("json") ? await res.json() : undefined;
          await route.fulfill(body === undefined ? { response: res } : { response: res, json: unnamed(body) });
        } catch (e) {
          console.log("request let go: " + String(e).slice(0, 120));
        }
      });
    const found = new Set<string>();
    page.on("pageerror", (e) => console.log("page error: " + e.message.slice(0, 200)));
    page.on("console", (m) => {
      if (m.type() === "error") console.log("console: " + m.text().slice(0, 600));
    });
    const until = Date.now() + 70_000;
    let read = 0;
    for (const at of places) {
      if (Date.now() > until) break;
      await page.goto(`${web.origin}${at}`, { waitUntil: "load" });
      await page
        .locator("[data-testid=v2-surface], .v2")
        .first()
        .waitFor({ timeout: 5_000 })
        .catch(() =>
          page
            .evaluate("document.body.innerText")
            .then((x) => found.add(`${at}: the screen did not come up; it says ${String(x).slice(0, 200)}`)),
        );
      await page.waitForTimeout(500);
      const words = (await page.evaluate(READ)) as string;
      for (const line of words.split("\n"))
        for (const id of line.match(ID) ?? []) found.add(`${at}: ${id} in "${line.trim().slice(0, 80)}"`);
      read += 1;
    }
    assert.deepEqual([...found].sort(), []);
    assert.equal(read, places.length, "not every place was read in time");
  } finally {
    await browser.close();
    web.close();
    await space.stop();
  }
}
