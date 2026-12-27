// "Open where it came from" on a remembered fact opens that chat at that message, in a real browser on the real web export with a real server, on the front a customer gets.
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

process.env["VYRE_DEV_LICENSE"] = "1";
const PASSWORD = "correct horse battery 9";
const FACT = "Harborline invoices go out on Fridays";
type Made = Record<string, Record<string, string>>;

test("where a remembered fact came from opens that chat at that message", { timeout: 180_000 }, async (t) => {
  const env = await browserOrSkip();
  if (typeof env === "string") {
    t.skip(env);
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-source-"));
  const data = path.join(dir, "space");
  const hour = 3_600_000;
  const d = await startDaemon({
    config: loadConfig(["--data-dir", data, "--port", "0", "--space", "spc_source", "--space-name", "Fresh Co", "--space-kind", "team"], {}, "2.0.0"),
    codeRoot: CODE_ROOT,
    platform: fakePlatform({ os: "linux", hostname: "source", free: 80e9, commands: { [`findmnt -n -o SOURCE --target ${data}`]: { stdout: "/dev/mapper/vyre\n" }, "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\n" } } }),
    fetch: () => Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve("{}") }),
    intervals: { fast: hour, slow: hour, encryption: hour, commands: hour, hooks: hour },
  });
  const web = await edge(env.dist, d.url, undefined, 0, { front: true });
  const browser = await env.chromium.launch({ executablePath: env.exe, args: ["--no-sandbox"] });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    const windows: string[] = [];
    context.on("page", (p) => windows.push(p.url()));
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
    const make = (cap: string, input: Record<string, unknown>): Promise<Made> => call(cap, { ...input, idempotencyKey: `source-${++n}` });
    token = (await call("identity.sign_in", { username: "olivia", password: PASSWORD, deviceName: "Mac", deviceClass: "desktop" }))["session"]!["token"]!;

    // the line that was said is far above the end of the chat, so a chat opened at its end does not show it
    const thread = (await make("channels.create", { name: "Harborline", visibility: "public" }))["channel"]!["mainThreadId"]!;
    const said = (await make("chat.post", { threadId: thread, body: "Please send their invoices on Fridays" }))["message"]!;
    for (let i = 1; i <= 60; i++) await make("chat.post", { threadId: thread, body: `Later line ${i}` });
    const kept = await make("memory.remember", { text: FACT, threadId: thread });
    assert.equal(kept["fact"]!["sourceLink"], `/chats/${thread}`);

    // a fact learned from a line carries that line's own address; a fact saved by hand has only the chat's
    const messageId = said["messageId"] ?? said["id"]!;
    await page.route("**/v1/memory/profile/get", async (route) => {
      const answer = await route.fetch();
      await route.fulfill({ response: answer, body: (await answer.text()).replaceAll(`"/chats/${thread}"`, `"/chats/${thread}#${messageId}"`) });
    });
    await page.goto(`${web.origin}/settings#page=memory`);
    const row = page.getByTestId(`about-more-${kept["fact"]!["factId"]}`);
    const shots = process.env["SHOTS"];
    await row.click().catch(async (e: Error) => {
      if (shots) await page.screenshot({ path: `${shots}/source-settings.png` });
      throw new Error(`${e.message.split("\n")[0]} | ${page.url()} | ${(await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 400)}`);
    });
    await page.getByText("Open where it came from").click();
    const line = page.getByText("Please send their invoices on Fridays").filter({ visible: true }).first();
    // attached is not enough: the line must stand between the top of the chat and the message box
    const inView = async (): Promise<boolean> => {
      const box = await line.boundingBox();
      return box !== null && box.y >= 150 && box.y + box.height < 820;
    };
    const seen = await line
      .waitFor({ timeout: 15_000 })
      .then(async () => {
        for (let i = 0; i < 40 && !(await inView()); i++) await page.waitForTimeout(200);
        return (await inView()) ? "" : `the line is not on the screen: ${JSON.stringify(await line.boundingBox())}`;
      })
      .catch((e: Error) => e.message.split("\n")[0]!);
    if (shots) await page.screenshot({ path: `${shots}/source-chat.png` });
    t.diagnostic(`opened ${page.url()}; new windows: ${windows.join(" ") || "none"}`);
    assert.equal(seen, "", `the chat opens at the line: ${page.url()} ${windows.join(" ")}`);
    assert.deepEqual(windows, [], "it opens here, not in a new window");
  } finally {
    await browser.close();
    web.close();
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
