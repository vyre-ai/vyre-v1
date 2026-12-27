// Everything Search can find opens the thing itself, on the computer and on the phone, in a real browser on the real web export with a real server.
// Needs a Chromium (CHROME_BIN) and a web export (VYRE_APP_DIST); VYRE_REQUIRE_CHROME=1 makes a missing one a failure.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakePlatform } from "../host/src/platform/index.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../host/src/daemon/daemon.ts";
import { claimOnEdge, edge } from "../apps/app/tests/real-app-harness.test.ts";
import { browserOrSkip } from "./support/mail-browser.ts";
import { ownAgent } from "../fixtures/own-agent.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
const PASSWORD = "correct horse battery 9";
const SLOW_MS = 1_500;
type Made = Record<string, Record<string, string>>;

test("what Search finds opens itself, on the computer and on the phone", { timeout: 300_000 }, async (t) => {
  const env = await browserOrSkip();
  if (typeof env === "string") {
    t.skip(env);
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-find-"));
  const data = path.join(dir, "space");
  const hour = 3_600_000;
  const d = await startDaemon({
    config: loadConfig(["--data-dir", data, "--port", "0", "--space", "spc_find", "--space-name", "Fresh Co", "--space-kind", "team"], {}, "2.0.0"),
    codeRoot: CODE_ROOT,
    platform: fakePlatform({ os: "linux", hostname: "find", free: 80e9, commands: { [`findmnt -n -o SOURCE --target ${data}`]: { stdout: "/dev/mapper/vyre\n" }, "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\n" } } }),
    fetch: () => Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve("{}") }),
    intervals: { fast: hour, slow: hour, encryption: hour, commands: hour, hooks: hour },
  });
  const web = await edge(env.dist, d.url);
  const browser = await env.chromium.launch({ executablePath: env.exe, args: ["--no-sandbox"] });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    const broke: string[] = [];
    page.on("pageerror", (e) => broke.push(e.message));
    await page.goto(claimOnEdge(d.claim!.url, web.origin).replace("/claim/", "/v2/claim/").replace("#", "?welcome=0#"));
    for (const [k, value] of [["cname", "Olivia Owner"], ["cuser", "olivia"], ["cpw", PASSWORD], ["cpw2", PASSWORD]] as const) await page.locator(`[data-k=${k}]`).fill(value);
    await page.locator("[data-a=cgo]").click();
    await page.locator("[data-a=csaved]").click();
    await page.locator("[data-a=csaved]").waitFor({ state: "detached" });

    let token = "";
    let n = 0;
    const call = async (cap: string, input: Record<string, unknown>): Promise<Made> => {
      const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(input) });
      const body = (await r.json()) as { data?: Made };
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(body)}`);
      return body.data!;
    };
    const make = (cap: string, input: Record<string, unknown>): Promise<Made> => call(cap, { ...input, idempotencyKey: `find-${++n}` });
    token = (await call("identity.sign_in", { username: "olivia", password: PASSWORD, deviceName: "Mac", deviceClass: "desktop" }))["session"]!["token"]!;
    await ownAgent(async <T>(cap: string, input: Record<string, unknown>) => (await call(cap, input)) as T);

    const channel = (await make("channels.create", { name: "Harborline", visibility: "public" }))["channel"]!;
    const said = (await make("chat.post", { threadId: channel["mainThreadId"], body: "The words of the channel" }))["message"]!;
    // what was said in a channel is found with its message, so the channel opens there
    const hits = (await call("search.query", { q: "words of the channel" }))["hits"] as unknown as { kind: string; id: string; messageId?: string }[];
    assert.deepEqual(hits.filter((h) => h.id === channel["mainThreadId"]).map((h) => [h.kind, h.messageId]), [["chat", said["messageId"]]]);
    const agent = (await make("agents.create", { name: "Marlowe" }))["agent"]!;
    await make("agents.create", { name: "Halyard" });
    await make("projects.create", { type: "project", title: "Quayside" });
    await make("goals.create", { title: "Lanternfish", finish: { kind: "owner", line: "The owner says it is done" }, deadline: Date.now() + 30 * 24 * hour, leadAgentId: agent["agentId"], quiet: null });
    await make("records.create", { type: "contact", fields: { name: "Dorothea Vance" } });
    await make("tasks.create", { title: "Repaint the jetty", assigned: { kind: "agent", id: agent["agentId"] } });
    await make("automations.create", { name: "Tidewatch", definition: { triggers: [{ key: "record_change", filter: { type: "contact", op: "created" } }], nodes: [{ id: "log", key: "records.create", input: { type: "contact", fields: { name: "fired" } } }] } });
    const roots = (await call("files.tree", {}))["roots"] as unknown as { key: string; folderId?: string }[];
    const folder = (await make("files.folder.create", { parentId: roots.find((r) => r.folderId)?.folderId, name: "Moorings" }))["folder"]!;
    await make("files.create", { folderId: folder["folderId"], name: "Rigging.md", content: { text: "Rope and sail" } });

    // what is typed, the word under the result, the address it opens on a computer (a phone keeps the ones without a page of their own over Home), and words only that thing shows
    const chat = /^\/v2\/c\/thr_/;
    const finds: [string, string, RegExp, string][] = [
      ["Harborline", "Channel", chat, "The words of the channel"],
      ["Marlowe", "Agent", chat, "Marlowe"],
      ["Halyard", "Agent", chat, "Halyard"],
      ["Repaint", "Task", chat, "Connect your AI to get replies"],
      ["Dorothea", "Record", /^\/v2\/w\/data\/contact~rec_/, "Nobody keeps this yet"],
      ["Tidewatch", "Automation", /^\/v2\/w\/loop\/aut_/, "When a contact is added, add a contact"],
      ["Moorings", "Personal/Moorings", /^\/v2\/w\/files\/fld_/, "Rigging.md"],
      ["Rigging", "Personal/Moorings/Rigging.md", /^\/v2\/w\/file\/fil_/, "Rope and sail"],
      ["Quayside", "Project", /^\/v2\/p\/prj_/, "Quayside"],
      ["Lanternfish", "Project", /^\/v2\/p\/gol_/, "Lanternfish"],
    ];
    // a slow line: the answer that says which chat an agent has comes late, so a look taken too early is wrong every time
    await page.route("**/v1/threads/main", async (route) => {
      const answer = await route.fetch();
      await new Promise((done) => setTimeout(done, SLOW_MS));
      await route.fulfill({ response: answer });
    });
    const shots = process.env["SHOTS"];
    const wrong: string[] = [];
    for (const wide of [true, false]) {
      await page.setViewportSize(wide ? { width: 1440, height: 900 } : { width: 420, height: 860 });
      for (const [q, under, at, words] of finds) {
        // left out on the computer, so the phone is the first to open a chat with this agent
        if (wide && q === "Halyard") continue;
        // each search starts on a clean Home: a phone comes back to the place it was left at
        await page.evaluate(() => (localStorage.removeItem("vyre.ui.v1"), history.replaceState(null, "", "/v2")));
        await page.goto(`${web.origin}/v2`);
        await page.locator(wide ? "[data-act=search]" : ".hm-se").first().click();
        await page.locator(wide ? ".x7-palq" : "input[data-in=find]").fill(q);
        const row = page.locator(wide ? "[data-act=pal-go]" : "[data-a=fopen]").filter({ hasText: q }).filter({ has: page.getByText(under, { exact: true }) }).first();
        const where = `${wide ? "computer" : "phone"}, ${q}`;
        const opened = await row.click({ timeout: 10_000 }).then(() => (wide || at === chat ? page.waitForURL((u) => at.test(u.pathname), { timeout: 10_000 }) : undefined)).then(() => page.getByText(words).filter({ visible: true }).first().waitFor({ timeout: 10_000 })).then(() => "", (e: Error) => e.message.split("\n")[0]!);
        if (shots) await page.screenshot({ path: `${shots}/${wide ? "c" : "p"}-${q}.png` });
        const path = new URL(page.url()).pathname;
        t.diagnostic(`${where}: ${path}`);
        if (opened) wrong.push(`${where}: ${opened} | ${path} | ${(await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 200)}`);
      }
    }
    assert.deepEqual(wrong, [], "each result opens the thing itself");
    assert.deepEqual(broke, [], "no page errors");
  } finally {
    await browser.close();
    web.close();
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
